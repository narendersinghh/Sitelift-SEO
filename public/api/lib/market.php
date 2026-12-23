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
 *   seeds.json       seed keywords suggested from the website's home page (title, H1/H2, menu) for review
 *   demand.json      the keyword demand run: seeds, expansion, volume source, Wikipedia topic interest
 *   kwvol.json       search volumes from the shared integrations (Google Ads, else Bing), keyword -> row
 *
 * Research websites ("Any website", ids ext-..., see targets.php) have no Search Console: demand comes from
 * seed keywords (the target's saved keywords, else seeds read from its home page), expanded with autocomplete
 * and Google Ads keyword ideas, sized with Google Ads or Bing volumes, else Wikipedia pageviews as an interest
 * proxy, else the browser's Google Trends charts (relative only). They never run on the scheduler.
 *
 * Outbound requests go only to Google Search Console (google_api), suggestqueries.google.com,
 * google.serper.dev, api.dataforseo.com, the configured SERP provider through serp_search(), the shared
 * integrations library (integrations.php: Google Ads, Bing, Wikipedia, autocomplete, Stack Exchange) and,
 * for seed suggestions only, the website's own home page through sitescan_fetch() (public addresses only,
 * re-checked on every redirect, ports 80/443, 15 s timeout, 1.5 MB cap).
 *
 * TEST ONLY: when the environment variable SITELIFT_FAKE_MARKET points at a fixtures folder, every
 * outbound call above is answered from that folder instead (gsc/<siteId>.json holds raw rows that a
 * small Search Console emulator aggregates; autocomplete, SERP and DataForSEO answers are generated
 * deterministically; the integrations library and home pages are answered by market_fake_transport() and
 * <fixtures>/home/<host>.html). Never set it in production.
 */

require_once __DIR__ . '/integ_geo.php';

const MARKET_SUGGEST_TTL = 30 * 86400;
const MARKET_SERP_TTL = 7 * 86400;
const MARKET_QUESTION_MODIFIERS = ['how', 'what', 'why', 'when', 'where', 'which', 'who', 'can', 'is', 'does', 'best', 'vs', 'for', 'near me', 'cost'];
const MARKET_SUFFIX_MODIFIERS = ['for', 'vs', 'near me', 'cost'];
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
    // Projects use defaultCountry / defaultLanguage; research websites carry country / language.
    $country = strtolower((string) ($s['country'] ?? ($site['defaultCountry'] ?? ($site['country'] ?? 'us'))));
    $siteLang = (string) ($site['defaultLanguage'] ?? ($site['language'] ?? ''));
    $ext = function_exists('module_is_external') && module_is_external($site);
    $se = strtolower((string) ($s['seSite'] ?? 'stackoverflow'));
    return [
        'country' => preg_match('/^[a-z]{2}$/', $country) ? $country : 'us',
        'language' => preg_match('/^[a-z]{2}(-[a-z]{2})?$/i', (string) ($s['language'] ?? '')) ? strtolower((string) $s['language']) : (preg_match('/^[a-z]{2}$/i', $siteLang) ? strtolower($siteLang) : 'en'),
        // Research websites never run on the scheduler.
        'schedule' => !$ext && ($s['schedule'] ?? 'off') === 'monthly' ? 'monthly' : 'off',
        'seSite' => preg_match('/^[a-z0-9.-]{2,60}$/', $se) ? $se : 'stackoverflow',
        'demandMaxKeywords' => max(20, min(300, (int) ($s['demandMaxKeywords'] ?? 100))),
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
        $next['schedule'] = $b['schedule'] === 'monthly' && !module_is_external($site) ? 'monthly' : 'off';
    }
    if (isset($b['seSite'])) {
        $se = strtolower(trim((string) $b['seSite']));
        if (!preg_match('/^[a-z0-9.-]{2,60}$/', $se)) {
            json_error(422, 'BAD_VALUE', 'Stack Exchange site must be a name such as stackoverflow or diy.');
        }
        $next['seSite'] = $se;
    }
    foreach (['targetPosition' => [1, 10], 'maxSeeds' => [1, 25], 'maxSuggestRequests' => [10, 500], 'maxSerpRequests' => [0, 50], 'dataforseoMaxKeywords' => [1, 1000], 'demandMaxKeywords' => [20, 300]] as $k => [$lo, $hi]) {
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

/** Autocomplete sources besides Google that the expansion can ask (shared integrations library, Settings > Integrations). */
const MARKET_EXTRA_SOURCES = ['youtube', 'bing', 'duckduckgo', 'amazon'];
/** Question words asked of the extra sources (a short list, so request volumes stay low). */
const MARKET_EXTRA_MODIFIERS = ['how', 'what', 'why', 'best', 'vs'];
const MARKET_SE_SEEDS = 5;

/**
 * The queue for a run: base autocomplete for every seed, then the extra autocomplete sources (seed plus a few
 * question words), then question modifiers, then a-z (all capped together), then SERP, then Stack Exchange.
 * $extra: ['sources' => [youtube|bing|duckduckgo|amazon], 'se' => bool].
 */
function market_build_queue(array $seeds, bool $az, bool $questions, bool $serp, array $set, array $prov, array $extra = []): array
{
    $ac = [];
    foreach ($seeds as $s) {
        $ac[] = ['q' => $s, 'kind' => 'autocomplete', 'seed' => $s];
    }
    $sources = array_values(array_intersect(MARKET_EXTRA_SOURCES, (array) ($extra['sources'] ?? [])));
    foreach ($sources as $src) {
        foreach ($seeds as $s) {
            $ac[] = ['q' => $s, 'kind' => 'ac_extra', 'src' => $src, 'seed' => $s];
            if ($questions) {
                foreach (MARKET_EXTRA_MODIFIERS as $m) {
                    $ac[] = ['q' => $m === 'vs' ? "{$s} vs" : "{$m} {$s}", 'kind' => 'ac_extra', 'src' => $src, 'seed' => $s];
                }
            }
        }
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
    if (!empty($extra['se'])) {
        foreach (array_slice($seeds, 0, MARKET_SE_SEEDS) as $s) {
            $sq[] = ['q' => $s, 'kind' => 'stackexchange', 'seed' => $s];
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
        'sources' => array_values(array_merge(['google'], (array) ($j['sources'] ?? []))), 'seSite' => $j['seSite'] ?? null,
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
    if (module_is_external($site)) {
        market_external_throttle($me, 'expand');
    }
    // Extra sources and Stack Exchange only when the integrations library has them switched on.
    $integ = market_integrations_public();
    $sources = array_values(array_filter(array_intersect(MARKET_EXTRA_SOURCES, array_map('strval', (array) ($b['sources'] ?? []))), fn($x) => !empty($integ['autocomplete']['sources'][$x]) && !empty($integ['autocomplete']['enabled'])));
    $se = !empty($b['stackexchange']) && !empty($integ['stackexchange']);
    $queue = market_build_queue($seeds, !empty($b['az']), !empty($b['questions']), !empty($b['serp']), $set, $prov, ['sources' => $sources, 'se' => $se]);
    $job = [
        'id' => new_id('mx'), 'startedAt' => gmdate('c'), 'updatedAt' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''),
        'status' => 'running', 'seeds' => $seeds, 'queue' => $queue, 'pos' => 0, 'results' => [],
        'requests' => 0, 'cached' => 0, 'credits' => 0, 'errors' => [], 'consecutiveErrors' => 0,
        'autocomplete' => $prov['autocomplete'], 'serpProvider' => $prov['serpReady'] ? $prov['serp'] : null,
        'country' => $set['country'], 'language' => $set['language'], 'device' => ($site['defaultDevice'] ?? 'desktop') === 'mobile' ? 'mobile' : 'desktop',
        'sources' => $sources, 'seSite' => $se ? $set['seSite'] : null,
    ];
    module_write('market', $sid, 'job', $job);
    return market_job_public($job);
}

function market_add_idea(array &$res, string $text, string $source, string $seed, ?array $meta = null): void
{
    if ($text === '' || mb_strlen($text) < 3) {
        return;
    }
    $e = $res[$text] ?? ['text' => $text, 'sources' => [], 'seeds' => []];
    if ($meta !== null) {
        $e['meta'] = $meta;
    }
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
            if ($it['kind'] === 'ac_extra' || $it['kind'] === 'stackexchange') {
                [$cached, $err] = market_expand_integ_item($job, $it);
            } elseif ($it['kind'] === 'serp') {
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

/**
 * One extra-source autocomplete request or one Stack Exchange search (shared integrations library: paced,
 * cached 30 / 7 days). Adds ideas to the job. Returns [cached, error|null].
 */
function market_expand_integ_item(array &$job, array $it): array
{
    if (!market_integ()) {
        return [false, 'The integrations library is not installed.'];
    }
    if ($it['kind'] === 'stackexchange') {
        $r = se_questions((string) $it['q'], (string) ($job['seSite'] ?? 'stackoverflow'), 10);
        foreach ((array) $r['items'] as $q) {
            $t = market_clean_text((string) ($q['title'] ?? ''), 160);
            market_add_idea($job['results'], $t, 'stackexchange', (string) $it['seed'], [
                'link' => $q['link'] ?? null, 'score' => $q['score'] ?? null, 'answers' => $q['answers'] ?? null, 'views' => $q['views'] ?? null, 'site' => (string) ($job['seSite'] ?? ''),
            ]);
        }
        return [!empty($r['cached']), $r['ok'] ? null : (string) $r['error']];
    }
    $src = (string) ($it['src'] ?? '');
    $r = autocomplete_multi((string) $it['q'], [$src], (string) $job['country'], (string) $job['language']);
    $res = $r['sources'][$src] ?? ['ok' => false, 'items' => [], 'error' => 'No answer.', 'cached' => false];
    foreach ((array) $res['items'] as $t) {
        market_add_idea($job['results'], market_clean_text($t), $src, (string) $it['seed']);
    }
    return [!empty($res['cached']), $res['ok'] ? null : (string) $res['error']];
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
            if (isset($i['meta'])) {
                $by[$t]['meta'] = $i['meta'];
            }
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
            $out[$k] = is_file(market_fake_dir() . '/gsc/fail-' . $k) ? [503, ['error' => ['code' => 503, 'message' => 'Test failure']]] : market_fake_gsc((string) $site['id'], $r);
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
                throw new RuntimeException($e->getMessage());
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
        $old = module_read('market', $sid, 'gsc', null);
        $sameBrand = is_array($old) && ($old['brandTerms'] ?? null) == $brandTerms;
        if ($errors && is_array($old)) {
            $topPages = $topPages ?: (array) ($old['topPages'] ?? []);
            // A request failed whose answer the stored data does have: series and windows of different fetches do not
            // compare, so the stored set stays as it is and the next refresh tries again (at most 45 days).
            $lost = array_filter(array_keys($wins), fn($k) => $windows[$k] === null && is_array($old['windows'][$k] ?? null));
            $lost = $lost || ($sameBrand && array_filter(['brand', 'nonBrand'], fn($k) => isset($res[$k]) && $daily[$k] === null && is_array($old['daily'][$k] ?? null)));
            if ($lost && $sameBrand && strtotime((string) $old['fetchedAt']) > time() - 45 * 86400) {
                $old['errors'] = array_merge($errors, ['the data fetched on ' . substr((string) $old['fetchedAt'], 0, 10) . ' is kept']);
                module_write('market', $sid, 'gsc', $old);
                return $old;
            }
        }
        // Keep older stored days so history grows past Search Console's 16 months.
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
    $geo = ads_geo_constant((string) $set['country']); // DataForSEO uses Google's country ids
    $loc = $geo === null ? null : (int) substr($geo, strrpos($geo, '/') + 1);
    if ($loc === null) {
        json_error(422, 'UNSUPPORTED_COUNTRY', 'DataForSEO volumes are not available here for the country "' . $set['country'] . '". Change the country in settings.');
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

/* --------------------------------- Shared integrations --------------------------------- */

/** Load the shared keyword-data library (integrations.php) when it is installed. */
function market_integ(): bool
{
    static $ok = null;
    if ($ok === null) {
        $ok = is_file(__DIR__ . '/integrations.php');
        if ($ok) {
            require_once __DIR__ . '/integrations.php';
        }
    }
    return $ok;
}

/**
 * Where demand size and seasonality come from, in fallback order: Google Ads monthly volumes when connected,
 * else Bing keyword stats when a key is saved, else Wikipedia pageviews (interest proxy), else the browser's
 * Google Trends charts (relative 0 to 100, no absolute demand).
 */
function market_demand_source(): string
{
    if (!market_integ()) {
        return 'trends';
    }
    $v = kw_volume_source();
    if ($v !== 'none') {
        return $v;
    }
    return !empty(integ_settings()['wikipedia']['enabled']) ? 'wikipedia' : 'trends';
}

const MARKET_DEMAND_LABELS = [
    'google_ads' => ['kind' => 'third_party', 'label' => 'Third party: Google Ads (rounded)'],
    'bing' => ['kind' => 'third_party', 'label' => 'Third party: Bing (Bing searches only)'],
    'wikipedia' => ['kind' => 'measured', 'label' => 'Measured: Wikipedia pageviews (proxy for interest)'],
    'trends' => ['kind' => 'third_party', 'label' => 'Third party: Google Trends (relative 0-100)'],
];

/** What the Market screens may use from Settings > Integrations (no secrets). */
function market_integrations_public(): array
{
    $src = market_demand_source();
    $out = [
        'available' => market_integ(), 'volumeSource' => 'none', 'volumeLabel' => 'No volume source connected', 'demandSource' => $src,
        'demandLabel' => MARKET_DEMAND_LABELS[$src]['label'], 'ideas' => false, 'autocomplete' => ['enabled' => false, 'sources' => ['google' => true]],
        'wikipedia' => false, 'trendsRss' => false, 'stackexchange' => false,
    ];
    if (!$out['available']) {
        return $out;
    }
    $s = integ_public_status();
    return [
        'volumeSource' => $s['volumeSource'], 'volumeLabel' => $s['volumeLabel'], 'ideas' => (bool) $s['ideas'], 'autocomplete' => $s['autocomplete'],
        'wikipedia' => (bool) $s['wikipedia'], 'trendsRss' => (bool) $s['trendsRss'], 'stackexchange' => (bool) $s['stackexchange'],
    ] + $out;
}

/** Per-user limits for research websites (any public website): $kind 'derive' | 'demand' | 'expand' | 'volumes'. */
function market_external_throttle(array $me, string $kind): void
{
    $uid = (string) ($me['id'] ?? '');
    $limits = ['derive' => 20, 'demand' => 20, 'expand' => 20, 'volumes' => 60];
    throttle('market-ext-' . $kind . ':' . $uid, $limits[$kind] ?? 20, 3600);
    throttle('market-ext-day:' . $uid, 300, 86400);
}

/* --------------------------------- Seeds from the home page --------------------------------- */

/** Menu and boilerplate words that are never seed keywords. */
const MARKET_GENERIC_PHRASES = [
    'home', 'homepage', 'home page', 'about', 'about us', 'who we are', 'contact', 'contact us', 'get in touch', 'blog', 'news', 'latest news', 'login', 'log in',
    'sign in', 'sign up', 'register', 'my account', 'account', 'cart', 'basket', 'checkout', 'search', 'menu', 'main menu', 'faq', 'faqs', 'help', 'support',
    'careers', 'jobs', 'privacy', 'privacy policy', 'terms', 'terms of service', 'terms and conditions', 'cookies', 'cookie policy', 'sitemap', 'more', 'read more',
    'learn more', 'shop', 'store', 'shop now', 'products', 'our products', 'services', 'our services', 'solutions', 'resources', 'company', 'team', 'our team',
    'gallery', 'portfolio', 'testimonials', 'reviews', 'get a quote', 'request a quote', 'get started', 'book now', 'call us', 'skip to content', 'view all',
    'see all', 'all', 'back', 'next', 'previous', 'follow us', 'newsletter', 'subscribe', 'events', 'press', 'partners', 'downloads', 'english', 'welcome',
    'home page', 'industries', 'locations', 'case studies', 'insights', 'media', 'investors', 'legal', 'accessibility', 'open menu', 'close', 'toggle navigation',
];
const MARKET_COMPANY_SUFFIXES = ['ltd', 'ltd.', 'limited', 'inc', 'inc.', 'llc', 'gmbh', 'plc', 'pvt', 'pvt.', 'co.', 'corp', 'corp.', 'llp', 'bv', 'sa', 'ag', 'srl', 'pty'];
/** Words that mark a sentence or a call to action rather than a keyword. */
const MARKET_SENTENCE_WORDS = ['we', 'our', 'you', 'your', 'us', 'i', 'my', 'me', "we're", "you're", 'let', "let's", 'click', 'here'];

/** Title, meta description, H1, H2, menu links and lang of a page. */
function market_page_parts(string $html): array
{
    $out = ['title' => '', 'description' => '', 'siteName' => '', 'h1' => [], 'h2' => [], 'nav' => [], 'lang' => ''];
    if (trim($html) === '') {
        return $out;
    }
    $prev = libxml_use_internal_errors(true);
    $doc = new DOMDocument();
    $doc->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    $x = new DOMXPath($doc);
    $clean = fn($v) => trim(preg_replace('/\s+/u', ' ', html_entity_decode((string) $v, ENT_QUOTES | ENT_HTML5, 'UTF-8')) ?? '');
    $out['title'] = mb_substr($clean($x->evaluate('string(//title)')), 0, 300);
    $out['lang'] = strtolower(substr($clean($x->evaluate('string(//html/@lang)')), 0, 2));
    $out['description'] = mb_substr($clean($x->evaluate("string(//meta[@name='description']/@content)")), 0, 400);
    $out['siteName'] = mb_substr($clean($x->evaluate("string(//meta[@property='og:site_name']/@content)")), 0, 120);
    foreach ($x->query('//script|//style|//noscript|//svg|//template') as $n) {
        $n->parentNode?->removeChild($n);
    }
    foreach (['h1' => '//h1', 'h2' => '//h2', 'nav' => '//nav//a|//header//a|//*[@role="navigation"]//a'] as $k => $q) {
        foreach ($x->query($q) as $n) {
            $t = $clean($n->textContent);
            if ($t !== '' && mb_strlen($t) <= 160 && !in_array($t, $out[$k], true) && count($out[$k]) < 60) {
                $out[$k][] = $t;
            }
        }
    }
    return $out;
}

/**
 * Brand names of a website: whole phrases (the host's first label with hyphens as spaces, og:site_name) and
 * single brand words (the label itself, the label without hyphens, and its first part: "acme" of acme-valves).
 * Later parts such as "valves" usually describe the market, so they are kept.
 */
function market_brand_words(string $host, string $siteName = ''): array
{
    $host = (string) preg_replace('/^www\./', '', strtolower(explode(':', $host)[0]));
    $label = explode('.', $host)[0] ?? '';
    $parts = preg_split('/[-_]+/', $label) ?: [];
    $site = mb_strtolower(trim($siteName));
    $words = [$label, str_replace(['-', '_'], '', $label), $parts[0] ?? '', explode(' ', $site)[0] ?? '', str_replace(' ', '', $site)];
    $phrases = [implode(' ', $parts), $site];
    $keep = fn(array $l) => array_values(array_unique(array_filter($l, fn($w) => mb_strlen((string) $w) >= 3)));
    return ['words' => $keep($words), 'phrases' => $keep($phrases)];
}

/** Split a title or heading into keyword-sized phrases. */
function market_phrase_candidates(string $text): array
{
    $text = mb_strtolower($text);
    $parts = preg_split('/\s+[|\-–—:·•»\/]\s+|[|–—·•»]|[,;!?()\[\]]|\.\s/u', $text) ?: [];
    $out = [];
    foreach ($parts as $p) {
        $p = trim(preg_replace('/[^\p{L}\p{N}\s\'&.-]/u', ' ', $p) ?? '');
        $p = trim(preg_replace('/\s+/u', ' ', $p) ?? '', " .-'");
        if ($p === '') {
            continue;
        }
        $words = explode(' ', $p);
        if (count($words) > 6) {
            // Long headings: keep the part before "for", "in", "with" when that is short enough.
            $cut = preg_split('/\s(?:for|in|with|and|to|from|that|which)\s/u', $p) ?: [];
            foreach ($cut as $c) {
                $c = trim($c);
                if ($c !== '' && count(explode(' ', $c)) <= 6) {
                    $out[] = $c;
                }
            }
            continue;
        }
        // "ball valves & gate valves" -> two seeds, when every part has two words or more.
        $and = preg_split('/\s(?:&|and|\+)\s/u', $p) ?: [$p];
        if (count($and) > 1 && !array_filter($and, fn($x) => count(explode(' ', trim($x))) < 2)) {
            foreach ($and as $x) {
                $out[] = trim($x);
            }
            continue;
        }
        $out[] = $p;
    }
    return $out;
}

/**
 * Seed keywords from a home page: title segments and H1 (3 points), H2 (2), menu links (1), already saved
 * keywords first. Brand names, menu boilerplate, sentences and phrases over 6 words are dropped.
 * Returns [['text', 'from' => [saved|title|h1|h2|nav], 'score']] best first, at most $max.
 */
function market_derive_seeds(array $parts, string $host, array $saved = [], int $max = 40): array
{
    $brand = market_brand_words($host, (string) ($parts['siteName'] ?? ''));
    $by = [];
    $order = 0;
    $add = function (string $text, string $from, int $pts) use (&$by, &$order, $brand) {
        $t = market_clean_text($text, 80);
        $t = trim(preg_replace('/[^\p{L}\p{N}\s\'&.-]/u', ' ', $t) ?? '');
        $t = trim(preg_replace('/\s+/u', ' ', $t) ?? '', " .-'&");
        if ($from !== 'saved') {
            // Drop brand names, keep the rest ("acme ball valves" -> "ball valves").
            foreach ($brand['phrases'] as $ph) {
                $t = trim(preg_replace('/(^|\s)' . preg_quote($ph, '/') . '(\s|$)/u', ' ', $t) ?? $t);
            }
            $words = explode(' ', $t);
            $t = implode(' ', array_values(array_filter($words, fn($w) => !in_array($w, $brand['words'], true) && !in_array($w, MARKET_COMPANY_SUFFIXES, true))));
            if (array_intersect(explode(' ', $t), MARKET_SENTENCE_WORDS) || in_array($t, MARKET_GENERIC_PHRASES, true) || preg_match('/^[\d\s.&\'-]+$/u', $t)
                || mb_strlen($t) < 3 || count(explode(' ', $t)) > 6 || preg_match('/(www\.|https?|\.com\b|@)/u', $t)) {
                return;
            }
        } elseif ($t === '') {
            return;
        }
        if (!isset($by[$t])) {
            $by[$t] = ['text' => $t, 'from' => [], 'score' => 0, 'o' => $order++];
        }
        if (!in_array($from, $by[$t]['from'], true)) {
            $by[$t]['from'][] = $from;
            $by[$t]['score'] += $pts;
        }
    };
    foreach ($saved as $k) {
        $add((string) $k, 'saved', 10);
    }
    foreach (market_phrase_candidates((string) ($parts['title'] ?? '')) as $p) {
        $add($p, 'title', 3);
    }
    foreach ((array) ($parts['h1'] ?? []) as $h) {
        foreach (market_phrase_candidates((string) $h) as $p) {
            $add($p, 'h1', 3);
        }
    }
    foreach ((array) ($parts['h2'] ?? []) as $h) {
        foreach (market_phrase_candidates((string) $h) as $p) {
            $add($p, 'h2', 2);
        }
    }
    foreach ((array) ($parts['nav'] ?? []) as $h) {
        foreach (market_phrase_candidates((string) $h) as $p) {
            $add($p, 'nav', 1);
        }
    }
    $list = array_values($by);
    usort($list, fn($a, $b) => $b['score'] <=> $a['score'] ?: $a['o'] <=> $b['o']);
    return array_map(fn($x) => ['text' => $x['text'], 'from' => $x['from'], 'score' => $x['score']], array_slice($list, 0, $max));
}

/** The address whose home page seeds are read from: the research website's URL, or https://<domain>/ for a project. */
function market_home_url(array $site): string
{
    if (!empty($site['url']) && preg_match('#^https?://#i', (string) $site['url'])) {
        $p = parse_url((string) $site['url']);
        return strtolower((string) $p['scheme']) . '://' . $p['host'] . (isset($p['port']) ? ':' . $p['port'] : '') . '/';
    }
    $d = strtolower(trim((string) ($site['domain'] ?? '')));
    $d = explode('/', (string) preg_replace('#^https?://#', '', $d))[0];
    return $d === '' ? '' : 'https://' . $d . '/';
}

/** Read the home page (public addresses only) and suggest seeds. Saves and returns the seeds.json record. */
function market_seeds_derive(array $me, array $site): array
{
    $sid = (string) $site['id'];
    $url = market_home_url($site);
    if ($url === '') {
        json_error(422, 'NO_DOMAIN', 'This project has no domain to read.');
    }
    throttle('market-derive:' . $sid, 10, 3600);
    market_external_throttle($me, 'derive');
    $host = (string) parse_url($url, PHP_URL_HOST);
    if (market_fake_dir()) {
        $r = market_fake_home($host, $url);
    } else {
        $r = sitescan_fetch($url);
    }
    $parts = $r['status'] === 200 && $r['body'] !== '' ? market_page_parts($r['body']) : market_page_parts('');
    $saved = module_is_external($site) ? (array) ($site['keywords'] ?? []) : [];
    $seeds = market_derive_seeds($parts, $host, $saved);
    $error = null;
    if ($r['status'] !== 200 || $r['body'] === '') {
        $error = 'Could not read the home page: ' . sitescan_reason($r) . '.';
    } elseif (!array_filter($seeds, fn($x) => !in_array('saved', $x['from'], true))) {
        $error = 'The home page has no title, headings or menu words that look like keywords. Add seeds by hand.';
    }
    $rec = [
        'at' => gmdate('c'), 'url' => $url, 'finalUrl' => (string) $r['url'], 'status' => (int) $r['status'], 'title' => $parts['title'],
        'h1' => array_slice($parts['h1'], 0, 5), 'lang' => $parts['lang'], 'seeds' => $seeds, 'error' => $error,
    ];
    module_write('market', $sid, 'seeds', $rec);
    log_activity('market_seeds', 'Suggested Market seed keywords from the home page of ' . $host, module_is_external($site) ? null : $sid, $me);
    return $rec;
}

/* --------------------------------- Keyword demand (seeds -> volumes) --------------------------------- */

/** Compact a shared-library volume row for kwvol.json: monthly as [[YYYY-MM, searches]] (up to 48 months). */
function market_vol_row(array $r): array
{
    $monthly = [];
    foreach ((array) ($r['monthly'] ?? []) as $m) {
        if (is_array($m) && isset($m['month'])) {
            $monthly[] = [(string) $m['month'], isset($m['searches']) ? (int) $m['searches'] : null];
        } elseif (is_array($m) && isset($m[0])) {
            $monthly[] = [(string) $m[0], isset($m[1]) ? (int) $m[1] : null];
        }
    }
    if (!$monthly && ($r['source'] ?? '') === 'bing') {
        // Bing: weekly (or monthly) impressions summed per calendar month; partial first and last months dropped.
        $by = [];
        foreach ((array) ($r['history'] ?? []) as $h) {
            $d = is_array($h) ? ($h['date'] ?? ($h[0] ?? null)) : null;
            $v = is_array($h) ? ($h['exact'] ?? ($h[1] ?? null)) : null;
            if (is_string($d) && $v !== null) {
                $by[substr($d, 0, 7)] = ($by[substr($d, 0, 7)] ?? 0) + (int) $v;
            }
        }
        ksort($by);
        if (($r['granularity'] ?? '') === 'week' && count($by) > 2) {
            $by = array_slice($by, 1, -1, true);
        }
        foreach ($by as $m => $v) {
            $monthly[] = [$m, $v];
        }
    }
    usort($monthly, fn($a, $b) => strcmp($a[0], $b[0]));
    return [
        'keyword' => (string) $r['keyword'], 'volume' => isset($r['volume']) ? (int) $r['volume'] : null, 'source' => (string) ($r['source'] ?? 'none'),
        'competition' => $r['competition'] ?? null, 'competitionIndex' => isset($r['competitionIndex']) ? (int) $r['competitionIndex'] : null,
        'lowBid' => isset($r['lowTopOfPageBid']) ? (float) $r['lowTopOfPageBid'] : null, 'highBid' => isset($r['highTopOfPageBid']) ? (float) $r['highTopOfPageBid'] : null,
        'cpc' => isset($r['averageCpc']) ? (float) $r['averageCpc'] : null, 'broadVolume' => isset($r['broadVolume']) ? (int) $r['broadVolume'] : null,
        'monthly' => array_slice($monthly, -48), 'noData' => !empty($r['noData']), 'fetchedAt' => $r['fetchedAt'] ?? gmdate('c'),
    ];
}

/** Merge volume rows into kwvol.json. A different source, country or language starts a new store. */
function market_kwvol_merge(string $sid, string $source, string $country, string $language, array $rows): array
{
    $store = module_read('market', $sid, 'kwvol', null);
    if (!is_array($store) || ($store['source'] ?? '') !== $source || ($store['country'] ?? '') !== $country || ($store['language'] ?? '') !== $language) {
        $store = ['source' => $source, 'label' => MARKET_DEMAND_LABELS[$source]['label'] ?? $source, 'country' => $country, 'language' => $language, 'items' => []];
    }
    foreach ($rows as $r) {
        if (!is_array($r) || !isset($r['keyword']) || !empty($r['error'])) {
            continue;
        }
        $row = market_vol_row($r);
        $store['items'][$row['keyword']] = $row;
    }
    if (count($store['items']) > 3000) {
        $store['items'] = array_slice($store['items'], -3000, null, true);
    }
    $store['updatedAt'] = gmdate('c');
    module_write('market', $sid, 'kwvol', $store);
    return $store;
}

/** POST volumes/lookup {keywords[]}: Google Ads, else Bing (time budget; call again with pending). */
function market_volumes_lookup(array $me, array $site, array $b): array
{
    if (!market_integ()) {
        json_error(501, 'NOT_READY', 'The integrations library is not installed.');
    }
    $sid = (string) $site['id'];
    $set = market_settings_raw($site);
    $src = kw_volume_source();
    if ($src === 'none') {
        json_error(422, 'NOT_CONNECTED', 'Connect Google Ads or Bing in Settings > Integrations to see search volumes.');
    }
    $kws = market_volume_keywords($b['keywords'] ?? [], 200);
    if (!$kws) {
        json_error(422, 'NO_KEYWORDS', 'Choose at least one keyword (at most 80 characters and 10 words each).');
    }
    if (!empty($b['continue'])) {
        // Follow-up calls for Bing's pending keywords: a higher limit, but still a limit.
        throttle('market-kwvol-more:' . (string) ($me['id'] ?? ''), 200, 3600);
    } else {
        throttle('market-kwvol:' . $sid, 30, 3600);
        throttle('market-kwvol-user:' . (string) ($me['id'] ?? ''), 60, 3600);
        if (module_is_external($site)) {
            market_external_throttle($me, 'volumes');
        }
    }
    $r = kw_volume_lookup($kws, $set['country'], $set['language'], ['budget' => 20]);
    $store = market_kwvol_merge($sid, (string) $r['source'], $set['country'], $set['language'], (array) $r['rows']);
    return [
        'kwvol' => $store, 'pending' => array_values((array) ($r['pending'] ?? [])), 'error' => $r['error'] ?? null, 'hint' => $r['hint'] ?? null,
        'source' => $r['source'], 'label' => $r['label'], 'fallbackFrom' => $r['fallbackFrom'] ?? null, 'fallbackReason' => $r['fallbackReason'] ?? null,
    ];
}

function market_demand_public(?array $d): ?array
{
    if (!is_array($d)) {
        return null;
    }
    $out = $d;
    $out['keywords'] = array_values((array) ($d['keywords'] ?? []));
    unset($out['expandPos']);
    $out['pendingCount'] = count((array) ($d['pending'] ?? []));
    unset($out['pending']);
    return $out;
}

/** POST demand/start {seeds?, expand?, ideas?, wiki?}: a new demand run for the website. */
function market_demand_start(array $me, array $site, array $b): array
{
    $sid = (string) $site['id'];
    $ext = module_is_external($site);
    $set = market_settings_raw($site);
    market_integ();
    $seeds = market_seed_list(array_key_exists('seeds', $b) ? $b['seeds'] : ($ext ? ($site['keywords'] ?? []) : []), 25);
    if (!$seeds) {
        json_error(422, 'NO_SEEDS', $ext ? 'Save at least one seed keyword for this website first.' : 'Add at least one seed term (2 characters or more).');
    }
    $cur = module_read('market', $sid, 'demand', null);
    if (is_array($cur) && ($cur['status'] ?? '') === 'running' && strtotime((string) $cur['updatedAt']) > time() - 600) {
        json_error(409, 'JOB_RUNNING', 'A demand run is already in progress for this website.');
    }
    throttle('market-demand:' . $sid, 10, 3600);
    if ($ext) {
        market_external_throttle($me, 'demand');
    }
    $integ = market_integrations_public();
    $source = market_demand_source();
    $keywords = [];
    foreach ($seeds as $s) {
        $keywords[$s] = ['keyword' => $s, 'from' => ['seed'], 'seed' => $s];
    }
    $job = [
        'id' => new_id('md'), 'startedAt' => gmdate('c'), 'updatedAt' => gmdate('c'), 'by' => (string) ($me['name'] ?? $me['email'] ?? ''),
        'status' => 'running', 'phase' => 'expand', 'external' => $ext, 'country' => $set['country'], 'language' => $set['language'],
        'homeUrl' => market_home_url($site),
        'seeds' => $seeds, 'maxKeywords' => $set['demandMaxKeywords'],
        'options' => [
            'expand' => !array_key_exists('expand', $b) || !empty($b['expand']),
            'ideas' => (!array_key_exists('ideas', $b) || !empty($b['ideas'])) && $integ['ideas'],
            'wiki' => (!array_key_exists('wiki', $b) || !empty($b['wiki'])) && $integ['wikipedia'],
        ],
        'source' => $source, 'sourceLabel' => MARKET_DEMAND_LABELS[$source]['label'], 'sourceKind' => MARKET_DEMAND_LABELS[$source]['kind'],
        'volumeSource' => $integ['volumeSource'], 'keywords' => $keywords, 'expandPos' => 0, 'pending' => null,
        'ideas' => null, 'volume' => ['label' => $integ['volumeLabel'], 'error' => null, 'hint' => null, 'fallbackFrom' => null, 'fallbackReason' => null, 'lookedUp' => 0],
        'wiki' => ['topics' => array_slice($seeds, 0, 5), 'pos' => 0, 'items' => []],
        'errors' => [], 'requests' => 0,
    ];
    module_write('market', $sid, 'demand', $job);
    return market_demand_public($job);
}

function market_demand_add_kw(array &$job, string $kw, string $from, string $seed): bool
{
    $kw = market_volume_keywords([$kw], 1)[0] ?? '';
    if ($kw === '') {
        return false;
    }
    if (isset($job['keywords'][$kw])) {
        if (!in_array($from, $job['keywords'][$kw]['from'], true)) {
            $job['keywords'][$kw]['from'][] = $from;
        }
        return true;
    }
    if (count($job['keywords']) >= (int) $job['maxKeywords']) {
        return false;
    }
    $job['keywords'][$kw] = ['keyword' => $kw, 'from' => [$from], 'seed' => $seed];
    return true;
}

/**
 * Run the next part of a demand run for at most $budget seconds. Phases: expand (Google autocomplete for each
 * seed, then Google Ads keyword ideas when connected), volumes (kw_volume_lookup: Google Ads, else Bing in
 * time-boxed batches), wiki (Wikipedia interest for up to 5 main topics), done.
 */
function market_demand_step(string $sid, float $budget = 20.0): ?array
{
    return with_lock('market-demand-' . $sid, function () use ($sid, $budget) {
        $job = module_read('market', $sid, 'demand', null);
        if (!is_array($job) || $job['status'] !== 'running') {
            return $job;
        }
        if (!market_integ()) {
            $job['status'] = 'error';
            $job['errors'][] = 'The integrations library is not installed.';
            module_write('market', $sid, 'demand', $job);
            return $job;
        }
        $t0 = microtime(true);
        $left = fn() => $budget - (microtime(true) - $t0);
        while ($job['status'] === 'running' && $left() > 0) {
            if ($job['phase'] === 'expand') {
                if ($job['options']['expand'] && $job['expandPos'] < count($job['seeds'])) {
                    $seed = $job['seeds'][$job['expandPos']];
                    $r = autocomplete_multi($seed, ['google'], $job['country'], $job['language']);
                    $g = $r['sources']['google'] ?? ['ok' => false, 'items' => [], 'error' => 'No answer.', 'cached' => false];
                    $job['requests'] += empty($g['cached']) ? 1 : 0;
                    if (!$g['ok']) {
                        $job['errors'][] = $seed . ': ' . $g['error'];
                    }
                    $n = 0;
                    foreach ((array) $g['items'] as $t) {
                        if ($n >= 6) {
                            break;
                        }
                        if (market_demand_add_kw($job, (string) $t, 'autocomplete', $seed)) {
                            $n++;
                        }
                    }
                    $job['expandPos']++;
                    continue;
                }
                if ($job['options']['ideas'] && $job['ideas'] === null) {
                    $seed = ['keywords' => array_slice($job['seeds'], 0, 20), 'country' => $job['country'], 'language' => $job['language'], 'limit' => 100];
                    if (!empty($job['homeUrl'])) {
                        $seed['url'] = $job['homeUrl'];
                    }
                    $r = kw_ideas($seed);
                    $job['requests'] += empty($r['cached']) ? 1 : 0;
                    $added = 0;
                    foreach ((array) $r['rows'] as $row) {
                        if (market_demand_add_kw($job, (string) $row['keyword'], 'ideas', '')) {
                            $added++;
                        }
                    }
                    if ($r['rows']) {
                        // Ideas come with their own metrics: store them so the volume phase does not ask again.
                        market_kwvol_merge($sid, 'google_ads', $job['country'], $job['language'], (array) $r['rows']);
                        $job['ideaKeywords'] = array_values(array_filter(array_map(fn($x) => (string) $x['keyword'], (array) $r['rows']), fn($k) => isset($job['keywords'][$k])));
                    }
                    $job['ideas'] = ['ok' => (bool) $r['ok'], 'error' => $r['error'] ?? null, 'count' => count((array) $r['rows']), 'added' => $added, 'label' => $r['label'] ?? ''];
                    if (!$r['ok'] && !empty($r['error'])) {
                        $job['errors'][] = 'Google Ads keyword ideas: ' . $r['error'];
                    }
                    continue;
                }
                $job['phase'] = 'volumes';
                continue;
            }
            if ($job['phase'] === 'volumes') {
                if ($job['volumeSource'] === 'none') {
                    $job['phase'] = 'wiki';
                    continue;
                }
                if ($job['pending'] === null) {
                    // Keywords that came from Google Ads ideas already have their metrics; the rest are looked up
                    // (answers are cached for 30 days by the integrations library).
                    $known = $job['volumeSource'] === 'google_ads' ? array_flip((array) ($job['ideaKeywords'] ?? [])) : [];
                    $job['pending'] = array_values(array_filter(array_keys($job['keywords']), fn($k) => !isset($known[$k])));
                }
                if (!$job['pending']) {
                    $job['phase'] = 'wiki';
                    continue;
                }
                $r = kw_volume_lookup($job['pending'], $job['country'], $job['language'], ['budget' => max(3.0, $left())]);
                if ($r['source'] === 'none') {
                    $job['volumeSource'] = 'none';
                    $job['phase'] = 'wiki';
                    continue;
                }
                market_kwvol_merge($sid, (string) $r['source'], $job['country'], $job['language'], (array) $r['rows']);
                $job['volume'] = ['label' => $r['label'], 'error' => $r['error'] ?? null, 'hint' => $r['hint'] ?? null, 'fallbackFrom' => $r['fallbackFrom'] ?? null,
                    'fallbackReason' => $r['fallbackReason'] ?? null, 'lookedUp' => (int) ($job['volume']['lookedUp'] ?? 0) + count((array) $r['rows'])];
                if ($r['source'] !== $job['volumeSource']) {
                    // Google Ads failed and Bing answered: the run continues with Bing.
                    $job['volumeSource'] = $r['source'];
                    $job['source'] = $r['source'];
                    $job['sourceLabel'] = MARKET_DEMAND_LABELS[$r['source']]['label'] ?? $job['sourceLabel'];
                }
                $job['pending'] = array_values((array) ($r['pending'] ?? []));
                if (!empty($r['error'])) {
                    $job['errors'][] = 'Search volume: ' . $r['error'];
                    if (!$r['rows']) {
                        $job['pending'] = [];
                    }
                }
                if (!$job['pending']) {
                    $job['phase'] = 'wiki';
                }
                continue;
            }
            if ($job['phase'] === 'wiki') {
                if ($job['options']['wiki'] && $job['wiki']['pos'] < count($job['wiki']['topics'])) {
                    $topic = $job['wiki']['topics'][$job['wiki']['pos']];
                    $w = wiki_interest($topic, explode('-', $job['language'])[0]);
                    $job['wiki']['items'][] = [
                        'topic' => $topic, 'ok' => (bool) $w['ok'], 'article' => $w['article'], 'url' => $w['url'], 'avgDaily' => $w['avgDaily'],
                        'monthly' => array_map(fn($x) => [$x['month'], (int) $x['views']], (array) $w['monthly']), 'yoyChangePct' => $w['yoyChangePct'],
                        'seasonality' => $w['seasonality'] ? array_map(fn($x) => [(int) $x['month'], $x['index']], $w['seasonality']) : null,
                        'peakMonth' => $w['peakMonth'], 'error' => $w['error'],
                    ];
                    $job['wiki']['pos']++;
                    continue;
                }
                $job['phase'] = 'done';
                $job['status'] = 'done';
                $job['finishedAt'] = gmdate('c');
                break;
            }
            break;
        }
        $job['errors'] = array_slice($job['errors'], -20);
        $job['updatedAt'] = gmdate('c');
        module_write('market', $sid, 'demand', $job);
        return $job;
    });
}

/* --------------------------------- Router --------------------------------- */

function market_state(array $me, array $site): array
{
    $sid = (string) $site['id'];
    $ext = module_is_external($site);
    $job = module_read('market', $sid, 'job', null);
    $out = [
        'settings' => market_settings_public(market_settings_raw($site)),
        'canRun' => user_can($me, 'sync'),
        'providers' => market_providers(),
        'gscMeta' => $ext ? null : market_gsc_meta(module_read('market', $sid, 'gsc', null)),
        'gscSiteUrl' => $ext ? null : (market_gsc_site_url($site) ?: null),
        'ideas' => module_read('market', $sid, 'ideas', null),
        'job' => market_job_public(is_array($job) ? $job : null),
        'volumes' => module_read('market', $sid, 'volumes', null),
        'topicsAi' => module_read('market', $sid, 'topics_ai', null),
        'brief' => module_read('market', $sid, 'brief', null),
        'snapshots' => module_read('market', $sid, 'snapshots', []),
        'external' => $ext,
        'integrations' => market_integrations_public(),
        'demand' => market_demand_public(module_read('market', $sid, 'demand', null)),
        'kwvol' => module_read('market', $sid, 'kwvol', null),
        'seedDraft' => module_read('market', $sid, 'seeds', null),
    ];
    if ($ext) {
        $t = function_exists('target_get') ? target_get($sid) : null;
        $out['target'] = [
            'id' => $sid, 'domain' => (string) $site['domain'], 'url' => (string) ($site['url'] ?? ''), 'country' => (string) ($site['country'] ?? ''),
            'language' => (string) ($site['language'] ?? ''), 'keywords' => array_values((array) ($site['keywords'] ?? [])),
            'competitors' => array_values((array) ($site['competitors'] ?? [])), 'canEdit' => $t ? target_editable($me, $t) : false,
        ];
    }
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
    if ($r2 === 'gsc' && module_is_external($site)) {
        json_error(422, 'NOT_AVAILABLE', 'Search Console data is only available for projects whose owner connected it. Research websites use seed keywords instead.');
    }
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
    if ($r2 === 'seeds' && $r3 === 'derive' && $method === 'POST') {
        json_out(['success' => true, 'seedDraft' => market_seeds_derive($me, $site)]);
    }
    if ($r2 === 'demand') {
        if ($r3 === 'start' && $method === 'POST') {
            json_out(['success' => true, 'demand' => market_demand_start($me, $site, $b)]);
        }
        if ($r3 === 'step' && $method === 'POST') {
            $d = market_demand_step($sid, 20.0);
            json_out(['success' => true, 'demand' => market_demand_public(is_array($d) ? $d : null), 'kwvol' => module_read('market', $sid, 'kwvol', null)]);
        }
        if ($r3 === 'cancel' && $method === 'POST') {
            $d = with_lock('market-demand-' . $sid, function () use ($sid) {
                $d = module_read('market', $sid, 'demand', null);
                if (is_array($d) && $d['status'] === 'running') {
                    $d['status'] = 'cancelled';
                    $d['updatedAt'] = gmdate('c');
                    module_write('market', $sid, 'demand', $d);
                }
                return $d;
            });
            json_out(['success' => true, 'demand' => market_demand_public(is_array($d) ? $d : null)]);
        }
    }
    if ($r2 === 'volumes' && $r3 === 'lookup' && $method === 'POST') {
        json_out(['success' => true] + market_volumes_lookup($me, $site, $b));
    }
    if ($r2 === 'snapshot' && $method === 'POST') {
        json_out(['success' => true, 'snapshots' => market_save_snapshot($me, $sid, $b)]);
    }
}

/* --------------------------------- Scheduler --------------------------------- */

/** Monthly refresh of the Search Console tables when the project's Market settings ask for it. */
function market_cron_task(array $site, array &$b, array &$ctx): void
{
    // Research websites never run on a schedule.
    if (module_is_external($site) || (function_exists('is_target_id') && is_target_id((string) ($site['id'] ?? '')))) {
        return;
    }
    $set = market_settings_raw($site);
    if ($set['schedule'] !== 'monthly' || market_gsc_site_url($site) === '') {
        return;
    }
    $sid = (string) $site['id'];
    $meta = market_gsc_meta(module_read('market', $sid, 'gsc', null));
    $fresh = $meta && !$meta['errors'] && strtotime($meta['fetchedAt']) > time() - 28 * 86400;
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

/** Home page for seed suggestions: <fixtures>/home/<host>.html, else a small built-in page. */
function market_fake_home(string $host, string $url): array
{
    $f = market_fake_dir() . '/home/' . preg_replace('/[^a-z0-9.-]/i', '', $host) . '.html';
    if (is_file($f)) {
        return ['status' => 200, 'url' => $url, 'body' => (string) file_get_contents($f), 'error' => ''];
    }
    if (str_contains($host, 'unreachable')) {
        return ['status' => 0, 'url' => $url, 'body' => '', 'error' => 'timeout'];
    }
    $name = ucfirst(explode('.', preg_replace('/^www\./', '', $host))[0]);
    return ['status' => 200, 'url' => $url, 'error' => '', 'body' => "<html lang=\"en\"><head><title>{$name} | Industrial Ball Valves and Gate Valves</title></head><body>"
        . "<header><nav><a href=\"/\">Home</a><a href=\"/about\">About us</a><a href=\"/ball-valves\">Ball valves</a><a href=\"/gate-valves\">Gate valves</a><a href=\"/contact\">Contact</a></nav></header>"
        . "<h1>{$name} butterfly valves for water treatment</h1><h2>Valve repair</h2><h2>Why choose us</h2><h2>Pneumatic actuators</h2></body></html>"];
}

/**
 * Test transport for integ_http() (SITELIFT_FAKE_MARKET only): deterministic answers for Google Ads (token,
 * historical metrics, ideas), Bing keyword stats, Wikipedia, the autocomplete hosts, Trends RSS and Stack Exchange.
 */
function market_fake_transport(string $method, string $url, array $headers, ?string $body): array
{
    $u = parse_url($url);
    $host = (string) ($u['host'] ?? '');
    $path = (string) ($u['path'] ?? '');
    parse_str((string) ($u['query'] ?? ''), $q);
    $hash = fn(string $s) => crc32($s);
    $season = [1.0, 0.95, 1.05, 1.1, 1.0, 0.85, 0.7, 0.8, 1.0, 1.15, 1.2, 1.4];
    $json = fn($v) => [200, json_encode($v), ['Content-Type' => 'application/json']];
    if ($host === 'oauth2.googleapis.com') {
        return $json(['access_token' => 'ya29.fake-token', 'expires_in' => 3599, 'token_type' => 'Bearer', 'scope' => 'https://www.googleapis.com/auth/adwords']);
    }
    if ($host === 'googleads.googleapis.com') {
        $b = json_decode((string) $body, true) ?: [];
        $range = $b['historicalMetricsOptions']['yearMonthRange'] ?? null;
        $months = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
        $metrics = function (string $k) use ($hash, $season, $range, $months) {
            $base = 20 * (1 + $hash($k) % 400);
            $list = [];
            if ($range) {
                $t = strtotime($range['start']['year'] . '-' . sprintf('%02d', array_search($range['start']['month'], $months) + 1) . '-01');
                $end = strtotime($range['end']['year'] . '-' . sprintf('%02d', array_search($range['end']['month'], $months) + 1) . '-01');
                $i = 0;
                for (; $t <= $end; $t = strtotime('+1 month', $t), $i++) {
                    $list[] = ['year' => gmdate('Y', $t), 'month' => $months[(int) gmdate('n', $t) - 1], 'monthlySearches' => (string) (int) round($base * $season[(int) gmdate('n', $t) - 1] * (1 + 0.01 * $i))];
                }
            }
            return ['competition' => ['LOW', 'MEDIUM', 'HIGH'][$hash($k) % 3], 'competitionIndex' => (string) ($hash($k) % 100), 'avgMonthlySearches' => (string) $base,
                'lowTopOfPageBidMicros' => (string) (($hash($k) % 200 + 20) * 10000), 'highTopOfPageBidMicros' => (string) (($hash($k) % 600 + 300) * 10000), 'monthlySearchVolumes' => array_reverse($list)];
        };
        if (str_contains($path, 'generateKeywordHistoricalMetrics')) {
            $res = [];
            foreach ((array) ($b['keywords'] ?? []) as $k) {
                if (!str_contains((string) $k, 'zzz')) {
                    $res[] = ['text' => $k, 'keywordMetrics' => $metrics((string) $k)];
                }
            }
            return $json(['results' => $res]);
        }
        if (str_contains($path, 'generateKeywordIdeas')) {
            $seeds = (array) ($b['keywordSeed']['keywords'] ?? ($b['keywordAndUrlSeed']['keywords'] ?? ['valves']));
            $res = [];
            foreach (array_slice($seeds, 0, 4) as $s) {
                foreach (['price', 'manufacturers', 'suppliers', 'types'] as $tail) {
                    $res[] = ['text' => "{$s} {$tail}", 'keywordIdeaMetrics' => $metrics("{$s} {$tail}")];
                }
            }
            return $json(['results' => $res, 'totalSize' => (string) count($res)]);
        }
        return [404, '{"error":{"code":404,"message":"fake: unknown Ads method"}}', []];
    }
    if ($host === 'ssl.bing.com') {
        $k = (string) ($q['q'] ?? '');
        $rows = [];
        $base = 5 * (1 + $hash($k) % 300);
        for ($w = 52; $w >= 1; $w--) {
            $t = strtotime('monday this week', time()) - $w * 7 * 86400;
            $rows[] = ['Date' => '/Date(' . ($t * 1000) . ')/', 'Impressions' => (int) round($base * $season[(int) gmdate('n', $t) - 1]), 'BroadImpressions' => $base * 6, 'Query' => $k];
        }
        return $json(['d' => $rows]);
    }
    if (str_ends_with($host, 'wikipedia.org') && str_contains($path, '/w/api.php')) {
        $topic = (string) ($q['search'] ?? '');
        if (str_contains($topic, 'zzz')) {
            return $json([$topic, [], [], []]);
        }
        $title = ucfirst($topic);
        return $json([$topic, [$title], [''], ['https://' . $host . '/wiki/' . rawurlencode(str_replace(' ', '_', $title))]]);
    }
    if ($host === 'wikimedia.org' && preg_match('#/per-article/[^/]+/[^/]+/[^/]+/([^/]+)/(daily|monthly)/(\d{8})/(\d{8})#', $path, $m)) {
        $base = 100 + $hash(rawurldecode($m[1])) % 900;
        $items = [];
        $t = strtotime($m[3]);
        $end = strtotime($m[4]);
        $i = 0;
        while ($t <= $end && $i < 1200) {
            $mo = (int) gmdate('n', $t);
            $items[] = ['timestamp' => gmdate('Ymd', $t) . '00', 'views' => (int) round(($m[2] === 'monthly' ? 30 : 1) * $base * $season[$mo - 1] * (1 + 0.004 * $i))];
            $t = $m[2] === 'monthly' ? strtotime('+1 month', $t) : $t + 86400;
            $i++;
        }
        return $json(['items' => $items]);
    }
    if (in_array($host, ['suggestqueries.google.com', 'api.bing.com', 'duckduckgo.com'], true) || str_starts_with($host, 'completion.amazon.')) {
        $seed = (string) ($q['q'] ?? ($q['query'] ?? ($q['prefix'] ?? '')));
        $src = $host === 'api.bing.com' ? 'bing' : ($host === 'duckduckgo.com' ? 'duckduckgo' : (str_starts_with($host, 'completion.amazon.') ? 'amazon' : (($q['ds'] ?? '') === 'yt' ? 'youtube' : 'google')));
        $tails = ['google' => ['price', 'near me', 'types', 'manufacturer'], 'youtube' => ['installation video', 'how it works', 'diy repair'], 'bing' => ['suppliers', 'specification', 'types'],
            'duckduckgo' => ['wiki', 'types', 'standards'], 'amazon' => ['kit', 'replacement', '1 inch']][$src];
        $items = array_map(fn($t) => "{$seed} {$t}", $tails);
        if ($src === 'amazon') {
            return $json(['suggestions' => array_map(fn($t) => ['value' => $t], $items)]);
        }
        return $json([$seed, $items]);
    }
    if ($host === 'trends.google.com') {
        $f = market_fake_dir() . '/trends-rss.xml';
        $xml = is_file($f) ? (string) file_get_contents($f) : '<?xml version="1.0" encoding="UTF-8"?><rss xmlns:ht="https://trends.google.com/trending/rss" version="2.0"><channel><title>Daily Search Trends</title>'
            . '<item><title>world cup draw</title><ht:approx_traffic>200K+</ht:approx_traffic><pubDate>Sat, 5 Dec 2026 10:40:00 -0800</pubDate></item>'
            . '<item><title>valve recall water plant</title><ht:approx_traffic>2,000+</ht:approx_traffic><pubDate>Sat, 5 Dec 2026 08:00:00 -0800</pubDate><ht:news_item><ht:news_item_title>City recalls faulty butterfly valves</ht:news_item_title><ht:news_item_url>https://news.example.com/valves</ht:news_item_url><ht:news_item_source>Example News</ht:news_item_source></ht:news_item></item>'
            . '<item><title>stock market today</title><ht:approx_traffic>500K+</ht:approx_traffic><pubDate>Sat, 5 Dec 2026 07:00:00 -0800</pubDate></item>'
            . '</channel></rss>';
        return [200, $xml, ['Content-Type' => 'application/rss+xml']];
    }
    if ($host === 'api.stackexchange.com') {
        $seed = (string) ($q['q'] ?? '');
        $items = [];
        foreach (['How do I size a %s?', 'What is the difference between a %s and a check valve?', 'Why does my %s leak?'] as $i => $t) {
            $items[] = ['title' => sprintf($t, $seed), 'link' => 'https://' . ($q['site'] ?? 'stackoverflow') . '.stackexchange.com/questions/' . (1000 + $i), 'score' => 40 - $i * 10, 'answer_count' => 3 - $i,
                'view_count' => 12000 - $i * 3000, 'is_answered' => $i < 2, 'creation_date' => 1700000000, 'tags' => ['valves']];
        }
        return $json(['items' => $items, 'quota_remaining' => 9000]);
    }
    return [404, '{"error":"no fake for ' . $method . ' ' . $host . $path . '"}', []];
}

// Test-only: answer the integrations library from fixtures as well (see market_fake_transport()).
if (market_fake_dir() !== null && !isset($GLOBALS['__integ_transport'])) {
    $GLOBALS['__integ_transport'] = 'market_fake_transport';
}
