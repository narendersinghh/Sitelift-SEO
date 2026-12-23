<?php
declare(strict_types=1);

/*
 * Site audit: Google data. Search Console landing pages (orphans and inspection priority),
 * PageSpeed Insights lab + field data on a template sample, CrUX for the origin (current and 40-week
 * history) and the sampled URLs, and URL Inspection on a prioritised sample (research A2-A4).
 */

const AUDIT_INSPECT_DAILY_CAP = 2000; // URL Inspection quota per property per day

/** Search Console property for the website when Google is connected, else null. */
function audit_gsc_property(array $site): ?string
{
    $id = (string) $site['id'];
    $c = (state_read('sitelift_gsc_connections') ?? [])[$id] ?? null;
    $u = is_array($c) && !empty($c['siteUrl']) && ($c['status'] ?? '') !== 'disconnected' ? (string) $c['siteUrl'] : (string) ($site['gscSiteUrl'] ?? '');
    if ($u === '') {
        return null;
    }
    if (function_exists('cron_google_connected') && !cron_google_connected($id)) {
        return null;
    }
    return $u;
}

/** Is $url covered by the Search Console property? */
function audit_gsc_covers(string $property, string $url): bool
{
    if (str_starts_with($property, 'sc-domain:')) {
        $dom = strtolower(substr($property, 10));
        $host = (string) (audit_url_parts($url)['host'] ?? '');
        return $host === $dom || str_ends_with($host, '.' . $dom);
    }
    return str_starts_with($url, rtrim($property, '/') . '/') || rtrim($url, '/') === rtrim($property, '/');
}

/** Landing pages with clicks and impressions for the last 28 days of final data. */
function audit_phase_gsc(array &$state, array $site, float $deadline): void
{
    $state['phase'] = 'analyze';
    $prop = audit_gsc_property($site);
    if ($prop === null) {
        $state['gsc'] = ['connected' => false];
        return;
    }
    $state['gsc'] = ['connected' => true, 'property' => $prop];
    google_use_site((string) $site['id']);
    try {
        $end = gmdate('Y-m-d', time() - 3 * 86400);
        $start = gmdate('Y-m-d', time() - 30 * 86400);
        [$st, $j] = gsc_query($prop, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['page'], 'rowLimit' => 5000, 'type' => 'web']);
        if ($st !== 200) {
            $state['gsc']['error'] = google_error($st, $j, 'Google Search Console API')['message'];
            return;
        }
        $rows = [];
        foreach ((array) ($j['rows'] ?? []) as $r) {
            $rows[] = [(string) ($r['keys'][0] ?? ''), (int) ($r['clicks'] ?? 0), (int) ($r['impressions'] ?? 0)];
        }
        audit_write_file($state['dir'] . '/gsc_pages.json', ['rows' => $rows, 'start' => $start, 'end' => $end]);
        $state['gsc']['pages'] = count($rows);
    } catch (Throwable $e) {
        $state['gsc']['error'] = $e->getMessage();
    } finally {
        google_use_site(null);
    }
}

/* ------------------------------- PageSpeed ------------------------------- */

/** Parse a PSI v5 response: scores, lab metrics, field data and the top failing audits. */
function audit_psi_parse(array $j, string $strategy): array
{
    $lh = $j['lighthouseResult'] ?? [];
    $a = $lh['audits'] ?? [];
    $num = fn(string $id) => isset($a[$id]['numericValue']) ? (float) $a[$id]['numericValue'] : null;
    $scores = [];
    foreach (['performance', 'accessibility', 'best-practices', 'seo'] as $c) {
        $s = $lh['categories'][$c]['score'] ?? null;
        $scores[$c] = $s === null ? null : (int) round($s * 100);
    }
    $clean = fn($t) => trim((string) preg_replace(['/\[([^\]]+)\]\([^)]+\)/', '/`/'], ['$1', ''], (string) $t));
    $opps = [];
    foreach (($lh['categories']['performance']['auditRefs'] ?? []) as $ref) {
        $id = (string) ($ref['id'] ?? '');
        $au = $a[$id] ?? null;
        if (!$au || ($ref['group'] ?? '') === 'metrics' || !isset($au['score']) || $au['score'] === null) {
            continue;
        }
        if (in_array($au['scoreDisplayMode'] ?? '', ['notApplicable', 'informative', 'manual', 'error'], true) || (float) $au['score'] >= 0.9) {
            continue;
        }
        $sav = $au['details']['overallSavingsMs'] ?? ($au['metricSavings']['LCP'] ?? ($au['metricSavings']['FCP'] ?? null));
        $opps[] = ['id' => $id, 'title' => $clean($au['title'] ?? $id), 'display' => $clean($au['displayValue'] ?? ''), 'score' => round((float) $au['score'], 2), 'savingsMs' => $sav !== null ? (int) round((float) $sav) : null,
            'savingsBytes' => isset($au['details']['overallSavingsBytes']) ? (int) $au['details']['overallSavingsBytes'] : null];
    }
    usort($opps, fn($x, $y) => ($y['savingsMs'] ?? 0) <=> ($x['savingsMs'] ?? 0) ?: $x['score'] <=> $y['score']);
    $seo = [];
    foreach (($lh['categories']['seo']['auditRefs'] ?? []) as $ref) {
        $au = $a[$ref['id'] ?? ''] ?? null;
        if ($au && isset($au['score']) && $au['score'] !== null && (float) $au['score'] < 1 && ($au['scoreDisplayMode'] ?? '') === 'binary') {
            $seo[] = $clean($au['title'] ?? $ref['id']);
        }
    }
    return [
        'ok' => true, 'strategy' => $strategy, 'finalUrl' => (string) ($j['id'] ?? ''), 'lighthouse' => $lh['lighthouseVersion'] ?? null, 'fetchedAt' => gmdate('c'),
        'scores' => $scores,
        'lab' => ['lcpMs' => $num('largest-contentful-paint'), 'cls' => $num('cumulative-layout-shift'), 'tbtMs' => $num('total-blocking-time'), 'fcpMs' => $num('first-contentful-paint'),
            'speedIndexMs' => $num('speed-index'), 'ttfbMs' => $num('server-response-time'), 'bytes' => $num('total-byte-weight')],
        'field' => psi_field($j['loadingExperience'] ?? null) ?? psi_field($j['originLoadingExperience'] ?? null, 'origin'),
        'opportunities' => array_slice($opps, 0, 8),
        'seoFailed' => $seo,
    ];
}

const AUDIT_SHOTS = ['mobile', 'desktop'];

/** Keep the screenshot PageSpeed took of the page (a small JPEG), for the reports list and the visual report. */
function audit_save_shot(string $dir, string $strategy, $data): bool
{
    if (!in_array($strategy, AUDIT_SHOTS, true) || !is_string($data) || !preg_match('#^data:image/(?:jpeg|webp|png);base64,#', $data, $m)) {
        return false;
    }
    $raw = base64_decode(substr($data, strlen($m[0])), true);
    if (!is_string($raw) || strlen($raw) < 500 || strlen($raw) > 1500000) {
        return false;
    }
    $i = @getimagesizefromstring($raw);
    return is_array($i) && in_array($i['mime'], ['image/jpeg', 'image/webp', 'image/png'], true) && $i[0] >= 100 && file_put_contents($dir . '/shot-' . $strategy . '.img', $raw) !== false;
}

/** Which screenshots an audit has. */
function audit_shots(string $dir): array
{
    return array_values(array_filter(AUDIT_SHOTS, fn($s) => is_file($dir . '/shot-' . $s . '.img')));
}

function audit_send_shot(string $dir, string $strategy): void
{
    $f = $dir . '/shot-' . $strategy . '.img';
    if (!in_array($strategy, AUDIT_SHOTS, true) || !is_file($f)) {
        json_error(404, 'NO_SHOT', 'This audit has no screenshot.');
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: ' . ((@getimagesize($f)['mime'] ?? '') ?: 'image/jpeg'));
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . filesize($f));
    header('Cache-Control: private, max-age=604800, immutable');
    readfile($f);
    exit;
}

/** Run several PSI requests in parallel. $reqs: key => [url, strategy]. */
function audit_psi_multi(array $reqs, int $timeout, string $shotDir = '', string $shotUrl = ''): array
{
    $key = google_api_key();
    $mh = curl_multi_init();
    $hs = [];
    foreach ($reqs as $k => [$url, $strategy]) {
        $q = 'url=' . rawurlencode($url) . '&strategy=' . $strategy . '&key=' . rawurlencode($key);
        foreach (['PERFORMANCE', 'ACCESSIBILITY', 'BEST_PRACTICES', 'SEO'] as $c) {
            $q .= '&category=' . $c;
        }
        $ch = curl_init('https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?' . $q);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_ENCODING => '', CURLOPT_HTTPHEADER => ['Accept: application/json']]);
        curl_multi_add_handle($mh, $ch);
        $hs[$k] = $ch;
    }
    do {
        $st = curl_multi_exec($mh, $running);
        if ($running) {
            curl_multi_select($mh, 1.0);
        }
    } while ($running && $st === CURLM_OK);
    $out = [];
    foreach ($hs as $k => $ch) {
        $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $j = json_decode((string) curl_multi_getcontent($ch), true);
        $err = curl_error($ch);
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        if ($code === 200 && is_array($j)) {
            $out[$k] = audit_psi_parse($j, $reqs[$k][1]);
            if ($shotDir !== '' && $reqs[$k][0] === $shotUrl) {
                audit_save_shot($shotDir, $reqs[$k][1], $j['lighthouseResult']['audits']['final-screenshot']['details']['data'] ?? null);
            }
        } else {
            $out[$k] = ['ok' => false, 'status' => $code, 'error' => is_array($j) ? (string) ($j['error']['message'] ?? 'HTTP ' . $code) : ($err ?: 'HTTP ' . $code)];
        }
    }
    curl_multi_close($mh);
    return $out;
}

function audit_phase_speed(array &$state, array $site, float $deadline): void
{
    $dir = $state['dir'];
    $sp = &$state['speed'];
    if (google_api_key() === '' || (int) $state['settings']['psiLimit'] === 0) {
        $sp['skipped'] = google_api_key() === '' ? 'no_key' : 'off';
        $state['phase'] = 'inspect';
        return;
    }
    $data = audit_read_file($dir . '/speed.json', ['origin' => null, 'psi' => [], 'crux' => []]);
    if ($data['origin'] === null) {
        $origin = $state['origin'];
        $data['origin'] = [
            'phone' => crux_query($origin, 'PHONE'),
            'desktop' => crux_query($origin, 'DESKTOP'),
            'history' => crux_query($origin, 'PHONE', true),
        ];
        audit_write_file($dir . '/speed.json', $data);
    }
    $sample = $sp['sample'] ?? [];
    $first = true; // one batch per step at least: PSI takes 10-40 s per call
    while (true) {
        $left = $deadline - microtime(true);
        $todo = array_values(array_filter($sample, fn($u) => !isset($data['psi'][$u])));
        if (!$todo || (!$first && $left < 20)) {
            break;
        }
        $first = false;
        $batch = array_slice($todo, 0, 2);
        $reqs = [];
        foreach ($batch as $i => $u) {
            $reqs[$i . 'm'] = [$u, 'mobile'];
            $reqs[$i . 'd'] = [$u, 'desktop'];
        }
        $res = audit_psi_multi($reqs, 70, $dir, (string) ($sample[0] ?? ''));
        foreach ($batch as $i => $u) {
            $m = $res[$i . 'm'];
            $d = $res[$i . 'd'];
            $data['psi'][$u] = ['mobile' => $m, 'desktop' => $d];
            if (!$m['ok'] && ($m['status'] ?? 0) === 429) {
                $sp['error'] = 'PageSpeed Insights quota reached (HTTP 429). The remaining URLs were skipped.';
            }
            $cx = crux_query($u, 'PHONE');
            $data['crux'][$u] = $cx;
        }
        audit_write_file($dir . '/speed.json', $data);
        if (!empty($sp['error'])) {
            foreach ($todo as $u) {
                $data['psi'][$u] ??= ['mobile' => ['ok' => false, 'error' => 'Skipped (quota)'], 'desktop' => ['ok' => false, 'error' => 'Skipped (quota)']];
            }
            audit_write_file($dir . '/speed.json', $data);
            break;
        }
    }
    $sp['done'] = count(array_filter($sample, fn($u) => isset($data['psi'][$u])));
    if ($sp['done'] >= count($sample)) {
        $state['phase'] = 'inspect';
    }
    unset($sp);
}

/* ------------------------------ URL Inspection ------------------------------ */

function audit_quota_day(): string
{
    $d = new DateTime('now', new DateTimeZone('America/Los_Angeles'));
    return $d->format('Y-m-d');
}

function audit_phase_inspect(array &$state, array $site, float $deadline): void
{
    $dir = $state['dir'];
    $ins = &$state['inspect'];
    $prop = audit_gsc_property($site);
    if ($prop === null || (int) $state['settings']['inspectLimit'] === 0) {
        $ins['skipped'] = $prop === null ? 'not_connected' : 'off';
        $state['phase'] = 'finalize';
        return;
    }
    $siteId = (string) $site['id'];
    $results = audit_read_file($dir . '/inspect.json', []);
    $ins['queue'] = array_values(array_filter($ins['queue'] ?? [], fn($q) => audit_gsc_covers($prop, $q[0])));
    google_use_site($siteId);
    try {
        $first = true;
        while ($ins['queue'] && ($first || microtime(true) < $deadline - 8)) {
            $first = false;
            $quota = with_lock('audit-quota-' . $siteId, function () use ($siteId) {
                $q = module_read('audit', $siteId, 'inspect_quota', []);
                return ($q['day'] ?? '') === audit_quota_day() ? (int) ($q['count'] ?? 0) : 0;
            });
            $room = AUDIT_INSPECT_DAILY_CAP - $quota;
            if ($room <= 0) {
                $ins['error'] = 'The daily URL Inspection limit (2,000 per property) is used up. The rest is checked on the next run.';
                $ins['queue'] = [];
                break;
            }
            $batch = array_splice($ins['queue'], 0, min(5, $room));
            $reqs = [];
            foreach ($batch as $i => [$u]) {
                $reqs[$i] = ['POST', 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', ['inspectionUrl' => $u, 'siteUrl' => $prop, 'languageCode' => 'en-US'], 60];
            }
            $res = google_api_multi($reqs);
            $used = 0;
            foreach ($batch as $i => [$u, $why]) {
                [$st, $j] = $res[$i] ?? [0, null];
                $used++;
                if ($st !== 200) {
                    $msg = google_error((int) $st, $j, 'Search Console URL Inspection API')['message'];
                    $results[$u] = ['why' => $why, 'error' => $msg, 'status' => $st];
                    if ($st === 429 || $st === 403 || $st === 401) {
                        $ins['error'] = $msg;
                        $ins['queue'] = [];
                    }
                    continue;
                }
                $r = $j['inspectionResult'] ?? [];
                $ix = $r['indexStatusResult'] ?? [];
                $rich = $r['richResultsResult'] ?? null;
                $items = [];
                foreach ((array) ($rich['detectedItems'] ?? []) as $it) {
                    $issues = [];
                    foreach ((array) ($it['items'] ?? []) as $sub) {
                        foreach ((array) ($sub['issues'] ?? []) as $is) {
                            $issues[] = ['message' => (string) ($is['issueMessage'] ?? ''), 'severity' => (string) ($is['severity'] ?? '')];
                        }
                    }
                    $items[] = ['type' => (string) ($it['richResultType'] ?? ''), 'issues' => array_slice($issues, 0, 10)];
                }
                $results[$u] = [
                    'why' => $why, 'verdict' => $ix['verdict'] ?? null, 'coverageState' => $ix['coverageState'] ?? null, 'robotsTxtState' => $ix['robotsTxtState'] ?? null,
                    'indexingState' => $ix['indexingState'] ?? null, 'pageFetchState' => $ix['pageFetchState'] ?? null, 'lastCrawlTime' => $ix['lastCrawlTime'] ?? null,
                    'crawledAs' => $ix['crawledAs'] ?? null, 'googleCanonical' => $ix['googleCanonical'] ?? null, 'userCanonical' => $ix['userCanonical'] ?? null,
                    'sitemaps' => array_slice((array) ($ix['sitemap'] ?? []), 0, 3), 'referring' => array_slice((array) ($ix['referringUrls'] ?? []), 0, 5),
                    'rich' => $rich ? ['verdict' => $rich['verdict'] ?? null, 'items' => $items] : null, 'link' => $r['inspectionResultLink'] ?? null,
                ];
            }
            with_lock('audit-quota-' . $siteId, function () use ($siteId, $used) {
                $q = module_read('audit', $siteId, 'inspect_quota', []);
                $day = audit_quota_day();
                $q = ($q['day'] ?? '') === $day ? $q : ['day' => $day, 'count' => 0];
                $q['count'] += $used;
                module_write('audit', $siteId, 'inspect_quota', $q);
            });
            audit_write_file($dir . '/inspect.json', $results);
        }
    } catch (Throwable $e) {
        $ins['error'] = $e->getMessage();
        $ins['queue'] = [];
    } finally {
        google_use_site(null);
    }
    $ins['done'] = count($results);
    if (!$ins['queue']) {
        $state['phase'] = 'finalize';
    }
    unset($ins);
}

/* ------------------------- Issues from Google data ------------------------- */

/** CWV rating for a p75 value (research A1 thresholds). */
function audit_cwv_rating(string $metric, ?float $v): ?string
{
    if ($v === null) {
        return null;
    }
    $t = ['lcp' => [2500, 4000], 'inp' => [200, 500], 'cls' => [0.1, 0.25], 'fcp' => [1800, 3000], 'ttfb' => [800, 1800]][$metric];
    return $v <= $t[0] ? 'good' : ($v <= $t[1] ? 'ni' : 'poor');
}

/** Speed and indexing issues for the finalize step. $byUrl: url => page id. $states: id => crawl state. */
function audit_google_issues(array $state, array $byUrl, array $states): array
{
    $dir = $state['dir'];
    $iss = [];
    $add = function (string $k, ?int $id, string $url, string $detail = '') use (&$iss) {
        $iss[$k][] = [$id, $url, $detail];
    };
    $speed = audit_read_file($dir . '/speed.json', null);
    if (is_array($speed)) {
        $bad = [];
        $ni = [];
        foreach (['phone' => 'Mobile', 'desktop' => 'Desktop'] as $ff => $label) {
            $o = $speed['origin'][$ff] ?? null;
            if (!is_array($o) || empty($o['ok'])) {
                continue;
            }
            $m = $o['metrics'];
            foreach (['lcp' => 'largest_contentful_paint', 'inp' => 'interaction_to_next_paint', 'cls' => 'cumulative_layout_shift'] as $k => $name) {
                $v = isset($m[$name]) ? (float) $m[$name] : null;
                $rt = audit_cwv_rating($k, $v);
                $txt = $label . ' ' . strtoupper($k) . ' ' . ($k === 'cls' ? number_format((float) $v, 2) : ($k === 'inp' ? round((float) $v) . ' ms' : number_format((float) $v / 1000, 1) . ' s'));
                if ($rt === 'poor') {
                    $bad[] = $txt;
                } elseif ($rt === 'ni') {
                    $ni[] = $txt;
                }
            }
        }
        if ($bad) {
            $add('cwv_poor', -1, $state['origin'], implode(', ', $bad) . ($ni ? '; needs improvement: ' . implode(', ', $ni) : ''));
        } elseif ($ni) {
            $add('cwv_ni', -1, $state['origin'], implode(', ', $ni));
        }
        foreach ((array) ($speed['psi'] ?? []) as $u => $r) {
            $m = $r['mobile'] ?? null;
            if (!is_array($m) || empty($m['ok'])) {
                continue;
            }
            $id = $byUrl[$u] ?? null;
            $perf = $m['scores']['performance'] ?? null;
            $top = $m['opportunities'][0]['title'] ?? '';
            if ($perf !== null && $perf < 50) {
                $add('psi_low', $id, $u, 'Mobile ' . $perf . '/100' . ($top ? '; top fix: ' . $top : ''));
            } elseif ($perf !== null && $perf < 90) {
                $add('psi_mid', $id, $u, 'Mobile ' . $perf . '/100' . ($top ? '; top fix: ' . $top : ''));
            }
            $bytes = $m['lab']['bytes'] ?? null;
            if ($bytes !== null && $bytes > 4194304) {
                $add('page_weight', $id, $u, audit_bytes_label((int) $bytes));
            } elseif ($bytes !== null && $bytes > 2726297) {
                $add('page_weight_mid', $id, $u, audit_bytes_label((int) $bytes));
            }
        }
    }
    foreach (audit_read_file($dir . '/inspect.json', []) as $u => $r) {
        if (!empty($r['error'])) {
            continue;
        }
        $id = $byUrl[$u] ?? null;
        $crawlOk = $id !== null && ($states[$id] ?? '') === 'ok';
        $fetch = (string) ($r['pageFetchState'] ?? '');
        if ($fetch !== '' && $fetch !== 'SUCCESSFUL' && $fetch !== 'PAGE_FETCH_STATE_UNSPECIFIED') {
            $add('gsc_fetch_error', $id, $u, ucfirst(strtolower(str_replace('_', ' ', $fetch))) . ($r['lastCrawlTime'] ? ' (last crawl ' . substr((string) $r['lastCrawlTime'], 0, 10) . ')' : ''));
        } elseif ($crawlOk && ($r['verdict'] ?? '') !== 'PASS' && !empty($r['coverageState'])) {
            $add('gsc_not_indexed', $id, $u, (string) $r['coverageState']);
        }
        $g = $r['googleCanonical'] ?? null;
        $uc = $r['userCanonical'] ?? null;
        if ($crawlOk && $g && $g !== ($uc ?: $u)) {
            $add('gsc_canonical', $id, $u, 'Google: ' . $g . ($uc ? '; declared: ' . $uc : '; none declared'));
        }
        $rich = $r['rich'] ?? null;
        if (is_array($rich)) {
            $errs = [];
            foreach ($rich['items'] as $it) {
                foreach ($it['issues'] as $is) {
                    if ($is['severity'] === 'ERROR') {
                        $errs[] = $it['type'] . ': ' . $is['message'];
                    }
                }
            }
            if ($errs || ($rich['verdict'] ?? '') === 'FAIL') {
                $add('gsc_rich_errors', $id, $u, $errs ? implode('; ', array_slice(array_unique($errs), 0, 3)) : 'Verdict FAIL');
            }
        }
    }
    return $iss;
}
