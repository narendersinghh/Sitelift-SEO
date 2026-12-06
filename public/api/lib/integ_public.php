<?php
declare(strict_types=1);

/*
 * No-key and optional-key sources: Wikipedia pageviews, Wikidata, extra autocomplete, Google Trends
 * ("Trending now" RSS and the optional alpha API), Google Web Risk and Stack Exchange.
 * All calls go through integ_http() (timeouts, retries on 429/5xx) and integ_pace() (per host), and are cached.
 */

/* ------------------------------ Wikimedia ------------------------------ */

const WIKI_PV_TTL = 86400;
const WIKI_MAP_TTL = 30 * 86400;

/** Wikimedia asks every client to identify itself with a contact: app name and this install's URL (never a personal email). */
function integ_wiki_user_agent(): string
{
    return INTEG_UA . ' (' . integ_site_url() . '; keyword research integration) php-curl';
}

/** GET a Wikimedia URL (paced to 2 per second for the install, well under the 200/min limit), cached $ttl seconds. */
function wiki_get(string $url, int $ttl): array
{
    $hit = integ_cache_get('wiki', $url, $ttl);
    if ($hit) {
        return ['status' => 200, 'json' => $hit['v'], 'cached' => true, 'error' => null];
    }
    if (!integ_pace('wikimedia', 0.5, 8.0)) {
        return ['status' => 429, 'json' => null, 'cached' => false, 'error' => 'Busy: other Wikipedia requests are queued. Try again shortly.'];
    }
    $r = integ_http('GET', $url, ['User-Agent' => integ_wiki_user_agent(), 'Api-User-Agent' => integ_wiki_user_agent(), 'Accept' => 'application/json']);
    if ($r['status'] === 200 && is_array($r['json'])) {
        integ_cache_put('wiki', $url, $r['json']);
    }
    $err = null;
    if ($r['status'] !== 200) {
        $j = $r['json'] ?? [];
        $detail = is_array($j) ? (string) ($j['detail'] ?? ($j['title'] ?? ($j['error']['info'] ?? ''))) : '';
        $err = $r['status'] === 0 ? 'Could not reach Wikimedia: ' . ($r['error'] ?? 'network error') . '.' : 'Wikimedia HTTP ' . $r['status'] . ($detail !== '' ? ': ' . $detail : '') . '.';
    }
    return ['status' => $r['status'], 'json' => $r['json'], 'cached' => false, 'error' => $err];
}

/** Best Wikipedia article title for a topic (opensearch), cached 30 days; null when none. */
function wiki_find_article(string $topic, string $lang): ?array
{
    $url = 'https://' . $lang . '.wikipedia.org/w/api.php?' . http_build_query(['action' => 'opensearch', 'search' => $topic, 'limit' => 3, 'namespace' => 0, 'format' => 'json', 'redirects' => 'resolve']);
    $r = wiki_get($url, WIKI_MAP_TTL);
    $j = $r['json'];
    // ["query", ["Title 1", ...], ["description", ...], ["https://en.wikipedia.org/wiki/Title_1", ...]]
    if (!is_array($j) || !is_array($j[1] ?? null) || !isset($j[1][0]) || !is_string($j[1][0])) {
        return $r['error'] ? ['error' => $r['error']] : null;
    }
    return ['title' => $j[1][0], 'url' => is_string($j[3][0] ?? null) ? $j[3][0] : 'https://' . $lang . '.wikipedia.org/wiki/' . rawurlencode(str_replace(' ', '_', $j[1][0]))];
}

/** Pageviews items ([{timestamp "2026110100", views}]) for one article; 404 = no views recorded. */
function wiki_pageviews(string $lang, string $title, string $gran, string $from, string $to): array
{
    $url = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/' . $lang . '.wikipedia/all-access/user/'
        . rawurlencode(str_replace(' ', '_', $title)) . '/' . $gran . '/' . $from . '/' . $to;
    $r = wiki_get($url, WIKI_PV_TTL);
    if ($r['status'] === 404) {
        return ['ok' => true, 'items' => []];
    }
    if ($r['status'] !== 200 || !is_array($r['json'])) {
        return ['ok' => false, 'items' => [], 'error' => $r['error']];
    }
    $items = [];
    foreach ((array) ($r['json']['items'] ?? []) as $it) {
        if (is_array($it) && isset($it['timestamp'], $it['views']) && preg_match('/^(\d{4})(\d{2})(\d{2})/', (string) $it['timestamp'], $m)) {
            $items[] = ['date' => "{$m[1]}-{$m[2]}-{$m[3]}", 'views' => (int) $it['views']];
        }
    }
    return ['ok' => true, 'items' => $items];
}

/**
 * Interest in a topic from Wikipedia pageviews (human users, all platforms).
 * $from / $to: 'Y-m-d' (default: the 90 days up to yesterday; at most 3 years of daily data).
 * Returns ['ok','source'=>'wikipedia','label','kind'=>'measured','topic','lang','article','url',
 * 'daily'=>[['date','views']], 'monthly'=>[['month'=>'YYYY-MM','views']] (36 complete months before $to),
 * 'totalViews','avgDaily','yoyChangePct' (last 12 complete months vs the 12 before; null without 24 months),
 * 'seasonality'=>[['month'=>1..12,'index'=>100 = average month]] (null without 12 months), 'peakMonth'=>1..12|null, 'error'].
 */
function wiki_interest(string $topic, string $lang, string $from = '', string $to = ''): array
{
    $l = INTEG_LABELS['wikipedia'];
    $lang = preg_match('/^[a-z]{2,3}$/', $lang) ? $lang : 'en';
    $out = ['ok' => false, 'source' => 'wikipedia', 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind'], 'topic' => $topic, 'lang' => $lang,
        'article' => null, 'url' => null, 'daily' => [], 'monthly' => [], 'totalViews' => null, 'avgDaily' => null, 'yoyChangePct' => null, 'seasonality' => null, 'peakMonth' => null, 'error' => null];
    $toT = $to !== '' ? strtotime($to . ' 00:00:00 UTC') : integ_now() - 86400;
    $fromT = $from !== '' ? strtotime($from . ' 00:00:00 UTC') : $toT - 89 * 86400;
    if (!$toT || !$fromT || $fromT > $toT) {
        return ['error' => 'from must be on or before to.'] + $out;
    }
    $toT = min($toT, integ_now() - 86400);
    $fromT = max($fromT, $toT - 1095 * 86400, strtotime('2015-07-01 UTC'));
    $art = wiki_find_article($topic, $lang);
    if ($art === null || isset($art['error'])) {
        return ['error' => $art['error'] ?? 'No ' . $lang . '.wikipedia.org article found for "' . $topic . '".'] + $out;
    }
    $out['article'] = $art['title'];
    $out['url'] = $art['url'];
    $d = wiki_pageviews($lang, $art['title'], 'daily', gmdate('Ymd', $fromT), gmdate('Ymd', $toT));
    if (!$d['ok']) {
        return ['error' => $d['error']] + $out;
    }
    $out['daily'] = $d['items'];
    $days = max(1, (int) round(($toT - $fromT) / 86400) + 1);
    $out['totalViews'] = array_sum(array_column($d['items'], 'views'));
    $out['avgDaily'] = round($out['totalViews'] / $days, 1);
    // 36 complete months up to the month before $to.
    $mEnd = strtotime(gmdate('Y-m-01', $toT) . ' -1 day');
    $mStart = strtotime(gmdate('Y-m-01', $mEnd) . ' -35 months');
    $m = wiki_pageviews($lang, $art['title'], 'monthly', gmdate('Ymd', $mStart), gmdate('Ymd', $mEnd));
    if ($m['ok']) {
        $out['monthly'] = array_map(fn($x) => ['month' => substr($x['date'], 0, 7), 'views' => $x['views']], $m['items']);
        [$out['yoyChangePct'], $out['seasonality'], $out['peakMonth']] = wiki_trend_stats($out['monthly']);
    }
    $out['ok'] = true;
    return $out;
}

/** [yoyChangePct|null, seasonality|null, peakMonth|null] from a monthly series (oldest first). */
function wiki_trend_stats(array $monthly): array
{
    $vals = array_column($monthly, 'views');
    $yoy = null;
    if (count($vals) >= 24) {
        $last = array_sum(array_slice($vals, -12));
        $prev = array_sum(array_slice($vals, -24, 12));
        $yoy = $prev > 0 ? round(($last - $prev) / $prev * 100, 1) : null;
    }
    if (count($vals) < 12) {
        return [$yoy, null, null];
    }
    $by = array_fill(1, 12, []);
    foreach ($monthly as $x) {
        $by[(int) substr($x['month'], 5, 2)][] = $x['views'];
    }
    $avg = array_sum($vals) / count($vals);
    $season = [];
    $peak = null;
    $peakVal = -1;
    foreach ($by as $mo => $list) {
        $idx = $list && $avg > 0 ? round(array_sum($list) / count($list) / $avg * 100, 1) : null;
        $season[] = ['month' => $mo, 'index' => $idx];
        if ($idx !== null && $idx > $peakVal) {
            $peakVal = $idx;
            $peak = $mo;
        }
    }
    return [$yoy, $season, $peak];
}

/** Lower-case host without www. */
function integ_host(string $u): string
{
    $h = parse_url(preg_match('#^[a-z][a-z0-9+.-]*://#i', $u) ? $u : 'https://' . $u, PHP_URL_HOST);
    return preg_replace('/^www\./', '', strtolower(rtrim((string) $h, '.'))) ?? '';
}

/**
 * The Wikidata item whose official website (P856) is on $domain, cached 30 days.
 * Search order: CirrusSearch haswbstatement on P856 URL variants, then a label search for the domain name;
 * every candidate is confirmed by its P856 host.
 * Returns null when nothing matches (or Wikidata could not be reached), else ['id','label','description',
 * 'officialWebsite','sitelinksCount','wikipedias'=>[lang codes],'url','matchedBy'=>'P856','source'=>'wikidata','label_source'].
 */
function wikidata_entity_for_domain(string $domain): ?array
{
    $host = integ_host($domain);
    if (!preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $host)) {
        return null;
    }
    $ck = 'wd-domain|' . $host;
    $hit = integ_cache_get('wiki', $ck, WIKI_MAP_TTL);
    if ($hit) {
        return is_array($hit['v']) ? $hit['v'] : null;
    }
    $api = 'https://www.wikidata.org/w/api.php?';
    $ids = [];
    $variants = [];
    foreach (['https://', 'http://'] as $s) {
        foreach (['', 'www.'] as $w) {
            $variants[] = 'P856=' . $s . $w . $host . '/';
            $variants[] = 'P856=' . $s . $w . $host;
        }
    }
    $r = wiki_get($api . http_build_query(['action' => 'query', 'list' => 'search', 'srsearch' => 'haswbstatement:' . implode('|', $variants), 'srlimit' => 5, 'format' => 'json']), WIKI_MAP_TTL);
    foreach ((array) (($r['json']['query'] ?? [])['search'] ?? []) as $x) {
        if (is_array($x) && preg_match('/^Q\d+$/', (string) ($x['title'] ?? ''))) {
            $ids[] = $x['title'];
        }
    }
    if (!$ids) {
        $name = explode('.', $host)[0];
        $r = wiki_get($api . http_build_query(['action' => 'wbsearchentities', 'search' => $name, 'language' => 'en', 'type' => 'item', 'limit' => 7, 'format' => 'json']), WIKI_MAP_TTL);
        foreach ((array) ($r['json']['search'] ?? []) as $x) {
            if (is_array($x) && preg_match('/^Q\d+$/', (string) ($x['id'] ?? ''))) {
                $ids[] = $x['id'];
            }
        }
    }
    $found = null;
    if ($ids) {
        $r = wiki_get($api . http_build_query(['action' => 'wbgetentities', 'ids' => implode('|', array_slice(array_unique($ids), 0, 10)), 'props' => 'claims|sitelinks|labels|descriptions', 'languages' => 'en', 'format' => 'json']), WIKI_MAP_TTL);
        $found = wikidata_pick($r['json']['entities'] ?? [], $host, $ids);
        if ($r['status'] !== 200) {
            return null; // not cached: try again next time
        }
    }
    integ_cache_put('wiki', $ck, $found);
    return $found;
}

/** The first entity (in search order) whose P856 host equals $host. */
function wikidata_pick($entities, string $host, array $order): ?array
{
    if (!is_array($entities)) {
        return null;
    }
    foreach (array_unique($order) as $id) {
        $e = $entities[$id] ?? null;
        if (!is_array($e)) {
            continue;
        }
        $site = null;
        foreach ((array) (($e['claims'] ?? [])['P856'] ?? []) as $c) {
            $v = $c['mainsnak']['datavalue']['value'] ?? null;
            if (is_string($v) && integ_host($v) === $host) {
                $site = $v;
                break;
            }
        }
        if ($site === null) {
            continue;
        }
        $wikis = [];
        foreach (array_keys((array) ($e['sitelinks'] ?? [])) as $k) {
            if (preg_match('/^([a-z_]{2,12})wiki$/', (string) $k, $m) && !in_array($m[1], ['commons', 'species', 'meta', 'wikidata'], true)) {
                $wikis[] = str_replace('_', '-', $m[1]);
            }
        }
        return [
            'id' => $id,
            'label' => (string) ($e['labels']['en']['value'] ?? $id),
            'description' => (string) ($e['descriptions']['en']['value'] ?? ''),
            'officialWebsite' => $site,
            'sitelinksCount' => count((array) ($e['sitelinks'] ?? [])),
            'wikipedias' => $wikis,
            'url' => 'https://www.wikidata.org/wiki/' . $id,
            'matchedBy' => 'P856',
            'source' => 'wikidata',
        ];
    }
    return null;
}

/* ---------------------------- Extra autocomplete ---------------------------- */

const AC_TTL = 30 * 86400;
const AC_SOURCES = ['google', 'youtube', 'bing', 'duckduckgo', 'amazon'];
/** Amazon marketplace id and completion host per country (NOT VERIFIED beyond the US id from the research notes). */
const AC_AMAZON = [
    'us' => ['ATVPDKIKX0DER', 'completion.amazon.com'], 'ca' => ['A2EUQ1WTGCTBG2', 'completion.amazon.com'], 'mx' => ['A1AM78C64UM0Y8', 'completion.amazon.com'],
    'br' => ['A2Q3Y263D00KWC', 'completion.amazon.com'], 'gb' => ['A1F83G8C2ARO7P', 'completion.amazon.co.uk'], 'de' => ['A1PA6795UKMFR9', 'completion.amazon.co.uk'],
    'fr' => ['A13V1IB3VIYZZH', 'completion.amazon.co.uk'], 'it' => ['APJ6JRA9NG5V4', 'completion.amazon.co.uk'], 'es' => ['A1RKKUPIHCS9HS', 'completion.amazon.co.uk'],
    'nl' => ['A1805IZSGTT6HS', 'completion.amazon.co.uk'], 'se' => ['A2NODRKZP88ZB9', 'completion.amazon.co.uk'], 'pl' => ['A1C3SOZRARQ6R3', 'completion.amazon.co.uk'],
    'tr' => ['A33AVAJ2PDY3EV', 'completion.amazon.co.uk'], 'ae' => ['A2VIGQ35RCS4UG', 'completion.amazon.co.uk'], 'sa' => ['A17E79C6D8DWNP', 'completion.amazon.co.uk'],
    'in' => ['A21TJRUUN4KGV', 'completion.amazon.in'], 'jp' => ['A1VC38T7YXB528', 'completion.amazon.co.jp'], 'au' => ['A39IBJ37TRP1C6', 'completion.amazon.com.au'],
    'sg' => ['A19VAU5U5O7RUS', 'completion.amazon.com'],
];

/** One suggestion: one line, no tags, lower case, at most 120 characters. */
function ac_clean($v): string
{
    if (!is_string($v)) {
        return '';
    }
    $v = html_entity_decode(strip_tags($v), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $v = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? '';
    return mb_substr(mb_strtolower(trim(preg_replace('/\s+/u', ' ', $v) ?? '')), 0, 120);
}

/** The request for one source: [url, paceBucket, headers]. */
function ac_request(string $src, string $q, string $country, string $lang): ?array
{
    $browserUa = ['User-Agent' => 'Mozilla/5.0 (compatible; ' . INTEG_UA . '; +' . integ_site_url() . ')', 'Accept' => 'application/json, text/javascript, */*'];
    switch ($src) {
        case 'google':
            return ['https://suggestqueries.google.com/complete/search?' . http_build_query(['client' => 'firefox', 'q' => $q, 'hl' => $lang, 'gl' => $country, 'ie' => 'utf-8', 'oe' => 'utf-8']), 'suggestqueries.google.com', $browserUa];
        case 'youtube':
            return ['https://suggestqueries.google.com/complete/search?' . http_build_query(['client' => 'firefox', 'ds' => 'yt', 'q' => $q, 'hl' => $lang, 'gl' => $country, 'ie' => 'utf-8', 'oe' => 'utf-8']), 'suggestqueries.google.com', $browserUa];
        case 'bing':
            return ['https://api.bing.com/osjson.aspx?' . http_build_query(['query' => $q, 'market' => bing_language($lang, $country)]), 'api.bing.com', $browserUa];
        case 'duckduckgo':
            return ['https://duckduckgo.com/ac/?' . http_build_query(['q' => $q, 'type' => 'list', 'kl' => $country . '-' . $lang]), 'duckduckgo.com', $browserUa];
        case 'amazon':
            $m = AC_AMAZON[$country] ?? AC_AMAZON['us'];
            return ['https://' . $m[1] . '/api/2017/suggestions?' . http_build_query(['mid' => $m[0], 'alias' => 'aps', 'prefix' => $q, 'limit' => 11]), $m[1], $browserUa];
    }
    return null;
}

/**
 * Parse any of the known suggestion shapes into a clean list:
 * ["q", ["s1", …]] (Google, YouTube, Bing osjson, DuckDuckGo type=list), [{"phrase": …}] (DuckDuckGo default),
 * {"suggestions": [{"value": …}]} (Amazon).
 */
function ac_parse($j): array
{
    $list = [];
    if (is_array($j) && isset($j[0], $j[1]) && is_string($j[0]) && is_array($j[1])) {
        $list = $j[1];
    } elseif (is_array($j) && isset($j['suggestions']) && is_array($j['suggestions'])) {
        foreach ($j['suggestions'] as $s) {
            $list[] = is_array($s) ? ($s['value'] ?? ($s['keyword'] ?? '')) : $s;
        }
    } elseif (is_array($j) && array_is_list($j)) {
        foreach ($j as $s) {
            $list[] = is_array($s) ? ($s['phrase'] ?? '') : $s;
        }
    }
    $out = [];
    foreach ($list as $s) {
        $t = ac_clean($s);
        if ($t !== '' && !in_array($t, $out, true)) {
            $out[] = $t;
        }
    }
    return array_slice($out, 0, 20);
}

/**
 * Autocomplete suggestions from several sources for one seed (user-triggered; paced 1 request per second
 * per host; cached 30 days per source + country + language + seed in "ac").
 * $sources: any of google, youtube, bing, duckduckgo, amazon. A source switched off in Settings is skipped
 * with an error; Amazon is used only when listed in $sources and switched on.
 * Returns ['seed','country','language','sources'=>[src=>['ok','items'=>[],'error'=>?string,'cached'=>bool]],
 * 'merged'=>[['text','sources'=>[src…]]] (order of first appearance)].
 */
function autocomplete_multi(string $seed, array $sources, string $country, string $language, bool $ignoreSwitches = false): array
{
    $seed = mb_substr(integ_norm_kw($seed), 0, INTEG_MAX_KEYWORD_LEN);
    $country = integ_clean_country($country) ?? 'us';
    $lang = explode('-', integ_clean_language($language) ?? 'en')[0];
    $set = integ_settings()['autocomplete'];
    $out = ['seed' => $seed, 'country' => $country, 'language' => $lang, 'sources' => [], 'merged' => []];
    $merged = [];
    foreach (array_values(array_unique(array_intersect(array_map('strval', $sources), AC_SOURCES))) as $src) {
        if (!$ignoreSwitches && $src !== 'google' && (empty($set['enabled']) || empty($set[$src]))) {
            $out['sources'][$src] = ['ok' => false, 'items' => [], 'error' => 'Turned off in Settings > Integrations.', 'cached' => false];
            continue;
        }
        $ck = $src . '|' . $country . '|' . $lang . '|' . $seed;
        $hit = $seed === '' ? null : integ_cache_get('ac', $ck, AC_TTL);
        if ($hit) {
            $res = ['ok' => true, 'items' => (array) $hit['v'], 'error' => null, 'cached' => true];
        } else {
            $res = ac_fetch($src, $seed, $country, $lang);
            if ($res['ok']) {
                integ_cache_put('ac', $ck, $res['items']);
            }
        }
        $out['sources'][$src] = $res;
        foreach ($res['items'] as $t) {
            $merged[$t][] = $src;
        }
    }
    foreach ($merged as $t => $srcs) {
        $out['merged'][] = ['text' => (string) $t, 'sources' => array_values(array_unique($srcs))];
    }
    return $out;
}

function ac_fetch(string $src, string $q, string $country, string $lang): array
{
    $req = $q === '' ? null : ac_request($src, $q, $country, $lang);
    if ($req === null) {
        return ['ok' => false, 'items' => [], 'error' => 'Nothing to look up.', 'cached' => false];
    }
    [$url, $bucket, $headers] = $req;
    if (!integ_pace('ac:' . $bucket, 1.0, 6.0)) {
        return ['ok' => false, 'items' => [], 'error' => 'Busy: try again in a few seconds.', 'cached' => false];
    }
    $r = integ_http('GET', $url, $headers, null, ['timeout' => 10, 'retries' => 1]);
    if ($r['status'] !== 200) {
        $why = $r['status'] === 0 ? 'could not connect' : ($r['status'] === 429 ? 'rate limited (HTTP 429)' : 'HTTP ' . $r['status']);
        return ['ok' => false, 'items' => [], 'error' => ucfirst($src) . ' suggest: ' . $why . '.', 'cached' => false];
    }
    $j = $r['json'];
    if ($j === null && $r['raw'] !== '') {
        // Google suggest may answer in ISO-8859-1 for some locales.
        $j = json_decode(mb_convert_encoding($r['raw'], 'UTF-8', 'ISO-8859-1'), true);
    }
    if (!is_array($j)) {
        return ['ok' => false, 'items' => [], 'error' => ucfirst($src) . ' suggest answered in an unknown format.', 'cached' => false];
    }
    return ['ok' => true, 'items' => ac_parse($j), 'error' => null, 'cached' => false];
}

/* ------------------------------- Google Trends ------------------------------- */

const TRENDS_RSS_TTL = 3600;

/**
 * "Trending now" for a country from Google Trends' RSS feed (current snapshot, about 10 items), cached 1 hour.
 * Returns ['ok','geo','source'=>'trends_rss','label','items'=>[['title','traffic'=>'200+','trafficMin'=>int|null,
 * 'pubDate'=>ISO|null,'picture'=>?url,'news'=>[['title','url','source']]]],'fetchedAt','cached','error'].
 */
function trends_trending_now(string $geo, bool $fresh = false): array
{
    $geo = strtoupper($geo);
    $l = INTEG_LABELS['trends_rss'];
    $out = ['ok' => false, 'geo' => $geo, 'source' => 'trends_rss', 'label' => $l['label'], 'items' => [], 'fetchedAt' => null, 'cached' => false, 'error' => null];
    if (!preg_match('/^[A-Z]{2}$/', $geo)) {
        return ['error' => 'geo must be a two-letter country code.'] + $out;
    }
    $hit = $fresh ? null : integ_cache_get('trends', 'rss|' . $geo, TRENDS_RSS_TTL);
    if ($hit) {
        return ['cached' => true] + (array) $hit['v'] + $out;
    }
    if (!integ_pace('trends.google.com', 1.0, 6.0)) {
        return ['error' => 'Busy: try again in a few seconds.'] + $out;
    }
    $r = integ_http('GET', 'https://trends.google.com/trending/rss?geo=' . $geo, ['Accept' => 'application/rss+xml, application/xml, text/xml'], null, ['follow' => true, 'retries' => 1]);
    if ($r['status'] !== 200) {
        return ['error' => 'Google Trends RSS: ' . ($r['status'] === 0 ? 'could not connect (' . ($r['error'] ?? 'network error') . ')' : 'HTTP ' . $r['status']) . '.'] + $out;
    }
    $items = trends_parse_rss($r['raw']);
    if ($items === null) {
        return ['error' => 'Google Trends RSS answered with something that is not RSS.'] + $out;
    }
    $res = ['ok' => true, 'items' => $items, 'fetchedAt' => gmdate('c', integ_now()), 'error' => null];
    integ_cache_put('trends', 'rss|' . $geo, $res);
    return $res + $out;
}

/** Parse the Trending now RSS (namespace prefix "ht"). Returns null when the XML cannot be read. */
function trends_parse_rss(string $xml): ?array
{
    if (trim($xml) === '' || stripos($xml, '<!DOCTYPE') !== false) {
        return null;
    }
    $prev = libxml_use_internal_errors(true);
    $doc = simplexml_load_string($xml, 'SimpleXMLElement', LIBXML_NONET | LIBXML_NOCDATA);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    if ($doc === false || !isset($doc->channel)) {
        return null;
    }
    $ns = $doc->getDocNamespaces(true);
    $htNs = $ns['ht'] ?? null;
    $items = [];
    foreach ($doc->channel->item as $it) {
        $ht = $htNs ? $it->children($htNs) : null;
        $traffic = $ht ? trim((string) $ht->approx_traffic) : '';
        $news = [];
        if ($ht) {
            foreach ($ht->news_item as $n) {
                $nn = $n->children($htNs);
                $news[] = ['title' => trim(html_entity_decode((string) $nn->news_item_title, ENT_QUOTES | ENT_HTML5, 'UTF-8')), 'url' => trim((string) $nn->news_item_url), 'source' => trim((string) $nn->news_item_source)];
            }
        }
        $pub = strtotime((string) $it->pubDate);
        $items[] = [
            'title' => trim(html_entity_decode((string) $it->title, ENT_QUOTES | ENT_HTML5, 'UTF-8')),
            'traffic' => $traffic,
            'trafficMin' => preg_match('/([\d,.]+)\s*([KkMm]?)/', $traffic, $m) ? (int) round((float) str_replace(',', '', $m[1]) * (strtoupper($m[2]) === 'K' ? 1000 : (strtoupper($m[2]) === 'M' ? 1000000 : 1))) : null,
            'pubDate' => $pub ? gmdate('c', $pub) : null,
            'picture' => $ht && trim((string) $ht->picture) !== '' ? trim((string) $ht->picture) : null,
            'news' => array_slice(array_values(array_filter($news, fn($n) => $n['title'] !== '' || $n['url'] !== '')), 0, 5),
        ];
    }
    return $items;
}

/**
 * Google Trends API (alpha), only with "I have Google Trends API access" on and the endpoint from the user's
 * alpha documentation saved. NOT VERIFIED: endpoint, request body and response shape (Google publishes no
 * public reference). The request body below is a best guess; the response is scanned for any list of points
 * with a date and a value, and long-running operations ({"name": …, "done": false}) are polled.
 * Auth: the Google Ads sign-in when it was granted the searchtrends scope, else the workspace service account.
 * Returns ['ok','source'=>'trends','label','points'=>[['date','value','term'?]],'raw'=>?string (first 2,000 characters when nothing parsed),'error'].
 */
function trends_api_query(array $terms, string $geo, string $from, string $to, string $granularity = 'WEEK'): array
{
    $l = INTEG_LABELS['trends'];
    $out = ['ok' => false, 'source' => 'trends', 'label' => $l['label'], 'points' => [], 'raw' => null, 'error' => null];
    $s = integ_settings()['trendsApi'];
    if (empty($s['enabled']) || $s['endpoint'] === '') {
        return ['error' => 'The Google Trends API is not set up (Settings > Integrations).'] + $out;
    }
    $terms = array_slice(integ_clean_keywords($terms, 5)[0], 0, 5);
    if (!$terms) {
        return ['error' => 'Give at least one term.'] + $out;
    }
    $ck = json_encode([$s['endpoint'], $terms, $geo, $from, $to, $granularity]);
    $hit = integ_cache_get('trends', (string) $ck, 86400);
    if ($hit) {
        return (array) $hit['v'] + $out;
    }
    try {
        $token = trends_api_token();
    } catch (RuntimeException $e) {
        return ['error' => integ_redact($e->getMessage())] + $out;
    }
    $body = ['terms' => $terms, 'geo' => strtoupper($geo), 'startDate' => $from, 'endDate' => $to, 'granularity' => strtoupper($granularity)];
    $h = ['Authorization' => 'Bearer ' . $token, 'Content-Type' => 'application/json'];
    integ_pace('trends-api', 1.0, 8.0);
    $r = integ_http('POST', $s['endpoint'], $h, $body);
    $j = $r['json'];
    // Long-running operation: poll https://<host>/v1alpha/<name> a few times.
    for ($i = 0; $r['status'] === 200 && is_array($j) && isset($j['name']) && empty($j['done']) && !isset($j['response']) && $i < 4; $i++) {
        if (empty($GLOBALS['__integ_no_sleep'])) {
            sleep(2);
        }
        $host = (string) parse_url($s['endpoint'], PHP_URL_HOST);
        $name = ltrim((string) $j['name'], '/');
        $opUrl = 'https://' . $host . '/' . (preg_match('#^v\d+[a-z0-9]*/#', $name) ? '' : 'v1alpha/') . $name;
        $r = integ_http('GET', $opUrl, $h);
        $j = $r['json'];
    }
    if ($r['status'] !== 200 || !is_array($j)) {
        $e = is_array($j['error'] ?? null) ? $j['error'] : [];
        return ['error' => integ_redact('Google Trends API HTTP ' . $r['status'] . ': ' . ((string) ($e['message'] ?? '') ?: ($r['error'] ?? trim(strip_tags(substr($r['raw'], 0, 200)))) ?: 'no details'))] + $out;
    }
    if (isset($j['error']) && is_array($j['error'])) {
        return ['error' => integ_redact('Google Trends API: ' . (string) ($j['error']['message'] ?? 'operation failed'))] + $out;
    }
    $points = trends_api_points($j['response'] ?? $j);
    $res = ['ok' => true, 'points' => $points, 'raw' => $points ? null : mb_substr(integ_redact((string) json_encode($j, JSON_UNESCAPED_SLASHES)), 0, 2000), 'error' => $points ? null : 'Answered, but no time series could be read. See docs/INTEGRATIONS.md to map the fields.'];
    if ($points) {
        integ_cache_put('trends', (string) $ck, $res);
    }
    return $res + $out;
}

/** Recursively collect objects that have a date-like and a numeric value-like field. */
function trends_api_points($node, ?string $term = null, int $depth = 0): array
{
    if (!is_array($node) || $depth > 8) {
        return [];
    }
    $pts = [];
    if (!array_is_list($node)) {
        $lower = array_change_key_case($node, CASE_LOWER);
        foreach (['term', 'keyword', 'query', 'searchterm'] as $k) {
            if (isset($lower[$k]) && is_string($lower[$k])) {
                $term = $lower[$k];
            }
        }
        $date = null;
        foreach (['date', 'time', 'starttime', 'periodstart', 'timestamp', 'period'] as $k) {
            if (isset($lower[$k]) && (is_string($lower[$k]) || is_int($lower[$k]))) {
                $date = is_array($lower[$k]) ? null : (string) $lower[$k];
                break;
            }
            if (isset($lower[$k]) && is_array($lower[$k]) && isset($lower[$k]['year'])) {
                $date = sprintf('%04d-%02d-%02d', (int) $lower[$k]['year'], (int) ($lower[$k]['month'] ?? 1), (int) ($lower[$k]['day'] ?? 1));
                break;
            }
        }
        $val = null;
        foreach (['value', 'interest', 'searchinterest', 'score', 'scaledvalue', 'values'] as $k) {
            if (isset($lower[$k]) && is_numeric($lower[$k])) {
                $val = (float) $lower[$k];
                break;
            }
        }
        if ($date !== null && $val !== null) {
            return [['date' => $date, 'value' => $val] + ($term !== null ? ['term' => $term] : [])];
        }
    }
    foreach ($node as $v) {
        if (is_array($v)) {
            $pts = array_merge($pts, trends_api_points($v, $term, $depth + 1));
        }
    }
    return array_slice($pts, 0, 5000);
}

function trends_api_token(): string
{
    $a = integ_settings()['ads'];
    if ($a['auth'] === 'oauth' && in_array(TRENDS_SCOPE, (array) $a['scopes'], true)) {
        return ads_access_token(false, [TRENDS_SCOPE], 'trendsToken');
    }
    $sa = google_config()['serviceAccount'] ?? null;
    if ($sa) {
        $cache = integ_runtime()['trendsToken'] ?? [];
        if (($cache['identity'] ?? '') === 'sa:' . ($sa['client_email'] ?? '') && ($cache['exp'] ?? 0) > integ_now() + 60) {
            return (string) $cache['token'];
        }
        [$token, $exp] = ads_sa_token($sa, [TRENDS_SCOPE]);
        integ_runtime_update(function (array $rt) use ($sa, $token, $exp) {
            $rt['trendsToken'] = ['identity' => 'sa:' . ($sa['client_email'] ?? ''), 'token' => $token, 'exp' => $exp];
            return $rt;
        });
        return $token;
    }
    throw new RuntimeException('No Google credentials with the Trends scope: turn on the Trends API option, then sign in with Google again on the Google Ads card, or upload a workspace service account key.');
}

function trends_api_test(): array
{
    $r = trends_api_query(['coffee'], 'US', gmdate('Y-m-d', integ_now() - 90 * 86400), gmdate('Y-m-d', integ_now() - 86400));
    if (!$r['ok']) {
        return ['ok' => false, 'message' => (string) $r['error']];
    }
    return $r['points']
        ? ['ok' => true, 'message' => 'Google Trends API answered with ' . count($r['points']) . ' points for "coffee".']
        : ['ok' => false, 'message' => (string) $r['error']];
}

/* ------------------------------ Google Web Risk ------------------------------ */

const WEBRISK_TYPES = ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE'];

/**
 * Check URLs against Google Web Risk (uris:search, one call per URL, max 50 per call) with the workspace
 * Google API key. Needs the Web Risk API enabled (with billing) on the key's Cloud project; free up to
 * 100,000 lookups a month. Clean answers are cached 6 hours, threats until Google's expireTime.
 * Returns ['ok','source'=>'webrisk','label','rows'=>[['url','safe'=>bool|null,'threats'=>[types],'expireTime'=>?string,'error'=>?string,'cached'=>bool]],'error'].
 */
function webrisk_check(array $urls): array
{
    $l = INTEG_LABELS['webrisk'];
    $out = ['ok' => false, 'source' => 'webrisk', 'label' => $l['label'], 'rows' => [], 'error' => null];
    $key = google_api_key();
    if ($key === '') {
        return ['error' => 'Add a Google API key in Settings > Google & Search APIs and enable the Web Risk API on its Cloud project.'] + $out;
    }
    $clean = [];
    foreach ($urls as $u) {
        if (is_string($u) && preg_match('#^https?://[^\s]+$#i', trim($u)) && strlen($u) <= 2000) {
            $clean[trim($u)] = true;
        }
    }
    $firstErr = null;
    foreach (array_slice(array_keys($clean), 0, 50) as $u) {
        $hit = integ_cache_get('webrisk', $u, 30 * 86400);
        if ($hit && (empty($hit['v']['expireAt']) || $hit['v']['expireAt'] > integ_now())) {
            $out['rows'][] = ['cached' => true] + array_diff_key((array) $hit['v'], ['expireAt' => 1]);
            continue;
        }
        integ_pace('webrisk', 0.2, 8.0);
        $q = 'uri=' . rawurlencode($u) . '&key=' . rawurlencode($key);
        foreach (WEBRISK_TYPES as $t) {
            $q .= '&threatTypes=' . $t;
        }
        $r = integ_http('GET', 'https://webrisk.googleapis.com/v1/uris:search?' . $q);
        $row = webrisk_parse($u, $r);
        if ($row['error'] !== null) {
            $firstErr = $firstErr ?? $row['error'];
        } else {
            $exp = $row['expireTime'] ? strtotime($row['expireTime']) : false;
            integ_cache_put('webrisk', $u, $row + ['expireAt' => $exp ?: integ_now() + 6 * 3600]);
        }
        $out['rows'][] = $row + ['cached' => false];
    }
    $out['ok'] = $firstErr === null;
    $out['error'] = $firstErr;
    return $out;
}

/** {} = clean; {"threat":{"threatTypes":[…],"expireTime":…}} = flagged. */
function webrisk_parse(string $url, array $r): array
{
    if ($r['status'] !== 200 || !is_array($r['json'])) {
        $e = is_array($r['json']['error'] ?? null) ? $r['json']['error'] : [];
        $msg = (string) ($e['message'] ?? ($r['error'] ?? 'HTTP ' . $r['status']));
        $hint = stripos($msg, 'has not been used') !== false || stripos($msg, 'disabled') !== false ? ' Enable the Web Risk API (and billing) on the Cloud project of your Google API key.' : '';
        return ['url' => $url, 'safe' => null, 'threats' => [], 'expireTime' => null, 'error' => integ_redact('Web Risk HTTP ' . $r['status'] . ': ' . $msg . $hint)];
    }
    $t = is_array($r['json']['threat'] ?? null) ? $r['json']['threat'] : null;
    $types = $t ? array_values(array_filter((array) ($t['threatTypes'] ?? []), 'is_string')) : [];
    return ['url' => $url, 'safe' => !$types, 'threats' => $types, 'expireTime' => $t ? ($t['expireTime'] ?? null) : null, 'error' => null];
}

function webrisk_test(): array
{
    // Google's documented test URL for Web Risk is listed as malware; a clean answer for example.com is enough to prove access.
    $r = webrisk_check(['https://example.com/']);
    if (!$r['ok']) {
        return ['ok' => false, 'message' => (string) $r['error']];
    }
    return ['ok' => true, 'message' => 'Web Risk answered: example.com is ' . (($r['rows'][0]['safe'] ?? null) === false ? 'flagged' : 'not flagged') . '.'];
}

/* ------------------------------- Stack Exchange ------------------------------- */

const SE_TTL = 7 * 86400;

/**
 * Top-voted questions matching a seed on a Stack Exchange site (default stackoverflow), cached 7 days.
 * Auth style (setting): auto = Authorization header first, then the key query parameter if the header is
 * refused; header; query. NOT VERIFIED: the June 2026 header change. The API's "backoff" seconds are honoured.
 * Returns ['ok','source'=>'stackexchange','label','site','items'=>[['title','link','score','answers','views','tags','answered','created']],
 * 'quotaRemaining'=>?int,'cached','error'].
 */
function se_questions(string $seed, string $site = 'stackoverflow', int $limit = 20, bool $ignoreSwitch = false): array
{
    $l = INTEG_LABELS['stackexchange'];
    $out = ['ok' => false, 'source' => 'stackexchange', 'label' => $l['label'], 'site' => $site, 'items' => [], 'quotaRemaining' => null, 'cached' => false, 'error' => null];
    $set = integ_settings()['stackexchange'];
    if (!$ignoreSwitch && empty($set['enabled'])) {
        return ['error' => 'Stack Exchange is turned off in Settings > Integrations.'] + $out;
    }
    $seed = mb_substr(integ_norm_kw($seed), 0, INTEG_MAX_KEYWORD_LEN);
    $site = strtolower($site);
    if ($seed === '' || !preg_match('/^[a-z0-9.-]{2,60}$/', $site)) {
        return ['error' => 'Give a seed and a site such as stackoverflow.'] + $out;
    }
    $limit = max(1, min(100, $limit));
    $ck = $site . '|' . $limit . '|' . $seed;
    $hit = integ_cache_get('se', $ck, SE_TTL);
    if ($hit) {
        return ['ok' => true, 'cached' => true] + (array) $hit['v'] + $out;
    }
    $until = (int) (integ_runtime()['seBackoffUntil'] ?? 0);
    if ($until > integ_now()) {
        return ['error' => 'Stack Exchange asked us to wait ' . ($until - integ_now()) . ' more seconds.'] + $out;
    }
    $params = ['order' => 'desc', 'sort' => 'votes', 'q' => $seed, 'site' => $site, 'pagesize' => $limit, 'filter' => 'default'];
    $key = (string) $set['key'];
    $style = $key === '' ? 'none' : (string) $set['authStyle'];
    $call = function (string $how) use ($params, $key) {
        integ_pace('api.stackexchange.com', 1.0, 8.0);
        $p = $params + ($how === 'query' ? ['key' => $key] : []);
        $h = $how === 'header' ? ['Authorization' => 'Bearer ' . $key, 'X-API-Key' => $key] : [];
        return integ_http('GET', 'https://api.stackexchange.com/2.3/search/advanced?' . http_build_query($p), $h);
    };
    $r = $call($style === 'auto' ? 'header' : $style);
    if ($style === 'auto' && in_array($r['status'], [400, 401, 403], true)) {
        $r = $call('query');
    }
    $j = $r['json'];
    if (is_array($j) && isset($j['backoff']) && is_numeric($j['backoff'])) {
        $b = integ_now() + (int) $j['backoff'];
        integ_runtime_update(function (array $rt) use ($b) {
            $rt['seBackoffUntil'] = $b;
            return $rt;
        });
    }
    if ($r['status'] !== 200 || !is_array($j) || isset($j['error_id'])) {
        $msg = is_array($j) ? trim(($j['error_name'] ?? '') . ': ' . ($j['error_message'] ?? ''), ': ') : '';
        return ['error' => integ_redact('Stack Exchange HTTP ' . $r['status'] . ': ' . ($msg !== '' ? $msg : ($r['error'] ?? 'no details')))] + $out;
    }
    $items = [];
    foreach ((array) ($j['items'] ?? []) as $it) {
        if (!is_array($it) || !is_string($it['title'] ?? null)) {
            continue;
        }
        $items[] = [
            'title' => html_entity_decode($it['title'], ENT_QUOTES | ENT_HTML5, 'UTF-8'),
            'link' => is_string($it['link'] ?? null) && preg_match('#^https://#', $it['link']) ? $it['link'] : null,
            'score' => is_numeric($it['score'] ?? null) ? (int) $it['score'] : null,
            'answers' => is_numeric($it['answer_count'] ?? null) ? (int) $it['answer_count'] : null,
            'views' => is_numeric($it['view_count'] ?? null) ? (int) $it['view_count'] : null,
            'tags' => array_values(array_filter((array) ($it['tags'] ?? []), 'is_string')),
            'answered' => (bool) ($it['is_answered'] ?? false),
            'created' => is_numeric($it['creation_date'] ?? null) ? gmdate('c', (int) $it['creation_date']) : null,
        ];
    }
    $res = ['items' => $items, 'quotaRemaining' => is_numeric($j['quota_remaining'] ?? null) ? (int) $j['quota_remaining'] : null];
    integ_cache_put('se', $ck, $res);
    return ['ok' => true] + $res + $out;
}
