<?php
declare(strict_types=1);

/*
 * Market analysis module: /api/market/<siteId>/<r2>/<r3>.
 *
 * Files under data_dir()/modules/market/<siteId>/:
 *   settings.json    country, language, schedule, caps, DataForSEO login (password never returned)
 *   gsc.json         Search Console daily totals (total / brand / non-brand, history kept past 16 months)
 *                    and query tables for the current 90 days, the 90 days before and the same 90 days a year earlier
 *   job.json         the running question / keyword expansion (autocomplete + SERP) job
 *   ideas.json       expansion results
 *   cache.json       autocomplete (30 days) and SERP (7 days) responses
 *   volumes.json     DataForSEO Google Ads volumes and 12-month trends
 *   topics_ai.json   AI topic labels / intents / merges (computed in the browser, saved here)
 *   brief.json       AI market brief with the facts table it was built from
 *   snapshots.json   summaries of earlier analyses (last 24)
 *
 * Outbound requests go only to Google Search Console (google_api), suggestqueries.google.com,
 * google.serper.dev, api.dataforseo.com and the configured SERP provider through serp_search().
 * No user-supplied URL is ever fetched.
 *
 * TEST ONLY: when the environment variable SITELIFT_FAKE_MARKET points at a fixtures folder, every
 * outbound call above is answered from that folder instead (gsc/<siteId>.json holds raw rows that a
 * small Search Console emulator aggregates; autocomplete, SERP and DataForSEO answers are generated
 * deterministically). Never set it in production.
 */

const MARKET_SUGGEST_TTL = 30 * 86400;
const MARKET_SERP_TTL = 7 * 86400;
const MARKET_QUESTION_MODIFIERS = ['how', 'what', 'why', 'when', 'where', 'which', 'who', 'can', 'is', 'does', 'best', 'vs', 'for', 'near me', 'cost'];
const MARKET_SUFFIX_MODIFIERS = ['for', 'vs', 'near me', 'cost'];
// Google Ads geo target ids (2000 + ISO 3166 numeric) for DataForSEO.
const MARKET_LOCATIONS = ['us' => 2840, 'gb' => 2826, 'uk' => 2826, 'in' => 2356, 'ca' => 2124, 'au' => 2036, 'de' => 2276, 'fr' => 2250, 'ae' => 2784, 'sg' => 2702, 'nz' => 2554, 'za' => 2710, 'ie' => 2372, 'es' => 2724, 'it' => 2380, 'nl' => 2528, 'br' => 2076, 'mx' => 2484, 'sa' => 2682, 'jp' => 2392];
// DataForSEO list price for the live Google Ads search volume endpoint, per request of up to 1,000 keywords.
const MARKET_DFS_TASK_PRICE = 0.075;

function market_fake_dir(): ?string
{
    $d = getenv('SITELIFT_FAKE_MARKET');
    return is_string($d) && $d !== '' && is_dir($d) ? rtrim($d, '/') : null;
}

/* --------------------------------- Settings --------------------------------- */

function market_settings_raw(array $site): array
{
    $s = module_read('market', (string) $site['id'], 'settings', []);
    $s = is_array($s) ? $s : [];
    $country = strtolower((string) ($s['country'] ?? ($site['defaultCountry'] ?? 'us')));
    return [
        'country' => preg_match('/^[a-z]{2}$/', $country) ? $country : 'us',
        'language' => preg_match('/^[a-z]{2}(-[a-z]{2})?$/i', (string) ($s['language'] ?? '')) ? strtolower((string) $s['language']) : (preg_match('/^[a-z]{2}$/i', (string) ($site['defaultLanguage'] ?? '')) ? strtolower((string) $site['defaultLanguage']) : 'en'),
        'schedule' => ($s['schedule'] ?? 'off') === 'monthly' ? 'monthly' : 'off',
        'targetPosition' => max(1, min(10, (int) ($s['targetPosition'] ?? 3))),
        'maxSeeds' => max(1, min(25, (int) ($s['maxSeeds'] ?? 10))),
        'maxSuggestRequests' => max(10, min(500, (int) ($s['maxSuggestRequests'] ?? 150))),
        'maxSerpRequests' => max(0, min(50, (int) ($s['maxSerpRequests'] ?? 10))),
        'dataforseoLogin' => (string) ($s['dataforseoLogin'] ?? ''),
        'dataforseoPassword' => (string) ($s['dataforseoPassword'] ?? ''),
        'dataforseoMaxKeywords' => max(1, min(1000, (int) ($s['dataforseoMaxKeywords'] ?? 200))),
        'updatedAt' => $s['updatedAt'] ?? null,
    ];
}

function market_mask(string $secret): string
{
    return $secret === '' ? '' : str_repeat('•', 8) . (strlen($secret) > 8 ? substr($secret, -2) : '');
}

function market_settings_public(array $raw): array
{
    $out = $raw;
    unset($out['dataforseoLogin'], $out['dataforseoPassword']);
    $out['dataforseo'] = [
        'configured' => $raw['dataforseoLogin'] !== '' && $raw['dataforseoPassword'] !== '',
        'login' => $raw['dataforseoLogin'],
        'passwordMasked' => market_mask($raw['dataforseoPassword']),
    ];
    return $out;
}

function market_save_settings(array $me, array $site, array $b): array
{
    $cur = market_settings_raw($site);
    $next = $cur;
    if (isset($b['country'])) {
        $c = strtolower(trim((string) $b['country']));
        if (!preg_match('/^[a-z]{2}$/', $c)) {
            json_error(422, 'BAD_COUNTRY', 'Country must be a two-letter code such as us, gb or in.');
        }
        $next['country'] = $c;
    }
    if (isset($b['language'])) {
        $l = strtolower(trim((string) $b['language']));
        if (!preg_match('/^[a-z]{2}(-[a-z]{2})?$/', $l)) {
            json_error(422, 'BAD_LANGUAGE', 'Language must be a code such as en or de.');
        }
        $next['language'] = $l;
    }
    if (isset($b['schedule'])) {
        $next['schedule'] = $b['schedule'] === 'monthly' ? 'monthly' : 'off';
    }
    foreach (['targetPosition' => [1, 10], 'maxSeeds' => [1, 25], 'maxSuggestRequests' => [10, 500], 'maxSerpRequests' => [0, 50], 'dataforseoMaxKeywords' => [1, 1000]] as $k => [$lo, $hi]) {
        if (isset($b[$k])) {
            if (!is_numeric($b[$k])) {
                json_error(422, 'BAD_VALUE', "{$k} must be a number.");
            }
            $next[$k] = max($lo, min($hi, (int) $b[$k]));
        }
    }
    if (!empty($b['clearDataforseo'])) {
        $next['dataforseoLogin'] = '';
        $next['dataforseoPassword'] = '';
    } else {
        if (isset($b['dataforseoLogin'])) {
            $next['dataforseoLogin'] = mb_substr(trim((string) $b['dataforseoLogin']), 0, 200);
        }
        // A blank or masked password keeps the saved one.
        $pw = isset($b['dataforseoPassword']) ? trim((string) $b['dataforseoPassword']) : '';
        if ($pw !== '' && strpos($pw, '•') === false) {
            $next['dataforseoPassword'] = mb_substr($pw, 0, 200);
        }
    }
    $next['updatedAt'] = gmdate('c');
    module_write('market', (string) $site['id'], 'settings', $next);
    $changed = $next['dataforseoLogin'] !== $cur['dataforseoLogin'] || $next['dataforseoPassword'] !== $cur['dataforseoPassword'] ? ' (DataForSEO credentials changed)' : '';
    log_activity('market_settings', 'Changed Market analysis settings' . $changed, (string) $site['id'], $me);
    return market_settings_public($next);
}

/* --------------------------------- Providers --------------------------------- */

function market_providers(): array
{
    $cfg = serp_settings();
    $ready = $cfg['provider'] !== 'built_in' && $cfg['provider'] !== 'custom' && ($cfg['apiKey'] !== '' || market_fake_dir());
    return [
        'serp' => $cfg['provider'],
        'serpReady' => $ready,
        'autocomplete' => $cfg['provider'] === 'serper' && ($cfg['apiKey'] !== '' || market_fake_dir()) ? 'serper' : 'google',
    ];
}

/** Clean text that came from an outside service or a user: one line, no tags, lower case, at most 120 characters. */
function market_clean_text($v, int $max = 120): string
{
    if (!is_string($v)) {
        return '';
    }
    $v = strip_tags($v);
    $v = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? '';
    $v = preg_replace('/\s+/u', ' ', $v) ?? '';
    return mb_substr(mb_strtolower(trim($v)), 0, $max);
}

/** Autocomplete for one query. Returns [suggestions[], error|null, fromCache]. */
function market_autocomplete(string $provider, string $q, string $country, string $lang, array &$cache): array
{
    $key = 'ac|' . $provider . '|' . $country . '|' . $lang . '|' . $q;
    $hit = $cache[$key] ?? null;
    if (is_array($hit) && ($hit['t'] ?? 0) > time() - MARKET_SUGGEST_TTL) {
        return [(array) ($hit['v'] ?? []), null, true];
    }
    $list = [];
    if (market_fake_dir()) {
        $list = market_fake_suggest($q);
    } elseif ($provider === 'serper') {
        $cfg = serp_settings();
        [$st, $j] = http_request('POST', 'https://google.serper.dev/autocomplete', ['X-API-KEY' => $cfg['apiKey'], 'Content-Type' => 'application/json'], ['q' => $q, 'gl' => $country, 'hl' => $lang], 20);
        if ($st !== 200) {
            return [[], 'Serper autocomplete: ' . (is_array($j) ? ($j['message'] ?? "HTTP {$st}") : "HTTP {$st}"), false];
        }
        foreach ((array) ($j['suggestions'] ?? []) as $s) {
            $list[] = is_array($s) ? ($s['value'] ?? '') : $s;
        }
    } else {
        $url = 'https://suggestqueries.google.com/complete/search?' . http_build_query(['client' => 'firefox', 'q' => $q, 'hl' => $lang, 'gl' => $country, 'ie' => 'utf-8', 'oe' => 'utf-8']);
        [$st, $j, $raw] = http_request('GET', $url, ['Accept' => 'application/json', 'User-Agent' => 'Mozilla/5.0 (compatible; SiteliftSEO/2.0)'], null, 15);
        if ($st === 429) {
            return [[], 'Google suggest is rate limiting this server (HTTP 429). Try again later or use Serper.', false];
        }
        if ($st !== 200) {
            return [[], 'Google suggest: ' . ($st ? "HTTP {$st}" : (string) $raw), false];
        }
        if (!is_array($j) && is_string($raw)) {
            $j = json_decode(mb_convert_encoding($raw, 'UTF-8', 'ISO-8859-1'), true);
        }
        $list = is_array($j) && is_array($j[1] ?? null) ? $j[1] : [];
    }
    $clean = [];
    foreach ($list as $s) {
        $t = market_clean_text($s);
        if ($t !== '' && !in_array($t, $clean, true)) {
            $clean[] = $t;
        }
    }
    $clean = array_slice($clean, 0, 20);
    $cache[$key] = ['t' => time(), 'v' => $clean];
    return [$clean, null, false];
}

/** People also ask + related searches for one seed. Returns [paa[], related[], error|null, fromCache]. */
function market_serp_extras(string $q, string $country, string $lang, string $device, array &$cache): array
{
    $cfg = serp_settings();
    $key = 'serp|' . $cfg['provider'] . '|' . $country . '|' . $lang . '|' . $device . '|' . $q;
    $hit = $cache[$key] ?? null;
    if (is_array($hit) && ($hit['t'] ?? 0) > time() - MARKET_SERP_TTL) {
        return [(array) ($hit['paa'] ?? []), (array) ($hit['rel'] ?? []), null, true];
    }
    if (market_fake_dir()) {
        $r = market_fake_serp($q);
    } else {
        $cfg['depth'] = 10; // only the first page is needed for PAA and related searches (1 credit on Serper)
        $r = serp_search($cfg, $q, $country, $lang, $device);
    }
    if (isset($r['error'])) {
        return [[], [], (string) $r['error'], false];
    }
    $paa = array_values(array_filter(array_map('market_clean_text', (array) ($r['paa'] ?? []))));
    $rel = array_values(array_filter(array_map('market_clean_text', (array) ($r['related'] ?? []))));
    $cache[$key] = ['t' => time(), 'paa' => $paa, 'rel' => $rel];
    return [$paa, $rel, null, false];
}

function market_cache_read(string $sid): array
{
    $c = module_read('market', $sid, 'cache', []);
    return is_array($c) ? $c : [];
}

function market_cache_write(string $sid, array $cache): void
{
    $now = time();
    foreach ($cache as $k => $v) {
        $ttl = strpos((string) $k, 'serp|') === 0 ? MARKET_SERP_TTL : MARKET_SUGGEST_TTL;
        if (!is_array($v) || ($v['t'] ?? 0) < $now - $ttl) {
            unset($cache[$k]);
        }
    }
    if (count($cache) > 5000) {
        uasort($cache, fn($a, $b) => ($b['t'] ?? 0) <=> ($a['t'] ?? 0));
        $cache = array_slice($cache, 0, 5000, true);
    }
    module_write('market', $sid, 'cache', $cache);
}

/* --------------------------------- Expansion job --------------------------------- */

function market_seed_list($in, int $max): array
{
    $out = [];
    foreach (is_array($in) ? $in : [] as $s) {
        $t = market_clean_text($s, 80);
        $t = preg_replace('/[^\p{L}\p{N}\s\'&.-]/u', ' ', $t) ?? '';
        $t = trim(preg_replace('/\s+/u', ' ', $t) ?? '');
        if (mb_strlen($t) >= 2 && !in_array($t, $out, true)) {
            $out[] = $t;
        }
    }
    return array_slice($out, 0, $max);
}

/** The queue for a run: base autocomplete for every seed, then question modifiers, then a-z, then SERP; capped. */
function market_build_queue(array $seeds, bool $az, bool $questions, bool $serp, array $set, array $prov): array
{
    $ac = [];
    foreach ($seeds as $s) {
        $ac[] = ['q' => $s, 'kind' => 'autocomplete', 'seed' => $s];
    }
    if ($questions) {
        foreach ($seeds as $s) {
            foreach (MARKET_QUESTION_MODIFIERS as $m) {
                $ac[] = ['q' => in_array($m, MARKET_SUFFIX_MODIFIERS, true) ? "{$s} {$m}" : "{$m} {$s}", 'kind' => 'autocomplete_question', 'seed' => $s];
            }
        }
    }
    if ($az) {
        foreach ($seeds as $s) {
            foreach (range('a', 'z') as $c) {
                $ac[] = ['q' => "{$s} {$c}", 'kind' => 'autocomplete_az', 'seed' => $s];
            }
        }
    }
    $ac = array_slice($ac, 0, $set['maxSuggestRequests']);
    $sq = [];
    if ($serp && $prov['serpReady']) {
        foreach (array_slice($seeds, 0, $set['maxSerpRequests']) as $s) {
            $sq[] = ['q' => $s, 'kind' => 'serp', 'seed' => $s];
        }
    }
    return array_merge($ac, $sq);
}

function market_job_public(?array $j): ?array
{
    if (!$j) {
        return null;
    }
    return [
        'id' => $j['id'], 'startedAt' => $j['startedAt'], 'status' => $j['status'], 'done' => (int) $j['pos'], 'total' => count($j['queue']),
        'seeds' => $j['seeds'], 'errors' => array_slice($j['errors'], -10),
    ];
}

function market_expand_start(array $me, array $site, array $b): array
{
    $sid = (string) $site['id'];
    $set = market_settings_raw($site);
    $prov = market_providers();
    $seeds = market_seed_list($b['seeds'] ?? [], $set['maxSeeds']);
    if (!$seeds) {
        json_error(422, 'NO_SEEDS', 'Add at least one seed term (2 characters or more).');
    }
    $cur = module_read('market', $sid, 'job', null);
    if (is_array($cur) && ($cur['status'] ?? '') === 'running' && strtotime((string) $cur['updatedAt']) > time() - 600) {
        json_error(409, 'JOB_RUNNING', 'An expansion is already running for this website.');
    }
    throttle('market-expand:' . $sid, 10, 3600);
    $queue = market_build_queue($seeds, !empty($b['az']), !empty($b['questions']), !empty($b['serp']), $set, $prov);
    $job = [
        'id' => new_id('mx'), 'startedAt' => gmdate('c'), 'updatedAt' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''),
        'status' => 'running', 'seeds' => $seeds, 'queue' => $queue, 'pos' => 0, 'results' => [],
        'requests' => 0, 'cached' => 0, 'credits' => 0, 'errors' => [], 'consecutiveErrors' => 0,
        'autocomplete' => $prov['autocomplete'], 'serpProvider' => $prov['serpReady'] ? $prov['serp'] : null,
        'country' => $set['country'], 'language' => $set['language'], 'device' => ($site['defaultDevice'] ?? 'desktop') === 'mobile' ? 'mobile' : 'desktop',
    ];
    module_write('market', $sid, 'job', $job);
    return market_job_public($job);
}

function market_add_idea(array &$res, string $text, string $source, string $seed): void
{
    if ($text === '' || mb_strlen($text) < 3) {
        return;
    }
    $e = $res[$text] ?? ['text' => $text, 'sources' => [], 'seeds' => []];
    if (!in_array($source, $e['sources'], true)) {
        $e['sources'][] = $source;
    }
    if ($seed !== '' && !in_array($seed, $e['seeds'], true) && count($e['seeds']) < 5) {
        $e['seeds'][] = $seed;
    }
    $res[$text] = $e;
}

/** Run the next part of the job for at most $budget seconds (about 1 uncached Google suggest request per second). */
function market_expand_step(string $sid, float $budget = 20.0): ?array
{
    return with_lock('market-job-' . $sid, function () use ($sid, $budget) {
        $job = module_read('market', $sid, 'job', null);
        if (!is_array($job) || $job['status'] !== 'running') {
            return $job;
        }
        $cache = market_cache_read($sid);
        $t0 = microtime(true);
        $n = count($job['queue']);
        $lastNet = 0.0;
        while ($job['pos'] < $n && microtime(true) - $t0 < $budget) {
            $it = $job['queue'][$job['pos']];
            if ($it['kind'] === 'serp') {
                [$paa, $rel, $err, $cached] = market_serp_extras($it['q'], $job['country'], $job['language'], $job['device'], $cache);
                if (!$cached && !$err) {
                    $job['credits']++;
                }
                foreach ($paa as $p) {
                    market_add_idea($job['results'], $p, 'paa', $it['seed']);
                }
                foreach ($rel as $p) {
                    market_add_idea($job['results'], $p, 'related', $it['seed']);
                }
            } else {
                $isGoogle = $job['autocomplete'] === 'google';
                $key = 'ac|' . $job['autocomplete'] . '|' . $job['country'] . '|' . $job['language'] . '|' . $it['q'];
                $willCall = !(is_array($cache[$key] ?? null) && ($cache[$key]['t'] ?? 0) > time() - MARKET_SUGGEST_TTL);
                if ($willCall && $lastNet > 0) {
                    $wait = ($isGoogle ? 1.05 : 0.25) - (microtime(true) - $lastNet);
                    if ($wait > 0 && !market_fake_dir()) {
                        usleep((int) ($wait * 1e6));
                    }
                }
                [$list, $err, $cached] = market_autocomplete($job['autocomplete'], $it['q'], $job['country'], $job['language'], $cache);
                if (!$cached) {
                    $lastNet = microtime(true);
                    if (!$err && !$isGoogle) {
                        $job['credits']++;
                    }
                }
                foreach ($list as $s) {
                    market_add_idea($job['results'], $s, $it['kind'], $it['seed']);
                }
            }
            if ($cached) {
                $job['cached']++;
            } else {
                $job['requests']++;
            }
            if ($err) {
                $job['errors'][] = $it['q'] . ': ' . $err;
                $job['consecutiveErrors']++;
                if ($job['consecutiveErrors'] >= 5 || strpos($err, '429') !== false) {
                    $job['status'] = 'error';
                    $job['errors'][] = 'Stopped after repeated errors. Ideas found so far are kept.';
                    break;
                }
            } else {
                $job['consecutiveErrors'] = 0;
            }
            $job['pos']++;
        }
        if ($job['status'] === 'running' && $job['pos'] >= $n) {
            $job['status'] = 'done';
        }
        $job['updatedAt'] = gmdate('c');
        market_cache_write($sid, $cache);
        if ($job['status'] !== 'running') {
            market_store_ideas($sid, $job);
        }
        module_write('market', $sid, 'job', $job);
        return $job;
    });
}

/** Merge a finished job into ideas.json (earlier ideas are kept; "Clear ideas" removes them). */
function market_store_ideas(string $sid, array $job): void
{
    $prev = module_read('market', $sid, 'ideas', null);
    $by = [];
    foreach ((is_array($prev) ? (array) ($prev['ideas'] ?? []) : []) as $i) {
        if (is_array($i) && isset($i['text'])) {
            $by[(string) $i['text']] = $i;
        }
    }
    foreach ($job['results'] as $t => $i) {
        if (isset($by[$t])) {
            $by[$t]['sources'] = array_values(array_unique(array_merge($by[$t]['sources'], $i['sources'])));
            $by[$t]['seeds'] = array_slice(array_values(array_unique(array_merge($by[$t]['seeds'], $i['seeds']))), 0, 5);
        } else {
            $by[$t] = $i;
        }
    }
    $seeds = array_values(array_unique(array_merge(is_array($prev) ? (array) ($prev['seeds'] ?? []) : [], $job['seeds'])));
    module_write('market', $sid, 'ideas', [
        'runAt' => gmdate('c'), 'autocomplete' => $job['autocomplete'], 'serpProvider' => $job['serpProvider'], 'seeds' => array_slice($seeds, 0, 100),
        'ideas' => array_slice(array_values($by), 0, 5000), 'requests' => $job['requests'], 'cached' => $job['cached'], 'serpCredits' => $job['credits'],
        'errors' => array_slice($job['errors'], -20),
    ]);
}

/* --------------------------------- Search Console --------------------------------- */

function market_gsc_site_url(array $site): string
{
    $gsc = state_read('sitelift_gsc_connections');
    $c = is_array($gsc) ? ($gsc[(string) $site['id']] ?? null) : null;
    if (is_array($c) && !empty($c['siteUrl']) && ($c['status'] ?? '') !== 'disconnected') {
        return trim((string) $c['siteUrl']);
    }
    return trim((string) ($site['gscSiteUrl'] ?? ''));
}

/** RE2 pattern that matches any brand term (case-insensitive, spaces optional), or '' without terms. */
function market_brand_regex(array $terms): string
{
    $parts = [];
    foreach ($terms as $t) {
        $t = trim(mb_strtolower((string) $t));
        if ($t === '') {
            continue;
        }
        $words = preg_split('/\s+/u', $t) ?: [];
        $parts[] = implode('\s*', array_map(fn($w) => preg_quote($w, '/'), $words));
    }
    $parts = array_values(array_unique($parts));
    if (!$parts) {
        return '';
    }
    $rx = '(?i)(' . implode('|', $parts) . ')';
    return strlen($rx) <= 4000 ? $rx : '';
}

/** Several searchAnalytics.query calls in parallel: key => request body. Returns key => [status, json]. */
function market_gsc_multi(array $site, string $siteUrl, array $reqs): array
{
    if (market_fake_dir()) {
        $out = [];
        foreach ($reqs as $k => $r) {
            $out[$k] = market_fake_gsc((string) $site['id'], $r);
        }
        return $out;
    }
    $multi = [];
    foreach ($reqs as $k => $r) {
        $multi[$k] = ['POST', gsc_query_url($siteUrl), $r, 120];
    }
    return google_api_multi($multi);
}

function market_gsc_error(array $res): ?string
{
    [$st, $j] = $res;
    if ($st === 200) {
        return null;
    }
    if (function_exists('google_error')) {
        $e = google_error($st, $j, 'Google Search Console API');
        return (string) ($e['message'] ?? "HTTP {$st}");
    }
    return "Search Console: HTTP {$st}";
}

/**
 * Fetch 16 months of daily totals (total, brand, non-brand) and the query tables, merge with the stored
 * history and save. Returns the stored data set. Throws RuntimeException when nothing could be fetched.
 */
function market_gsc_refresh(array $site): array
{
    $sid = (string) $site['id'];
    $siteUrl = market_gsc_site_url($site);
    if ($siteUrl === '') {
        throw new RuntimeException('Search Console is not linked for this website. Link it in API Connection first.');
    }
    google_use_site($sid);
    try {
        if (!market_fake_dir()) {
            try {
                google_access_token();
            } catch (Throwable $e) {
                throw new RuntimeException('Google is not connected: ' . $e->getMessage());
            }
        }
        $end = gmdate('Y-m-d', strtotime('-2 days'));
        $start = gmdate('Y-m-d', strtotime($end . ' -485 days'));
        $brandTerms = array_values(array_filter(array_map(fn($t) => trim((string) $t), (array) ($site['brandTerms'] ?? []))));
        $brx = market_brand_regex($brandTerms);
        $base = ['type' => 'web', 'rowLimit' => 25000, 'dataState' => 'final'];
        $reqs = ['total' => $base + ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date']]];
        if ($brx !== '') {
            $reqs['brand'] = $base + ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date'], 'dimensionFilterGroups' => [['filters' => [['dimension' => 'query', 'operator' => 'includingRegex', 'expression' => $brx]]]]];
            $reqs['nonBrand'] = $base + ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date'], 'dimensionFilterGroups' => [['filters' => [['dimension' => 'query', 'operator' => 'excludingRegex', 'expression' => $brx]]]]];
        }
        $res = market_gsc_multi($site, $siteUrl, $reqs);
        $err = market_gsc_error($res['total']);
        if ($err !== null) {
            throw new RuntimeException($err);
        }
        $daily = [];
        $errors = [];
        foreach (['total', 'brand', 'nonBrand'] as $k) {
            if (!isset($res[$k])) {
                $daily[$k] = null;
                continue;
            }
            if (($e = market_gsc_error($res[$k])) !== null) {
                $errors[] = "{$k}: {$e}";
                $daily[$k] = null;
                continue;
            }
            $list = [];
            foreach ((array) ($res[$k][1]['rows'] ?? []) as $r) {
                $list[] = [(string) $r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], isset($r['position']) ? round((float) $r['position'], 2) : null];
            }
            usort($list, fn($a, $b) => strcmp($a[0], $b[0]));
            $daily[$k] = $list;
        }
        if (!$daily['total']) {
            throw new RuntimeException('Search Console returned no data for this property in the last 16 months.');
        }
        $first = $daily['total'][0][0];
        $last = $daily['total'][count($daily['total']) - 1][0];
        // Query tables: current 90 days, the 90 before, and the same 90 days one year earlier (weekday aligned).
        $curFrom = gmdate('Y-m-d', strtotime($last . ' -89 days'));
        $prevTo = gmdate('Y-m-d', strtotime($curFrom . ' -1 day'));
        $prevFrom = gmdate('Y-m-d', strtotime($prevTo . ' -89 days'));
        $yoyFrom = gmdate('Y-m-d', strtotime($curFrom . ' -364 days'));
        $yoyTo = gmdate('Y-m-d', strtotime($last . ' -364 days'));
        $wins = ['cur' => [$curFrom, $last]];
        if ($prevFrom >= $first) {
            $wins['prev'] = [$prevFrom, $prevTo];
        }
        if ($yoyFrom >= $first) {
            $wins['yoy'] = [$yoyFrom, $yoyTo];
        }
        $qreqs = [];
        foreach ($wins as $k => [$f, $t]) {
            $qreqs[$k] = $base + ['startDate' => $f, 'endDate' => $t, 'dimensions' => ['query'], 'startRow' => 0];
        }
        $qreqs['pages'] = $base + ['startDate' => $curFrom, 'endDate' => $last, 'dimensions' => ['query', 'page'], 'startRow' => 0];
        $qres = market_gsc_multi($site, $siteUrl, $qreqs);
        // Second pages for windows that hit the row limit.
        $more = [];
        foreach (array_keys($wins) as $k) {
            if ($qres[$k][0] === 200 && count((array) ($qres[$k][1]['rows'] ?? [])) >= 25000) {
                $more[$k] = ['startRow' => 25000] + $qreqs[$k];
            }
        }
        $mres = $more ? market_gsc_multi($site, $siteUrl, $more) : [];
        $windows = ['cur' => null, 'prev' => null, 'yoy' => null];
        foreach ($wins as $k => [$f, $t]) {
            if (($e = market_gsc_error($qres[$k])) !== null) {
                $errors[] = "{$k} queries: {$e}";
                continue;
            }
            $rows = [];
            $raw = array_merge((array) ($qres[$k][1]['rows'] ?? []), isset($mres[$k]) && $mres[$k][0] === 200 ? (array) ($mres[$k][1]['rows'] ?? []) : []);
            foreach ($raw as $r) {
                $rows[] = [(string) $r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], isset($r['position']) ? round((float) $r['position'], 2) : null];
            }
            $windows[$k] = ['start' => $f, 'end' => $t, 'truncated' => count($raw) >= 50000 || (count($raw) >= 25000 && !isset($mres[$k])), 'rows' => $rows];
        }
        $topPages = [];
        $topImp = [];
        if (($e = market_gsc_error($qres['pages'])) === null) {
            foreach ((array) ($qres['pages'][1]['rows'] ?? []) as $r) {
                $q = (string) $r['keys'][0];
                $imp = (int) $r['impressions'];
                if (!isset($topImp[$q]) || $imp > $topImp[$q]) {
                    $topImp[$q] = $imp;
                    $topPages[$q] = (string) $r['keys'][1];
                }
            }
        } else {
            $errors[] = "pages: {$e}";
        }
        // Keep older stored days so history grows past Search Console's 16 months.
        $old = module_read('market', $sid, 'gsc', null);
        $sameBrand = is_array($old) && ($old['brandTerms'] ?? null) == $brandTerms;
        foreach (['total', 'brand', 'nonBrand'] as $k) {
            if ($daily[$k] === null || !is_array($old) || !is_array($old['daily'][$k] ?? null) || ($k !== 'total' && !$sameBrand)) {
                continue;
            }
            $older = array_values(array_filter($old['daily'][$k], fn($p) => is_array($p) && (string) $p[0] < $first));
            $daily[$k] = array_merge($older, $daily[$k]);
        }
        $data = [
            'source' => 'gsc_api', 'fetchedAt' => gmdate('c'), 'siteUrl' => $siteUrl, 'startDate' => $daily['total'][0][0], 'endDate' => $last,
            'brandTerms' => $brandTerms, 'daily' => $daily, 'totalIncludesAnonymised' => true, 'windows' => $windows, 'topPages' => $topPages, 'errors' => $errors,
        ];
        module_write('market', $sid, 'gsc', $data);
        return $data;
    } finally {
        google_use_site(null);
    }
}

function market_gsc_meta(?array $d): ?array
{
    if (!is_array($d) || empty($d['startDate'])) {
        return null;
    }
    return [
        'fetchedAt' => (string) $d['fetchedAt'], 'startDate' => (string) $d['startDate'], 'endDate' => (string) $d['endDate'],
        'days' => (int) round((strtotime((string) $d['endDate']) - strtotime((string) $d['startDate'])) / 86400) + 1,
        'queries' => count((array) ($d['windows']['cur']['rows'] ?? [])), 'errors' => (array) ($d['errors'] ?? []),
    ];
}

/* --------------------------------- DataForSEO --------------------------------- */

function market_volume_keywords($in, int $max): array
{
    $out = [];
    foreach (is_array($in) ? $in : [] as $k) {
        $t = market_clean_text($k, 80);
        $t = trim(preg_replace('/\s+/u', ' ', preg_replace('/[^\p{L}\p{N}\s\'&.-]/u', ' ', $t) ?? '') ?? '');
        if ($t === '' || count(explode(' ', $t)) > 10 || in_array($t, $out, true)) {
            continue;
        }
        $out[] = $t;
    }
    return array_slice($out, 0, $max);
}

function market_volumes_run(array $me, array $site, array $b): array
{
    $sid = (string) $site['id'];
    $set = market_settings_raw($site);
    if (($set['dataforseoLogin'] === '' || $set['dataforseoPassword'] === '') && !market_fake_dir()) {
        json_error(422, 'NO_KEY', 'Add your DataForSEO login and API password in Market analysis settings first.');
    }
    $loc = MARKET_LOCATIONS[$set['country']] ?? null;
    if ($loc === null) {
        json_error(422, 'UNSUPPORTED_COUNTRY', 'DataForSEO volumes are available here for: ' . implode(', ', array_unique(array_keys(MARKET_LOCATIONS))) . '. Change the country in settings.');
    }
    $kws = market_volume_keywords($b['keywords'] ?? [], $set['dataforseoMaxKeywords']);
    if (!$kws) {
        json_error(422, 'NO_KEYWORDS', 'Choose at least one keyword (at most 80 characters and 10 words each).');
    }
    $tasks = (int) ceil(count($kws) / 1000);
    $estimate = round($tasks * MARKET_DFS_TASK_PRICE, 3);
    if (!empty($b['estimateOnly'])) {
        json_out(['estimate' => $estimate, 'keywords' => count($kws)]);
    }
    if (!isset($b['confirmCost']) || abs((float) $b['confirmCost'] - $estimate) > 0.0001) {
        json_error(409, 'CONFIRM_COST', 'Confirm the estimated cost first.', ['estimate' => $estimate, 'keywords' => count($kws)]);
    }
    throttle('market-volumes:' . $sid, 5, 3600);
    $lang = substr($set['language'], 0, 2);
    if (market_fake_dir()) {
        [$st, $j] = market_fake_dataforseo($kws);
    } else {
        $auth = base64_encode($set['dataforseoLogin'] . ':' . $set['dataforseoPassword']);
        [$st, $j] = http_request('POST', 'https://api.dataforseo.com/v3/keywords_data/google_ads/search_volume/live', ['Authorization' => 'Basic ' . $auth, 'Content-Type' => 'application/json'], [[
            'keywords' => $kws, 'location_code' => $loc, 'language_code' => $lang,
        ]], 120);
    }
    $task = is_array($j) ? ($j['tasks'][0] ?? []) : [];
    if ($st !== 200 || (int) ($task['status_code'] ?? 0) !== 20000) {
        $msg = (string) ($task['status_message'] ?? (is_array($j) ? ($j['status_message'] ?? '') : '') ?: "HTTP {$st}");
        json_error(502, 'PROVIDER_ERROR', 'DataForSEO: ' . $msg);
    }
    $store = module_read('market', $sid, 'volumes', null);
    $store = is_array($store) && ($store['locationCode'] ?? null) === $loc && ($store['languageCode'] ?? null) === $lang ? $store : ['items' => [], 'runs' => []];
    foreach ((array) ($task['result'] ?? []) as $it) {
        if (!is_array($it) || !isset($it['keyword'])) {
            continue;
        }
        $monthly = [];
        foreach ((array) ($it['monthly_searches'] ?? []) as $m) {
            if (isset($m['year'], $m['month'])) {
                $monthly[] = [sprintf('%04d-%02d', (int) $m['year'], (int) $m['month']), (int) ($m['search_volume'] ?? 0)];
            }
        }
        usort($monthly, fn($a, $b) => strcmp($a[0], $b[0]));
        $kw = market_clean_text($it['keyword'], 80);
        $store['items'][$kw] = [
            'keyword' => $kw,
            'volume' => isset($it['search_volume']) ? (int) $it['search_volume'] : null,
            'cpc' => isset($it['cpc']) ? round((float) $it['cpc'], 2) : null,
            'competition' => isset($it['competition']) ? (string) $it['competition'] : null,
            'competitionIndex' => isset($it['competition_index']) ? (int) $it['competition_index'] : null,
            'monthly' => array_slice($monthly, -12),
        ];
    }
    $cost = isset($task['cost']) ? (float) $task['cost'] : (isset($j['cost']) ? (float) $j['cost'] : null);
    $store['runs'][] = ['at' => gmdate('c'), 'keywords' => count($kws), 'cost' => $cost, 'by' => (string) ($me['name'] ?? $me['email'] ?? '')];
    $store['runs'] = array_slice($store['runs'], -50);
    $store['updatedAt'] = gmdate('c');
    $store['locationCode'] = $loc;
    $store['languageCode'] = $lang;
    module_write('market', $sid, 'volumes', $store);
    log_activity('market_volumes', 'Fetched DataForSEO search volumes for ' . count($kws) . ' keywords' . ($cost !== null ? sprintf(' ($%.4f)', $cost) : ''), $sid, $me);
    return $store;
}

/* --------------------------------- AI results (computed in the browser) --------------------------------- */

const MARKET_INTENTS = ['informational', 'commercial', 'transactional', 'navigational', 'unclear'];

function market_clean_prose($v, int $max): string
{
    if (!is_string($v)) {
        return '';
    }
    $v = strip_tags($v);
    $v = str_replace(["\u{2014}", "\u{2013}"], [', ', '-'], $v);
    $v = preg_replace('/[\x00-\x08\x0B-\x1F\x7F]+/u', ' ', $v) ?? '';
    return mb_substr(trim($v), 0, $max);
}

function market_save_topics_ai(array $me, string $sid, array $b): array
{
    $items = [];
    foreach ((array) ($b['items'] ?? []) as $key => $it) {
        $key = mb_substr((string) $key, 0, 200);
        if ($key === '' || !is_array($it) || count($items) >= 500) {
            continue;
        }
        $o = [];
        if (isset($it['label']) && ($l = market_clean_prose($it['label'], 60)) !== '') {
            $o['label'] = $l;
        }
        if (isset($it['intent']) && in_array($it['intent'], MARKET_INTENTS, true)) {
            $o['intent'] = $it['intent'];
        }
        if (isset($it['mergeInto']) && is_string($it['mergeInto']) && $it['mergeInto'] !== '' && $it['mergeInto'] !== $key) {
            $o['mergeInto'] = mb_substr($it['mergeInto'], 0, 200);
        }
        if ($o) {
            $items[$key] = $o;
        }
    }
    $store = ['at' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''), 'items' => (object) $items];
    module_write('market', $sid, 'topics_ai', $store);
    return $store;
}

function market_clean_number($n): ?array
{
    if (!is_array($n)) {
        return null;
    }
    $num = fn($v) => is_numeric($v) ? (float) $v : null;
    $types = ['measured', 'third_party', 'estimated', 'ai_estimate'];
    return [
        'label' => market_clean_prose($n['label'] ?? '', 120),
        'value' => $num($n['value'] ?? null), 'unit' => market_clean_prose($n['unit'] ?? '', 40),
        'low' => $num($n['low'] ?? null), 'high' => $num($n['high'] ?? null),
        'basis' => array_slice(array_values(array_filter(array_map(fn($x) => market_clean_prose($x, 300), (array) ($n['basis'] ?? [])))), 0, 6),
        'source_ids' => array_slice(array_values(array_filter(array_map(fn($x) => market_clean_prose($x, 20), (array) ($n['source_ids'] ?? [])))), 0, 10),
        'confidence' => in_array($n['confidence'] ?? '', ['low', 'medium', 'high'], true) ? $n['confidence'] : 'low',
        'type' => in_array($n['type'] ?? '', $types, true) ? $n['type'] : 'ai_estimate',
        'unverified' => !empty($n['unverified']),
    ];
}

function market_save_brief(array $me, string $sid, array $b): array
{
    $br = (array) ($b['brief'] ?? []);
    $items = function ($list) {
        $out = [];
        foreach (array_slice((array) $list, 0, 12) as $it) {
            if (!is_array($it)) {
                continue;
            }
            $out[] = [
                'title' => market_clean_prose($it['title'] ?? '', 160), 'text' => market_clean_prose($it['text'] ?? '', 1200),
                'source_ids' => array_slice(array_values(array_filter(array_map(fn($x) => market_clean_prose($x, 20), (array) ($it['source_ids'] ?? [])))), 0, 10),
                'numbers' => array_values(array_filter(array_map('market_clean_number', array_slice((array) ($it['numbers'] ?? []), 0, 6)))),
                'unverified' => !empty($it['unverified']),
            ];
        }
        return $out;
    };
    $facts = [];
    foreach (array_slice((array) ($b['facts'] ?? []), 0, 200) as $f) {
        if (is_array($f) && isset($f['id'])) {
            $facts[] = [
                'id' => market_clean_prose($f['id'], 20), 'label' => market_clean_prose($f['label'] ?? '', 200),
                'value' => is_numeric($f['value'] ?? null) ? (float) $f['value'] : market_clean_prose($f['value'] ?? '', 300),
                'unit' => market_clean_prose($f['unit'] ?? '', 40), 'kind' => in_array($f['kind'] ?? '', ['measured', 'third_party', 'estimated', 'profile'], true) ? $f['kind'] : 'measured',
                'source' => market_clean_prose($f['source'] ?? '', 120),
            ];
        }
    }
    $store = [
        'generatedAt' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''), 'model' => market_clean_prose($b['model'] ?? '', 80), 'facts' => $facts,
        'brief' => [
            'summary' => market_clean_prose($br['summary'] ?? '', 2000),
            'audienceSegments' => $items($br['audienceSegments'] ?? []), 'positioning' => $items($br['positioning'] ?? []),
            'opportunities' => $items($br['opportunities'] ?? []), 'risks' => $items($br['risks'] ?? []),
            'sizing' => array_values(array_filter(array_map('market_clean_number', array_slice((array) ($br['sizing'] ?? []), 0, 8)))),
        ],
        'warnings' => array_slice(array_values(array_filter(array_map(fn($x) => market_clean_prose($x, 300), (array) ($b['warnings'] ?? [])))), 0, 20),
    ];
    module_write('market', $sid, 'brief', $store);
    return $store;
}

function market_save_snapshot(array $me, string $sid, array $b): array
{
    $s = (array) ($b['summary'] ?? []);
    $num = fn($v) => is_numeric($v) ? (float) $v : null;
    $summary = [
        'source' => ($s['source'] ?? '') === 'gsc_api' ? 'gsc_api' : 'local', 'windowDays' => (int) ($s['windowDays'] ?? 0),
        'nonBrandImpressions' => $num($s['nonBrandImpressions'] ?? null), 'nonBrandImpressionsPrev' => $num($s['nonBrandImpressionsPrev'] ?? null),
        'nonBrandClicks' => $num($s['nonBrandClicks'] ?? null), 'topics' => (int) ($s['topics'] ?? 0), 'opportunityClicks' => $num($s['opportunityClicks'] ?? null),
    ];
    $list = module_read('market', $sid, 'snapshots', []);
    $list = is_array($list) ? $list : [];
    $today = gmdate('Y-m-d');
    $list = array_values(array_filter($list, fn($x) => is_array($x) && substr((string) ($x['at'] ?? ''), 0, 10) !== $today));
    $list[] = ['at' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''), 'summary' => $summary];
    $list = array_slice($list, -24);
    module_write('market', $sid, 'snapshots', $list);
    return $list;
}

/* --------------------------------- Router --------------------------------- */

function market_state(array $me, array $site): array
{
    $sid = (string) $site['id'];
    $job = module_read('market', $sid, 'job', null);
    $out = [
        'settings' => market_settings_public(market_settings_raw($site)),
        'canRun' => user_can($me, 'sync'),
        'providers' => market_providers(),
        'gscMeta' => market_gsc_meta(module_read('market', $sid, 'gsc', null)),
        'gscSiteUrl' => market_gsc_site_url($site) ?: null,
        'ideas' => module_read('market', $sid, 'ideas', null),
        'job' => market_job_public(is_array($job) ? $job : null),
        'volumes' => module_read('market', $sid, 'volumes', null),
        'topicsAi' => module_read('market', $sid, 'topics_ai', null),
        'brief' => module_read('market', $sid, 'brief', null),
        'snapshots' => module_read('market', $sid, 'snapshots', []),
    ];
    if (market_fake_dir()) {
        $out['fake'] = true;
    }
    return $out;
}

function market_route(array $me, array $site, string $r2, string $r3, string $method): void
{
    $sid = (string) $site['id'];
    if (($r2 === '' || $r2 === 'state') && $method === 'GET') {
        json_out(market_state($me, $site));
    }
    if ($r2 === 'gsc' && $r3 === '' && $method === 'GET') {
        json_out(['data' => module_read('market', $sid, 'gsc', null)]);
    }
    if ($method === 'GET') {
        return;
    }
    // Everything below runs lookups, spends credits or changes saved results.
    require_perm($me, 'sync');
    $b = body();
    if ($r2 === 'gsc' && $r3 === 'refresh' && $method === 'POST') {
        throttle('market-gsc:' . $sid, 6, 3600);
        try {
            $data = market_gsc_refresh($site);
        } catch (RuntimeException $e) {
            json_error(422, 'GSC_ERROR', $e->getMessage());
        }
        log_activity('market_refresh', 'Refreshed Market analysis data from Search Console', $sid, $me);
        json_out(['success' => true, 'data' => $data, 'meta' => market_gsc_meta($data)]);
    }
    if ($r2 === 'settings' && $method === 'POST') {
        json_out(['success' => true, 'settings' => market_save_settings($me, $site, $b)]);
    }
    if ($r2 === 'expand') {
        if ($r3 === 'start' && $method === 'POST') {
            json_out(['success' => true, 'job' => market_expand_start($me, $site, $b)]);
        }
        if ($r3 === 'step' && $method === 'POST') {
            $job = market_expand_step($sid, 20.0);
            json_out(['success' => true, 'job' => market_job_public(is_array($job) ? $job : null), 'ideas' => is_array($job) && $job['status'] !== 'running' ? module_read('market', $sid, 'ideas', null) : null]);
        }
        if ($r3 === 'cancel' && $method === 'POST') {
            $job = with_lock('market-job-' . $sid, function () use ($sid) {
                $job = module_read('market', $sid, 'job', null);
                if (is_array($job) && $job['status'] === 'running') {
                    $job['status'] = 'cancelled';
                    $job['updatedAt'] = gmdate('c');
                    market_store_ideas($sid, $job);
                    module_write('market', $sid, 'job', $job);
                }
                return $job;
            });
            json_out(['success' => true, 'job' => market_job_public(is_array($job) ? $job : null), 'ideas' => module_read('market', $sid, 'ideas', null)]);
        }
    }
    if ($r2 === 'ideas' && $method === 'DELETE') {
        @unlink(module_dir('market', $sid) . '/ideas.json');
        json_out(['success' => true]);
    }
    if ($r2 === 'volumes' && $r3 === 'run' && $method === 'POST') {
        json_out(['success' => true, 'volumes' => market_volumes_run($me, $site, $b)]);
    }
    if ($r2 === 'topics-ai') {
        if ($method === 'POST') {
            throttle('market-ai:' . $sid, 30, 3600);
            json_out(['success' => true, 'topicsAi' => market_save_topics_ai($me, $sid, $b)]);
        }
        if ($method === 'DELETE') {
            @unlink(module_dir('market', $sid) . '/topics_ai.json');
            json_out(['success' => true]);
        }
    }
    if ($r2 === 'brief') {
        if ($method === 'POST') {
            throttle('market-ai:' . $sid, 30, 3600);
            json_out(['success' => true, 'brief' => market_save_brief($me, $sid, $b)]);
        }
        if ($method === 'DELETE') {
            @unlink(module_dir('market', $sid) . '/brief.json');
            json_out(['success' => true]);
        }
    }
    if ($r2 === 'snapshot' && $method === 'POST') {
        json_out(['success' => true, 'snapshots' => market_save_snapshot($me, $sid, $b)]);
    }
}

/* --------------------------------- Scheduler --------------------------------- */

/** Monthly refresh of the Search Console tables when the project's Market settings ask for it. */
function market_cron_task(array $site, array &$b, array &$ctx): void
{
    $set = market_settings_raw($site);
    if ($set['schedule'] !== 'monthly' || market_gsc_site_url($site) === '') {
        return;
    }
    $sid = (string) $site['id'];
    $meta = market_gsc_meta(module_read('market', $sid, 'gsc', null));
    $fresh = $meta && strtotime($meta['fetchedAt']) > time() - 28 * 86400;
    $recentTry = isset($b['marketLastTry']) && (int) $b['marketLastTry'] > time() - 12 * 3600;
    if ($fresh || $recentTry || cron_time_left($ctx) < 60) {
        return;
    }
    $b['marketLastTry'] = time();
    $name = (string) ($site['name'] ?? $sid);
    try {
        $d = market_gsc_refresh($site);
        $ctx['tasksRun'][] = "{$name}: Market analysis refreshed from Search Console (" . count((array) ($d['daily']['total'] ?? [])) . ' days, ' . count((array) ($d['windows']['cur']['rows'] ?? [])) . ' queries).';
    } catch (Throwable $e) {
        $ctx['errors'][] = "{$name}: Market analysis refresh failed: " . $e->getMessage();
    }
}

/* --------------------------------- Test fixtures (SITELIFT_FAKE_MARKET only) --------------------------------- */

/** Search Console emulator over <fixtures>/gsc/<siteId>.json: {"rows": [[date, query, page, clicks, impressions, position]], "anonymous": [[date, clicks, impressions]]}. */
function market_fake_gsc(string $sid, array $req): array
{
    static $data = [];
    $f = market_fake_dir() . '/gsc/' . preg_replace('/[^a-z0-9_-]/i', '', $sid) . '.json';
    if (!is_file($f)) {
        return [403, ['error' => ['code' => 403, 'message' => "User does not have sufficient permission for site. (fixture missing)", 'status' => 'PERMISSION_DENIED']]];
    }
    $data[$sid] ??= json_decode((string) file_get_contents($f), true);
    $d = $data[$sid];
    $dims = (array) ($req['dimensions'] ?? []);
    $filters = (array) ($req['dimensionFilterGroups'][0]['filters'] ?? []);
    $from = (string) $req['startDate'];
    $to = (string) $req['endDate'];
    $acc = [];
    $match = function (string $q) use ($filters): bool {
        foreach ($filters as $fl) {
            $rx = '~' . str_replace('~', '\~', preg_replace('/^\(\?i\)/', '', (string) $fl['expression'])) . '~iu';
            $hit = preg_match($rx, $q) === 1;
            if (($fl['operator'] === 'includingRegex' && !$hit) || ($fl['operator'] === 'excludingRegex' && $hit)) {
                return false;
            }
        }
        return true;
    };
    foreach ($d['rows'] as [$date, $q, $page, $c, $i, $p]) {
        if ($date < $from || $date > $to || !$match($q)) {
            continue;
        }
        $keys = array_map(fn($k) => $k === 'date' ? $date : ($k === 'query' ? $q : $page), $dims);
        $k = implode("\x1F", $keys);
        $a = &$acc[$k];
        $a ??= ['keys' => $keys, 'clicks' => 0, 'impressions' => 0, 'pw' => 0.0];
        $a['clicks'] += $c;
        $a['impressions'] += $i;
        $a['pw'] += $p * $i;
        unset($a);
    }
    if (!$filters && $dims === ['date']) {
        foreach ((array) ($d['anonymous'] ?? []) as [$date, $c, $i]) {
            if ($date < $from || $date > $to) {
                continue;
            }
            $a = &$acc[$date];
            $a ??= ['keys' => [$date], 'clicks' => 0, 'impressions' => 0, 'pw' => 0.0];
            $a['clicks'] += $c;
            $a['impressions'] += $i;
            $a['pw'] += 8.0 * $i;
            unset($a);
        }
    }
    $rows = array_values(array_map(fn($a) => ['keys' => $a['keys'], 'clicks' => $a['clicks'], 'impressions' => $a['impressions'], 'ctr' => $a['impressions'] ? $a['clicks'] / $a['impressions'] : 0, 'position' => $a['impressions'] ? $a['pw'] / $a['impressions'] : 0], $acc));
    usort($rows, fn($x, $y) => $dims === ['date'] ? strcmp($x['keys'][0], $y['keys'][0]) : ($y['clicks'] <=> $x['clicks'] ?: $y['impressions'] <=> $x['impressions']));
    $rows = array_slice($rows, (int) ($req['startRow'] ?? 0), (int) ($req['rowLimit'] ?? 1000));
    return [200, ['rows' => $rows]];
}

function market_fake_suggest(string $q): array
{
    $f = market_fake_dir() . '/suggest.json';
    $map = is_file($f) ? (json_decode((string) file_get_contents($f), true) ?: []) : [];
    if (isset($map[$q])) {
        return (array) $map[$q];
    }
    $tails = ['price', 'manufacturer', 'types', 'working principle', 'diagram', 'for sale', 'near me', 'specification', 'pdf', 'symbol'];
    $h = crc32($q);
    $out = [$q];
    for ($i = 0; $i < 6; $i++) {
        $out[] = $q . ' ' . $tails[($h + $i * 3) % count($tails)];
    }
    return array_values(array_unique($out));
}

function market_fake_serp(string $q): array
{
    return [
        'organic' => [], 'features' => ['people_also_ask'], 'snippetUrl' => null,
        'paa' => ["what is a {$q}", "how does a {$q} work", "what are the types of {$q}", "how much does a {$q} cost"],
        'related' => ["{$q} price list", "{$q} manufacturers in india", "best {$q} brands"],
    ];
}

function market_fake_dataforseo(array $kws): array
{
    $result = [];
    foreach ($kws as $k) {
        $h = crc32($k);
        $vol = 10 * (1 + $h % 500);
        $monthly = [];
        for ($i = 11; $i >= 0; $i--) {
            $t = strtotime(gmdate('Y-m-01') . " -{$i} months");
            $m = (int) gmdate('n', $t);
            $monthly[] = ['year' => (int) gmdate('Y', $t), 'month' => $m, 'search_volume' => (int) round($vol * (1 + 0.3 * sin($m / 12 * 2 * M_PI)))];
        }
        $result[] = ['keyword' => $k, 'search_volume' => $vol, 'cpc' => round(($h % 300) / 100, 2), 'competition' => ['LOW', 'MEDIUM', 'HIGH'][$h % 3], 'competition_index' => $h % 100, 'monthly_searches' => $monthly];
    }
    return [200, ['status_code' => 20000, 'cost' => 0.075, 'tasks' => [['status_code' => 20000, 'status_message' => 'Ok.', 'cost' => 0.075, 'result' => $result]]]];
}
