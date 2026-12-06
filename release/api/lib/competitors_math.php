<?php
declare(strict_types=1);

/*
 * Competitor analysis: pure calculations (no I/O), so they can be unit tested on their own.
 *
 * Share of voice (research B):
 *   SoV(d) = Σ_k w_k · CTR(pos_{d,k}) · feat_k  /  Σ_k w_k · Σ_{p≤N} CTR(p)
 *   w_k    = keyword weight (Search Console impressions when known, otherwise imputed or 1)
 *   pos    = the domain's best organic position for keyword k (0 click share when it is not in the top N)
 *   feat_k = AI Overview factor when the SERP shows an AI Overview, otherwise 1
 * It is relative visibility within the sampled keywords, not traffic.
 */

/** Default click-through curve by organic position 1-20 (AWR shape; 11-20 from the research range .002-.005). */
const CMP_DEFAULT_CTR = [
    0.20, 0.10, 0.065, 0.045, 0.032, 0.024, 0.018, 0.014, 0.011, 0.006,
    0.005, 0.0045, 0.004, 0.0037, 0.0034, 0.003, 0.0027, 0.0025, 0.0022, 0.002,
];

/** Marketplaces, directories, social networks and reference sites skipped when discovering competitors (editable per site). */
const CMP_DEFAULT_IGNORE = [
    'wikipedia.org', 'youtube.com', 'amazon.*', 'reddit.com', 'quora.com', 'facebook.com', 'linkedin.com',
    'instagram.com', 'twitter.com', 'x.com', 'pinterest.*', 'tiktok.com', 'google.*', 'yelp.*', 'tripadvisor.*',
    'ebay.*', 'flipkart.com', 'alibaba.com', 'aliexpress.com', 'indiamart.com', 'justdial.com', 'tradeindia.com',
    'sulekha.com', 'glassdoor.*', 'indeed.*', 'medium.com', 'yellowpages.*', 'clutch.co', 'g2.com', 'capterra.com',
    'trustpilot.com', 'apple.com', 'play.google.com', 'wikihow.com', 'britannica.com',
];

/** Second-level labels that form a public suffix under a two-letter country code (co.uk, com.au, co.in ...). */
const CMP_SLD_SUFFIX = ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ltd', 'plc', 'gen', 'firm', 'ind', 'or', 'ne', 'go', 'gob', 'nic', 'res', 'sch', 'mil'];

/** Hosting platforms where each subdomain is a separate site. */
const CMP_PLATFORM_SUFFIX = [
    'blogspot.com', 'wordpress.com', 'github.io', 'herokuapp.com', 'netlify.app', 'vercel.app', 'web.app', 'pages.dev',
    'wixsite.com', 'myshopify.com', 'squarespace.com', 'webflow.io', 'framer.website', 'weebly.com', 'substack.com', 'tumblr.com',
];

function cmp_host(string $u): string
{
    $u = trim($u);
    if ($u === '') {
        return '';
    }
    $h = parse_url(strpos($u, '://') !== false ? $u : 'https://' . $u, PHP_URL_HOST);
    $h = strtolower(rtrim((string) ($h ?: ''), '.'));
    return (string) preg_replace('#^www\d?\.#', '', $h);
}

/** Registrable domain (example.co.uk for shop.example.co.uk) with a small built-in suffix list. */
function cmp_root_domain(string $host): string
{
    $host = cmp_host($host);
    if ($host === '' || filter_var($host, FILTER_VALIDATE_IP)) {
        return $host;
    }
    foreach (CMP_PLATFORM_SUFFIX as $p) {
        if (str_ends_with($host, '.' . $p)) {
            $labels = explode('.', substr($host, 0, -strlen($p) - 1));
            return end($labels) . '.' . $p;
        }
    }
    $l = explode('.', $host);
    $n = count($l);
    if ($n <= 2) {
        return $host;
    }
    $tld = $l[$n - 1];
    $sld = $l[$n - 2];
    if (strlen($tld) === 2 && in_array($sld, CMP_SLD_SUFFIX, true)) {
        return $l[$n - 3] . '.' . $sld . '.' . $tld;
    }
    return $sld . '.' . $tld;
}

/** Host belongs to domain (same host or a subdomain of it). */
function cmp_host_matches(string $host, string $domain): bool
{
    if ($host === '' || $domain === '') {
        return false;
    }
    return $host === $domain || str_ends_with($host, '.' . $domain);
}

/** Clean user input into a domain ("https://www.Example.com/x" → example.com); '' when invalid. */
function cmp_clean_domain(string $v): string
{
    $h = cmp_host($v);
    return preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/', $h) ? $h : '';
}

/** Ignore-list pattern match: "wikipedia.org" (and subdomains), "amazon.*" (any suffix), "*.example.com". */
function cmp_is_ignored(string $host, array $patterns): bool
{
    $host = cmp_host($host);
    $root = cmp_root_domain($host);
    $label = explode('.', $root)[0] ?? '';
    foreach ($patterns as $p) {
        $p = strtolower(trim((string) $p));
        $p = (string) preg_replace('#^\*\.#', '', $p);
        if ($p === '') {
            continue;
        }
        if (str_ends_with($p, '.*')) {
            $base = substr($p, 0, -2);
            if (strpos($base, '.') === false ? $label === $base : (str_starts_with($host, $base . '.') || str_contains($host, '.' . $base . '.'))) {
                return true;
            }
            continue;
        }
        if (cmp_host_matches($host, $p)) {
            return true;
        }
    }
    return false;
}

/** Normalised keyword text used as the key everywhere. */
function cmp_norm_kw(string $k): string
{
    return trim((string) preg_replace('/\s+/u', ' ', mb_strtolower($k)));
}

/** Clean a CTR curve: 20 values in 0..1 (missing tail filled from the default). */
function cmp_clean_curve($c): array
{
    $out = [];
    for ($i = 0; $i < 20; $i++) {
        $v = is_array($c) && isset($c[$i]) && is_numeric($c[$i]) ? (float) $c[$i] : CMP_DEFAULT_CTR[$i];
        $out[] = max(0.0, min(1.0, $v));
    }
    return $out;
}

function cmp_ctr(array $curve, ?int $pos, int $n): float
{
    if ($pos === null || $pos < 1 || $pos > $n || $pos > 20) {
        return 0.0;
    }
    return (float) $curve[$pos - 1];
}

/**
 * Weighted isotonic regression (pool adjacent violators), non-increasing.
 * @param float[] $y values in order, @param float[] $w positive weights. Returns fitted values.
 */
function cmp_pava_decreasing(array $y, array $w): array
{
    $blocks = []; // [value, weight, count]
    foreach ($y as $i => $v) {
        $blocks[] = [(float) $v, max(1e-9, (float) $w[$i]), 1];
        while (count($blocks) > 1) {
            $b = $blocks[count($blocks) - 1];
            $a = $blocks[count($blocks) - 2];
            if ($b[0] <= $a[0]) {
                break;
            }
            array_pop($blocks);
            array_pop($blocks);
            $wt = $a[1] + $b[1];
            $blocks[] = [($a[0] * $a[1] + $b[0] * $b[1]) / $wt, $wt, $a[2] + $b[2]];
        }
    }
    $out = [];
    foreach ($blocks as [$v, , $n]) {
        for ($i = 0; $i < $n; $i++) {
            $out[] = $v;
        }
    }
    return $out;
}

/**
 * Fit a CTR curve from the site's own non-brand Search Console data.
 * $buckets: position (1-20) => ['impressions' => float, 'clicks' => float, 'queries' => int].
 * Method: scale the default curve to the site's overall CTR level (positions 1-10), use it as a prior
 * (strength $k impressions per position), take the posterior CTR per position, then force it to be
 * non-increasing with weighted isotonic regression. Falls back to the default curve when the data is thin.
 */
function cmp_calibrate(array $buckets, array $default = CMP_DEFAULT_CTR, array $o = []): array
{
    $k = (float) ($o['priorStrength'] ?? 300);
    $minTotal = (float) ($o['minImpressions'] ?? 1000);
    $minBucketImp = (float) ($o['minBucketImpressions'] ?? 100);
    $minBuckets = (int) ($o['minBuckets'] ?? 3);
    $rows = [];
    $totI = 0.0;
    $totC = 0.0;
    $expC = 0.0;
    $solid = 0;
    for ($p = 1; $p <= 20; $p++) {
        $b = $buckets[$p] ?? [];
        $i = max(0.0, (float) ($b['impressions'] ?? 0));
        $c = max(0.0, min($i, (float) ($b['clicks'] ?? 0)));
        $rows[$p] = ['position' => $p, 'impressions' => $i, 'clicks' => $c, 'queries' => (int) ($b['queries'] ?? 0), 'raw' => $i > 0 ? $c / $i : null, 'default' => $default[$p - 1]];
        if ($p <= 10) {
            $totI += $i;
            $totC += $c;
            $expC += $i * $default[$p - 1];
            if ($i >= $minBucketImp) {
                $solid++;
            }
        }
    }
    $result = ['status' => 'ok', 'reason' => '', 'scale' => null, 'priorStrength' => $k, 'impressions' => $totI, 'clicks' => $totC, 'solidPositions' => $solid];
    if ($totI < $minTotal || $solid < $minBuckets || $expC <= 0) {
        $why = [];
        if ($totI < $minTotal) {
            $why[] = 'only ' . (int) round($totI) . ' non-brand impressions in positions 1-10 (need ' . (int) $minTotal . ')';
        }
        if ($solid < $minBuckets) {
            $why[] = $solid . ' of 10 top positions have ' . (int) $minBucketImp . '+ impressions (need ' . $minBuckets . ')';
        }
        $result['status'] = 'fallback';
        $result['reason'] = 'Not enough Search Console data: ' . ($why ? implode('; ', $why) : 'no clicks expected') . '. The default curve is used.';
        $result['curve'] = array_values($default);
        foreach ($rows as $p => $r) {
            $rows[$p]['fitted'] = $default[$p - 1];
        }
        $result['positions'] = array_values($rows);
        return $result;
    }
    $scale = max(0.2, min(3.0, $totC / $expC));
    $result['scale'] = round($scale, 4);
    $post = [];
    $wts = [];
    for ($p = 1; $p <= 20; $p++) {
        $prior = min(0.95, $scale * $default[$p - 1]);
        $post[] = ($rows[$p]['clicks'] + $k * $prior) / ($rows[$p]['impressions'] + $k);
        $wts[] = $rows[$p]['impressions'] + $k;
    }
    $fit = cmp_pava_decreasing($post, $wts);
    $curve = [];
    foreach ($fit as $i => $v) {
        $v = max(0.0005, min(0.95, $v));
        $curve[] = round($v, 5);
        $rows[$i + 1]['fitted'] = round($v, 5);
    }
    $result['curve'] = $curve;
    $result['positions'] = array_values($rows);
    return $result;
}

/** Jaccard similarity of two key sets; null when both are empty. Returns [j, intersection, union]. */
function cmp_jaccard(array $a, array $b): array
{
    $a = array_fill_keys(array_keys(array_flip($a)), true);
    $b = array_fill_keys(array_keys(array_flip($b)), true);
    $inter = count(array_intersect_key($a, $b));
    $union = count($a + $b);
    return [$union === 0 ? null : $inter / $union, $inter, $union];
}

/** Best (lowest) position of $domain among organic results [[pos, url, title], ...]. Returns [pos, url] or [null, null]. */
function cmp_best_pos(array $organic, string $domain): array
{
    $best = null;
    $url = null;
    foreach ($organic as $o) {
        $pos = (int) ($o[0] ?? 0);
        if ($pos < 1) {
            continue;
        }
        if (cmp_host_matches(cmp_host((string) ($o[1] ?? '')), $domain) && ($best === null || $pos < $best)) {
            $best = $pos;
            $url = (string) $o[1];
        }
    }
    return [$best, $url];
}

/** Deepest position the provider returned for a keyword (how far "not found" was checked). */
function cmp_returned_depth(array $organic): int
{
    $m = 0;
    foreach ($organic as $o) {
        $m = max($m, (int) ($o[0] ?? 0));
    }
    return $m;
}

/**
 * Full analysis of one run.
 * $run['results'] = keyword key => ['k' keyword, 'w' weight, 'ws' weight source, 'o' organic, 'f' features, 's' snippet url, 'e' error?]
 * $opt: site (domain), competitors (domains), curve (20), aio (factor), depth (requested), overlapTop (10|20), ignore (patterns), labels (domain => name)
 */
function cmp_analyze(array $run, array $opt): array
{
    $site = (string) $opt['site'];
    $comps = array_values(array_filter(array_map('strval', $opt['competitors'] ?? []), fn($d) => $d !== '' && $d !== $site));
    $curve = cmp_clean_curve($opt['curve'] ?? null);
    $aio = max(0.0, min(1.0, (float) ($opt['aio'] ?? 0.55)));
    $depth = max(10, (int) ($opt['depth'] ?? 20));
    $n = min($depth, 20);
    $topN = (int) ($opt['overlapTop'] ?? 10);
    $topN = in_array($topN, [3, 10, 20], true) ? $topN : 10;
    $ignore = (array) ($opt['ignore'] ?? []);
    $tracked = array_merge([$site], $comps);
    $maxShare = array_sum(array_slice($curve, 0, $n));

    $kws = [];
    $den = 0.0;
    $num = array_fill_keys($tracked, 0.0);
    $stats = [];
    foreach ($tracked as $d) {
        $stats[$d] = ['ranked' => 0, 'top3' => 0, 'top10' => 0, 'top20' => 0, 'posSum' => 0, 'best' => null, 'snippets' => 0, 'sets' => []];
    }
    $roots = []; // discovery: root domain => stats
    $features = [];
    $snippetOwners = [];
    $aioCount = 0;
    $errors = 0;
    $gaps = [];
    $h2h = [];
    foreach ($comps as $c) {
        $h2h[$c] = ['domain' => $c, 'both' => 0, 'wins' => 0, 'losses' => 0, 'winValue' => 0.0, 'lossValue' => 0.0, 'winList' => [], 'lossList' => []];
    }
    foreach (($run['results'] ?? []) as $key => $r) {
        if (!is_array($r) || !empty($r['e']) || !is_array($r['o'] ?? null)) {
            $errors++;
            continue;
        }
        $w = max(0.0, (float) ($r['w'] ?? 1));
        $org = $r['o'];
        $feat = array_values(array_map('strval', (array) ($r['f'] ?? [])));
        $hasAio = in_array('ai_overview', $feat, true);
        $fk = $hasAio ? $aio : 1.0;
        if ($hasAio) {
            $aioCount++;
        }
        foreach ($feat as $f) {
            $features[$f] = ($features[$f] ?? 0) + 1;
        }
        $returned = cmp_returned_depth($org);
        $den += $w * $maxShare;
        $pos = [];
        $urls = [];
        foreach ($tracked as $d) {
            [$p, $u] = cmp_best_pos($org, $d);
            if ($p !== null && $p > $depth) {
                $p = null;
                $u = null;
            }
            $pos[$d] = $p;
            $urls[$d] = $u;
            if ($p !== null) {
                $s = &$stats[$d];
                $s['ranked']++;
                $s['posSum'] += $p;
                $s['best'] = $s['best'] === null ? $p : min($s['best'], $p);
                if ($p <= 3) {
                    $s['top3']++;
                }
                if ($p <= 10) {
                    $s['top10']++;
                }
                if ($p <= 20) {
                    $s['top20']++;
                }
                if ($p <= $topN) {
                    $s['sets'][] = $key;
                }
                unset($s);
                $num[$d] += $w * cmp_ctr($curve, $p, $n) * $fk;
            }
        }
        // Featured snippet owner.
        $snHost = cmp_host((string) ($r['s'] ?? ''));
        $snOwner = null;
        if ($snHost !== '') {
            foreach ($tracked as $d) {
                if (cmp_host_matches($snHost, $d)) {
                    $snOwner = $d;
                    $stats[$d]['snippets']++;
                    break;
                }
            }
            $ownerKey = $snOwner ?? cmp_root_domain($snHost);
            $snippetOwners[$ownerKey] = ($snippetOwners[$ownerKey] ?? 0) + 1;
        }
        // Discovery over every root domain in the top N.
        $seenRoot = [];
        foreach ($org as $o) {
            $p = (int) ($o[0] ?? 0);
            if ($p < 1 || $p > $n) {
                continue;
            }
            $rd = cmp_root_domain((string) ($o[1] ?? ''));
            if ($rd === '' || isset($seenRoot[$rd])) {
                continue;
            }
            $seenRoot[$rd] = true;
            $x = &$roots[$rd];
            $x ??= ['domain' => $rd, 'keywords' => 0, 'top3' => 0, 'top10' => 0, 'posSum' => 0, 'num' => 0.0];
            $x['keywords']++;
            $x['posSum'] += $p;
            if ($p <= 3) {
                $x['top3']++;
            }
            if ($p <= 10) {
                $x['top10']++;
            }
            $x['num'] += $w * cmp_ctr($curve, $p, $n) * $fk;
            unset($x);
        }
        $sp = $pos[$site];
        // Gaps: a competitor in the top 10 while the site is not in the top 20 (or not in what was returned).
        $inTop10 = [];
        foreach ($comps as $c) {
            if ($pos[$c] !== null && $pos[$c] <= 10) {
                $inTop10[] = ['domain' => $c, 'pos' => $pos[$c], 'url' => $urls[$c]];
            }
        }
        if ($inTop10 && ($sp === null || $sp > 20)) {
            usort($inTop10, fn($a, $b) => $a['pos'] <=> $b['pos']);
            $gaps[] = [
                'key' => $key, 'keyword' => (string) ($r['k'] ?? $key), 'weight' => $w, 'weightSource' => (string) ($r['ws'] ?? ''),
                'score' => $w * cmp_ctr($curve, $inTop10[0]['pos'], $n) * $fk,
                'sitePos' => $sp, 'checkedTo' => min($returned, $depth), 'competitors' => $inTop10, 'features' => $feat,
            ];
        }
        // Wins and losses against each competitor (value = weight × difference in click share).
        foreach ($comps as $c) {
            $cp = $pos[$c];
            if ($sp === null && $cp === null) {
                continue;
            }
            $vs = cmp_ctr($curve, $sp, $n) * $fk;
            $vc = cmp_ctr($curve, $cp, $n) * $fk;
            $h = &$h2h[$c];
            if ($sp !== null && $cp !== null) {
                $h['both']++;
            }
            $row = ['key' => $key, 'keyword' => (string) ($r['k'] ?? $key), 'weight' => $w, 'sitePos' => $sp, 'compPos' => $cp, 'siteUrl' => $urls[$site], 'compUrl' => $urls[$c]];
            if ($sp !== null && ($cp === null || $sp < $cp)) {
                $h['wins']++;
                $h['winValue'] += $w * ($vs - $vc);
                $h['winList'][] = $row + ['value' => $w * ($vs - $vc)];
            } elseif ($cp !== null && ($sp === null || $cp < $sp)) {
                $h['losses']++;
                $h['lossValue'] += $w * ($vc - $vs);
                $h['lossList'][] = $row + ['value' => $w * ($vc - $vs)];
            }
            unset($h);
        }
        $kws[] = [
            'key' => $key, 'keyword' => (string) ($r['k'] ?? $key), 'weight' => $w, 'weightSource' => (string) ($r['ws'] ?? ''),
            'features' => $feat, 'aio' => $hasAio, 'snippet' => $snOwner ?? ($snHost !== '' ? cmp_root_domain($snHost) : null),
            'returned' => $returned, 'pos' => $pos, 'urls' => $urls,
            'top' => array_values(array_map(fn($o) => cmp_root_domain((string) ($o[1] ?? '')), array_slice($org, 0, 3))),
        ];
    }
    $counted = count($kws);
    $domains = [];
    foreach ($tracked as $d) {
        $s = $stats[$d];
        $domains[] = [
            'domain' => $d, 'isSite' => $d === $site, 'label' => (string) (($opt['labels'] ?? [])[$d] ?? ''),
            'sov' => $den > 0 ? $num[$d] / $den : null,
            'ranked' => $s['ranked'], 'top3' => $s['top3'], 'top10' => $s['top10'], 'top20' => $s['top20'],
            'avgPos' => $s['ranked'] ? $s['posSum'] / $s['ranked'] : null, 'bestPos' => $s['best'], 'snippets' => $s['snippets'],
        ];
    }
    // Overlap (Jaccard of top-N keyword sets).
    $matrix = [];
    foreach ($tracked as $a) {
        $row = [];
        foreach ($tracked as $b) {
            [$j, $i, $u] = cmp_jaccard($stats[$a]['sets'], $stats[$b]['sets']);
            $row[] = ['j' => $j, 'inter' => $i, 'union' => $u];
        }
        $matrix[] = $row;
    }
    usort($gaps, fn($a, $b) => $b['score'] <=> $a['score'] ?: strcmp($a['keyword'], $b['keyword']));
    // Gap clusters: competitor pages that rank top 10 for several gap keywords.
    $clusters = [];
    foreach ($gaps as $g) {
        foreach ($g['competitors'] as $c) {
            $u = (string) preg_replace('/[?#].*$/', '', (string) $c['url']);
            $cl = &$clusters[$u];
            $cl ??= ['url' => $u, 'domain' => $c['domain'], 'keywords' => [], 'score' => 0.0, 'bestPos' => 99];
            $cl['keywords'][] = $g['keyword'];
            $cl['score'] += $g['weight'] * cmp_ctr($curve, $c['pos'], $n);
            $cl['bestPos'] = min($cl['bestPos'], $c['pos']);
            unset($cl);
        }
    }
    $clusters = array_values(array_filter($clusters, fn($c) => count($c['keywords']) >= 2));
    usort($clusters, fn($a, $b) => count($b['keywords']) <=> count($a['keywords']) ?: $b['score'] <=> $a['score']);
    foreach ($h2h as &$h) {
        usort($h['winList'], fn($a, $b) => $b['value'] <=> $a['value']);
        usort($h['lossList'], fn($a, $b) => $b['value'] <=> $a['value']);
        $h['winList'] = array_slice($h['winList'], 0, 300);
        $h['lossList'] = array_slice($h['lossList'], 0, 300);
    }
    unset($h);
    // Discovery suggestions.
    $siteRoot = cmp_root_domain($site);
    $disc = [];
    foreach ($roots as $rd => $x) {
        $inSet = false;
        foreach ($tracked as $d) {
            if (cmp_root_domain($d) === $rd) {
                $inSet = $d === $site ? 'site' : 'competitor';
                break;
            }
        }
        $disc[] = [
            'domain' => $rd, 'keywords' => $x['keywords'], 'top3' => $x['top3'], 'top10' => $x['top10'],
            'avgPos' => $x['posSum'] / max(1, $x['keywords']), 'sov' => $den > 0 ? $x['num'] / $den : null,
            'ignored' => cmp_is_ignored($rd, $ignore), 'inSet' => $inSet ?: null, 'isSite' => $rd === $siteRoot,
        ];
    }
    usort($disc, fn($a, $b) => ($b['sov'] ?? 0) <=> ($a['sov'] ?? 0) ?: $b['keywords'] <=> $a['keywords']);
    arsort($features);
    arsort($snippetOwners);
    $owners = [];
    foreach ($snippetOwners as $d => $cnt) {
        $owners[] = ['domain' => (string) $d, 'count' => $cnt, 'isSite' => $d === $site, 'isCompetitor' => in_array($d, $comps, true)];
    }
    // Snippet opportunities: a featured snippet owned by someone else while the site ranks in the top 10.
    $snipOpp = [];
    foreach ($kws as $k) {
        if (in_array('featured_snippet', $k['features'], true) && $k['snippet'] !== $site && $k['pos'][$site] !== null && $k['pos'][$site] <= 10) {
            $snipOpp[] = ['keyword' => $k['keyword'], 'sitePos' => $k['pos'][$site], 'owner' => $k['snippet'], 'weight' => $k['weight']];
        }
    }
    usort($snipOpp, fn($a, $b) => $b['weight'] <=> $a['weight']);
    return [
        'keywordsCounted' => $counted, 'keywordsFailed' => $errors, 'depth' => $depth, 'sovPositions' => $n, 'overlapTop' => $topN,
        'curve' => $curve, 'aioFactor' => $aio, 'aioCount' => $aioCount, 'totalWeight' => $maxShare > 0 ? $den / $maxShare : 0,
        'domains' => $domains, 'overlap' => ['domains' => $tracked, 'matrix' => $matrix],
        'gaps' => array_slice($gaps, 0, 500), 'gapCount' => count($gaps), 'gapClusters' => array_slice($clusters, 0, 60),
        'headToHead' => array_values($h2h),
        'features' => ['counts' => $features, 'snippetOwners' => array_slice($owners, 0, 30), 'snippetOpportunities' => array_slice($snipOpp, 0, 100)],
        'keywords' => $kws, 'discovered' => array_slice($disc, 0, 80),
    ];
}

/** Share of voice only (for history), per tracked domain. */
function cmp_sov_only(array $run, array $domains, array $curve, float $aio, int $depth): array
{
    $n = min(max(10, $depth), 20);
    $curve = cmp_clean_curve($curve);
    $maxShare = array_sum(array_slice($curve, 0, $n));
    $den = 0.0;
    $num = array_fill_keys($domains, 0.0);
    $count = 0;
    foreach (($run['results'] ?? []) as $r) {
        if (!is_array($r) || !empty($r['e']) || !is_array($r['o'] ?? null)) {
            continue;
        }
        $count++;
        $w = max(0.0, (float) ($r['w'] ?? 1));
        $fk = in_array('ai_overview', (array) ($r['f'] ?? []), true) ? $aio : 1.0;
        $den += $w * $maxShare;
        foreach ($domains as $d) {
            [$p] = cmp_best_pos($r['o'], $d);
            if ($p !== null && $p <= $depth) {
                $num[$d] += $w * cmp_ctr($curve, $p, $n) * $fk;
            }
        }
    }
    $out = [];
    foreach ($domains as $d) {
        $out[$d] = $den > 0 ? $num[$d] / $den : null;
    }
    return ['sov' => $out, 'keywords' => $count];
}
