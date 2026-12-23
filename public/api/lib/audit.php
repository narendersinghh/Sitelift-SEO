<?php
declare(strict_types=1);

/*
 * Site audit module: /api/audit/<siteId>/<r2>/<r3>.
 *
 * A run is a resumable job split into phases (init, sitemaps, crawl, images, gsc, analyze, speed,
 * inspect, finalize). The browser drives it by calling POST .../step while the screen is open; the
 * hourly scheduler (audit_cron_task) continues it otherwise and starts scheduled runs.
 *
 * Data: module_dir('audit', siteId)/
 *   settings.json        audit settings (see audit_settings)
 *   current.json         {runId} of the newest run (running or finished)
 *   runs.json            finished runs (summary rows, newest first; limits in audit_compare.php)
 *   last_start.json      start of the last full audit (the schedule counts from it)
 *   inspect_quota.json   URL Inspection calls used today (Pacific day)
 *   (research websites, ids "ext-...": no schedule, robots.txt always respected, no URL Inspection,
 *   start limits in audit_extra.php; lost.json and domain.json are written for every run)
 *   <runId>/             run files (see audit_crawl.php), plus issues.json, summary.json,
 *                        pages_index.json, speed.json, inspect.json, gsc_pages.json after analysis
 */

require_once __DIR__ . '/audit_fetch.php';
require_once __DIR__ . '/audit_parse.php';
require_once __DIR__ . '/audit_checks.php';
require_once __DIR__ . '/audit_crawl.php';
require_once __DIR__ . '/audit_analyze.php';
require_once __DIR__ . '/audit_google.php';
require_once __DIR__ . '/audit_extra.php';
require_once __DIR__ . '/audit_links.php';
require_once __DIR__ . '/audit_insights.php';
require_once __DIR__ . '/audit_compare.php';
require_once __DIR__ . '/audit_export.php';
require_once __DIR__ . '/audit_shots.php';

const AUDIT_PHASES = [
    'init' => ['Checking the homepage, robots.txt and HTTPS', 2],
    'sitemaps' => ['Reading sitemaps', 4],
    'crawl' => ['Crawling pages', 61],
    'images' => ['Checking image sizes', 3],
    'extlinks' => ['Checking links to other websites', 4],
    'gsc' => ['Reading Search Console pages', 1],
    'analyze' => ['Analysing pages', 3],
    'insights' => ['Building the link and content reports', 1],
    'history' => ['Checking lost URLs in the Wayback Machine', 3],
    'domain' => ['Checking domain health', 1],
    'speed' => ['Running PageSpeed and CrUX', 10],
    'shots' => ['Taking screenshots', 1],
    'inspect' => ['Running URL Inspection', 5],
    'finalize' => ['Scoring', 1],
];

/* -------------------------------- Settings -------------------------------- */

function audit_default_settings(): array
{
    return ['maxPages' => 500, 'maxDepth' => 10, 'include' => [], 'exclude' => [], 'crawlDelay' => 0, 'respectRobots' => true, 'concurrency' => 3,
        'psiLimit' => 10, 'inspectLimit' => 100, 'schedule' => 'off', 'lostUrls' => true, 'extLimit' => 200, 'extract' => [], 'hidden' => []];
}

function audit_clean_settings(array $in, array $base): array
{
    $s = $base;
    $int = fn($v, $lo, $hi, $def) => is_numeric($v) ? max($lo, min($hi, (int) $v)) : $def;
    $s['maxPages'] = $int($in['maxPages'] ?? null, 1, 10000, $base['maxPages']);
    $s['maxDepth'] = $int($in['maxDepth'] ?? null, 1, 20, $base['maxDepth']);
    $s['concurrency'] = $int($in['concurrency'] ?? null, 1, 4, $base['concurrency']);
    $s['psiLimit'] = $int($in['psiLimit'] ?? null, 0, 30, $base['psiLimit']);
    $s['extLimit'] = $int($in['extLimit'] ?? null, 0, 1000, $base['extLimit']);
    $s['inspectLimit'] = $int($in['inspectLimit'] ?? null, 0, AUDIT_INSPECT_DAILY_CAP, $base['inspectLimit']);
    $s['crawlDelay'] = is_numeric($in['crawlDelay'] ?? null) ? max(0, min(30, round((float) $in['crawlDelay'], 1))) : $base['crawlDelay'];
    if (array_key_exists('respectRobots', $in)) {
        $s['respectRobots'] = (bool) $in['respectRobots'];
    }
    if (array_key_exists('lostUrls', $in)) {
        $s['lostUrls'] = (bool) $in['lostUrls'];
    }
    $s['extract'] = array_key_exists('extract', $in) ? audit_clean_extract($in['extract']) : $base['extract'];
    $s['hidden'] = array_key_exists('hidden', $in) ? audit_clean_hidden($in['hidden']) : $base['hidden'];
    if (in_array($in['schedule'] ?? null, ['off', 'weekly', 'monthly'], true)) {
        $s['schedule'] = $in['schedule'];
    }
    foreach (['include', 'exclude'] as $k) {
        if (array_key_exists($k, $in)) {
            $v = is_array($in[$k]) ? $in[$k] : preg_split('/\r?\n/', (string) $in[$k]);
            $s[$k] = array_values(array_slice(array_filter(array_map(fn($x) => mb_substr(trim((string) $x), 0, 200), $v), fn($x) => $x !== ''), 0, 50));
        }
    }
    return $s;
}

function audit_settings(string $siteId): array
{
    $s = audit_clean_settings((array) module_read('audit', $siteId, 'settings', []), audit_default_settings());
    if (is_target_id($siteId)) {
        // Research websites (not owned by the workspace): on demand only, always polite, no Search Console.
        $s['schedule'] = 'off';
        $s['respectRobots'] = true;
        $s['concurrency'] = min(2, (int) $s['concurrency']);
        $s['inspectLimit'] = 0;
    }
    return $s;
}

/* --------------------------------- Runs --------------------------------- */

function audit_run_dir(string $siteId, string $runId): string
{
    return module_dir('audit', $siteId) . '/' . preg_replace('/[^a-z0-9]/i', '', $runId);
}

function audit_state_load(string $siteId, string $runId): ?array
{
    $dir = audit_run_dir($siteId, $runId);
    $s = audit_read_file($dir . '/state.json', null);
    if (!is_array($s)) {
        return null;
    }
    $s['dir'] = $dir;
    return $s;
}

function audit_state_save(array $state): void
{
    $dir = $state['dir'];
    unset($state['dir']);
    $state['updatedAt'] = gmdate('c');
    audit_write_file($dir . '/state.json', $state);
}

function audit_current(string $siteId): ?array
{
    $c = module_read('audit', $siteId, 'current', null);
    return is_array($c) && !empty($c['runId']) ? audit_state_load($siteId, (string) $c['runId']) : null;
}

function audit_runs(string $siteId): array
{
    return (array) module_read('audit', $siteId, 'runs', []);
}

function audit_fail(array &$state, string $msg): void
{
    $state['status'] = 'failed';
    $state['error'] = $msg;
    $state['finishedAt'] = gmdate('c');
}

/**
 * Start a run. $o: label (name of the audit), urls (list audit: only these URLs are checked), or sitemap (sitemap
 * audit: only the URLs in the website's sitemaps; the value is one sitemap's address, or '' to find them).
 * Returns the new state, or an error string when one is already running.
 */
function audit_start(array $site, string $trigger, ?array $me = null, array $o = [])
{
    $siteId = (string) $site['id'];
    return with_lock('audit-run-' . $siteId, function () use ($site, $siteId, $trigger, $me, $o) {
        $cur = audit_current($siteId);
        if ($cur && in_array($cur['status'], ['running'], true)) {
            return 'An audit is already running for this website.';
        }
        $runId = 'r' . gmdate('YmdHis') . bin2hex(random_bytes(2));
        $dir = audit_run_dir($siteId, $runId);
        @mkdir($dir, 0775, true);
        $state = [
            'id' => $runId, 'siteId' => $siteId, 'status' => 'running', 'phase' => 'init', 'trigger' => $trigger,
            'startedAt' => gmdate('c'), 'finishedAt' => null, 'startedBy' => $me ? (string) ($me['name'] ?? $me['email'] ?? '') : 'Scheduler',
            'settings' => audit_settings($siteId), 'crawl' => [], 'speed' => [], 'inspect' => [], 'notes' => [], 'dir' => $dir,
            'label' => mb_substr(trim((string) ($o['label'] ?? '')), 0, 80), 'mode' => 'site',
        ];
        if (!empty($o['urls'])) {
            $state['mode'] = 'list';
            $state['listCount'] = count($o['urls']);
            $state['listKey'] = substr(md5(implode("\n", $o['urls'])), 0, 12);
            $state['settings'] = ['maxPages' => count($o['urls']), 'maxDepth' => 0, 'include' => [], 'exclude' => [], 'lostUrls' => false] + $state['settings'];
            audit_write_file($dir . '/list.json', $o['urls']);
        } elseif (isset($o['sitemap'])) {
            $state['mode'] = 'sitemap';
            $state['sitemapUrl'] = (string) $o['sitemap'];
            $state['listKey'] = $state['sitemapUrl'] === '' ? '' : substr(md5($state['sitemapUrl']), 0, 12);
            $state['settings'] = ['maxDepth' => 0, 'lostUrls' => false] + $state['settings'];
        } else {
            module_write('audit', $siteId, 'last_start', ['at' => $state['startedAt']]);
        }
        audit_state_save($state);
        module_write('audit', $siteId, 'current', ['runId' => $runId]);
        return $state;
    });
}

/**
 * Advance the current run for up to $budget seconds. Only one step runs at a time per website
 * (a second caller gets 'busy' immediately instead of waiting).
 */
function audit_step(array $site, float $budget): array
{
    $siteId = (string) $site['id'];
    $fp = @fopen(data_dir() . '/.lock-audit-step-' . preg_replace('/[^a-z0-9_-]/i', '', $siteId), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        if ($fp) {
            fclose($fp);
        }
        return ['busy' => true];
    }
    ignore_user_abort(true);
    @set_time_limit((int) $budget + 150);
    try {
        $state = audit_current($siteId);
        if (!$state || $state['status'] !== 'running') {
            return ['idle' => true];
        }
        if (is_file($state['dir'] . '/cancel.flag')) {
            audit_cancel_now($siteId, $state);
            return ['cancelled' => true];
        }
        if (!empty($state['pausedUntil']) && $state['pausedUntil'] > time() && !is_file($state['dir'] . '/stop.flag')) {
            return ['paused' => true];
        }
        unset($state['pausedUntil'], $state['note']);
        $deadline = microtime(true) + $budget;
        $guard = 0;
        while ($state['status'] === 'running' && microtime(true) < $deadline - 2 && $guard++ < 20) {
            if (is_file($state['dir'] . '/stop.flag') && empty($state['partial'])) {
                $state['partial'] = true;
                @unlink($state['dir'] . '/stop.flag');
                if (in_array($state['phase'], ['init', 'sitemaps'], true)) {
                    audit_fail($state, 'Stopped before any page was crawled.');
                    break;
                }
                if (in_array($state['phase'], ['crawl', 'images', 'extlinks'], true)) {
                    if ($state['phase'] === 'crawl') {
                        $state['crawl']['notCrawled'] = $state['crawl']['queued'] ?? 0;
                    }
                    $state['phase'] = 'gsc';
                }
            }
            $phase = $state['phase'];
            try {
                switch ($phase) {
                    case 'init':
                        audit_phase_init($state, $site, $deadline);
                        break;
                    case 'sitemaps':
                        audit_phase_sitemaps($state, $deadline);
                        break;
                    case 'crawl':
                        audit_phase_crawl($state, $deadline);
                        break;
                    case 'images':
                        audit_phase_images($state, $deadline);
                        break;
                    case 'extlinks':
                        audit_phase_extlinks($state, $deadline);
                        break;
                    case 'insights':
                        audit_phase_insights($state);
                        break;
                    case 'gsc':
                        audit_phase_gsc($state, $site, $deadline);
                        break;
                    case 'analyze':
                        audit_phase_analyze($state, $deadline);
                        break;
                    case 'history':
                        if (!empty($state['partial']) || !audit_is_whole($state)) {
                            $state['history'] = ['skipped' => audit_is_whole($state) ? 'stopped' : $state['mode']];
                            $state['phase'] = 'domain';
                        } else {
                            audit_phase_history($state, $site, $deadline);
                        }
                        break;
                    case 'domain':
                        if (audit_is_list($state)) {
                            $state['phase'] = 'speed';
                            break;
                        }
                        audit_phase_domain($state, $site, $deadline);
                        break;
                    case 'speed':
                        if (!empty($state['partial'])) {
                            $state['speed']['skipped'] = 'stopped';
                            $state['phase'] = 'inspect';
                        } else {
                            audit_phase_speed($state, $site, $deadline);
                        }
                        break;
                    case 'shots':
                        audit_phase_shots($state);
                        break;
                    case 'inspect':
                        if (module_is_external($site)) {
                            $state['inspect']['skipped'] = 'external';
                            $state['phase'] = 'finalize';
                        } elseif (!empty($state['partial'])) {
                            $state['inspect']['skipped'] = 'stopped';
                            $state['phase'] = 'finalize';
                        } else {
                            audit_phase_inspect($state, $site, $deadline);
                        }
                        break;
                    case 'finalize':
                        audit_phase_finalize($state);
                        break;
                    default:
                        audit_fail($state, 'Unknown phase ' . $phase . '.');
                }
            } catch (Throwable $e) {
                error_log('Sitelift audit: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
                if (function_exists('log_error_event')) {
                    log_error_event('backend', 'Site audit (' . $phase . '): ' . $e->getMessage(), $e->getFile() . ':' . $e->getLine());
                }
                audit_fail($state, 'The audit stopped with an error while ' . strtolower(AUDIT_PHASES[$phase][0] ?? $phase) . ': ' . $e->getMessage());
            }
            if (is_file($state['dir'] . '/cancel.flag')) {
                audit_cancel_now($siteId, $state);
                return ['cancelled' => true];
            }
            audit_state_save($state);
            $stopAsked = is_file($state['dir'] . '/stop.flag') && empty($state['partial']);
            if (!empty($state['pausedUntil']) || ($state['phase'] === $phase && !$stopAsked)) {
                break; // paused, or the phase used its time
            }
        }
        return ['state' => $state];
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

/** Delete a run's folder and point "current" back at the newest finished run. */
function audit_cancel_now(string $siteId, array $state): void
{
    audit_rmdir($state['dir']);
    $runs = audit_runs($siteId);
    module_write('audit', $siteId, 'current', $runs ? ['runId' => $runs[0]['id']] : []);
}

function audit_rmdir(string $dir): void
{
    if (!is_dir($dir)) {
        return;
    }
    foreach (scandir($dir) ?: [] as $f) {
        if ($f !== '.' && $f !== '..') {
            @unlink($dir . '/' . $f);
        }
    }
    @rmdir($dir);
}

/* -------------------------------- Finalize -------------------------------- */

function audit_phase_finalize(array &$state): void
{
    $dir = $state['dir'];
    $siteId = $state['siteId'];
    $defs = audit_issue_defs();
    $rows = audit_read_file($dir . '/pages_base.json', []);
    $byUrl = [];
    $states = [];
    foreach ($rows as $r) {
        $byUrl[$r['url']] = $r['id'];
        $states[$r['id']] = $r['state'];
    }
    $all = audit_read_file($dir . '/issues_base.json', []);
    foreach (audit_google_issues($state, $byUrl, $states) as $k => $inst) {
        $all[$k] = array_merge($all[$k] ?? [], $inst);
    }
    foreach (audit_extra_issues($state) as $k => $inst) {
        $all[$k] = array_merge($all[$k] ?? [], $inst);
    }
    $ins = audit_read_file($dir . '/insights.json', []);
    foreach ((array) ($ins['issues'] ?? []) as $k => $inst) {
        $all[$k] = array_merge($all[$k] ?? [], $inst);
    }
    $rules = audit_settings($siteId)['hidden'];
    $hiddenCount = 0;
    $all = audit_apply_hidden($all, $rules, $hiddenCount);
    $n = count($rows);
    $score = audit_score($all, $n);

    // Previous finished run for the comparison.
    $runs = audit_runs($siteId);
    $prev = null;
    $prevIssues = [];
    $prevCov = null;
    foreach ($runs as $r) {
        if ($r['id'] !== $state['id'] && ($r['status'] ?? '') === 'done' && (string) $r['startedAt'] < (string) $state['startedAt'] && audit_same_kind($r, $state)) {
            $prev = $r;
            $pd = audit_run_dir($siteId, $r['id']);
            foreach (audit_read_file($pd . '/issues.json', []) as $it) {
                if ($inst = audit_apply_hidden([$it['id'] => $it['urls']], $rules)[$it['id']] ?? []) {
                    $prevIssues[$it['id']] = array_column($inst, 0, 1);
                }
            }
            $prevCov = audit_coverage($pd, audit_read_file($pd . '/summary.json', []), audit_read_file($pd . '/pages_index.json', []));
            break;
        }
    }

    // "New" and "fixed" only count where both audits looked: the same page, and the data source of the check.
    $cov = audit_coverage($dir, ['checks' => AUDIT_CHECKS_VERSION, 'links' => $ins['links'] ?? null] + $state, $rows);
    $covered = fn(?array $c, string $k, array $set) => $c === null ? [] : array_filter($set, fn($id, $u) => audit_covers($c, $k, (string) $u, $id), ARRAY_FILTER_USE_BOTH);

    $items = [];
    $sevCounts = ['error' => 0, 'warning' => 0, 'notice' => 0];
    $sevTypes = ['error' => 0, 'warning' => 0, 'notice' => 0];
    $pageIssues = [];
    $newInst = 0;
    foreach ($all as $k => $inst) {
        $def = $defs[$k] ?? null;
        if (!$def || !$inst) {
            continue;
        }
        $seen = [];
        $uniq = [];
        foreach ($inst as $i) {
            $key = (string) $i[1] . '|' . $i[2];
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $uniq[] = $i;
            if ($i[0] !== null && $i[0] >= 0) {
                $pageIssues[$i[0]][$k] = true;
            }
        }
        $urlsNow = array_column($uniq, 0, 1);
        $prevSet = $prevIssues[$k] ?? null;
        $newCount = count($covered($prevCov, (string) $k, array_diff_key($urlsNow, $prevSet ?? [])));
        $fixedCount = count($covered($cov, (string) $k, array_diff_key($prevSet ?? [], $urlsNow)));
        $cmp = $prev && ($prevSet !== null || $newCount > 0);
        if ($cmp) {
            $newInst += $newCount;
        }
        $info = array_key_exists(5, $def) && (float) $def[5] === 0.0;
        $items[] = [
            'id' => $k, 'sev' => $def[0], 'cat' => $def[1], 'title' => $def[2], 'why' => $def[3], 'fix' => $def[4], 'info' => $info,
            'count' => count($uniq), 'site' => $uniq[0][0] === -1, 'status' => !$cmp ? null : ($prevSet === null ? 'new' : 'persisting'),
            'prevCount' => $prevSet === null ? 0 : count($prevSet), 'newCount' => $cmp ? $newCount : null, 'fixedCount' => $cmp ? $fixedCount : null,
            'urls' => $uniq,
        ];
        $sevCounts[$def[0]] += count($uniq);
        $sevTypes[$def[0]]++;
    }
    $rank = ['error' => 0, 'warning' => 1, 'notice' => 2];
    usort($items, fn($a, $b) => [$a['info'], $rank[$a['sev']], -$a['count']] <=> [$b['info'], $rank[$b['sev']], -$b['count']]);
    $fixed = [];
    $fixedInst = 0;
    foreach ($prevIssues as $k => $set) {
        $now = array_values(array_filter($items, fn($i) => $i['id'] === $k));
        if (!$now && isset($defs[$k])) {
            $gone = count($covered($cov, (string) $k, $set));
            if ($gone === count($set)) {
                $fixed[] = ['id' => $k, 'sev' => $defs[$k][0], 'cat' => $defs[$k][1], 'title' => $defs[$k][2], 'prevCount' => count($set)];
            }
            $fixedInst += $gone;
        } elseif ($now) {
            $fixedInst += (int) $now[0]['fixedCount'];
        }
    }
    audit_write_file($dir . '/issues.json', $items);

    // Page table with per-page issue counts.
    foreach ($rows as &$r) {
        $ids = array_keys($pageIssues[$r['id']] ?? []);
        $r['issues'] = $ids;
        $r['e'] = count(array_filter($ids, fn($k) => $defs[$k][0] === 'error'));
        $r['w'] = count(array_filter($ids, fn($k) => $defs[$k][0] === 'warning'));
        $r['n'] = count(array_filter($ids, fn($k) => $defs[$k][0] === 'notice'));
    }
    unset($r);
    audit_write_file($dir . '/pages_index.json', $rows);

    // Category scores.
    $cats = [];
    foreach (AUDIT_CATEGORIES as $cid => $label) {
        $c = ['id' => $cid, 'label' => $label, 'error' => 0, 'warning' => 0, 'notice' => 0, 'issues' => 0];
        foreach ($items as $it) {
            if ($it['cat'] === $cid && !$it['info']) {
                $c[$it['sev']] += $it['count'];
                $c['issues']++;
            }
        }
        $c['score'] = audit_score($all, $n, $cid)['score'];
        $cats[] = $c;
    }
    $top = array_slice(array_values(array_filter($items, fn($i) => !$i['info'])), 0, 10);
    $top = array_map(fn($i) => ['id' => $i['id'], 'title' => $i['title'], 'sev' => $i['sev'], 'cat' => $i['cat'], 'count' => $i['count'], 'status' => $i['status'], 'prevCount' => $i['prevCount']], $top);

    $summary = [
        'runId' => $state['id'], 'siteId' => $siteId, 'startedAt' => $state['startedAt'], 'finishedAt' => !empty($state['finishedAt']) ? $state['finishedAt'] : gmdate('c'), 'trigger' => $state['trigger'], 'partial' => !empty($state['partial']),
        'home' => $state['home'] ?? null, 'https' => $state['https'] ?? null,
        'score' => $score['score'], 'scoreDetail' => $score, 'prevScore' => $prev['score'] ?? null, 'prevRunId' => $prev['id'] ?? null, 'prevFinishedAt' => $prev['finishedAt'] ?? null,
        'pages' => $n, 'counts' => $sevCounts, 'types' => $sevTypes, 'categories' => $cats, 'top' => $top,
        'compare' => $prev ? ['newTypes' => count(array_filter($items, fn($i) => $i['status'] === 'new')), 'fixedTypes' => count($fixed), 'persistingTypes' => count(array_filter($items, fn($i) => $i['status'] === 'persisting')), 'newInstances' => $newInst, 'fixedInstances' => $fixedInst] : null,
        'fixed' => $fixed,
        'stats' => $state['stats'] ?? [],
        'crawl' => ['fetched' => $state['crawl']['fetched'] ?? 0, 'limitHit' => !empty($state['crawl']['limitHit']), 'notCrawled' => $state['crawl']['notCrawled'] ?? 0, 'abort' => $state['crawl']['abort'] ?? null, 'delay' => $state['crawl']['delay'] ?? 0, 'slow' => !empty($state['crawl']['slow'])],
        'robots' => audit_robots_public($state),
        'sitemaps' => array_map(fn($f) => ['url' => $f['url'], 'source' => $f['source'], 'kind' => $f['kind'], 'status' => $f['status'], 'urls' => $f['urls'], 'sitemaps' => $f['sitemaps'], 'gz' => $f['gz'], 'errors' => $f['errors'], 'warnings' => $f['warnings'] ?? [], 'final' => $f['final'] ?? null, 'bytes' => $f['bytes']], $state['sitemaps']['files'] ?? []),
        'variants' => $state['variants'] ?? [], 'probe404' => isset($state['probe404']) ? ['url' => $state['probe404']['url'], 'status' => $state['probe404']['status'], 'final' => $state['probe404']['final']] : null,
        'gsc' => $state['gsc'] ?? ['connected' => false],
        'cwv' => audit_cwv_summary($dir),
        'speed' => ['sample' => count($state['speed']['sample'] ?? []), 'done' => $state['speed']['done'] ?? 0, 'skipped' => $state['speed']['skipped'] ?? null, 'error' => $state['speed']['error'] ?? null],
        'indexing' => audit_indexing_summary($dir, $state),
        'notes' => array_values(array_unique($state['notes'] ?? [])),
        'settings' => $state['settings'],
        'external' => is_target_id($siteId),
        'mode' => $state['mode'] ?? 'site', 'label' => $state['label'] ?? '', 'listCount' => $state['listCount'] ?? null, 'listKey' => $state['listKey'] ?? '', 'sitemapUrl' => $state['sitemapUrl'] ?? '', 'checks' => $ins ? AUDIT_CHECKS_VERSION : 1,
        'js' => $ins['js'] ?? null, 'links' => $ins['links'] ?? null, 'hidden' => $hiddenCount, 'shots' => audit_shots($dir),
    ] + audit_extra_summary($state);
    audit_write_file($dir . '/summary.json', $summary);

    $state['status'] = 'done';
    $state['phase'] = 'done';
    $state['finishedAt'] = $summary['finishedAt'];
    unset($state['inspect']['queue']);
    with_lock('audit-run-' . $siteId, function () use ($state, $summary, $siteId) {
        $runs = array_values(array_filter(audit_runs($siteId), fn($r) => $r['id'] !== $state['id']));
        $runs[] = ['id' => $state['id'], 'status' => 'done', 'trigger' => $state['trigger'], 'startedAt' => $state['startedAt'], 'finishedAt' => $summary['finishedAt'],
            'score' => $summary['score'], 'pages' => $summary['pages'], 'errors' => $summary['counts']['error'], 'warnings' => $summary['counts']['warning'], 'notices' => $summary['counts']['notice'], 'partial' => $summary['partial'],
            'label' => $summary['label'], 'mode' => $summary['mode'], 'listKey' => $state['listKey'] ?? '', 'startedBy' => $state['startedBy'] ?? ''];
        usort($runs, fn($a, $b) => strcmp((string) $b['startedAt'], (string) $a['startedAt']) ?: strcmp((string) $b['id'], (string) $a['id']));
        $runs = audit_prune_runs($siteId, $runs);
        module_write('audit', $siteId, 'runs', $runs);
        // Remove leftovers of failed or abandoned runs.
        $keep = array_flip(array_column($runs, 'id'));
        foreach (glob(module_dir('audit', $siteId) . '/r*', GLOB_ONLYDIR) ?: [] as $d) {
            $rid = basename($d);
            if (!isset($keep[$rid]) && $rid !== $state['id'] && filemtime($d . '/state.json') < time() - 86400 * 7) {
                audit_rmdir($d);
            }
        }
    });
}

/** robots.txt facts for the UI (no full rule lists). */
function audit_robots_public(array $state): array
{
    $out = [];
    foreach ($state['robots'] ?? [] as $origin => $r) {
        $out[] = ['origin' => $origin, 'status' => $r['status'], 'mode' => $r['mode'], 'group' => $r['self']['group'] ?? null, 'googleGroup' => $r['google']['group'] ?? null,
            'rules' => count($r['google']['rules'] ?? []), 'delay' => $r['self']['delay'] ?? null, 'sitemaps' => $r['sitemaps'] ?? [], 'error' => $r['error'] ?? ''];
    }
    return $out;
}

function audit_cwv_summary(string $dir): ?array
{
    $speed = audit_read_file($dir . '/speed.json', null);
    if (!is_array($speed)) {
        return null;
    }
    $origin = [];
    foreach (['phone', 'desktop'] as $ff) {
        $o = $speed['origin'][$ff] ?? null;
        if (is_array($o) && !empty($o['ok'])) {
            $m = $o['metrics'];
            $lcp = $m['largest_contentful_paint'] ?? null;
            $inp = $m['interaction_to_next_paint'] ?? null;
            $cls = $m['cumulative_layout_shift'] ?? null;
            $origin[$ff] = ['lcpMs' => $lcp, 'inpMs' => $inp, 'cls' => $cls, 'fcpMs' => $m['first_contentful_paint'] ?? null, 'ttfbMs' => $m['experimental_time_to_first_byte'] ?? null,
                'lcpRating' => audit_cwv_rating('lcp', $lcp), 'inpRating' => audit_cwv_rating('inp', $inp), 'clsRating' => audit_cwv_rating('cls', $cls),
                'passed' => audit_cwv_rating('lcp', $lcp) === 'good' && audit_cwv_rating('cls', $cls) === 'good' && in_array(audit_cwv_rating('inp', $inp), ['good', null], true)];
        } else {
            $origin[$ff] = null;
            $origin[$ff . 'Error'] = is_array($o) ? ($o['error'] ?? null) : null;
        }
    }
    $mob = [];
    $desk = [];
    foreach ((array) ($speed['psi'] ?? []) as $r) {
        if (!empty($r['mobile']['ok']) && $r['mobile']['scores']['performance'] !== null) {
            $mob[] = $r['mobile']['scores']['performance'];
        }
        if (!empty($r['desktop']['ok']) && $r['desktop']['scores']['performance'] !== null) {
            $desk[] = $r['desktop']['scores']['performance'];
        }
    }
    return ['origin' => $origin, 'psiMobile' => $mob ? (int) round(array_sum($mob) / count($mob)) : null, 'psiDesktop' => $desk ? (int) round(array_sum($desk) / count($desk)) : null, 'psiUrls' => count((array) ($speed['psi'] ?? []))];
}

function audit_indexing_summary(string $dir, array $state): ?array
{
    $res = audit_read_file($dir . '/inspect.json', null);
    if (!is_array($res)) {
        return ['inspected' => 0, 'skipped' => $state['inspect']['skipped'] ?? null, 'error' => $state['inspect']['error'] ?? null];
    }
    $c = ['inspected' => 0, 'indexed' => 0, 'notIndexed' => 0, 'errors' => 0, 'canonicalMismatch' => 0, 'richIssues' => 0, 'coverage' => [], 'skipped' => $state['inspect']['skipped'] ?? null, 'error' => $state['inspect']['error'] ?? null];
    foreach ($res as $u => $r) {
        if (!empty($r['error'])) {
            $c['errors']++;
            continue;
        }
        $c['inspected']++;
        ($r['verdict'] ?? '') === 'PASS' ? $c['indexed']++ : $c['notIndexed']++;
        $cs = (string) ($r['coverageState'] ?? 'Unknown');
        $c['coverage'][$cs] = ($c['coverage'][$cs] ?? 0) + 1;
        if (!empty($r['googleCanonical']) && $r['googleCanonical'] !== (($r['userCanonical'] ?? '') ?: $u)) {
            $c['canonicalMismatch']++;
        }
        if (is_array($r['rich'] ?? null) && ($r['rich']['verdict'] ?? '') === 'FAIL') {
            $c['richIssues']++;
        }
    }
    arsort($c['coverage']);
    $cov = [];
    foreach ($c['coverage'] as $k => $v) {
        $cov[] = ['state' => $k, 'count' => $v];
    }
    $c['coverage'] = $cov;
    return $c;
}

/* --------------------------------- Status --------------------------------- */

function audit_progress(array $s): int
{
    if ($s['status'] === 'done') {
        return 100;
    }
    $acc = 0;
    foreach (AUDIT_PHASES as $p => [$label, $w]) {
        if ($p === $s['phase']) {
            $frac = 0.0;
            if ($p === 'crawl') {
                $f = (int) ($s['crawl']['fetched'] ?? 0);
                $q = (int) ($s['crawl']['queued'] ?? 0);
                $total = min((int) $s['settings']['maxPages'], $f + max($q, 1));
                $frac = $total > 0 ? min(1, $f / $total) : 0;
            } elseif ($p === 'extlinks') {
                $n = (int) ($s['ext']['planned'] ?? 0);
                $frac = $n ? min(1, ($s['ext']['done'] ?? 0) / $n) : 0;
            } elseif ($p === 'speed') {
                $n = count($s['speed']['sample'] ?? []);
                $frac = $n ? ($s['speed']['done'] ?? 0) / $n : 0;
            } elseif ($p === 'inspect') {
                $done = (int) ($s['inspect']['done'] ?? 0);
                $left = count($s['inspect']['queue'] ?? []);
                $frac = $done + $left > 0 ? $done / ($done + $left) : 0;
            }
            return (int) min(99, round($acc + $w * $frac));
        }
        $acc += $w;
    }
    return 99;
}

function audit_run_public(?array $s): ?array
{
    if (!$s) {
        return null;
    }
    // Live counts written by a crawl step that is still working.
    $live = $s['status'] === 'running' && ($s['phase'] ?? '') === 'crawl' ? audit_read_file($s['dir'] . '/progress.json', null) : null;
    if (is_array($live) && ($live['phase'] ?? '') === 'crawl' && (int) ($live['at'] ?? 0) > (int) strtotime((string) ($s['updatedAt'] ?? '1970-01-01'))) {
        $s['crawl']['fetched'] = max((int) ($s['crawl']['fetched'] ?? 0), (int) $live['fetched']);
        $s['crawl']['queued'] = (int) $live['queued'];
        $s['crawl']['known'] = (int) $live['known'];
    }
    return [
        'id' => $s['id'], 'status' => $s['status'], 'phase' => $s['phase'], 'phaseLabel' => AUDIT_PHASES[$s['phase']][0] ?? ($s['status'] === 'done' ? 'Finished' : $s['phase']),
        'progress' => audit_progress($s), 'startedAt' => $s['startedAt'], 'updatedAt' => $s['updatedAt'] ?? null, 'finishedAt' => $s['finishedAt'] ?? null, 'trigger' => $s['trigger'],
        'startedBy' => $s['startedBy'] ?? '', 'pausedUntil' => $s['pausedUntil'] ?? null, 'note' => $s['note'] ?? null, 'error' => $s['error'] ?? null, 'partial' => !empty($s['partial']),
        'stopping' => is_file($s['dir'] . '/stop.flag'),
        'counts' => ['fetched' => (int) ($s['crawl']['fetched'] ?? 0), 'queued' => (int) ($s['crawl']['queued'] ?? 0), 'known' => (int) ($s['crawl']['known'] ?? 0),
            'sitemapUrls' => (int) ($s['sitemaps']['urlCount'] ?? 0), 'sitemapFiles' => count($s['sitemaps']['files'] ?? []), 'maxPages' => (int) $s['settings']['maxPages'],
            'extDone' => (int) ($s['ext']['done'] ?? 0), 'extTotal' => (int) ($s['ext']['planned'] ?? 0), 'psiDone' => (int) ($s['speed']['done'] ?? 0), 'psiTotal' => count($s['speed']['sample'] ?? []), 'inspectDone' => (int) ($s['inspect']['done'] ?? 0), 'inspectLeft' => count($s['inspect']['queue'] ?? [])],
        'home' => $s['home'] ?? null, 'mode' => $s['mode'] ?? 'site', 'label' => $s['label'] ?? '',
    ];
}

function audit_last_start(string $siteId): string
{
    return (string) (((array) module_read('audit', $siteId, 'last_start', []))['at'] ?? '');
}

/** Newest finished audit, full audits first (a check of a few URLs or of one chosen sitemap never replaces the website's result). */
function audit_latest_run(array $runs): ?array
{
    $done = array_filter($runs, fn($r) => ($r['status'] ?? '') === 'done');
    foreach ($done as $r) {
        if (!audit_is_part($r)) {
            return $r;
        }
    }
    return $done ? reset($done) : null;
}

/** Next scheduled run time (ISO) or null. */
function audit_next_due(array $settings, array $runs, ?array $cur, string $lastStart = ''): ?string
{
    if (($settings['schedule'] ?? 'off') === 'off') {
        return null;
    }
    // Counts from the last full audit; audits of a URL list or a sitemap do not move the schedule.
    $last = $lastStart;
    foreach (array_merge($cur ? [$cur] : [], $runs) as $r) {
        if (audit_is_whole($r) && (string) $r['startedAt'] > $last) {
            $last = (string) $r['startedAt'];
        }
    }
    if (!$last) {
        return gmdate('c');
    }
    $t = strtotime((string) $last);
    $next = $settings['schedule'] === 'weekly' ? $t + 7 * 86400 : strtotime('+1 month', $t);
    return gmdate('c', (int) $next);
}

function audit_status(array $me, array $site): array
{
    $siteId = (string) $site['id'];
    $settings = audit_settings($siteId);
    $cur = audit_current($siteId);
    $runs = audit_runs($siteId);
    $lr = audit_latest_run($runs);
    $latest = $lr ? audit_read_file(audit_run_dir($siteId, $lr['id']) . '/summary.json', null) : null;
    if (is_array($latest)) {
        $latest['shots'] = audit_shots_for($siteId, audit_run_dir($siteId, $lr['id']), $runs);
        $latest['page'] = is_file(audit_run_dir($siteId, $lr['id']) . '/page.html.gz');
    }
    $prop = null;
    try {
        $prop = audit_gsc_property($site);
    } catch (Throwable $e) {
        $prop = null;
    }
    $external = module_is_external($site);
    return [
        'external' => $external,
        'externalLimits' => $external ? ['maxRunning' => AUDIT_EXT_MAX_RUNNING, 'dailyPerUser' => AUDIT_EXT_DAILY_PER_USER, 'usedToday' => audit_ext_used_today((string) ($me['id'] ?? ''))] : null,
        'settings' => $settings, 'canRun' => user_can($me, 'sync'), 'hasApiKey' => google_api_key() !== '',
        'gsc' => ['connected' => $prop !== null, 'property' => $prop],
        'run' => $cur && $cur['status'] !== 'done' ? audit_run_public($cur) : null,
        'latest' => $latest, 'runs' => $runs, 'nextDue' => audit_next_due($settings, $runs, $cur, audit_last_start($siteId)),
        'domain' => audit_site_host($site), 'keep' => ['runs' => AUDIT_KEEP_RUNS, 'detail' => AUDIT_KEEP_DETAIL_RUNS], 'listMax' => AUDIT_LIST_MAX,
        'shotsDue' => $lr !== null && audit_shots_due($siteId, (string) $lr['id'], audit_site_host($site)),
    ];
}

/* --------------------------------- Routes --------------------------------- */

/**
 * GET /api/audit/reports: every website the user can see that has an audit (projects and research websites), newest
 * audit first, with all its finished audits. Reads only the small run lists, so it stays fast with many websites.
 */
function audit_reports(array $me): array
{
    $sites = [];
    $scope = user_scope($me);
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && !empty($w['id']) && ($scope === null || in_array((string) $w['id'], $scope, true))) {
            $sites[] = ['id' => (string) $w['id'], 'external' => false, 'name' => (string) ($w['name'] ?? ''), 'domain' => (string) ($w['domain'] ?? '')];
        }
    }
    foreach (targets_list($me) as $t) {
        $sites[] = ['id' => (string) $t['id'], 'external' => true, 'name' => (string) $t['name'], 'domain' => (string) $t['domain']];
    }
    $out = [];
    foreach ($sites as $s) {
        if (!is_dir(data_dir() . '/modules/audit/' . preg_replace('/[^a-z0-9_-]/i', '', $s['id']))) {
            continue;
        }
        $runs = array_values(array_filter(audit_runs($s['id']), fn($r) => is_array($r) && ($r['status'] ?? 'done') === 'done'));
        $cur = audit_current($s['id']);
        $cur = $cur && $cur['status'] === 'running' ? audit_run_public($cur) : null;
        if (!$runs && !$cur) {
            continue;
        }
        $latest = audit_latest_run($runs)['id'] ?? null;
        $out[] = $s + ['runs' => $runs, 'latestId' => $latest, 'run' => $cur];
    }
    $at = fn($s) => (string) ($s['run']['startedAt'] ?? $s['runs'][0]['finishedAt'] ?? '');
    usort($out, fn($a, $b) => (int) !empty($b['run']) <=> (int) !empty($a['run']) ?: strcmp($at($b), $at($a)));
    return ['sites' => $out, 'canRun' => user_can($me, 'sync')];
}

/** Run folder for a ?run= parameter (default: newest finished run). */
function audit_pick_run(string $siteId): ?string
{
    $want = preg_replace('/[^a-z0-9]/i', '', (string) ($_GET['run'] ?? ''));
    $runs = audit_runs($siteId);
    if ($want === '') {
        $r = audit_latest_run($runs);
        return $r ? audit_run_dir($siteId, $r['id']) : null;
    }
    return in_array($want, array_column($runs, 'id'), true) ? audit_run_dir($siteId, $want) : null;
}

function audit_require_run(string $siteId): string
{
    $d = audit_pick_run($siteId);
    if ($d === null || !is_file($d . '/summary.json')) {
        json_error(404, 'NO_RUN', 'No finished audit yet. Start an audit first.');
    }
    return $d;
}

function audit_route(array $me, array $site, string $r2, string $r3, string $method): void
{
    $siteId = (string) $site['id'];
    $canSync = user_can($me, 'sync');
    $needSync = function () use ($canSync) {
        if (!$canSync) {
            json_error(403, 'NO_PERMISSION', 'Your access level does not allow you to run syncs and audits. Ask an administrator to change it.');
        }
    };

    if ($r2 === '' || $r2 === 'status') {
        json_out(audit_status($me, $site));
    }
    if ($r2 === 'settings') {
        if ($method === 'GET') {
            json_out(['settings' => audit_settings($siteId)]);
        }
        if ($method === 'PUT' || $method === 'POST') {
            $needSync();
            $s = with_lock('audit-settings-' . $siteId, function () use ($siteId) {
                $s = audit_clean_settings(body(), audit_settings($siteId));
                module_write('audit', $siteId, 'settings', $s);
                return audit_settings($siteId); // with the research-website overrides applied
            });
            json_out(['success' => true, 'settings' => $s]);
        }
    }
    if ($r2 === 'start' && $method === 'POST') {
        $needSync();
        throttle('audit-start:' . $siteId, 20, 3600);
        $b = body();
        $o = ['label' => (string) ($b['label'] ?? '')];
        $list = null;
        if (trim((string) ($b['list'] ?? '')) !== '') {
            $list = audit_parse_list((string) $b['list'], audit_site_host($site));
            if (!$list['urls']) {
                json_error(422, 'EMPTY_LIST', $list['foreign'] ? 'None of these URLs belongs to ' . audit_site_host($site) . '.' : 'No URLs were found in the list. Paste one URL or path per line.');
            }
            if (count($list['urls']) > AUDIT_LIST_MAX) {
                json_error(422, 'LIST_TOO_LONG', 'The list has ' . number_format(count($list['urls'])) . ' URLs. The most in one audit is ' . number_format(AUDIT_LIST_MAX) . '.');
            }
            $o['urls'] = $list['urls'];
        } elseif (($b['mode'] ?? '') === 'sitemap') {
            $sm = audit_parse_sitemap_url((string) ($b['sitemap'] ?? ''));
            if ($sm === null) {
                json_error(422, 'BAD_SITEMAP', 'This is not a sitemap address. Enter a full address such as https://' . audit_site_host($site) . '/sitemap.xml, or leave it empty.');
            }
            $o['sitemap'] = $sm;
        }
        $s = module_is_external($site) ? audit_ext_start($site, $me, $o) : audit_start($site, 'manual', $me, $o);
        if (is_string($s)) {
            json_error(409, 'ALREADY_RUNNING', $s);
        }
        json_out(['success' => true, 'list' => $list ? ['urls' => count($list['urls']), 'skipped' => $list['skipped'], 'foreign' => $list['foreign']] : null] + audit_status($me, $site));
    }
    if ($r2 === 'step' && $method === 'POST') {
        $needSync();
        $res = audit_step($site, 38.0);
        json_out(['busy' => !empty($res['busy'])] + audit_status($me, $site));
    }
    if (($r2 === 'stop' || $r2 === 'cancel') && $method === 'POST') {
        $needSync();
        $cur = audit_current($siteId);
        if (!$cur || $cur['status'] !== 'running') {
            json_error(409, 'NOT_RUNNING', 'No audit is running.');
        }
        if ($r2 === 'stop') {
            @touch($cur['dir'] . '/stop.flag');
        } else {
            @touch($cur['dir'] . '/cancel.flag');
            // Delete right away unless a step is working on it (that step deletes it when it sees the flag).
            $fp = @fopen(data_dir() . '/.lock-audit-step-' . preg_replace('/[^a-z0-9_-]/i', '', $siteId), 'c');
            if ($fp && flock($fp, LOCK_EX | LOCK_NB)) {
                audit_cancel_now($siteId, $cur);
                flock($fp, LOCK_UN);
            }
            if ($fp) {
                fclose($fp);
            }
        }
        json_out(['success' => true] + audit_status($me, $site));
    }
    if ($r2 === 'runs' && $method === 'GET') {
        json_out(['runs' => audit_runs($siteId)]);
    }
    if ($r2 === 'runs' && $r3 === 'delete' && $method === 'POST') {
        $needSync();
        $n = audit_delete_runs($siteId, (array) (body()['ids'] ?? []));
        if (!$n) {
            json_error(404, 'NO_RUN', 'These audits were already deleted.');
        }
        json_out(['success' => true, 'deleted' => $n] + audit_status($me, $site));
    }
    if ($r2 === 'runs' && $r3 === 'rename' && $method === 'POST') {
        $needSync();
        $b = body();
        if (!audit_rename_run($siteId, (string) ($b['id'] ?? ''), mb_substr(trim((string) ($b['label'] ?? '')), 0, 80))) {
            json_error(404, 'NO_RUN', 'This audit is no longer available.');
        }
        json_out(['success' => true] + audit_status($me, $site));
    }
    if ($r2 === 'hidden' && $method === 'PUT') {
        $needSync();
        with_lock('audit-settings-' . $siteId, function () use ($siteId) {
            module_write('audit', $siteId, 'settings', audit_clean_settings(['hidden' => body()['hidden'] ?? []], audit_settings($siteId)));
        });
        $n = with_lock('audit-rebuild-' . $siteId, fn() => audit_rebuild_runs($siteId));
        json_out(['success' => true, 'rebuilt' => $n] + audit_status($me, $site));
    }
    if ($r2 === 'extract' && $r3 === 'test' && $method === 'POST') {
        $needSync();
        throttle('audit-extract-test:' . $siteId, 60, 3600);
        $b = body();
        $in = array_values(array_filter((array) ($b['rules'] ?? []), fn($r) => trim((string) ($r['sel'] ?? '')) !== ''));
        $bad = array_values(array_filter($in, fn($r) => audit_rule_xpath(mb_substr(trim((string) $r['sel']), 0, 300)) === null));
        if ($bad) {
            json_error(422, 'BAD_SELECTOR', 'This selector is not valid: ' . mb_substr((string) $bad[0]['sel'], 0, 120));
        }
        $rules = audit_clean_extract($in);
        if (!$rules) {
            json_error(422, 'NO_RULES', 'Add a selector first.');
        }
        json_out(['rules' => $rules] + audit_extract_test($site, (string) ($b['url'] ?? ''), $rules));
    }
    if ($r2 === 'summary' && $method === 'GET') {
        $d = audit_pick_run($siteId);
        $sum = $d ? audit_read_file($d . '/summary.json', null) : null;
        json_out(['summary' => is_array($sum) ? ['shots' => audit_shots_for($siteId, $d), 'page' => is_file($d . '/page.html.gz')] + $sum : null]);
    }
    if ($r2 === 'lost' && $r3 === 'retry' && $method === 'POST') {
        // Retry only the Lost URLs check (Wayback Machine) of the latest audit; the browser calls it until done.
        $needSync();
        throttle('audit-lost-retry:' . $siteId, 30, 3600);
        json_out(audit_lost_retry($site, 38.0));
    }
    if ($r2 === 'shots' && $method === 'POST') {
        // Pictures for a newest audit that has none (made before screenshots existed, or it failed). Open to everyone who
        // can see the audit: it changes nothing but the picture, and the server decides when to try again.
        throttle('audit-shots:' . $siteId, 40, 3600);
        json_out(audit_site_shots($site));
    }
    if ($method !== 'GET') {
        return;
    }
    if ($r2 === 'shot') {
        audit_send_shot($siteId, audit_require_run($siteId), $r3);
    }
    if ($r2 === 'homepage') {
        audit_send_page(audit_require_run($siteId));
    }
    if ($r2 === 'compare') {
        $cmp = audit_compare_runs($siteId, (string) ($_GET['a'] ?? ''), (string) ($_GET['b'] ?? ''));
        if ($r3 === 'csv') {
            $t = audit_changes_table($cmp);
            audit_send_csv(audit_slug((string) ($site['domain'] ?? 'site')) . '-changes-' . substr((string) $cmp['a']['finishedAt'], 0, 10) . '-to-' . substr((string) $cmp['b']['finishedAt'], 0, 10), $t ?? [['Change', 'URL', 'Before', 'Now'], []]);
        }
        json_out(audit_compare_query($cmp, $_GET));
    }
    if ($r2 === 'links') {
        $d = audit_require_run($siteId);
        if ($r3 === 'sources') {
            json_out(audit_link_sources($d, $_GET));
        }
        $ins = audit_read_file($d . '/insights.json', []);
        json_out(audit_links_query($d, $_GET) + ['summary' => $ins['links'] ?? null, 'domains' => $ins['domains'] ?? []]);
    }
    if ($r2 === 'content') {
        $d = audit_require_run($siteId);
        $ins = audit_read_file($d . '/insights.json', []);
        $ex = audit_read_file($d . '/extract.json', null);
        json_out(['ready' => (bool) $ins, 'js' => $ins['js'] ?? null, 'trackers' => $ins['trackers'] ?? [], 'trust' => $ins['trust'] ?? [], 'phrases' => $ins['phrases'] ?? null,
            'extract' => is_array($ex) ? ['rules' => $ex['rules'], 'total' => count($ex['rows']), 'rows' => array_slice($ex['rows'], 0, 200)] : null]);
    }
    if ($r2 === 'structure') {
        json_out(['rows' => audit_structure(audit_read_file(audit_require_run($siteId) . '/pages_index.json', []))]);
    }
    if ($r2 === 'issues') {
        $d = audit_require_run($siteId);
        $items = audit_read_file($d . '/issues.json', []);
        foreach ($items as &$it) {
            $it['samples'] = array_slice($it['urls'], 0, 3);
            unset($it['urls']);
        }
        unset($it);
        $sum = audit_read_file($d . '/summary.json', []);
        json_out(['runId' => basename($d), 'items' => $items, 'fixed' => $sum['fixed'] ?? [], 'categories' => $sum['categories'] ?? [], 'compare' => $sum['compare'] ?? null, 'prevFinishedAt' => $sum['prevFinishedAt'] ?? null,
            'hidden' => audit_settings($siteId)['hidden'], 'hiddenCount' => (int) ($sum['hidden'] ?? 0), 'canRebuild' => is_file($d . '/issues_base.json')]);
    }
    if ($r2 === 'issue' && $r3 !== '') {
        $d = audit_require_run($siteId);
        $item = null;
        foreach (audit_read_file($d . '/issues.json', []) as $it) {
            if ($it['id'] === $r3) {
                $item = $it;
                break;
            }
        }
        if (!$item) {
            json_error(404, 'NO_ISSUE', 'This issue is not in the selected audit.');
        }
        $sum = audit_read_file($d . '/summary.json', []);
        $prevSet = null;
        $pd = audit_run_dir($siteId, (string) ($sum['prevRunId'] ?? ''));
        if (!empty($sum['prevRunId']) && $item['status'] !== null && is_file($pf = $pd . '/issues.json')) {
            $pc = audit_coverage($pd, audit_read_file($pd . '/summary.json', []), audit_read_file($pd . '/pages_index.json', []));
            foreach (audit_read_file($pf, []) as $it) {
                if ($it['id'] === $r3) {
                    $prevSet = array_flip(array_map(fn($i) => (string) $i[1], $it['urls']));
                }
            }
            $prevSet ??= [];
        }
        $q = mb_strtolower(trim((string) ($_GET['q'] ?? '')));
        $rows = [];
        foreach ($item['urls'] as [$pid, $url, $detail]) {
            if ($q !== '' && !str_contains(mb_strtolower($url . ' ' . $detail), $q)) {
                continue;
            }
            $rows[] = ['pageId' => $pid !== null && $pid >= 0 ? $pid : null, 'url' => $url, 'detail' => $detail, 'isNew' => $prevSet === null || (!isset($prevSet[(string) $url]) && !audit_covers($pc, $r3, (string) $url, $pid)) ? null : !isset($prevSet[(string) $url])];
        }
        $off = max(0, (int) ($_GET['offset'] ?? 0));
        $lim = max(1, min(500, (int) ($_GET['limit'] ?? 100)));
        unset($item['urls']);
        json_out(['issue' => $item, 'total' => count($rows), 'rows' => array_slice($rows, $off, $lim)]);
    }
    if ($r2 === 'pages') {
        $d = audit_require_run($siteId);
        json_out(audit_pages_query(audit_read_file($d . '/pages_index.json', []), $_GET));
    }
    if ($r2 === 'page' && $r3 !== '') {
        $d = audit_require_run($siteId);
        json_out(audit_page_detail($siteId, $d, (int) $r3) + ['extractNames' => array_column((array) (audit_read_file($d . '/extract.json', [])['rules'] ?? []), 'name')]);
    }
    if ($r2 === 'speed') {
        $d = audit_require_run($siteId);
        $sum = audit_read_file($d . '/summary.json', []);
        $st = audit_read_file($d . '/state.json', []);
        json_out(['data' => audit_read_file($d . '/speed.json', null), 'summary' => $sum['cwv'] ?? null, 'status' => $sum['speed'] ?? null, 'sample' => $st['speed']['sample'] ?? [],
            'templates' => $st['speed']['templates'] ?? [], 'hasApiKey' => google_api_key() !== '', 'avgTtfb' => $sum['stats']['avgTtfb'] ?? null]);
    }
    if ($r2 === 'domain') {
        $d = audit_require_run($siteId);
        $sum = audit_read_file($d . '/summary.json', []);
        json_out(['data' => audit_read_file($d . '/domain.json', null), 'lost' => $sum['lost'] ?? null, 'external' => module_is_external($site)]);
    }
    if ($r2 === 'lost') {
        $d = audit_require_run($siteId);
        $sum = audit_read_file($d . '/summary.json', []);
        json_out(['rows' => (array) (audit_read_file($d . '/lost.json', [])['rows'] ?? []), 'summary' => $sum['lost'] ?? null]);
    }
    if ($r2 === 'indexing') {
        $d = audit_require_run($siteId);
        $sum = audit_read_file($d . '/summary.json', []);
        $res = audit_read_file($d . '/inspect.json', []);
        $rows = [];
        foreach ($res as $u => $r) {
            $rows[] = ['url' => $u] + $r;
        }
        json_out(['rows' => $rows, 'summary' => $sum['indexing'] ?? null, 'gsc' => $sum['gsc'] ?? null, 'connectedNow' => audit_gsc_property($site) !== null, 'external' => module_is_external($site)]);
    }
    if ($r2 === 'export') {
        $d = audit_require_run($siteId);
        if ($r3 === 'options') {
            json_out(audit_export_options($siteId, $d));
        }
        audit_export($siteId, $d, $r3 ?: 'issues', $site);
    }
}

/** Filter, sort and page the page table. */
/** The rows of the page table that match the filters q, cls, indexable, issue, sev, sitemap and folder, sorted. */
function audit_pages_filter(array $rows, array $g): array
{
    $q = mb_strtolower(trim((string) ($g['q'] ?? '')));
    $cls = (string) ($g['cls'] ?? '');
    $idx = (string) ($g['indexable'] ?? '');
    $issue = (string) ($g['issue'] ?? '');
    $sev = (string) ($g['sev'] ?? '');
    $sm = (string) ($g['sitemap'] ?? '');
    $folder = (string) ($g['folder'] ?? '');
    $rows = array_values(array_filter($rows, function ($r) use ($q, $cls, $idx, $issue, $sev, $sm, $folder) {
        if ($folder !== '' && !str_starts_with((string) parse_url($r['url'], PHP_URL_PATH), $folder)) {
            return false;
        }
        if ($q !== '' && !str_contains(mb_strtolower($r['url'] . ' ' . ($r['title'] ?? '')), $q)) {
            return false;
        }
        if ($cls !== '' && $r['cls'] !== $cls) {
            return false;
        }
        if ($idx !== '' && (bool) $r['indexable'] !== ($idx === 'yes')) {
            return false;
        }
        if ($issue !== '' && !in_array($issue, $r['issues'], true)) {
            return false;
        }
        if ($sev === 'error' && !$r['e'] || $sev === 'warning' && !$r['w'] || $sev === 'notice' && !$r['n'] || $sev === 'clean' && ($r['e'] || $r['w'])) {
            return false;
        }
        if ($sm !== '' && (bool) $r['sitemap'] !== ($sm === 'yes')) {
            return false;
        }
        return true;
    }));
    $sort = (string) ($g['sort'] ?? 'issues');
    $dir = ($g['dir'] ?? 'desc') === 'asc' ? 1 : -1;
    $key = fn($r) => match ($sort) {
        'url' => $r['url'], 'status' => $r['status'] ?? -1, 'title' => mb_strtolower((string) ($r['title'] ?? '')), 'words' => $r['words'] ?? -1, 'depth' => $r['depth'] ?? 99,
        'ls' => $r['ls'] ?? -1, 'inlinks' => $r['inlinks'], 'ttfb' => $r['ttfb'] ?? -1, 'bytes' => $r['bytes'] ?? -1, 'clicks' => $r['clicks'] ?? -1,
        default => $r['e'] * 10000 + $r['w'] * 100 + $r['n'],
    };
    usort($rows, fn($a, $b) => $dir * ($key($a) <=> $key($b)) ?: strcmp($a['url'], $b['url']));
    return $rows;
}

function audit_pages_query(array $rows, array $g): array
{
    $facets = ['2xx' => 0, '3xx' => 0, '4xx' => 0, '5xx' => 0, 'blocked' => 0, 'failed' => 0];
    foreach ($rows as $r) {
        if (isset($facets[$r['cls']])) {
            $facets[$r['cls']]++;
        }
    }
    $rows = audit_pages_filter($rows, $g);
    $off = max(0, (int) ($g['offset'] ?? 0));
    $lim = max(1, min(500, (int) ($g['limit'] ?? 50)));
    $slice = array_map(function ($r) {
        unset($r['off']);
        return $r;
    }, array_slice($rows, $off, $lim));
    return ['total' => count($rows), 'rows' => $slice, 'facets' => $facets];
}

function audit_page_detail(string $siteId, string $dir, int $id): array
{
    $row = null;
    foreach (audit_read_file($dir . '/pages_index.json', []) as $r) {
        if ($r['id'] === $id) {
            $row = $r;
            break;
        }
    }
    if (!$row) {
        json_error(404, 'NO_PAGE', 'This page is not in the selected audit.');
    }
    $rec = null;
    $inlinks = [];
    $outlinks = [];
    if (is_file($dir . '/pages.ndjson')) {
        $fh = fopen($dir . '/pages.ndjson', 'rb');
        fseek($fh, (int) $row['off']);
        $rec = json_decode((string) fgets($fh), true);
        if (($rec['id'] ?? null) !== $id) { // audits stored without a valid position: look the record up
            $rec = null;
            rewind($fh);
            while (($line = fgets($fh)) !== false) {
                if (preg_match('/"id":' . $id . '[,}]/', $line) && ($r = json_decode($line, true)) && ($r['id'] ?? null) === $id) {
                    $rec = $r;
                    break;
                }
            }
        }
        rewind($fh);
        $lk = audit_page_links($dir, $id);
        while ($lk === null && ($line = fgets($fh)) !== false && count($inlinks) < 50) {
            if (strpos($line, '"ol":') === false) {
                continue;
            }
            $r = json_decode($line, true);
            if (is_array($r) && in_array($id, $r['ol'] ?? [], true)) {
                $inlinks[] = $r['u'];
            }
        }
        fclose($fh);
        $list = audit_read_file($dir . '/urls.json', []);
        foreach (array_slice((array) ($rec['ol'] ?? []), 0, 150) as $oid) {
            if (isset($list[$oid])) {
                $outlinks[] = $list[$oid][0];
            }
        }
    }
    $issues = [];
    foreach (audit_read_file($dir . '/issues.json', []) as $it) {
        foreach ($it['urls'] as [$pid, $url, $detail]) {
            if ($pid === $id) {
                $issues[] = ['id' => $it['id'], 'sev' => $it['sev'], 'cat' => $it['cat'], 'title' => $it['title'], 'why' => $it['why'], 'fix' => $it['fix'], 'detail' => $detail, 'info' => $it['info']];
            }
        }
    }
    $insp = audit_read_file($dir . '/inspect.json', [])[$row['url']] ?? null;
    $psi = audit_read_file($dir . '/speed.json', [])['psi'][$row['url']] ?? null;
    unset($row['off']);
    if (is_array($rec)) {
        unset($rec['ol']);
    }
    return ['page' => $row, 'record' => $rec, 'issues' => $issues, 'inlinks' => $inlinks, 'outlinks' => $outlinks, 'inspection' => $insp, 'psi' => $psi, 'detailRemoved' => $rec === null, 'links' => $lk ?? null];
}

/* -------------------------------- Scheduler -------------------------------- */

/** Hourly scheduler hook: continue a running audit, or start one when the weekly/monthly schedule is due. */
function audit_cron_task(array $site, array &$b, array &$ctx): void
{
    if (module_is_external($site)) {
        return; // research websites are audited on demand only
    }
    $siteId = (string) $site['id'];
    $name = (string) ($site['name'] ?? $siteId);
    $settings = audit_settings($siteId);
    $cur = audit_current($siteId);
    $started = false;
    if (!$cur || $cur['status'] !== 'running') {
        $due = audit_next_due($settings, audit_runs($siteId), $cur, audit_last_start($siteId));
        if ($due === null || strtotime($due) > time()) {
            return;
        }
        $s = audit_start($site, 'schedule');
        if (is_string($s)) {
            return;
        }
        $started = true;
        $b['auditStartedAt'] = gmdate('c');
    } elseif (!empty($cur['pausedUntil']) && $cur['pausedUntil'] > time() && !is_file($cur['dir'] . '/stop.flag')) {
        return;
    }
    $steps = 0;
    $state = null;
    while (cron_time_left($ctx) > 30) {
        $res = audit_step($site, min(40.0, cron_time_left($ctx) - 25));
        if (!empty($res['busy']) || empty($res['state'])) {
            break; // the browser is driving it right now, or nothing to do
        }
        $steps++;
        $state = $res['state'];
        if ($state['status'] !== 'running' || !empty($state['pausedUntil'])) {
            break;
        }
    }
    if (!$steps && !$started) {
        return;
    }
    $ctx['didWork'] = true;
    if ($state && $state['status'] === 'failed') {
        $ctx['errors'][] = 'Site audit (' . $name . '): ' . ($state['error'] ?? 'failed');
        $ctx['failed']++;
        return;
    }
    $done = $state && $state['status'] === 'done';
    $ctx['tasksRun'][] = 'Site audit (' . $name . '): ' . ($started ? 'scheduled run started, ' : '') . ($done ? 'finished' : (($state['crawl']['fetched'] ?? 0) . ' pages crawled so far, ' . strtolower(AUDIT_PHASES[$state['phase'] ?? 'crawl'][0] ?? 'running')));
}
