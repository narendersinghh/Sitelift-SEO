<?php
declare(strict_types=1);

/*
 * Site audit crawler phases. Each phase works until $deadline and saves its progress, so a run
 * continues across many short requests (browser steps or the hourly scheduler).
 *
 * Run folder (module_dir('audit', siteId)/<runId>/):
 *   state.json   phase, counters, robots records, homepage variants, sitemap list, settings snapshot
 *   urls.json    every known URL: [url, depth, fromId, flags]; the index is the URL id
 *   queue.json   {q: link queue (BFS), qs: sitemap-only queue, retry: ids to retry first}
 *   pages.ndjson one JSON line of extracted facts per crawled URL (no HTML is stored)
 *   images.json  image sample {url: [pageId, status, bytes, contentType]}
 *   smalt.json   hreflang alternates found in sitemaps {id: [[code, href]]}
 */

const AUDIT_F_LINK = 1;      // discovered through a link (or the homepage)
const AUDIT_F_SITEMAP = 2;   // listed in a sitemap
const AUDIT_F_DONE = 4;      // a record was written
const AUDIT_F_QUEUED = 8;
const AUDIT_MAX_PAUSES = 5;  // pauses in a row the server may ask for before the crawl ends
const AUDIT_F_SKIPPED = 16;  // excluded by patterns or depth: known but not crawled

/* ------------------------------- Run files ------------------------------- */

function audit_read_file(string $path, $default)
{
    if (!is_file($path)) {
        return $default;
    }
    $d = json_decode((string) file_get_contents($path), true);
    return $d === null ? $default : $d;
}

function audit_write_file(string $path, $data): void
{
    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
    file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
    rename($tmp, $path);
}

/** URL table: ['list' => [[url, depth, from, flags]], 'map' => [url => id]]. */
function audit_urls_load(string $dir): array
{
    $list = audit_read_file($dir . '/urls.json', []);
    $map = [];
    foreach ($list as $i => $row) {
        $map[$row[0]] = $i;
    }
    return ['list' => $list, 'map' => $map];
}

function audit_urls_save(string $dir, array $urls): void
{
    audit_write_file($dir . '/urls.json', $urls['list']);
}

/** Add a URL (or update its flags); returns the id. */
function audit_url_add(array &$urls, string $url, int $depth, int $from, int $flags): int
{
    if (isset($urls['map'][$url])) {
        $id = $urls['map'][$url];
        $urls['list'][$id][3] |= $flags;
        if ($depth < $urls['list'][$id][1]) {
            $urls['list'][$id][1] = $depth;
        }
        return $id;
    }
    $id = count($urls['list']);
    $urls['list'][] = [$url, $depth, $from, $flags];
    $urls['map'][$url] = $id;
    return $id;
}

function audit_queue_load(string $dir): array
{
    return audit_read_file($dir . '/queue.json', ['q' => [], 'qs' => [], 'retry' => []]) + ['q' => [], 'qs' => [], 'retry' => []];
}

function audit_queue_save(string $dir, array $q): void
{
    audit_write_file($dir . '/queue.json', ['q' => array_values($q['q']), 'qs' => array_values($q['qs']), 'retry' => array_values($q['retry'])]);
}

/** Append crawl records to pages.ndjson. */
function audit_append_records(string $dir, array $records): void
{
    if (!$records) {
        return;
    }
    audit_append_side($dir, $records);
    $out = '';
    foreach ($records as $r) {
        $out .= json_encode($r, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
    }
    file_put_contents($dir . '/pages.ndjson', $out, FILE_APPEND | LOCK_EX);
}

/** Robots record for an origin, fetched once per run (cached in state). */
function audit_robots_get(array &$state, string $origin): array
{
    if (!isset($state['robots'][$origin])) {
        $state['robots'][$origin] = audit_robots_fetch($origin);
    }
    return $state['robots'][$origin];
}

/** Is the URL inside the site (same host ignoring www, same port)? */
function audit_in_site(array $state, string $url): bool
{
    return audit_site_key($url) === $state['siteKey'];
}

/** Include / exclude patterns from settings. Home is always allowed. */
function audit_allowed_by_patterns(array $settings, string $url): bool
{
    $pq = audit_path_query($url);
    foreach ((array) ($settings['exclude'] ?? []) as $p) {
        if (audit_pattern_match((string) $p, $pq)) {
            return false;
        }
    }
    $inc = array_values(array_filter((array) ($settings['include'] ?? []), fn($p) => trim((string) $p) !== ''));
    if (!$inc || $pq === '/') {
        return true;
    }
    foreach ($inc as $p) {
        if (audit_pattern_match((string) $p, $pq)) {
            return true;
        }
    }
    return false;
}

/** Parse "Link:" headers into canonicals and hreflang alternates. */
function audit_link_header(array $values, string $base): array
{
    $out = ['canonical' => [], 'hreflang' => []];
    foreach ($values as $v) {
        if (!preg_match_all('/<([^>]*)>((?:\s*;\s*[a-z*]+\s*=\s*(?:"[^"]*"|[^;,]*))*)/i', $v, $m, PREG_SET_ORDER)) {
            continue;
        }
        foreach ($m as $l) {
            $params = [];
            if (preg_match_all('/;\s*([a-z*]+)\s*=\s*(?:"([^"]*)"|([^;,]*))/i', $l[2], $pm, PREG_SET_ORDER)) {
                foreach ($pm as $p) {
                    $params[strtolower($p[1])] = trim($p[2] !== '' ? $p[2] : ($p[3] ?? ''));
                }
            }
            $rel = $params['rel'] ?? '';
            $abs = audit_url_resolve($base, trim($l[1]));
            if (audit_rel_has($rel, 'canonical')) {
                $out['canonical'][] = $abs;
            } elseif (audit_rel_has($rel, 'alternate') && isset($params['hreflang'])) {
                $out['hreflang'][] = [$params['hreflang'], $abs, 'header', !preg_match('~^https?://~i', trim($l[1]))];
            }
        }
    }
    return $out;
}

/* --------------------------------- Init --------------------------------- */

/** Host (with port) from the website's domain field. */
function audit_site_host(array $site): string
{
    $d = strtolower(trim((string) ($site['domain'] ?? '')));
    $d = (string) preg_replace('~^[a-z]+://~', '', $d);
    $d = explode('/', $d)[0];
    $d = explode('?', $d)[0];
    return rtrim($d, '.');
}

function audit_phase_init(array &$state, array $site, float $deadline): void
{
    $host = audit_site_host($site);
    if ($host === '' || !preg_match('/^[a-z0-9.\-]+(:\d+)?$/', $host)) {
        audit_fail($state, 'The website has no valid domain. Set it in Websites first.');
        return;
    }
    $bare = preg_replace('/^www\./', '', $host);
    $hostOnly = explode(':', $host)[0];
    $simple = filter_var($hostOnly, FILTER_VALIDATE_IP) || $hostOnly === 'localhost' || strpos($host, ':') !== false;
    $variants = $simple ? ['https://' . $host . '/', 'http://' . $host . '/'] : ['https://' . $host . '/', 'https://' . ($host === $bare ? 'www.' . $bare : $bare) . '/', 'http://' . $host . '/', 'http://' . ($host === $bare ? 'www.' . $bare : $bare) . '/'];
    $out = [];
    foreach ($variants as $v) {
        $r = audit_fetch_one($v, ['accept' => 'html', 'keep' => 4096, 'count' => 65536, 'timeout' => 15], 10);
        $codes = array_column($r['chain'], 1);
        $out[] = [
            'url' => $v, 'status' => $r['status'], 'final' => $r['final'], 'hops' => max(0, count($r['chain']) - 1),
            'codes' => $codes, 'temp' => (bool) array_intersect($codes, [302, 303, 307]), 'error' => $r['error'],
            'hsts' => isset($r['headers']['strict-transport-security']),
        ];
    }
    $state['variants'] = $out;
    $home = null;
    foreach ([true, false] as $wantOk) {
        foreach ($out as $v) {
            if ($home === null && $v['status'] > 0 && $v['error'] === '' && (!$wantOk || ($v['status'] >= 200 && $v['status'] < 300))) {
                $home = $v['final'];
            }
        }
    }
    if ($home === null) {
        $first = $out[0];
        audit_fail($state, 'Could not reach ' . $host . ': ' . ($first['error'] ?: 'HTTP ' . $first['status']) . '.');
        return;
    }
    $home = audit_url_norm($home) ?? $home;
    $state['home'] = $home;
    $state['origin'] = audit_origin($home);
    $state['siteKey'] = audit_site_key($home);
    $state['https'] = str_starts_with($home, 'https://');
    $state['givenHost'] = $host;

    // robots.txt for the main origin. 5xx / network errors: wait and retry, then treat the site as disallowed.
    $rob = audit_robots_fetch($state['origin']);
    if ($rob['mode'] === 'disallow_all' && ($state['robotsAttempts'] ?? 0) < 2) {
        $state['robotsAttempts'] = ($state['robotsAttempts'] ?? 0) + 1;
        $state['pausedUntil'] = time() + 120;
        $state['note'] = 'robots.txt answered ' . ($rob['status'] ?: 'no response') . '. Retrying in 2 minutes, as RFC 9309 asks.';
        return;
    }
    $state['robots'][$state['origin']] = $rob;
    $delay = max((float) ($state['settings']['crawlDelay'] ?? 0), $state['settings']['respectRobots'] ? (float) ($rob['self']['delay'] ?? 0) : 0);
    $state['crawl']['delay'] = min(30.0, $delay);
    if ($delay > 30) {
        $state['notes'][] = 'robots.txt asks for a crawl-delay of ' . $delay . ' s; the audit uses 30 s.';
    }

    // A made-up URL shows whether missing pages answer 404 (and gives the 404 template fingerprint).
    $probeUrl = $state['origin'] . '/sitelift-audit-' . bin2hex(random_bytes(4)) . '-missing-page';
    $pr = audit_fetch_one($probeUrl, ['accept' => 'html'], 5);
    $probe = ['url' => $probeUrl, 'status' => $pr['status'], 'final' => $pr['final'], 'hash' => null, 'simhash' => null];
    if ($pr['body'] !== '') {
        $pf = audit_extract($pr['body'], $pr['final'], $pr['headers'], ['key' => $state['siteKey']]);
        $probe['hash'] = $pf['textHash'];
        $probe['simhash'] = $pf['simhash'];
    }
    $state['probe404'] = $probe;

    $dir = $state['dir'];
    $urls = ['list' => [], 'map' => []];
    if (audit_is_list($state)) {
        // A list audit crawls exactly the pasted URLs: no sitemap, no following of links.
        // The website may answer on another host than the one it was added with: those URLs are checked on the final host.
        $ids = [];
        $given = audit_site_key('https://' . $state['givenHost'] . '/');
        foreach (audit_read_file($dir . '/list.json', []) as $u) {
            $abs = audit_crawl_url($u[0] === '/' ? $state['origin'] . $u : (string) $u);
            if ($abs !== null && !audit_in_site($state, $abs) && audit_site_key($abs) === $given) {
                $abs = audit_crawl_url($state['origin'] . audit_path_query($abs));
            }
            if ($abs !== null && audit_in_site($state, $abs) && !isset($urls['map'][$abs])) {
                $ids[] = audit_url_add($urls, $abs, 0, -1, AUDIT_F_LINK | AUDIT_F_QUEUED);
            }
        }
        if (!$ids) {
            audit_fail($state, 'None of the URLs in the list belongs to ' . audit_origin($home) . ', the address this website answers on. Start the audit again with URLs of that address.');
            return;
        }
        audit_urls_save($dir, $urls);
        audit_queue_save($dir, ['q' => $ids, 'qs' => [], 'retry' => []]);
        $state['sitemaps'] = ['queue' => [], 'files' => [], 'urlCount' => 0, 'overCap' => 0, 'inRobots' => count($rob['sitemaps']) > 0];
        $state['phase'] = 'crawl';
        return;
    }

    // Seed the crawl with the homepage and the sitemap queue. A sitemap audit checks only the sitemap's URLs.
    $only = ($state['mode'] ?? 'site') === 'sitemap';
    $q = $only ? [] : [audit_url_add($urls, $home, 0, -1, AUDIT_F_LINK | AUDIT_F_QUEUED)];
    audit_urls_save($dir, $urls);
    audit_queue_save($dir, ['q' => $q, 'qs' => [], 'retry' => []]);
    $sm = [];
    if ($only && ($state['sitemapUrl'] ?? '') !== '') {
        $abs = audit_url_resolve($state['origin'] . '/', $state['sitemapUrl']) ?? $state['sitemapUrl'];
        $state['sitemaps'] = ['queue' => [['url' => $abs, 'source' => 'given']], 'files' => [], 'urlCount' => 0, 'overCap' => 0, 'inRobots' => count($rob['sitemaps']) > 0];
        $state['phase'] = 'sitemaps';
        return;
    }
    foreach ($rob['sitemaps'] as $s) {
        $abs = audit_url_resolve($state['origin'] . '/', $s);
        if ($abs !== null) {
            $sm[$abs] = ['url' => $abs, 'source' => 'robots'];
        }
    }
    $def = $state['origin'] . '/sitemap.xml';
    if (!isset($sm[$def])) {
        $sm[$def] = ['url' => $def, 'source' => 'default'];
    }
    $state['sitemaps'] = ['queue' => array_values($sm), 'files' => [], 'urlCount' => 0, 'overCap' => 0, 'inRobots' => count($rob['sitemaps']) > 0];
    $state['phase'] = 'sitemaps';
}

/* ------------------------------- Sitemaps ------------------------------- */

/** W3C datetime (the formats sitemaps.org allows for lastmod). */
function audit_w3c_date(string $s): bool
{
    return (bool) preg_match('/^\d{4}(-\d{2}(-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+\-]\d{2}:\d{2}))?)?)?$/', trim($s));
}

function audit_phase_sitemaps(array &$state, float $deadline): void
{
    $dir = $state['dir'];
    $urls = audit_urls_load($dir);
    $queue = audit_queue_load($dir);
    $alts = audit_read_file($dir . '/smalt.json', []);
    $cap = audit_url_cap($state['settings']);
    $sm = &$state['sitemaps'];
    $sm += ['seen' => []]; // every sitemap URL already read, by requested and by final URL
    $first = true; // at least one sitemap per step, so short steps still make progress
    while ($sm['queue'] && ($first || microtime(true) < $deadline - 10)) {
        $first = false;
        $item = array_shift($sm['queue']);
        if (isset($sm['seen'][$item['url']])) {
            continue; // already read under this URL, or as the target of a redirect
        }
        if (count($sm['files']) >= 500) {
            $sm['skippedFiles'] = ($sm['skippedFiles'] ?? 0) + 1;
            continue;
        }
        $file = audit_sitemap_read($state, $item, $urls, $queue, $alts, $cap);
        $sm['seen'][$item['url']] = true;
        $sm['seen'][$file['url']] = true;
        if (!empty($file['final'])) {
            $sm['seen'][$file['final']] = true;
        }
        if (!empty($file['drop'])) {
            // A guessed location (/sitemap.xml) that only redirects to a sitemap that is read anyway: not listed.
            continue;
        }
        foreach ($file['children'] as $child) {
            if (!isset($sm['seen'][$child]) && !in_array($child, array_column($sm['queue'], 'url'), true)) {
                $sm['queue'][] = ['url' => $child, 'source' => 'index', 'parent' => $file['url']];
            }
        }
        unset($file['children']);
        $sm['files'][] = $file;
        // /sitemap_index.xml is a common location when /sitemap.xml does not exist.
        if ($item['source'] === 'default' && $file['status'] === 404 && !$state['sitemaps']['inRobots'] && empty($sm['triedIndex'])) {
            $sm['triedIndex'] = true;
            $sm['queue'][] = ['url' => $state['origin'] . '/sitemap_index.xml', 'source' => 'default'];
        }
    }
    unset($sm);
    audit_urls_save($dir, $urls);
    audit_queue_save($dir, $queue);
    audit_write_file($dir . '/smalt.json', $alts);
    if (!$state['sitemaps']['queue']) {
        $state['phase'] = 'crawl';
        if (($state['mode'] ?? 'site') === 'sitemap' && !$queue['qs'] && !$queue['q']) {
            audit_fail($state, audit_no_sitemap_reason($state));
        }
    }
}

/** Why a sitemap audit has nothing to check. */
function audit_no_sitemap_reason(array $state): string
{
    $files = array_values(array_filter($state['sitemaps']['files'], fn($f) => $f['kind'] !== 'absent'));
    $read = array_filter($files, fn($f) => in_array($f['kind'], ['urlset', 'index'], true));
    if ($read) {
        if ($state['sitemaps']['urlCount'] > 0) {
            return 'The page filters in the settings skip every URL of the sitemap.';
        }
        $other = array_values(array_filter(array_map(fn($f) => (string) (audit_url_parts((string) ($f['foreignSamples'][0] ?? ''))['host'] ?? ''), $read)))[0] ?? '';
        return 'The sitemap lists no pages of this website' . ($other !== '' ? ', only of ' . $other : '') . '.';
    }
    $given = ($state['sitemapUrl'] ?? '') !== '';
    $why = $files ? ' ' . $files[0]['url'] . ': ' . rtrim($files[0]['errors'][0] ?? 'it could not be read', '.') . '.' : '';
    return ($given ? 'This sitemap could not be read.' : 'No sitemap was found in robots.txt or at /sitemap.xml.') . $why . ' Enter another sitemap address, or audit the whole website instead';
}

/** Max known URLs for a run (keeps memory and files bounded). */
function audit_url_cap(array $settings): int
{
    return (int) min(100000, max(5000, (int) $settings['maxPages'] * 6));
}

/** Download one sitemap to a temp file, then stream-parse it with XMLReader. */
function audit_sitemap_read(array &$state, array $item, array &$urls, array &$queue, array &$alts, int $cap): array
{
    $url = $item['url'];
    $file = ['url' => $url, 'source' => $item['source'], 'parent' => $item['parent'] ?? null, 'status' => 0, 'kind' => 'error', 'urls' => 0, 'sitemaps' => 0, 'bytes' => 0, 'gz' => false,
        'errors' => [], 'warnings' => [], 'lastmodBad' => 0, 'lastmodFuture' => 0, 'lastmodSamples' => [], 'foreign' => 0, 'foreignSamples' => [], 'children' => [], 'blocked' => false];
    // Sitemaps on the site respect robots.txt like any other crawl request.
    if (audit_in_site($state, $url) && $state['settings']['respectRobots']) {
        [$ok] = audit_robots_check(audit_robots_get($state, audit_origin($url)), $url, 'self');
        if (!$ok) {
            $file['blocked'] = true;
            $file['errors'][] = 'Blocked by robots.txt for the SiteliftSEO crawler.';
            return $file;
        }
    }
    // Declared sitemaps (robots.txt, a sitemap index, Search Console) are the site's own statements; the
    // "default" ones are locations the audit guesses. A guess that redirects is normal and not reported.
    $declared = $item['source'] !== 'default';
    $sm = $state['sitemaps'];
    $known = fn(string $u) => isset($sm['seen'][$u]) || in_array($u, array_column($sm['queue'], 'url'), true);
    $tmp = tempnam(sys_get_temp_dir(), 'slsm');
    $fh = fopen($tmp, 'w+b');
    $res = ['status' => 0, 'error' => '', 'final' => $url];
    $cur = $url;
    for ($hop = 0; $hop <= 5; $hop++) {
        if ($cur !== $url && $known($cur)) {
            // Redirects to a sitemap that is (or will be) read on its own: do not download it twice.
            $res['final'] = $cur;
            $res['dup'] = true;
            break;
        }
        ftruncate($fh, 0);
        rewind($fh);
        $h = audit_curl($cur, ['accept' => 'xml', 'sink' => $fh, 'count' => 52428800 + 1, 'timeout' => 40]);
        if (is_string($h)) {
            $res = ['status' => 0, 'error' => $h, 'final' => $cur];
            break;
        }
        [$ch, $r] = $h;
        curl_exec($ch);
        audit_curl_finish($ch, $r);
        curl_close($ch);
        $res = ['status' => $r->status, 'error' => $r->error, 'final' => $cur, 'bytes' => $r->bytes, 'truncated' => $r->truncated];
        if ($r->status >= 300 && $r->status < 400 && $r->location) {
            $cur = $r->location;
            continue;
        }
        break;
    }
    fclose($fh);
    $file['status'] = $res['status'];
    $file['final'] = $res['final'];
    $redirectNote = 'The sitemap URL redirects to ' . $res['final'] . '. List the final URL instead.';
    try {
        if (!empty($res['dup'])) {
            if (!$declared) {
                $file['drop'] = true; // a guessed location that points at a sitemap read anyway: not listed at all
            } else {
                // Declared under a redirecting URL: report it once, count its URLs only under the final URL.
                $file['kind'] = 'redirect';
                $file['warnings'][] = $redirectNote;
            }
            return $file;
        }
        if ($res['status'] !== 200 || $res['error'] !== '') {
            if (!($item['source'] === 'default' && $res['status'] === 404)) {
                $file['errors'][] = $res['error'] !== '' ? $res['error'] : 'The sitemap answered HTTP ' . $res['status'] . '.';
            } else {
                $file['kind'] = 'absent';
            }
            return $file;
        }
        if ($res['final'] !== $url) {
            if ($declared) {
                $file['warnings'][] = $redirectNote;
            } else {
                // Guessed location found at its final URL: list it under that URL, without a warning.
                $file['url'] = $res['final'];
                $file['guessed'] = $url;
            }
        }
        $magic = (string) file_get_contents($tmp, false, null, 0, 2);
        $path = $tmp;
        if ($magic === "\x1f\x8b") {
            $file['gz'] = true;
            $path = 'compress.zlib://' . $tmp;
            // Uncompressed size check (sitemaps.org limit: 50 MB uncompressed).
            $gz = gzopen($tmp, 'rb');
            $size = 0;
            while ($gz && !gzeof($gz) && $size <= 52428800) {
                $size += strlen((string) gzread($gz, 1048576));
            }
            if ($gz) {
                gzclose($gz);
            }
            $file['bytes'] = $size;
        } else {
            $file['bytes'] = (int) ($res['bytes'] ?? filesize($tmp));
        }
        if ($file['bytes'] > 52428800 || !empty($res['truncated'])) {
            $file['errors'][] = 'Larger than 50 MB uncompressed (the sitemaps.org limit).';
            $file['tooBig'] = true;
        }
        $siteHost = (string) (audit_url_parts($res['final'])['host'] ?? '');
        $now = time() + 86400;
        $xr = new XMLReader();
        $prev = libxml_use_internal_errors(true);
        if (!@$xr->open($path, null, LIBXML_NONET | LIBXML_COMPACT)) {
            $file['errors'][] = 'The file could not be opened as XML.';
            libxml_use_internal_errors($prev);
            return $file;
        }
        $root = null;
        $inUrl = false;
        $loc = null;
        $lastmod = null;
        $urlAlts = [];
        while (@$xr->read()) {
            if ($xr->nodeType !== XMLReader::ELEMENT && $xr->nodeType !== XMLReader::END_ELEMENT) {
                continue;
            }
            $name = $xr->localName;
            if ($root === null && $xr->nodeType === XMLReader::ELEMENT) {
                $root = $name;
                if (!in_array($root, ['urlset', 'sitemapindex'], true)) {
                    $file['errors'][] = 'Not a sitemap: the root element is <' . $root . '>.';
                    break;
                }
                $file['kind'] = $root === 'urlset' ? 'urlset' : 'index';
                continue;
            }
            if ($xr->nodeType === XMLReader::ELEMENT && ($name === 'url' || $name === 'sitemap') && $xr->depth === 1) {
                $inUrl = true;
                $loc = null;
                $lastmod = null;
                $urlAlts = [];
                if ($xr->isEmptyElement) {
                    $inUrl = false;
                }
                continue;
            }
            if ($inUrl && $xr->nodeType === XMLReader::ELEMENT) {
                if ($name === 'loc' && $xr->depth === 2) {
                    $loc = trim($xr->readString());
                } elseif ($name === 'lastmod' && $xr->depth === 2) {
                    $lastmod = trim($xr->readString());
                } elseif ($name === 'link' && $xr->namespaceURI === 'http://www.w3.org/1999/xhtml' && strtolower((string) $xr->getAttribute('rel')) === 'alternate') {
                    $urlAlts[] = [(string) $xr->getAttribute('hreflang'), audit_url_norm(trim((string) $xr->getAttribute('href'))), 'sitemap', false];
                }
                continue;
            }
            if ($inUrl && $xr->nodeType === XMLReader::END_ELEMENT && ($name === 'url' || $name === 'sitemap') && $xr->depth === 1) {
                $inUrl = false;
                if ($lastmod !== null && $lastmod !== '') {
                    if (!audit_w3c_date($lastmod)) {
                        $file['lastmodBad']++;
                        if (count($file['lastmodSamples']) < 3) {
                            $file['lastmodSamples'][] = $lastmod;
                        }
                    } elseif (($t = strtotime($lastmod)) !== false && $t > $now) {
                        $file['lastmodFuture']++;
                        if (count($file['lastmodSamples']) < 3) {
                            $file['lastmodSamples'][] = $lastmod;
                        }
                    }
                }
                $norm = $loc !== null && $loc !== '' ? audit_url_norm($loc) : null;
                if ($norm === null) {
                    continue;
                }
                if ($name === 'sitemap') {
                    $file['sitemaps']++;
                    $file['children'][] = $norm;
                    continue;
                }
                $file['urls']++;
                if ((string) (audit_url_parts($norm)['host'] ?? '') !== $siteHost) {
                    $file['foreign']++;
                    if (count($file['foreignSamples']) < 3) {
                        $file['foreignSamples'][] = $norm;
                    }
                }
                if (!audit_in_site($state, $norm)) {
                    continue;
                }
                // Same form as crawled links: no tracking parameters, nothing under Cloudflare's /cdn-cgi/.
                $norm = audit_crawl_url($norm);
                if ($norm === null) {
                    continue;
                }
                $state['sitemaps']['urlCount']++;
                if (!isset($urls['map'][$norm]) && count($urls['list']) >= $cap) {
                    $state['sitemaps']['overCap']++;
                    continue;
                }
                $known = isset($urls['map'][$norm]);
                $id = audit_url_add($urls, $norm, 1, -1, AUDIT_F_SITEMAP);
                if (!$known && audit_allowed_by_patterns($state['settings'], $norm)) {
                    $urls['list'][$id][3] |= AUDIT_F_QUEUED;
                    $queue['qs'][] = $id;
                }
                if ($urlAlts && count($alts) < 20000) {
                    $alts[$id] = array_slice($urlAlts, 0, 100);
                }
            }
        }
        foreach (libxml_get_errors() as $e) {
            if ($e->level >= LIBXML_ERR_ERROR) {
                $file['errors'][] = 'XML error on line ' . $e->line . ': ' . trim($e->message) . '.';
                break;
            }
        }
        libxml_clear_errors();
        libxml_use_internal_errors($prev);
        $xr->close();
        if ($file['urls'] > 50000 || $file['sitemaps'] > 50000) {
            $file['errors'][] = 'Lists more than 50,000 entries (the sitemaps.org limit).';
            $file['tooBig'] = true;
        }
        if ($file['kind'] !== 'error' && !$file['errors'] && $file['urls'] === 0 && $file['sitemaps'] === 0) {
            $file['errors'][] = 'The sitemap is empty.';
        }
    } finally {
        @unlink($tmp);
    }
    return $file;
}

/* --------------------------------- Crawl --------------------------------- */

function audit_phase_crawl(array &$state, float $deadline): void
{
    $dir = $state['dir'];
    $settings = $state['settings'];
    $urls = audit_urls_load($dir);
    $queue = audit_queue_load($dir);
    $images = audit_read_file($dir . '/images.json', []);
    $c = &$state['crawl'];
    $c += ['fetched' => 0, 'records' => 0, 'errRow' => 0, 'pauses' => 0, 'slow' => false, 'retries' => [], 'qv' => []];
    $maxPages = (int) $settings['maxPages'];
    $maxDepth = (int) $settings['maxDepth'];
    $cap = audit_url_cap($settings);
    $delay = (float) ($c['delay'] ?? 0);
    $conc = $delay > 0 || $c['slow'] ? 1 : max(1, min(4, (int) $settings['concurrency']));
    $interval = $delay > 0 ? $delay : ($c['slow'] ? 2.0 : 0.3);
    $site = ['key' => $state['siteKey'], 'https' => $state['https'], 'extract' => (array) ($settings['extract'] ?? [])];
    $mh = curl_multi_init();
    $active = [];   // (int) handle => [ch, r, job]
    $records = [];
    $lastStart = 0.0;
    $stop = false;  // stop starting new requests (pause / error streak / time)
    $paused = false;

    $next = function () use (&$queue, &$urls): ?int {
        foreach (['retry', 'q', 'qs'] as $k) {
            while ($queue[$k]) {
                $id = array_shift($queue[$k]);
                if (!($urls['list'][$id][3] & AUDIT_F_DONE)) {
                    return $id;
                }
            }
        }
        return null;
    };
    $start = function (array $job) use (&$active, $mh, &$records, &$state, &$urls) {
        $h = audit_curl($job['url'], ['accept' => 'html']);
        if (is_string($h)) {
            // Unsafe or unresolvable hop: record it as a fetch failure.
            $records[] = audit_record_final($state, $urls, $job, null, $h);
            return;
        }
        curl_multi_add_handle($mh, $h[0]);
        $active[(int) spl_object_id($h[0])] = [$h[0], $h[1], $job];
    };

    // Store the URL table, queue, images and counts so far; the requests in flight go back to the front of the queue.
    $save = function () use (&$active, &$urls, &$queue, &$images, &$state, &$c, $dir) {
        $ids = array_map(fn($a) => $a[2]['id'], array_values($active));
        audit_urls_save($dir, $urls);
        audit_queue_save($dir, ['retry' => array_merge($ids, $queue['retry'])] + $queue);
        audit_write_file($dir . '/images.json', $images);
        $c['fetched'] -= count($ids);
        audit_state_save($state);
        $c['fetched'] += count($ids);
    };

    while (true) {
        $now = microtime(true);
        $left = $deadline - $now;
        // Start new requests while there is time, capacity and budget.
        while (!$stop && count($active) < $conc && $left > 3 && ($c['fetched'] + count($active)) < $maxPages && $now - $lastStart >= $interval) {
            $id = $next();
            if ($id === null) {
                break;
            }
            $url = $urls['list'][$id][0];
            $rob = audit_robots_get($state, audit_origin($url));
            [$okSelf, $ruleSelf] = audit_robots_check($rob, $url, 'self');
            [$okG, $ruleG] = audit_robots_check($rob, $url, 'google');
            if (!$okSelf && $settings['respectRobots']) {
                $records[] = ['id' => $id, 'u' => $url, 'd' => $urls['list'][$id][1], 'st' => null, 'rb' => true, 'rbs' => $ruleSelf, 'rbg' => $okG ? null : $ruleG];
                $urls['list'][$id][3] |= AUDIT_F_DONE;
                $c['records']++;
                continue;
            }
            $start(['id' => $id, 'url' => $url, 'hops' => [], 'depth' => $urls['list'][$id][1], 'rbg' => $okG ? null : $ruleG]);
            $c['fetched']++;
            $lastStart = $now = microtime(true);
        }
        if (!$active) {
            $more = $queue['retry'] || $queue['q'] || $queue['qs'];
            $wait = $interval - (microtime(true) - $lastStart);
            if (!$stop && $more && $wait > 0 && $c['fetched'] < $maxPages && $deadline - microtime(true) > 3 + $wait) {
                usleep((int) ($wait * 1e6) + 1000); // pacing between requests (crawl-delay or the default interval)
                continue;
            }
            break;
        }
        curl_multi_exec($mh, $running);
        curl_multi_select($mh, 0.2);
        while ($info = curl_multi_info_read($mh)) {
            $ch = $info['handle'];
            $key = (int) spl_object_id($ch);
            [$ch, $r, $job] = $active[$key];
            unset($active[$key]);
            curl_multi_remove_handle($mh, $ch);
            audit_curl_finish($ch, $r, (int) $info['result']);
            curl_close($ch);
            $st = $r->status;
            // Polite backoff: 429, or 503 with Retry-After, pauses the run and retries the URL later.
            if (($st === 429 || ($st === 503 && isset($r->headers['retry-after']))) && ($c['retries'][$job['id']] ?? 0) < 3) {
                $n = $c['retries'][$job['id']] = ($c['retries'][$job['id']] ?? 0) + 1;
                $wait = min(600, audit_retry_after($r->headers) ?? (int) (30 * 2 ** ($n - 1)));
                $state['pausedUntil'] = time() + max(5, $wait);
                $state['note'] = 'The server asked the crawler to slow down (HTTP ' . $st . '). Waiting ' . max(5, $wait) . ' s.';
                array_unshift($queue['retry'], $job['id']);
                $c['fetched']--;
                $c['slow'] = true;
                $c['pauses'] += $paused ? 0 : 1; // answers to requests sent together count once
                $paused = $stop = true;
                if ($c['pauses'] >= AUDIT_MAX_PAUSES) {
                    $c['abort'] = 'The server asked the crawler to slow down (HTTP ' . $st . ') ' . AUDIT_MAX_PAUSES . ' times in a row, so the crawl stopped early to avoid overloading it.';
                }
                continue;
            }
            $job['hops'][] = [$r->url, $st];
            if ($st >= 300 && $st < 400 && $r->location && count($job['hops']) <= 10) {
                $nextUrl = $r->location;
                $loop = in_array($nextUrl, array_column($job['hops'], 0), true);
                $off = !audit_in_site($state, $nextUrl);
                $blocked = false;
                if (!$loop && !$off && $settings['respectRobots']) {
                    [$blockedOk] = audit_robots_check(audit_robots_get($state, audit_origin($nextUrl)), $nextUrl, 'self');
                    $blocked = !$blockedOk;
                }
                if ($loop || $off || $blocked || count($job['hops']) === 10) {
                    $job['endNote'] = $loop ? 'loop' : ($off ? 'off' : ($blocked ? 'blocked' : 'toomany'));
                    $job['endUrl'] = $nextUrl;
                    $records = array_merge($records, audit_record_finish($state, $urls, $queue, $images, $job, $r, $site, $cap, $maxDepth));
                } else {
                    $job['url'] = $nextUrl;
                    $start($job);
                }
                continue;
            }
            $isErr = $st === 0 || $st === 429 || $st >= 500;
            $c['pauses'] = $isErr ? $c['pauses'] : 0;
            $c['errRow'] = $isErr ? $c['errRow'] + 1 : 0;
            if ($c['errRow'] >= 5 && !$c['slow']) {
                $c['slow'] = true;
                $conc = 1;
                $interval = max($interval, 2.0);
                $state['notes'][] = 'The server returned several errors in a row; the crawler slowed down to one request every 2 seconds.';
            }
            if ($c['errRow'] >= 25) {
                $c['abort'] = 'The server answered with errors 25 times in a row, so the crawl stopped early to avoid overloading it.';
                $stop = true;
            }
            $records = array_merge($records, audit_record_finish($state, $urls, $queue, $images, $job, $r, $site, $cap, $maxDepth));
        }
        if (count($records) >= 50) {
            audit_append_records($dir, $records);
            $records = [];
            $save(); // a step that is killed goes on from here, without reading these pages again
        }
        // Light progress file so the status endpoint can show live counts while this step runs.
        $progAt ??= microtime(true);
        if (microtime(true) - $progAt >= 3) {
            $progAt = microtime(true);
            if (is_file($dir . '/stop.flag') || is_file($dir . '/cancel.flag')) {
                $stop = true; // the user asked to stop: finish the requests in flight and hand over
            }
            audit_write_file($dir . '/progress.json', ['phase' => 'crawl', 'at' => time(), 'fetched' => $c['fetched'] - count($active),
                'queued' => count($queue['retry']) + count($queue['q']) + count($queue['qs']) + count($active), 'known' => count($urls['list'])]);
        }
        if (microtime(true) > $deadline) {
            break;
        }
    }
    // Requests still in flight at the deadline are dropped and retried first in the next step.
    foreach (array_reverse($active) as [$ch, $r, $job]) {
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        array_unshift($queue['retry'], $job['id']);
        $c['fetched']--;
    }
    $active = [];
    curl_multi_close($mh);
    audit_append_records($dir, $records);
    $remaining = count(array_filter(array_merge($queue['retry'], $queue['q'], $queue['qs']), fn($id) => !($urls['list'][$id][3] & AUDIT_F_DONE)));
    $c['queued'] = $remaining;
    $c['known'] = count($urls['list']);
    if (!empty($c['abort'])) {
        unset($state['pausedUntil'], $state['note']);
        if (!$c['records']) {
            audit_fail($state, $c['abort']);
        }
    }
    $save();
    $limit = $c['fetched'] >= $maxPages;
    if (!empty($c['abort']) || ($remaining === 0 && empty($state['pausedUntil'])) || ($limit && empty($queue['retry']))) {
        $c['limitHit'] = $limit && $remaining > 0;
        $c['notCrawled'] = $remaining;
        unset($c['retries'], $c['qv']);
        $state['phase'] = 'images';
    }
    unset($c);
}

/** Record for a URL that could not be requested at all (unsafe host, DNS). */
function audit_record_final(array &$state, array &$urls, array $job, ?stdClass $r, string $error): array
{
    $urls['list'][$job['id']][3] |= AUDIT_F_DONE;
    $state['crawl']['records']++;
    $rec = ['id' => $job['id'], 'u' => $urls['list'][$job['id']][0], 'd' => $job['depth'], 'st' => 0, 'err' => $error];
    if ($job['hops']) {
        $rec['st'] = $job['hops'][0][1];
        $rec['ch'] = array_merge($job['hops'], [[$job['url'], 0]]);
        $rec['fu'] = $job['url'];
        $rec['fst'] = 0;
    }
    return $rec;
}

/**
 * Build the record(s) for a finished job: the requested URL, plus the final URL's page when a
 * redirect chain ends on an uncrawled page of the site (so it is not downloaded twice).
 */
function audit_record_finish(array &$state, array &$urls, array &$queue, array &$images, array $job, stdClass $r, array $site, int $cap, int $maxDepth): array
{
    $id = $job['id'];
    $urls['list'][$id][3] |= AUDIT_F_DONE;
    $state['crawl']['records']++;
    $hops = $job['hops'];
    $rec = ['id' => $id, 'u' => $urls['list'][$id][0], 'd' => $job['depth'], 'st' => $hops[0][1]];
    if ($job['rbg'] ?? null) {
        $rec['rbg'] = $job['rbg'];
    }
    $out = [];
    $redirected = count($hops) > 1 || isset($job['endNote']);
    if ($redirected) {
        $rec['ch'] = $hops;
        $end = $job['endNote'] ?? null;
        if ($end !== null) {
            $rec['ch'][] = [$job['endUrl'], null];
            $rec['fu'] = $job['endUrl'];
            $rec['fst'] = null;
            $rec[$end] = true;
            if ($end === 'blocked') {
                $known = isset($urls['map'][$job['endUrl']]);
                $rec['fid'] = audit_url_add($urls, $job['endUrl'], $job['depth'], $id, AUDIT_F_LINK);
                if (!$known) {
                    // Queue it so it gets its own "blocked by robots.txt" record.
                    $urls['list'][$rec['fid']][3] |= AUDIT_F_QUEUED;
                    $queue['q'][] = $rec['fid'];
                }
            }
            return [$rec];
        }
        $rec['fu'] = $r->url;
        $rec['fst'] = $r->status;
    }
    if ($r->error !== '') {
        $rec['err'] = $r->error;
        if (!$redirected) {
            $rec['st'] = $r->status >= 200 && $r->status < 300 && $r->bytes > 0 ? $r->status : ($r->status ?: 0);
        }
    }
    // Headers of the final response
    $final = $redirected ? $r->url : $rec['u'];
    $page = ['ct' => $r->ct ?: strtolower(trim(explode(';', (string) ($r->headers['content-type'][0] ?? ''))[0])), 'b' => $r->bytes, 'ttfb' => $r->ttfb, 'tt' => $r->total];
    if ($r->truncated) {
        $page['bt'] = true;
    }
    if ($r->skipped && isset($r->headers['content-length'][0])) {
        $page['b'] = (int) $r->headers['content-length'][0]; // not downloaded (not HTML): size from the header
    }
    if (isset($r->headers['x-robots-tag'])) {
        $page['xr'] = array_slice($r->headers['x-robots-tag'], 0, 10);
    }
    if (isset($r->headers['link'])) {
        $lh = audit_link_header($r->headers['link'], $final);
        if ($lh['canonical']) {
            $page['lc'] = $lh['canonical'];
        }
        if ($lh['hreflang']) {
            $page['lh'] = $lh['hreflang'];
        }
    }
    $isHtml = $r->status >= 200 && $r->status < 300 && !$r->skipped && $r->body !== '' && ($page['ct'] === '' || str_contains($page['ct'], 'html'));
    // Which record gets the page facts?
    $target = &$rec;
    $extra = null;
    if ($redirected) {
        $rec['fid'] = audit_in_site($state, $final) ? audit_url_add($urls, $final, $job['depth'], $id, AUDIT_F_LINK) : null;
        if ($rec['fid'] === null) {
            unset($rec['fid']);
            return [$rec];
        }
        $fid = $rec['fid'];
        if ($urls['list'][$fid][3] & AUDIT_F_DONE) {
            return [$rec]; // already crawled on its own
        }
        $urls['list'][$fid][3] |= AUDIT_F_DONE;
        $state['crawl']['records']++;
        $extra = ['id' => $fid, 'u' => $final, 'd' => $job['depth'], 'st' => $r->status, 'via' => $id];
        if ($r->error !== '') {
            $extra['err'] = $r->error;
        }
        $rob = audit_robots_check(audit_robots_get($state, audit_origin($final)), $final, 'google');
        if (!$rob[0]) {
            $extra['rbg'] = $rob[1];
        }
        $target = &$extra;
    }
    $target += $page;
    if ($isHtml) {
        $facts = audit_extract($r->body, $final, $r->headers, $site);
        $links = $facts['links'];
        $text = $facts['text'];
        unset($facts['links'], $facts['text']);
        $target['html'] = $facts;
        $tid = $target['id'];
        $depth = $urls['list'][$tid][1];
        $ol = [];
        $follow = [];
        $all = [];
        $ext = $nf = $ea = $httpl = $trk = $olx = 0;
        foreach ($links as [$raw, $nofollow, $empty, $anchor, $pos, $img]) {
            $flags4 = ($nofollow ? AUDIT_LF_NOFOLLOW : 0) | ($img ? AUDIT_LF_IMAGE : 0) | ($empty ? AUDIT_LF_EMPTY : 0);
            if (!audit_in_site($state, $raw)) {
                $ext++;
                if (strlen($raw) <= 1000) {
                    $all[] = [$raw, $anchor, $pos, $flags4];
                }
                continue;
            }
            // Cloudflare-internal links (/cdn-cgi/l/email-protection that Cloudflare writes in place of
            // mailto: links, and similar) are not the site's pages: not crawled, checked or counted.
            $abs = audit_crawl_url($raw);
            if ($abs === null) {
                continue;
            }
            if ($nofollow) {
                $nf++;
            }
            if ($empty) {
                $ea++;
            }
            if ($site['https'] && str_starts_with($abs, 'http://')) {
                $httpl++;
            }
            if ($abs !== $raw) {
                // Tracking parameters removed: counted for the "tracking parameters on internal links" notice;
                // the crawl, the link graph and the page table use the clean URL.
                $trk++;
            }
            $lid = $urls['map'][$abs] ?? null;
            if ($lid === null) {
                if (count($urls['list']) >= $cap) {
                    $olx++;
                    continue;
                }
                $flags = AUDIT_F_LINK;
                $crawl = $depth + 1 <= $maxDepth && audit_allowed_by_patterns($state['settings'], $abs);
                $p = audit_url_parts($abs);
                if ($crawl && $p['query'] !== null && $p['query'] !== '') {
                    $k = $p['host'] . $p['path'];
                    $state['crawl']['qv'][$k] = ($state['crawl']['qv'][$k] ?? 0) + 1;
                    if ($state['crawl']['qv'][$k] > 25) {
                        $crawl = false;
                        $state['crawl']['qvHit'][$k] = $state['crawl']['qv'][$k];
                    }
                }
                $flags |= $crawl ? AUDIT_F_QUEUED : AUDIT_F_SKIPPED;
                $lid = audit_url_add($urls, $abs, $depth + 1, $tid, $flags);
                if ($crawl) {
                    $queue['q'][] = $lid;
                }
            } elseif (!($urls['list'][$lid][3] & (AUDIT_F_LINK))) {
                $urls['list'][$lid][3] |= AUDIT_F_LINK;
                if ($depth + 1 < $urls['list'][$lid][1]) {
                    $urls['list'][$lid][1] = $depth + 1;
                }
            }
            if ($lid !== $tid) {
                $ol[$lid] = true;
                $all[] = [$lid, $anchor, $pos, $flags4];
                if (!$nofollow) {
                    $follow[$lid] = true;
                }
            }
        }
        $target['ol'] = array_keys($ol);
        if ($nfOnly = array_keys(array_diff_key($ol, $follow))) {
            $target['oln'] = $nfOnly; // pages this page links to with nofollow only
        }
        $target['_l'] = audit_links_lines($tid, $all);
        if ($text !== '' && ($state['crawl']['texts'] ?? 0) < AUDIT_TEXT_PAGES) {
            $state['crawl']['texts'] = ($state['crawl']['texts'] ?? 0) + 1;
            $target['_t'] = $text;
        }
        foreach (['ext' => $ext, 'nf' => $nf, 'ea' => $ea, 'httpl' => $httpl, 'trk' => $trk, 'olx' => $olx] as $k => $v) {
            if ($v) {
                $target[$k] = $v;
            }
        }
        foreach ($facts['imgSample'] as $img) {
            if (count($images) >= 300) {
                break;
            }
            if (!isset($images[$img])) {
                $images[$img] = [$tid];
            }
        }
    }
    unset($target);
    return $extra ? [$rec, $extra] : [$rec];
}

/* ------------------------------ Image sample ------------------------------ */

/** HEAD (then a 1-byte range GET) on sampled images to read their size and status. */
function audit_phase_images(array &$state, float $deadline): void
{
    $dir = $state['dir'];
    $images = audit_read_file($dir . '/images.json', []);
    $todo = array_keys(array_filter($images, fn($v) => count($v) < 2));
    $mh = curl_multi_init();
    $active = [];
    $i = 0;
    $add = function (string $url, bool $range) use (&$active, $mh) {
        $h = audit_curl($url, $range ? ['accept' => 'any', 'keep' => 0, 'count' => 65536, 'headers' => ['Range: bytes=0-0'], 'timeout' => 10] : ['method' => 'HEAD', 'accept' => 'none', 'timeout' => 10]);
        if (is_string($h)) {
            return $h;
        }
        curl_multi_add_handle($mh, $h[0]);
        $active[(int) spl_object_id($h[0])] = [$h[0], $h[1], $url, $range];
        return null;
    };
    $t0 = microtime(true);
    while (($i < count($todo) || $active) && (microtime(true) < $deadline || microtime(true) - $t0 < 3)) {
        while (count($active) < 4 && $i < count($todo) && (microtime(true) < $deadline - 3 || $i === 0)) {
            $url = $todo[$i++];
            if (audit_in_site($state, $url) && $state['settings']['respectRobots']) {
                [$ok] = audit_robots_check(audit_robots_get($state, audit_origin($url)), $url, 'self');
                if (!$ok) {
                    $images[$url] = [$images[$url][0], null, null, 'blocked'];
                    continue;
                }
            }
            if (($err = $add($url, false)) !== null) {
                $images[$url] = [$images[$url][0], 0, null, $err];
            }
        }
        if (!$active) {
            break; // everything sampled, or no time left to start another request
        }
        curl_multi_exec($mh, $running);
        curl_multi_select($mh, 0.2);
        while ($info = curl_multi_info_read($mh)) {
            $key = (int) spl_object_id($info['handle']);
            [$ch, $r, $url, $range] = $active[$key];
            unset($active[$key]);
            curl_multi_remove_handle($mh, $ch);
            audit_curl_finish($ch, $r, (int) $info['result']);
            curl_close($ch);
            $len = isset($r->headers['content-length'][0]) ? (int) $r->headers['content-length'][0] : null;
            if ($range && preg_match('~/(\d+)\s*$~', (string) ($r->headers['content-range'][0] ?? ''), $m)) {
                $len = (int) $m[1];
            } elseif ($range && $r->status === 200) {
                $len = $r->truncated ? null : $r->bytes;
            }
            $status = $r->status === 206 ? 200 : $r->status;
            if (!$range && ($len === null || in_array($status, [0, 403, 405, 501], true)) && $r->error === '' && $status !== 404 && $status !== 410) {
                if ($add($url, true) === null) {
                    continue;
                }
            }
            $images[$url] = [$images[$url][0], $status, $len, strtolower(trim(explode(';', (string) ($r->headers['content-type'][0] ?? ''))[0]))];
        }
    }
    curl_multi_close($mh);
    audit_write_file($dir . '/images.json', $images);
    if ($i >= count($todo) && !$active) {
        $state['phase'] = 'extlinks';
    }
}
