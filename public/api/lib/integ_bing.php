<?php
declare(strict_types=1);

/*
 * Bing Webmaster Tools API keyword research (API key from Bing Webmaster > Settings > API access).
 *   GET https://ssl.bing.com/webmaster/api.svc/json/GetKeywordStats?q=&country=us&language=en-US&apikey=KEY
 *   GET …/GetRelatedKeywords?q=&country=&language=&startDate=&endDate=&apikey=KEY
 * Responses are wrapped as {"d": …}; dates come as "/Date(1733011200000)/" (optionally with a "-0700" offset).
 * NOT VERIFIED (no access from the build sandbox): the exact field names (Impressions, BroadImpressions, Query, Date),
 * weekly vs monthly rows, GetRelatedKeywords parameters, and whether a verified site is required.
 * Parsing is therefore defensive: keys are matched case-insensitively with several aliases, and the row
 * granularity is detected from the date spacing.
 * Bing impressions are Bing searches only: shown as "Third party: Bing (Bing searches only)", never as Google volume.
 * A 0 can mean "not in Bing's keyword database", not "no demand".
 */

const BING_BASE = 'https://ssl.bing.com/webmaster/api.svc/json/';
const BING_TTL = 30 * 86400;

function bing_key(): string
{
    return (string) (integ_settings()['bing']['apiKey'] ?? '');
}

/** Bing's language parameter, e.g. "en-US". */
function bing_language(string $language, string $country): string
{
    $l = strtolower(explode('-', str_replace('_', '-', $language))[0] ?: 'en');
    return $l . '-' . strtoupper($country === 'uk' ? 'gb' : $country);
}

/**
 * One Bing Webmaster call. Returns ['ok'=>bool, 'status'=>int, 'data'=>mixed (the "d" value), 'error'=>?string].
 * Paced at 1 request per second for the whole install.
 */
function bing_call(string $method, array $params, ?string $key = null): array
{
    $key = $key ?? bing_key();
    if ($key === '') {
        return ['ok' => false, 'status' => 0, 'data' => null, 'error' => 'No Bing Webmaster API key is saved.'];
    }
    if (!integ_pace('bing', 1.0, 12.0)) {
        return ['ok' => false, 'status' => 429, 'data' => null, 'error' => 'Busy: other Bing requests are queued. Try again in a minute.'];
    }
    $url = BING_BASE . $method . '?' . http_build_query($params + ['apikey' => $key]);
    $res = integ_http('GET', $url, ['Accept' => 'application/json']);
    $j = $res['json'];
    if ($res['status'] !== 200 || !is_array($j)) {
        return ['ok' => false, 'status' => $res['status'], 'data' => null, 'error' => integ_redact(bing_error_text($res))];
    }
    return ['ok' => true, 'status' => 200, 'data' => array_key_exists('d', $j) ? $j['d'] : $j, 'error' => null];
}

/** Bing's own error text: {"ErrorCode":3,"Message":"InvalidApiKey"} or a WCF fault. */
function bing_error_text(array $res): string
{
    if ($res['status'] === 0) {
        return 'Could not reach Bing Webmaster: ' . ($res['error'] ?? 'network error') . '.';
    }
    $j = is_array($res['json']) ? $res['json'] : [];
    $d = is_array($j['d'] ?? null) ? $j['d'] : $j;
    $msg = '';
    foreach (['Message', 'message', 'ExceptionMessage', 'error_description', 'error'] as $k) {
        if (isset($d[$k]) && is_scalar($d[$k]) && (string) $d[$k] !== '') {
            $msg = (string) $d[$k];
            break;
        }
    }
    if ($msg === '') {
        $msg = trim(preg_replace('/\s+/', ' ', strip_tags(substr($res['raw'], 0, 300))) ?? '');
    }
    $code = isset($d['ErrorCode']) && is_scalar($d['ErrorCode']) ? ' (ErrorCode ' . $d['ErrorCode'] . ')' : '';
    $hint = '';
    if (stripos($msg, 'apikey') !== false || stripos($msg, 'api key') !== false || $res['status'] === 401) {
        $hint = ' Check the API key in Bing Webmaster > Settings > API access.';
    } elseif (stripos($msg, 'site') !== false && stripos($msg, 'verif') !== false) {
        $hint = ' Add and verify any site in your Bing Webmaster account first.';
    }
    return 'Bing Webmaster HTTP ' . $res['status'] . ': ' . ($msg !== '' ? $msg : 'no details') . $code . '.' . $hint;
}

/** "/Date(1733011200000)/", "/Date(1733011200000-0800)/" or an ISO string to "Y-m-d"; null when unreadable. */
function bing_date($v): ?string
{
    if (!is_string($v) && !is_int($v)) {
        return null;
    }
    $v = (string) $v;
    if (preg_match('#/Date\((-?\d+)([+-]\d{4})?\)/#', $v, $m)) {
        return gmdate('Y-m-d', (int) floor(((int) $m[1]) / 1000));
    }
    $t = strtotime($v);
    return $t ? gmdate('Y-m-d', $t) : null;
}

/** Rows from a "d" value: a list, or an object holding the first list it contains. */
function bing_rows($d): array
{
    if (!is_array($d)) {
        return [];
    }
    if ($d === [] || array_is_list($d)) {
        return array_values(array_filter($d, 'is_array'));
    }
    foreach ($d as $v) {
        if (is_array($v) && array_is_list($v)) {
            return array_values(array_filter($v, 'is_array'));
        }
    }
    return [$d];
}

/** First numeric field among $names (case-insensitive). */
function bing_field(array $row, array $names)
{
    $lower = array_change_key_case($row, CASE_LOWER);
    foreach ($names as $n) {
        if (array_key_exists(strtolower($n), $lower)) {
            return $lower[strtolower($n)];
        }
    }
    return null;
}

function bing_num(array $row, array $names): ?int
{
    $v = bing_field($row, $names);
    return is_numeric($v) ? (int) round((float) $v) : null;
}

/**
 * Parse GetKeywordStats rows into a history and a monthly estimate.
 * Returns ['history'=>[['date','exact','broad']] oldest first, 'granularity'=>'week'|'month'|'unknown',
 * 'monthlyExact'=>?int, 'monthlyBroad'=>?int].
 */
function bing_parse_stats($d): array
{
    $hist = [];
    foreach (bing_rows($d) as $r) {
        $date = bing_date(bing_field($r, ['Date', 'Week', 'Period', 'StartDate']));
        $exact = bing_num($r, ['Impressions', 'ExactImpressions', 'ExactMatchImpressions', 'Exact']);
        $broad = bing_num($r, ['BroadImpressions', 'BroadMatchImpressions', 'Broad']);
        if ($date === null && $exact === null && $broad === null) {
            continue;
        }
        $hist[] = ['date' => $date, 'exact' => $exact, 'broad' => $broad];
    }
    usort($hist, fn($a, $b) => strcmp((string) $a['date'], (string) $b['date']));
    $gaps = [];
    for ($i = 1; $i < count($hist); $i++) {
        if ($hist[$i]['date'] && $hist[$i - 1]['date']) {
            $gaps[] = (strtotime($hist[$i]['date']) - strtotime($hist[$i - 1]['date'])) / 86400;
        }
    }
    sort($gaps);
    $median = $gaps ? $gaps[intdiv(count($gaps), 2)] : null;
    $gran = $median === null ? 'unknown' : ($median <= 10 ? 'week' : ($median >= 25 ? 'month' : 'unknown'));
    $est = function (string $f) use ($hist, $gran): ?int {
        $vals = array_values(array_filter(array_map(fn($h) => $h[$f], $hist), fn($v) => $v !== null));
        if (!$vals) {
            return null;
        }
        if ($gran === 'week') {
            $vals = array_slice($vals, -13);
            return (int) round(array_sum($vals) / count($vals) * 30.44 / 7);
        }
        $vals = array_slice($vals, -12);
        return (int) round(array_sum($vals) / count($vals));
    };
    return ['history' => $hist, 'granularity' => $gran, 'monthlyExact' => $est('exact'), 'monthlyBroad' => $est('broad')];
}

/**
 * Bing keyword impressions for one keyword (cached 30 days, "bing-kw").
 * Returns ['ok','keyword','history','granularity','monthlyExact','monthlyBroad','cached','error'].
 */
function bing_keyword_stats(string $q, string $country, string $language): array
{
    $q = integ_norm_kw($q);
    $country = integ_clean_country($country) ?? 'us';
    $lang = bing_language($language, $country);
    $ck = $q . '|' . $country . '|' . $lang;
    $hit = integ_cache_get('bing-kw', $ck, BING_TTL);
    if ($hit) {
        return ['ok' => true, 'keyword' => $q, 'cached' => true, 'error' => null] + (array) $hit['v'];
    }
    $r = bing_call('GetKeywordStats', ['q' => $q, 'country' => $country, 'language' => $lang]);
    if (!$r['ok']) {
        return ['ok' => false, 'keyword' => $q, 'history' => [], 'granularity' => 'unknown', 'monthlyExact' => null, 'monthlyBroad' => null, 'cached' => false, 'error' => $r['error']];
    }
    $p = bing_parse_stats($r['data']);
    integ_cache_put('bing-kw', $ck, $p);
    return ['ok' => true, 'keyword' => $q, 'cached' => false, 'error' => null] + $p;
}

/**
 * Related keywords from Bing (cached 30 days, "bing-rel"). Bing rates these low quality: use for ideas only.
 * Returns ['ok','rows'=>[['keyword','exact','broad']],'error'].
 */
function bing_related_keywords(string $q, string $country, string $language): array
{
    $q = integ_norm_kw($q);
    $country = integ_clean_country($country) ?? 'us';
    $lang = bing_language($language, $country);
    $ck = $q . '|' . $country . '|' . $lang;
    $hit = integ_cache_get('bing-rel', $ck, BING_TTL);
    if ($hit) {
        return ['ok' => true, 'rows' => (array) $hit['v'], 'cached' => true, 'error' => null];
    }
    $end = gmdate('Y-m-d', integ_now() - 86400);
    $start = gmdate('Y-m-d', integ_now() - 91 * 86400);
    $r = bing_call('GetRelatedKeywords', ['q' => $q, 'country' => $country, 'language' => $lang, 'startDate' => $start, 'endDate' => $end]);
    if (!$r['ok']) {
        return ['ok' => false, 'rows' => [], 'cached' => false, 'error' => $r['error']];
    }
    $rows = [];
    foreach (bing_rows($r['data']) as $x) {
        $k = bing_field($x, ['Query', 'Keyword', 'Text']);
        if (!is_string($k) || integ_norm_kw($k) === '') {
            continue;
        }
        $rows[] = ['keyword' => integ_norm_kw($k), 'exact' => bing_num($x, ['Impressions', 'ExactImpressions']), 'broad' => bing_num($x, ['BroadImpressions'])];
    }
    integ_cache_put('bing-rel', $ck, $rows);
    return ['ok' => true, 'rows' => $rows, 'cached' => false, 'error' => null];
}

/**
 * Bing volumes for a keyword list: one GetKeywordStats call per uncached keyword, within $budget seconds.
 * Returns ['ok','rows'=>[unified rows for answered keywords],'pending'=>[keywords not reached],'error'=>?string].
 */
function bing_volumes(array $keywords, string $country, string $language, float $budget = 20.0): array
{
    $started = microtime(true);
    $rows = [];
    $pending = [];
    $err = null;
    $calls = 0;
    $l = INTEG_LABELS['bing'];
    foreach ($keywords as $k) {
        $isCached = integ_cache_get('bing-kw', $k . '|' . (integ_clean_country($country) ?? 'us') . '|' . bing_language($language, $country), BING_TTL) !== null;
        // At least one uncached keyword per call, then stop at the time budget.
        if (!$isCached && ($err !== null || ($calls > 0 && microtime(true) - $started > $budget))) {
            $pending[] = $k;
            continue;
        }
        $s = bing_keyword_stats($k, $country, $language);
        $calls += $isCached ? 0 : 1;
        if (!$s['ok']) {
            $err = $s['error'];
            $pending[] = $k;
            continue;
        }
        $rows[] = [
            'keyword' => $k, 'volume' => $s['monthlyExact'], 'source' => 'bing', 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind'],
            'competition' => null, 'competitionIndex' => null, 'lowTopOfPageBid' => null, 'highTopOfPageBid' => null, 'averageCpc' => null,
            'monthly' => [], 'history' => $s['history'], 'granularity' => $s['granularity'], 'broadVolume' => $s['monthlyBroad'], 'closeVariants' => [],
            'noData' => $s['monthlyExact'] === null, 'cached' => $s['cached'], 'fetchedAt' => gmdate('c', integ_now()),
        ];
    }
    // A failed key fails every keyword: report the error, keep the rest pending for a later call.
    return ['ok' => $err === null, 'rows' => $rows, 'pending' => $pending, 'error' => $err];
}

function bing_test(): array
{
    if (bing_key() === '') {
        return ['ok' => false, 'message' => 'Paste your Bing Webmaster API key first.'];
    }
    $r = bing_call('GetKeywordStats', ['q' => 'coffee', 'country' => 'us', 'language' => 'en-US']);
    if (!$r['ok']) {
        return ['ok' => false, 'message' => (string) $r['error']];
    }
    $p = bing_parse_stats($r['data']);
    return ['ok' => true, 'message' => 'Bing answered: ' . count($p['history']) . ' ' . ($p['granularity'] === 'unknown' ? '' : $p['granularity'] . 'ly ') . 'rows for "coffee" (United States)' . ($p['monthlyExact'] !== null ? ', about ' . number_format($p['monthlyExact']) . ' Bing searches a month' : '') . '.'];
}
