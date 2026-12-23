<?php
declare(strict_types=1);

/*
 * Site audit links: every link on every page (text, position, nofollow), the check of links to other websites
 * and the internal link score.
 *
 * links.ndjson (written while crawling), one line per page plus one per distinct menu/footer block:
 *   {"b": hash, "l": [row...]}              links of a menu, header, sidebar and footer combination
 *   {"p": pageId, "b": hash|null, "l": [row...]}   the page's block and its own content links
 *   row = [target (URL id for internal links, URL for external ones), text, position, flags]
 * ext.json    {url: [status, final|null, error]} result of the external link check
 * links.json  [[url, text, position, flags, pages, [pageId x3], status, state, internal]] grouped for the Links screen
 */

const AUDIT_L_CONTENT = 0;
const AUDIT_L_MENU = 1;
const AUDIT_L_FOOTER = 2;
const AUDIT_L_SIDE = 3;
const AUDIT_LF_NOFOLLOW = 1;
const AUDIT_LF_IMAGE = 2;
const AUDIT_LF_EMPTY = 4;
const AUDIT_LINKS_PAGE = 600;      // distinct links kept per page
const AUDIT_LINKS_GROUPS = 60000;  // distinct links kept per audit
const AUDIT_EXT_TIMEOUT = 8;

/** Position of a link: menu/header, footer, sidebar or content. */
function audit_link_pos(DOMNode $a): int
{
    for ($n = $a->parentNode; $n instanceof DOMElement; $n = $n->parentNode) {
        $tag = strtolower($n->tagName);
        $role = strtolower($n->getAttribute('role'));
        if ($tag === 'footer' || $role === 'contentinfo') {
            return AUDIT_L_FOOTER;
        }
        if ($tag === 'nav' || $tag === 'header' || $role === 'navigation' || $role === 'banner') {
            return AUDIT_L_MENU;
        }
        if ($tag === 'aside' || $role === 'complementary') {
            return AUDIT_L_SIDE;
        }
        if ($tag === 'main' || $tag === 'article' || $role === 'main') {
            return AUDIT_L_CONTENT;
        }
    }
    return AUDIT_L_CONTENT;
}

/** Lines for links.ndjson: [page line, block line or null]. */
function audit_links_lines(int $pageId, array $links): array
{
    $own = [];
    $block = [];
    foreach ($links as $l) {
        $k = $l[0] . "\x1f" . $l[2] . "\x1f" . $l[3] . "\x1f" . $l[1];
        if ($l[2] === AUDIT_L_CONTENT) {
            $own[$k] = $l;
        } else {
            $block[$k] = $l;
        }
    }
    $own = array_slice(array_values($own), 0, AUDIT_LINKS_PAGE);
    $block = array_slice(array_values($block), 0, AUDIT_LINKS_PAGE);
    $h = $block ? substr(md5((string) json_encode($block, JSON_INVALID_UTF8_SUBSTITUTE)), 0, 12) : null;
    return [['p' => $pageId, 'b' => $h, 'l' => $own], $h ? ['b' => $h, 'l' => $block] : null];
}

/** Write the link and text lines carried by new crawl records ('_l', '_t') and remove them from the records. */
function audit_append_side(string $dir, array &$records): void
{
    static $seen = [];
    $links = '';
    $texts = '';
    $fl = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE;
    foreach ($records as &$r) {
        if (isset($r['_l'])) {
            [$page, $block] = $r['_l'];
            if ($block && !isset($seen[$dir . $block['b']])) {
                $seen[$dir . $block['b']] = true; // a block repeated by a later step is harmless
                $links .= json_encode($block, $fl) . "\n";
            }
            $links .= json_encode($page, $fl) . "\n";
        }
        if (isset($r['_t'])) {
            $texts .= json_encode([$r['id'], base64_encode((string) gzdeflate($r['_t'], 6))]) . "\n";
        }
        unset($r['_l'], $r['_t']);
    }
    unset($r);
    if ($links !== '') {
        file_put_contents($dir . '/links.ndjson', $links, FILE_APPEND | LOCK_EX);
    }
    if ($texts !== '') {
        file_put_contents($dir . '/texts.ndjson', $texts, FILE_APPEND | LOCK_EX);
    }
}

/** Read links.ndjson: calls $page(pageId, contentRows, blockRows, blockHash) for every page. */
function audit_links_each(string $dir, callable $page): void
{
    $fh = @fopen($dir . '/links.ndjson', 'rb');
    $blocks = [];
    while ($fh && ($line = fgets($fh)) !== false) {
        $r = json_decode($line, true);
        if (!is_array($r)) {
            continue;
        }
        if (isset($r['p'])) {
            if ($page((int) $r['p'], (array) $r['l'], $r['b'] !== null ? ($blocks[$r['b']] ?? []) : [], $r['b']) === false) {
                break;
            }
        } else {
            $blocks[$r['b']] = $r['l'];
        }
    }
    if ($fh) {
        fclose($fh);
    }
}

/* ---------------------- Links to other websites (check) ---------------------- */

/** Share buttons and login pages answer crawlers with errors and are never broken in practice. */
function audit_ext_skip(string $url): bool
{
    return (bool) preg_match('~^https?://(?:[\w-]+\.)*(?:(?:facebook|twitter|x|linkedin|pinterest|reddit|tumblr|whatsapp|telegram|t)\.(?:com|me)/(?:sharer|share|intent|dialog|sharing|shareArticle|pin/create|submit|widgets|send)|wa\.me/|api\.whatsapp\.com/|accounts\.google\.com/)~i', $url);
}

/**
 * Meaning of an answer: 'ok', 'broken' (404, 410, domain gone, connection refused, 5xx) or 'unverified'
 * (many websites refuse crawlers with 401, 403, 429 or 999, or time out, while the page works for visitors).
 */
function audit_ext_state(?int $status, string $error): string
{
    if ($status === null) {
        return 'unchecked';
    }
    if ($status >= 200 && $status < 400) {
        return 'ok';
    }
    if ($status === 404 || $status === 410 || ($status >= 500 && $status < 600 && $status !== 503)) {
        return 'broken';
    }
    if ($status === 0 && preg_match('/DNS lookup failed|does not resolve|Connection refused|certificate does not match/i', $error)) {
        return 'broken';
    }
    return 'unverified';
}

/** Short reason for the reader: the status code, or why there was no answer. */
function audit_ext_note(int $status, string $error): string
{
    if ($status > 0) {
        return (string) $status;
    }
    return match (true) {
        (bool) preg_match('/DNS lookup|resolve/i', $error) => 'domain not found',
        (bool) preg_match('/refused/i', $error) => 'connection refused',
        (bool) preg_match('/certificate/i', $error) => 'certificate problem',
        (bool) preg_match('/timed? ?out|too long/i', $error) => 'no answer in time',
        default => 'no response',
    };
}

/** Check links to other websites: HEAD first, GET when the server does not support HEAD, up to 5 redirects. One request at a time per host. */
function audit_phase_extlinks(array &$state, float $deadline): void
{
    $dir = $state['dir'];
    $max = (int) ($state['settings']['extLimit'] ?? 0);
    $f = audit_read_file($dir . '/ext.json', null);
    if (!is_array($f)) {
        $count = [];
        if ($max > 0) {
            $blockN = [];
            $blockR = [];
            $add = function (array $rows, int $n) use (&$count) {
                foreach ($rows as $l) {
                    if (is_string($l[0]) && !audit_ext_skip($l[0])) {
                        $count[$l[0]] = ($count[$l[0]] ?? 0) + $n;
                    }
                }
            };
            audit_links_each($dir, function (int $p, array $own, array $block, ?string $h) use ($add, &$blockN, &$blockR) {
                $add($own, 1);
                if ($h !== null) {
                    $blockN[$h] = ($blockN[$h] ?? 0) + 1;
                    $blockR[$h] = $block;
                }
            });
            foreach ($blockN as $h => $n) {
                $add($blockR[$h], $n);
            }
        }
        arsort($count);
        $f = ['total' => count($count), 'todo' => array_map('strval', array_slice(array_keys($count), 0, $max)), 'done' => []];
        $state['ext'] = ['total' => $f['total'], 'planned' => count($f['todo']), 'done' => 0];
    }
    $todo = $f['todo'];
    $done = $f['done'];
    $again = $f['again'] ?? null; // links without any answer get a second try at the end
    $mh = curl_multi_init();
    $active = [];
    $busy = [];
    $start = function (string $url, string $cur, bool $get, int $hops) use (&$active, &$busy, &$done, $mh) {
        $h = audit_curl($cur, $get ? ['accept' => 'any', 'keep' => 0, 'count' => 4096, 'timeout' => AUDIT_EXT_TIMEOUT] : ['method' => 'HEAD', 'accept' => 'none', 'timeout' => AUDIT_EXT_TIMEOUT]);
        if (is_string($h)) {
            $done[$url] = [0, $cur !== $url ? $cur : null, $h];
            return;
        }
        curl_multi_add_handle($mh, $h[0]);
        $host = (string) parse_url($cur, PHP_URL_HOST);
        $active[(int) spl_object_id($h[0])] = [$h[0], $h[1], $url, $cur, $get, $hops, $host];
        $busy[$host] = ($busy[$host] ?? 0) + 1;
    };
    while (microtime(true) < $deadline) {
        if (!$todo && !$active) {
            if ($again !== null) {
                break;
            }
            $again = array_map('strval', array_keys(array_filter($done, fn($d) => (int) $d[0] === 0)));
            $todo = $again;
            if (!$todo) {
                break;
            }
            usleep(500000);
        }
        $scan = count($todo);
        while (count($active) < 6 && $scan-- > 0 && microtime(true) < $deadline - AUDIT_EXT_TIMEOUT) {
            $url = array_shift($todo);
            if (!empty($busy[(string) parse_url($url, PHP_URL_HOST)])) {
                $todo[] = $url; // this host is being asked right now: take another one first
                continue;
            }
            $start($url, $url, false, 0);
        }
        if (!$active) {
            if ($todo && microtime(true) < $deadline - AUDIT_EXT_TIMEOUT) {
                continue;
            }
            break;
        }
        curl_multi_exec($mh, $running);
        curl_multi_select($mh, 0.2);
        while ($info = curl_multi_info_read($mh)) {
            $key = (int) spl_object_id($info['handle']);
            [$ch, $r, $url, $cur, $get, $hops, $host] = $active[$key];
            unset($active[$key]);
            $busy[$host]--;
            curl_multi_remove_handle($mh, $ch);
            audit_curl_finish($ch, $r, (int) $info['result']);
            curl_close($ch);
            $st = (int) $r->status;
            if ($st >= 300 && $st < 400 && $r->location && $hops < 5) {
                $start($url, $r->location, $get, $hops + 1);
                continue;
            }
            if (!$get && ($st === 0 ? !preg_match('/DNS lookup|resolve/i', $r->error) : $st >= 400)) {
                $start($url, $cur, true, $hops); // many servers answer HEAD with an error
                continue;
            }
            $done[$url] = [$st, $cur !== $url ? $cur : null, $r->error];
        }
    }
    foreach ($active as [$ch, $r, $url]) {
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        array_unshift($todo, $url);
    }
    curl_multi_close($mh);
    $state['ext']['done'] = count($done);
    audit_write_file($dir . '/ext.json', ['total' => $f['total'], 'todo' => $todo, 'done' => $done] + ($again !== null ? ['again' => true] : []));
    if (!$todo && $again !== null) {
        $state['phase'] = 'gsc';
    }
}

/* -------------------------------- Link score -------------------------------- */

/**
 * Internal link score per page, 1 to 100: how much link value reaches the page through links on the website
 * (PageRank with damping 0.85). The scale is logarithmic: the strongest page is 100, the weakest 1.
 * $P: id => ['ol' => [ids], 'redir' => bool, 'fid' => ?int, 'oln' => [ids only linked with nofollow]].
 */
function audit_link_scores(array $P): array
{
    $n = count($P);
    if ($n === 0) {
        return [];
    }
    $end = function (int $id) use ($P): ?int {
        for ($i = 0; $i < 5 && isset($P[$id]) && $P[$id]['redir']; $i++) {
            $id = $P[$id]['fid'] ?? -1;
        }
        return isset($P[$id]) && !$P[$id]['redir'] ? $id : null;
    };
    $out = [];
    $nodes = 0;
    foreach ($P as $id => $p) {
        if ($p['redir']) {
            continue;
        }
        $nodes++;
        $t = [];
        $nf = array_flip($p['oln'] ?? []);
        foreach ($p['ol'] as $o) {
            if (!isset($nf[$o]) && ($e = $end($o)) !== null && $e !== $id) {
                $t[$e] = true;
            }
        }
        $out[$id] = array_keys($t);
    }
    if (!$nodes) {
        return [];
    }
    $rank = array_fill_keys(array_keys($out), 1 / $nodes);
    for ($it = 0; $it < 50; $it++) {
        $next = array_fill_keys(array_keys($out), 0.0);
        $loose = 0.0;
        foreach ($out as $id => $t) {
            if (!$t) {
                $loose += $rank[$id];
                continue;
            }
            $share = $rank[$id] / count($t);
            foreach ($t as $o) {
                $next[$o] += $share;
            }
        }
        $base = 0.15 / $nodes + 0.85 * $loose / $nodes;
        $diff = 0.0;
        foreach ($next as $id => $v) {
            $v = $base + 0.85 * $v;
            $diff += abs($v - $rank[$id]);
            $next[$id] = $v;
        }
        $rank = $next;
        if ($diff < 1e-6) {
            break;
        }
    }
    $lo = min($rank);
    $hi = max($rank);
    return array_map(fn($v) => $hi - $lo < 1e-12 ? 100 : (int) round(1 + 99 * log($v / $lo) / log($hi / $lo)), $rank);
}

/* ------------------------------- Link report ------------------------------- */

/** Group the crawled links for the Links screen and find pages with broken links to other websites. */
function audit_links_build(string $dir, array $pages): array
{
    $byId = [];
    foreach ($pages as $r) {
        $byId[$r['id']] = [$r['url'], $r['status'], $r['state'], $r['cls'], $r['final'] ?? null];
    }
    $list = audit_read_file($dir . '/urls.json', []);
    $ext = audit_read_file($dir . '/ext.json', []) + ['done' => [], 'total' => 0];
    $done = (array) $ext['done'];
    $groups = [];
    $cut = false;
    $bn = [];
    $bpages = [];
    $brows = [];
    $put = function (array $l, int $n, array $ids) use (&$groups, &$cut) {
        $k = $l[0] . "\x1f" . $l[2] . "\x1f" . $l[3] . "\x1f" . $l[1];
        if (!isset($groups[$k])) {
            if (count($groups) >= AUDIT_LINKS_GROUPS) {
                $cut = true;
                return;
            }
            $groups[$k] = [$l[0], $l[1], $l[2], $l[3], 0, []];
        }
        $groups[$k][4] += $n;
        if (count($groups[$k][5]) < 3) {
            $groups[$k][5] = array_slice(array_values(array_unique(array_merge($groups[$k][5], $ids))), 0, 3);
        }
    };
    $bad = fn($l) => is_string($l[0]) && isset($done[$l[0]]) && audit_ext_state((int) $done[$l[0]][0], (string) $done[$l[0]][2]) === 'broken';
    $broken = [];
    audit_links_each($dir, function (int $p, array $own, array $block, ?string $h) use ($put, $bad, &$bn, &$bpages, &$brows, &$broken) {
        foreach ($own as $l) {
            $put($l, 1, [$p]);
            if ($bad($l)) {
                $broken[$p][$l[0]] = true;
            }
        }
        if ($h !== null) {
            $bn[$h] = ($bn[$h] ?? 0) + 1;
            $bpages[$h][] = $p;
            $brows[$h] = $block;
        }
    });
    foreach ($bn as $h => $n) {
        foreach ($brows[$h] as $l) {
            $put($l, $n, array_slice($bpages[$h], 0, 3));
            if ($bad($l)) {
                foreach ($bpages[$h] as $p) {
                    $broken[$p][$l[0]] = true;
                }
            }
        }
    }
    $issues = [];
    foreach ($broken as $p => $urls) {
        $u = array_map(fn($x) => $x . ' (' . audit_ext_note((int) $done[$x][0], (string) $done[$x][2]) . ')', array_map('strval', array_keys($urls)));
        $issues['ext_broken'][] = [$p, $byId[$p][0] ?? '', count($u) . ': ' . implode(', ', array_slice($u, 0, 3)) . (count($u) > 3 ? ', ...' : '')];
    }
    $rows = [];
    $sum = ['internal' => 0, 'external' => 0, 'extUrls' => 0, 'extTotal' => (int) $ext['total'], 'extChecked' => count($done), 'extBroken' => 0, 'extUnverified' => 0, 'intBroken' => 0, 'intRedirect' => 0, 'nofollow' => 0, 'cut' => $cut];
    $domains = [];
    $anchors = [];
    foreach ($groups as [$t, $a, $pos, $fl, $n, $ids]) {
        if (is_int($t)) {
            $pg = $byId[$t] ?? null;
            $u = $pg[0] ?? ($list[$t][0] ?? null);
            if ($u === null) {
                continue;
            }
            $st = $pg[1] ?? null;
            $cls = !$pg ? 'unchecked' : ($pg[3] === 'blocked' ? 'blocked' : ($pg[2] === 'error' ? 'broken' : ($pg[3] === '3xx' ? 'redirect' : ($pg[3] === '2xx' ? 'ok' : 'broken'))));
            $rows[] = [$u, $a, $pos, $fl, $n, $ids, $st, $cls, 1];
            $sum['internal']++;
            $sum['intBroken'] += $cls === 'broken' ? 1 : 0;
            $sum['intRedirect'] += $cls === 'redirect' ? 1 : 0;
            if ($a !== '' && !($fl & AUDIT_LF_IMAGE)) {
                $anchors[$a] = ($anchors[$a] ?? 0) + 1;
            }
        } else {
            $d = $done[$t] ?? null;
            $cls = $d ? audit_ext_state((int) $d[0], (string) $d[2]) : 'unchecked';
            $rows[] = [$t, $a, $pos, $fl, $n, $ids, $d ? (int) $d[0] : null, $cls, 0];
            $sum['external']++;
            $host = preg_replace('/^www\./', '', strtolower((string) parse_url($t, PHP_URL_HOST)));
            $domains[$host] ??= [$host, 0, [], false];
            $domains[$host][1] = max($domains[$host][1], $n);
            $domains[$host][2][$t] = true;
            $domains[$host][3] = $domains[$host][3] || !($fl & AUDIT_LF_NOFOLLOW);
        }
        $sum['nofollow'] += $fl & AUDIT_LF_NOFOLLOW ? 1 : 0;
    }
    foreach ($done as $d) {
        $s = audit_ext_state((int) $d[0], (string) $d[2]);
        $sum['extBroken'] += $s === 'broken' ? 1 : 0;
        $sum['extUnverified'] += $s === 'unverified' ? 1 : 0;
    }
    $sum['extUrls'] = array_sum(array_map(fn($d) => count($d[2]), $domains));
    usort($domains, fn($a, $b) => $b[1] <=> $a[1] ?: strcmp($a[0], $b[0]));
    $domains = array_map(fn($d) => ['host' => $d[0], 'pages' => $d[1], 'urls' => count($d[2]), 'follow' => $d[3]], array_slice($domains, 0, 200));
    arsort($anchors);
    return ['rows' => $rows, 'summary' => $sum, 'domains' => $domains, 'issues' => $issues, 'anchors' => array_slice($anchors, 0, 5000, true)];
}

/** Links screen rows: filter, sort and page links.json. */
function audit_links_query(string $dir, array $g): array
{
    $rows = audit_read_file($dir . '/links.json', null);
    if (!is_array($rows)) {
        return ['total' => 0, 'rows' => [], 'missing' => true];
    }
    $rows = audit_links_filter($rows, $g);
    $key = match ((string) ($g['sort'] ?? 'pages')) {
        'url' => 0, 'text' => 1, 'status' => 6, default => 4
    };
    $dir1 = ($g['dir'] ?? 'desc') === 'asc' ? 1 : -1;
    usort($rows, fn($a, $b) => $dir1 * (is_string($a[$key]) ? strcasecmp($a[$key], $b[$key]) : ($a[$key] ?? -1) <=> ($b[$key] ?? -1)) ?: strcmp($a[0], $b[0]) ?: strcmp($a[1], $b[1]));
    $off = max(0, (int) ($g['offset'] ?? 0));
    $lim = max(1, min(500, (int) ($g['limit'] ?? 50)));
    $list = audit_read_file($dir . '/urls.json', []);
    return ['total' => count($rows), 'rows' => array_map(fn($r) => audit_link_public($r, $list), array_slice($rows, $off, $lim))];
}

function audit_link_public(array $r, array $list): array
{
    return ['url' => $r[0], 'text' => $r[1], 'pos' => $r[2], 'nofollow' => (bool) ($r[3] & AUDIT_LF_NOFOLLOW), 'image' => (bool) ($r[3] & AUDIT_LF_IMAGE), 'empty' => (bool) ($r[3] & AUDIT_LF_EMPTY),
        'pages' => $r[4], 'from' => array_values(array_filter(array_map(fn($id) => isset($list[$id]) ? ['id' => $id, 'url' => $list[$id][0]] : null, $r[5]))), 'status' => $r[6], 'state' => $r[7], 'internal' => (bool) $r[8]];
}

function audit_links_filter(array $rows, array $g): array
{
    $q = mb_strtolower(trim((string) ($g['q'] ?? '')));
    $type = (string) ($g['type'] ?? '');
    $pos = (string) ($g['pos'] ?? '');
    $state = (string) ($g['state'] ?? '');
    $host = strtolower((string) ($g['host'] ?? ''));
    return array_values(array_filter($rows, function ($r) use ($q, $type, $pos, $state, $host) {
        if ($type !== '' && (bool) $r[8] !== ($type === 'internal')) {
            return false;
        }
        if ($pos !== '' && $r[2] !== (int) $pos) {
            return false;
        }
        if ($state !== '' && !match ($state) {
            'nofollow' => (bool) ($r[3] & AUDIT_LF_NOFOLLOW), 'empty' => (bool) ($r[3] & AUDIT_LF_EMPTY), 'image' => (bool) ($r[3] & AUDIT_LF_IMAGE), default => $r[7] === $state
        }) {
            return false;
        }
        if ($host !== '' && preg_replace('/^www\./', '', strtolower((string) parse_url($r[0], PHP_URL_HOST))) !== $host) {
            return false;
        }
        return $q === '' || str_contains(mb_strtolower($r[0] . ' ' . $r[1]), $q);
    }));
}

/** Every page that holds one link (same address, text and position). */
function audit_link_sources(string $dir, array $g): array
{
    $url = (string) ($g['url'] ?? '');
    $list = audit_read_file($dir . '/urls.json', []);
    $target = $url;
    if (($g['type'] ?? '') === 'internal') {
        $target = null;
        foreach ($list as $i => $r) {
            if ($r[0] === $url) {
                $target = $i;
                break;
            }
        }
    }
    $text = (string) ($g['text'] ?? '');
    $pos = (int) ($g['pos'] ?? 0);
    $hit = function (array $rows) use ($target, $text, $pos): bool {
        foreach ($rows as $l) {
            if ($l[0] === $target && $l[2] === $pos && $l[1] === $text) {
                return true;
            }
        }
        return false;
    };
    $blocks = [];
    $out = [];
    $n = 0;
    if ($target !== null) {
        audit_links_each($dir, function (int $p, array $own, array $block, ?string $h) use ($hit, $pos, $list, &$blocks, &$out, &$n) {
            $ok = $pos === AUDIT_L_CONTENT ? $hit($own) : ($h !== null && ($blocks[$h] ??= $hit($block)));
            if ($ok) {
                $n++;
                if (count($out) < 500 && isset($list[$p])) {
                    $out[] = ['id' => $p, 'url' => $list[$p][0]];
                }
            }
        });
    }
    return ['total' => $n, 'rows' => $out];
}

/** Links to and from one page with their text: ['in' => [[url, text, pos, nofollow, id]], 'out' => [...], 'ext' => [...]] or null for older audits. */
function audit_page_links(string $dir, int $id): ?array
{
    if (!is_file($dir . '/links.ndjson')) {
        return null;
    }
    $list = audit_read_file($dir . '/urls.json', []);
    $done = (array) (audit_read_file($dir . '/ext.json', [])['done'] ?? []);
    $in = [];
    $out = [];
    $ext = [];
    $nIn = 0;
    $row = fn(string $u, array $l, ?int $pid) => [$u, $l[1], $l[2], (bool) ($l[3] & AUDIT_LF_NOFOLLOW), $pid];
    audit_links_each($dir, function (int $p, array $own, array $block) use ($id, $list, $done, $row, &$in, &$out, &$ext, &$nIn) {
        if ($p === $id) {
            foreach (array_merge($own, $block) as $l) {
                if (is_int($l[0])) {
                    if (count($out) < 200) {
                        $out[] = $row($list[$l[0]][0] ?? '', $l, $l[0]);
                    }
                } elseif (count($ext) < 100) {
                    $d = $done[$l[0]] ?? null;
                    $ext[] = array_merge($row($l[0], $l, null), [$d ? (int) $d[0] : null, $d ? audit_ext_state((int) $d[0], (string) $d[2]) : 'unchecked']);
                }
            }
            return;
        }
        // Content links say more than menu links, so they are looked at first and listed first.
        foreach ([$own, $block] as $set) {
            foreach ($set as $l) {
                if ($l[0] === $id) {
                    $nIn++;
                    if ($l[2] === AUDIT_L_CONTENT || count($in) < 400) {
                        $in[] = $row($list[$p][0] ?? '', $l, $p);
                    }
                    return;
                }
            }
        }
    });
    usort($in, fn($a, $b) => $a[2] <=> $b[2]);
    return ['in' => array_slice($in, 0, 100), 'inTotal' => $nIn, 'out' => $out, 'ext' => $ext];
}
