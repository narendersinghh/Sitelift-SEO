<?php
declare(strict_types=1);

/*
 * Site audit reports of one website: list audits, names, deleting, how many are kept, hidden issues and the
 * comparison of any two audits. Comparisons use pages_index.json and issues.json, which every kept audit has.
 */

const AUDIT_KEEP_RUNS = 30;          // audits kept per website
const AUDIT_KEEP_ALWAYS = 10;        // kept whatever their size
const AUDIT_KEEP_BYTES_TOTAL = 200 * 1048576; // beyond the first 10, older audits go when a website uses more than this
const AUDIT_KEEP_DETAIL_RUNS = 3;    // older audits keep their summary, issues and page table only
const AUDIT_LIST_MAX = 2000;         // URLs in a list audit
const AUDIT_CHECKS_VERSION = 2;
/** Checks added after version 1: not reported as "new" against an audit made before they existed. */
const AUDIT_CHECKS_SINCE = ['h1_duplicate' => 2, 'social_tags' => 2, 'js_rendered' => 2, 'ext_broken' => 2, 'tracking_missing' => 2];
const AUDIT_DETAIL_FILES = ['pages.ndjson', 'urls.json', 'queue.json', 'smalt.json', 'images.json', 'issues_base.json', 'pages_base.json', 'gsc_pages.json', 'links.ndjson', 'links.json', 'ext.json', 'extract.json', 'texts.ndjson', 'list.json', 'progress.json'];

/** Was this audit made from a pasted list of URLs? */
function audit_is_list(array $run): bool
{
    return ($run['mode'] ?? 'site') === 'list';
}

/** Did this audit look for all pages by itself (not a URL list, not the sitemap only)? */
function audit_is_whole(array $run): bool
{
    return ($run['mode'] ?? 'site') === 'site';
}

/** Does this audit cover only a chosen part of the website: a URL list, or one sitemap that was named? */
function audit_is_part(array $run): bool
{
    return audit_is_list($run) || (($run['mode'] ?? 'site') === 'sitemap' && ($run['listKey'] ?? '') !== '');
}

/** Address of a sitemap as typed: '' (find it), a path, or a full URL. Null when it is none of these. */
function audit_parse_sitemap_url(string $v): ?string
{
    $v = trim($v);
    if ($v === '' || ($v[0] === '/' && !str_starts_with($v, '//') && !preg_match('/\s/', $v))) {
        return mb_substr($v, 0, 1000);
    }
    if (!preg_match('~^https?://~i', $v)) {
        if (!preg_match('~^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?/~i', $v)) {
            return null;
        }
        $v = 'https://' . $v;
    }
    return preg_match('/\s/', $v) || strlen($v) > 1000 ? null : audit_url_norm($v);
}

/** Audits that can be compared automatically: full audits with full audits, list audits with the same list. */
function audit_same_kind(array $a, array $b): bool
{
    return ($a['mode'] ?? 'site') === ($b['mode'] ?? 'site') && ($a['listKey'] ?? '') === ($b['listKey'] ?? '');
}

/**
 * Read a pasted list of URLs (one per line, or the first column of a CSV). Returns
 * ['urls' => [url or path], 'skipped' => int, 'foreign' => int].
 */
function audit_parse_list(string $text, string $host): array
{
    $key = audit_site_key('https://' . $host . '/');
    $out = [];
    $bad = 0;
    $foreign = 0;
    foreach (preg_split('/\r?\n/', $text) ?: [] as $line) {
        $v = trim(trim((string) (preg_split('/[\t,;]/', trim($line))[0] ?? '')), "\"' ");
        if ($v === '') {
            continue;
        }
        if ($v[0] === '/' && !str_starts_with($v, '//')) {
            $out[$v] = true;
            continue;
        }
        if (!preg_match('~^https?://~i', $v)) {
            if (!preg_match('~^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(/|$)~i', $v)) {
                $bad++; // a heading such as "URL", or free text
                continue;
            }
            $v = 'https://' . $v;
        }
        $u = audit_url_norm($v);
        if ($u === null) {
            $bad++;
        } elseif (audit_site_key($u) !== $key) {
            $foreign++;
        } else {
            $out[$u] = true;
        }
    }
    return ['urls' => array_map('strval', array_keys($out)), 'skipped' => $bad, 'foreign' => $foreign];
}

/* ------------------------------ Hidden issues ------------------------------ */

/** Rules that hide known issues: [{issue: id or '' (all), url: '' (everywhere), a full URL, or a pattern such as /tag/*}]. */
function audit_clean_hidden($in): array
{
    $defs = audit_issue_defs();
    $out = [];
    foreach (is_array($in) ? $in : [] as $r) {
        $issue = (string) ($r['issue'] ?? '');
        $url = mb_substr(trim((string) ($r['url'] ?? '')), 0, 500);
        if (($issue !== '' && !isset($defs[$issue])) || ($issue === '' && ($url === '' || $url === '*' || $url === '/' || $url === '/*'))) {
            continue; // unknown issue, or a rule that would hide everything
        }
        $out[$issue . '|' . $url] = ['issue' => $issue, 'url' => $url];
        if (count($out) >= 100) {
            break;
        }
    }
    return array_values($out);
}

function audit_is_hidden(array $rules, string $issue, string $url): bool
{
    foreach ($rules as $r) {
        if ($r['issue'] !== '' && $r['issue'] !== $issue) {
            continue;
        }
        $p = $r['url'];
        if ($p === '') {
            return true;
        }
        if (preg_match('~^https?://~i', $p)) {
            if ($p === $url || (str_contains($p, '*') && preg_match('~^' . str_replace('\*', '.*', preg_quote($p, '~')) . '$~i', $url))) {
                return true;
            }
        } elseif (audit_pattern_match($p, audit_path_query($url))) {
            return true;
        }
    }
    return false;
}

/** Remove hidden instances from issueId => [[pageId, url, detail]]; $n counts them. */
function audit_apply_hidden(array $all, array $rules, int &$n = 0): array
{
    if (!$rules) {
        return $all;
    }
    foreach ($all as $k => $inst) {
        $keep = array_values(array_filter($inst, fn($i) => !audit_is_hidden($rules, (string) $k, (string) $i[1])));
        $n += count($inst) - count($keep);
        if ($keep) {
            $all[$k] = $keep;
        } else {
            unset($all[$k]);
        }
    }
    return $all;
}

/** Rebuild the issues and score of the audits that still have their working data (after the hidden issues changed). */
function audit_rebuild_runs(string $siteId): int
{
    @set_time_limit(180);
    $n = 0;
    foreach (array_reverse(audit_runs($siteId)) as $r) {
        $state = audit_state_load($siteId, (string) $r['id']);
        if ($state && $state['status'] === 'done' && is_file($state['dir'] . '/issues_base.json') && is_file($state['dir'] . '/pages_base.json')) {
            audit_phase_finalize($state);
            audit_state_save($state);
            $n++;
        }
    }
    return $n;
}

/* ------------------------------- Stored audits ------------------------------- */

function audit_dir_bytes(string $dir): int
{
    $n = 0;
    foreach (glob($dir . '/*') ?: [] as $f) {
        $n += (int) @filesize($f);
    }
    return $n;
}

/** Apply the limits to a list of audits (newest first): deletes what is over, trims older ones. Returns the kept list. */
function audit_prune_runs(string $siteId, array $runs): array
{
    $keep = [];
    $bytes = 0;
    foreach ($runs as $i => $r) {
        $d = audit_run_dir($siteId, (string) $r['id']);
        if ($i >= AUDIT_KEEP_DETAIL_RUNS) {
            foreach (AUDIT_DETAIL_FILES as $f) {
                if (is_file($d . '/' . $f)) {
                    @unlink($d . '/' . $f);
                }
            }
        }
        $bytes += audit_dir_bytes($d);
        if ($i >= AUDIT_KEEP_RUNS || ($i >= AUDIT_KEEP_ALWAYS && $bytes > AUDIT_KEEP_BYTES_TOTAL)) {
            audit_rmdir($d);
            continue;
        }
        $keep[] = $r;
    }
    return $keep;
}

/** Delete finished audits. Returns how many were deleted. */
function audit_delete_runs(string $siteId, array $ids): int
{
    return with_lock('audit-run-' . $siteId, function () use ($siteId, $ids) {
        $runs = audit_runs($siteId);
        $del = array_flip(array_map('strval', $ids));
        $gone = array_values(array_filter($runs, fn($r) => isset($del[$r['id']])));
        if (!$gone) {
            return 0;
        }
        // The schedule counts from the last full audit, also when that audit is deleted.
        $last = (string) (module_read('audit', $siteId, 'last_start', [])['at'] ?? '');
        foreach ($gone as $r) {
            if (audit_is_whole($r) && (string) $r['startedAt'] > $last) {
                $last = (string) $r['startedAt'];
            }
        }
        if ($last !== '') {
            module_write('audit', $siteId, 'last_start', ['at' => $last]);
        }
        $left = array_values(array_filter($runs, fn($r) => !isset($del[$r['id']])));
        module_write('audit', $siteId, 'runs', $left);
        $cur = module_read('audit', $siteId, 'current', null);
        if (is_array($cur) && isset($del[$cur['runId'] ?? ''])) {
            module_write('audit', $siteId, 'current', $left ? ['runId' => $left[0]['id']] : []);
        }
        foreach ($gone as $r) {
            audit_rmdir(audit_run_dir($siteId, (string) $r['id']));
        }
        if (!$left) {
            audit_shots_clear($siteId);
        }
        return count($gone);
    });
}

function audit_rename_run(string $siteId, string $id, string $label): bool
{
    return with_lock('audit-run-' . $siteId, function () use ($siteId, $id, $label) {
        $runs = audit_runs($siteId);
        $ok = false;
        foreach ($runs as &$r) {
            if ($r['id'] === $id) {
                $r['label'] = $label;
                $ok = true;
            }
        }
        unset($r);
        if ($ok) {
            module_write('audit', $siteId, 'runs', $runs);
            $f = audit_run_dir($siteId, $id) . '/summary.json';
            if (is_array($s = audit_read_file($f, null))) {
                audit_write_file($f, ['label' => $label] + $s);
            }
            if ($st = audit_state_load($siteId, $id)) {
                $st['label'] = $label;
                audit_state_save($st);
            }
        }
        return $ok;
    });
}

/* -------------------------------- Comparison -------------------------------- */

const AUDIT_CHANGE_KINDS = [
    'added' => 'New page', 'removed' => 'Page gone', 'status' => 'Status code', 'indexable' => 'Indexability', 'title' => 'Title', 'desc' => 'Description', 'h1' => 'H1', 'canonical' => 'Canonical', 'words' => 'Word count',
    'new_issue' => 'New issue', 'fixed_issue' => 'Fixed issue',
];

/** The data behind the checks that do not come from the crawl: without it an audit cannot find or clear them. */
const AUDIT_CHECK_SOURCE = ['lost_urls' => 'lost', 'cert_expiring' => 'tls', 'domain_expiring' => 'registration', 'spf_missing' => 'dns', 'dmarc_missing' => 'dns', 'security_headers' => 'headers', 'ext_broken' => 'ext',
    'cwv_poor' => 'crux', 'cwv_ni' => 'crux', 'psi_low' => 'psi', 'psi_mid' => 'psi', 'page_weight' => 'psi', 'page_weight_mid' => 'psi',
    'gsc_not_indexed' => 'inspect', 'gsc_canonical' => 'inspect', 'gsc_rich_errors' => 'inspect', 'gsc_fetch_error' => 'inspect'];

/**
 * What an audit looked at, for "new" and "fixed" in a comparison: its pages (url => crawled without a server error),
 * the data sources that answered and whether the crawl was complete. $run: the run's summary.json or its state.
 */
function audit_coverage(string $dir, array $run, array $pages): array
{
    $c = ['pages' => [], 'complete' => empty($run['partial']) && empty($run['crawl']['limitHit']) && empty($run['crawl']['abort']), 'settings' => (array) ($run['settings'] ?? []), 'checks' => (int) ($run['checks'] ?? 1)];
    foreach ($pages as $p) {
        $c['pages'][(string) $p['url']] = !in_array($p['cls'], ['5xx', 'failed'], true);
    }
    $lost = audit_read_file($dir . '/lost.json', null);
    $d = audit_read_file($dir . '/domain.json', []);
    $sp = audit_read_file($dir . '/speed.json', []);
    $c['src'] = ['lost' => is_array($lost) && ($lost['done'] ?? empty($run['lost']['skipped'])), 'ext' => !empty($run['links']['extChecked']),
        'crux' => !empty($sp['origin']['phone']['ok']) || !empty($sp['origin']['desktop']['ok']),
        'psi' => array_filter((array) ($sp['psi'] ?? []), fn($r) => !empty($r['mobile']['ok'])), 'inspect' => array_filter(audit_read_file($dir . '/inspect.json', []), fn($r) => empty($r['error']))];
    foreach (['tls', 'registration', 'dns', 'headers'] as $k) {
        $c['src'][$k] = !empty($d[$k]['ok']);
    }
    return $c;
}

/** Could the audit with this coverage have found check $k on this URL? $id: the page id stored with the finding (-1: whole website). */
function audit_covers(array $c, string $k, string $url, ?int $id): bool
{
    if ((AUDIT_CHECKS_SINCE[$k] ?? 1) > $c['checks']) {
        return false;
    }
    if ($s = AUDIT_CHECK_SOURCE[$k] ?? null) {
        $src = $c['src'][$s];
        if (is_array($src)) {
            return isset($src[$url]); // read for a sample of the pages
        }
        if (!$src || $s !== 'ext') {
            return $src;
        }
    }
    $def = audit_issue_defs()[$k] ?? null;
    if ($id === -1 || ($def && $def[1] === 'sitemaps' && $id === null)) {
        return true;
    }
    if (isset($c['pages'][$url])) {
        return $c['pages'][$url] || ($def && $def[1] === 'crawl'); // a page that failed to load says nothing about its title
    }
    return $c['complete'] && audit_allowed_by_patterns($c['settings'], $url); // a full crawl that did not meet the URL: it is gone
}

/** Compare two audits, $a the older one. Returns everything; the route pages the rows. */
function audit_compare_runs(string $siteId, string $a, string $b): array
{
    $da = audit_run_dir($siteId, $a);
    $db = audit_run_dir($siteId, $b);
    $sa = audit_read_file($da . '/summary.json', null);
    $sb = audit_read_file($db . '/summary.json', null);
    if (!is_array($sa) || !is_array($sb)) {
        json_error(404, 'NO_RUN', 'One of the two audits is no longer available.');
    }
    if ((string) $sa['finishedAt'] > (string) $sb['finishedAt']) {
        [$da, $db, $sa, $sb] = [$db, $da, $sb, $sa];
    }
    $rules = audit_settings($siteId)['hidden'];
    $pa = array_column(audit_read_file($da . '/pages_index.json', []), null, 'url');
    $pb = array_column(audit_read_file($db . '/pages_index.json', []), null, 'url');
    $old = $pa ? reset($pa) : [];
    $has = array_key_exists('desc', $old) || !$pa; // audits before version 2 did not store descriptions and H1s
    $rows = [];
    $row = function (string $kind, string $url, $from, $to, ?int $id, string $issue = '') use (&$rows) {
        $rows[] = ['kind' => $kind, 'url' => $url, 'from' => $from, 'to' => $to, 'pageId' => $id] + ($issue !== '' ? ['issue' => $issue] : []);
    };
    $stTxt = fn(array $r) => $r['cls'] === 'blocked' ? 'Blocked by robots.txt' : ($r['status'] ? (string) $r['status'] : 'No response');
    $idx = fn(array $r) => $r['indexable'] ? 'Indexable' : ['redirect' => 'Redirect', 'error' => 'Error', 'noindex' => 'Noindex', 'noncanonical' => 'Canonical to another page', 'blocked' => 'Blocked'][$r['state']] ?? 'Not indexable';
    foreach ($pb as $u => $r) {
        $u = (string) $u;
        $o = $pa[$u] ?? null;
        if ($o === null) {
            $row('added', $u, null, $stTxt($r) . ($r['title'] ? ' | ' . $r['title'] : ''), $r['id']);
            continue;
        }
        if ($o['status'] !== $r['status'] || $o['cls'] !== $r['cls']) {
            $row('status', $u, $stTxt($o), $stTxt($r), $r['id']);
        }
        if ($o['indexable'] !== $r['indexable']) {
            $row('indexable', $u, $idx($o), $idx($r), $r['id']);
        }
        if ($o['words'] === null || $r['words'] === null) {
            continue; // no HTML in one of the two
        }
        foreach (['title', 'desc', 'h1'] as $k) {
            if (($k === 'title' || $has) && (string) ($o[$k] ?? '') !== (string) ($r[$k] ?? '')) {
                $row($k, $u, $o[$k] ?? '', $r[$k] ?? '', $r['id']);
            }
        }
        if ((string) $o['canonical'] !== (string) $r['canonical']) {
            $row('canonical', $u, $o['canonical'] ?? '', $r['canonical'] ?? '', $r['id']);
        }
        if (abs($r['words'] - $o['words']) >= max(20, 0.2 * $o['words'])) {
            $row('words', $u, $o['words'], $r['words'], $r['id']);
        }
    }
    foreach ($pa as $u => $o) {
        if (!isset($pb[$u])) {
            $row('removed', (string) $u, $stTxt($o) . ($o['title'] ? ' | ' . $o['title'] : ''), null, null);
        }
    }

    // Issues: per type the number of affected URLs in both audits, and which URLs changed.
    $load = function (string $dir) use ($rules): array {
        $out = [];
        foreach (audit_read_file($dir . '/issues.json', []) as $it) {
            $inst = audit_apply_hidden([$it['id'] => $it['urls']], $rules)[$it['id']] ?? [];
            if ($inst) {
                $out[$it['id']] = [$it, array_column($inst, 0, 1)];
            }
        }
        return $out;
    };
    $ia = $load($da);
    $ib = $load($db);
    $va = (int) ($sa['checks'] ?? 1);
    $ca = audit_coverage($da, $sa, $pa);
    $cb = audit_coverage($db, $sb, $pb);
    if (!audit_same_kind($sa, $sb)) {
        $ca['complete'] = $cb['complete'] = false; // different sets of pages: only the shared ones say something
    }
    $covered = fn(array $c, string $k, array $set) => array_filter($set, fn($id, $u) => audit_covers($c, $k, (string) $u, $id), ARRAY_FILTER_USE_BOTH);
    $issues = [];
    foreach ($ib + $ia as $k => [$it]) {
        $ua = $ia[$k][1] ?? [];
        $ub = $ib[$k][1] ?? [];
        $new = $covered($ca, (string) $k, array_diff_key($ub, $ua));
        $fixed = $covered($cb, (string) $k, array_diff_key($ua, $ub));
        // One of the two audits did not look: no change can be named.
        $noBase = !$ua && !$new;
        $gone = !$ub && count($fixed) < count($ua);
        $issues[] = ['id' => $k, 'title' => $it['title'], 'sev' => $it['sev'], 'cat' => $it['cat'], 'info' => $it['info'], 'a' => $noBase ? null : count($ua), 'b' => $gone && !$fixed ? null : count($ub), 'new' => count($new), 'fixed' => count($fixed),
            'state' => $noBase || $gone ? 'unknown' : (!$ua ? 'new' : (!$ub ? 'fixed' : (count($ub) > count($ua) ? 'worse' : (count($ub) < count($ua) ? 'better' : ($new ? 'moved' : 'same')))))];
        foreach ($new as $u => $id) {
            $row('new_issue', (string) $u, null, $it['title'], $id !== null && $id >= 0 ? $id : null, (string) $k);
        }
        foreach ($fixed as $u => $id) {
            $row('fixed_issue', (string) $u, $it['title'], null, $pb[$u]['id'] ?? null, (string) $k);
        }
    }
    $rank = ['error' => 0, 'warning' => 1, 'notice' => 2];
    usort($issues, fn($x, $y) => [$x['info'], $rank[$x['sev']], -abs($x['new'] + $x['fixed'])] <=> [$y['info'], $rank[$y['sev']], -abs($y['new'] + $y['fixed'])]);
    $counts = array_fill_keys(array_keys(AUDIT_CHANGE_KINDS), 0);
    foreach ($rows as $r) {
        $counts[$r['kind']]++;
    }
    $facts = fn(array $s) => ['id' => $s['runId'], 'finishedAt' => $s['finishedAt'], 'label' => $s['label'] ?? '', 'mode' => $s['mode'] ?? 'site', 'score' => $s['score'], 'pages' => $s['pages'], 'indexable' => $s['stats']['indexable'] ?? null,
        'errors' => $s['counts']['error'], 'warnings' => $s['counts']['warning'], 'notices' => $s['counts']['notice'], 'avgTtfb' => $s['stats']['avgTtfb'] ?? null, 'psiMobile' => $s['cwv']['psiMobile'] ?? null, 'extBroken' => $s['links']['extBroken'] ?? null];
    $catA = array_column($sa['categories'], 'score', 'id');
    $notes = [];
    if (!audit_same_kind($sa, $sb) && (($sa['mode'] ?? 'site') !== ($sb['mode'] ?? 'site') || isset($sa['listKey'], $sb['listKey']))) {
        $name = fn(array $s) => ['list' => 'a list of URLs', 'sitemap' => empty($s['listKey']) ? 'the pages in the sitemap' : 'the pages in one sitemap'][$s['mode'] ?? 'site'] ?? 'the whole website';
        $notes[] = 'The older audit covers ' . $name($sa) . ' and the newer one ' . $name($sb) . ($name($sa) === $name($sb) ? ', but not the same one' : '') . ', so many pages count as added or gone.';
    }
    if (!empty($sa['partial']) || !empty($sb['partial']) || !empty($sa['crawl']['limitHit']) || !empty($sb['crawl']['limitHit'])) {
        $notes[] = 'At least one audit did not crawl the whole website (stopped early or page limit), so "New page" and "Page gone" may only mean that the crawler took another route.';
    }
    if (!$has) {
        $notes[] = 'The older audit was made before descriptions and H1s were stored, so changes to them are not listed.';
    }
    if ($va < AUDIT_CHECKS_VERSION) {
        $notes[] = 'Checks added after the older audit (for example broken links to other websites) have no earlier value to compare with. A small score change can come from them.';
    }
    return ['a' => $facts($sa), 'b' => $facts($sb), 'counts' => $counts, 'issues' => $issues, 'categories' => array_map(fn($c) => ['id' => $c['id'], 'label' => $c['label'], 'a' => $catA[$c['id']] ?? null, 'b' => $c['score']], $sb['categories']), 'notes' => $notes, 'rows' => $rows];
}

/** Filter and page the change rows of a comparison. */
function audit_compare_query(array $cmp, array $g): array
{
    $kind = (string) ($g['kind'] ?? '');
    $issue = (string) ($g['issue'] ?? '');
    $q = mb_strtolower(trim((string) ($g['q'] ?? '')));
    $rows = array_values(array_filter($cmp['rows'], fn($r) => ($kind === '' ? !isset($r['issue']) || $issue !== '' : $r['kind'] === $kind) && ($issue === '' || ($r['issue'] ?? '') === $issue)
        && ($q === '' || str_contains(mb_strtolower($r['url'] . ' ' . $r['from'] . ' ' . $r['to']), $q))));
    $off = max(0, (int) ($g['offset'] ?? 0));
    $lim = max(1, min(500, (int) ($g['limit'] ?? 50)));
    return ['total' => count($rows), 'rows' => array_slice($rows, $off, $lim)] + $cmp;
}
