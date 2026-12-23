<?php
declare(strict_types=1);

/*
 * Competitor analysis module: /api/competitors/<siteId>/<r2>/<r3>
 *
 * Data (data_dir()/modules/competitors/):
 *   <siteId>/settings.json      market, sample options, competitor set, ignore list, CTR curve, AI Overview factor, schedule
 *   <siteId>/run.json           the current or last run (progress, counters, errors)
 *   <siteId>/runs/<id>.json     one run: the keyword sample and each keyword's SERP (top results, features, snippet owner)
 *   <siteId>/runs/index.json    list of runs (newest first, 24 kept)
 *   <siteId>/history-cache.json share of voice per run, recalculated when the settings change
 *   <siteId>/gsc-agg.json       Search Console aggregates (per query, per position) cached by data-file version
 *   <siteId>/profiles/<domain>.json  homepage scan, tech, sitemap count, CrUX, authority
 *   <siteId>/pages/<hash>.json  page-vs-page facts (7 days)
 *   <siteId>/ai.json            AI summaries generated in the browser (labelled "AI summary")
 *   <siteId>/suggest.json       keyword suggestions for a research website (competitors_ext.php)
 *   <siteId>/ideas/<domain>.json  Google Ads keyword ideas for a competitor domain (7 days)
 *   _serp/<hash>.json           shared SERP cache (7 days), keyed by keyword + market + device
 *   _workspace/settings.json    workspace keys for Open PageRank and Ahrefs (never sent back in full)
 *
 * Research websites (ids "ext-...", docs/RESEARCH_TARGETS.md) use the same files under their own id. Their keywords,
 * competitors and market live on the target record; they never run on a schedule (see competitors_ext.php).
 *
 * Test only: SITELIFT_FAKE_SERP (see competitors_fetch.php) replaces the SERP provider and the network with fixtures.
 */

require_once __DIR__ . '/competitors_math.php';
require_once __DIR__ . '/competitors_fetch.php';
require_once __DIR__ . '/competitors_ext.php';

const CMP_SERP_TTL = 7 * 86400;
const CMP_STEP_SECONDS = 40;
const CMP_KEEP_RUNS = 24;
const CMP_MAX_COMPETITORS = 10;
const CMP_MAX_SAMPLE = 500;

/* -------------------------------- Storage -------------------------------- */

function cmp_path(string $siteId, string $rel): string
{
    $dir = module_dir('competitors', $siteId);
    $rel = str_replace('..', '', $rel);
    $sub = dirname($rel);
    if ($sub !== '.' && !is_dir($dir . '/' . $sub)) {
        @mkdir($dir . '/' . $sub, 0775, true);
    }
    return $dir . '/' . $rel;
}

function cmp_load(string $siteId, string $rel, $default = null)
{
    $f = cmp_path($siteId, $rel . '.json');
    if (!is_file($f)) {
        return $default;
    }
    $d = json_decode((string) file_get_contents($f), true);
    return $d === null ? $default : $d;
}

function cmp_save(string $siteId, string $rel, $data): void
{
    $f = cmp_path($siteId, $rel . '.json');
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE)) === false || !@rename($tmp, $f)) {
        @unlink($tmp);
        throw new RuntimeException('Could not save competitor data.');
    }
}

/* ------------------------------ Workspace keys ------------------------------ */

function cmp_keys(): array
{
    $k = cmp_load('_workspace', 'settings', []);
    return ['openPageRank' => (string) ($k['openPageRank'] ?? ''), 'ahrefs' => (string) ($k['ahrefs'] ?? ''), 'updatedAt' => $k['updatedAt'] ?? null];
}

function cmp_mask(string $k): string
{
    $k = trim($k);
    if ($k === '') {
        return '';
    }
    return strlen($k) >= 10 ? '••••' . substr($k, -4) : '••••';
}

function cmp_keys_public(): array
{
    $k = cmp_keys();
    return [
        'openPageRank' => ['set' => $k['openPageRank'] !== '', 'masked' => cmp_mask($k['openPageRank'])],
        'ahrefs' => ['set' => $k['ahrefs'] !== '', 'masked' => cmp_mask($k['ahrefs'])],
        'updatedAt' => $k['updatedAt'],
    ];
}

/* -------------------------------- Settings -------------------------------- */

function cmp_site_domain(array $site): string
{
    return cmp_host((string) ($site['domain'] ?? '')) ?: cmp_host((string) preg_replace('#^sc-domain:#', '', (string) ($site['gscSiteUrl'] ?? '')));
}

function cmp_defaults(array $site): array
{
    $country = strtolower((string) ($site['defaultCountry'] ?? ($site['country'] ?? '')));
    if ($country === '' && !cmp_is_ext($site)) {
        foreach ((array) (state_read('sitelift_keywords') ?? []) as $k) {
            if (is_array($k) && ($k['websiteId'] ?? null) === $site['id'] && !empty($k['country'])) {
                $country = strtolower((string) $k['country']);
                break;
            }
        }
    }
    return [
        'country' => $country ?: 'us',
        'language' => strtolower((string) ($site['defaultLanguage'] ?? ($site['language'] ?? ''))) ?: 'en',
        'device' => ($site['defaultDevice'] ?? '') === 'desktop' ? 'desktop' : 'mobile',
        'sampleSize' => cmp_is_ext($site) ? CMP_EXT_DEFAULT_SAMPLE : 100,
        'depth' => 20,
        'useTracked' => true,
        'useGsc' => true,
        'includeBrand' => false,
        'gscDays' => 90,
        'weightMode' => 'auto',
        'manualKeywords' => [],
        'excludedKeywords' => [],
        'competitors' => [],
        'dismissed' => [],
        'ignore' => CMP_DEFAULT_IGNORE,
        'ctrSource' => 'default',
        'ctrCustom' => CMP_DEFAULT_CTR,
        'calibration' => null,
        'aioFactor' => 0.55,
        'overlapTop' => 10,
        'monthly' => false,
        'updatedAt' => null,
        'updatedBy' => null,
    ];
}

function cmp_settings(array $site): array
{
    $s = cmp_load((string) $site['id'], 'settings', []);
    $s = array_merge(cmp_defaults($site), is_array($s) ? $s : []);
    if (cmp_is_ext($site)) {
        // The research website record holds the market, the keyword list and the competitors.
        $c = strtolower((string) ($site['country'] ?? ''));
        if (preg_match('/^[a-z]{2}$/', $c)) {
            $s['country'] = $c;
        }
        $l = strtolower((string) ($site['language'] ?? ''));
        if (preg_match('/^[a-z]{2}$/', $l) && explode('-', (string) $s['language'])[0] !== $l) {
            $s['language'] = $l;
        }
        $s = cmp_ext_overlay($site, $s);
    }
    return $s;
}

/**
 * How the keywords of a run are weighted. weightMode: auto (search volume when a volume source is connected, else
 * Search Console impressions for projects and equal weights for research websites), volume, gsc, equal.
 * Returns ['mode' => volume|gsc|equal, 'source' => google_ads|bing|gsc|null, 'label', 'reason'].
 */
function cmp_weight_plan(array $site, array $s): array
{
    $ext = cmp_is_ext($site);
    $want = in_array($s['weightMode'] ?? 'auto', ['auto', 'volume', 'gsc', 'equal'], true) ? $s['weightMode'] : 'auto';
    $equal = ['mode' => 'equal', 'source' => null, 'label' => 'Equal weights', 'requested' => $want];
    if ($want === 'equal') {
        return $equal + ['reason' => 'Weighting is off: every keyword counts the same.'];
    }
    $vs = $want === 'gsc' ? 'none' : cmp_volume_source();
    if ($vs !== 'none') {
        $l = cmp_volume_label($vs);
        return ['mode' => 'volume', 'source' => $vs, 'label' => $l['label'], 'requested' => $want, 'reason' => 'Keywords are weighted by monthly search volume (' . $l['shortLabel'] . ').'];
    }
    if ($ext) {
        return $equal + ['reason' => 'Research websites have no Search Console data and no search volume source is connected (Settings > Integrations), so every keyword counts the same.'];
    }
    return ['mode' => 'gsc', 'source' => 'gsc', 'label' => 'Measured: Search Console impressions', 'requested' => $want,
        'reason' => $want === 'volume' ? 'No search volume source is connected (Settings > Integrations), so Search Console impressions are used.' : 'Keywords are weighted by Search Console impressions.'];
}

/**
 * Apply a weight plan to sample items. $volumes: normalised keyword => int|null from cmp_volume_lookup (null = not
 * looked up yet). Volume mode: keywords without a volume get the lowest known volume of the sample (volume_imputed);
 * with no volume at all it falls back to Search Console (projects) or equal weights. Returns the applied plan.
 */
function cmp_apply_weights(array &$items, array $plan, ?array $volumes, ?float $gscMedian): array
{
    $applied = $plan + ['known' => 0, 'imputed' => 0, 'fallback' => null];
    if ($plan['mode'] === 'volume') {
        if ($volumes === null) {
            foreach ($items as &$it) {
                $it['weight'] = 1.0;
                $it['weightSource'] = 'volume_pending';
                $it['volume'] = null;
            }
            unset($it);
            return ['pending' => true] + $applied;
        }
        $known = [];
        foreach ($items as $it) {
            $v = $volumes[$it['key']] ?? null;
            if ($v !== null && $v > 0) {
                $known[] = (float) $v;
            }
        }
        if ($known) {
            $floor = min($known);
            foreach ($items as &$it) {
                $v = $volumes[$it['key']] ?? null;
                $it['volume'] = $v;
                if ($v !== null && $v > 0) {
                    $it['weight'] = (float) $v;
                    $it['weightSource'] = 'volume';
                    $applied['known']++;
                } else {
                    $it['weight'] = $floor;
                    $it['weightSource'] = 'volume_imputed';
                    $applied['imputed']++;
                }
            }
            unset($it);
            return $applied;
        }
        $applied['fallback'] = 'The volume source returned no volumes for these keywords.';
        $plan = $gscMedian !== null ? ['mode' => 'gsc', 'source' => 'gsc', 'label' => 'Measured: Search Console impressions'] + $plan : ['mode' => 'equal', 'source' => null, 'label' => 'Equal weights'] + $plan;
        $applied = array_merge($applied, $plan);
    }
    foreach ($items as &$it) {
        if ($plan['mode'] === 'equal' || $gscMedian === null) {
            $it['weight'] = 1.0;
            $it['weightSource'] = 'equal';
        } elseif (($it['impressions'] ?? null) !== null && $it['impressions'] > 0) {
            $it['weight'] = $it['impressions'];
            $it['weightSource'] = 'gsc';
            $applied['known']++;
        } else {
            $it['weight'] = (float) $gscMedian;
            $it['weightSource'] = 'imputed';
            $applied['imputed']++;
        }
    }
    unset($it);
    if ($plan['mode'] === 'gsc' && $gscMedian === null) {
        $applied = array_merge($applied, ['mode' => 'equal', 'source' => null, 'label' => 'Equal weights', 'fallback' => $applied['fallback'] ?? 'No Search Console impressions are stored for these keywords.']);
    }
    return $applied;
}

/** The CTR curve in use and where it comes from. */
function cmp_curve(array $s): array
{
    if ($s['ctrSource'] === 'calibrated' && is_array($s['calibration']['curve'] ?? null) && ($s['calibration']['status'] ?? '') === 'ok') {
        return cmp_clean_curve($s['calibration']['curve']);
    }
    if ($s['ctrSource'] === 'custom') {
        return cmp_clean_curve($s['ctrCustom']);
    }
    return CMP_DEFAULT_CTR;
}

function cmp_str_list($v, int $max, int $len = 120): array
{
    $out = [];
    foreach (is_array($v) ? $v : preg_split('/\r?\n|,/', (string) $v) as $x) {
        $x = trim((string) preg_replace('/\s+/u', ' ', (string) $x));
        if ($x !== '' && mb_strlen($x) <= $len && !in_array(mb_strtolower($x), array_map('mb_strtolower', $out), true)) {
            $out[] = $x;
        }
        if (count($out) >= $max) {
            break;
        }
    }
    return $out;
}

/** Validate and store a settings change. Only known fields are taken. */
function cmp_settings_update(array $site, array $in, array $me): array
{
    $s = cmp_settings($site);
    $siteDomain = cmp_site_domain($site);
    $ext = cmp_is_ext($site);
    $before = $s;
    if (isset($in['country'])) {
        $c = strtolower(trim((string) $in['country']));
        if (!preg_match('/^[a-z]{2}$/', $c)) {
            json_error(422, 'BAD_COUNTRY', 'Country must be a two-letter code such as us or in.');
        }
        $s['country'] = $c;
    }
    if (isset($in['language'])) {
        $l = strtolower(trim((string) $in['language']));
        if (!preg_match('/^[a-z]{2}(-[a-z]{2})?$/', $l)) {
            json_error(422, 'BAD_LANGUAGE', 'Language must be a code such as en or en-gb.');
        }
        $s['language'] = $l;
    }
    if (isset($in['device'])) {
        $s['device'] = $in['device'] === 'desktop' ? 'desktop' : 'mobile';
    }
    if (isset($in['sampleSize'])) {
        $s['sampleSize'] = max(10, min($ext ? CMP_EXT_MAX_SAMPLE : CMP_MAX_SAMPLE, (int) $in['sampleSize']));
    }
    if (isset($in['depth'])) {
        $d = (int) $in['depth'];
        $s['depth'] = in_array($d, [10, 20, 30, 50, 100], true) ? $d : 20;
    }
    foreach (['useTracked', 'useGsc', 'includeBrand', 'monthly'] as $b) {
        if (array_key_exists($b, $in)) {
            $s[$b] = (bool) $in[$b];
        }
    }
    if (isset($in['gscDays'])) {
        $s['gscDays'] = in_array((int) $in['gscDays'], [28, 90, 180], true) ? (int) $in['gscDays'] : 90;
    }
    if (isset($in['weightMode'])) {
        $s['weightMode'] = in_array($in['weightMode'], ['auto', 'volume', 'gsc', 'equal'], true) ? $in['weightMode'] : 'auto';
        if ($ext && $s['weightMode'] === 'gsc') {
            $s['weightMode'] = 'auto';
        }
    }
    if (array_key_exists('manualKeywords', $in)) {
        $s['manualKeywords'] = cmp_str_list($in['manualKeywords'], $ext ? CMP_EXT_MAX_KEYWORDS : CMP_MAX_SAMPLE, 120);
    }
    if (array_key_exists('excludedKeywords', $in)) {
        $s['excludedKeywords'] = array_values(array_unique(array_map('cmp_norm_kw', cmp_str_list($in['excludedKeywords'], 2000, 120))));
    }
    if (array_key_exists('ignore', $in)) {
        $ig = [];
        foreach (cmp_str_list($in['ignore'], 200, 80) as $p) {
            $p = strtolower((string) preg_replace('#^https?://#', '', $p));
            $p = rtrim(explode('/', $p)[0], '.');
            if (preg_match('/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(\.\*)?$/', $p)) {
                $ig[] = (string) preg_replace('#^www\.#', '', $p);
            }
        }
        $s['ignore'] = array_values(array_unique($ig));
    }
    if (array_key_exists('dismissed', $in)) {
        $s['dismissed'] = array_values(array_unique(array_filter(array_map(fn($d) => cmp_clean_domain((string) $d), (array) $in['dismissed']))));
    }
    if (array_key_exists('competitors', $in)) {
        $list = [];
        foreach ((array) $in['competitors'] as $c) {
            $d = cmp_clean_domain((string) (is_array($c) ? ($c['domain'] ?? '') : $c));
            if ($d === '' || cmp_root_domain($d) === cmp_root_domain($siteDomain)) {
                continue;
            }
            if (in_array($d, array_column($list, 'domain'), true)) {
                continue;
            }
            $src = is_array($c) ? (string) ($c['source'] ?? 'manual') : 'manual';
            $list[] = [
                'domain' => $d,
                'name' => is_array($c) ? mb_substr(trim((string) ($c['name'] ?? '')), 0, 80) : '',
                'source' => in_array($src, ['serp', 'business', 'manual'], true) ? $src : 'manual',
                'addedAt' => is_array($c) && !empty($c['addedAt']) ? (string) $c['addedAt'] : gmdate('c'),
            ];
        }
        if (count($list) > CMP_MAX_COMPETITORS) {
            json_error(422, 'TOO_MANY', 'Pick up to ' . CMP_MAX_COMPETITORS . ' competitors.');
        }
        $s['competitors'] = $list;
    }
    if ($ext && isset($in['ctrSource']) && $in['ctrSource'] === 'calibrated') {
        json_error(422, 'NO_CALIBRATION', 'Research websites have no Search Console data to calibrate from. Use the default or a custom curve.');
    }
    if (isset($in['ctrSource'])) {
        $src = in_array($in['ctrSource'], ['default', 'calibrated', 'custom'], true) ? $in['ctrSource'] : 'default';
        if ($src === 'calibrated' && (($s['calibration']['status'] ?? '') !== 'ok')) {
            json_error(422, 'NO_CALIBRATION', 'Run "Calibrate from my Search Console" first; it needs enough non-brand data.');
        }
        $s['ctrSource'] = $src;
    }
    if (isset($in['ctrCustom'])) {
        $c = cmp_clean_curve($in['ctrCustom']);
        $s['ctrCustom'] = $c;
    }
    if (isset($in['aioFactor'])) {
        $s['aioFactor'] = round(max(0.1, min(1.0, (float) $in['aioFactor'])), 2);
    }
    if (isset($in['overlapTop'])) {
        $s['overlapTop'] = in_array((int) $in['overlapTop'], [3, 10, 20], true) ? (int) $in['overlapTop'] : 10;
    }
    $s['updatedAt'] = gmdate('c');
    $s['updatedBy'] = (string) ($me['email'] ?? $me['id'] ?? '');
    if ($ext) {
        // Keywords, competitors and market belong to the research website record (as PATCH /api/targets/<id>).
        $t = [];
        if (array_key_exists('manualKeywords', $in)) {
            $t['keywords'] = $s['manualKeywords'];
        }
        if (array_key_exists('competitors', $in)) {
            // Saved domains past the 10 analysed stay on the record.
            $shown = array_column($before['competitors'], 'domain');
            $hidden = array_values(array_filter(array_map(fn($d) => cmp_clean_domain((string) $d), (array) ($site['competitors'] ?? [])), fn($d) => $d !== '' && !in_array($d, $shown, true) && cmp_root_domain($d) !== cmp_root_domain($siteDomain)));
            $t['competitors'] = array_values(array_unique(array_merge(array_column($s['competitors'], 'domain'), $hidden)));
        }
        if (isset($in['country']) && $s['country'] !== $before['country']) {
            $t['country'] = strtoupper($s['country']);
        }
        if (isset($in['language']) && $s['language'] !== $before['language']) {
            $t['language'] = explode('-', $s['language'])[0];
        }
        cmp_ext_save_target($site, $me, $t);
        foreach (['keywords', 'competitors', 'country', 'language'] as $k) {
            if (isset($t[$k])) {
                $site[$k] = $t[$k];
            }
        }
        $store = $s;
        unset($store['manualKeywords'], $store['savedCompetitors']);
        cmp_save((string) $site['id'], 'settings', $store);
        $site['competitors'] = array_slice((array) ($site['competitors'] ?? []), 0, TARGETS_MAX_COMPETITORS);
        return cmp_settings($site);
    }
    cmp_save((string) $site['id'], 'settings', $s);
    return $s;
}

/* ------------------------------- SERP provider ------------------------------- */

const CMP_PROVIDER_LABELS = ['serper' => 'Serper.dev', 'serpapi' => 'SerpApi', 'dataforseo' => 'DataForSEO', 'brightdata' => 'Bright Data', 'built_in' => 'Built-in estimate', 'custom' => 'Custom endpoint', 'fake' => 'Test fixtures'];

/** Provider status: live (can fetch SERPs), label, what is missing. */
function cmp_provider(): array
{
    if (cmp_fake_dir() !== '') {
        return ['provider' => 'fake', 'label' => CMP_PROVIDER_LABELS['fake'], 'live' => true, 'message' => 'Test mode: SERPs come from fixture files (SITELIFT_FAKE_SERP).', 'aioDetection' => true, 'cfg' => ['provider' => 'fake', 'apiKey' => 'x', 'depth' => 20]];
    }
    $cfg = serp_settings();
    $p = (string) $cfg['provider'];
    $label = CMP_PROVIDER_LABELS[$p] ?? $p;
    $live = in_array($p, ['serper', 'serpapi', 'dataforseo', 'brightdata'], true) && $cfg['apiKey'] !== '' && ($p !== 'brightdata' || $cfg['zone'] !== '');
    $msg = '';
    if (!$live) {
        $msg = in_array($p, ['built_in', 'custom'], true)
            ? 'Share of voice, keyword gaps, overlap and SERP features need live Google results. ' . $label . ' only estimates your own positions from Search Console. Choose Serper, SerpApi, DataForSEO or Bright Data and add its key in Settings > Rank Tracking (Serper gives 2,500 free searches).'
            : 'Add the API key' . ($p === 'brightdata' ? ' and SERP zone' : '') . ' for ' . $label . ' in Settings > Rank Tracking to read live Google results.';
    }
    return ['provider' => $p, 'label' => $label, 'live' => $live, 'message' => $msg, 'aioDetection' => in_array($p, ['serpapi', 'dataforseo', 'brightdata'], true), 'cfg' => $cfg];
}

/** Provider requests / credits per keyword at a depth (Serper bills one credit per 10 results). */
function cmp_credits_per_keyword(string $provider, int $depth): int
{
    return $provider === 'serper' ? (int) ceil($depth / 10) : 1;
}

function cmp_serp_key(string $q, string $country, string $lang, string $device): string
{
    return sha1(cmp_norm_kw($q) . '|' . $country . '|' . $lang . '|' . $device);
}

/** A cached SERP that is fresh (7 days) and deep enough, or null. */
function cmp_serp_cached(string $q, string $country, string $lang, string $device, int $depth): ?array
{
    $c = cmp_load('_serp', cmp_serp_key($q, $country, $lang, $device));
    if (!is_array($c) || (time() - (int) ($c['ts'] ?? 0)) > CMP_SERP_TTL || (int) ($c['depth'] ?? 0) < $depth) {
        return null;
    }
    return $c;
}

/** Fetch one SERP (fixtures in test mode). Returns serp_search()'s shape or ['error']. */
function cmp_serp_fetch(array $prov, string $q, string $country, string $lang, string $device, int $depth): array
{
    if ($prov['provider'] === 'fake') {
        $f = cmp_fake_dir() . '/serp/' . cmp_slug($q) . '.json';
        if (!is_file($f)) {
            return ['error' => 'No fixture for "' . $q . '".'];
        }
        $j = json_decode((string) file_get_contents($f), true);
        return is_array($j) && isset($j['organic']) ? $j + ['paa' => [], 'related' => [], 'features' => [], 'snippetUrl' => null] : (is_array($j) && isset($j['error']) ? $j : ['error' => 'Bad fixture']);
    }
    $cfg = $prov['cfg'];
    $cfg['depth'] = $depth;
    return serp_search($cfg, $q, $country, $lang, $device);
}

/* ------------------------------- Search Console ------------------------------- */

function cmp_brand_terms(array $site): array
{
    $t = [];
    foreach ((array) ($site['brandTerms'] ?? []) as $b) {
        $b = mb_strtolower(trim((string) $b));
        if ($b !== '') {
            $t[] = $b;
        }
    }
    if (!$t && function_exists('cg_brand_terms_from_domain')) {
        $t = cg_brand_terms_from_domain((string) ($site['domain'] ?? ''));
    }
    return array_values(array_unique($t));
}

function cmp_is_brand(string $q, array $terms): bool
{
    foreach ($terms as $b) {
        if ($b !== '' && str_contains($q, $b)) {
            return true;
        }
    }
    return false;
}

/**
 * Search Console aggregates for one site over the last $days of stored data (brand excluded via brandTerms and row flags):
 * queries (top 3,000 non-brand by impressions plus every $want query) => [impressions, clicks, avg position, top page, brand],
 * buckets (non-brand, by rounded position 1-20) => impressions, clicks, queries. Cached until the data file changes.
 */
function cmp_gsc_agg(array $site, int $days, array $want = [], ?array &$rowsCache = null): array
{
    $sid = (string) $site['id'];
    state_split_legacy('sitelift_gsc_metrics');
    $file = state_valid_site_id($sid) ? data_dir() . '/' . state_site_rel('sitelift_gsc_metrics', $sid) : '';
    if ($file === '' || !is_file($file)) {
        return ['queries' => [], 'buckets' => [], 'rows' => 0, 'from' => null, 'to' => null];
    }
    $terms = cmp_brand_terms($site);
    $want = array_values(array_unique(array_map('cmp_norm_kw', $want)));
    sort($want);
    $ver = md5(filemtime($file) . '|' . filesize($file) . '|' . $days . '|' . json_encode($terms) . '|' . json_encode($want) . '|v2');
    $cached = cmp_load($sid, 'gsc-agg');
    if (is_array($cached) && ($cached['ver'] ?? '') === $ver) {
        return $cached;
    }
    $all = $rowsCache ?? (array) (state_read_site('sitelift_gsc_metrics', $sid) ?? []);
    $to = '';
    foreach ($all as $r) {
        if (is_array($r) && ($r['websiteId'] ?? null) === $sid && (string) ($r['date'] ?? '') > $to) {
            $to = (string) $r['date'];
        }
    }
    $from = $to !== '' ? gmdate('Y-m-d', strtotime($to . ' -' . ($days - 1) . ' days')) : '';
    $q = [];
    $buckets = [];
    $bq = [];
    $rows = 0;
    foreach ($all as $r) {
        if (!is_array($r) || ($r['websiteId'] ?? null) !== $sid) {
            continue;
        }
        $d = (string) ($r['date'] ?? '');
        if ($d < $from || $d > $to) {
            continue;
        }
        $query = cmp_norm_kw((string) ($r['query'] ?? ''));
        $imp = (float) ($r['impressions'] ?? 0);
        if ($query === '' || $imp <= 0) {
            continue;
        }
        $rows++;
        $clk = (float) ($r['clicks'] ?? 0);
        $pos = (float) ($r['position'] ?? 0);
        $brand = !empty($r['isBranded']) || cmp_is_brand($query, $terms);
        $a = &$q[$query];
        $a ??= [0.0, 0.0, 0.0, $brand];
        $a[0] += $imp;
        $a[1] += $clk;
        $a[2] += $pos * $imp;
        unset($a);
        if (!$brand && $pos >= 0.5 && $pos < 20.5) {
            $b = (int) round($pos);
            $bk = &$buckets[$b];
            $bk ??= ['impressions' => 0.0, 'clicks' => 0.0, 'queries' => 0];
            $bk['impressions'] += $imp;
            $bk['clicks'] += $clk;
            unset($bk);
            $bq[$b][$query] = true;
        }
    }
    foreach ($bq as $b => $set) {
        $buckets[$b]['queries'] = count($set);
    }
    unset($bq);
    $nb = array_filter($q, fn($a) => !$a[3]);
    uasort($nb, fn($a, $b) => $b[0] <=> $a[0]);
    $keep = array_slice(array_keys($nb), 0, 3000);
    foreach ($want as $w) {
        if (isset($q[$w])) {
            $keep[] = $w;
        }
    }
    $keep = array_fill_keys($keep, true);
    // Second pass: most-shown page for each kept query.
    $pages = [];
    foreach ($all as $r) {
        if (!is_array($r) || ($r['websiteId'] ?? null) !== $sid) {
            continue;
        }
        $d = (string) ($r['date'] ?? '');
        if ($d < $from || $d > $to) {
            continue;
        }
        $query = cmp_norm_kw((string) ($r['query'] ?? ''));
        if (!isset($keep[$query])) {
            continue;
        }
        $page = (string) ($r['pageUrl'] ?? $r['page'] ?? '');
        if ($page !== '') {
            $pages[$query][$page] = ($pages[$query][$page] ?? 0) + (float) ($r['impressions'] ?? 0);
        }
    }
    unset($all);
    $out = [];
    foreach ($keep as $k => $_) {
        $a = $q[$k];
        $top = null;
        if (!empty($pages[$k])) {
            arsort($pages[$k]);
            $top = (string) array_key_first($pages[$k]);
        }
        $out[$k] = ['i' => $a[0], 'c' => $a[1], 'p' => $a[0] > 0 ? round($a[2] / $a[0], 2) : null, 'page' => $top, 'b' => $a[3]];
    }
    ksort($buckets);
    $res = ['ver' => $ver, 'queries' => $out, 'buckets' => $buckets, 'rows' => $rows, 'from' => $from ?: null, 'to' => $to ?: null, 'brandTerms' => $terms, 'builtAt' => gmdate('c')];
    cmp_save($sid, 'gsc-agg', $res);
    return $res;
}

/* --------------------------------- Sample --------------------------------- */

/** Junk filter for Search Console queries: operators, URLs, single characters, very long strings. */
function cmp_usable_query(string $q): bool
{
    if (mb_strlen($q) < 2 || mb_strlen($q) > 100 || preg_match('#(^|\s)(site|inurl|intitle|related|cache):|https?://|\.(com|net|org|in)\b/#i', $q)) {
        return false;
    }
    return count(explode(' ', $q)) <= 10;
}

/**
 * Build the keyword sample: manual keywords, then tracked keywords, then top non-brand Search Console queries by impressions.
 * Research websites: their saved keyword list only. Weights follow cmp_weight_plan(): search volume ($volumes from
 * cmp_volume_lookup; null = not looked up yet, the run does it first), Search Console impressions (median when unknown)
 * or 1 for all.
 */
function cmp_build_sample(array $site, array $s, ?array &$rowsCache = null, ?array $volumes = null): array
{
    $sid = (string) $site['id'];
    $plan = cmp_weight_plan($site, $s);
    if (cmp_is_ext($site)) {
        $excluded = array_fill_keys($s['excludedKeywords'], true);
        $items = [];
        foreach ($s['manualKeywords'] as $kw) {
            $key = cmp_norm_kw((string) $kw);
            if ($key !== '' && !isset($excluded[$key]) && !isset($items[$key])) {
                $items[$key] = ['key' => $key, 'keyword' => trim((string) $kw), 'sources' => ['manual'], 'impressions' => null, 'clicks' => null, 'gscPos' => null, 'page' => null];
            }
        }
        $items = array_slice(array_values($items), 0, (int) $s['sampleSize']);
        $applied = cmp_apply_weights($items, $plan, $volumes, null);
        return [
            'items' => $items, 'counts' => ['manual' => count($items), 'tracked' => 0, 'gsc' => 0], 'available' => ['manual' => count($s['manualKeywords']), 'tracked' => 0, 'gsc' => 0],
            'gsc' => ['rows' => 0, 'from' => null, 'to' => null, 'days' => (int) $s['gscDays']], 'brandTerms' => [], 'median' => null, 'weights' => $applied, 'external' => true,
        ];
    }
    $terms = cmp_brand_terms($site);
    $excluded = array_fill_keys($s['excludedKeywords'], true);
    $items = [];
    $add = function (string $kw, string $src, array $extra = []) use (&$items, $excluded) {
        $key = cmp_norm_kw($kw);
        if ($key === '' || isset($excluded[$key])) {
            return;
        }
        if (isset($items[$key])) {
            if (!in_array($src, $items[$key]['sources'], true)) {
                $items[$key]['sources'][] = $src;
            }
            $items[$key] += $extra;
            return;
        }
        $items[$key] = ['key' => $key, 'keyword' => trim($kw), 'sources' => [$src]] + $extra;
    };
    $tracked = [];
    if ($s['useTracked']) {
        foreach ((array) (state_read('sitelift_keywords') ?? []) as $k) {
            if (!is_array($k) || ($k['websiteId'] ?? null) !== $sid || ($k['status'] ?? '') !== 'active') {
                continue;
            }
            $kw = (string) ($k['keyword'] ?? '');
            $tracked[] = [$kw, ['trackedRank' => $k['currentRank'] ?? null, 'targetUrl' => (string) ($k['targetUrl'] ?? '')], !empty($k['isBranded']) || cmp_is_brand(cmp_norm_kw($kw), $terms)];
        }
    }
    $want = array_merge($s['manualKeywords'], array_map(fn($t) => $t[0], $tracked));
    $agg = $s['useGsc'] || $want ? cmp_gsc_agg($site, (int) $s['gscDays'], $want, $rowsCache) : ['queries' => [], 'rows' => 0];
    $gq = $agg['queries'];
    // Brand keywords are left out unless asked for (the tracked flag, the brand terms or Search Console's flag).
    $tracked = array_values(array_filter($tracked, fn($t) => $s['includeBrand'] || !($t[2] || !empty($gq[cmp_norm_kw($t[0])]['b']))));
    foreach ($s['manualKeywords'] as $kw) {
        $add($kw, 'manual');
    }
    foreach ($tracked as [$kw, $extra]) {
        $add($kw, 'tracked', $extra);
    }
    $gscAvailable = 0;
    if ($s['useGsc']) {
        foreach ($gq as $k => $a) {
            if (($a['b'] && !$s['includeBrand']) || !cmp_usable_query((string) $k)) {
                continue;
            }
            $gscAvailable++;
            if (count($items) >= $s['sampleSize'] && !isset($items[$k])) {
                continue;
            }
            $add((string) $k, 'gsc');
        }
    }
    $items = array_slice(array_values($items), 0, (int) $s['sampleSize']);
    $known = [];
    foreach ($items as &$it) {
        $a = $gq[$it['key']] ?? null;
        $it['impressions'] = $a ? (float) $a['i'] : null;
        $it['clicks'] = $a ? (float) $a['c'] : null;
        $it['gscPos'] = $a['p'] ?? null;
        $it['page'] = $a['page'] ?? ($it['targetUrl'] ?? null) ?: null;
        if ($a && $a['i'] > 0) {
            $known[] = (float) $a['i'];
        }
    }
    unset($it);
    sort($known);
    $median = $known ? $known[intdiv(count($known), 2)] : null;
    if ($known && count($known) % 2 === 0) {
        $median = ($known[count($known) / 2 - 1] + $known[count($known) / 2]) / 2;
    }
    $applied = cmp_apply_weights($items, $plan, $volumes, $median === null ? null : (float) $median);
    $counts = ['manual' => 0, 'tracked' => 0, 'gsc' => 0];
    foreach ($items as $it) {
        foreach ($it['sources'] as $src) {
            $counts[$src]++;
        }
    }
    return [
        'items' => $items, 'counts' => $counts, 'available' => ['manual' => count($s['manualKeywords']), 'tracked' => count($tracked), 'gsc' => $gscAvailable],
        'gsc' => ['rows' => $agg['rows'] ?? 0, 'from' => $agg['from'] ?? null, 'to' => $agg['to'] ?? null, 'days' => (int) $s['gscDays']],
        'brandTerms' => $terms, 'median' => $median, 'weights' => $applied, 'external' => false,
    ];
}

/** Volumes for a sample preview (Bing answers about one keyword a second, so a short budget; the run completes them). */
function cmp_sample_with_volumes(array $site, array $s, float $budget = 6.0): array
{
    $plan = cmp_weight_plan($site, $s);
    if ($plan['mode'] !== 'volume') {
        return cmp_build_sample($site, $s);
    }
    $pre = cmp_build_sample($site, $s);
    $v = cmp_volume_lookup(array_column($pre['items'], 'keyword'), (string) $s['country'], (string) $s['language'], $budget);
    $sample = cmp_build_sample($site, $s, $rows, $v['volumes']);
    $sample['weights']['pendingLookups'] = count($v['pending']);
    $sample['weights']['error'] = $v['error'];
    return $sample;
}

/** Credits needed for a sample: keywords without a fresh cached SERP × credits per keyword. */
function cmp_estimate(array $sample, array $s, array $prov): array
{
    $cached = 0;
    foreach ($sample['items'] as $it) {
        if (cmp_serp_cached($it['keyword'], $s['country'], $s['language'], $s['device'], (int) $s['depth'])) {
            $cached++;
        }
    }
    $n = count($sample['items']);
    $per = cmp_credits_per_keyword((string) $prov['provider'], (int) $s['depth']);
    return ['keywords' => $n, 'cached' => $cached, 'requests' => $n - $cached, 'perKeyword' => $per, 'credits' => ($n - $cached) * $per, 'provider' => $prov['provider'], 'providerLabel' => $prov['label'], 'depth' => (int) $s['depth']];
}

/* ---------------------------------- Runs ---------------------------------- */

function cmp_run_state(string $siteId): array
{
    return cmp_load($siteId, 'run', ['status' => 'idle']);
}

function cmp_run_update(string $siteId, callable $fn): array
{
    return with_lock('cmp-run-' . $siteId, function () use ($siteId, $fn) {
        $r = $fn(cmp_run_state($siteId));
        cmp_save($siteId, 'run', $r);
        return $r;
    });
}

/** Start a run. Returns the run state. $confirmCredits must cover the estimate (browser) unless $trigger is cron. */
function cmp_run_start(array $site, string $trigger, ?int $confirmCredits, ?array &$rowsCache = null): array
{
    $sid = (string) $site['id'];
    $prov = cmp_provider();
    if (!$prov['live']) {
        return ['error' => 'NO_PROVIDER', 'message' => $prov['message']];
    }
    $s = cmp_settings($site);
    $sample = cmp_build_sample($site, $s, $rowsCache);
    if (!$sample['items']) {
        return ['error' => 'EMPTY_SAMPLE', 'message' => cmp_is_ext($site) ? 'The keyword list is empty. Add keywords or take the suggestions in Setup and run.' : 'The keyword sample is empty. Add keywords, track keywords, or connect Search Console.'];
    }
    $volPhase = !empty($sample['weights']['pending']);
    $est = cmp_estimate($sample, $s, $prov);
    if ($trigger !== 'cron' && ($confirmCredits === null || $confirmCredits < $est['credits'])) {
        return ['error' => 'CONFIRM', 'message' => 'Confirm the estimated ' . $est['credits'] . ' credits to start.', 'estimate' => $est];
    }
    $id = 'run-' . gmdate('Ymd-His') . '-' . bin2hex(random_bytes(2));
    $res = with_lock('cmp-run-' . $sid, function () use ($sid, $id, $trigger, $s, $sample, $est, $prov, $volPhase) {
        $cur = cmp_run_state($sid);
        if (($cur['status'] ?? '') === 'running') {
            return ['error' => 'RUN_ACTIVE', 'message' => 'A run is already in progress.'];
        }
        $runFile = [
            'id' => $id, 'startedAt' => gmdate('c'), 'trigger' => $trigger, 'provider' => $prov['provider'], 'providerLabel' => $prov['label'],
            'market' => ['country' => $s['country'], 'language' => $s['language'], 'device' => $s['device']], 'depth' => (int) $s['depth'],
            'aioDetection' => $prov['aioDetection'], 'sample' => $sample['items'], 'sampleCounts' => $sample['counts'], 'gsc' => $sample['gsc'],
            'weightMode' => $s['weightMode'], 'weights' => $sample['weights'], 'results' => (object) [],
            'phase' => $volPhase ? 'volumes' : 'serp', 'volumes' => (object) [], 'volPending' => $volPhase ? array_column($sample['items'], 'key') : [],
        ];
        cmp_save($sid, 'runs/' . $id, $runFile);
        $state = [
            'id' => $id, 'status' => 'running', 'trigger' => $trigger, 'startedAt' => $runFile['startedAt'], 'finishedAt' => null, 'lastStepAt' => null,
            'total' => count($sample['items']), 'pos' => 0, 'fetched' => 0, 'cached' => 0, 'failed' => 0, 'credits' => 0, 'estimate' => $est,
            'provider' => $prov['provider'], 'providerLabel' => $prov['label'], 'market' => $runFile['market'], 'depth' => (int) $s['depth'],
            'errors' => [], 'message' => '', 'phase' => $runFile['phase'], 'weights' => cmp_weights_public($sample['weights']),
            'volumesPending' => count($runFile['volPending']),
        ];
        cmp_save($sid, 'run', $state);
        return $state;
    });
    return $res;
}

/**
 * Work through the run queue for up to $budget seconds. Only one step runs at a time per site (others get busy=true).
 * Stops the run as failed after 3 provider errors in a row (bad key, no credits); it can be resumed.
 */
function cmp_run_step(array $site, float $budget): array
{
    $sid = (string) $site['id'];
    $fp = @fopen(cmp_path($sid, '.step.lock'), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        if ($fp) {
            fclose($fp);
        }
        return cmp_run_state($sid) + ['busy' => true];
    }
    try {
        $state = cmp_run_state($sid);
        if (($state['status'] ?? '') !== 'running') {
            return $state;
        }
        $run = cmp_load($sid, 'runs/' . $state['id']);
        if (!is_array($run)) {
            return cmp_run_update($sid, fn($r) => ['status' => 'failed', 'message' => 'The run file is missing; start a new run.'] + $r);
        }
        $prov = cmp_provider();
        if (!$prov['live']) {
            return cmp_run_update($sid, fn($r) => array_merge($r, ['status' => 'failed', 'message' => $prov['message']]));
        }
        $id = $state['id'];
        $results = is_array($run['results'] ?? null) ? $run['results'] : [];
        $deadline = microtime(true) + $budget;
        $m = $run['market'];
        if (($run['phase'] ?? 'serp') === 'volumes') {
            cmp_run_volumes($run, $site, min($budget, 25.0));
            cmp_save($sid, 'runs/' . $state['id'], $run);
            $state = cmp_run_update($sid, function ($r) use ($run, $state) {
                if (($r['id'] ?? '') !== $state['id']) {
                    return $r; // stopped and started again meanwhile: the new run is not ours to change
                }
                $r['phase'] = $run['phase'];
                $r['weights'] = cmp_weights_public($run['weights']);
                $r['volumesPending'] = count($run['volPending'] ?? []);
                $r['lastStepAt'] = gmdate('c');
                return $r;
            });
            if ($run['phase'] === 'volumes' || microtime(true) > $deadline - 2 || ($state['id'] ?? '') !== $id || ($state['status'] ?? '') !== 'running') {
                return $state;
            }
        }
        $depth = (int) $run['depth'];
        $pos = (int) $state['pos'];
        $total = count($run['sample']);
        $streak = 0;
        $c = ['fetched' => 0, 'cached' => 0, 'failed' => 0, 'credits' => 0];
        $errors = [];
        $fatal = '';
        while ($pos < $total && microtime(true) < $deadline) {
            $now = cmp_run_state($sid);
            if (($now['id'] ?? '') !== $id || ($now['status'] ?? '') !== 'running') {
                break; // stopped (or started again) while this step works: no more paid searches
            }
            $it = $run['sample'][$pos];
            $q = (string) $it['keyword'];
            $hit = cmp_serp_cached($q, $m['country'], $m['language'], $m['device'], $depth);
            $wasCached = $hit !== null;
            if ($hit === null) {
                $r = cmp_serp_fetch($prov, $q, $m['country'], $m['language'], $m['device'], $depth);
                if (isset($r['error'])) {
                    $streak++;
                    $c['failed']++;
                    $errors[] = ['keyword' => $q, 'message' => mb_substr((string) $r['error'], 0, 200)];
                    $results[$it['key']] = ['k' => $q, 'w' => $it['weight'], 'ws' => $it['weightSource'], 'e' => mb_substr((string) $r['error'], 0, 200)];
                    $pos++;
                    if ($streak >= 3) {
                        // The provider is down or refuses the key: a resumed run searches these three again.
                        $fatal = (string) $r['error'];
                        $pos -= $streak;
                        $c['failed'] -= $streak;
                        array_splice($errors, -$streak);
                        foreach (array_slice($run['sample'], $pos, $streak) as $x) {
                            unset($results[$x['key']]);
                        }
                        break;
                    }
                    continue;
                }
                $c['credits'] += cmp_credits_per_keyword($prov['provider'], $depth);
                $org = [];
                foreach ((array) ($r['organic'] ?? []) as $o) {
                    $p = (int) ($o[0] ?? 0);
                    if ($p >= 1 && $p <= $depth && is_string($o[1] ?? null) && $o[1] !== '') {
                        $org[] = [$p, (string) $o[1], mb_substr((string) ($o[2] ?? ''), 0, 140)];
                    }
                }
                $hit = ['q' => $q, 'ts' => time(), 'depth' => $depth, 'provider' => $prov['provider'], 'organic' => $org,
                    'features' => array_values((array) ($r['features'] ?? [])), 'snippetUrl' => $r['snippetUrl'] ?? null,
                    'paa' => array_slice((array) ($r['paa'] ?? []), 0, 8), 'related' => array_slice((array) ($r['related'] ?? []), 0, 8)];
                cmp_save('_serp', cmp_serp_key($q, $m['country'], $m['language'], $m['device']), $hit);
                $c['fetched']++;
            } else {
                $c['cached']++;
            }
            $streak = 0;
            $results[$it['key']] = [
                'k' => $q, 'w' => $it['weight'], 'ws' => $it['weightSource'], 'o' => array_values(array_filter($hit['organic'], fn($o) => $o[0] <= $depth)),
                'f' => $hit['features'], 's' => $hit['snippetUrl'], 'paa' => $hit['paa'] ?? [], 'rel' => $hit['related'] ?? [],
                'at' => gmdate('c', (int) $hit['ts']), 'c' => $wasCached,
            ];
            $pos++;
        }
        $run['results'] = $results;
        cmp_save($sid, 'runs/' . $state['id'], $run);
        $done = $pos >= $total;
        $state = cmp_run_update($sid, function ($r) use ($id, $pos, $c, $errors, $fatal, $done) {
            if (($r['id'] ?? '') !== $id) {
                return $r;
            }
            $r['pos'] = $pos;
            foreach ($c as $k => $v) {
                $r[$k] = (int) ($r[$k] ?? 0) + $v;
            }
            $r['errors'] = array_slice(array_merge($r['errors'] ?? [], $errors), -50);
            $r['lastStepAt'] = gmdate('c');
            if ($fatal !== '' && $r['status'] === 'running') {
                $r['status'] = 'failed';
                $r['message'] = 'Stopped after 3 failed searches in a row: ' . $fatal;
            } elseif ($done) {
                $r['status'] = 'done';
                $r['finishedAt'] = gmdate('c');
                $r['message'] = '';
            }
            return $r;
        });
        if ($done && ($state['id'] ?? '') === $id) {
            cmp_run_finish($sid, $state, $run);
        }
        return $state;
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

/** Weight info shown with a run (no keyword lists). */
function cmp_weights_public(array $w): array
{
    return array_intersect_key($w, array_flip(['mode', 'source', 'label', 'reason', 'requested', 'known', 'imputed', 'fallback', 'pending', 'pendingLookups', 'error']));
}

/**
 * Volume phase of a run: look up search volumes for the sample (Bing answers about one a second, so this can take
 * several steps), then set the keyword weights and move on to the searches. A failed lookup falls back to Search
 * Console impressions (projects) or equal weights, and says so.
 */
function cmp_run_volumes(array &$run, array $site, float $budget): void
{
    $pending = array_values((array) ($run['volPending'] ?? []));
    $vols = is_array($run['volumes'] ?? null) ? $run['volumes'] : [];
    $error = null;
    if ($pending) {
        $r = cmp_volume_lookup($pending, (string) $run['market']['country'], (string) $run['market']['language'], max(2.0, $budget - 3));
        foreach ($r['volumes'] as $k => $v) {
            $vols[$k] = $v;
        }
        $error = $r['error'];
        $pending = $error !== null && !$r['volumes'] ? [] : array_values(array_intersect($pending, $r['pending']));
        if ($r['fallbackFrom']) {
            $run['weights']['note'] = 'Google Ads did not answer, so Bing volumes were used.';
        }
    }
    $run['volumes'] = $vols ?: (object) [];
    $run['volPending'] = $pending;
    if ($pending) {
        return;
    }
    $items = $run['sample'];
    $gsc = [];
    foreach ($items as $it) {
        if (($it['impressions'] ?? null) !== null && $it['impressions'] > 0) {
            $gsc[] = (float) $it['impressions'];
        }
    }
    sort($gsc);
    $median = $gsc ? $gsc[intdiv(count($gsc), 2)] : null;
    $plan = array_intersect_key($run['weights'], array_flip(['mode', 'source', 'label', 'reason', 'requested']));
    $applied = cmp_apply_weights($items, $plan, $vols, $median);
    if ($error !== null) {
        $applied['error'] = $error;
        if ($applied['mode'] !== 'volume') {
            $applied['fallback'] = 'Search volumes could not be read (' . $error . '), so ' . ($applied['mode'] === 'gsc' ? 'Search Console impressions were used.' : 'every keyword counts the same.');
        }
    }
    $run['sample'] = $items;
    $run['weights'] = $applied;
    $run['phase'] = 'serp';
}

/** Record a completed run in the index and drop the oldest run files. */
function cmp_run_finish(string $sid, array $state, array $run): void
{
    $ok = 0;
    foreach ($run['results'] as $r) {
        if (empty($r['e'])) {
            $ok++;
        }
    }
    with_lock('cmp-index-' . $sid, function () use ($sid, $state, $run, $ok) {
        $idx = cmp_load($sid, 'runs/index', []);
        $idx = array_values(array_filter($idx, fn($x) => ($x['id'] ?? '') !== $state['id']));
        array_unshift($idx, [
            'id' => $state['id'], 'startedAt' => $state['startedAt'], 'finishedAt' => $state['finishedAt'], 'trigger' => $state['trigger'],
            'provider' => $state['provider'], 'market' => $run['market'], 'depth' => $run['depth'], 'keywords' => count($run['sample']),
            'ok' => $ok, 'failed' => count($run['sample']) - $ok, 'credits' => $state['credits'] ?? 0,
        ]);
        foreach (array_slice($idx, CMP_KEEP_RUNS) as $old) {
            @unlink(cmp_path($sid, 'runs/' . basename((string) $old['id']) . '.json'));
        }
        cmp_save($sid, 'runs/index', array_slice($idx, 0, CMP_KEEP_RUNS));
    });
    if (function_exists('log_activity')) {
        log_activity('competitors_run', 'Competitor analysis run finished: ' . $ok . ' keywords, ' . ($state['credits'] ?? 0) . ' SERP credits', $sid, null);
    }
}

/* -------------------------------- Analysis -------------------------------- */

function cmp_latest_run(string $sid): ?array
{
    foreach (cmp_load($sid, 'runs/index', []) as $x) {
        $r = cmp_load($sid, 'runs/' . basename((string) $x['id']));
        if (is_array($r)) {
            return $r + ['finishedAt' => $x['finishedAt'] ?? null, 'credits' => $x['credits'] ?? 0];
        }
    }
    return null;
}

function cmp_tracked_domains(array $site, array $s): array
{
    return array_merge([cmp_site_domain($site)], array_column($s['competitors'], 'domain'));
}

/** Share of voice per run for the current settings (cached until the settings or the runs change). */
function cmp_history(array $site, array $s): array
{
    $sid = (string) $site['id'];
    $idx = cmp_load($sid, 'runs/index', []);
    $domains = cmp_tracked_domains($site, $s);
    $curve = cmp_curve($s);
    $ver = md5(json_encode([$domains, $curve, $s['aioFactor'], array_column($idx, 'id'), 'v1']));
    $c = cmp_load($sid, 'history-cache');
    if (is_array($c) && ($c['ver'] ?? '') === $ver) {
        return $c['runs'];
    }
    $out = [];
    $prevKeys = null;
    foreach (array_reverse($idx) as $x) {
        $run = cmp_load($sid, 'runs/' . basename((string) $x['id']));
        if (!is_array($run)) {
            continue;
        }
        $r = cmp_sov_only($run, $domains, $curve, (float) $s['aioFactor'], (int) $run['depth']);
        $keys = array_keys(array_filter((array) $run['results'], fn($v) => empty($v['e'])));
        [$j] = $prevKeys === null ? [null] : cmp_jaccard($prevKeys, $keys);
        $out[] = ['id' => $x['id'], 'date' => $x['finishedAt'] ?? $x['startedAt'], 'keywords' => $r['keywords'], 'market' => $run['market'], 'depth' => $run['depth'], 'sov' => $r['sov'], 'sampleSimilarity' => $j];
        $prevKeys = $keys;
    }
    cmp_save($sid, 'history-cache', ['ver' => $ver, 'runs' => $out]);
    return $out;
}

/** Weight info of a run; runs from before volume weighting used Search Console impressions or equal weights. */
function cmp_run_weights(array $run): array
{
    if (is_array($run['weights'] ?? null)) {
        return cmp_weights_public($run['weights']);
    }
    return ($run['weightMode'] ?? 'auto') === 'equal'
        ? ['mode' => 'equal', 'source' => null, 'label' => 'Equal weights', 'reason' => 'Weighting was off for this run.']
        : ['mode' => 'gsc', 'source' => 'gsc', 'label' => 'Measured: Search Console impressions', 'reason' => 'Keywords were weighted by Search Console impressions.'];
}

function cmp_analysis(array $site, array $s, ?array $run): ?array
{
    if (!$run) {
        return null;
    }
    $labels = [];
    foreach ($s['competitors'] as $c) {
        $labels[$c['domain']] = $c['name'];
    }
    $a = cmp_analyze($run, [
        'site' => cmp_site_domain($site), 'competitors' => array_column($s['competitors'], 'domain'), 'curve' => cmp_curve($s),
        'aio' => (float) $s['aioFactor'], 'depth' => (int) $run['depth'], 'overlapTop' => (int) $s['overlapTop'], 'ignore' => $s['ignore'], 'labels' => $labels,
    ]);
    $hist = cmp_history($site, $s);
    $prev = count($hist) >= 2 ? $hist[count($hist) - 2] : null;
    foreach ($a['domains'] as &$d) {
        $p = $prev['sov'][$d['domain']] ?? null;
        $d['sovPrev'] = $p;
        $d['sovDelta'] = $p !== null && $d['sov'] !== null ? $d['sov'] - $p : null;
    }
    unset($d);
    $dismissed = array_fill_keys($s['dismissed'], true);
    foreach ($a['discovered'] as &$x) {
        $x['dismissed'] = isset($dismissed[$x['domain']]);
    }
    unset($x);
    $a['run'] = [
        'id' => $run['id'], 'startedAt' => $run['startedAt'], 'finishedAt' => $run['finishedAt'] ?? null, 'trigger' => $run['trigger'], 'provider' => $run['provider'],
        'providerLabel' => $run['providerLabel'] ?? $run['provider'], 'market' => $run['market'], 'depth' => $run['depth'], 'aioDetection' => (bool) ($run['aioDetection'] ?? false),
        'sampleSize' => count($run['sample']), 'sampleCounts' => $run['sampleCounts'] ?? null, 'weightMode' => $run['weightMode'] ?? 'auto', 'credits' => $run['credits'] ?? 0,
        'weights' => cmp_run_weights($run),
        'previous' => $prev ? ['id' => $prev['id'], 'date' => $prev['date'], 'market' => $prev['market'], 'depth' => $prev['depth'], 'sampleSimilarity' => $hist[count($hist) - 1]['sampleSimilarity'] ?? null] : null,
    ];
    $a['ctrSource'] = $s['ctrSource'] === 'calibrated' && ($s['calibration']['status'] ?? '') !== 'ok' ? 'default' : $s['ctrSource'];
    return $a;
}

/* -------------------------------- Profiles -------------------------------- */

function cmp_profile_name(string $domain): string
{
    return 'profiles/' . preg_replace('/[^a-z0-9.-]/', '', $domain);
}

function cmp_profiles(string $sid, array $domains): array
{
    $out = [];
    foreach ($domains as $d) {
        $p = cmp_load($sid, cmp_profile_name($d));
        if (is_array($p)) {
            $out[$d] = $p;
        }
    }
    return $out;
}

/** Domains a profile may be built for: the site, the competitor set, business-profile domains and discovered SERP domains. */
function cmp_allowed_profile_domain(array $site, array $s, string $d): bool
{
    if (in_array($d, cmp_tracked_domains($site, $s), true)) {
        return true;
    }
    foreach ((array) ($site['business']['competitors'] ?? []) as $c) {
        if (cmp_clean_domain((string) $c) === $d) {
            return true;
        }
    }
    return false;
}

function cmp_authority_refresh(array $site, array $s): array
{
    $sid = (string) $site['id'];
    $keys = cmp_keys();
    $domains = array_values(array_unique(array_map('cmp_root_domain', cmp_tracked_domains($site, $s))));
    $res = ['openPageRank' => null, 'ahrefs' => null];
    if ($keys['openPageRank'] !== '') {
        $res['openPageRank'] = cmp_opr_fetch($domains, $keys['openPageRank']);
    }
    if ($keys['ahrefs'] !== '') {
        $res['ahrefs'] = cmp_ahrefs_fetch($domains, $keys['ahrefs']);
    }
    $now = gmdate('c');
    foreach (cmp_tracked_domains($site, $s) as $d) {
        $root = cmp_root_domain($d);
        with_lock('cmp-prof-' . $sid, function () use ($sid, $d, $root, $res, $now) {
            $p = cmp_load($sid, cmp_profile_name($d), ['domain' => $d]);
            $auth = is_array($p['authority'] ?? null) ? $p['authority'] : [];
            foreach (['openPageRank', 'ahrefs'] as $k) {
                if ($res[$k] && $res[$k]['ok']) {
                    $v = $res[$k]['values'][$root] ?? $res[$k]['values'][$d] ?? null;
                    $auth[$k] = ['value' => $v['value'] ?? null, 'rank' => $v['rank'] ?? null, 'fetchedAt' => $now, 'target' => $root];
                }
            }
            $p['authority'] = $auth;
            cmp_save($sid, cmp_profile_name($d), $p);
        });
    }
    return [
        'openPageRank' => $res['openPageRank'] ? ['ok' => $res['openPageRank']['ok'], 'error' => $res['openPageRank']['error'], 'count' => count($res['openPageRank']['values'])] : null,
        'ahrefs' => $res['ahrefs'] ? ['ok' => $res['ahrefs']['ok'], 'error' => $res['ahrefs']['error'], 'count' => count($res['ahrefs']['values'])] : null,
    ];
}

function cmp_profile_refresh(array $site, array $s, string $domain, float $budget): array
{
    $sid = (string) $site['id'];
    $p = cmp_build_profile($domain, $s['device'], microtime(true) + $budget);
    return with_lock('cmp-prof-' . $sid, function () use ($sid, $domain, $p) {
        $old = cmp_load($sid, cmp_profile_name($domain), []);
        foreach (['authority', 'facts'] as $k) {
            if (isset($old[$k])) {
                $p[$k] = $old[$k];
            }
        }
        cmp_save($sid, cmp_profile_name($domain), $p);
        return $p;
    });
}

/**
 * Domain facts for a profile: registration and expiry (RDAP), first Wayback capture, TLS certificate, IPv6 and
 * DNSSEC, Tranco rank, Wikidata entity and, when switched on, Google Web Risk. Stored in the profile as 'facts'.
 */
function cmp_facts_refresh(array $site, string $domain): array
{
    $sid = (string) $site['id'];
    $p = cmp_load($sid, cmp_profile_name($domain), ['domain' => $domain]);
    $homeUrl = (string) ($p['home']['url'] ?? '');
    $host = $homeUrl !== '' ? strtolower((string) parse_url($homeUrl, PHP_URL_HOST)) : $domain;
    if ($host === '' || filter_var($host, FILTER_VALIDATE_IP)) {
        $host = $domain;
    }
    $root = cmp_root_domain($domain);
    $facts = [
        'fetchedAt' => gmdate('c'), 'host' => $host,
        'domain' => cmp_domain_facts($host),
        'tranco' => cmp_tranco($root),
        'wikidata' => cmp_wikidata($root),
        'webrisk' => cmp_webrisk_ready() ? cmp_webrisk($homeUrl !== '' ? $homeUrl : 'https://' . $host . '/', $root) : null,
    ];
    return with_lock('cmp-prof-' . $sid, function () use ($sid, $domain, $facts) {
        $p = cmp_load($sid, cmp_profile_name($domain), ['domain' => $domain]);
        $p['facts'] = $facts;
        cmp_save($sid, cmp_profile_name($domain), $p);
        return $p;
    });
}

/** A domain that ranks in the latest run (for keyword ideas of a discovered competitor). */
function cmp_domain_in_run(string $sid, string $d): bool
{
    $run = cmp_latest_run($sid);
    foreach ((array) ($run['results'] ?? []) as $r) {
        foreach ((array) ($r['o'] ?? []) as $o) {
            if (cmp_host_matches(cmp_host((string) ($o[1] ?? '')), $d)) {
                return true;
            }
        }
    }
    return false;
}

/* ------------------------------ Page vs page ------------------------------ */

function cmp_page_compare(array $site, array $s, array $b): array
{
    $sid = (string) $site['id'];
    $run = cmp_latest_run($sid);
    if (!$run) {
        json_error(409, 'NO_RUN', 'Run the analysis first.');
    }
    $key = cmp_norm_kw((string) ($b['keyword'] ?? ''));
    $r = $run['results'][$key] ?? null;
    if (!is_array($r) || !is_array($r['o'] ?? null)) {
        json_error(404, 'NO_KEYWORD', 'This keyword is not in the latest run.');
    }
    $siteDomain = cmp_site_domain($site);
    $comp = cmp_clean_domain((string) ($b['competitor'] ?? ''));
    $compUrl = trim((string) ($b['competitorUrl'] ?? ''));
    if ($compUrl !== '') {
        $ok = false;
        foreach ($r['o'] as $o) {
            if ($o[1] === $compUrl) {
                $ok = true;
            }
        }
        if (!$ok) {
            json_error(422, 'BAD_URL', 'Pick a page that ranks for this keyword.');
        }
    } else {
        [, $compUrl] = cmp_best_pos($r['o'], $comp);
        if (!$compUrl) {
            json_error(404, 'NOT_RANKING', $comp . ' does not rank for this keyword in the latest run.');
        }
    }
    $siteUrl = trim((string) ($b['siteUrl'] ?? ''));
    $siteSource = 'chosen';
    if ($siteUrl !== '') {
        if (!cmp_host_matches(cmp_host($siteUrl), cmp_root_domain($siteDomain)) || !preg_match('#^https?://#i', $siteUrl)) {
            json_error(422, 'BAD_URL', 'The page must be on ' . $siteDomain . '.');
        }
    } else {
        [, $siteUrl] = cmp_best_pos($r['o'], $siteDomain);
        $siteSource = 'serp';
        if (!$siteUrl) {
            foreach ($run['sample'] as $it) {
                if ($it['key'] === $key && !empty($it['page'])) {
                    $siteUrl = (string) $it['page'];
                    $siteSource = in_array('gsc', $it['sources'], true) && !empty($it['impressions']) ? 'search_console' : 'target_url';
                }
            }
        }
    }
    $kw = (string) $r['k'];
    $one = function (?string $url) use ($sid, $kw): array {
        if (!$url) {
            return ['error' => 'No page found for this keyword. Enter one of your pages to compare.'];
        }
        $h = md5($url . '|' . cmp_norm_kw($kw));
        $c = cmp_load($sid, 'pages/' . $h);
        if (is_array($c) && time() - (int) ($c['ts'] ?? 0) < CMP_SERP_TTL) {
            return $c['facts'];
        }
        $f = cmp_fetch($url, ['timeout' => 15]);
        if ($f['status'] !== 200 || $f['body'] === '') {
            return ['url' => $url, 'error' => 'Could not read the page (' . ($f['error'] ?: 'HTTP ' . $f['status']) . ').'];
        }
        $facts = cmp_page_facts($f['body'], $f['url'], $f['headers'], $kw) + ['status' => $f['status'], 'ms' => $f['ms'], 'bytes' => $f['bytes'], 'fetchedAt' => gmdate('c')];
        $facts['requestedUrl'] = $url;
        cmp_save($sid, 'pages/' . $h, ['ts' => time(), 'facts' => $facts]);
        return $facts;
    };
    [$sp] = cmp_best_pos($r['o'], $siteDomain);
    [$cp] = cmp_best_pos($r['o'], cmp_host($compUrl));
    return ['keyword' => $kw, 'sitePos' => $sp, 'competitorPos' => $cp, 'siteSource' => $siteSource, 'site' => $one($siteUrl), 'competitor' => $one($compUrl), 'serpDate' => $r['at'] ?? null];
}

/* ------------------------------ Calibration ------------------------------ */

function cmp_calibration_run(array $site, array $s): array
{
    $agg = cmp_gsc_agg($site, (int) $s['gscDays']);
    $buckets = [];
    foreach (($agg['buckets'] ?? []) as $p => $b) {
        $buckets[(int) $p] = $b;
    }
    $fit = cmp_calibrate($buckets);
    $fit['fittedAt'] = gmdate('c');
    $fit['from'] = $agg['from'] ?? null;
    $fit['to'] = $agg['to'] ?? null;
    $fit['days'] = (int) $s['gscDays'];
    $fit['brandTerms'] = $agg['brandTerms'] ?? [];
    return $fit;
}

/* --------------------------------- Report --------------------------------- */

function cmp_report(array $site): array
{
    $s = cmp_settings($site);
    $run = cmp_latest_run((string) $site['id']);
    $a = cmp_analysis($site, $s, $run);
    if (!$a) {
        return ['available' => false];
    }
    $profiles = cmp_profiles((string) $site['id'], array_column($a['domains'], 'domain'));
    $dr = function (string $d) use ($profiles) {
        $v = $profiles[$d]['authority']['ahrefs']['value'] ?? null;
        return is_numeric($v) ? (float) $v : null;
    };
    $topWins = [];
    foreach ($a['headToHead'] as $h) {
        foreach (array_slice($h['winList'], 0, 20) as $w) {
            $topWins[] = $w + ['competitor' => $h['domain']];
        }
    }
    usort($topWins, fn($x, $y) => $y['value'] <=> $x['value']);
    $seen = [];
    $wins = [];
    foreach ($topWins as $w) {
        if (isset($seen[$w['key']])) {
            continue;
        }
        $seen[$w['key']] = true;
        $wins[] = ['keyword' => $w['keyword'], 'sitePos' => $w['sitePos'], 'competitor' => $w['competitor'], 'competitorPos' => $w['compPos'], 'weight' => $w['weight']];
        if (count($wins) >= 10) {
            break;
        }
    }
    return [
        'available' => true,
        'runDate' => $a['run']['finishedAt'] ?? $a['run']['startedAt'],
        'previousRunDate' => $a['run']['previous']['date'] ?? null,
        'sampleSize' => $a['run']['sampleSize'], 'keywordsCounted' => $a['keywordsCounted'],
        'market' => $a['run']['market'], 'provider' => $a['run']['providerLabel'], 'depth' => $a['run']['depth'],
        'ctrSource' => $a['ctrSource'], 'aioFactor' => $a['aioFactor'], 'aioCount' => $a['aioCount'],
        'domains' => array_map(fn($d) => ['domain' => $d['domain'], 'label' => $d['label'], 'isSite' => $d['isSite'], 'sov' => $d['sov'], 'sovDelta' => $d['sovDelta'], 'top3' => $d['top3'], 'top10' => $d['top10'], 'avgPos' => $d['avgPos'], 'dr' => $dr($d['domain'])], $a['domains']),
        'scope' => cmp_is_ext($site) ? 'external' : 'project',
        'weights' => $a['run']['weights'],
        'topGaps' => array_map(fn($g) => ['keyword' => $g['keyword'], 'competitor' => $g['competitors'][0]['domain'], 'competitorPos' => $g['competitors'][0]['pos'], 'sitePos' => $g['sitePos'], 'competitorsInTop10' => count($g['competitors']), 'weight' => $g['weight']], array_slice($a['gaps'], 0, 10)),
        'gapCount' => $a['gapCount'],
        'topWins' => $wins,
        'features' => ['counts' => $a['features']['counts'], 'snippetOwners' => array_slice($a['features']['snippetOwners'], 0, 8)],
    ];
}

/* ------------------------------- Overview ------------------------------- */

function cmp_public_settings(array $s): array
{
    return $s;
}

function cmp_overview(array $me, array $site): array
{
    $sid = (string) $site['id'];
    $s = cmp_settings($site);
    $prov = cmp_provider();
    unset($prov['cfg']);
    $run = cmp_latest_run($sid);
    $mk = (int) ($run ? count($run['sample']) : $s['sampleSize']);
    $domains = array_values(array_unique(array_merge(cmp_tracked_domains($site, $s), array_values(array_filter(array_map(fn($c) => cmp_clean_domain((string) $c), (array) ($site['business']['competitors'] ?? [])))))));
    $ext = cmp_is_ext($site);
    $ideas = [];
    foreach (glob(module_dir('competitors', $sid) . '/ideas/*.json') ?: [] as $f) {
        $ideas[basename($f, '.json')] = gmdate('c', (int) filemtime($f));
    }
    $sug = $ext ? cmp_load($sid, 'suggest') : null;
    $target = null;
    if ($ext) {
        $t = function_exists('target_get') ? target_get($sid) : null;
        $target = [
            'id' => $sid, 'url' => (string) ($site['url'] ?? ''), 'domain' => (string) ($site['domain'] ?? ''), 'name' => (string) ($site['name'] ?? ''),
            'country' => (string) ($site['country'] ?? ''), 'language' => (string) ($site['language'] ?? ''), 'keywords' => count((array) ($site['keywords'] ?? [])),
            'competitors' => count((array) ($site['competitors'] ?? [])), 'canEdit' => $t ? target_editable($me, $t) : false,
        ];
    }
    return [
        'scope' => $ext ? 'external' : 'project',
        'target' => $target,
        'integrations' => ['volume' => cmp_volume_label(cmp_volume_source()), 'ads' => cmp_ads_connected(), 'webrisk' => cmp_webrisk_ready()],
        'weights' => cmp_weight_plan($site, $s),
        'limits' => $ext ? cmp_ext_limits_public($me) : null,
        'suggest' => is_array($sug) ? ['generatedAt' => $sug['generatedAt'] ?? null, 'method' => $sug['method'] ?? null, 'count' => count((array) ($sug['candidates'] ?? []))] : null,
        'ideasCached' => (object) $ideas,
        'siteDomain' => cmp_site_domain($site),
        'settings' => cmp_public_settings($s),
        'defaults' => ['ctr' => CMP_DEFAULT_CTR, 'ignore' => CMP_DEFAULT_IGNORE, 'aioFactor' => 0.55],
        'curve' => cmp_curve($s),
        'serp' => $prov,
        'keys' => cmp_keys_public(),
        'googleKey' => function_exists('google_api_key') && google_api_key() !== '',
        'state' => cmp_run_state($sid),
        'runs' => cmp_load($sid, 'runs/index', []),
        'analysis' => cmp_analysis($site, $s, $run),
        'history' => cmp_history($site, $s),
        'profiles' => cmp_profiles($sid, $domains),
        'ai' => (object) cmp_load($sid, 'ai', []),
        'canRun' => user_can($me, 'sync') && (!$ext || ($target['canEdit'] ?? false)),
        'canKeys' => user_can($me, 'sync') && user_can($me, 'settings'),
        'monthlyEstimate' => [
            'keywords' => $mk,
            'credits' => $mk * cmp_credits_per_keyword((string) $prov['provider'], (int) $s['depth']),
            'basis' => $run ? 'last run' : 'sample size setting',
        ],
    ];
}

/* --------------------------------- Router --------------------------------- */

function competitors_route(array $me, array $site, string $r2, string $r3, string $method): void
{
    $sid = (string) $site['id'];
    $b = $method === 'GET' ? [] : body();
    $sync = fn() => require_perm($me, 'sync');

    if ($r2 === '' && $method === 'GET') {
        json_out(cmp_overview($me, $site));
    }
    if ($r2 === 'run' && $r3 === '' && $method === 'GET') {
        json_out(cmp_run_state($sid));
    }
    if ($r2 === 'report' && $method === 'GET') {
        json_out(cmp_report($site));
    }
    if ($r2 === 'serp' && $method === 'GET') {
        $run = cmp_latest_run($sid);
        $k = cmp_norm_kw((string) ($_GET['k'] ?? ''));
        $r = $run['results'][$k] ?? null;
        if (!is_array($r)) {
            json_error(404, 'NO_KEYWORD', 'This keyword is not in the latest run.');
        }
        json_out(['keyword' => $r['k'], 'organic' => $r['o'] ?? [], 'features' => $r['f'] ?? [], 'snippetUrl' => $r['s'] ?? null, 'paa' => $r['paa'] ?? [], 'related' => $r['rel'] ?? [], 'fetchedAt' => $r['at'] ?? null, 'error' => $r['e'] ?? null, 'market' => $run['market'], 'depth' => $run['depth']]);
    }
    if ($r2 === 'sample' && $method === 'GET') {
        $s = cmp_settings($site);
        // ?volumes=1 (the preview table) looks up search volumes; the estimate alone does not need them.
        $sample = !empty($_GET['volumes']) ? cmp_sample_with_volumes($site, $s) : cmp_build_sample($site, $s);
        $prov = cmp_provider();
        $est = $prov['live'] ? cmp_estimate($sample, $s, $prov) : null;
        json_out(['sample' => $sample, 'estimate' => $est, 'live' => $prov['live']]);
    }
    if ($r2 === 'profile' && $r3 !== '' && $method === 'GET') {
        $p = cmp_load($sid, cmp_profile_name(cmp_clean_domain($r3)));
        is_array($p) ? json_out($p) : json_error(404, 'NO_PROFILE', 'No profile yet.');
    }
    if ($r2 === 'suggest' && $method === 'GET') {
        $c = cmp_load($sid, 'suggest');
        json_out(['suggest' => is_array($c) ? $c : null]);
    }
    if ($r2 === 'ideas' && $r3 !== '' && $method === 'GET') {
        $d = cmp_clean_domain($r3);
        $c = $d !== '' ? cmp_load($sid, cmp_ideas_name($d)) : null;
        json_out(['ideas' => is_array($c) ? cmp_ideas_mark($site, cmp_settings($site), $c) : null, 'adsConnected' => cmp_ads_connected()]);
    }

    // Everything below changes data or spends credits.
    if ($method !== 'POST' && $method !== 'PUT') {
        return;
    }
    $sync();
    if ($r2 === 'settings') {
        throttle('cmp-settings:' . $sid, 120, 3600);
        $s = cmp_settings_update($site, $b, $me);
        log_activity_on_success('competitors_settings', 'Changed competitor analysis settings', $sid);
        json_out(['success' => true, 'settings' => cmp_public_settings($s), 'curve' => cmp_curve($s)]);
    }
    if ($r2 === 'run' && $r3 === 'start') {
        throttle('cmp-run:' . $sid, 10, 3600);
        $res = cmp_is_ext($site)
            ? with_lock('cmp-ext-start', function () use ($site, $me, $b) {
                $lim = cmp_ext_limit_check($site, $me);
                if ($lim) {
                    return $lim;
                }
                $res = cmp_run_start($site, 'browser', isset($b['confirmCredits']) ? (int) $b['confirmCredits'] : null);
                if (!isset($res['error'])) {
                    cmp_ext_count_start($me);
                }
                return $res;
            })
            : cmp_run_start($site, 'browser', isset($b['confirmCredits']) ? (int) $b['confirmCredits'] : null);
        if (isset($res['error'])) {
            json_error($res['error'] === 'CONFIRM' ? 409 : ($res['error'] === 'EXTERNAL_LIMIT' ? 429 : 422), $res['error'], $res['message'], isset($res['estimate']) ? ['estimate' => $res['estimate']] : []);
        }
        log_activity('competitors_run_start', 'Started a competitor analysis run (' . $res['total'] . ' keywords, up to ' . $res['estimate']['credits'] . ' SERP credits)', $sid, $me);
        json_out($res);
    }
    if ($r2 === 'run' && $r3 === 'step') {
        throttle('cmp-step:' . $sid, 400, 3600);
        @set_time_limit(CMP_STEP_SECONDS + 60);
        json_out(cmp_run_step($site, CMP_STEP_SECONDS));
    }
    if ($r2 === 'run' && $r3 === 'cancel') {
        json_out(cmp_run_update($sid, fn($r) => ($r['status'] ?? '') === 'running' ? array_merge($r, ['status' => 'cancelled', 'message' => 'Stopped by ' . ($me['email'] ?? 'a user') . '.', 'finishedAt' => gmdate('c')]) : $r));
    }
    if ($r2 === 'run' && $r3 === 'resume') {
        throttle('cmp-run:' . $sid, 10, 3600);
        $prov = cmp_provider();
        if (!$prov['live']) {
            json_error(422, 'NO_PROVIDER', $prov['message']);
        }
        if (cmp_is_ext($site) && count(cmp_ext_running($sid)) >= CMP_EXT_MAX_RUNNING) {
            json_error(429, 'EXTERNAL_LIMIT', 'Two competitor analyses of other websites are already running in this workspace. Resume this one when one of them has finished.');
        }
        json_out(cmp_run_update($sid, function ($r) {
            if (in_array($r['status'] ?? '', ['failed', 'cancelled'], true) && isset($r['id']) && (int) $r['pos'] < (int) $r['total']) {
                $r['status'] = 'running';
                $r['message'] = '';
                $r['finishedAt'] = null;
            }
            return $r;
        }));
    }
    if ($r2 === 'calibrate') {
        if (cmp_is_ext($site)) {
            json_error(422, 'NO_GSC', 'Research websites have no Search Console data to calibrate from.');
        }
        throttle('cmp-cal:' . $sid, 20, 3600);
        @ini_set('memory_limit', '1024M');
        $fit = cmp_calibration_run($site, cmp_settings($site));
        $s = with_lock('cmp-settings-' . $sid, function () use ($site, $sid, $fit, $b, $me) {
            $s = cmp_settings($site);
            $s['calibration'] = $fit;
            if (!empty($b['apply']) && $fit['status'] === 'ok') {
                $s['ctrSource'] = 'calibrated';
            } elseif ($s['ctrSource'] === 'calibrated' && $fit['status'] !== 'ok') {
                $s['ctrSource'] = 'default';
            }
            $s['updatedAt'] = gmdate('c');
            $s['updatedBy'] = (string) ($me['email'] ?? '');
            cmp_save($sid, 'settings', $s);
            return $s;
        });
        json_out(['success' => true, 'calibration' => $fit, 'settings' => $s, 'curve' => cmp_curve($s)]);
    }
    if ($r2 === 'profile' && $r3 !== '') {
        throttle('cmp-prof:' . ($me['id'] ?? ''), 60, 3600);
        $d = cmp_clean_domain($r3);
        $s = cmp_settings($site);
        if ($d === '' || !cmp_allowed_profile_domain($site, $s, $d)) {
            json_error(422, 'BAD_DOMAIN', 'Add this domain to the competitor set first.');
        }
        @set_time_limit(120);
        json_out(cmp_profile_refresh($site, $s, $d, 25));
    }
    if ($r2 === 'facts' && $r3 !== '') {
        throttle('cmp-facts:' . ($me['id'] ?? ''), 60, 3600);
        $d = cmp_clean_domain($r3);
        if ($d === '' || !cmp_allowed_profile_domain($site, cmp_settings($site), $d)) {
            json_error(422, 'BAD_DOMAIN', 'Add this domain to the competitor set first.');
        }
        @set_time_limit(150);
        json_out(cmp_facts_refresh($site, $d));
    }
    if ($r2 === 'suggest') {
        throttle('cmp-suggest:' . ($me['id'] ?? ''), 20, 3600);
        @set_time_limit(120);
        json_out(['suggest' => cmp_suggest($site, cmp_settings($site), !empty($b['refresh']), microtime(true) + 50)]);
    }
    if ($r2 === 'ideas' && $r3 !== '') {
        $d = cmp_clean_domain($r3);
        $s = cmp_settings($site);
        if ($d === '' || (!cmp_allowed_profile_domain($site, $s, $d) && !cmp_domain_in_run($sid, $d))) {
            json_error(422, 'BAD_DOMAIN', 'Pick a competitor from the set or from the domains found in the search results.');
        }
        if (!cmp_ads_connected()) {
            json_error(422, 'NOT_CONNECTED', 'Keyword ideas need Google Ads. Connect it in Settings > Integrations.');
        }
        throttle('cmp-ideas:' . ($me['id'] ?? ''), 30, 3600);
        @set_time_limit(90);
        json_out(['ideas' => cmp_competitor_ideas($site, $s, $d, !empty($b['refresh'])), 'adsConnected' => true]);
    }
    if ($r2 === 'authority') {
        throttle('cmp-auth:' . $sid, 20, 3600);
        $k = cmp_keys();
        if ($k['openPageRank'] === '' && $k['ahrefs'] === '') {
            json_error(422, 'NO_KEYS', 'Add an Open PageRank or Ahrefs key first.');
        }
        $res = cmp_authority_refresh($site, cmp_settings($site));
        json_out(['success' => true, 'result' => $res, 'profiles' => cmp_profiles($sid, cmp_tracked_domains($site, cmp_settings($site)))]);
    }
    if ($r2 === 'page-compare') {
        throttle('cmp-page:' . ($me['id'] ?? ''), 60, 3600);
        json_out(cmp_page_compare($site, cmp_settings($site), $b));
    }
    if ($r2 === 'ai') {
        $target = (string) ($b['target'] ?? '');
        if ($target !== '_gaps' && cmp_clean_domain($target) === '') {
            json_error(422, 'BAD_TARGET', 'Unknown summary target.');
        }
        $text = trim((string) ($b['text'] ?? ''));
        if (mb_strlen($text) > 8000) {
            json_error(413, 'TOO_LONG', 'The summary is too long.');
        }
        $out = with_lock('cmp-ai-' . $sid, function () use ($sid, $target, $text, $b, $me) {
            $ai = cmp_load($sid, 'ai', []);
            if ($text === '') {
                unset($ai[$target]);
            } else {
                $ai[$target] = ['text' => $text, 'basis' => array_slice(array_map('strval', (array) ($b['basis'] ?? [])), 0, 20), 'model' => mb_substr((string) ($b['model'] ?? ''), 0, 80), 'generatedAt' => gmdate('c'), 'by' => (string) ($me['email'] ?? '')];
            }
            cmp_save($sid, 'ai', $ai);
            return $ai;
        });
        json_out(['success' => true, 'ai' => (object) $out]);
    }
    if ($r2 === 'keys') {
        require_perm($me, 'settings');
        throttle('cmp-keys:' . ($me['id'] ?? ''), 30, 3600);
        if ($r3 === 'test') {
            $svc = (string) ($b['service'] ?? '');
            $k = cmp_keys();
            $probe = [cmp_root_domain(cmp_site_domain($site)) ?: 'google.com'];
            $r = $svc === 'ahrefs' ? ($k['ahrefs'] !== '' ? cmp_ahrefs_fetch($probe, $k['ahrefs']) : null) : ($k['openPageRank'] !== '' ? cmp_opr_fetch($probe, $k['openPageRank']) : null);
            if ($r === null) {
                json_error(422, 'NO_KEY', 'Save a key first.');
            }
            json_out(['success' => $r['ok'], 'message' => $r['ok'] ? 'Key works: received ' . count($r['values']) . ' value(s).' : $r['error']]);
        }
        $upd = [];
        foreach (['openPageRank', 'ahrefs'] as $f) {
            if (array_key_exists($f, $b)) {
                $v = trim((string) $b[$f]);
                if ($v !== '' && !preg_match('/^[\x21-\x7e]{8,200}$/', $v)) {
                    json_error(422, 'BAD_KEY', 'That does not look like an API key.');
                }
                $upd[$f] = $v;
            }
        }
        with_lock('cmp-keys', function () use ($upd, $me) {
            $k = array_merge(cmp_load('_workspace', 'settings', []), $upd);
            $k['updatedAt'] = gmdate('c');
            $k['updatedBy'] = (string) ($me['email'] ?? '');
            cmp_save('_workspace', 'settings', $k);
            @chmod(cmp_path('_workspace', 'settings.json'), 0600);
        });
        log_activity_on_success('competitors_keys', 'Changed the competitor analysis authority keys', null);
        json_out(['success' => true, 'keys' => cmp_keys_public()]);
    }
}

/* -------------------------------- Scheduler -------------------------------- */

/**
 * Hourly scheduler hook. Continues a run nobody is stepping (browser closed), starts the monthly refresh when it is
 * switched on (the credits are shown in settings), and refreshes one stale competitor profile when time allows.
 */
function competitors_cron_task(array $site, array &$b, array &$ctx): void
{
    if (cmp_is_ext($site)) {
        return; // research websites never run on a schedule (docs/RESEARCH_TARGETS.md)
    }
    $sid = (string) $site['id'];
    $name = (string) ($site['name'] ?? $sid);
    $s = cmp_settings($site);
    $state = cmp_run_state($sid);
    $left = cron_time_left($ctx);
    if ($left < 30) {
        return;
    }
    $stale = ($state['status'] ?? '') === 'running' && ($state['trigger'] === 'cron' || time() - (int) strtotime((string) ($state['lastStepAt'] ?? $state['startedAt'])) > 300);
    if (!$stale && ($state['status'] ?? '') !== 'running' && $s['monthly']) {
        $prov = cmp_provider();
        $last = null;
        foreach (cmp_load($sid, 'runs/index', []) as $x) {
            $last = $x['finishedAt'] ?? null;
            break;
        }
        $failedAt = (int) strtotime((string) ($b['cmpFailedAt'] ?? '1970-01-01'));
        $due = $last === null || time() - (int) strtotime((string) $last) >= 30 * 86400;
        if ($prov['live'] && $due && (time() - $failedAt) > 86400 && ($s['competitors'] || $last !== null)) {
            $rows = $ctx['gsc'][(string) $site['id']] ?? null;
            $res = cmp_run_start($site, 'cron', null, $rows);
            if (isset($res['error'])) {
                $b['cmpFailedAt'] = gmdate('c');
                $ctx['errors'][] = 'Competitor analysis (' . $name . '): ' . $res['message'];
                $ctx['failed']++;
                return;
            }
            $stale = true;
            $ctx['tasksRun'][] = 'Competitor analysis (' . $name . '): monthly refresh started, ' . $res['total'] . ' keywords';
        }
    }
    if ($stale) {
        $budget = max(10.0, min(240.0, cron_time_left($ctx) - 25));
        $st = cmp_run_step($site, $budget);
        if (empty($st['busy'])) {
            $ctx['didWork'] = true;
            $ctx['records'] += (int) ($st['fetched'] ?? 0);
            $ctx['tasksRun'][] = 'Competitor analysis (' . $name . '): ' . $st['pos'] . ' of ' . $st['total'] . ' keywords' . ($st['status'] === 'done' ? ', run finished' : '');
            if ($st['status'] === 'failed') {
                $b['cmpFailedAt'] = gmdate('c');
                $ctx['errors'][] = 'Competitor analysis (' . $name . '): ' . $st['message'];
                $ctx['failed']++;
            } elseif ($st['status'] === 'running') {
                $ctx['deferred']++;
            }
        }
    }
    // Monthly profile refresh, one domain per scheduler run.
    if ($s['monthly'] && cron_time_left($ctx) > 60) {
        foreach (cmp_tracked_domains($site, $s) as $d) {
            $p = cmp_load($sid, cmp_profile_name($d));
            if (is_array($p) && time() - (int) strtotime((string) ($p['fetchedAt'] ?? '1970-01-01')) < 30 * 86400) {
                continue;
            }
            cmp_profile_refresh($site, $s, $d, min(25, cron_time_left($ctx) - 30));
            $ctx['tasksRun'][] = 'Competitor profile refreshed (' . $name . ': ' . $d . ')';
            $ctx['didWork'] = true;
            break;
        }
    }
    // Shared SERP cache: drop files older than 30 days, once a day.
    if (($b['cmpCachePruned'] ?? '') !== gmdate('Y-m-d')) {
        $b['cmpCachePruned'] = gmdate('Y-m-d');
        foreach (glob(module_dir('competitors', '_serp') . '/*.json') ?: [] as $f) {
            if (@filemtime($f) < time() - 30 * 86400) {
                @unlink($f);
            }
        }
    }
}
