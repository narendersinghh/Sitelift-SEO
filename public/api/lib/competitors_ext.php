<?php
declare(strict_types=1);

/*
 * Competitor analysis, part 3: research websites ("Any website", docs/RESEARCH_TARGETS.md) and the free or
 * optional data integrations (docs/INTEGRATIONS.md).
 *
 * Research websites have no Search Console and no tracked keywords. Their keyword list is the target's saved
 * keywords (edited in Setup, stored on the target record like PATCH /api/targets/<id>); suggestions come from
 * Google Ads keyword ideas for the domain (siteSeed, then urlSeed) when Google Ads is connected, otherwise from
 * the target's home and key pages (title, H1, H2, navigation) expanded with Google autocomplete. Their competitor
 * set is the target's saved competitors (the first 10 are analysed); more come from the domains found in the
 * search results of a run. No schedule runs for them, and runs are limited per user and workspace.
 *
 * Integrations used for projects and research websites alike:
 * - keyword weights from search volume (kw_volume_lookup: Google Ads, else Bing), see cmp_weight_plan();
 * - "Keyword ideas from <competitor>" (kw_ideas siteSeed), Google Ads only;
 * - profile facts: domain_facts() (RDAP registration and expiry, DNS IPv6 and DNSSEC, TLS certificate, Wayback
 *   first capture), Tranco rank, Wikidata entity, and a Google Web Risk check when it is switched on.
 *
 * TEST ONLY: with SITELIFT_FAKE_SERP set (see competitors_fetch.php) the integrations read fixtures instead of
 * calling anything: <dir>/integ/status.json {volumeSource, ads, webrisk}, integ/volumes.json {keyword: volume},
 * integ/ideas/<slug of the domain>.json {rows: [...]}, integ/ac/<slug of the seed>.json [suggestions],
 * integ/wikidata/<domain>.json {entity}, integ/webrisk.json {domain: [threats]}, api/facts/<host>.json and
 * api/tranco/<domain>.json. A missing fixture behaves like "not connected" or "no answer".
 */

const CMP_EXT_MAX_SAMPLE = 100;       // keywords one research-website run may search
const CMP_EXT_DEFAULT_SAMPLE = 60;
const CMP_EXT_MAX_KEYWORDS = 200;     // saved keywords per research website (same as targets.php)
const CMP_EXT_MAX_RUNNING = 2;        // research-website runs being worked on at the same time (workspace)
const CMP_EXT_DAILY_PER_USER = 10;    // research-website runs one user may start per day (UTC)
const CMP_EXT_STALE = 900;            // a run nobody advanced for 15 minutes no longer holds a slot
const CMP_SUGGEST_TTL = 86400;        // keyword suggestions are reused for a day
const CMP_IDEAS_TTL = 7 * 86400;      // keyword ideas per competitor
const CMP_SUGGEST_PAGES = 5;          // key pages read besides the home page
const CMP_SUGGEST_AC_SEEDS = 6;       // phrases expanded with autocomplete

const CMP_VOLUME_LABELS = [
    'google_ads' => ['Third party: Google Ads (rounded)', 'Google Ads (rounded)'],
    'bing' => ['Third party: Bing (Bing searches only)', 'Bing searches only'],
    'none' => ['No volume source connected', 'n/a'],
];

/** Navigation and boilerplate phrases that are never keywords. */
const CMP_GENERIC_PHRASES = [
    'home', 'homepage', 'home page', 'about', 'about us', 'contact', 'contact us', 'blog', 'news', 'login', 'log in', 'sign in', 'sign up',
    'register', 'my account', 'account', 'cart', 'basket', 'checkout', 'search', 'menu', 'privacy', 'privacy policy', 'cookie policy',
    'cookies', 'terms', 'terms and conditions', 'terms of use', 'terms of service', 'careers', 'jobs', 'faq', 'faqs', 'help', 'support',
    'sitemap', 'our team', 'team', 'read more', 'learn more', 'more', 'see more', 'view all', 'shop now', 'get started', 'get a quote',
    'request a quote', 'book now', 'book a call', 'welcome', 'skip to content', 'skip to main content', 'toggle navigation', 'english',
    'subscribe', 'newsletter', 'follow us', 'share', 'next', 'previous', 'back to top', 'all rights reserved', 'resources', 'company',
    'legal', 'imprint', 'impressum', 'press', 'partners', 'investors', 'locations', 'events', 'pricing', 'testimonials', 'reviews',
    'our story', 'who we are', 'what we do', 'case studies', 'portfolio', 'gallery', 'downloads', 'products', 'services', 'solutions',
];

const CMP_STOPWORDS = ['a', 'an', 'and', 'the', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'with', 'from', 'or', 'our', 'your', 'we', 'you', 'is', 'are', 'be', 'it', 'its', 'this', 'that', 'us', 'more', 'all', 'new'];

function cmp_is_ext(array $site): bool
{
    return function_exists('module_is_external') ? module_is_external($site) : !empty($site['external']);
}

/* ------------------------------ Integrations ------------------------------ */

/** Loads the integrations library on first use (it is not part of every request). */
function cmp_integ(): bool
{
    if (!function_exists('kw_volume_lookup') && is_file(__DIR__ . '/integrations.php')) {
        require_once __DIR__ . '/integrations.php';
    }
    return function_exists('kw_volume_lookup');
}

/** Test fixture under <SITELIFT_FAKE_SERP>/<rel>: array, false when missing, null outside test mode. */
function cmp_fake_json(string $rel)
{
    $d = cmp_fake_dir();
    if ($d === '') {
        return null;
    }
    $f = $d . '/' . str_replace('..', '', $rel);
    if (!is_file($f)) {
        return false;
    }
    $j = json_decode((string) file_get_contents($f), true);
    return is_array($j) ? $j : false;
}

function cmp_fake_status(): array
{
    $s = cmp_fake_json('integ/status.json');
    return is_array($s) ? $s : [];
}

/** google_ads | bing | none: the source kw_volume_lookup() uses. */
function cmp_volume_source(): string
{
    if (cmp_fake_dir() !== '') {
        $s = (string) (cmp_fake_status()['volumeSource'] ?? 'none');
        return isset(CMP_VOLUME_LABELS[$s]) ? $s : 'none';
    }
    try {
        return cmp_integ() ? kw_volume_source() : 'none';
    } catch (Throwable $e) {
        return 'none';
    }
}

function cmp_volume_label(string $src): array
{
    $l = CMP_VOLUME_LABELS[$src] ?? CMP_VOLUME_LABELS['none'];
    return ['source' => $src, 'label' => $l[0], 'shortLabel' => $l[1]];
}

function cmp_ads_connected(): bool
{
    if (cmp_fake_dir() !== '') {
        return !empty(cmp_fake_status()['ads']);
    }
    try {
        return cmp_integ() && ads_connected();
    } catch (Throwable $e) {
        return false;
    }
}

/**
 * Monthly search volumes. Returns ['ok', 'source', 'label', 'shortLabel', 'volumes' => [normalised keyword => int|null
 * (null = the source has no data)], 'pending' => [keywords not reached in the budget (Bing)], 'error' => ?string,
 * 'fallbackFrom' => ?string]. Keywords the source refused or skipped are missing from 'volumes'.
 */
function cmp_volume_lookup(array $keywords, string $country, string $language, float $budget = 15.0): array
{
    $src = cmp_volume_source();
    $out = cmp_volume_label($src) + ['ok' => true, 'volumes' => [], 'pending' => [], 'error' => null, 'fallbackFrom' => null];
    $keywords = array_values(array_unique(array_filter(array_map('cmp_norm_kw', $keywords), fn($k) => $k !== '')));
    if ($src === 'none' || !$keywords) {
        return $out;
    }
    if (cmp_fake_dir() !== '') {
        $st = cmp_fake_status();
        if (!empty($st['volumeError'])) {
            return ['ok' => false, 'error' => (string) $st['volumeError']] + $out;
        }
        $v = cmp_fake_json('integ/volumes.json');
        $v = is_array($v) ? array_change_key_case($v, CASE_LOWER) : [];
        $take = $src === 'bing' ? (int) ($st['bingPerCall'] ?? 1000) : PHP_INT_MAX;
        foreach ($keywords as $i => $k) {
            if ($i >= $take) {
                $out['pending'][] = $k;
                continue;
            }
            $out['volumes'][$k] = array_key_exists($k, $v) && $v[$k] !== null ? (int) $v[$k] : null;
        }
        return $out;
    }
    try {
        $r = kw_volume_lookup($keywords, $country, $language, ['budget' => max(1.0, $budget)]);
    } catch (Throwable $e) {
        return ['ok' => false, 'error' => 'Volume lookup failed: ' . $e->getMessage()] + $out;
    }
    $out = cmp_volume_label((string) ($r['source'] ?? $src)) + $out;
    $out['ok'] = (bool) ($r['ok'] ?? false);
    $out['error'] = $r['error'] ?? null;
    $out['fallbackFrom'] = $r['fallbackFrom'] ?? null;
    $out['pending'] = array_values(array_map('cmp_norm_kw', (array) ($r['pending'] ?? [])));
    foreach ((array) ($r['rows'] ?? []) as $row) {
        if (!is_array($row) || !empty($row['error'])) {
            continue;
        }
        $k = cmp_norm_kw((string) ($row['keyword'] ?? ''));
        if ($k !== '') {
            $out['volumes'][$k] = !empty($row['noData']) || $row['volume'] === null ? null : (int) $row['volume'];
        }
    }
    return $out;
}

/** Google Ads keyword ideas ($seed as kw_ideas()). Rows: keyword, volume, competition, competitionIndex, low/high bid. */
function cmp_ideas_fetch(array $seed): array
{
    $l = cmp_volume_label('google_ads');
    $base = ['ok' => false, 'source' => 'google_ads', 'label' => $l['label'], 'rows' => [], 'totalSize' => null, 'error' => null];
    if (cmp_fake_dir() !== '') {
        if (!cmp_ads_connected()) {
            return ['error' => 'Google Ads is not connected.'] + $base;
        }
        $j = cmp_fake_json('integ/ideas/' . cmp_slug((string) ($seed['site'] ?? $seed['url'] ?? '')) . '.json');
        if (!is_array($j)) {
            return ['ok' => true, 'rows' => [], 'totalSize' => 0] + $base;
        }
        return ['ok' => empty($j['error']), 'rows' => (array) ($j['rows'] ?? []), 'totalSize' => $j['totalSize'] ?? count((array) ($j['rows'] ?? [])), 'error' => $j['error'] ?? null] + $base;
    }
    if (!cmp_ads_connected()) {
        return ['error' => 'Google Ads is not connected. Set it up in Settings > Integrations.'] + $base;
    }
    try {
        $r = kw_ideas($seed);
    } catch (Throwable $e) {
        return ['error' => 'Google Ads keyword ideas failed: ' . $e->getMessage()] + $base;
    }
    return ['ok' => (bool) ($r['ok'] ?? false), 'rows' => (array) ($r['rows'] ?? []), 'totalSize' => $r['totalSize'] ?? null, 'error' => $r['error'] ?? null] + $base;
}

/** Google autocomplete suggestions for a seed (cached 30 days by the integrations library). */
function cmp_autocomplete(string $seed, string $country, string $language): array
{
    if (cmp_fake_dir() !== '') {
        $j = cmp_fake_json('integ/ac/' . cmp_slug($seed) . '.json');
        return is_array($j) ? array_values(array_filter(array_map('strval', $j))) : [];
    }
    try {
        if (!cmp_integ()) {
            return [];
        }
        $r = autocomplete_multi($seed, ['google'], $country, $language);
    } catch (Throwable $e) {
        return [];
    }
    return array_values(array_filter(array_map(fn($m) => (string) ($m['text'] ?? ''), (array) ($r['merged'] ?? []))));
}

/** Wikidata item whose official website is the domain: ['ok', 'entity' => ?array, 'error' => ?string]. */
function cmp_wikidata(string $domain): array
{
    if (cmp_fake_dir() !== '') {
        $j = cmp_fake_json('integ/wikidata/' . preg_replace('/[^a-z0-9.-]/', '', $domain) . '.json');
        return ['ok' => true, 'entity' => is_array($j) && is_array($j['entity'] ?? null) ? $j['entity'] : null, 'error' => null];
    }
    try {
        if (!cmp_integ()) {
            return ['ok' => false, 'entity' => null, 'error' => 'Integrations are not installed.'];
        }
        if (empty(integ_settings()['wikipedia']['enabled'])) {
            return ['ok' => false, 'entity' => null, 'error' => 'Wikipedia and Wikidata are switched off in Settings > Integrations.'];
        }
        return ['ok' => true, 'entity' => wikidata_entity_for_domain($domain), 'error' => null];
    } catch (Throwable $e) {
        return ['ok' => false, 'entity' => null, 'error' => 'Wikidata lookup failed.'];
    }
}

/** Web Risk is used only when switched on in Settings > Integrations and a Google API key is saved. */
function cmp_webrisk_ready(): bool
{
    if (cmp_fake_dir() !== '') {
        return !empty(cmp_fake_status()['webrisk']);
    }
    try {
        return cmp_integ() && !empty(integ_settings()['webrisk']['enabled']) && function_exists('google_api_key') && google_api_key() !== '';
    } catch (Throwable $e) {
        return false;
    }
}

/** One Web Risk lookup for a home page URL: ['ok', 'safe' => ?bool, 'threats' => [], 'error' => ?string, 'checkedAt']. */
function cmp_webrisk(string $url, string $domain): array
{
    $out = ['ok' => false, 'safe' => null, 'threats' => [], 'error' => null, 'checkedAt' => gmdate('c'), 'url' => $url];
    if (cmp_fake_dir() !== '') {
        $j = cmp_fake_json('integ/webrisk.json');
        $t = is_array($j) ? (array) ($j[$domain] ?? []) : [];
        return ['ok' => true, 'safe' => !$t, 'threats' => array_values($t)] + $out;
    }
    try {
        $r = webrisk_check([$url]);
    } catch (Throwable $e) {
        return ['error' => 'Web Risk lookup failed.'] + $out;
    }
    $row = $r['rows'][0] ?? null;
    if (!is_array($row) || $row['error'] !== null) {
        return ['error' => (string) ($row['error'] ?? $r['error'] ?? 'No answer from Web Risk.')] + $out;
    }
    return ['ok' => true, 'safe' => $row['safe'], 'threats' => $row['threats']] + $out;
}

/* ------------------------------ Domain facts ------------------------------ */

/**
 * Registration, DNS (IPv6, DNSSEC), TLS and Wayback facts for a profile, condensed. Every value has its source:
 * registration RDAP and DNS over HTTPS and Wayback are third party, the TLS certificate is measured.
 */
function cmp_domain_facts(string $host): array
{
    $fake = cmp_fake_dir() !== '';
    $raw = $fake ? (cmp_fake_json('api/facts/' . preg_replace('/[^a-z0-9.-]/', '', $host) . '.json') ?? []) : null;
    if ($raw === null) {
        try {
            $raw = function_exists('domain_facts') ? domain_facts($host, ['parts' => ['registration', 'dns', 'tls', 'archive']]) : false;
        } catch (Throwable $e) {
            $raw = false;
        }
    }
    if (!is_array($raw)) {
        $raw = [];
    }
    $part = fn(string $k) => is_array($raw[$k] ?? null) ? $raw[$k] : ['ok' => false, 'error' => 'No answer'];
    $reg = $part('registration');
    $dns = $part('dns');
    $tls = $part('tls');
    $arc = $part('archive');
    $err = fn(array $p) => !empty($p['ok']) ? null : (string) ($p['error'] ?? 'No answer');
    return [
        'fetchedAt' => gmdate('c'),
        'apex' => $raw['apex'] ?? null,
        'registration' => [
            'ok' => !empty($reg['ok']), 'source' => (string) ($reg['source'] ?? 'RDAP'), 'error' => $err($reg),
            'registeredAt' => $reg['registeredAt'] ?? null, 'expiresAt' => $reg['expiresAt'] ?? null, 'ageYears' => $reg['ageYears'] ?? null,
            'daysToExpiry' => $reg['daysToExpiry'] ?? null, 'registrar' => $reg['registrar'] ?? null,
        ],
        'archive' => ['ok' => !empty($arc['ok']), 'source' => 'Wayback Machine', 'error' => $err($arc), 'firstCapture' => $arc['firstCapture'] ?? null],
        'tls' => [
            'ok' => !empty($tls['ok']), 'source' => 'Direct TLS connection', 'error' => $err($tls), 'valid' => $tls['valid'] ?? null,
            'issuer' => $tls['issuer'] ?? null, 'validTo' => $tls['validTo'] ?? null, 'daysLeft' => $tls['daysLeft'] ?? null,
        ],
        'dns' => ['ok' => !empty($dns['ok']), 'source' => (string) ($dns['source'] ?? 'DNS over HTTPS'), 'error' => $err($dns), 'ipv6' => $dns['ipv6'] ?? null, 'dnssec' => $dns['dnssec'] ?? null],
    ];
}

/** Tranco rank (research list of popular domains): ['ok', 'rank' => ?int, 'date', 'trend' => ?int (change over the history), 'error']. */
function cmp_tranco(string $domain): array
{
    $out = ['ok' => false, 'rank' => null, 'date' => null, 'best' => null, 'change' => null, 'days' => 0, 'error' => null, 'source' => 'Tranco'];
    if (cmp_fake_dir() !== '') {
        $j = cmp_fake_json('api/tranco/' . preg_replace('/[^a-z0-9.-]/', '', $domain) . '.json');
        return is_array($j) ? tranco_summarise($j) : ['ok' => true] + $out;
    }
    return function_exists('tranco_rank') ? tranco_rank($domain) : ['error' => 'Tranco lookup is not installed.'] + $out;
}

/* ------------------------------ Research websites ------------------------------ */

/** Settings overlay for a research website: its saved keywords, competitors and market come from the target record. */
function cmp_ext_overlay(array $site, array $s): array
{
    $meta = [];
    foreach ((array) ($s['competitors'] ?? []) as $c) {
        if (is_array($c) && !empty($c['domain'])) {
            $meta[$c['domain']] = $c;
        }
    }
    $siteRoot = cmp_root_domain(cmp_site_domain($site));
    $list = [];
    foreach ((array) ($site['competitors'] ?? []) as $d) {
        $d = cmp_clean_domain((string) $d);
        if ($d === '' || cmp_root_domain($d) === $siteRoot || isset($list[$d])) {
            continue;
        }
        $m = $meta[$d] ?? [];
        $list[$d] = ['domain' => $d, 'name' => (string) ($m['name'] ?? ''), 'source' => in_array($m['source'] ?? '', ['serp', 'business', 'manual'], true) ? $m['source'] : 'manual', 'addedAt' => (string) ($m['addedAt'] ?? gmdate('c'))];
    }
    $s['competitors'] = array_slice(array_values($list), 0, CMP_MAX_COMPETITORS);
    $s['savedCompetitors'] = count($list);
    $s['manualKeywords'] = cmp_str_list((array) ($site['keywords'] ?? []), CMP_EXT_MAX_KEYWORDS, 120);
    $s['sampleSize'] = max(10, min(CMP_EXT_MAX_SAMPLE, (int) $s['sampleSize']));
    $s['useTracked'] = false;
    $s['useGsc'] = false;
    $s['includeBrand'] = true;
    $s['monthly'] = false;
    if ($s['ctrSource'] === 'calibrated') {
        $s['ctrSource'] = 'default';
    }
    if ($s['weightMode'] === 'gsc') {
        $s['weightMode'] = 'auto';
    }
    return $s;
}

/**
 * Write the target-level parts of a Competitors settings change to the research website record (the same fields and
 * cleaning as PATCH /api/targets/<id>): keywords, competitor domains, country and language. Needs edit rights on it.
 */
function cmp_ext_save_target(array $site, array $me, array $fields): void
{
    if (!$fields || !function_exists('target_get')) {
        return;
    }
    with_lock('targets', function () use ($site, $me, $fields) {
        $t = target_get((string) $site['id']);
        if (!$t) {
            json_error(404, 'NO_SITE', 'Website not found.');
        }
        if (!target_editable($me, $t)) {
            json_error(403, 'NO_PERMISSION', 'Only the person who added this website or an Administrator can change its keywords and competitors.');
        }
        $t = targets_apply_fields($t, $fields);
        $t['updatedAt'] = gmdate('c');
        target_save($t);
    });
}

function cmp_ext_counter_file(): string
{
    $d = data_dir() . '/modules';
    if (!is_dir($d)) {
        @mkdir($d, 0775, true);
    }
    return $d . '/_external_competitors.json';
}

function cmp_ext_counter(): array
{
    $c = json_decode((string) @file_get_contents(cmp_ext_counter_file()), true);
    return is_array($c) && ($c['day'] ?? '') === gmdate('Y-m-d') ? $c : ['day' => gmdate('Y-m-d'), 'users' => []];
}

/** Research-website runs that are running and were advanced in the last 15 minutes (other than $exceptId). */
function cmp_ext_running(string $exceptId = ''): array
{
    $out = [];
    foreach (function_exists('targets_all') ? targets_all() : [] as $t) {
        $id = (string) $t['id'];
        if ($id === $exceptId || !is_file(data_dir() . '/modules/competitors/' . $id . '/run.json')) {
            continue;
        }
        $st = cmp_run_state($id);
        $last = strtotime((string) ($st['lastStepAt'] ?? $st['startedAt'] ?? '1970-01-01'));
        if (($st['status'] ?? '') === 'running' && $last > time() - CMP_EXT_STALE) {
            $out[] = $id;
        }
    }
    return $out;
}

/** Limits for a research-website run start: ['error', 'message'] or null when allowed. */
function cmp_ext_limit_check(array $site, array $me): ?array
{
    if (count(cmp_ext_running((string) $site['id'])) >= CMP_EXT_MAX_RUNNING) {
        return ['error' => 'EXTERNAL_LIMIT', 'message' => 'Two competitor analyses of other websites are already running in this workspace, the most allowed at once. Start this one when one of them has finished.'];
    }
    $c = cmp_ext_counter();
    if ((int) ($c['users'][(string) ($me['id'] ?? '')] ?? 0) >= CMP_EXT_DAILY_PER_USER) {
        return ['error' => 'EXTERNAL_LIMIT', 'message' => 'You have started ' . CMP_EXT_DAILY_PER_USER . ' competitor analyses of other websites today, the daily limit per user. You can start more tomorrow (UTC); project runs are not limited.'];
    }
    return null;
}

function cmp_ext_count_start(array $me): void
{
    with_lock('cmp-external', function () use ($me) {
        $c = cmp_ext_counter();
        $uid = (string) ($me['id'] ?? '');
        $c['users'][$uid] = (int) ($c['users'][$uid] ?? 0) + 1;
        $f = cmp_ext_counter_file();
        $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
        if (@file_put_contents($tmp, json_encode($c)) !== false) {
            @rename($tmp, $f);
        }
    });
}

function cmp_ext_limits_public(array $me): array
{
    $c = cmp_ext_counter();
    return [
        'maxSample' => CMP_EXT_MAX_SAMPLE, 'maxRunning' => CMP_EXT_MAX_RUNNING, 'dailyPerUser' => CMP_EXT_DAILY_PER_USER,
        'usedToday' => (int) ($c['users'][(string) ($me['id'] ?? '')] ?? 0), 'running' => count(cmp_ext_running()),
    ];
}

/* ------------------------------ Keyword suggestions ------------------------------ */

/** Lower-case words of a domain label, for spotting the brand in titles ("acme-valves.com" => acmevalves). */
function cmp_brand_compact(string $s): string
{
    return (string) preg_replace('/[^\p{L}\p{N}]+/u', '', mb_strtolower($s));
}

/**
 * Candidate keyword phrases in a title, heading or link text: split at separators, cleaned, 2 to 6 words,
 * without the brand and without navigation boilerplate.
 */
function cmp_kw_phrases(string $text, array $brands): array
{
    $out = [];
    foreach (preg_split('/\s+[|\-–—:·•»›\/]\s+|\s*[|·•»›]\s*|[.!?;]\s+|\s+\(|\)/u', $text) ?: [] as $part) {
        $p = mb_strtolower(trim((string) $part));
        $p = (string) preg_replace("/[^\p{L}\p{N}&'+ -]+/u", ' ', $p);
        $p = trim((string) preg_replace('/\s+/u', ' ', $p), " -'");
        if ($p === '' || in_array($p, CMP_GENERIC_PHRASES, true)) {
            continue;
        }
        $compact = cmp_brand_compact($p);
        $isBrand = false;
        foreach ($brands as $b) {
            if ($b !== '' && mb_strlen($b) >= 3 && str_contains($compact, $b)) {
                $isBrand = true;
                break;
            }
        }
        if ($isBrand) {
            continue;
        }
        $words = explode(' ', $p);
        $content = array_filter($words, fn($w) => !in_array($w, CMP_STOPWORDS, true) && !preg_match('/^\d+$/', $w));
        if (count($words) < 2 || count($words) > 6 || count($content) < 1 || mb_strlen($p) > 70) {
            continue;
        }
        if (preg_match('/^(welcome to|copyright|©|call us|email us|page \d)/u', $p)) {
            continue;
        }
        $out[] = $p;
    }
    return array_values(array_unique($out));
}

/** Read one page for suggestions: title, description, H1, H2, navigation links. */
function cmp_suggest_read(string $url, int $timeout = 10): array
{
    $r = cmp_fetch($url, ['timeout' => $timeout, 'maxBytes' => 1200000]);
    $page = ['url' => $r['url'], 'status' => $r['status'], 'error' => $r['error'] ?: ($r['status'] === 200 ? '' : 'HTTP ' . $r['status']), 'title' => '', 'description' => '', 'h1' => [], 'h2' => [], 'nav' => []];
    if ($r['status'] !== 200 || $r['body'] === '' || stripos((string) ($r['headers']['content-type'] ?? 'text/html'), 'html') === false) {
        return $page;
    }
    $f = cmp_page_facts($r['body'], $r['url'], $r['headers']);
    $page['title'] = $f['title'];
    $page['description'] = $f['description'];
    $page['h1'] = $f['h1'];
    $page['h2'] = array_slice($f['h2'], 0, 15);
    $prev = libxml_use_internal_errors(true);
    $doc = new DOMDocument();
    $doc->loadHTML('<?xml encoding="UTF-8">' . $r['body'], LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    $x = new DOMXPath($doc);
    $seen = [];
    foreach ($x->query('//nav//a[@href]|//header//a[@href]') as $a) {
        $t = trim((string) preg_replace('/\s+/u', ' ', $a->textContent));
        $href = trim((string) $a->getAttribute('href'));
        if ($t === '' || mb_strlen($t) > 60 || $href === '' || $href[0] === '#' || preg_match('#^(mailto|tel|javascript):#i', $href) || isset($seen[$href])) {
            continue;
        }
        $seen[$href] = true;
        $page['nav'][] = ['text' => $t, 'href' => $href];
        if (count($page['nav']) >= 40) {
            break;
        }
    }
    return $page;
}

/** Absolute URL of an internal link on the same host, or '' for external links and files. */
function cmp_suggest_link(string $href, string $base): string
{
    $b = parse_url($base);
    $scheme = (string) ($b['scheme'] ?? 'https');
    $host = (string) ($b['host'] ?? '');
    $port = isset($b['port']) ? ':' . $b['port'] : '';
    if (str_starts_with($href, '//')) {
        $href = $scheme . ':' . $href;
    }
    if (preg_match('#^https?://#i', $href)) {
        if (cmp_host($href) !== cmp_host($base)) {
            return '';
        }
        $u = $href;
    } elseif (str_starts_with($href, '/')) {
        $u = $scheme . '://' . $host . $port . $href;
    } else {
        $dir = preg_replace('#/[^/]*$#', '/', (string) ($b['path'] ?? '/'));
        $u = $scheme . '://' . $host . $port . $dir . $href;
    }
    $u = (string) preg_replace('/#.*$/', '', $u);
    $path = (string) parse_url($u, PHP_URL_PATH);
    if ($path === '' || $path === '/' || preg_match('/\.(pdf|jpe?g|png|gif|svg|webp|zip|docx?|xlsx?|mp4|mp3)$/i', $path)) {
        return '';
    }
    return $u;
}

/**
 * Keyword suggestions for a website without Search Console. Order of preference:
 * 1. the saved keywords; 2. Google Ads keyword ideas for the domain (siteSeed, then urlSeed) when connected;
 * 3. phrases from the home page and up to 5 key pages linked from the navigation (title, H1, H2, link texts),
 *    the strongest 6 expanded with Google autocomplete. Volumes are added when a volume source is connected.
 * Cached for a day in suggest.json. $deadline bounds the network work.
 */
function cmp_suggest(array $site, array $s, bool $refresh, float $deadline): array
{
    $sid = (string) $site['id'];
    if (!$refresh) {
        $c = cmp_load($sid, 'suggest');
        if (is_array($c) && time() - (int) strtotime((string) ($c['generatedAt'] ?? '1970-01-01')) < CMP_SUGGEST_TTL) {
            return ['cached' => true] + $c;
        }
    }
    $domain = cmp_site_domain($site);
    $home = (string) ($site['url'] ?? '') ?: 'https://' . (string) ($site['domain'] ?? $domain) . '/';
    $country = (string) $s['country'];
    $language = explode('-', (string) $s['language'])[0];
    $excluded = array_fill_keys((array) $s['excludedKeywords'], true);
    $cands = [];
    $add = function (string $kw, string $src, ?int $volume = null, string $from = '') use (&$cands, $excluded) {
        $k = cmp_norm_kw($kw);
        if ($k === '' || mb_strlen($k) > 80 || isset($excluded[$k])) {
            return;
        }
        if (!isset($cands[$k])) {
            $cands[$k] = ['key' => $k, 'keyword' => $k, 'sources' => [], 'volume' => null, 'from' => $from, 'order' => count($cands)];
        }
        if (!in_array($src, $cands[$k]['sources'], true)) {
            $cands[$k]['sources'][] = $src;
        }
        if ($volume !== null) {
            $cands[$k]['volume'] = $volume;
        }
        if ($cands[$k]['from'] === '' && $from !== '') {
            $cands[$k]['from'] = $from;
        }
    };
    foreach ($s['manualKeywords'] as $k) {
        $add((string) $k, 'saved');
    }
    $notes = [];
    $method = 'crawl';
    $adsError = null;
    $ads = cmp_ads_connected();
    if ($ads) {
        $r = cmp_ideas_fetch(['site' => cmp_host($domain), 'country' => $country, 'language' => $language, 'limit' => 150]);
        $rows = $r['ok'] ? $r['rows'] : [];
        if ($r['ok'] && count($rows) < 10) {
            $r2 = cmp_ideas_fetch(['url' => $home, 'country' => $country, 'language' => $language, 'limit' => 150]);
            if ($r2['ok']) {
                $rows = array_merge($rows, $r2['rows']);
            }
        }
        if (!$r['ok']) {
            $adsError = (string) $r['error'];
            $notes[] = 'Google Ads keyword ideas failed, so keywords were taken from the website instead: ' . $adsError;
        }
        usort($rows, fn($a, $b) => ((int) ($b['volume'] ?? 0)) <=> ((int) ($a['volume'] ?? 0)));
        foreach ($rows as $row) {
            if (is_array($row) && (int) ($row['volume'] ?? 0) > 0) {
                $add((string) ($row['keyword'] ?? ''), 'ads', (int) $row['volume'], 'Google Ads keyword ideas for ' . cmp_host($domain));
            }
        }
        if (count(array_filter($cands, fn($c) => in_array('ads', $c['sources'], true))) >= 10) {
            $method = 'google_ads';
        } elseif ($r['ok']) {
            $notes[] = 'Google Ads returned few keyword ideas for this domain, so phrases from the website were added.';
        }
    }
    $pages = [];
    if ($method === 'crawl') {
        $brands = array_values(array_filter(array_unique([
            cmp_brand_compact(explode('.', cmp_root_domain($domain))[0]),
            cmp_brand_compact((string) ($site['name'] ?? '') !== (string) ($site['domain'] ?? '') ? (string) ($site['name'] ?? '') : ''),
        ])));
        $p0 = cmp_suggest_read($home, 12);
        if ($p0['status'] !== 200 && !str_contains($home, '://www.')) {
            $p0 = cmp_suggest_read((string) preg_replace('#^(https?://)#', '$1www.', $home), 12);
        }
        $pages[] = $p0;
        $seeds = [];
        $phr = function (array $p, string $kindPrefix) use (&$seeds, $brands, $add) {
            foreach (cmp_kw_phrases($p['title'], $brands) as $x) {
                $add($x, 'title', null, $p['url']);
                $seeds[] = $x;
            }
            foreach ($p['h1'] as $h) {
                foreach (cmp_kw_phrases($h, $brands) as $x) {
                    $add($x, 'h1', null, $p['url']);
                    $seeds[] = $x;
                }
            }
        };
        if ($p0['status'] === 200) {
            $phr($p0, 'home');
            // Key pages: internal navigation links whose text is not boilerplate.
            $links = [];
            foreach ($p0['nav'] as $n) {
                $u = cmp_suggest_link($n['href'], $p0['url']);
                $t = mb_strtolower($n['text']);
                if ($u !== '' && !in_array($t, CMP_GENERIC_PHRASES, true) && !isset($links[$u])) {
                    $links[$u] = $n['text'];
                }
            }
            foreach (array_slice($links, 0, CMP_SUGGEST_PAGES, true) as $u => $text) {
                if (microtime(true) > $deadline - 12) {
                    $notes[] = 'Some key pages were not read to stay within the time limit.';
                    break;
                }
                $p = cmp_suggest_read($u, 8);
                $pages[] = $p;
                if ($p['status'] === 200) {
                    $phr($p, 'page');
                }
            }
            foreach ($pages as $p) {
                foreach ($p['h2'] as $h) {
                    foreach (cmp_kw_phrases($h, $brands) as $x) {
                        $add($x, 'h2', null, $p['url']);
                    }
                }
            }
            foreach ($p0['nav'] as $n) {
                foreach (cmp_kw_phrases($n['text'], $brands) as $x) {
                    $add($x, 'nav', null, $p0['url']);
                }
            }
            // Autocomplete: the strongest phrases (title and H1 first), as people type them.
            $acSeeds = array_slice(array_values(array_unique(array_filter($seeds, fn($x) => count(explode(' ', $x)) <= 4))), 0, CMP_SUGGEST_AC_SEEDS);
            foreach ($acSeeds as $seed) {
                if (microtime(true) > $deadline - 3) {
                    $notes[] = 'Autocomplete was cut short to stay within the time limit.';
                    break;
                }
                $tokens = array_filter(explode(' ', $seed), fn($w) => !in_array($w, CMP_STOPWORDS, true));
                $n = 0;
                foreach (cmp_autocomplete($seed, $country, $language) as $sug) {
                    $sug = cmp_norm_kw($sug);
                    $w = count(explode(' ', $sug));
                    $shares = (bool) array_filter($tokens, fn($t) => str_contains($sug, $t));
                    if ($sug === $seed || $w < 2 || $w > 7 || !$shares) {
                        continue;
                    }
                    $add($sug, 'autocomplete', null, 'Google autocomplete for "' . $seed . '"');
                    if (++$n >= 6) {
                        break;
                    }
                }
            }
        } else {
            $notes[] = 'The home page could not be read (' . ($p0['error'] ?: 'HTTP ' . $p0['status']) . '). Add keywords by hand.';
        }
    }
    // Volumes for candidates that do not have one yet (Ads ideas already carry theirs).
    $vol = cmp_volume_label(cmp_volume_source());
    $need = array_values(array_map(fn($c) => $c['keyword'], array_filter($cands, fn($c) => $c['volume'] === null)));
    if ($vol['source'] !== 'none' && $need) {
        $v = cmp_volume_lookup(array_slice($need, 0, 200), $country, $language, max(1.0, min(10.0, $deadline - microtime(true) - 1)));
        foreach ($v['volumes'] as $k => $n) {
            if (isset($cands[$k]) && $n !== null) {
                $cands[$k]['volume'] = $n;
            }
        }
        if ($v['error']) {
            $notes[] = 'Search volumes: ' . $v['error'];
        } elseif ($v['pending']) {
            $notes[] = count($v['pending']) . ' keywords have no volume yet (the source answers about one keyword a second).';
        }
    }
    // Rank: saved first, then by source strength, then by volume where known.
    $rank = ['saved' => 0, 'ads' => 1, 'title' => 2, 'h1' => 2, 'autocomplete' => 3, 'h2' => 4, 'nav' => 5];
    $list = array_values($cands);
    usort($list, function ($a, $b) use ($rank) {
        $ra = min(array_map(fn($x) => $rank[$x] ?? 9, $a['sources']));
        $rb = min(array_map(fn($x) => $rank[$x] ?? 9, $b['sources']));
        if ($ra === 0 || $rb === 0) {
            return $ra <=> $rb ?: $a['order'] <=> $b['order'];
        }
        $va = $a['volume'];
        $vb = $b['volume'];
        if ($va !== null || $vb !== null) {
            if ($va === null || $vb === null) {
                return $va === null ? 1 : -1;
            }
            if ($va !== $vb) {
                return $vb <=> $va;
            }
        }
        return $ra <=> $rb ?: $a['order'] <=> $b['order'];
    });
    $list = array_slice($list, 0, 150);
    $n = (int) $s['sampleSize'];
    foreach ($list as $i => &$c) {
        $c['recommended'] = $i < $n && ($c['volume'] === null || $c['volume'] > 0 || in_array('saved', $c['sources'], true));
        unset($c['order']);
    }
    unset($c);
    $res = [
        'generatedAt' => gmdate('c'), 'method' => $method,
        'methodLabel' => $method === 'google_ads' ? 'Third party: Google Ads keyword ideas for ' . cmp_host($domain) : 'Measured: read from the website, expanded with Google autocomplete (third party)',
        'volume' => $vol, 'adsConnected' => $ads, 'adsError' => $adsError,
        'pages' => array_map(fn($p) => ['url' => $p['url'], 'status' => $p['status'], 'error' => $p['error'], 'title' => $p['title']], $pages),
        'candidates' => $list, 'notes' => array_values(array_unique($notes)), 'sampleSize' => $n,
    ];
    cmp_save($sid, 'suggest', $res);
    return ['cached' => false] + $res;
}

/* ------------------------------ Keyword ideas from a competitor ------------------------------ */

function cmp_ideas_name(string $domain): string
{
    return 'ideas/' . preg_replace('/[^a-z0-9.-]/', '', $domain);
}

/** Google Ads keyword ideas for a competitor's domain, marked with what the latest run knows about each idea. */
function cmp_competitor_ideas(array $site, array $s, string $domain, bool $refresh): array
{
    $sid = (string) $site['id'];
    if (!$refresh) {
        $c = cmp_load($sid, cmp_ideas_name($domain));
        if (is_array($c) && time() - (int) strtotime((string) ($c['fetchedAt'] ?? '1970-01-01')) < CMP_IDEAS_TTL) {
            return cmp_ideas_mark($site, $s, $c) + ['cached' => true];
        }
    }
    $r = cmp_ideas_fetch(['site' => $domain, 'country' => (string) $s['country'], 'language' => explode('-', (string) $s['language'])[0], 'limit' => 300]);
    $rows = [];
    foreach ($r['rows'] as $row) {
        if (!is_array($row) || (string) ($row['keyword'] ?? '') === '') {
            continue;
        }
        $rows[] = [
            'keyword' => cmp_norm_kw((string) $row['keyword']), 'volume' => isset($row['volume']) ? (int) $row['volume'] : null,
            'competition' => $row['competition'] ?? null, 'competitionIndex' => $row['competitionIndex'] ?? null,
            'lowBid' => $row['lowTopOfPageBid'] ?? null, 'highBid' => $row['highTopOfPageBid'] ?? null,
        ];
    }
    usort($rows, fn($a, $b) => ((int) $b['volume']) <=> ((int) $a['volume']));
    $res = ['domain' => $domain, 'fetchedAt' => gmdate('c'), 'ok' => $r['ok'], 'error' => $r['error'], 'label' => $r['label'], 'totalSize' => $r['totalSize'], 'rows' => array_slice($rows, 0, 300), 'market' => ['country' => $s['country'], 'language' => $s['language']]];
    if ($r['ok']) {
        cmp_save($sid, cmp_ideas_name($domain), $res);
    }
    return cmp_ideas_mark($site, $s, $res) + ['cached' => false];
}

/** Adds inSample / sitePos / compPos from the latest run and the keyword list to each idea. */
function cmp_ideas_mark(array $site, array $s, array $res): array
{
    $run = cmp_latest_run((string) $site['id']);
    $siteDomain = cmp_site_domain($site);
    $list = array_fill_keys(array_map('cmp_norm_kw', (array) $s['manualKeywords']), true);
    foreach ($res['rows'] as &$row) {
        $r = $run['results'][$row['keyword']] ?? null;
        $row['inList'] = isset($list[$row['keyword']]);
        $row['inRun'] = is_array($r) && empty($r['e']);
        $row['sitePos'] = $row['inRun'] ? cmp_best_pos($r['o'], $siteDomain)[0] : null;
        $row['compPos'] = $row['inRun'] ? cmp_best_pos($r['o'], (string) $res['domain'])[0] : null;
    }
    unset($row);
    return $res;
}
