<?php
declare(strict_types=1);

/*
 * All Pages: the project's sitemap URLs ("Submitted pages (Sitemap)" tab).
 *
 *   GET  /api/pages/sitemap?site=<websiteId>   the cached result (fetchedAt null when never read)
 *   POST /api/pages/sitemap {websiteId}        read the sitemaps again, store and return the result
 *
 * Discovery: robots.txt "Sitemap:" lines, the sitemaps Search Console knows (when Google is connected for
 * the project), then /sitemap.xml, /sitemap_index.xml and /wp-sitemap.xml. Sitemap indexes are expanded,
 * .xml.gz files are read, and plain-text sitemaps (one URL per line) are accepted. Only URLs on the
 * project's host (www and non-www are the same) are kept.
 *
 * Fetching uses the site audit's SSRF-safe fetcher (audit_curl: http(s) only, ports 80/443, public IPs
 * pinned with CURLOPT_RESOLVE, every redirect hop checked again). The only way to read a loopback test
 * site is the test-only environment variable SITELIFT_ALLOW_LOCAL_FETCH=1 (see audit_local_fetch), which
 * a request cannot set.
 *
 * The result is a file, data_dir()/modules/sitemaps/<websiteId>/latest.json, not part of the boot state.
 */

require_once __DIR__ . '/audit_fetch.php';

const PSM_MAX_FILES = 60;
const PSM_MAX_URLS = 50000;
const PSM_BUDGET = 25.0;           // seconds for one refresh
const PSM_MAX_FILE_BYTES = 52428800; // 50 MB uncompressed (sitemaps.org limit)

/** /api/pages/<r1> */
function pages_route(array $me, string $r1, string $method): void
{
    if ($r1 !== 'sitemap') {
        json_error(404, 'NOT_FOUND', 'Unknown pages endpoint.');
    }
    if ($method === 'GET') {
        $id = $_GET['site'] ?? '';
        $site = psm_site($me, is_string($id) ? $id : '');
        json_out(psm_cached((string) $site['id']));
    }
    if ($method === 'POST') {
        $id = body()['websiteId'] ?? '';
        $site = psm_site($me, is_string($id) ? $id : '');
        $sid = (string) $site['id'];
        // Reading a sitemap is harmless but costs time and outgoing requests: limit per user and per project.
        throttle('sitemap-user:' . ($me['id'] ?? ''), 30, 3600);
        throttle('sitemap-site:' . $sid, 6, 600);
        $lock = fopen(module_dir('sitemaps', $sid) . '/refresh.lock', 'c');
        if ($lock && !flock($lock, LOCK_EX | LOCK_NB)) {
            json_out(psm_cached($sid) + ['busy' => true]);
        }
        try {
            $res = psm_collect($site, microtime(true) + PSM_BUDGET);
            $res = psm_keep_old($res, psm_cached($sid));
            module_write('sitemaps', $sid, 'latest', $res);
        } finally {
            if ($lock) {
                flock($lock, LOCK_UN);
                fclose($lock);
            }
        }
        json_out($res);
    }
    json_error(405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
}

/** The project when $me may see it (research websites are not projects and have no All Pages screen). */
function psm_site(array $me, string $id): array
{
    if ($id === '' || !preg_match('/^[A-Za-z0-9_.:-]{1,80}$/', $id) || is_target_id($id)) {
        json_error(422, 'NO_SITE', 'A project id is required.');
    }
    return module_site($me, $id);
}

/** Did a read without URLs fail, as opposed to a website that has no sitemap (404) or an empty one? */
function psm_failed(array $res): bool
{
    return !$res['checked'] || $res['truncated'] || array_filter($res['checked'], fn($c) => !in_array($c['status'], [200, 404, 410], true)) || array_filter($res['sitemaps'], fn($s) => $s['status'] === 200 && isset($s['error']));
}

/** When nothing could be read this time (website down, timeout), keep the stored list and say so. */
function psm_keep_old(array $res, array $old): array
{
    if ($res['urls'] || empty($old['urls']) || $old['host'] !== $res['host'] || !psm_failed($res)) {
        return $res;
    }
    return ['errors' => array_merge($res['errors'], ['No URLs could be read this time, so the list of ' . substr((string) $old['fetchedAt'], 0, 10) . ' is kept.'])] + $old;
}

function psm_empty(): array
{
    return ['fetchedAt' => null, 'host' => '', 'sitemaps' => [], 'checked' => [], 'urls' => [], 'truncated' => false, 'errors' => [], 'gsc' => ['checked' => false]];
}

function psm_cached(string $siteId): array
{
    $d = module_read('sitemaps', $siteId, 'latest', null);
    return is_array($d) ? $d + psm_empty() : psm_empty();
}

/** Host of the project's domain field, lower case, with a port when one is given. */
function psm_project_host(array $site): string
{
    $d = strtolower(trim((string) ($site['domain'] ?? '')));
    $d = (string) preg_replace('~^[a-z]+://~', '', $d);
    $d = explode('/', explode('?', $d)[0])[0];
    return rtrim($d, '.');
}

/** "host[:port]" without "www." (www and non-www count as the same site). */
function psm_host_key(?array $parts): string
{
    if (!$parts) {
        return '';
    }
    return preg_replace('/^www\./', '', (string) $parts['host']) . ($parts['port'] !== null ? ':' . $parts['port'] : '');
}

/** Search Console property linked to the project when Google is connected for it, else null. */
function psm_gsc_property(array $site): ?string
{
    $id = (string) $site['id'];
    $c = (state_read('sitelift_gsc_connections') ?? [])[$id] ?? null;
    $u = is_array($c) && !empty($c['siteUrl']) && ($c['status'] ?? '') !== 'disconnected' ? (string) $c['siteUrl'] : (string) ($site['gscSiteUrl'] ?? '');
    if ($u === '' || !function_exists('cron_google_connected') || !cron_google_connected($id)) {
        return null;
    }
    return $u;
}

/** Sitemap URLs Search Console knows for the property: [list, error|null]. */
function psm_gsc_sitemaps(array $site, string $property): array
{
    google_use_site((string) $site['id']);
    try {
        [$st, $j] = google_api('GET', 'https://www.googleapis.com/webmasters/v3/sites/' . rawurlencode($property) . '/sitemaps', null, 15);
        if ($st !== 200) {
            return [[], google_error($st, $j, 'Google Search Console API')['message']];
        }
        $out = [];
        foreach ((array) ($j['sitemap'] ?? []) as $s) {
            if (is_array($s) && is_string($s['path'] ?? null) && preg_match('#^https?://#i', $s['path'])) {
                $out[] = $s['path'];
            }
        }
        return [array_values(array_unique($out)), null];
    } catch (Throwable $e) {
        return [[], $e->getMessage()];
    } finally {
        google_use_site(null);
    }
}

/**
 * Discover and read the project's sitemaps within the time budget.
 * Returns {fetchedAt, host, origin, sitemaps:[{url, source, status, kind, urls, error?}], checked:[{url, source, status, result}],
 *          urls:[{url, lastmod?, sitemap}], truncated, errors:[string], gsc:{checked, property?, count?, error?}}.
 */
function psm_collect(array $site, float $deadline): array
{
    $res = psm_empty();
    $res['fetchedAt'] = gmdate('c');
    $host = psm_project_host($site);
    $res['host'] = $host;
    if ($host === '' || !preg_match('/^[a-z0-9.\-]+(:\d+)?$/', $host)) {
        $res['errors'][] = 'The project has no valid domain. Set it in Projects first.';
        return $res;
    }
    $siteKey = psm_host_key(audit_url_parts('https://' . $host . '/'));

    // robots.txt: https first, http when https cannot be reached at all.
    $origin = 'https://' . $host;
    $robots = audit_fetch_one($origin . '/robots.txt', ['accept' => 'any', 'keep' => 512000, 'count' => 1048576, 'timeout' => 10], 5);
    if ($robots['status'] === 0) {
        $plain = audit_fetch_one('http://' . $host . '/robots.txt', ['accept' => 'any', 'keep' => 512000, 'count' => 1048576, 'timeout' => 10], 5);
        if ($plain['status'] > 0) {
            $origin = 'http://' . $host;
            $robots = $plain;
        }
    }
    // Sitemaps of a site that redirects to www (or https) live on the final origin.
    if ($robots['status'] > 0 && ($fp = audit_url_parts($robots['final'])) && psm_host_key($fp) === $siteKey) {
        $origin = $fp['scheme'] . '://' . $fp['host'] . ($fp['port'] !== null ? ':' . $fp['port'] : '');
    }
    $res['origin'] = $origin;
    $robotsOk = $robots['status'] >= 200 && $robots['status'] < 300 && $robots['error'] === '';
    $res['checked'][] = ['url' => $origin . '/robots.txt', 'source' => 'robots', 'status' => $robots['status'],
        'result' => $robotsOk ? 'read' : ($robots['error'] !== '' ? $robots['error'] : 'HTTP ' . $robots['status'])];

    $queue = [];
    $add = function (string $u, string $source, ?string $parent = null) use (&$queue, $origin) {
        $abs = audit_url_resolve($origin . '/', trim($u));
        $abs = $abs !== null ? audit_url_norm($abs) : null;
        if ($abs !== null && !isset($queue[$abs])) {
            $queue[$abs] = ['url' => $abs, 'source' => $source, 'parent' => $parent];
        }
    };
    if ($robotsOk) {
        foreach (audit_robots_parse($robots['body'])['sitemaps'] as $s) {
            $add($s, 'robots');
        }
    }
    $prop = psm_gsc_property($site);
    if ($prop !== null) {
        [$list, $err] = psm_gsc_sitemaps($site, $prop);
        $res['gsc'] = ['checked' => true, 'property' => $prop, 'count' => count($list)] + ($err ? ['error' => $err] : []);
        if ($err) {
            $res['errors'][] = 'Search Console sitemaps: ' . $err;
        }
        foreach ($list as $s) {
            $add($s, 'gsc');
        }
    }
    foreach (['/sitemap.xml', '/sitemap_index.xml', '/wp-sitemap.xml'] as $p) {
        $add($origin . $p, 'default');
    }

    $visited = [];
    $seen = [];
    $files = 0;
    $stopped = '';
    while ($queue) {
        $item = array_shift($queue);
        if (isset($visited[$item['url']])) {
            continue;
        }
        if (microtime(true) > $deadline - 1) {
            $stopped = 'time';
            break;
        }
        if ($files >= PSM_MAX_FILES) {
            $stopped = 'files';
            break;
        }
        $visited[$item['url']] = true;
        $f = psm_read_file($item['url'], $deadline, $siteKey, $seen, PSM_MAX_URLS - count($res['urls']));
        if ($f['final'] !== $item['url']) {
            $visited[$f['final']] = true;
        }
        $isDefaultMiss = $item['source'] === 'default' && isset($f['error']) && !$f['rows'] && !$f['childUrls'];
        $res['checked'][] = ['url' => $item['url'], 'source' => $item['source'], 'status' => $f['status'],
            'result' => $f['error'] ?? ($f['kind'] === 'index' ? 'sitemap index, ' . $f['children'] . ' sitemaps' : $f['urls'] . ' URLs')];
        if ($isDefaultMiss) {
            continue; // a common location that does not exist is not an error
        }
        if ($f['status'] > 0) {
            $files++;
        }
        $entry = ['url' => $item['url'], 'source' => $item['source'], 'status' => $f['status'], 'kind' => $f['kind'], 'urls' => $f['urls']];
        if ($item['parent']) {
            $entry['parent'] = $item['parent'];
        }
        if ($f['kind'] === 'index') {
            $entry['sitemaps'] = $f['children'];
        }
        if (isset($f['error'])) {
            $entry['error'] = $f['error'];
            $res['errors'][] = $item['url'] . ': ' . $f['error'];
        }
        $res['sitemaps'][] = $entry;
        foreach ($f['rows'] as $row) {
            $row['sitemap'] = $item['url'];
            $res['urls'][] = $row;
        }
        foreach ($f['childUrls'] as $c) {
            if (!isset($visited[$c])) {
                $add($c, 'index', $item['url']);
            }
        }
        if (!empty($f['capped'])) {
            $stopped = 'urls';
            break;
        }
    }
    if ($queue && $stopped === '') {
        $stopped = 'files';
    }
    if ($stopped !== '') {
        $res['truncated'] = true;
        $res['errors'][] = [
            'time' => 'Stopped after ' . (int) PSM_BUDGET . ' seconds; ' . count($queue) . ' sitemap files were not read.',
            'files' => 'Stopped after ' . PSM_MAX_FILES . ' sitemap files; ' . count($queue) . ' more were not read.',
            'urls' => 'Stopped at ' . number_format(PSM_MAX_URLS) . ' URLs.',
        ][$stopped];
    }
    return $res;
}

/**
 * Download one sitemap (following up to 5 checked redirects) into a temp file and parse it.
 * Returns {status, final, kind: urlset|index|text|not_sitemap|error, urls, children, rows, childUrls, capped, error?}.
 * $seen (normalised URL => true) de-duplicates URLs across files; at most $room new rows are added.
 */
function psm_read_file(string $url, float $deadline, string $siteKey, array &$seen, int $room): array
{
    $out = ['status' => 0, 'final' => $url, 'kind' => 'error', 'urls' => 0, 'children' => 0, 'rows' => [], 'childUrls' => [], 'capped' => false];
    $tmp = tempnam(sys_get_temp_dir(), 'slps');
    $fh = fopen($tmp, 'w+b');
    $cur = $url;
    $r = null;
    $err = '';
    try {
        for ($hop = 0; $hop <= 5; $hop++) {
            ftruncate($fh, 0);
            rewind($fh);
            $left = (int) max(3, min(20, floor($deadline - microtime(true))));
            $h = audit_curl($cur, ['accept' => 'xml', 'sink' => $fh, 'count' => PSM_MAX_FILE_BYTES + 1, 'timeout' => $left]);
            if (is_string($h)) {
                $err = $h;
                $r = null;
                break;
            }
            [$ch, $r] = $h;
            curl_exec($ch);
            audit_curl_finish($ch, $r);
            curl_close($ch);
            if ($r->status >= 300 && $r->status < 400 && $r->location) {
                if ($hop === 5) {
                    $err = 'Too many redirects';
                    break;
                }
                $cur = $r->location;
                continue;
            }
            break;
        }
        fclose($fh);
        $fh = null;
        $out['final'] = $cur;
        if ($r === null || $err !== '') {
            $out['error'] = $err !== '' ? $err : 'Could not be fetched';
            return $out;
        }
        $out['status'] = $r->status;
        if ($r->error !== '' || $r->status !== 200) {
            $out['error'] = $r->error !== '' ? $r->error : 'HTTP ' . $r->status;
            return $out;
        }
        $path = $tmp;
        if ((string) file_get_contents($tmp, false, null, 0, 2) === "\x1f\x8b") {
            $path = 'compress.zlib://' . $tmp;
        }
        $head = ltrim((string) file_get_contents($path, false, null, 0, 2048), "\xEF\xBB\xBF \t\r\n");
        if ($head === '') {
            $out['kind'] = 'not_sitemap';
            $out['error'] = 'The file is empty';
            return $out;
        }
        if ($head[0] !== '<') {
            if (!preg_match('#^https?://#i', $head)) {
                $out['kind'] = 'not_sitemap';
                $out['error'] = 'Not a sitemap';
                return $out;
            }
            $out['kind'] = 'text';
            $in = fopen($path, 'rb');
            $n = 0;
            while ($in && ($line = fgets($in, 8192)) !== false && $n < 50000) {
                $n++;
                $line = trim($line);
                if ($line !== '' && psm_take($out, $line, null, $siteKey, $seen, $room)) {
                    break;
                }
            }
            if ($in) {
                fclose($in);
            }
            return $out;
        }
        psm_parse_xml($path, $out, $siteKey, $seen, $room);
        return $out;
    } finally {
        if ($fh) {
            fclose($fh);
        }
        @unlink($tmp);
    }
}

/** Add one <loc> to the rows when it is on the project's host. Returns true when the URL cap is reached. */
function psm_take(array &$out, string $loc, ?string $lastmod, string $siteKey, array &$seen, int $room): bool
{
    $norm = audit_url_norm($loc);
    if ($norm === null) {
        return false;
    }
    $out['urls']++;
    if (psm_host_key(audit_url_parts($norm)) !== $siteKey) {
        $out['foreign'] = ($out['foreign'] ?? 0) + 1;
        return false;
    }
    if (isset($seen[$norm])) {
        return false;
    }
    if (count($out['rows']) >= $room) {
        $out['capped'] = true;
        return true;
    }
    $seen[$norm] = true;
    $row = ['url' => $norm];
    if ($lastmod !== null && $lastmod !== '' && strlen($lastmod) <= 40) {
        $row['lastmod'] = $lastmod;
    }
    $out['rows'][] = $row;
    return false;
}

/** Stream-parse a urlset or sitemapindex with XMLReader (no network, no entity loading). */
function psm_parse_xml(string $path, array &$out, string $siteKey, array &$seen, int $room): void
{
    $xr = new XMLReader();
    $prev = libxml_use_internal_errors(true);
    try {
        if (!@$xr->open($path, null, LIBXML_NONET | LIBXML_COMPACT)) {
            $out['kind'] = 'not_sitemap';
            $out['error'] = 'The file could not be read as XML';
            return;
        }
        $root = null;
        $in = false;
        $loc = null;
        $lastmod = null;
        while (@$xr->read()) {
            if ($xr->nodeType !== XMLReader::ELEMENT && $xr->nodeType !== XMLReader::END_ELEMENT) {
                continue;
            }
            $name = $xr->localName;
            if ($root === null) {
                $root = $name;
                if ($root !== 'urlset' && $root !== 'sitemapindex') {
                    $out['kind'] = 'not_sitemap';
                    $out['error'] = 'Not a sitemap (the root element is <' . $root . '>)';
                    return;
                }
                $out['kind'] = $root === 'urlset' ? 'urlset' : 'index';
                continue;
            }
            if ($xr->depth === 1 && ($name === 'url' || $name === 'sitemap')) {
                if ($xr->nodeType === XMLReader::ELEMENT && !$xr->isEmptyElement) {
                    $in = true;
                    $loc = null;
                    $lastmod = null;
                    continue;
                }
                if ($xr->nodeType === XMLReader::END_ELEMENT && $in) {
                    $in = false;
                    if ($loc === null || $loc === '') {
                        continue;
                    }
                    if ($name === 'sitemap') {
                        $n = audit_url_norm($loc);
                        if ($n !== null && count($out['childUrls']) < 50000) {
                            $out['children']++;
                            $out['childUrls'][] = $n;
                        }
                    } elseif (psm_take($out, $loc, $lastmod, $siteKey, $seen, $room)) {
                        return;
                    }
                }
                continue;
            }
            if ($in && $xr->nodeType === XMLReader::ELEMENT && $xr->depth === 2) {
                if ($name === 'loc') {
                    $loc = trim($xr->readString());
                } elseif ($name === 'lastmod') {
                    $lastmod = trim($xr->readString());
                }
            }
        }
        foreach (libxml_get_errors() as $e) {
            if ($e->level >= LIBXML_ERR_ERROR) {
                $out['error'] = 'XML error on line ' . $e->line . ': ' . trim($e->message);
                break;
            }
        }
    } finally {
        libxml_clear_errors();
        libxml_use_internal_errors($prev);
        $xr->close();
    }
}
