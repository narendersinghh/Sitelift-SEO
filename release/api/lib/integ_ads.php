<?php
declare(strict_types=1);

/*
 * Google Ads API Keyword Planner (KeywordPlanIdeaService), REST.
 * Field names and limits checked against the official v26 discovery document
 * (https://googleads.googleapis.com/$discovery/rest?version=v26, revision 20261118):
 *   POST /v26/customers/{id}:generateKeywordHistoricalMetrics  keywords[] (max 10,000), language, geoTargetConstants[] (max 10),
 *        keywordPlanNetwork, historicalMetricsOptions{yearMonthRange{start,end{year,month}}, includeAverageCpc}
 *        -> results[]{text, closeVariants[], keywordMetrics{avgMonthlySearches, monthlySearchVolumes[]{year, month, monthlySearches},
 *           competition, competitionIndex, lowTopOfPageBidMicros, highTopOfPageBidMicros, averageCpcMicros}}  (int64 as strings)
 *   POST /v26/customers/{id}:generateKeywordIdeas  one of keywordSeed{keywords[1..20]} | urlSeed{url} | keywordAndUrlSeed{url, keywords[]} |
 *        siteSeed{site}; pageSize (max 10,000), pageToken -> results[]{text, closeVariants[], keywordIdeaMetrics{...}}, nextPageToken, totalSize
 *   GET  /v26/customers:listAccessibleCustomers -> resourceNames[]
 * Auth: OAuth scope https://www.googleapis.com/auth/adwords (user sign-in or service account). No developer-token
 * header (retired 9 Sep 2026). login-customer-id only when the account is reached through a manager.
 * Planning calls are limited to about 1 request per second per customer: integ_pace('ads:<cid>', 1.1).
 */

const ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';
const TRENDS_SCOPE = 'https://www.googleapis.com/auth/searchtrends';
const ADS_VOLUME_TTL = 30 * 86400;
const ADS_BATCH = 1000;          // keywords per historical-metrics request (API maximum 10,000)
const ADS_IDEAS_MAX = 2000;      // ideas per kw_ideas() call
const ADS_MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

function ads_cfg(): array
{
    return integ_settings()['ads'];
}

/** The OAuth client used for the Google Ads sign-in: the one entered on the Integrations card, else the workspace client. */
function ads_client(): array
{
    $a = ads_cfg();
    if ($a['clientId'] !== '' && $a['clientSecret'] !== '') {
        return ['id' => $a['clientId'], 'secret' => $a['clientSecret'], 'source' => 'integration'];
    }
    $o = google_config()['oauth'] ?? [];
    return ['id' => (string) ($o['clientId'] ?? ''), 'secret' => (string) ($o['clientSecret'] ?? ''), 'source' => 'workspace'];
}

/** Customer id set and credentials available (refresh token, or the workspace service account). */
function ads_connected(): bool
{
    $a = ads_cfg();
    if (!preg_match('/^\d{10}$/', $a['customerId'])) {
        return false;
    }
    if ($a['auth'] === 'service_account') {
        return !empty(google_config()['serviceAccount']);
    }
    return $a['refreshToken'] !== '' && ads_client()['id'] !== '';
}

function ads_base(): string
{
    $v = ads_cfg()['apiVersion'];
    return 'https://googleads.googleapis.com/' . (preg_match('/^v\d{2,3}$/', $v) ? $v : 'v26') . '/';
}

/** Access token for the Google Ads scope (cached in runtime.json). Throws RuntimeException with Google's text. */
function ads_access_token(bool $force = false, array $scopes = [ADS_SCOPE], string $cacheKey = 'adsToken'): string
{
    $a = ads_cfg();
    if ($a['auth'] === 'service_account') {
        $sa = google_config()['serviceAccount'] ?? null;
        if (!$sa) {
            throw new RuntimeException('No service account key is saved. Upload one in Settings > Google & Search APIs, or switch Google Ads to "Sign in with Google".');
        }
        $identity = 'sa:' . ($sa['client_email'] ?? '') . ':' . implode(' ', $scopes);
    } else {
        if ($a['refreshToken'] === '') {
            throw new RuntimeException('Google Ads is not signed in yet. Click "Sign in with Google" in Settings > Integrations > Google Ads.');
        }
        $c = ads_client();
        if ($c['id'] === '' || $c['secret'] === '') {
            throw new RuntimeException('No OAuth client is saved. Add one in Settings > Google & Search APIs or on the Google Ads card.');
        }
        $identity = 'oauth:' . $c['id'] . ':' . $a['email'];
    }
    $cache = integ_runtime()[$cacheKey] ?? [];
    if (!$force && ($cache['identity'] ?? '') === $identity && ($cache['exp'] ?? 0) > integ_now() + 60 && !empty($cache['token'])) {
        return (string) $cache['token'];
    }
    if ($a['auth'] === 'service_account') {
        [$token, $exp] = ads_sa_token($sa, $scopes);
    } else {
        $c = ads_client();
        $r = integ_http('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
            'grant_type' => 'refresh_token', 'refresh_token' => $a['refreshToken'], 'client_id' => $c['id'], 'client_secret' => $c['secret'],
        ]), ['retries' => 1]);
        $j = $r['json'] ?? [];
        if ($r['status'] !== 200 || empty($j['access_token'])) {
            $msg = $r['status'] === 0 ? 'Could not reach Google: ' . ($r['error'] ?? 'network error') : 'Google refused the saved sign-in: ' . trim(($j['error'] ?? 'HTTP ' . $r['status']) . ' ' . ($j['error_description'] ?? ''));
            if (($j['error'] ?? '') === 'invalid_grant') {
                integ_runtime_update(function (array $rt) {
                    $rt['adsNeedsReauth'] = gmdate('c', integ_now());
                    return $rt;
                });
                $msg .= '. Sign in with Google again in Settings > Integrations > Google Ads.';
            }
            throw new RuntimeException(integ_redact($msg));
        }
        $token = (string) $j['access_token'];
        $exp = integ_now() + (int) ($j['expires_in'] ?? 3600) - 120;
    }
    integ_runtime_update(function (array $rt) use ($cacheKey, $identity, $token, $exp) {
        $rt[$cacheKey] = ['identity' => $identity, 'token' => $token, 'exp' => $exp];
        unset($rt['adsNeedsReauth']);
        return $rt;
    });
    return $token;
}

/** Service-account JWT exchange for any scopes. Returns [token, expiresAt]. */
function ads_sa_token(array $sa, array $scopes): array
{
    $now = integ_now();
    $header = b64url(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claims = b64url(json_encode(['iss' => $sa['client_email'] ?? '', 'scope' => implode(' ', $scopes), 'aud' => GOOGLE_TOKEN_URL, 'iat' => $now, 'exp' => $now + 3600]));
    $sig = '';
    if (!@openssl_sign($header . '.' . $claims, $sig, (string) ($sa['private_key'] ?? ''), OPENSSL_ALGO_SHA256)) {
        throw new RuntimeException('Could not sign the service account request (invalid private key).');
    }
    $r = integ_http('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
        'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion' => $header . '.' . $claims . '.' . b64url($sig),
    ]), ['retries' => 1]);
    $j = $r['json'] ?? [];
    if ($r['status'] !== 200 || empty($j['access_token'])) {
        throw new RuntimeException(integ_redact('Google refused the service account: ' . trim(($j['error'] ?? 'HTTP ' . $r['status']) . ' ' . ($j['error_description'] ?? ($r['error'] ?? '')))));
    }
    return [(string) $j['access_token'], $now + (int) ($j['expires_in'] ?? 3600) - 120];
}

function ads_headers(string $token): array
{
    $h = ['Authorization' => 'Bearer ' . $token, 'Content-Type' => 'application/json', 'Accept' => 'application/json'];
    $mcc = ads_cfg()['loginCustomerId'];
    if (preg_match('/^\d{10}$/', $mcc)) {
        $h['login-customer-id'] = $mcc;
    }
    return $h;
}

/** One Google Ads REST call (paced per customer; a 401 refreshes the token once). Returns integ_http()'s array. */
function ads_call(string $method, string $path, ?array $body): array
{
    $cid = ads_cfg()['customerId'];
    $token = ads_access_token();
    if (!integ_pace('ads:' . $cid, 1.1, 12.0)) {
        return ['status' => 429, 'json' => null, 'raw' => '', 'headers' => [], 'error' => 'Busy: other Keyword Planner requests are queued for this account. Try again in a minute.', 'attempts' => 0];
    }
    $res = integ_http($method, ads_base() . $path, ads_headers($token), $body);
    if ($res['status'] === 401) {
        $res = integ_http($method, ads_base() . $path, ads_headers(ads_access_token(true)), $body);
    }
    return $res;
}

/**
 * Google's exact error text for a failed Ads call, then a hint for the common causes.
 * Shape: {"error":{"code","message","status","details":[{"@type":"…GoogleAdsFailure","errors":[{"errorCode":{"<kind>":"<CODE>"},"message"}],"requestId"},
 * {"@type":"…ErrorInfo","reason":"SERVICE_DISABLED"…}]}}
 */
function ads_error_text(array $res): string
{
    if ($res['status'] === 0) {
        return 'Could not reach Google Ads: ' . ($res['error'] ?? 'network error') . '.';
    }
    $e = is_array($res['json']['error'] ?? null) ? $res['json']['error'] : [];
    $parts = [];
    $codes = [];
    $reqId = null;
    foreach ((array) ($e['details'] ?? []) as $d) {
        if (!is_array($d)) {
            continue;
        }
        foreach ((array) ($d['errors'] ?? []) as $x) {
            if (!is_array($x)) {
                continue;
            }
            $code = '';
            foreach ((array) ($x['errorCode'] ?? []) as $k => $v) {
                $code = $k . ': ' . (is_scalar($v) ? $v : json_encode($v));
                $codes[] = is_scalar($v) ? (string) $v : '';
            }
            $parts[] = trim((string) ($x['message'] ?? '')) . ($code !== '' ? ' [' . $code . ']' : '');
        }
        if (!empty($d['reason'])) {
            $codes[] = (string) $d['reason'];
        }
        $reqId = $reqId ?? ($d['requestId'] ?? null);
    }
    $head = 'Google Ads API HTTP ' . $res['status'] . (!empty($e['status']) ? ' ' . $e['status'] : '');
    $text = $parts ? implode(' ', array_filter($parts)) : trim((string) ($e['message'] ?? ''));
    if ($text === '') {
        // Non-JSON answers (an HTML 404 page for a retired version): keep only the page title.
        $text = preg_match('#<title>(.*?)</title>#is', $res['raw'], $tm)
            ? trim(html_entity_decode($tm[1], ENT_QUOTES | ENT_HTML5, 'UTF-8'))
            : ($res['error'] ?? (trim(preg_replace('/\s+/', ' ', strip_tags(substr($res['raw'], 0, 200))) ?? '') ?: 'no details'));
    }
    $msg = $head . ': ' . $text . ($reqId ? ' (request id ' . $reqId . ')' : '');
    $all = strtoupper(implode(' ', $codes) . ' ' . $text);
    $hint = '';
    if (strpos($all, 'SERVICE_DISABLED') !== false || stripos($text, 'has not been used in project') !== false) {
        $hint = 'Enable the Google Ads API in the Google Cloud project of your OAuth client or service account.';
    } elseif (strpos($all, 'USER_PERMISSION_DENIED') !== false) {
        $hint = 'The signed-in account cannot open this customer. If you reach it through a manager account, enter the manager ID.';
    } elseif (strpos($all, 'NOT_ALLOWED') !== false || strpos($all, 'BASIC OR STANDARD') !== false || strpos($all, 'EXPLORER') !== false || strpos($all, 'TEST ACCOUNTS') !== false) {
        $hint = 'Keyword Planner needs Basic (or Standard) access for your Google Cloud project. Explorer and Test access cannot use it.';
    } elseif (strpos($all, 'CUSTOMER_NOT_ENABLED') !== false || strpos($all, 'CUSTOMER_NOT_FOUND') !== false) {
        $hint = 'Check the 10-digit customer ID and that the Google Ads account is active.';
    } elseif ($res['status'] === 429 || strpos($all, 'RESOURCE_EXHAUSTED') !== false) {
        $hint = 'Google Ads rate limit or daily quota reached. Try again later.';
    } elseif ($res['status'] === 404) {
        $hint = 'The API version may be retired. Set the current version (for example v26) in Settings > Integrations > Google Ads.';
    } elseif ($res['status'] === 401) {
        $hint = 'Sign in with Google again.';
    }
    return integ_redact($msg . ($hint !== '' ? ' Hint: ' . $hint : ''));
}

/** int64-as-string to int; null when missing. */
function ads_int($v): ?int
{
    return is_numeric($v) ? (int) $v : null;
}

/** Parse KeywordPlanHistoricalMetrics into the shared row fields (bids converted from micros to account currency units). */
function ads_metrics(?array $m): array
{
    $m = is_array($m) ? $m : [];
    $monthly = [];
    foreach ((array) ($m['monthlySearchVolumes'] ?? []) as $x) {
        if (!is_array($x)) {
            continue;
        }
        $y = ads_int($x['year'] ?? null);
        $mi = array_search(strtoupper((string) ($x['month'] ?? '')), ADS_MONTHS, true);
        if ($y && $mi !== false) {
            $monthly[] = ['month' => sprintf('%04d-%02d', $y, $mi + 1), 'searches' => ads_int($x['monthlySearches'] ?? null)];
        }
    }
    usort($monthly, fn($a, $b) => strcmp($a['month'], $b['month']));
    $micros = fn($k) => is_numeric($m[$k] ?? null) ? round(((float) $m[$k]) / 1e6, 2) : null;
    $comp = strtoupper((string) ($m['competition'] ?? ''));
    $last12 = array_values(array_filter(array_map(fn($x) => $x['searches'], array_slice($monthly, -12)), fn($v) => $v !== null));
    return [
        'volume' => ads_int($m['avgMonthlySearches'] ?? null),
        'avgLast12' => $last12 ? (int) round(array_sum($last12) / count($last12)) : null,
        'monthly' => $monthly,
        'competition' => in_array($comp, ['LOW', 'MEDIUM', 'HIGH'], true) ? $comp : null,
        'competitionIndex' => ads_int($m['competitionIndex'] ?? null),
        'lowTopOfPageBid' => $micros('lowTopOfPageBidMicros'),
        'highTopOfPageBid' => $micros('highTopOfPageBidMicros'),
        'averageCpc' => $micros('averageCpcMicros'),
    ];
}

/** yearMonthRange covering the last $months complete months. */
function ads_month_range(int $months): array
{
    $months = max(1, min(48, $months));
    $end = strtotime(gmdate('Y-m-01', integ_now()) . ' -1 month');
    $start = strtotime(gmdate('Y-m-01', $end) . ' -' . ($months - 1) . ' months');
    $ym = fn(int $t) => ['year' => gmdate('Y', $t), 'month' => ADS_MONTHS[(int) gmdate('n', $t) - 1]];
    return ['start' => $ym($start), 'end' => $ym($end)];
}

function ads_row(string $keyword, array $metrics, array $extra = []): array
{
    $l = INTEG_LABELS['google_ads'];
    return ['keyword' => $keyword, 'source' => 'google_ads', 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind']]
        + $metrics + $extra + ['history' => [], 'broadVolume' => null, 'closeVariants' => [], 'noData' => false, 'cached' => false, 'fetchedAt' => gmdate('c', integ_now())];
}

/**
 * Google Ads historical metrics for up to 1,000 keywords (more are split into batches of ADS_BATCH).
 * Cached 30 days per keyword + geo + language + network + history months in cache namespace "ads-vol".
 * Returns ['ok', 'source'=>'google_ads', 'label', 'geoTarget', 'languageConstant', 'rows'=>[row per keyword, input order],
 * 'fromCache'=>int, 'fetched'=>int, 'error'=>?string]. A row: keyword, volume (avg monthly searches, rounded by Google),
 * avgLast12, monthly [[month,searches]] oldest first, competition LOW|MEDIUM|HIGH|null, competitionIndex 0-100,
 * lowTopOfPageBid / highTopOfPageBid / averageCpc (account currency), closeVariants, matchedText, noData, cached, fetchedAt.
 * Keywords Google merged into a close variant get that variant's metrics (matchedText shows which).
 * On a failed batch the affected rows carry 'error' and volume null; ok=false with the exact Google error text.
 */
function kw_volumes(array $keywords, string $country, string $language): array
{
    [$kws] = integ_clean_keywords($keywords, 10000);
    $l = INTEG_LABELS['google_ads'];
    $out = ['ok' => true, 'source' => 'google_ads', 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind'], 'geoTarget' => null, 'languageConstant' => null, 'rows' => [], 'fromCache' => 0, 'fetched' => 0, 'error' => null];
    $geo = ads_geo_constant($country);
    if ($geo === null) {
        return ['ok' => false, 'error' => 'Country "' . $country . '" is not in the Google Ads country table.'] + $out;
    }
    $lang = ads_language_constant($language);
    $out['geoTarget'] = $geo;
    $out['languageConstant'] = $lang;
    if (!ads_connected()) {
        return ['ok' => false, 'error' => 'Google Ads is not connected. Set it up in Settings > Integrations.'] + $out;
    }
    $cfg = ads_cfg();
    $ck = fn(string $k) => $k . '|' . $geo . '|' . ($lang ?? 'all') . '|' . $cfg['network'] . '|' . (int) $cfg['historyMonths'];
    $rows = [];
    $todo = [];
    foreach ($kws as $k) {
        $hit = integ_cache_get('ads-vol', $ck($k), ADS_VOLUME_TTL);
        if ($hit) {
            $rows[$k] = ['cached' => true] + (array) $hit['v'];
            $out['fromCache']++;
        } else {
            $todo[] = $k;
        }
    }
    foreach (array_chunk($todo, ADS_BATCH) as $chunk) {
        if ($out['error'] !== null) {
            // One failed batch (sign-in, access level, quota) fails the rest the same way: do not call again.
            foreach ($chunk as $k) {
                $rows[$k] = ['error' => $out['error']] + ads_row($k, ads_metrics(null), ['noData' => true, 'fetchedAt' => null]);
            }
            continue;
        }
        $body = [
            'keywords' => $chunk,
            'geoTargetConstants' => [$geo],
            'keywordPlanNetwork' => $cfg['network'],
            'includeAdultKeywords' => false,
            'historicalMetricsOptions' => ['yearMonthRange' => ads_month_range((int) $cfg['historyMonths']), 'includeAverageCpc' => true],
        ];
        if ($lang !== null) {
            $body['language'] = $lang;
        }
        try {
            $res = ads_call('POST', 'customers/' . $cfg['customerId'] . ':generateKeywordHistoricalMetrics', $body);
            $err = $res['status'] === 200 ? null : ads_error_text($res);
        } catch (RuntimeException $e) {
            $res = null;
            $err = integ_redact($e->getMessage());
        }
        if ($err !== null) {
            $out['ok'] = false;
            $out['error'] = $err;
            foreach ($chunk as $k) {
                $rows[$k] = ['error' => $err] + ads_row($k, ads_metrics(null), ['noData' => true, 'fetchedAt' => null]);
            }
            continue;
        }
        $found = ads_parse_historical($res['json'] ?? [], $chunk);
        foreach ($chunk as $k) {
            $row = $found[$k] ?? ads_row($k, ads_metrics(null), ['noData' => true]);
            integ_cache_put('ads-vol', $ck($k), array_diff_key($row, ['cached' => 1]));
            $rows[$k] = $row;
            $out['fetched']++;
        }
    }
    foreach ($kws as $k) {
        $out['rows'][] = $rows[$k];
    }
    return $out;
}

/** Map generateKeywordHistoricalMetrics results onto the requested (normalised) keywords, close variants included. */
function ads_parse_historical(array $json, array $requested): array
{
    $want = array_flip($requested);
    $found = [];
    foreach ((array) ($json['results'] ?? []) as $r) {
        if (!is_array($r)) {
            continue;
        }
        $text = integ_norm_kw((string) ($r['text'] ?? ''));
        $variants = array_values(array_filter(array_map(fn($v) => is_string($v) ? integ_norm_kw($v) : '', (array) ($r['closeVariants'] ?? []))));
        $metrics = ads_metrics(is_array($r['keywordMetrics'] ?? null) ? $r['keywordMetrics'] : null);
        foreach (array_unique(array_merge([$text], $variants)) as $k) {
            if ($k !== '' && isset($want[$k]) && !isset($found[$k])) {
                $found[$k] = ads_row($k, $metrics, ['closeVariants' => $variants, 'matchedText' => $text, 'noData' => $metrics['volume'] === null]);
            }
        }
    }
    return $found;
}

/**
 * Keyword ideas. $seed: keywords? (1-20), url?, site?, country, language, limit (1-2000, default 100).
 * keywords + url -> keywordAndUrlSeed; keywords -> keywordSeed; url -> urlSeed; site -> siteSeed (site cannot be combined).
 * Follows nextPageToken up to the limit. Cached 30 days per seed + geo + language + network + months ("ads-ideas").
 * Returns ['ok','source'=>'google_ads','label','rows'=>[rows as kw_volumes, keyword = idea text], 'totalSize'=>?int, 'error'=>?string,
 * 'invalid'=>bool (true when the seed itself was rejected), 'cached'=>bool].
 */
function kw_ideas(array $seed): array
{
    $l = INTEG_LABELS['google_ads'];
    $out = ['ok' => true, 'source' => 'google_ads', 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind'], 'rows' => [], 'totalSize' => null, 'error' => null, 'invalid' => false, 'cached' => false];
    $fail = fn(string $msg, bool $invalid = true) => ['ok' => false, 'error' => $msg, 'invalid' => $invalid] + $out;
    [$kws] = integ_clean_keywords($seed['keywords'] ?? [], 20);
    $url = trim((string) ($seed['url'] ?? ''));
    $site = strtolower(trim((string) ($seed['site'] ?? '')));
    if ($url !== '' && (!preg_match('#^https?://[^\s/]+\.[^\s]+$#i', $url) || strlen($url) > 500)) {
        return $fail('url must be a full http(s) address.');
    }
    if ($site !== '') {
        $site = preg_replace('#^https?://#', '', $site) ?? '';
        $site = rtrim(explode('/', $site)[0], '.');
        if (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $site)) {
            return $fail('site must be a domain such as example.com.');
        }
        if ($kws || $url !== '') {
            return $fail('Use either site, or keywords and/or url, not both.');
        }
    }
    if (!$kws && $url === '' && $site === '') {
        return $fail('Give keywords, a url or a site.');
    }
    $country = integ_clean_country($seed['country'] ?? 'us') ?? 'us';
    $geo = ads_geo_constant($country);
    if ($geo === null) {
        return $fail('Country "' . $country . '" is not in the Google Ads country table.');
    }
    $lang = ads_language_constant((string) ($seed['language'] ?? 'en'));
    $limit = max(1, min(ADS_IDEAS_MAX, (int) ($seed['limit'] ?? 100)));
    if (!ads_connected()) {
        return $fail('Google Ads is not connected. Set it up in Settings > Integrations.', false);
    }
    $cfg = ads_cfg();
    $body = [
        'geoTargetConstants' => [$geo],
        'keywordPlanNetwork' => $cfg['network'],
        'includeAdultKeywords' => false,
        'pageSize' => min($limit, 1000),
        'historicalMetricsOptions' => ['yearMonthRange' => ads_month_range((int) $cfg['historyMonths']), 'includeAverageCpc' => true],
    ];
    if ($lang !== null) {
        $body['language'] = $lang;
    }
    if ($site !== '') {
        $body['siteSeed'] = ['site' => $site];
    } elseif ($kws && $url !== '') {
        $body['keywordAndUrlSeed'] = ['url' => $url, 'keywords' => $kws];
    } elseif ($kws) {
        $body['keywordSeed'] = ['keywords' => $kws];
    } else {
        $body['urlSeed'] = ['url' => $url];
    }
    $ckey = json_encode([$body['siteSeed'] ?? null, $body['keywordAndUrlSeed'] ?? null, $body['keywordSeed'] ?? null, $body['urlSeed'] ?? null, $geo, $lang, $cfg['network'], (int) $cfg['historyMonths'], $limit]);
    $hit = integ_cache_get('ads-ideas', (string) $ckey, ADS_VOLUME_TTL);
    if ($hit) {
        return ['cached' => true] + (array) $hit['v'] + $out;
    }
    $rows = [];
    $seen = [];
    $token = null;
    for ($page = 0; $page < 5 && count($rows) < $limit; $page++) {
        if ($token !== null) {
            $body['pageToken'] = $token;
        }
        try {
            $res = ads_call('POST', 'customers/' . $cfg['customerId'] . ':generateKeywordIdeas', $body);
        } catch (RuntimeException $e) {
            return $fail(integ_redact($e->getMessage()), false);
        }
        if ($res['status'] !== 200) {
            if ($rows) {
                $out['error'] = ads_error_text($res);
                break;
            }
            return $fail(ads_error_text($res), false);
        }
        $j = $res['json'] ?? [];
        $out['totalSize'] = ads_int($j['totalSize'] ?? null) ?? $out['totalSize'];
        foreach ((array) ($j['results'] ?? []) as $r) {
            if (!is_array($r)) {
                continue;
            }
            $text = integ_norm_kw((string) ($r['text'] ?? ''));
            if ($text === '' || isset($seen[$text])) {
                continue;
            }
            $seen[$text] = true;
            $m = ads_metrics(is_array($r['keywordIdeaMetrics'] ?? null) ? $r['keywordIdeaMetrics'] : null);
            $variants = array_values(array_filter(array_map(fn($v) => is_string($v) ? integ_norm_kw($v) : '', (array) ($r['closeVariants'] ?? []))));
            $rows[] = ads_row($text, $m, ['closeVariants' => $variants, 'noData' => $m['volume'] === null]);
            if (count($rows) >= $limit) {
                break;
            }
        }
        $token = is_string($j['nextPageToken'] ?? null) && $j['nextPageToken'] !== '' ? $j['nextPageToken'] : null;
        if ($token === null) {
            break;
        }
    }
    $out['rows'] = $rows;
    if ($out['error'] === null) {
        integ_cache_put('ads-ideas', (string) $ckey, array_diff_key($out, ['cached' => 1, 'ok' => 1]));
    }
    return $out;
}

/** Test button: token, accessible customers, then a one-keyword Keyword Planner call. Messages carry Google's exact text. */
function ads_test(): array
{
    $cfg = ads_cfg();
    if (!preg_match('/^\d{10}$/', $cfg['customerId'])) {
        return ['ok' => false, 'message' => 'Enter your 10-digit Google Ads customer ID first.'];
    }
    try {
        ads_access_token(true);
    } catch (RuntimeException $e) {
        return ['ok' => false, 'message' => $e->getMessage()];
    }
    $notes = [];
    try {
        $res = integ_http('GET', ads_base() . 'customers:listAccessibleCustomers', ads_headers(ads_access_token()), null, ['retries' => 1]);
    } catch (RuntimeException $e) {
        return ['ok' => false, 'message' => $e->getMessage()];
    }
    if ($res['status'] !== 200) {
        return ['ok' => false, 'message' => ads_error_text($res)];
    }
    $ids = array_map(fn($n) => preg_replace('/\D/', '', (string) $n), (array) ($res['json']['resourceNames'] ?? []));
    if (!in_array($cfg['customerId'], $ids, true) && !in_array($cfg['loginCustomerId'], $ids, true)) {
        $notes[] = 'Customer ' . ads_fmt_cid($cfg['customerId']) . ' is not directly accessible to this sign-in' . ($ids ? ' (accessible: ' . implode(', ', array_map('ads_fmt_cid', array_slice($ids, 0, 5))) . ')' : '') . '; it can still work through a manager ID.';
    }
    try {
        $res = ads_call('POST', 'customers/' . $cfg['customerId'] . ':generateKeywordHistoricalMetrics', [
            'keywords' => ['search engine optimization'], 'geoTargetConstants' => [ads_geo_constant('us')], 'language' => ads_language_constant('en'),
            'keywordPlanNetwork' => 'GOOGLE_SEARCH',
        ]);
    } catch (RuntimeException $e) {
        return ['ok' => false, 'message' => $e->getMessage()];
    }
    if ($res['status'] !== 200) {
        return ['ok' => false, 'message' => ads_error_text($res) . ($notes ? ' ' . implode(' ', $notes) : '')];
    }
    $found = ads_parse_historical($res['json'] ?? [], ['search engine optimization']);
    $v = $found['search engine optimization']['volume'] ?? null;
    return ['ok' => true, 'message' => 'Connected: Keyword Planner answered (' . ($v === null ? 'no volume returned for the test keyword' : '"search engine optimization", United States: ' . number_format($v) . ' searches a month, rounded') . ').' . ($notes ? ' ' . implode(' ', $notes) : '')];
}

function ads_fmt_cid(string $id): string
{
    return preg_match('/^\d{10}$/', $id) ? substr($id, 0, 3) . '-' . substr($id, 3, 3) . '-' . substr($id, 6) : $id;
}

/* ------------------------------ Sign in with Google ------------------------------ */

/** Redirect to Google's consent screen (adwords scope, plus searchtrends when the Trends API flag is on). */
function ads_oauth_start(array $me): void
{
    $c = ads_client();
    if ($c['id'] === '' || $c['secret'] === '') {
        json_error(422, 'MISSING_CLIENT', 'Add an OAuth client first: in Settings > Google & Search APIs (Sign in with Google), or under "Use a different OAuth client" on the Google Ads card.');
    }
    $state = 'ads_' . bin2hex(random_bytes(16));
    integ_runtime_update(function (array $r) use ($state, $me) {
        $r['adsPending'] = ['state' => $state, 'exp' => time() + 900, 'uid' => (string) ($me['id'] ?? '')];
        return $r;
    });
    $scopes = [ADS_SCOPE];
    if (integ_settings()['trendsApi']['enabled']) {
        $scopes[] = TRENDS_SCOPE;
    }
    header('Location: https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query([
        'client_id' => $c['id'],
        'redirect_uri' => oauth_redirect_uri(),
        'response_type' => 'code',
        'scope' => implode(' ', array_merge($scopes, ['openid', 'email'])),
        'access_type' => 'offline',
        'prompt' => 'consent select_account',
        'state' => $state,
    ]), true, 302);
    exit;
}

/** True when an OAuth callback state belongs to the Google Ads sign-in (same redirect URI as the workspace sign-in). */
function ads_oauth_owns_state(string $state): bool
{
    return strpos($state, 'ads_') === 0;
}

/** Finish the Google Ads sign-in: store the refresh token server side and close the popup. */
function ads_oauth_callback(): void
{
    $ok = false;
    $message = '';
    try {
        $state = (string) ($_GET['state'] ?? '');
        $pending = integ_runtime()['adsPending'] ?? null;
        integ_runtime_update(function (array $r) {
            unset($r['adsPending']);
            return $r;
        });
        $me = current_user();
        if (!$me) {
            throw new RuntimeException('Your Sitelift session expired. Sign in and try again.');
        }
        if (!is_array($pending) || !hash_equals((string) ($pending['state'] ?? ''), $state) || ($pending['exp'] ?? 0) < time() || !hash_equals((string) ($pending['uid'] ?? ''), (string) ($me['id'] ?? ''))) {
            throw new RuntimeException('The sign-in request expired. Click "Sign in with Google" again.');
        }
        if (!user_can($me, 'settings')) {
            throw new RuntimeException('Your access level cannot change settings.');
        }
        if (!empty($_GET['error'])) {
            throw new RuntimeException('Google returned: ' . preg_replace('/[^a-z_ -]/i', '', (string) $_GET['error']));
        }
        $c = ads_client();
        $r = integ_http('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
            'code' => (string) ($_GET['code'] ?? ''), 'client_id' => $c['id'], 'client_secret' => $c['secret'],
            'redirect_uri' => oauth_redirect_uri(), 'grant_type' => 'authorization_code',
        ]), ['retries' => 1]);
        $j = $r['json'] ?? [];
        if ($r['status'] !== 200 || empty($j['access_token'])) {
            throw new RuntimeException(integ_redact('Token exchange failed: ' . ($j['error_description'] ?? ($j['error'] ?? 'HTTP ' . $r['status']))));
        }
        if (empty($j['refresh_token'])) {
            throw new RuntimeException('Google did not return a refresh token. Remove Sitelift at https://myaccount.google.com/permissions and sign in again.');
        }
        $granted = preg_split('/\s+/', (string) ($j['scope'] ?? '')) ?: [];
        if (!in_array(ADS_SCOPE, $granted, true)) {
            throw new RuntimeException('Google did not grant access to Google Ads. Sign in again and allow "Manage your AdWords campaigns".');
        }
        $email = '';
        $u = integ_http('GET', 'https://openidconnect.googleapis.com/v1/userinfo', ['Authorization' => 'Bearer ' . $j['access_token']], null, ['retries' => 0]);
        if ($u['status'] === 200) {
            $email = (string) ($u['json']['email'] ?? '');
        }
        $s = integ_settings();
        $s['ads']['refreshToken'] = (string) $j['refresh_token'];
        $s['ads']['email'] = $email;
        $s['ads']['connectedAt'] = gmdate('c');
        $s['ads']['scopes'] = array_values(array_intersect($granted, [ADS_SCOPE, TRENDS_SCOPE]));
        $s['ads']['auth'] = 'oauth';
        $s['siteUrl'] = base_url();
        integ_write_settings($s);
        $token = (string) $j['access_token'];
        $exp = time() + (int) ($j['expires_in'] ?? 3600) - 120;
        integ_runtime_update(function (array $rt) use ($c, $email, $token, $exp) {
            $rt['adsToken'] = ['identity' => 'oauth:' . $c['id'] . ':' . $email, 'token' => $token, 'exp' => $exp];
            unset($rt['adsNeedsReauth'], $rt['status']['ads'], $rt['trendsToken']);
            return $rt;
        });
        log_activity('integrations_settings', 'Connected Google Ads (Keyword Planner) with Google account ' . ($email !== '' ? $email : '(email not shared)'), null, $me);
        $ok = true;
        $message = 'Google Ads connected' . ($email !== '' ? ' as ' . $email : '') . '. Click Test to check Keyword Planner access.';
    } catch (Throwable $e) {
        $message = integ_redact($e->getMessage());
    }
    $back = base_url() . '/#/settings?section=integrations';
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    $title = $ok ? 'Google Ads connected' : 'Google Ads sign-in failed';
    $color = $ok ? '#101ec5' : '#b91c1c';
    $payload = json_encode(['type' => 'SITELIFT_GOOGLE_OAUTH', 'ok' => $ok, 'message' => $message], JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
    $msg = htmlspecialchars($message, ENT_QUOTES);
    $backEsc = htmlspecialchars($back, ENT_QUOTES);
    $backJs = json_encode($back, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT);
    echo "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>{$title}</title>"
        . "<style>body{font-family:Inter,system-ui,sans-serif;background:#f4f6fb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}"
        . ".c{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;max-width:420px;text-align:center}h1{font-size:20px;color:{$color};margin:0 0 8px}p{color:#475569;font-size:14px;line-height:1.5}a{color:#101ec5;font-weight:600}</style></head>"
        . "<body><div class='c'><h1>{$title}</h1><p>{$msg}</p><p><a href='{$backEsc}'>Return to Sitelift</a></p></div>"
        . "<script>try{if(window.opener){window.opener.postMessage({$payload},location.origin);setTimeout(function(){window.close()},1200)}else{setTimeout(function(){location.href={$backJs}},2000)}}catch(e){}</script></body></html>";
    exit;
}
