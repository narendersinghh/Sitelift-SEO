<?php
declare(strict_types=1);

/*
 * Site audit downloads: an Excel workbook with one tab per group of similar issues (or one tab per issue when a
 * single group is chosen), single CSV files, and a ZIP with one CSV per group. No company, agency or tool name.
 */

require_once __DIR__ . '/xlsx.php';

const AUDIT_SEV_LABEL = ['error' => 'Error', 'warning' => 'Warning', 'notice' => 'Notice'];
const AUDIT_SEV_RANK = ['error' => 0, 'warning' => 1, 'notice' => 2];
const AUDIT_POS_LABEL = ['Content', 'Menu or header', 'Footer', 'Sidebar'];
/** Tab names of the issue groups (Excel allows 31 characters). */
const AUDIT_TAB_LABEL = ['crawl' => 'Crawling', 'redirects' => 'Redirects', 'indexing' => 'Indexability', 'sitemaps' => 'Sitemaps', 'onpage' => 'Titles and headings', 'content' => 'Content', 'links' => 'Links', 'international' => 'Hreflang', 'structured' => 'Structured data', 'security' => 'HTTPS and security', 'performance' => 'Speed', 'images' => 'Images', 'mobile' => 'Mobile and language'];
/** Data tables of the export: id => [file name, label]. */
const AUDIT_DATA_TABLES = [
    'pages' => ['all-pages', 'All pages'],
    'broken' => ['broken-links', 'Broken links'],
    'redirects' => ['redirects', 'All redirects'],
    'internal' => ['internal-links', 'Internal links'],
    'external' => ['external-links', 'External links'],
    'images' => ['images-checked', 'Images checked'],
    'phrases' => ['phrases', 'Phrases'],
    'extracted' => ['extracted-data', 'Extracted data'],
    'speed' => ['pagespeed', 'PageSpeed'],
    'indexing' => ['google-indexing', 'Google indexing'],
    'lost' => ['lost-urls', 'Lost URLs'],
    'changes' => ['changes-since-previous-audit', 'Changes since previous'],
];

/** Cell safe for spreadsheets (no formula injection). */
function audit_csv_cell($v): string
{
    $s = is_bool($v) ? ($v ? 'yes' : 'no') : (string) ($v ?? '');
    return preg_match('/^[=+\-@\t\r]/', $s) && !is_numeric($s) ? "'" . $s : $s;
}

/** Write rows as CSV (UTF-8 with BOM, so Excel shows accents correctly). */
function audit_csv_put($h, array $head, iterable $rows): int
{
    fwrite($h, "\xEF\xBB\xBF");
    fputcsv($h, array_map('audit_csv_cell', $head), ',', '"', '');
    $n = 0;
    foreach ($rows as $r) {
        fputcsv($h, array_map('audit_csv_cell', $r), ',', '"', '');
        $n++;
    }
    return $n;
}

function audit_slug(string $s): string
{
    return trim(mb_substr((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($s)), 0, 70), '-');
}

/** Everything the export tables need from one audit, read once. */
function audit_export_ctx(string $siteId, string $dir): array
{
    static $c = [];
    if (isset($c[$dir])) {
        return $c[$dir];
    }
    $sum = audit_read_file($dir . '/summary.json', []);
    $prev = [];
    $cov = null;
    $hasPrev = false;
    if (!empty($sum['prevRunId']) && is_file($f = audit_run_dir($siteId, (string) $sum['prevRunId']) . '/issues.json')) {
        $hasPrev = true;
        $cov = audit_coverage(dirname($f), audit_read_file(dirname($f) . '/summary.json', []), audit_read_file(dirname($f) . '/pages_index.json', []));
        foreach (audit_read_file($f, []) as $it) {
            $prev[$it['id']] = array_flip(array_map(fn($i) => (string) $i[1], $it['urls']));
        }
    }
    return $c[$dir] = ['dir' => $dir, 'siteId' => $siteId, 'sum' => $sum, 'items' => audit_read_file($dir . '/issues.json', []), 'pages' => array_column(audit_read_file($dir . '/pages_index.json', []), null, 'id'), 'prev' => $prev, 'cov' => $cov, 'hasPrev' => $hasPrev];
}

/** Header and rows of one issue: every affected URL with the facts needed to fix and prioritise it. */
function audit_issue_table(array $x, array $it): array
{
    $clicks = !empty($x['sum']['gsc']['connected']);
    $head = array_merge(['Affected URL', 'What was found', 'Status code', 'Page title', 'Indexable', 'Click depth', 'Internal links to page', 'Link score (1-100)', 'Words'], $clicks ? ['Google clicks (28 days)', 'Google impressions (28 days)'] : [], $x['hasPrev'] ? ['Since previous audit'] : []);
    $unknown = $it['status'] === null; // no earlier value for this check
    $rows = (function () use ($x, $it, $clicks, $unknown) {
        foreach ($it['urls'] as [$pid, $url, $detail]) {
            $p = $pid !== null && $pid >= 0 ? ($x['pages'][$pid] ?? null) : null;
            $r = [$url, $detail, $p ? ($p['status'] ?? 'blocked') : '', $p['title'] ?? '', $p ? (bool) $p['indexable'] : '', $p['depth'] ?? '', $p['inlinks'] ?? '', $p['ls'] ?? '', $p['words'] ?? ''];
            if ($clicks) {
                array_push($r, $p['clicks'] ?? '', $p['impr'] ?? '');
            }
            if ($x['hasPrev']) {
                $r[] = $unknown ? 'Not checked before' : (isset($x['prev'][$it['id']][(string) $url]) ? 'Already there' : (audit_covers($x['cov'], $it['id'], (string) $url, $pid) ? 'New' : 'Not checked before'));
            }
            yield $r;
        }
    })();
    return [$head, $rows];
}

/** Several issues in one table. */
function audit_issues_table(array $x, array $items): array
{
    $rows = (function () use ($x, $items) {
        foreach ($items as $it) {
            [, $r] = audit_issue_table($x, $it);
            foreach ($r as $row) {
                yield array_merge([$it['title'], audit_sev_label($it), AUDIT_CATEGORIES[$it['cat']] ?? $it['cat']], $row, [$it['fix']]);
            }
        }
    })();
    return [array_merge(['Issue', 'Severity', 'Category'], audit_issue_table($x, ['urls' => [], 'id' => '', 'status' => null])[0], ['How to fix']), $rows];
}

/** Header and rows of a data table, or null when this audit has no such data. */
function audit_data_table(array $x, string $id): ?array
{
    $dir = $x['dir'];
    $yes = fn($v) => $v ? 'yes' : 'no';
    switch ($id) {
        case 'pages':
            return [['URL', 'Status', 'Indexable', 'State', 'Title', 'Title width (px)', 'Meta description', 'H1', 'Words', 'Click depth', 'Internal links to page', 'Link score (1-100)', 'Response time (ms)', 'HTML size (bytes)', 'In sitemap', 'Canonical', 'Redirects to', 'Google clicks (28 days)', 'Google impressions (28 days)', 'Errors', 'Warnings', 'Notices', 'Issues'], (function () use ($x) {
                $t = array_column(audit_issue_defs_rows(), 'title', 'id');
                foreach ($x['pages'] as $r) {
                    yield [$r['url'], $r['status'] ?? ($r['cls'] === 'blocked' ? 'blocked' : 'n/a'), $r['indexable'], $r['state'], $r['title'], $r['titlePx'], $r['desc'] ?? '', $r['h1'] ?? '', $r['words'], $r['depth'], $r['inlinks'], $r['ls'] ?? '', $r['ttfb'], $r['bytes'], $r['sitemap'], $r['canonical'], $r['final'], $r['clicks'], $r['impr'], $r['e'], $r['w'], $r['n'], implode('; ', array_map(fn($k) => $t[$k] ?? $k, $r['issues']))];
                }
            })()];
        case 'redirects':
            $list = array_filter($x['pages'], fn($r) => $r['cls'] === '3xx');
            return $list ? [['URL', 'First status', 'Ends on', 'Internal links to it'], array_map(fn($r) => [$r['url'], $r['status'], $r['final'] ?? '', $r['inlinks']], $list)] : null;
        case 'internal':
        case 'external':
            $links = audit_read_file($dir . '/links.json', null);
            $links = is_array($links) ? array_filter($links, fn($l) => (bool) $l[8] === ($id === 'internal')) : [];
            if (!$links) {
                return null;
            }
            $urls = audit_read_file($dir . '/urls.json', []);
            return [['Link to', 'Link text', 'Position', 'Nofollow', 'Image link', 'Pages with this link', 'Status', 'Result', 'Example page'], (function () use ($links, $yes, $urls) {
                foreach ($links as $l) {
                    yield [$l[0], $l[1], AUDIT_POS_LABEL[$l[2]] ?? '', $yes($l[3] & AUDIT_LF_NOFOLLOW), $yes($l[3] & AUDIT_LF_IMAGE), $l[4], $l[6] ?: '', $l[7] === 'unverified' ? 'could not be verified' : ($l[7] === 'unchecked' ? 'not checked' : $l[7]), $urls[$l[5][0] ?? -1][0] ?? ''];
                }
            })()];
        case 'broken':
            return audit_broken_table($x);
        case 'images':
            $im = array_filter(audit_read_file($dir . '/images.json', []), fn($v) => count($v) > 1);
            return $im ? [['Image', 'Status', 'Size (bytes)', 'Type', 'Found on'], (function () use ($im, $x) {
                foreach ($im as $u => $v) {
                    yield [$u, $v[1] ?? '', $v[2] ?? '', $v[3] ?? '', $x['pages'][$v[0]]['url'] ?? ''];
                }
            })()] : null;
        case 'phrases':
            $ph = audit_read_file($dir . '/insights.json', [])['phrases']['n'] ?? [];
            return array_filter($ph) ? [['Phrase', 'Words', 'Uses', 'Pages', 'In titles', 'In H1s', 'In link texts'], (function () use ($ph) {
                foreach ($ph as $n => $list) {
                    foreach ($list as $p) {
                        yield array_merge([$p[0], (int) $n], array_slice($p, 1));
                    }
                }
            })()] : null;
        case 'extracted':
            $e = audit_read_file($dir . '/extract.json', null);
            return is_array($e) && $e['rows'] ? [array_merge(['URL'], array_column($e['rules'], 'name')), array_map(fn($r) => array_merge([$r[1]], array_map(fn($v) => implode(' | ', $v), $r[2])), $e['rows'])] : null;
        case 'speed':
            $psi = (array) (audit_read_file($dir . '/speed.json', [])['psi'] ?? []);
            $rows = [];
            foreach ($psi as $u => $d) {
                foreach (['mobile', 'desktop'] as $s) {
                    if (!empty($d[$s]['ok'])) {
                        $l = $d[$s]['lab'];
                        $sc = $d[$s]['scores'];
                        $rows[] = [$u, ucfirst($s), $sc['performance'], $sc['accessibility'], $sc['best-practices'], $sc['seo'], $l['lcpMs'], $l['cls'], $l['tbtMs'], $l['fcpMs'], $l['speedIndexMs'], $l['bytes']];
                    }
                }
            }
            return $rows ? [['URL', 'Device', 'Performance', 'Accessibility', 'Best practices', 'SEO', 'LCP (ms)', 'CLS', 'TBT (ms)', 'FCP (ms)', 'Speed Index (ms)', 'Page weight (bytes)'], $rows] : null;
        case 'indexing':
            $rows = [];
            foreach (audit_read_file($dir . '/inspect.json', []) as $u => $r) {
                $rows[] = [$u, $r['verdict'] ?? '', $r['coverageState'] ?? ($r['error'] ?? ''), $r['googleCanonical'] ?? '', $r['userCanonical'] ?? '', $r['lastCrawlTime'] ?? '', $r['robotsTxtState'] ?? '', $r['indexingState'] ?? ''];
            }
            return $rows ? [['URL', 'Verdict', 'Coverage', 'Google canonical', 'Declared canonical', 'Last crawl', 'robots.txt', 'Indexing allowed'], $rows] : null;
        case 'lost':
            $rows = array_map(fn($r) => [$r['url'], $r['status'] ?: 'no response', $r['archived'] ?? '', $r['suggest'] ?? ''], (array) (audit_read_file($dir . '/lost.json', [])['rows'] ?? []));
            return $rows ? [['Lost URL', 'Status now', 'Last archived', 'Suggested redirect'], $rows] : null;
        case 'changes':
            $p = (string) ($x['sum']['prevRunId'] ?? '');
            if ($p === '' || !is_file(audit_run_dir($x['siteId'], $p) . '/summary.json')) {
                return null;
            }
            return audit_changes_table(audit_compare_runs($x['siteId'], $p, (string) $x['sum']['runId']));
    }
    return null;
}

function audit_issue_defs_rows(): array
{
    $o = [];
    foreach (audit_issue_defs() as $k => $d) {
        $o[] = ['id' => $k, 'title' => $d[2]];
    }
    return $o;
}

function audit_changes_table(array $cmp): ?array
{
    return $cmp['rows'] ? [['Change', 'URL', 'Before', 'Now'], array_map(fn($r) => [AUDIT_CHANGE_KINDS[$r['kind']], $r['url'], $r['from'] ?? '', $r['to'] ?? ''], $cmp['rows'])] : null;
}

/** Every broken link with the page it is on. Menu and footer links are listed once with the number of pages. */
function audit_broken_table(array $x): ?array
{
    $links = audit_read_file($x['dir'] . '/links.json', null);
    if (!is_array($links)) {
        return null;
    }
    $bad = array_filter($links, fn($l) => $l[7] === 'broken');
    if (!$bad) {
        return null;
    }
    $urls = audit_read_file($x['dir'] . '/urls.json', []);
    return [['Broken link', 'Status', 'Kind', 'Link text', 'Position', 'Page with the link', 'Pages with this link'], (function () use ($bad, $urls, $x) {
        $many = [];
        foreach ($bad as $l) {
            if ($l[2] === AUDIT_L_CONTENT && $l[4] > 3) {
                $many[$l[0] . "\x1f" . $l[1]] = $l;
                continue;
            }
            foreach ($l[2] === AUDIT_L_CONTENT ? $l[5] : array_slice($l[5], 0, 1) as $p) {
                yield [$l[0], $l[6] ?: 'no response', $l[8] ? 'Internal' : 'External', $l[1], AUDIT_POS_LABEL[$l[2]], $urls[$p][0] ?? '', $l[4]];
            }
        }
        if (!$many) {
            return;
        }
        $rows = [];
        audit_links_each($x['dir'], function (int $p, array $own) use ($many, $urls, &$rows) {
            foreach ($own as $t) {
                $l = $many[(is_int($t[0]) ? ($urls[$t[0]][0] ?? '') : $t[0]) . "\x1f" . $t[1]] ?? null;
                if ($l && count($rows) < 50000) {
                    $rows[] = [$l[0], $l[6] ?: 'no response', $l[8] ? 'Internal' : 'External', $l[1], AUDIT_POS_LABEL[0], $urls[$p][0] ?? '', $l[4]];
                }
            }
        });
        yield from $rows;
    })()];
}

/** Key facts of the audit as label and value. */
function audit_facts_rows(array $x): array
{
    $s = $x['sum'];
    $r = [
        ['Website', $s['home'] ?? ''], ['Audit finished', str_replace('T', ' ', substr((string) $s['finishedAt'], 0, 16)) . ' UTC'], ['Health score (0-100)', $s['score']],
        ['Previous health score', $s['prevScore'] ?? 'n/a'], ['URLs checked', $s['pages']], ['Indexable pages', $s['stats']['indexable'] ?? 'n/a'],
        ['Errors', $s['counts']['error']], ['Warnings', $s['counts']['warning']], ['Notices', $s['counts']['notice']],
    ];
    foreach ($s['categories'] as $c) {
        $r[] = ['Score: ' . $c['label'], $c['score']];
    }
    foreach ((array) ($s['stats']['status'] ?? []) as $k => $n) {
        $r[] = ['URLs answering ' . $k, $n];
    }
    if (!empty($s['links'])) {
        $r[] = ['Broken links to other websites', $s['links']['extBroken']];
    }
    if (!empty($s['partial'])) {
        $r[] = ['Note', 'The audit was stopped early, so not all pages were checked.'];
    }
    return $r;
}

function audit_sev_label(array $it): string
{
    return $it['info'] ? 'Info' : AUDIT_SEV_LABEL[$it['sev']];
}

/** Issues by group, groups in the usual order, the most severe issues first. */
function audit_issue_groups(array $items): array
{
    $g = [];
    foreach (array_keys(AUDIT_CATEGORIES) as $c) {
        $l = array_values(array_filter($items, fn($i) => $i['cat'] === $c));
        usort($l, fn($a, $b) => [$a['info'], AUDIT_SEV_RANK[$a['sev']]] <=> [$b['info'], AUDIT_SEV_RANK[$b['sev']]] ?: $b['count'] <=> $a['count']);
        if ($l) {
            $g[$c] = $l;
        }
    }
    return $g;
}

function audit_issue_change(array $i): string
{
    return $i['status'] === 'new' ? 'New' : ($i['status'] === 'persisting' && $i['prevCount'] !== $i['count'] ? 'Was ' . $i['prevCount'] : '');
}

/** List of issues with explanation. $where maps an issue to the file or tab that holds its URLs. */
function audit_issue_index_table(array $items, string $label, callable $where): array
{
    return [['Issue', 'Severity', 'Group', 'Affected URLs', 'Change', $label, 'Why it matters', 'How to fix'], array_map(fn($i) => [$i['title'], audit_sev_label($i), AUDIT_CATEGORIES[$i['cat']] ?? $i['cat'], $i['count'], audit_issue_change($i), $where($i), $i['why'], $i['fix']], $items)];
}

/** Workbook: overview with links, the issue list, one tab per group (or per issue of a single group), then the data tabs. */
function audit_workbook(array $x, array $items, array $tables): array
{
    $sevStyle = fn(array $i) => $i['info'] ? XLSX_GREY : ['error' => XLSX_RED, 'warning' => XLSX_AMBER, 'notice' => XLSX_BLUE][$i['sev']];
    $color = fn(array $l) => $l[0]['info'] ? 'FF94A3B8' : ['error' => 'FFE11D48', 'warning' => 'FFF59E0B', 'notice' => 'FF0EA5E9'][$l[0]['sev']];
    $groups = audit_issue_groups($items);
    $perIssue = count($groups) === 1 && !$tables;
    $tabs = []; // name => [issues, description]
    $of = []; // issue id => [tab name, first row]
    foreach ($groups as $c => $l) {
        foreach ($perIssue ? array_map(fn($i) => [$i], $l) : [$l] as $part) {
            $name = xlsx_unique($perIssue ? $part[0]['title'] : (AUDIT_TAB_LABEL[$c] ?? $c), array_merge(['Overview', 'All issues'], array_keys($tabs), array_column(AUDIT_DATA_TABLES, 1)));
            $tabs[$name] = $part;
            $row = 2;
            foreach ($part as $i) {
                $of[$i['id']] = [$name, $row];
                $row += count($i['urls']);
            }
        }
    }
    $data = [];
    foreach ($tables as $id) {
        if ($t = audit_data_table($x, $id)) {
            $data[AUDIT_DATA_TABLES[$id][1]] = [$id, $t];
        }
    }
    $link = fn(string $tab, int $row = 1, ?string $text = null) => ['v' => $text ?? $tab, 's' => XLSX_LINK, 'to' => "'" . str_replace("'", "''", $tab) . "'!A" . $row];

    $rows = [[['v' => 'Tabs in this file', 's' => XLSX_BOLD], ['v' => 'What it holds', 's' => XLSX_BOLD], ['v' => 'Rows', 's' => XLSX_BOLD]]];
    $rows[] = [$link('All issues'), 'Every issue with severity, reason and fix', count($items)];
    foreach ($tabs as $name => $l) {
        $rows[] = [$link($name), $perIssue ? 'All URLs with this issue' : implode(', ', array_map(fn($i) => $i['title'], array_slice($l, 0, 4))) . (count($l) > 4 ? ' and ' . (count($l) - 4) . ' more' : ''), array_sum(array_map(fn($i) => count($i['urls']), $l))];
    }
    foreach ($data as $name => $_) {
        $rows[] = [$link($name), 'Complete table', ''];
    }
    $rows[] = [];
    $rows[] = [['v' => 'Facts', 's' => XLSX_BOLD]];
    $sheets = ['Overview' => ['head' => ['Website audit', (string) ($x['sum']['home'] ?? ''), ''], 'rows' => array_merge($rows, audit_facts_rows($x)), 'widths' => [34, 74, 12], 'filter' => false, 'color' => 'FF101EC5']];

    $ordered = $groups ? array_merge(...array_values($groups)) : [];
    if ($ordered) {
        [$h, $r] = audit_issue_index_table($ordered, 'Tab', fn($i) => $link($of[$i['id']][0], $of[$i['id']][1]));
        foreach ($r as $k => &$row) {
            $row[1] = ['v' => $row[1], 's' => $sevStyle($ordered[$k])];
            $row[6] = ['v' => $row[6], 's' => XLSX_WRAP];
            $row[7] = ['v' => $row[7], 's' => XLSX_WRAP];
        }
        unset($row);
        $sheets['All issues'] = ['head' => $h, 'rows' => $r, 'widths' => [46, 11, 30, 14, 10, 24, 64, 64], 'color' => 'FF101EC5'];
    } else {
        array_splice($sheets['Overview']['rows'], 1, 1);
    }
    foreach ($tabs as $name => $l) {
        $rows = (function () use ($x, $l, $sevStyle) {
            foreach ($l as $it) {
                [, $r] = audit_issue_table($x, $it);
                foreach ($r as $row) {
                    yield array_merge([$it['title'], ['v' => audit_sev_label($it), 's' => $sevStyle($it)]], $row, [$it['fix']]);
                }
            }
        })();
        $sheets[$name] = ['head' => array_merge(['Issue', 'Severity'], audit_issue_table($x, ['urls' => [], 'id' => '', 'status' => null])[0], ['How to fix']), 'rows' => $rows, 'widths' => [40, 11, 60, 50, 12, 40], 'color' => $color($l)];
    }
    foreach ($data as $name => [$id, $t]) {
        $sheets[$name] = ['head' => $t[0], 'rows' => $t[1], 'widths' => [$id === 'changes' ? 18 : 60, $id === 'changes' ? 60 : 24], 'color' => 'FF64748B'];
    }
    return $sheets;
}

/** Which downloads exist for this audit: issues per category and the data tables that hold something. */
function audit_export_options(string $siteId, string $dir): array
{
    $x = audit_export_ctx($siteId, $dir);
    $tables = [];
    foreach (AUDIT_DATA_TABLES as $id => [$file, $label]) {
        if ($id === 'changes') {
            $ok = $x['hasPrev'];
        } elseif ($id === 'broken') {
            $ok = array_filter($x['items'], fn($i) => $i['id'] === 'broken_links' || $i['id'] === 'ext_broken') && is_file($dir . '/links.json');
        } else {
            $ok = audit_data_table($x, $id) !== null;
        }
        if ($ok) {
            $tables[] = ['id' => $id, 'label' => $label];
        }
    }
    return ['issues' => array_map(fn($i) => ['id' => $i['id'], 'title' => $i['title'], 'sev' => $i['sev'], 'cat' => $i['cat'], 'info' => $i['info'], 'count' => $i['count']], $x['items']), 'tables' => $tables, 'zip' => class_exists('ZipArchive')];
}

function audit_send_file(string $path, string $name, string $type): void
{
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: ' . $type);
    header('Content-Disposition: attachment; filename="' . $name . '"');
    header('Content-Length: ' . filesize($path));
    header('Cache-Control: no-store');
    readfile($path);
    @unlink($path);
    exit;
}

function audit_send_csv(string $name, array $table): void
{
    http_response_code(200);
    header('Content-Type: text/csv; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $name . '.csv"');
    header('Cache-Control: no-store');
    $h = fopen('php://output', 'w');
    audit_csv_put($h, $table[0], $table[1]);
    fclose($h);
    exit;
}

/**
 * GET export/<type>?run=: issues (CSV of ?issue=, ?issues=a,b or all), <data table id> (CSV), zip and xlsx.
 * zip takes ?issues=all|none|a,b and ?tables=all|none|a,b.
 */
function audit_export(string $siteId, string $dir, string $type, array $site): void
{
    @set_time_limit(240);
    $x = audit_export_ctx($siteId, $dir);
    $slug = audit_slug((string) ($site['domain'] ?? 'site'));
    $date = substr((string) ($x['sum']['finishedAt'] ?? gmdate('c')), 0, 10);
    $pick = function (string $param, array $known) {
        $v = trim((string) ($_GET[$param] ?? 'all'));
        return $v === 'all' || $v === '' ? $known : ($v === 'none' ? [] : array_values(array_intersect($known, explode(',', $v))));
    };
    $ids = $pick('issues', array_column($x['items'], 'id'));
    $items = array_values(array_filter($x['items'], fn($i) => in_array($i['id'], $ids, true)));

    if ($type === 'issues') {
        $only = (string) ($_GET['issue'] ?? (count($items) === 1 ? $items[0]['id'] : ''));
        if ($only !== '') {
            foreach ($x['items'] as $it) {
                if ($it['id'] === $only) {
                    audit_send_csv("{$slug}-" . audit_slug($it['title']) . "-{$date}", audit_issue_table($x, $it));
                }
            }
            json_error(404, 'NO_ISSUE', 'This issue is not in the selected audit.');
        }
        audit_send_csv("{$slug}-issues-{$date}", audit_issues_table($x, $items));
    }
    if (isset(AUDIT_DATA_TABLES[$type])) {
        $part = '';
        if ($type === 'pages') { // the page table as filtered and sorted on the screen
            $all = count($x['pages']);
            $x['pages'] = audit_pages_filter($x['pages'], $_GET + ['sort' => 'issues']);
            $part = count($x['pages']) < $all ? '-filtered' : '';
        }
        $t = audit_data_table($x, $type);
        if ($t === null) {
            json_error(404, 'NO_DATA', 'This audit has no data for this file.' . (is_file($dir . '/pages.ndjson') ? '' : ' Detailed data is kept for the last ' . AUDIT_KEEP_DETAIL_RUNS . ' audits.'));
        }
        audit_send_csv("{$slug}-" . AUDIT_DATA_TABLES[$type][0] . "{$part}-{$date}", $t);
    }
    if ($type !== 'zip' && $type !== 'xlsx') {
        json_error(404, 'NOT_FOUND', 'Unknown export.');
    }
    if (!class_exists('ZipArchive')) {
        json_error(501, 'NO_ZIP', 'The PHP zip extension is not enabled on this server, so ZIP and Excel files cannot be made. CSV files still work.');
    }
    $tables = $pick('tables', array_keys(AUDIT_DATA_TABLES));
    $out = (string) tempnam(sys_get_temp_dir(), 'aud');

    if ($type === 'xlsx') {
        xlsx_write($out, audit_workbook($x, $items, $tables));
        $cats = array_unique(array_column($items, 'cat'));
        audit_send_file($out, $slug . '-' . (count($cats) === 1 && !$tables ? audit_slug(AUDIT_CATEGORIES[$cats[0]] ?? $cats[0]) : 'website-audit') . "-{$date}.xlsx", 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }

    $zip = new ZipArchive();
    if ($zip->open($out, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        json_error(500, 'ZIP_FAILED', 'The ZIP file could not be created.');
    }
    $root = "{$slug}-website-audit-{$date}/";
    $tmp = [];
    $names = [];
    $put = function (string $name, array $t) use ($zip, $root, &$tmp, &$names) {
        $f = (string) tempnam(sys_get_temp_dir(), 'csv');
        $h = fopen($f, 'wb');
        $n = audit_csv_put($h, $t[0], $t[1]);
        fclose($h);
        $tmp[] = $f;
        $zip->addFile($f, $root . $name);
        $names[] = [$name, $n];
    };
    $put('01-summary.csv', [['Fact', 'Value'], audit_facts_rows($x)]);
    if ($items) {
        $file = fn($c) => 'issues/' . audit_slug(AUDIT_CATEGORIES[$c] ?? $c) . '.csv';
        $groups = audit_issue_groups($items);
        $put('02-issue-list.csv', audit_issue_index_table(array_merge(...array_values($groups)), 'File', fn($i) => $file($i['cat'])));
        foreach ($groups as $c => $l) {
            $put($file($c), audit_issues_table($x, $l));
        }
    }
    foreach ($tables as $id) {
        if ($t = audit_data_table($x, $id)) {
            $put('data/' . AUDIT_DATA_TABLES[$id][0] . '.csv', $t);
        }
    }
    $txt = "Site audit data\r\n" . ($x['sum']['home'] ?? '') . "\r\nAudit of {$date}\r\n\r\nStart with 02-issue-list.csv: it lists every issue with its severity, the number of affected URLs, how to fix it and the name of its file.\r\nThe folder \"issues\" has one file per group of similar issues with all affected URLs. The folder \"data\" has the complete tables.\r\nAll files open in Excel, Google Sheets and Numbers.\r\n\r\nFiles\r\n";
    foreach ($names as [$n, $c]) {
        $txt .= str_pad((string) $c, 7, ' ', STR_PAD_LEFT) . " rows  {$n}\r\n";
    }
    $zip->addFromString($root . 'README.txt', $txt);
    $ok = $zip->close();
    array_map('unlink', $tmp);
    if (!$ok) {
        json_error(500, 'ZIP_FAILED', 'The ZIP file could not be written. Check the free disk space of the server.');
    }
    audit_send_file($out, "{$slug}-website-audit-{$date}.zip", 'application/zip');
}
