<?php
declare(strict_types=1);

/*
 * Site audit analysis: reads pages.ndjson once, keeps a compact summary per URL and produces
 * issue instances for every check, the page table, the PageSpeed sample and the URL Inspection queue.
 * Outputs (run folder): issues_base.json, pages_base.json, stats in state.
 */

function audit_bytes_label(int $b): string
{
    return $b >= 1048576 ? round($b / 1048576, 1) . ' MB' : round($b / 1024) . ' KB';
}

function audit_phase_analyze(array &$state, float $deadline): void
{
    @set_time_limit(300);
    $dir = $state['dir'];
    $urls = audit_urls_load($dir);
    $list = $urls['list'];
    $map = $urls['map'];
    $iss = [];
    $add = function (string $k, ?int $id, string $url, string $detail = '') use (&$iss) {
        $iss[$k][] = [$id, $url, $detail];
    };
    $https = (bool) $state['https'];
    $probe = $state['probe404'] ?? [];
    $P = [];
    $smAlts = audit_read_file($dir . '/smalt.json', []);
    $isList = audit_is_list($state);
    $given = !audit_is_whole($state); // only the listed (or sitemap) URLs were crawled, so depth and orphans are unknown
    $js = ['pages' => 0, 'of' => 0, 'fw' => null, 'home' => false, 'samples' => []];
    $trk = [];
    $trkPages = [];
    $trust = ['html' => 0, 'author' => 0, 'date' => 0, 'org' => 0, 'sameAs' => 0];

    /* ---------- Pass 1: per-URL facts and page-local checks ---------- */
    $fh = fopen($dir . '/pages.ndjson', 'rb');
    while ($fh && !feof($fh)) {
        $off = ftell($fh);
        $line = fgets($fh);
        if ($line === false || trim($line) === '') {
            continue;
        }
        $r = json_decode($line, true);
        if (!is_array($r) || !isset($r['id'])) {
            continue;
        }
        $id = (int) $r['id'];
        if (isset($P[$id])) {
            continue; // written twice when a crawl step was cut off
        }
        $u = (string) $r['u'];
        $h = $r['html'] ?? null;
        $st = $r['st'];
        $p = ['u' => $u, 'off' => $off, 'st' => $st, 'rb' => !empty($r['rb']), 'rbg' => $r['rbg'] ?? null, 'html' => $h !== null, 'ct' => $r['ct'] ?? '', 'b' => (int) ($r['b'] ?? 0),
            'ttfb' => $r['ttfb'] ?? null, 'redir' => isset($r['ch']), 'fid' => $r['fid'] ?? null, 'fst' => $r['fst'] ?? null, 'err' => $r['err'] ?? '', 'ol' => $r['ol'] ?? [], 'oln' => $r['oln'] ?? [],
            'sm' => (bool) (($list[$id][3] ?? 0) & AUDIT_F_SITEMAP), 'depthD' => $r['d'] ?? null, 'noindex' => false, 'canon' => null, 'canonSelf' => true, 'title' => null, 'words' => null, 'lang' => null, 'alts' => [], 'hops' => isset($r['ch']) ? count($r['ch']) - 1 : 0, 'offsite' => !empty($r['off']), 'loop' => !empty($r['loop']) || !empty($r['toomany'])];

        // Status and redirects
        if ($p['rb']) {
            if ($p['rbg']) {
                $add('blocked_robots', $id, $u, $p['rbg']);
            }
        } elseif ($p['redir']) {
            $codes = array_column($r['ch'], 1);
            $hops = count($r['ch']) - 1;
            $chainTxt = implode(' > ', array_map(fn($c) => $c === null ? '...' : (string) $c, $codes));
            if (!empty($r['loop'])) {
                $add('redirect_loop', $id, $u, $chainTxt);
            } elseif (!empty($r['toomany']) || $hops >= 5) {
                $add('redirect_chain_long', $id, $u, $hops . ' hops: ' . $chainTxt);
            } elseif ($hops >= 2) {
                $add('redirect_chain', $id, $u, $hops . ' hops: ' . $chainTxt . ' to ' . ($r['fu'] ?? 'n/a'));
            }
            $temp = array_values(array_intersect(array_slice($codes, 0, -1), [302, 303, 307]));
            if ($temp) {
                $add('redirect_temp', $id, $u, $temp[0] . ' to ' . ($r['ch'][1][0] ?? $r['fu'] ?? 'n/a'));
            }
            $fst = $r['fst'] ?? null;
            if (!empty($r['off'])) {
                $add('redirect_external', $id, $u, 'Goes to ' . ($r['fu'] ?? 'n/a'));
            } elseif (empty($r['loop']) && empty($r['blocked']) && $fst !== null && ($fst === 0 || $fst >= 400)) {
                $add('redirect_broken', $id, $u, 'Ends on ' . ($fst ?: 'a fetch error') . ': ' . ($r['fu'] ?? ''));
            }
        } elseif ($st === 0 || ($p['err'] !== '' && $st !== 200)) {
            $add('fetch_failed', $id, $u, $p['err'] ?: 'No response');
        } elseif ($st >= 500) {
            $add('status_5xx', $id, $u, 'HTTP ' . $st);
        } elseif ($st >= 400) {
            $add('status_4xx', $id, $u, 'HTTP ' . $st);
        }
        if (!$p['rb'] && $p['rbg'] && !$p['redir']) {
            $add('blocked_robots', $id, $u, $p['rbg'] . ' (Googlebot); the audit crawler was allowed');
        }

        // Robots directives (meta robots / googlebot + X-Robots-Tag)
        $vals = array_merge($h && $h['metaRobots'] !== null ? [$h['metaRobots']] : [], (array) ($r['xr'] ?? []));
        $dirs = $vals ? audit_robots_directives($vals) : [];
        $p['noindex'] = isset($dirs['noindex']);
        if (isset($dirs['unavailable_after']) && is_string($dirs['unavailable_after']) && ($t = strtotime($dirs['unavailable_after'])) && $t < time()) {
            $p['noindex'] = true;
            $add('unavailable_after', $id, $u, 'unavailable_after: ' . $dirs['unavailable_after']);
        }
        $ok200 = $st !== null && $st >= 200 && $st < 300 && !$p['redir'];
        if ($ok200 && $p['noindex']) {
            $src = $h && $h['metaRobots'] !== null && preg_match('/noindex|none/i', $h['metaRobots']) ? 'meta robots' : 'X-Robots-Tag header';
            $add('noindex', $id, $u, $src);
            if ($p['rbg']) {
                $add('noindex_blocked', $id, $u, 'noindex (' . $src . ') + ' . $p['rbg']);
            }
        }
        if ($ok200 && isset($dirs['nofollow'])) {
            $add('nofollow_page', $id, $u, 'robots: ' . implode(', ', array_keys(array_intersect_key($dirs, ['nofollow' => 1, 'none' => 1]))));
        }
        if ($ok200 && (isset($dirs['nosnippet']) || (isset($dirs['max-snippet']) && (string) $dirs['max-snippet'] === '0'))) {
            $add('nosnippet', $id, $u, isset($dirs['nosnippet']) ? 'nosnippet' : 'max-snippet:0');
        }

        // Canonical (HTML head, HTML body, HTTP Link header)
        $canon = [];
        $canonInBody = [];
        $relative = false;
        $empty = false;
        foreach ($h['canon'] ?? [] as $c) {
            if ($c['abs'] === null) {
                $empty = true;
                continue;
            }
            if ($c['where'] === 'body') {
                $canonInBody[] = $c['abs'];
                continue;
            }
            $canon[] = $c['abs'];
            $relative = $relative || $c['relative'];
        }
        foreach ((array) ($r['lc'] ?? []) as $c) {
            if ($c !== null) {
                $canon[] = $c;
            }
        }
        $distinct = array_values(array_unique($canon));
        if ($ok200) {
            if (count($distinct) > 1) {
                $add('canonical_multiple', $id, $u, implode(' | ', array_slice($distinct, 0, 3)));
            }
            if ($canonInBody) {
                $add('canonical_body', $id, $u, 'In <body>: ' . $canonInBody[0]);
            }
            if ($relative) {
                $add('canonical_relative', $id, $u, (string) ($h['canon'][0]['href'] ?? ''));
            }
            if ($distinct) {
                $p['canon'] = $distinct[0];
                $p['canonSelf'] = $distinct[0] === $u;
                if ($https && str_starts_with($distinct[0], 'http://')) {
                    $add('canonical_http', $id, $u, $distinct[0]);
                }
            } elseif ($h !== null && !$p['noindex']) {
                $add('canonical_missing', $id, $u, $empty ? 'The canonical tag has an empty href' : ($canonInBody ? 'Only a canonical in the <body>, which Google ignores' : ''));
            }
        }

        // HTML page checks
        if ($h !== null) {
            $p['title'] = $h['title'];
            $p['desc'] = $h['desc'];
            $p['words'] = $h['words'];
            $p['lang'] = $h['lang'];
            $p['textHash'] = $h['textHash'];
            $p['simhash'] = $h['simhash'];
            $p['titlePx'] = $h['titlePx'];
            $p['h1'] = $h['h1'][0] ?? null;
            $p['js'] = !empty($h['js']);
            foreach ($h['hreflang'] as $a) {
                $p['alts'][] = $a;
            }
            foreach ((array) ($r['lh'] ?? []) as $a) {
                $p['alts'][] = $a;
            }
            foreach ($smAlts[$id] ?? [] as $a) {
                $p['alts'][] = $a;
            }
            $indexableish = !$p['noindex'] && $p['canonSelf'];
            $bytes = (int) ($r['b'] ?? 0);
            if ($bytes > 2097152 || !empty($r['bt'])) {
                $add('html_too_big', $id, $u, !empty($r['bt']) ? 'Over ' . audit_bytes_label(AUDIT_COUNT_BYTES) : audit_bytes_label($bytes));
            } elseif ($bytes > 512000) {
                $add('html_large', $id, $u, audit_bytes_label($bytes));
            }
            $tt = $r['ttfb'] ?? null;
            if ($tt !== null && $tt > 1800) {
                $add('ttfb_slow', $id, $u, number_format($tt / 1000, 2) . ' s');
            } elseif ($tt !== null && $tt > 800) {
                $add('ttfb_medium', $id, $u, number_format($tt / 1000, 2) . ' s');
            }
            // Soft 404: "not found" wording, or the same content as the site's 404 page.
            $probeMatch = false;
            if (!empty($probe['final']) && $probe['final'] !== $u && $u !== $state['home']) {
                if ($probe['hash'] && $h['textHash'] === $probe['hash']) {
                    $probeMatch = true;
                } elseif ($probe['simhash'] && $h['simhash'] && audit_hamming($probe['simhash'], $h['simhash']) <= 3) {
                    $probeMatch = true;
                }
            }
            if ($p['js']) {
                $probeMatch = false; // every page of a JavaScript app has the same (empty) HTML
            }
            if ($ok200) {
                $js['of']++;
                $trust['html']++;
                $trust['author'] += !empty($h['author']) ? 1 : 0;
                $trust['date'] += !empty($h['date']) ? 1 : 0;
                $trust['sameAs'] += !empty($h['sameAs']) ? 1 : 0;
                $trust['org'] += array_filter((array) ($h['sd']['types'] ?? []), fn($t) => (bool) preg_match('/Organization|Business|Store|Corporation|Clinic|Dentist|Restaurant|Hotel/', (string) $t)) ? 1 : 0;
                foreach ((array) ($h['trk'] ?? []) as $t) {
                    $trk[$t] = ($trk[$t] ?? 0) + 1;
                    $trkPages[$t][$id] = true;
                }
                if ($p['js']) {
                    $js['pages']++;
                    $js['fw'] ??= $h['js']['fw'];
                    $js['home'] = $js['home'] || $u === $state['home'];
                    if (count($js['samples']) < 5) {
                        $js['samples'][] = $u;
                    }
                    $add('js_rendered', $id, $u, $h['js']['why'] . ($h['js']['fw'] ? ' (' . $h['js']['fw'] . ')' : ''));
                }
            }
            if ($ok200 && ($probeMatch || $h['soft404Text'])) {
                $add('soft_404', $id, $u, $probeMatch ? 'Same content as the site\'s "page not found" response' : 'Title or H1 says the page was not found: ' . mb_substr((string) ($h['title'] ?? $h['h1'][0] ?? ''), 0, 80));
                $p['soft404'] = true;
            }
            if ($ok200 && $indexableish && empty($p['soft404'])) {
                if ($h['title'] === null || $h['title'] === '') {
                    $add('title_missing', $id, $u, $h['titleCount'] ? 'The title tag is empty' : 'No title tag');
                } else {
                    $len = mb_strlen($h['title']);
                    if ($len < 10) {
                        $add('title_short', $id, $u, $len . ' characters: "' . $h['title'] . '"');
                    }
                    if ($h['titlePx'] > 600) {
                        $add('title_long', $id, $u, $h['titlePx'] . ' px, ' . $len . ' characters');
                    }
                }
                if ($h['titleCount'] > 1) {
                    $add('title_multiple', $id, $u, $h['titleCount'] . ' title tags');
                }
                if ($h['desc'] === null || $h['desc'] === '') {
                    $add('desc_missing', $id, $u, $h['descCount'] ? 'The description is empty' : '');
                } else {
                    $dl = mb_strlen($h['desc']);
                    if ($dl < 70) {
                        $add('desc_short', $id, $u, $dl . ' characters');
                    }
                    if ($h['descPx'] > 920) {
                        $add('desc_long', $id, $u, $h['descPx'] . ' px, ' . $dl . ' characters');
                    }
                }
                if ($h['descCount'] > 1) {
                    $add('desc_multiple', $id, $u, $h['descCount'] . ' description tags');
                }
                $og = (array) ($h['og'] ?? []);
                $noTags = array_values(array_filter(['og:title', 'og:image', 'twitter:card'], fn($k) => empty($og[$k])));
                if ($noTags) {
                    $add('social_tags', $id, $u, 'Missing: ' . implode(', ', $noTags));
                }
                // The content of a JavaScript-built page is not in its HTML, so its headings and text are not judged.
                if ($p['js']) {
                    $h['h1Count'] = 1;
                    $h['words'] = 200;
                }
                if ($h['h1Count'] === 0) {
                    $add('h1_missing', $id, $u, $h['h1Empty'] ? 'The H1 is empty' : '');
                } elseif ($h['h1Count'] > 1) {
                    $add('h1_multiple', $id, $u, $h['h1Count'] . ' H1s');
                }
                if ($h['words'] < 200) {
                    $add('thin_content', $id, $u, $h['words'] . ' words of main content');
                }
            }
            if ($ok200) {
                if ($h['metaRefresh']) {
                    $add('meta_refresh', $id, $u, 'After ' . $h['metaRefresh']['delay'] . ' s to ' . ($h['metaRefresh']['url'] ?? 'the same page'));
                }
                if ($h['viewport'] === null) {
                    $add('viewport_missing', $id, $u);
                } else {
                    $vp = strtolower(str_replace(' ', '', $h['viewport']));
                    $why = [];
                    if (!str_contains($vp, 'width=device-width')) {
                        $why[] = 'no width=device-width';
                    }
                    if (preg_match('/user-scalable=(no|0)/', $vp)) {
                        $why[] = 'user-scalable=no';
                    }
                    if (preg_match('/maximum-scale=([\d.]+)/', $vp, $m) && (float) $m[1] < 2) {
                        $why[] = 'maximum-scale=' . $m[1];
                    }
                    if ($why) {
                        $add('viewport_bad', $id, $u, implode(', ', $why));
                    }
                }
                if ($h['lang'] === null) {
                    $add('lang_missing', $id, $u);
                }
                if ($h['mixed']) {
                    $mx = $h['mixed'];
                    $smp = $mx['samples'][0] ?? '';
                    if ($mx['active']) {
                        $add('mixed_active', $id, $u, $mx['active'] . ' resource(s), e.g. ' . $smp);
                    }
                    if ($mx['passive']) {
                        $add('mixed_passive', $id, $u, $mx['passive'] . ' image/media URL(s)' . ($mx['active'] ? '' : ', e.g. ' . $smp));
                    }
                    if ($mx['forms']) {
                        $add('mixed_form', $id, $u, $mx['forms'] . ' form(s)');
                    }
                }
                if (!empty($r['httpl'])) {
                    $add('links_http', $id, $u, $r['httpl'] . ' link(s) to http://');
                }
                if ($h['imgNoAlt'] > 0) {
                    $add('img_alt', $id, $u, $h['imgNoAlt'] . ' of ' . $h['imgs'] . ' images' . ($h['imgNoAltSamples'] ? ', e.g. ' . $h['imgNoAltSamples'][0] : ''));
                }
                if ($h['imgNoDim'] > 0) {
                    $add('img_dims', $id, $u, $h['imgNoDim'] . ' of ' . $h['imgs'] . ' images');
                }
                if (!empty($r['nf'])) {
                    $add('nofollow_internal', $id, $u, $r['nf'] . ' link(s)');
                }
                if (!empty($r['ea'])) {
                    $add('empty_anchor', $id, $u, $r['ea'] . ' link(s)');
                }
                if (!empty($r['trk'])) {
                    $add('tracking_params', $id, $u, $r['trk'] . ' link(s)');
                }
                if (!$p['ol'] && empty($r['olx']) && !$p['js']) {
                    $add('no_outlinks', $id, $u);
                }
                if ($sd = $h['sd']) {
                    if ($sd['errors']) {
                        $add('sd_invalid', $id, $u, implode(' ', array_slice($sd['errors'], 0, 2)));
                    }
                    $req = [];
                    $rec = [];
                    foreach ($sd['items'] as $it) {
                        if ($it['missing']) {
                            $req[] = $it['type'] . ': ' . implode(', ', $it['missing']);
                        }
                        if ($it['recommended']) {
                            $rec[] = $it['type'] . ': ' . implode(', ', array_slice($it['recommended'], 0, 5));
                        }
                    }
                    if ($req) {
                        $add('sd_missing_required', $id, $u, implode('; ', array_slice($req, 0, 3)));
                    }
                    if ($rec) {
                        $add('sd_missing_recommended', $id, $u, implode('; ', array_slice($rec, 0, 3)));
                    }
                    if ($sd['retired']) {
                        $add('sd_retired', $id, $u, implode(', ', array_column($sd['retired'], 'type')));
                    }
                    $p['sdTypes'] = $sd['types'];
                }
            }
        }
        $P[$id] = $p;
    }
    if ($fh) {
        fclose($fh);
    }

    /* ---------- Page states ---------- */
    $stateOf = function (array $p): string {
        if ($p['rb'] || $p['rbg']) {
            return 'blocked';
        }
        if ($p['redir']) {
            return 'redirect';
        }
        if ($p['st'] === null || $p['st'] === 0 || $p['st'] >= 400 || ($p['st'] >= 300 && $p['st'] < 400)) {
            return 'error';
        }
        if ($p['noindex']) {
            return 'noindex';
        }
        if (!$p['canonSelf']) {
            return 'noncanonical';
        }
        if (!empty($p['soft404'])) {
            return 'error';
        }
        return 'ok';
    };
    foreach ($P as $id => &$p) {
        $p['state'] = $stateOf($p);
    }
    unset($p);
    $homeId = $map[$state['home']] ?? ($given ? -1 : 0);

    /* ---------- Links: inlinks, broken links, links to redirects, click depth ---------- */
    $inl = [];
    foreach ($P as $id => $p) {
        if (!$p['ol']) {
            continue;
        }
        $broken = [];
        $redir = [];
        foreach ($p['ol'] as $tid) {
            $inl[$tid] = ($inl[$tid] ?? 0) + 1;
            $t = $P[$tid] ?? null;
            if ($t === null) {
                continue;
            }
            if ($t['redir']) {
                if ($t['fid'] !== null && $t['fid'] !== $id) {
                    $inl[$t['fid']] = ($inl[$t['fid']] ?? 0) + 1;
                }
                $fst = $t['fst'];
                if ($t['loop']) {
                    $broken[] = $t['u'] . ' (redirect loop)';
                } elseif ($fst !== null && ($fst === 0 || $fst >= 400)) {
                    $broken[] = $t['u'] . ' (redirects to ' . ($fst ?: 'an error') . ')';
                } else {
                    $redir[] = $t['u'];
                }
            } elseif (!$t['rb'] && ($t['st'] === 0 || $t['st'] >= 400)) {
                $broken[] = $t['u'] . ' (' . ($t['st'] ?: 'no response') . ')';
            }
        }
        if ($broken) {
            $add('broken_links', $id, $p['u'], count($broken) . ': ' . implode(', ', array_slice($broken, 0, 3)) . (count($broken) > 3 ? ', ...' : ''));
        }
        if ($redir) {
            $add('links_to_redirect', $id, $p['u'], count($redir) . ': ' . implode(', ', array_slice($redir, 0, 3)) . (count($redir) > 3 ? ', ...' : ''));
        }
    }
    // Click depth: breadth-first from the homepage over crawled links (redirects pass through).
    $depth = $given ? [] : [$homeId => 0];
    $frontier = $given ? [] : [$homeId];
    while ($frontier) {
        $nextF = [];
        foreach ($frontier as $id) {
            $p = $P[$id] ?? null;
            if ($p === null) {
                continue;
            }
            $targets = $p['ol'];
            if ($p['redir'] && $p['fid'] !== null) {
                if (!isset($depth[$p['fid']])) {
                    $depth[$p['fid']] = $depth[$id];
                    $nextF[] = $p['fid'];
                }
                continue;
            }
            foreach ($targets as $tid) {
                if (!isset($depth[$tid])) {
                    $depth[$tid] = $depth[$id] + 1;
                    $nextF[] = $tid;
                }
            }
        }
        $frontier = $nextF;
    }

    /* ---------- Canonical targets ---------- */
    foreach ($P as $id => $p) {
        if ($p['canon'] === null || $p['canonSelf'] || $p['state'] === 'redirect' || $p['state'] === 'error' || $p['rb']) {
            continue;
        }
        $c = $p['canon'];
        $add('canonicalised', $id, $p['u'], 'Canonical: ' . $c);
        if (!audit_in_site($state, $c)) {
            $add('canonical_external', $id, $p['u'], $c);
            continue;
        }
        $tid = $map[$c] ?? null;
        $t = $tid !== null ? ($P[$tid] ?? null) : null;
        if ($t === null) {
            continue; // target not crawled
        }
        switch ($t['state']) {
            case 'error':
                $add('canonical_to_error', $id, $p['u'], $c . ' answers ' . ($t['st'] ?: 'no response'));
                break;
            case 'redirect':
                $add('canonical_to_redirect', $id, $p['u'], $c . ' redirects');
                break;
            case 'noindex':
                $add('canonical_to_noindex', $id, $p['u'], $c . ' is noindex');
                break;
            case 'blocked':
                $add('canonical_to_blocked', $id, $p['u'], $c . ': ' . ($t['rbg'] ?? 'blocked'));
                break;
            case 'noncanonical':
                $add('canonical_chain', $id, $p['u'], $c . ' names ' . $t['canon']);
                break;
        }
    }

    /* ---------- Duplicates among indexable pages ---------- */
    $byTitle = [];
    $byDesc = [];
    $byH1 = [];
    $byHash = [];
    $sims = [];
    foreach ($P as $id => $p) {
        if ($p['state'] !== 'ok' || !$p['html']) {
            continue;
        }
        if ($p['title'] !== null && $p['title'] !== '') {
            $byTitle[mb_strtolower($p['title'])][] = $id;
        }
        if (!empty($p['desc'])) {
            $byDesc[mb_strtolower($p['desc'])][] = $id;
        }
        if (!empty($p['h1'])) {
            $byH1[mb_strtolower($p['h1'])][] = $id;
        }
        if (!empty($p['textHash']) && $p['words'] >= 20) {
            $byHash[$p['textHash']][] = $id;
        }
        if (!empty($p['simhash'])) {
            $sims[$id] = $p['simhash'];
        }
    }
    foreach ([['title_duplicate', $byTitle, 'title'], ['desc_duplicate', $byDesc, 'desc'], ['h1_duplicate', $byH1, 'h1']] as [$k, $groups, $field]) {
        foreach ($groups as $text => $ids) {
            if (count($ids) < 2) {
                continue;
            }
            foreach ($ids as $id) {
                $add($k, $id, $P[$id]['u'], 'Shared by ' . count($ids) . ' pages: "' . mb_substr((string) $P[$id][$field], 0, 90) . '"');
            }
        }
    }
    $exactPair = [];
    foreach ($byHash as $ids) {
        if (count($ids) < 2) {
            continue;
        }
        foreach ($ids as $id) {
            $other = $ids[0] === $id ? $ids[1] : $ids[0];
            $add('dup_exact', $id, $P[$id]['u'], count($ids) . ' identical pages, e.g. ' . $P[$other]['u']);
            $exactPair[$id] = true;
        }
    }
    foreach (audit_near_duplicates($sims) as $id => [$other, $dist, $size]) {
        if (isset($exactPair[$id]) && isset($exactPair[$other])) {
            continue;
        }
        $add('dup_near', $id, $P[$id]['u'], 'Similar to ' . $P[$other]['u'] . ' (' . $dist . ' of 64 bits differ' . ($size > 2 ? ', ' . $size . ' similar pages' : '') . ')');
    }

    /* ---------- hreflang graph ---------- */
    $hp = [];
    $hasAlts = false;
    foreach ($P as $id => $p) {
        $hp[$id] = ['url' => $p['u'], 'state' => $p['state'], 'lang' => $p['lang'], 'alts' => $p['alts']];
        $hasAlts = $hasAlts || (bool) $p['alts'];
    }
    $hreflang = ['sets' => 0, 'unchecked' => 0];
    if ($hasAlts) {
        $hr = audit_hreflang_analyze($hp, $map, $https);
        foreach ($hr['issues'] as $k => $inst) {
            foreach ($inst as [$id, $detail]) {
                $add($k, $id, $P[$id]['u'], $detail);
            }
        }
        $hreflang = ['sets' => $hr['sets'], 'unchecked' => $hr['unchecked']];
    }
    unset($hp);

    /* ---------- Sitemaps: reconciliation both ways ---------- */
    $smFiles = $state['sitemaps']['files'] ?? [];
    $hasSitemap = (bool) array_filter($smFiles, fn($f) => in_array($f['kind'], ['urlset', 'index'], true) && $f['status'] === 200);
    $smNotChecked = 0;
    foreach ($list as $id => $row) {
        if (!($row[3] & AUDIT_F_SITEMAP)) {
            continue;
        }
        $p = $P[$id] ?? null;
        if ($p === null) {
            $smNotChecked++;
            continue;
        }
        if ($p['rb'] || $p['rbg']) {
            $add('sm_blocked', $id, $p['u'], (string) ($p['rbg'] ?? $p['rbs'] ?? 'blocked'));
        } elseif ($p['redir']) {
            $add('sm_redirect', $id, $p['u'], 'Redirects to ' . ($P[$p['fid']]['u'] ?? 'n/a'));
        } elseif ($p['state'] === 'error') {
            $add('sm_error', $id, $p['u'], !empty($p['soft404']) ? 'Soft 404' : ($p['st'] ? 'HTTP ' . $p['st'] : ($p['err'] ?: 'No response')));
        } elseif ($p['state'] === 'noindex') {
            $add('sm_noindex', $id, $p['u']);
        } elseif ($p['state'] === 'noncanonical') {
            $add('sm_noncanonical', $id, $p['u'], 'Canonical: ' . $p['canon']);
        }
    }
    if ($hasSitemap && !$given) {
        foreach ($P as $id => $p) {
            if ($p['state'] === 'ok' && $p['html'] && !$p['sm']) {
                $add('not_in_sitemap', $id, $p['u']);
            }
        }
    }

    /* ---------- Orphans and deep pages ---------- */
    $gsc = audit_read_file($dir . '/gsc_pages.json', null);
    $gscClicks = [];
    foreach ((array) ($gsc['rows'] ?? []) as $row) {
        // Search Console also reports tracking variants (?utm_source=chatgpt.com): fold them into the clean URL.
        $nu = audit_crawl_url((string) $row[0]);
        if ($nu !== null && audit_in_site($state, $nu)) {
            $prev = $gscClicks[$nu] ?? [0, 0];
            $gscClicks[$nu] = [$prev[0] + (int) $row[1], $prev[1] + (int) $row[2]];
        }
    }
    $complete = empty($state['crawl']['limitHit']) && empty($state['crawl']['abort']);
    foreach ($P as $id => $p) {
        if ($p['state'] !== 'ok' || $id === $homeId || $given) {
            continue;
        }
        $inGsc = $gscClicks[$p['u']] ?? null;
        if (($inl[$id] ?? 0) === 0 && ($p['sm'] || $inGsc)) {
            $add('orphan', $id, $p['u'], $p['sm'] ? 'In the sitemap, no internal links' : 'In Search Console (' . $inGsc[1] . ' impressions), no internal links');
        }
        $d = $depth[$id] ?? null;
        if ($d !== null && $d > 4) {
            $add('deep_pages', $id, $p['u'], $d . ' clicks from the homepage');
        }
    }
    if ($complete && !$given) {
        foreach ($gscClicks as $gu => [$clicks, $impr]) {
            if (!isset($map[$gu])) {
                $add('orphan', null, $gu, 'In Search Console (' . $impr . ' impressions) but not linked from any crawled page');
            }
        }
    }

    /* ---------- Site-wide checks ---------- */
    $vars = $state['variants'] ?? [];
    $home = $state['home'];
    $homeHost = (string) (audit_url_parts($home)['host'] ?? '');
    $httpsReach = false;
    foreach ($vars as $v) {
        if (str_starts_with($v['url'], 'https://')) {
            if ($v['status'] > 0 && $v['error'] === '') {
                $httpsReach = true;
            }
            if (preg_match('/TLS|certificate/i', $v['error'])) {
                $add('tls_error', -1, $v['url'], $v['error']);
            }
        }
    }
    if (!$https) {
        $add('no_https', -1, $home, $httpsReach ? 'HTTPS answers but the site redirects to or stays on HTTP' : 'HTTPS does not answer');
    }
    $okVariants = [];
    foreach ($vars as $v) {
        $first = $v['codes'][0] ?? 0;
        if (str_starts_with($v['url'], 'http://') && $https) {
            if ($v['hops'] === 0 && $v['status'] >= 200 && $v['status'] < 300) {
                $add('http_no_redirect', -1, $v['url'], 'Answers ' . $v['status'] . ' without redirecting');
            } elseif (in_array($first, [302, 303, 307], true)) {
                $add('http_temp_redirect', -1, $v['url'], $first . ' to ' . $v['final']);
            }
        }
        if (str_starts_with($v['url'], 'https://') && $v['hops'] === 0 && $v['status'] >= 200 && $v['status'] < 300) {
            $okVariants[] = $v['url'];
        }
        $vHost = (string) (audit_url_parts($v['url'])['host'] ?? '');
        if (str_starts_with($v['url'], ($https ? 'https://' : 'http://')) && $vHost !== $homeHost && in_array($first, [302, 303, 307], true)) {
            $add('www_temp', -1, $v['url'], $first . ' to ' . $v['final']);
        }
        if ($v['hops'] >= 2) {
            $add('home_chain', -1, $v['url'], $v['hops'] . ' hops to ' . $v['final']);
        }
    }
    if (count($okVariants) >= 2) {
        $add('www_both', -1, $okVariants[0], implode(' and ', $okVariants) . ' both answer 200');
    }
    if ($https) {
        foreach ($vars as $v) {
            if ($v['final'] === $home || audit_url_norm($v['final']) === $home) {
                if (empty($v['hsts']) && str_starts_with($v['url'], 'https://')) {
                    $add('hsts_missing', -1, $home);
                }
                break;
            }
        }
    }
    $rob = $state['robots'][$state['origin']] ?? null;
    if ($rob) {
        $ru = $state['origin'] . '/robots.txt';
        if ($rob['mode'] === 'disallow_all') {
            $add('robots_unreachable', -1, $ru, $rob['status'] ? 'HTTP ' . $rob['status'] : ($rob['error'] ?: 'No response'));
        } elseif ($rob['mode'] === 'allow_all' && (int) $rob['status'] === 404) {
            $add('robots_missing', -1, $ru, 'HTTP 404');
        }
        if (!empty($rob['noindexLines'])) {
            $add('robots_noindex', -1, $ru, $rob['noindexLines'] . ' noindex line(s)');
        }
        if (!empty($rob['tooBig'])) {
            $add('robots_too_big', -1, $ru, audit_bytes_label((int) $rob['bytes']));
        }
    }
    if (!empty($probe['status']) && $probe['status'] >= 200 && $probe['status'] < 300) {
        $add('site_soft404', -1, $probe['url'], $probe['final'] !== $probe['url'] ? 'Redirected to ' . $probe['final'] . ', which answers 200' : 'Answered 200');
    }
    $realFiles = array_values(array_filter($smFiles, fn($f) => $f['kind'] !== 'absent'));
    if (!$hasSitemap) {
        $add('sitemap_missing', -1, $state['origin'] . '/sitemap.xml', $realFiles ? 'No sitemap could be read' : 'Not in robots.txt and not at /sitemap.xml');
    } elseif (empty($state['sitemaps']['inRobots'])) {
        $add('sitemap_not_in_robots', -1, $state['origin'] . '/robots.txt');
    }
    foreach ($realFiles as $f) {
        if (!empty($f['tooBig'])) {
            $add('sitemap_too_big', -1, $f['url'], $f['urls'] . ' URLs, ' . audit_bytes_label((int) $f['bytes']));
        }
        $errs = array_values(array_filter($f['errors'], fn($e) => !str_contains($e, '50,000') && !str_contains($e, '50 MB')));
        if ($errs) {
            $add('sitemap_error', -1, $f['url'], implode(' ', array_slice($errs, 0, 2)));
        }
        if ($f['lastmodBad'] || $f['lastmodFuture']) {
            $add('sitemap_lastmod', -1, $f['url'], trim(($f['lastmodBad'] ? $f['lastmodBad'] . ' invalid' : '') . ($f['lastmodFuture'] ? ' ' . $f['lastmodFuture'] . ' in the future' : '')) . ', e.g. "' . ($f['lastmodSamples'][0] ?? '') . '"');
        }
        if ($f['foreign']) {
            $add('sitemap_foreign', -1, $f['url'], $f['foreign'] . ' URL(s), e.g. ' . ($f['foreignSamples'][0] ?? ''));
        }
        foreach ((array) ($f['warnings'] ?? []) as $w) {
            $add('sitemap_redirect', -1, $f['url'], $w);
        }
    }
    foreach ((array) ($state['crawl']['qvHit'] ?? []) as $path => $n) {
        $add('param_variants', null, $path, 'More than 25 query-string variants found; extra variants were not crawled');
    }
    if (!empty($state['crawl']['limitHit'])) {
        $add('crawl_limit', -1, $home, $state['crawl']['notCrawled'] . ' queued URLs were not crawled (limit ' . $state['settings']['maxPages'] . ')');
    }

    /* ---------- Image sample ---------- */
    $images = audit_read_file($dir . '/images.json', []);
    $imgStats = ['checked' => 0, 'broken' => 0, 'large' => 0];
    foreach ($images as $iu => $v) {
        if (count($v) < 2) {
            continue;
        }
        [$pid, $ist, $len] = $v + [null, null, null];
        $imgStats['checked']++;
        $pu = $P[$pid]['u'] ?? '';
        if ($ist !== null && ($ist === 404 || $ist === 410 || $ist >= 500)) {
            $imgStats['broken']++;
            $add('img_broken', $pid, $pu, $iu . ' (' . $ist . ')');
        } elseif ($len !== null && $len > 1048576) {
            $imgStats['large']++;
            $add('img_large', $pid, $pu, $iu . ' (' . audit_bytes_label((int) $len) . ')');
        } elseif ($len !== null && $len > 204800) {
            $add('img_heavy', $pid, $pu, $iu . ' (' . audit_bytes_label((int) $len) . ')');
        }
    }

    /* ---------- Tracking tags: pages without the tag the rest of the website uses ---------- */
    arsort($trk);
    foreach (['Google Tag Manager', 'Google Analytics 4'] as $kind) {
        foreach ($trk as $t => $n) {
            if (str_starts_with((string) $t, $kind) && $n >= 3 && $n >= 0.6 * $js['of'] && $n < $js['of']) {
                foreach ($P as $id => $p) {
                    if ($p['html'] && $p['st'] === 200 && !$p['redir'] && !isset($trkPages[$t][$id])) {
                        $add('tracking_missing', $id, $p['u'], 'Without ' . $t . ', which is on ' . $n . ' other pages');
                    }
                }
                break 2;
            }
        }
    }
    unset($trkPages);
    $state['trackers'] = array_map(fn($t, $n) => ['name' => (string) $t, 'pages' => $n], array_keys($trk), $trk);
    $state['trust'] = $trust;
    $state['js'] = $js['pages'] > 0 ? $js : null;
    if ($isList) {
        // Only the listed pages are judged: website-wide findings belong to a full audit.
        $iss = array_filter($iss, fn($inst) => $inst[0][0] !== -1);
    }
    $ls = audit_link_scores($P);

    /* ---------- Page table, PageSpeed sample, URL Inspection queue ---------- */
    $rows = [];
    $tpl = [];
    $statusCounts = ['2xx' => 0, '3xx' => 0, '4xx' => 0, '5xx' => 0, 'blocked' => 0, 'failed' => 0];
    $indexable = 0;
    $depthHist = [];
    foreach ($P as $id => $p) {
        $cls = $p['rb'] ? 'blocked' : ($p['redir'] ? '3xx' : ($p['st'] === 0 ? 'failed' : (intdiv((int) $p['st'], 100) . 'xx')));
        if (isset($statusCounts[$cls])) {
            $statusCounts[$cls]++;
        }
        if ($p['state'] === 'ok' && $p['html']) {
            $indexable++;
            $k = audit_template_key($p['u']);
            $tpl[$k][] = $id;
        }
        $d = $depth[$id] ?? null;
        if ($d !== null && $p['state'] === 'ok') {
            $depthHist[min($d, 10)] = ($depthHist[min($d, 10)] ?? 0) + 1;
        }
        $rows[$id] = [
            'id' => $id, 'url' => $p['u'], 'status' => $p['rb'] ? null : $p['st'], 'cls' => $cls, 'state' => $p['state'], 'indexable' => $p['state'] === 'ok' && $p['html'],
            'title' => $p['title'], 'titlePx' => $p['titlePx'] ?? null, 'words' => $p['words'], 'depth' => $d, 'inlinks' => $inl[$id] ?? 0, 'ttfb' => $p['ttfb'], 'bytes' => $p['b'] ?: null,
            'ct' => $p['ct'], 'sitemap' => $p['sm'], 'canonical' => $p['canon'], 'final' => $p['redir'] ? ($P[$p['fid']]['u'] ?? null) : null, 'off' => $p['off'],
            'clicks' => $gscClicks[$p['u']][0] ?? null, 'impr' => $gscClicks[$p['u']][1] ?? null,
            'desc' => isset($p['desc']) ? mb_substr((string) $p['desc'], 0, 320) : null, 'h1' => $p['h1'] ?? null, 'ls' => $ls[$id] ?? null, 'js' => !empty($p['js']),
        ];
    }
    ksort($depthHist);
    audit_write_file($dir . '/issues_base.json', $iss);
    audit_write_file($dir . '/pages_base.json', array_values($rows));

    // PageSpeed sample: homepage, then the most-linked page of each template (largest templates first).
    uasort($tpl, fn($a, $b) => count($b) <=> count($a));
    $sample = $given && !isset($map[$home]) ? [] : [$home];
    foreach ($tpl as $k => $ids) {
        usort($ids, fn($a, $b) => ($inl[$b] ?? 0) <=> ($inl[$a] ?? 0));
        $u = $P[$ids[0]]['u'];
        if (!in_array($u, $sample, true)) {
            $sample[] = $u;
        }
    }
    $state['speed']['sample'] = array_slice($sample, 0, max(1, (int) $state['settings']['psiLimit']));
    $state['speed']['templates'] = array_map(fn($ids) => count($ids), array_slice($tpl, 0, 30, true));

    // URL Inspection queue (research A4 order): top landing pages, sitemap URLs without impressions,
    // canonical mismatches and duplicates, then the best-linked indexable pages.
    $cap = (int) $state['settings']['inspectLimit'];
    $q = [];
    $push = function (string $u, string $why) use (&$q) {
        if (!isset($q[$u])) {
            $q[$u] = $why;
        }
    };
    $top = $gscClicks;
    uasort($top, fn($a, $b) => $b[0] <=> $a[0] ?: $b[1] <=> $a[1]);
    foreach (array_slice(array_keys($top), 0, (int) ceil($cap * 0.4)) as $u) {
        $push($u, 'Top landing page');
    }
    foreach ($P as $id => $p) {
        if ($p['sm'] && $p['state'] === 'ok' && !isset($gscClicks[$p['u']]) && $gsc !== null) {
            $push($p['u'], 'In the sitemap, no impressions');
        }
        if (count($q) >= $cap * 0.7) {
            break;
        }
    }
    foreach (['canonicalised', 'dup_exact', 'dup_near', 'canonical_missing'] as $k) {
        foreach ($iss[$k] ?? [] as $inst) {
            if ($inst[0] !== null && $inst[0] >= 0 && ($P[$inst[0]]['state'] ?? '') !== 'error') {
                $push($inst[1], $k === 'canonicalised' ? 'Declares another canonical' : ($k === 'canonical_missing' ? 'No canonical' : 'Duplicate content'));
            }
        }
    }
    foreach (array_keys($top) as $u) {
        $push($u, 'Landing page');
    }
    $byInl = array_keys(array_filter($P, fn($p) => $p['state'] === 'ok' && $p['html']));
    usort($byInl, fn($a, $b) => ($inl[$b] ?? 0) <=> ($inl[$a] ?? 0));
    foreach ($byInl as $id) {
        $push($P[$id]['u'], 'Well-linked page');
        if (count($q) >= $cap) {
            break;
        }
    }
    $qq = [];
    foreach (array_slice($q, 0, $cap, true) as $u => $why) {
        $qq[] = [$u, $why];
    }
    $state['inspect']['queue'] = $qq;

    $state['stats'] = [
        'records' => count($P), 'known' => count($list), 'status' => $statusCounts, 'indexable' => $indexable, 'depth' => $depthHist ? array_map(fn($d) => $depthHist[$d] ?? 0, range(0, max(array_keys($depthHist)))) : [],
        'sitemapUrls' => (int) ($state['sitemaps']['urlCount'] ?? 0), 'sitemapNotChecked' => $smNotChecked + (int) ($state['sitemaps']['overCap'] ?? 0), 'sitemapFiles' => count(array_filter($realFiles, fn($f) => $f['kind'] !== 'redirect')),
        'hreflangPages' => $hreflang['sets'], 'hreflangUnchecked' => $hreflang['unchecked'], 'images' => $imgStats, 'gscPages' => count($gscClicks),
        'avgTtfb' => ($tt = array_filter(array_map(fn($p) => $p['html'] && $p['st'] === 200 ? $p['ttfb'] : null, $P), fn($v) => $v !== null)) ? (int) round(array_sum($tt) / count($tt)) : null,
    ];
    $state['phase'] = 'insights';
}
