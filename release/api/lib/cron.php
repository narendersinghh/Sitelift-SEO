<?php
/**
 * Server-side scheduler.
 *
 * Runs the data tasks of the automation cycle on the server, so they happen even when no one has
 * Sitelift open:
 * - Daily Google sync (Search Console + GA4) per website, after the configured hour.
 * - Keyword rank checks on each website's cadence (port of src/services/rankTracker.ts).
 * - Daily retention cleanup (port of storage.pruneRetention()).
 * Insights, activity plans and monthly reports stay in the browser (their engines are TypeScript).
 *
 * Triggers: the hourly system cron (lib/cron-cli.php), the secret cron URL (GET /api/cron/run?token=…),
 * "Run now" in the app (POST /api/cron/run-now) and, as a fallback, a background run after a signed-in
 * API request when nothing has run for 2 hours (cron_maybe_kick).
 *
 * Scheduling sets itself up (cron_auto_setup), in layers, without any hosting-panel work:
 * 1. System crontab: adds one tagged line to this account's crontab when PHP may run `crontab`.
 * 2. GitHub Actions: when App Updates has a repository and a token, stores the cron URL as the
 *    repository secret SITELIFT_CRON_URL; .github/workflows/sitelift-cron.yml opens it every hour.
 * 3. Visit fallback: after a signed-in app load (PHP-FPM, LiteSpeed or a loopback request).
 *
 * Files in the data folder: cron.json (token, syncHour, enabled, publicBase, systemCron, github) and
 * cron-status.json (last runs and per-site bookkeeping). Nothing in cron_run() may call json_out/json_error
 * on purpose (it also runs in CLI).
 */

declare(strict_types=1);

const CRON_DEFAULT_TZ = 'Asia/Kolkata';
const CRON_DEFAULT_HOUR = 3;
/** A cron/URL run within this many seconds means the automatic schedule works (hourly cron + slack). */
const CRON_AUTOMATIC_WINDOW = 3 * 3600;
const CRON_KICK_AFTER = 2 * 3600;
const CRON_RECENT_RUNS = 30;
const CRON_URL_RUNS_PER_HOUR = 12;
const CRON_GOOGLE_RETRY_AFTER = 2 * 3600;
const CRON_GOOGLE_MAX_ATTEMPTS = 3;
const CRON_RANK_RETRY_AFTER = 24 * 3600;

/* ------------------------------- Config ------------------------------- */

function cron_config(): array
{
    $c = read_json('cron.json', []);
    $c = is_array($c) ? $c : [];
    $hour = isset($c['syncHour']) ? (int) $c['syncHour'] : CRON_DEFAULT_HOUR;
    // Other keys (publicBase, systemCron, github, autoCheckedAt) are kept as they are.
    return array_merge($c, [
        'token' => (string) ($c['token'] ?? ''),
        'syncHour' => max(0, min(23, $hour)),
        'enabled' => ($c['enabled'] ?? true) !== false,
    ]);
}

/**
 * Like cron_config_update(), but never stops the request: returns null when cron.json can't be written.
 * Used by the automatic setup, which may run inside other requests (first-run setup, status, CLI).
 */
function cron_config_update_safe(callable $fn): ?array
{
    try {
        return with_lock('cron-config', function () use ($fn) {
            $next = $fn(cron_config());
            $path = data_dir() . '/cron.json';
            $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
            if (@file_put_contents($tmp, json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) === false || !@rename($tmp, $path)) {
                @unlink($tmp);
                return null;
            }
            @chmod($path, 0600);
            return $next;
        });
    } catch (Throwable $e) {
        error_log('Sitelift cron config: ' . $e->getMessage());
        return null;
    }
}

function cron_config_update(callable $fn): array
{
    return with_lock('cron-config', function () use ($fn) {
        $next = $fn(cron_config());
        write_json('cron.json', $next);
        return $next;
    });
}

/** The secret token of the cron URL, created on first need. */
function cron_token(): string
{
    $c = cron_config();
    if ($c['token'] !== '') {
        return $c['token'];
    }
    return cron_config_update(function (array $c) {
        if ($c['token'] === '') {
            $c['token'] = bin2hex(random_bytes(32));
        }
        return $c;
    })['token'];
}

/* ------------------------------- Status ------------------------------- */

function cron_status_read(): array
{
    $s = read_json('cron-status.json', []);
    return is_array($s) ? $s : [];
}

/** Locked read-modify-write of cron-status.json. */
function cron_status_update(callable $fn): array
{
    return with_lock('cron-status', function () use ($fn) {
        $next = $fn(cron_status_read());
        write_json('cron-status.json', $next);
        return $next;
    });
}

function cron_lock_path(): string
{
    return data_dir() . '/.lock-cron-run';
}

/** True while a run holds the run lock. */
function cron_is_running(): bool
{
    $fp = @fopen(cron_lock_path(), 'c');
    if (!$fp) {
        return false;
    }
    $free = flock($fp, LOCK_EX | LOCK_NB);
    if ($free) {
        flock($fp, LOCK_UN);
    }
    fclose($fp);
    return !$free;
}

/* -------------------------------- Time -------------------------------- */

function cron_ms(): int
{
    return (int) floor(microtime(true) * 1000);
}

/** Same format as JavaScript's Date.toISOString() (e.g. 2026-12-05T11:56:17.033Z). */
function cron_iso(?int $ms = null): string
{
    $ms = $ms ?? cron_ms();
    return gmdate('Y-m-d\TH:i:s', intdiv($ms, 1000)) . sprintf('.%03dZ', $ms % 1000);
}

function cron_ts($iso): ?int
{
    if (!is_string($iso) || $iso === '') {
        return null;
    }
    $t = strtotime($iso);
    return $t === false ? null : $t;
}

function cron_valid_tz($tz): ?string
{
    if (!is_string($tz) || $tz === '') {
        return null;
    }
    try {
        new DateTimeZone($tz);
        return $tz;
    } catch (Throwable $e) {
        return null;
    }
}

/** Workspace timezone (Settings → System Timezone), Asia/Kolkata by default. */
function cron_workspace_tz(): string
{
    static $tz = null;
    if ($tz === null) {
        $s = state_read('sitelift_global_settings');
        $tz = cron_valid_tz(is_array($s) ? ($s['timezone'] ?? null) : null) ?? CRON_DEFAULT_TZ;
    }
    return $tz;
}

function cron_site_tz(array $site): string
{
    return cron_valid_tz($site['timezone'] ?? null) ?? cron_workspace_tz();
}

function cron_today(string $tz, ?int $now = null): string
{
    return (new DateTimeImmutable('@' . ($now ?? time())))->setTimezone(new DateTimeZone($tz))->format('Y-m-d');
}

function cron_add_days(string $ymd, int $n): string
{
    return (new DateTimeImmutable($ymd . ' 12:00:00', new DateTimeZone('UTC')))->modify(($n >= 0 ? '+' : '') . $n . ' days')->format('Y-m-d');
}

/** Unix time of the most recent "$hour:00" in $tz that is not after $now. */
function cron_current_slot(string $tz, int $hour, int $now): int
{
    $d = (new DateTimeImmutable('@' . $now))->setTimezone(new DateTimeZone($tz));
    $slot = $d->setTime($hour, 0);
    if ($slot->getTimestamp() > $now) {
        $slot = $d->modify('-1 day')->setTime($hour, 0);
    }
    return $slot->getTimestamp();
}

/** Unix time of the next "$hour:00" in $tz after $now. */
function cron_next_slot(string $tz, int $hour, int $now): int
{
    $d = (new DateTimeImmutable('@' . $now))->setTimezone(new DateTimeZone($tz));
    $slot = $d->setTime($hour, 0);
    if ($slot->getTimestamp() <= $now) {
        $slot = $d->modify('+1 day')->setTime($hour, 0);
    }
    return $slot->getTimestamp();
}

/* ---------------------------- State helpers ---------------------------- */

function cron_rand36(int $len): string
{
    $s = '';
    for ($i = 0; $i < $len; $i++) {
        $s .= base_convert((string) random_int(0, 35), 10, 36);
    }
    return $s;
}

/** Same shape, order and cap as storage.addSyncJob (newest first, last 100). */
function cron_add_sync_job(array $job): void
{
    state_update('sitelift_sync_jobs', function ($list) use ($job) {
        $list = is_array($list) && array_is_list($list) ? $list : [];
        array_unshift($list, $job);
        // Browser saves merge by id and append records they never saw, so restore newest-first order.
        usort($list, fn($a, $b) => strcmp((string) ($b['startedAt'] ?? ''), (string) ($a['startedAt'] ?? '')));
        return array_slice($list, 0, 100);
    });
}

/** Port of cronEngine.logSkippedJob. */
function cron_log_skipped_job(string $websiteId, string $jobType, string $reason, string $today): void
{
    $now = cron_iso();
    cron_add_sync_job([
        'id' => 'job-' . base_convert((string) cron_ms(), 10, 36) . '-' . cron_rand36(4),
        'websiteId' => $websiteId,
        'jobType' => $jobType,
        'status' => 'skipped',
        'startedAt' => $now,
        'endedAt' => $now,
        'lastSyncedDate' => $today,
        'attempts' => 0,
        'recordsProcessed' => 0,
        'errorMessage' => 'Skipped: ' . $reason,
    ]);
}

/** Workspace or this project's own Google connection is set up (mirrors googleApi.forProject(...).connected). */
function cron_google_connected(string $siteId): bool
{
    google_use_site($siteId);
    try {
        if (google_site_entry()) {
            return true;
        }
    } finally {
        google_use_site(null);
    }
    $cfg = google_config();
    return ($cfg['mode'] === 'service_account' && !empty($cfg['serviceAccount']))
        || ($cfg['mode'] === 'oauth' && !empty($cfg['oauth']['refreshToken']));
}

/* -------------------------------- Runner -------------------------------- */

/**
 * Run the due server tasks.
 * $opts: trigger ('cli'|'url'|'app'|'visit'), force (bool), websiteId (optional), budget (seconds).
 * Returns ['status' => ok|partial|failed|already_running|disabled, 'summary', 'tasksRun', 'skipped', 'errors', …].
 */
function cron_run(array $opts): array
{
    $trigger = in_array($opts['trigger'] ?? '', ['cli', 'url', 'app', 'visit'], true) ? $opts['trigger'] : 'app';
    $force = !empty($opts['force']);
    $only = isset($opts['websiteId']) && (string) $opts['websiteId'] !== '' ? (string) $opts['websiteId'] : null;
    $budget = max(20, (int) ($opts['budget'] ?? ($trigger === 'cli' ? 840 : 100)));
    $startMs = cron_ms();
    $cfg = cron_config();

    // Remember that the system cron / cron URL called in, even when there is nothing to do.
    if ($trigger === 'cli' || $trigger === 'url') {
        cron_status_update(function (array $s) use ($trigger, $startMs) {
            $s['lastScheduledAt'] = cron_iso($startMs);
            $s['lastScheduledTrigger'] = $trigger;
            $s[$trigger === 'cli' ? 'lastCliAt' : 'lastUrlAt'] = cron_iso($startMs);
            return $s;
        });
    }

    $base = ['trigger' => $trigger, 'tasksRun' => [], 'skipped' => [], 'errors' => [], 'deferred' => 0, 'records' => 0, 'didWork' => false, 'durationMs' => 0];
    if (!$cfg['enabled'] && $trigger !== 'app') {
        return ['status' => 'disabled', 'summary' => 'The server scheduler is turned off in Logs, Sync & Cron.'] + $base;
    }

    $fp = @fopen(cron_lock_path(), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        if ($fp) {
            fclose($fp);
        }
        return ['status' => 'already_running', 'summary' => 'Another scheduler run is in progress.'] + $base;
    }

    ignore_user_abort(true);
    if (function_exists('set_time_limit')) {
        @set_time_limit($budget + 30);
    }

    $ctx = [
        'force' => $force,
        'deadline' => microtime(true) + $budget,
        'now' => time(),
        'syncHour' => $cfg['syncHour'],
        'tasksRun' => [],
        'skipped' => [],
        'errors' => [],
        'failed' => 0,
        'deferred' => 0,
        'records' => 0,
        'didWork' => false,
        'gsc' => [], // Search Console rows per project, read once per run
    ];
    $status = cron_status_update(function (array $s) use ($trigger, $startMs) {
        $s['lastStartedAt'] = cron_iso($startMs);
        $s['lastTrigger'] = $trigger;
        return $s;
    });
    $book = is_array($status['sites'] ?? null) ? $status['sites'] : [];
    $retentionDoneOn = (string) ($status['retentionDoneOn'] ?? '');

    try {
        $sites = array_values(array_filter((array) (state_read(STATE_WEBSITES_KEY) ?? []), fn($w) => is_array($w)
            && isset($w['id']) && ($w['status'] ?? 'active') === 'active' && ($only === null || (string) $w['id'] === $only)));
        $known = [];
        // Longest not tried first, so one website with a problem cannot keep the others waiting.
        usort($sites, fn($a, $b) => strcmp((string) ($book[(string) $a['id']]['googleTriedAt'] ?? ''), (string) ($book[(string) $b['id']]['googleTriedAt'] ?? '')));
        foreach ($sites as $site) {
            $id = (string) $site['id'];
            $known[$id] = true;
            $b = is_array($book[$id] ?? null) ? $book[$id] : [];
            foreach (cron_site_tasks() as $task => $label) {
                if (cron_time_left($ctx) < 25) {
                    $ctx['deferred']++;
                    continue;
                }
                try {
                    $task($site, $b, $ctx);
                } catch (Throwable $e) {
                    error_log('Sitelift cron: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
                    $ctx['errors'][] = $label . ' (' . ($site['name'] ?? $id) . '): ' . $e->getMessage();
                    $ctx['failed']++;
                }
            }
            $book[$id] = $b;
            cron_status_update(function (array $s) use ($book) {
                $s['sites'] = $book;
                return $s;
            });
        }
        if ($only === null) {
            // Forget bookkeeping of deleted / paused websites.
            $book = array_intersect_key($book, $known);
            $today = cron_today(cron_workspace_tz());
            if ($force || $retentionDoneOn !== $today) {
                if (cron_time_left($ctx) < 10) {
                    $ctx['deferred']++;
                } else {
                    try {
                        cron_daily_copy($today);
                        $removed = cron_prune_retention();
                        $retentionDoneOn = $today;
                        if ($removed) {
                            $ctx['tasksRun'][] = "Retention cleanup ({$removed} old rows removed)";
                            $ctx['didWork'] = true;
                        }
                    } catch (Throwable $e) {
                        error_log('Sitelift cron retention: ' . $e->getMessage());
                        $ctx['errors'][] = 'Retention cleanup: ' . $e->getMessage();
                        $ctx['failed']++;
                    }
                }
            }
        }
    } catch (Throwable $e) {
        error_log('Sitelift cron: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
        $ctx['errors'][] = 'Scheduler error: ' . $e->getMessage();
        $ctx['failed']++;
    }

    $endMs = cron_ms();
    $ran = count($ctx['tasksRun']);
    $statusCode = $ctx['failed'] > 0 ? ($ctx['failed'] >= max(1, $ran) ? 'failed' : 'partial') : 'ok';
    $summary = $ran || $ctx['skipped'] || $ctx['errors']
        ? 'Scheduler finished: ' . $ran . ($ran === 1 ? ' task' : ' tasks') . ' run'
            . ($ctx['failed'] ? ', ' . $ctx['failed'] . ' failed' : '')
            . ($ctx['skipped'] ? ', ' . count($ctx['skipped']) . ' skipped' : '') . '.'
        : 'Everything is up to date. Nothing was due.';
    if ($ctx['deferred']) {
        $summary .= ' ' . $ctx['deferred'] . ($ctx['deferred'] === 1 ? ' task was' : ' tasks were') . ' left for the next run.';
    }
    $result = [
        'status' => $statusCode,
        'summary' => $summary,
        'trigger' => $trigger,
        'tasksRun' => $ctx['tasksRun'],
        'skipped' => $ctx['skipped'],
        'errors' => $ctx['errors'],
        'deferred' => $ctx['deferred'],
        'records' => $ctx['records'],
        'didWork' => $ctx['didWork'],
        'durationMs' => $endMs - $startMs,
        'startedAt' => cron_iso($startMs),
        'finishedAt' => cron_iso($endMs),
        'force' => $force,
        'websiteId' => $only,
    ];

    try {
        cron_status_update(function (array $s) use ($result, $book, $retentionDoneOn) {
            $s['lastFinishedAt'] = $result['finishedAt'];
            $s['lastResult'] = $result;
            $s['sites'] = $book;
            $s['retentionDoneOn'] = $retentionDoneOn;
            if ($result['didWork']) {
                $s['lastWorkAt'] = $result['finishedAt'];
            }
            $entry = [
                'startedAt' => $result['startedAt'],
                'finishedAt' => $result['finishedAt'],
                'trigger' => $result['trigger'],
                'status' => $result['status'],
                'summary' => $result['summary'],
                'durationMs' => $result['durationMs'],
                'tasks' => count($result['tasksRun']),
                'skipped' => count($result['skipped']),
                'errors' => count($result['errors']),
                'didWork' => $result['didWork'],
                'repeat' => 1,
            ];
            $runs = is_array($s['runs'] ?? null) ? $s['runs'] : [];
            $idle = fn($r) => ($r['tasks'] ?? 0) === 0 && ($r['skipped'] ?? 0) === 0 && ($r['errors'] ?? 0) === 0 && ($r['status'] ?? '') === 'ok';
            // Hourly runs with nothing to do are folded into one line instead of filling the list.
            if ($idle($entry) && $runs && $idle($runs[0]) && ($runs[0]['trigger'] ?? '') === $entry['trigger']) {
                $entry['repeat'] = (int) ($runs[0]['repeat'] ?? 1) + 1;
                $entry['firstStartedAt'] = $runs[0]['firstStartedAt'] ?? $runs[0]['startedAt'];
                $runs[0] = $entry;
            } else {
                array_unshift($runs, $entry);
            }
            $s['runs'] = array_slice($runs, 0, CRON_RECENT_RUNS);
            return $s;
        });
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
    // The first call from a system cron / cron URL sets up the scheduling layers (once, cheap).
    if (($trigger === 'cli' || $trigger === 'url') && empty($cfg['autoCheckedAt'])) {
        cron_auto_setup();
    }
    return $result;
}

function cron_time_left(array $ctx): float
{
    return $ctx['deadline'] - microtime(true);
}

/** Keep one website's bookkeeping now, in the middle of a run. */
function cron_book_save(string $id, array $b): void
{
    cron_status_update(function (array $s) use ($id, $b) {
        $s['sites'] = is_array($s['sites'] ?? null) ? $s['sites'] : [];
        $s['sites'][$id] = $b;
        return $s;
    });
}

/* ----------------------------- Google sync ----------------------------- */

/** Daily Google sync for one website. $b = this website's bookkeeping (updated in place). */
function cron_task_google(array $site, array &$b, array &$ctx): void
{
    $id = (string) $site['id'];
    $name = (string) ($site['name'] ?? $id);
    $ga = (state_read('sitelift_ga_connections') ?? [])[$id] ?? null;
    $gsc = (state_read('sitelift_gsc_connections') ?? [])[$id] ?? null;
    $gaOn = is_array($ga) && !empty($ga['propertyId']) && ($ga['status'] ?? '') !== 'disconnected';
    $gscOn = is_array($gsc) && !empty($gsc['siteUrl']) && ($gsc['status'] ?? '') !== 'disconnected';
    if (!$gaOn && !$gscOn) {
        return;
    }
    $tz = cron_site_tz($site);
    $now = time();
    $slot = cron_current_slot($tz, $ctx['syncHour'], $now);
    $force = $ctx['force'];

    if (!$force) {
        // Last successful sync of the configured connections (the oldest one counts).
        $last = PHP_INT_MAX;
        foreach ([[$gaOn, $ga], [$gscOn, $gsc]] as [$on, $c]) {
            if ($on) {
                $t = cron_ts($c['lastSyncedAt'] ?? null) ?? cron_ts($c['lastSyncAt'] ?? null);
                $last = min($last, $t ?? 0);
            }
        }
        if ($last >= $slot) {
            return;
        }
        // Already tried in this daily slot: retry a failed sync a few times, a couple of hours apart.
        if ((int) ($b['googleSlot'] ?? 0) === $slot) {
            $tried = cron_ts($b['googleTriedAt'] ?? null) ?? 0;
            if (($b['googleOk'] ?? false) || (int) ($b['googleAttempts'] ?? 0) >= CRON_GOOGLE_MAX_ATTEMPTS || $now - $tried < CRON_GOOGLE_RETRY_AFTER) {
                return;
            }
        }
    }

    if (!cron_google_connected($id)) {
        $reason = 'Google not connected. Connect it in Settings → Google.';
        if ($force || ($b['googleSkippedSlot'] ?? null) !== $slot) {
            $ctx['skipped'][] = "Google data sync ({$name}): {$reason}";
            cron_log_skipped_job($id, $gscOn ? 'gsc_daily_sync' : 'ga4_daily_sync', $reason, cron_today($tz));
            $b['googleSkippedSlot'] = $slot;
        }
        return;
    }
    if (!function_exists('cron_google_sync')) {
        $ctx['skipped'][] = "Google data sync ({$name}): the server-side Google sync is not installed on this server yet.";
        return;
    }

    if ((int) ($b['googleSlot'] ?? 0) !== $slot) {
        $b['googleSlot'] = $slot;
        $b['googleAttempts'] = 0;
    }
    $b['googleAttempts'] = (int) ($b['googleAttempts'] ?? 0) + 1;
    $b['googleTriedAt'] = cron_iso();
    $b['googleOk'] = false;

    cron_book_save($id, $b); // counted before the work: a crash (memory, time limit) must not repeat for ever
    $days = (int) ($b['longTries'] ?? 0) < 2 ? cg_sync_days($site) : 90;
    if ($days > 90) {
        $b['longTries'] = (int) ($b['longTries'] ?? 0) + 1;
        cron_book_save($id, $b);
    }
    $r = cron_google_sync($site, $days);
    if ($days > 90 && (int) ($r['days'] ?? 0) === $days && !empty($r['ok'])) {
        unset($b['longTries']);
    }
    google_use_site(null);
    $ok = !empty($r['ok']);
    $b['googleOk'] = $ok;
    $rows = (int) ($r['gscRows'] ?? 0) + (int) ($r['ga4Rows'] ?? 0);
    $ctx['records'] += $rows;
    $ctx['tasksRun'][] = "Google data sync ({$name})";
    if ($ok || $rows > 0) {
        $ctx['didWork'] = true;
    }
    if (!$ok) {
        $msgs = array_map(fn($e) => is_array($e) ? (string) ($e['message'] ?? '') : (string) $e, (array) ($r['errors'] ?? []));
        $ctx['errors'][] = "Google data sync ({$name}): " . (trim(implode(' ', $msgs)) ?: ($r['summary'] ?? 'failed'));
        $ctx['failed']++;
    }

    // AI & search visibility extras: best effort, never fails the main sync (as in the browser).
    // cron_google_sync() may already have run them (it then returns 'extras').
    if (is_array($r['extras'] ?? null)) {
        if (!empty($r['extras']['ok'])) {
            $ctx['didWork'] = true;
        }
    } elseif ($ok && function_exists('cron_extras_sync') && cron_time_left($ctx) > 15) {
        try {
            $x = cron_extras_sync($site, 90);
            if (!empty($x['ok'])) {
                $ctx['didWork'] = true;
            }
        } catch (Throwable $e) {
            error_log('Sitelift cron extras: ' . $e->getMessage());
        } finally {
            google_use_site(null);
        }
    }
}

/* ----------------------------- Rank checks ----------------------------- */

/** Keyword rank checks on the website's cadence. Port of the keyword part of cronEngine + rankTracker.ts. */
/**
 * Per-site scheduled tasks, in run order: function => [label, module id or null for always on].
 * Tasks of modules switched off in Settings > Modules are skipped.
 */
function cron_site_tasks(): array
{
    $all = [
        'cron_task_google' => ['Google data sync', null],
        'cron_task_ranks' => ['Keyword rank check', 'keywords'],
        'audit_cron_task' => ['Site audit', 'audit'],
        'competitors_cron_task' => ['Competitor analysis', 'competitors'],
        'market_cron_task' => ['Market analysis', 'market'],
    ];
    $out = [];
    foreach ($all as $fn => [$label, $module]) {
        if (function_exists($fn) && ($module === null || module_enabled($module))) {
            $out[$fn] = $label;
        }
    }
    return $out;
}

function cron_task_ranks(array $site, array &$b, array &$ctx): void
{
    $id = (string) $site['id'];
    $name = (string) ($site['name'] ?? $id);
    $cadence = ($site['rankTrackingCadence'] ?? '') ?: 'weekly';
    $all = (array) (state_read('sitelift_keywords') ?? []);
    $active = array_values(array_filter($all, fn($k) => is_array($k) && ($k['websiteId'] ?? null) === $id && ($k['status'] ?? '') === 'active'));
    if (!$active) {
        unset($b['rankPending']);
        return;
    }
    $force = $ctx['force'];
    $pending = is_array($b['rankPending'] ?? null) ? $b['rankPending'] : [];
    $activeIds = array_map(fn($k) => (string) $k['id'], $active);

    if ($force) {
        $pending = $activeIds;
    } elseif ($pending) {
        // Resume a check that ran out of time in an earlier run.
        $pending = array_values(array_intersect($pending, $activeIds));
    } else {
        if ($cadence === 'on_demand') {
            return;
        }
        $tracked = array_filter(array_map(fn($k) => $k['lastTrackedAt'] ?? null, $active));
        sort($tracked);
        $lastTracked = cron_ts($tracked[0] ?? null);
        $dueHours = $cadence === 'monthly' ? 24 * 30 : 24 * 7;
        if ($lastTracked !== null && (time() - $lastTracked) / 3600 < $dueHours) {
            return;
        }
        // A check that failed without results (e.g. no Search Console data or a provider error) waits a day.
        $failedAt = cron_ts($b['rankFailedAt'] ?? null);
        if ($failedAt !== null && time() - $failedAt < CRON_RANK_RETRY_AFTER) {
            return;
        }
        $pending = $activeIds;
    }
    if (!$pending) {
        unset($b['rankPending']);
        return;
    }

    $byId = [];
    foreach ($active as $k) {
        $byId[(string) $k['id']] = $k;
    }
    $todo = array_values(array_filter(array_map(fn($kid) => $byId[$kid] ?? null, $pending)));
    $r = cron_check_keyword_ranks($site, $todo, $ctx);
    $remaining = array_values(array_diff($pending, $r['done']));
    if ($remaining && !$r['errors']) {
        $b['rankPending'] = $remaining;
        $ctx['deferred']++;
    } else {
        unset($b['rankPending']);
    }
    if ($r['errors'] && !$r['checked']) {
        $b['rankFailedAt'] = cron_iso();
    } else {
        unset($b['rankFailedAt']);
    }
    $ctx['records'] += $r['checked'];
    $ctx['tasksRun'][] = "Keyword rank check ({$name}, {$r['checked']} keywords)";
    if ($r['checked']) {
        $ctx['didWork'] = true;
    }
    if ($r['errors'] && !$r['checked']) {
        $ctx['errors'][] = "Keyword rank check ({$name}): {$r['errors'][0]}";
        $ctx['failed']++;
    }
}

/* --------------------------- Rank markets --------------------------- */

/** ISO alpha-2 (as stored on keywords) to Search Console's lower-case alpha-3 country code (src/data/countryIso3.ts). */
const CRON_ISO3 = [
    'IN' => 'ind', 'US' => 'usa', 'GB' => 'gbr', 'CA' => 'can', 'AU' => 'aus', 'DE' => 'deu', 'FR' => 'fra', 'SG' => 'sgp',
    'AE' => 'are', 'SA' => 'sau', 'JP' => 'jpn', 'BR' => 'bra', 'ES' => 'esp', 'IT' => 'ita', 'NL' => 'nld', 'SE' => 'swe',
    'CH' => 'che', 'PL' => 'pol', 'TR' => 'tur', 'ID' => 'idn', 'MY' => 'mys', 'TH' => 'tha', 'VN' => 'vnm', 'PH' => 'phl',
    'PK' => 'pak', 'BD' => 'bgd', 'NZ' => 'nzl', 'ZA' => 'zaf', 'EG' => 'egy', 'NG' => 'nga', 'KE' => 'ken', 'AR' => 'arg',
    'MX' => 'mex', 'CO' => 'col', 'CL' => 'chl', 'PE' => 'per', 'KR' => 'kor', 'TW' => 'twn', 'HK' => 'hkg', 'IL' => 'isr',
    'IE' => 'irl', 'NO' => 'nor', 'DK' => 'dnk', 'FI' => 'fin', 'BE' => 'bel', 'AT' => 'aut', 'PT' => 'prt', 'GR' => 'grc',
    'CZ' => 'cze', 'RO' => 'rou', 'HU' => 'hun', 'UA' => 'ukr', 'QA' => 'qat', 'KW' => 'kwt', 'OM' => 'omn', 'BH' => 'bhr',
    'LK' => 'lka', 'NP' => 'npl', 'MA' => 'mar', 'DZ' => 'dza', 'TN' => 'tun', 'GH' => 'gha', 'ET' => 'eth', 'TZ' => 'tza',
    'UG' => 'uga', 'EC' => 'ecu', 'VE' => 'ven', 'CR' => 'cri', 'PA' => 'pan', 'UY' => 'ury', 'IS' => 'isl', 'LU' => 'lux',
    'HR' => 'hrv', 'BG' => 'bgr', 'SK' => 'svk', 'SI' => 'svn', 'RS' => 'srb', 'EE' => 'est', 'LV' => 'lva', 'LT' => 'ltu',
    'CY' => 'cyp', 'MT' => 'mlt',
];

/** Country names, as ALL_COUNTRIES in src/data/geoConstants.ts. */
const CRON_COUNTRY_NAMES = [
    'IN' => 'India', 'US' => 'United States', 'GB' => 'United Kingdom', 'CA' => 'Canada',
    'AU' => 'Australia', 'DE' => 'Germany', 'FR' => 'France', 'SG' => 'Singapore',
    'AE' => 'United Arab Emirates', 'SA' => 'Saudi Arabia', 'JP' => 'Japan', 'BR' => 'Brazil',
    'ES' => 'Spain', 'IT' => 'Italy', 'NL' => 'Netherlands', 'SE' => 'Sweden',
    'CH' => 'Switzerland', 'PL' => 'Poland', 'TR' => 'Turkey', 'ID' => 'Indonesia',
    'MY' => 'Malaysia', 'TH' => 'Thailand', 'VN' => 'Vietnam', 'PH' => 'Philippines',
    'PK' => 'Pakistan', 'BD' => 'Bangladesh', 'NZ' => 'New Zealand', 'ZA' => 'South Africa',
    'EG' => 'Egypt', 'NG' => 'Nigeria', 'KE' => 'Kenya', 'AR' => 'Argentina',
    'MX' => 'Mexico', 'CO' => 'Colombia', 'CL' => 'Chile', 'PE' => 'Peru',
    'KR' => 'South Korea', 'TW' => 'Taiwan', 'HK' => 'Hong Kong', 'IL' => 'Israel',
    'IE' => 'Ireland', 'NO' => 'Norway', 'DK' => 'Denmark', 'FI' => 'Finland',
    'BE' => 'Belgium', 'AT' => 'Austria', 'PT' => 'Portugal', 'GR' => 'Greece',
    'CZ' => 'Czech Republic', 'RO' => 'Romania', 'HU' => 'Hungary', 'UA' => 'Ukraine',
    'QA' => 'Qatar', 'KW' => 'Kuwait', 'OM' => 'Oman', 'BH' => 'Bahrain',
    'LK' => 'Sri Lanka', 'NP' => 'Nepal', 'MA' => 'Morocco', 'DZ' => 'Algeria',
    'TN' => 'Tunisia', 'GH' => 'Ghana', 'ET' => 'Ethiopia', 'TZ' => 'Tanzania',
    'UG' => 'Uganda', 'EC' => 'Ecuador', 'VE' => 'Venezuela', 'CR' => 'Costa Rica',
    'PA' => 'Panama', 'UY' => 'Uruguay', 'IS' => 'Iceland', 'LU' => 'Luxembourg',
    'HR' => 'Croatia', 'BG' => 'Bulgaria', 'SK' => 'Slovakia', 'SI' => 'Slovenia',
    'RS' => 'Serbia', 'EE' => 'Estonia', 'LV' => 'Latvia', 'LT' => 'Lithuania',
    'CY' => 'Cyprus', 'MT' => 'Malta',
];

const CRON_ALL_MARKETS = 'All countries and devices';

function cron_country_iso3($code): string
{
    return CRON_ISO3[strtoupper((string) $code)] ?? '';
}

/** Port of marketLabel(): e.g. "India, Mobile". */
function cron_market_label($country, $device): string
{
    $c = strtoupper((string) $country);
    $name = CRON_COUNTRY_NAMES[$c] ?? ($c !== '' ? $c : 'Unknown country');
    return $name . ', ' . ($device === 'desktop' ? 'Desktop' : 'Mobile');
}

/**
 * Port of rankTracker.estimateFromSegments: the keyword's country + device split from the search extras
 * (rankSegments rows: [query, country iso3, device, pageUrl, clicks, impressions, position]). Used when that
 * split is at most 3 days older than the main GSC data and was fetched after the keyword was added;
 * otherwise null and the blended estimate is used.
 */
function cron_estimate_from_segments($seg, array $k, string $siteEnd): ?array
{
    if (!is_array($seg) || !is_array($seg['rows'] ?? null) || empty($seg['endDate']) || (string) $seg['endDate'] < cron_add_days($siteEnd, -3)
        || (!empty($k['createdAt']) && (string) ($seg['fetchedAt'] ?? '') < (string) $k['createdAt'])) {
        return null;
    }
    $iso = cron_country_iso3($k['country'] ?? '');
    if ($iso === '') {
        return null;
    }
    $q = mb_strtolower(trim((string) ($k['keyword'] ?? '')), 'UTF-8');
    $dev = ($k['device'] ?? '') === 'desktop' ? 'DESKTOP' : 'MOBILE';
    $imp = 0;
    $w = 0.0;
    $pages = [];
    foreach ($seg['rows'] as $r) {
        if (!is_array($r) || ($r[0] ?? null) !== $q || ($r[1] ?? null) !== $iso || ($r[2] ?? null) !== $dev || !((float) ($r[6] ?? 0) > 0)) {
            continue;
        }
        $i = max(1, (float) ($r[5] ?? 0));
        $imp += $i;
        $w += (float) $r[6] * $i;
        $url = (string) ($r[3] ?? '');
        $pages[$url] = ($pages[$url] ?? 0) + $i;
    }
    $scope = cron_market_label($k['country'] ?? '', $k['device'] ?? '');
    if (!$imp) {
        return ['rank' => null, 'url' => null, 'scope' => $scope, 'asOf' => (string) $seg['endDate']];
    }
    arsort($pages);
    return ['rank' => max(1, (int) round($w / $imp)), 'url' => (string) array_key_first($pages), 'scope' => $scope, 'asOf' => (string) $seg['endDate']];
}

/** Port of rankTracker.estimateFromGsc. $rows = this website's GSC rows. */
function cron_estimate_from_gsc(array $rows, string $keyword, string $siteEnd): array
{
    $q = mb_strtolower(trim($keyword), 'UTF-8');
    $since = cron_add_days($siteEnd, -27);
    $imp = 0;
    $w = 0.0;
    $pages = [];
    foreach ($rows as $r) {
        $d = (string) ($r['date'] ?? '');
        if ($d < $since || $d > $siteEnd || mb_strtolower(trim((string) ($r['query'] ?? '')), 'UTF-8') !== $q) {
            continue;
        }
        $pos = (float) ($r['position'] ?? 0);
        if (!($pos > 0)) {
            continue;
        }
        $i = max(1, (float) ($r['impressions'] ?? 0));
        $imp += $i;
        $w += $pos * $i;
        $url = (string) ($r['pageUrl'] ?? '');
        $pages[$url] = ($pages[$url] ?? 0) + $i;
    }
    if (!$imp) {
        return ['rank' => null, 'url' => null];
    }
    arsort($pages); // stable in PHP 8: ties keep first-seen order, like Array.sort in the browser
    return ['rank' => max(1, (int) round($w / $imp)), 'url' => array_key_first($pages)];
}

/** One live SERP lookup, as the serp/rank route does. Returns ['rank', 'url'] or ['error']. */
function cron_serp_rank(array $cfg, array $k, string $domain): array
{
    $domain = norm_host($domain);
    $keyword = trim((string) ($k['keyword'] ?? ''));
    if ($keyword === '' || $domain === '') {
        return ['error' => 'keyword and domain are required.'];
    }
    $r = serp_search($cfg, $keyword, (string) ($k['country'] ?? 'us'), (string) ($k['language'] ?? 'en'), (string) ($k['device'] ?? 'desktop'));
    if (isset($r['error'])) {
        return ['error' => $r['error']];
    }
    foreach ($r['organic'] as [$pos, $link]) {
        $h = norm_host((string) $link);
        if ($h === $domain || substr($h, -strlen('.' . $domain)) === '.' . $domain) {
            return ['rank' => (int) $pos, 'url' => (string) $link, 'checked' => count($r['organic'])];
        }
    }
    return ['rank' => null, 'url' => null, 'checked' => count($r['organic'])];
}

/**
 * Port of rankTracker.checkKeywordRanks. Writes keyword updates, one snapshot per keyword per day and a
 * serp_rank_check sync job. Returns ['checked', 'ranked', 'errors', 'provider', 'done' => keyword ids].
 */
function cron_check_keyword_ranks(array $site, array $keywords, array &$ctx): array
{
    $id = (string) $site['id'];
    $settings = state_read('sitelift_global_settings');
    $provider = (is_array($settings) ? ($settings['serpProvider'] ?? '') : '') ?: 'built_in';
    $res = ['checked' => 0, 'ranked' => 0, 'errors' => [], 'provider' => $provider, 'done' => []];
    $todayStr = cron_today(cron_site_tz($site));
    $startedAt = cron_iso();
    $active = array_values(array_filter($keywords, fn($k) => ($k['status'] ?? '') === 'active'));
    $found = []; // [keyword, rank, url, asOf, source ('estimate'|'live'), scope]

    // Built-in engine (always on): Search Console estimates for every keyword when no live provider is set up,
    // and as the fallback when the live provider fails or a keyword ranks deeper than the live results.
    if (!isset($ctx['gsc'][$id])) {
        $ctx['gsc'][$id] = array_values(array_filter((array) (state_read_site('sitelift_gsc_metrics', $id) ?? []), fn($r) => is_array($r) && ($r['websiteId'] ?? null) === $id));
    }
    $rows = $ctx['gsc'][$id];
    $siteEnd = '';
    foreach ($rows as $r) {
        $d = (string) ($r['date'] ?? '');
        if ($d > $siteEnd) {
            $siteEnd = $d;
        }
    }
    $extras = state_read_site('sitelift_search_extras', $id);
    $seg = is_array($extras) && is_array($extras[$id] ?? null) ? ($extras[$id]['rankSegments'] ?? null) : null;
    $estimate = function (array $k) use ($seg, $rows, $siteEnd): ?array {
        if ($siteEnd === '') {
            return null;
        }
        $m = cron_estimate_from_segments($seg, $k, $siteEnd);
        if ($m) {
            return [$k, $m['rank'], $m['url'], $m['asOf'], 'estimate', $m['scope']];
        }
        $e = cron_estimate_from_gsc($rows, (string) ($k['keyword'] ?? ''), $siteEnd);
        return [$k, $e['rank'], $e['url'], $siteEnd, 'estimate', CRON_ALL_MARKETS];
    };
    $live = $provider !== 'built_in' && $provider !== 'custom';
    $cfg = $live ? serp_settings() : null;
    $liveError = '';
    foreach ($active as $k) {
        if ($live && $liveError === '') {
            if (cron_time_left($ctx) < 15) {
                break; // the rest continues in the next run
            }
            $r = cron_serp_rank($cfg, $k, (string) ($site['domain'] ?? ''));
            if (isset($r['error'])) {
                $liveError = $r['error'] ?: 'Rank check failed.';
            } else {
                $e = $r['rank'] === null ? $estimate($k) : null;
                if ($e && $e[1] !== null && $e[1] > (int) ($r['checked'] ?? 0)) {
                    $found[] = $e; // deeper than the provider looked: keep the Search Console estimate
                } else {
                    $found[] = [$k, $r['rank'], $r['url'], $todayStr, 'live', cron_market_label($k['country'] ?? '', $k['device'] ?? '')];
                }
                continue;
            }
        }
        $e = $estimate($k);
        if ($e) {
            $found[] = $e;
        }
    }
    if ($liveError !== '') {
        $res['errors'][] = 'Live rank provider: ' . rtrim($liveError, '. ') . '. The built-in engine estimated the remaining keywords from Search Console.';
    }
    if ($siteEnd === '' && (!$live || $liveError !== '')) {
        $res['errors'][] = 'No Search Console data yet. Connect Search Console for this website so the built-in engine can estimate positions.';
    } elseif ($siteEnd !== '' && $siteEnd < cron_add_days($todayStr, -5) && (!$live || $liveError !== '')) {
        $res['errors'][] = "Search Console data ends on {$siteEnd}, so estimated positions are as of that date. Sync Google data for current positions.";
    }

    if ($found) {
        $nowIso = cron_iso();
        $olds = [];
        // Snapshots first: "previous" = the rank of the latest earlier day (a same-day re-check keeps its previous rank).
        state_update('sitelift_rank_snapshots', function ($list) use ($found, $id, &$olds) {
            $list = is_array($list) && array_is_list($list) ? $list : [];
            foreach ($found as [$k, $rank, $url, $asOf, $source, $scope]) {
                $kid = (string) $k['id'];
                $same = null;
                $prior = null;
                foreach ($list as $sn) {
                    if (($sn['websiteId'] ?? null) !== $id || (string) ($sn['keywordId'] ?? '') !== $kid) {
                        continue;
                    }
                    $d = (string) ($sn['snapshotDate'] ?? '');
                    if ($d === $asOf && $same === null) {
                        $same = $sn;
                    } elseif ($d < $asOf && ($prior === null || $d > (string) $prior['snapshotDate'])) {
                        $prior = $sn;
                    }
                }
                $old = $same !== null ? ($same['previousRank'] ?? null) : ($prior !== null ? ($prior['rank'] ?? null) : ($k['currentRank'] ?? null));
                $olds[$kid] = $old;
                $rankedUrl = $rank !== null && $url ? $url : null;
                $snap = [
                    'id' => "snap-{$kid}-{$asOf}",
                    'keywordId' => $kid,
                    'websiteId' => $id,
                    'snapshotDate' => $asOf,
                    'keyword' => $k['keyword'] ?? '',
                    'rank' => $rank,
                    'previousRank' => $old,
                    'rankChange' => $old !== null && $rank !== null ? $old - $rank : 0,
                    'rankedUrl' => $rankedUrl,
                    'country' => ($k['country'] ?? '') ?: 'IN',
                    'language' => ($k['language'] ?? '') ?: 'en',
                    'device' => ($k['device'] ?? '') ?: 'mobile',
                ];
                if (isset($k['serpFeatures'])) {
                    $snap['serpFeatures'] = $k['serpFeatures'];
                }
                $snap['source'] = $source;
                $snap['scope'] = $scope;
                // upsertRankSnapshot: drop that keyword's snapshot of the same day, append the new one.
                $list = array_values(array_filter($list, fn($s) => !((string) ($s['keywordId'] ?? '') === $kid && ($s['snapshotDate'] ?? '') === $asOf)));
                $list[] = $snap;
            }
            return $list;
        });
        // Then the keywords (applied to the stored record, in case it changed during the check).
        state_update('sitelift_keywords', function ($list) use ($found, $olds, $nowIso) {
            $list = is_array($list) && array_is_list($list) ? $list : [];
            $index = [];
            foreach ($list as $i => $k) {
                if (is_array($k) && isset($k['id'])) {
                    $index[(string) $k['id']] = $i;
                }
            }
            foreach ($found as [$k, $rank, $url, , $source, $scope]) {
                $kid = (string) $k['id'];
                if (!isset($index[$kid])) {
                    continue; // deleted meanwhile
                }
                $cur = $list[$index[$kid]];
                $best = $cur['bestRank'] ?? null;
                $cur['previousRank'] = $olds[$kid] ?? null;
                $cur['currentRank'] = $rank;
                $cur['bestRank'] = $rank !== null ? ($best ? min((int) $best, $rank) : $rank) : $best;
                if ($rank !== null && $url) {
                    $cur['rankedUrl'] = $url; // empty when not ranking; never the target URL
                } else {
                    unset($cur['rankedUrl']);
                }
                $cur['rankSource'] = $source;
                $cur['rankScope'] = $scope;
                $cur['lastTrackedAt'] = $nowIso;
                $list[$index[$kid]] = $cur;
            }
            return $list;
        });
        foreach ($found as [$k, $rank]) {
            $res['checked']++;
            if ($rank !== null) {
                $res['ranked']++;
            }
            $res['done'][] = (string) $k['id'];
        }
    }

    $job = [
        'id' => 'job-serp-' . base_convert((string) cron_ms(), 10, 36),
        'websiteId' => $id,
        'jobType' => 'serp_rank_check',
        'status' => $res['errors'] && !$res['checked'] ? 'failed' : 'completed',
        'startedAt' => $startedAt,
        'endedAt' => cron_iso(),
        'lastSyncedDate' => $todayStr,
        'attempts' => 1,
        'recordsProcessed' => $res['checked'],
    ];
    if ($res['errors']) {
        $job['errorMessage'] = $res['errors'][0];
    }
    cron_add_sync_job($job);
    return $res;
}

/* ------------------------------ Retention ------------------------------ */

/**
 * One copy a day of users, settings, projects, tasks, reports and Google links, kept for 7 days in backups/daily.
 * The synced Google rows (state/site) are left out: they are large and can be fetched again.
 */
function cron_daily_copy(string $today): void
{
    $base = data_dir() . '/backups/daily';
    $dir = $base . '/' . $today;
    if (is_dir($dir) || !@mkdir($dir, 0700, true)) {
        return;
    }
    foreach (array_merge([data_dir() . '/users.json', data_dir() . '/google.json', data_dir() . '/google-sites.json'], glob(data_dir() . '/state/*.json') ?: []) as $f) {
        if (is_file($f) && filesize($f) < 64 * 1048576) {
            @file_put_contents($dir . '/' . basename($f) . '.gz', gzencode((string) file_get_contents($f), 6));
        }
    }
    $days = glob($base . '/20??-??-??', GLOB_ONLYDIR) ?: [];
    foreach (array_slice($days, 0, max(0, count($days) - 7)) as $old) {
        state_rmdir($old);
    }
}

/** Port of storage.pruneRetention(): delete rows older than the retention windows in settings. */
function cron_prune_retention(): int
{
    $st = state_read('sitelift_global_settings');
    $st = is_array($st) ? $st : [];
    $removed = 0;
    $rules = [
        ['sitelift_page_metrics', 'date', 'defaultRetentionDaysDailyMetrics'],
        ['sitelift_gsc_metrics', 'date', 'defaultRetentionDaysGscQueries'],
        ['sitelift_rank_snapshots', 'snapshotDate', 'defaultRetentionDaysRankSnapshots'],
        ['sitelift_sync_jobs', 'startedAt', 'defaultRetentionDaysSyncLogs'],
    ];
    foreach ($rules as [$key, $field, $setting]) {
        $days = (int) ($st[$setting] ?? 0);
        if (state_is_site_key($key)) {
            $days = !$days || $days === 180 ? 365 : max(200, $days); // as googleRetentionDays() in storage.ts
        }
        $cut = gmdate('Y-m-d', time() - max(30, $days ?: 365) * 86400);
        $keep = fn($r) => substr((string) ((is_array($r) ? ($r[$field] ?? '') : '') ?: ''), 0, 10) >= $cut;
        $prune = function ($cur) use ($keep, &$removed) {
            $cur = is_array($cur) && array_is_list($cur) ? $cur : [];
            $kept = array_values(array_filter($cur, $keep));
            $removed += count($cur) - count($kept);
            return $kept;
        };
        // Per-project collections are pruned one project at a time (smaller files, shorter locks).
        foreach (state_is_site_key($key) ? state_site_list($key) : [null] as $site) {
            $list = $site === null ? state_read($key) : state_read_site($key, $site);
            if (!is_array($list) || !array_is_list($list) || count(array_filter($list, $keep)) === count($list)) {
                continue; // nothing to prune: don't rewrite the file
            }
            unset($list);
            $site === null ? state_update($key, $prune) : state_update_site($key, $site, $prune);
        }
    }
    return $removed;
}

/* ------------------------- Automatic scheduling ------------------------- */

const CRON_AUTO_RECHECK = 24 * 3600;
const CRON_GITHUB_RESYNC = 7 * 24 * 3600;
const CRON_GITHUB_SECRET = 'SITELIFT_CRON_URL';
const CRON_GITHUB_WORKFLOW = 'sitelift-cron.yml';
const CRON_GITHUB_NOTE = 'GitHub can delay scheduled runs, and pauses them in public repositories after 60 days without activity (private repositories are not paused).';

function cron_cli_path(): string
{
    return realpath(__DIR__ . '/cron-cli.php') ?: (__DIR__ . '/cron-cli.php');
}

/** Stable id of this installation (its cron-cli.php path), used to tag the crontab line. */
function cron_install_id(): string
{
    return substr(sha1(cron_cli_path()), 0, 12);
}

function cron_is_exe(string $path): bool
{
    return $path !== '' && @is_file($path) && @is_executable($path);
}

/**
 * The PHP command-line binary for the cron job. Under LiteSpeed/PHP-FPM, PHP_BINARY is lsphp or php-fpm,
 * which can't run scripts, so the `php` next to it (PHP_BINDIR) is preferred: it is the same PHP version.
 */
function cron_php_cli(): string
{
    $cands = [];
    $bin = (string) PHP_BINARY;
    if ($bin !== '') {
        if (PHP_SAPI === 'cli' && preg_match('/^php[0-9.]*$/i', basename($bin))) {
            $cands[] = $bin;
        }
        $cands[] = dirname($bin) . '/php';
    }
    $cands[] = PHP_BINDIR . '/php';
    $cands[] = '/usr/bin/php';
    $cands[] = '/usr/local/bin/php';
    foreach (array_unique($cands) as $c) {
        if (cron_is_exe($c)) {
            return $c;
        }
    }
    return 'php';
}

function cron_shell_arg(string $s): string
{
    return preg_match('#^[A-Za-z0-9_./=:-]+$#', $s) ? $s : escapeshellarg($s);
}

function cron_cli_command(): string
{
    return cron_shell_arg(cron_php_cli()) . ' ' . cron_shell_arg(cron_cli_path());
}

/** The exact line Sitelift adds to the crontab (minute 7 of every hour). */
function cron_crontab_line(): string
{
    return '7 * * * * ' . cron_cli_command() . ' >/dev/null 2>&1 # sitelift:' . cron_install_id();
}

function cron_can_exec(): bool
{
    return function_exists('proc_open') || function_exists('exec');
}

/** Run a program without a shell. Returns [exitCode, stdout, stderr]; exit code -1 when it could not start. */
function cron_exec(array $argv, ?string $stdin = null): array
{
    if (function_exists('proc_open')) {
        $pipes = [];
        $p = @proc_open($argv, [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
        if (!is_resource($p)) {
            return [-1, '', 'Could not start ' . basename((string) $argv[0]) . '.'];
        }
        if ($stdin !== null) {
            fwrite($pipes[0], $stdin);
        }
        fclose($pipes[0]);
        $out = (string) stream_get_contents($pipes[1]);
        $err = (string) stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);
        return [proc_close($p), $out, $err];
    }
    if (!function_exists('exec')) {
        return [-1, '', 'PHP may not run programs on this host.'];
    }
    // exec() trims every output line, so output goes through temporary files to keep it byte-exact.
    $tmp = data_dir() . '/.crontab-' . bin2hex(random_bytes(4));
    $cmd = implode(' ', array_map('escapeshellarg', $argv));
    if ($stdin !== null) {
        if (@file_put_contents($tmp . '.in', $stdin) === false) {
            return [-1, '', 'Could not write a temporary file.'];
        }
        $cmd .= ' < ' . escapeshellarg($tmp . '.in');
    }
    $lines = [];
    $code = -1;
    @exec($cmd . ' > ' . escapeshellarg($tmp . '.out') . ' 2> ' . escapeshellarg($tmp . '.err'), $lines, $code);
    $out = (string) @file_get_contents($tmp . '.out');
    $err = (string) @file_get_contents($tmp . '.err');
    foreach (['.in', '.out', '.err'] as $x) {
        @unlink($tmp . $x);
    }
    return [$code, $out, $err];
}

function cron_find_crontab(): ?string
{
    $env = (string) getenv('SITELIFT_CRONTAB');
    if ($env !== '') {
        return cron_is_exe($env) ? $env : null;
    }
    $dirs = array_filter(explode(PATH_SEPARATOR, (string) getenv('PATH')));
    foreach (array_merge($dirs, ['/usr/bin', '/bin', '/usr/local/bin']) as $d) {
        if (cron_is_exe(rtrim($d, '/') . '/crontab')) {
            return rtrim($d, '/') . '/crontab';
        }
    }
    return null;
}

/** Returns [ok, content, error]. "No crontab for user" counts as an empty crontab. */
function cron_crontab_read(string $bin): array
{
    [$code, $out, $err] = cron_exec([$bin, '-l']);
    if ($code === 0) {
        return [true, $out, ''];
    }
    if (preg_match('/no crontab/i', $err . $out)) {
        return [true, '', ''];
    }
    return [false, '', trim($err ?: $out) ?: 'crontab exited with code ' . $code];
}

/**
 * Add or update Sitelift's tagged line. Every other line is kept exactly as it was, in the same order.
 * Returns the new crontab, or null when nothing needs to change.
 */
function cron_crontab_merge(string $existing, string $line, string $marker): ?string
{
    $lines = $existing === '' ? [] : explode("\n", $existing);
    if ($lines && end($lines) === '') {
        array_pop($lines);
    }
    // Old Vixie cron prints a 3-line "DO NOT EDIT" header with `crontab -l`; it must not be fed back.
    while ($lines && preg_match('/^# (DO NOT EDIT THIS FILE|\(.* installed on |\(Cron version )/', $lines[0])) {
        array_shift($lines);
    }
    $out = [];
    $found = 0;
    $same = false;
    foreach ($lines as $l) {
        if (strpos($l, $marker) !== false) {
            $found++;
            if ($found === 1) {
                $same = rtrim($l, "\r") === $line;
                $out[] = $line;
            }
            continue;
        }
        $out[] = $l;
    }
    if ($found === 1 && $same) {
        return null;
    }
    if (!$found) {
        $out[] = $line;
    }
    return implode("\n", $out) . "\n";
}

function cron_is_local_host(string $host): bool
{
    $host = strtolower(trim(preg_replace('/:\d+$/', '', $host), '[]'));
    if ($host === '' || $host === 'localhost' || preg_match('/\.(localhost|local|test|internal|lan|home)$/', $host) || strpos($host, '.') === false && strpos($host, ':') === false) {
        return true;
    }
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        return !filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
    }
    return false;
}

/** A public https address another service (GitHub) can reach. */
function cron_is_public_https(string $url): bool
{
    $p = parse_url($url);
    return is_array($p) && strtolower($p['scheme'] ?? '') === 'https' && !empty($p['host'])
        && preg_match('/^[A-Za-z0-9.-]+$/', $p['host']) && !cron_is_local_host($p['host']) && empty($p['user']) && empty($p['query']);
}

/**
 * The Host header of this request can be trusted for the cron URL: a signed-in request, or the
 * first-run setup request (one administrator created in the last 10 minutes, no address known yet).
 */
function cron_host_trusted(): bool
{
    if (PHP_SAPI === 'cli' || empty($_SERVER['HTTP_HOST'])) {
        return false;
    }
    if (function_exists('current_user') && current_user()) {
        return true;
    }
    if ((string) (cron_config()['publicBase'] ?? '') !== '') {
        return false;
    }
    $u = users();
    $t = count($u) === 1 ? strtotime((string) ($u[0]['createdAt'] ?? '')) : false;
    return $t !== false && time() - $t < 600;
}

/**
 * This install's public https base URL ('' when not known). Remembered from trusted web requests so the
 * CLI and later requests know it too. SITELIFT_PUBLIC_URL overrides it (e.g. behind a proxy).
 */
function cron_public_base(): string
{
    $env = rtrim((string) getenv('SITELIFT_PUBLIC_URL'), '/');
    if ($env !== '') {
        return cron_is_public_https($env) ? $env : '';
    }
    $stored = (string) (cron_config()['publicBase'] ?? '');
    if (cron_host_trusted()) {
        $cur = base_url();
        if (cron_is_public_https($cur)) {
            if ($cur !== $stored) {
                cron_config_update_safe(function (array $c) use ($cur) {
                    $c['publicBase'] = $cur;
                    return $c;
                });
                $GLOBALS['sitelift_cron_base_changed'] = true;
            }
            return $cur;
        }
    }
    return cron_is_public_https($stored) ? $stored : '';
}

/** Ensure the cron token exists without ever stopping the request. */
function cron_token_safe(): string
{
    $t = cron_config()['token'];
    if ($t !== '') {
        return $t;
    }
    $c = cron_config_update_safe(function (array $c) {
        if ($c['token'] === '') {
            $c['token'] = bin2hex(random_bytes(32));
        }
        return $c;
    });
    return (string) ($c['token'] ?? '');
}

/** Layer 1: the system crontab. Never throws. */
function cron_setup_system_cron(): array
{
    $now = cron_iso();
    $base = ['method' => 'none', 'ok' => false, 'active' => false, 'state' => 'unavailable', 'checkedAt' => $now];
    $s = cron_status_read();
    $lastCli = cron_ts($s['lastCliAt'] ?? null);
    if ($lastCli !== null && time() - $lastCli <= CRON_AUTOMATIC_WINDOW) {
        return ['method' => 'existing', 'ok' => true, 'active' => true, 'state' => 'active',
            'message' => 'A system cron job already runs Sitelift every hour, so nothing was added.'] + $base;
    }
    if (getenv('SITELIFT_AUTO_CRON') === '0') {
        return ['state' => 'off', 'message' => 'Adding a cron job automatically is turned off (SITELIFT_AUTO_CRON=0).'] + $base;
    }
    if (!cron_can_exec()) {
        return ['message' => 'This host does not let PHP run programs (proc_open and exec are disabled), so Sitelift cannot add a cron job itself.'] + $base;
    }
    $bin = cron_find_crontab();
    if ($bin === null) {
        return ['message' => 'This server has no crontab program that PHP can use.'] + $base;
    }
    if (PHP_SAPI !== 'cli' && cron_is_local_host((string) ($_SERVER['HTTP_HOST'] ?? '')) && getenv('SITELIFT_CRONTAB') === false) {
        return ['state' => 'skipped', 'message' => 'Local installation, so no cron job was added to this computer.'] + $base;
    }
    [$ok, $content, $err] = cron_crontab_read($bin);
    if (!$ok) {
        return ['message' => 'The crontab program is not available to this account: ' . mb_substr($err, 0, 160)] + $base;
    }
    $cli = cron_cli_path();
    $marker = '# sitelift:' . cron_install_id();
    foreach (explode("\n", $content) as $l) {
        $t = ltrim($l);
        if ($t !== '' && $t[0] !== '#' && strpos($l, $marker) === false && strpos($l, $cli) !== false) {
            return ['method' => 'existing', 'ok' => true, 'active' => true, 'state' => 'installed', 'installedAt' => $now,
                'message' => 'The crontab already has a cron job for Sitelift, so nothing was added.'] + $base;
        }
    }
    $line = cron_crontab_line();
    $next = cron_crontab_merge($content, $line, $marker);
    if ($next !== null) {
        [$code, , $werr] = cron_exec([$bin, '-'], $next);
        if ($code !== 0) {
            return ['message' => 'The crontab could not be saved: ' . mb_substr(trim($werr) ?: 'exit code ' . $code, 0, 160)] + $base;
        }
    }
    [$ok2, $check] = cron_crontab_read($bin);
    if (!$ok2 || !in_array($line, array_map(fn($l) => rtrim($l, "\r"), explode("\n", $check)), true)) {
        return ['message' => 'The cron job was saved but could not be found when the crontab was read back.'] + $base;
    }
    $prev = cron_config()['systemCron'] ?? [];
    $installedAt = $next === null && is_array($prev) && ($prev['state'] ?? '') === 'installed' && !empty($prev['installedAt']) ? $prev['installedAt'] : $now;
    return ['method' => 'crontab', 'ok' => true, 'active' => true, 'state' => 'installed', 'installedAt' => $installedAt, 'line' => $line,
        'message' => $next === null ? 'The hourly cron job is in this account\'s crontab.' : 'Added an hourly cron job to this account\'s crontab.'] + $base;
}

/** GitHub API request for the App Updates repository (token handling and redirects as in the updater). */
function cron_github_call(array $c, string $method, string $path, $body = null): array
{
    if (function_exists('upd_http')) {
        return upd_http($c, $method, upd_api() . '/repos/' . $c['repo'] . $path, $body, 20);
    }
    return [0, null, 'The updater is not loaded.'];
}

/**
 * Layer 2: store this install's cron URL as the repository secret SITELIFT_CRON_URL, so the workflow
 * .github/workflows/sitelift-cron.yml opens it every hour. Needs App Updates' repository + token.
 * $opts['force']: talk to GitHub even when nothing changed since the last successful sync. Never throws.
 */
function cron_github_sync(array $opts = []): array
{
    $now = cron_iso();
    try {
        $res = cron_github_sync_inner(!empty($opts['force']), $now);
    } catch (Throwable $e) {
        error_log('Sitelift cron GitHub: ' . $e->getMessage());
        $res = ['active' => false, 'state' => 'error', 'message' => 'Could not set up GitHub Actions: ' . $e->getMessage()];
    }
    $res += ['repo' => '', 'lastSetAt' => null, 'checkedAt' => $now, 'note' => CRON_GITHUB_NOTE];
    if (empty($res['unchanged'])) {
        cron_config_update_safe(function (array $c) use ($res) {
            $c['github'] = $res;
            return $c;
        });
    }
    unset($res['unchanged'], $res['fingerprint']);
    return $res;
}

function cron_github_sync_inner(bool $force, string $now): array
{
    $prev = cron_config()['github'] ?? [];
    $prev = is_array($prev) ? $prev : [];
    if (!function_exists('upd_cfg')) {
        return ['active' => false, 'state' => 'not_connected', 'message' => 'App Updates is not available on this server.'];
    }
    $u = upd_cfg();
    $repo = (string) $u['repo'];
    $keep = ['lastSetAt' => (($prev['repo'] ?? '') === $repo) ? ($prev['lastSetAt'] ?? null) : null, 'repo' => $repo];
    if ($repo === '') {
        return ['active' => false, 'state' => 'not_connected', 'message' => 'Not connected. Add the GitHub repository and an access token in App Updates.'] + $keep;
    }
    if ((string) $u['token'] === '') {
        return ['active' => false, 'state' => 'not_connected', 'message' => 'Add a fine-grained access token in App Updates to turn this on.'] + $keep;
    }
    $base = cron_public_base();
    if ($base === '') {
        return ['active' => false, 'state' => 'no_public_url', 'message' => 'Waiting for the public https address of this site. Open Sitelift on its domain (not localhost) while signed in.'] + $keep;
    }
    if (!function_exists('sodium_crypto_box_seal')) {
        return ['active' => false, 'state' => 'error', 'message' => 'The PHP sodium extension is missing on this server, so the GitHub secret cannot be encrypted.'] + $keep;
    }
    $token = cron_token_safe();
    if ($token === '') {
        return ['active' => false, 'state' => 'error', 'message' => 'The cron URL could not be created (storage folder not writable).'] + $keep;
    }
    $url = $base . '/api/cron/run?token=' . $token;
    $fp = hash('sha256', $repo . "\n" . $u['token'] . "\n" . $url);
    $lastSet = cron_ts($prev['lastSetAt'] ?? null);
    if (!$force && ($prev['fingerprint'] ?? '') === $fp && !empty($prev['active']) && $lastSet !== null && time() - $lastSet < CRON_GITHUB_RESYNC) {
        return $prev + ['unchanged' => true];
    }

    $perm = 'The access token cannot manage Actions secrets in ' . $repo . '. Edit the fine-grained token on GitHub and give it "Secrets: Read and write" and "Actions: Read and write" on this repository, in addition to "Contents: Read". Then click Set up automatically.';
    $fail = function (int $st, $json, string $raw, string $what) use ($perm, $keep): array {
        if ($st === 401) {
            return ['active' => false, 'state' => 'error', 'message' => 'GitHub rejected the access token. Paste a new one in App Updates.'] + $keep;
        }
        if ($st === 403 || $st === 404) {
            return ['active' => false, 'state' => 'needs_permission', 'message' => $perm] + $keep;
        }
        if ($st === 0) {
            return ['active' => false, 'state' => 'error', 'message' => 'Could not reach GitHub from this server: ' . mb_substr($raw, 0, 160)] + $keep;
        }
        return ['active' => false, 'state' => 'error', 'message' => 'GitHub returned HTTP ' . $st . ' while ' . $what . ': ' . mb_substr((string) (is_array($json) ? ($json['message'] ?? '') : $raw), 0, 160)] + $keep;
    };

    [$st, $json, $raw] = cron_github_call($u, 'GET', '/actions/secrets/public-key');
    if ($st !== 200 || !is_array($json) || empty($json['key']) || empty($json['key_id'])) {
        return $fail($st, $json, $raw, 'reading the repository public key');
    }
    $pk = base64_decode((string) $json['key'], true);
    if ($pk === false || strlen($pk) !== SODIUM_CRYPTO_BOX_PUBLICKEYBYTES) {
        return ['active' => false, 'state' => 'error', 'message' => 'GitHub returned an invalid repository public key.'] + $keep;
    }
    $sealed = base64_encode(sodium_crypto_box_seal($url, $pk));
    [$st, $json, $raw] = cron_github_call($u, 'PUT', '/actions/secrets/' . CRON_GITHUB_SECRET, ['encrypted_value' => $sealed, 'key_id' => (string) $json['key_id']]);
    if ($st !== 201 && $st !== 204) {
        return $fail($st, $json, $raw, 'saving the secret');
    }
    $done = ['repo' => $repo, 'lastSetAt' => $now, 'fingerprint' => $fp];

    // The workflow must exist on the default branch and be enabled (GitHub pauses it after 60 idle days on public repos).
    [$st, $wf] = cron_github_call($u, 'GET', '/actions/workflows/' . CRON_GITHUB_WORKFLOW);
    if ($st === 404) {
        return ['active' => false, 'state' => 'no_workflow', 'message' => 'The secret ' . CRON_GITHUB_SECRET . ' is saved, but ' . $repo . ' has no .github/workflows/' . CRON_GITHUB_WORKFLOW . ' on its default branch yet. Push the latest Sitelift code to the repository.'] + $done;
    }
    if ($st !== 200 || !is_array($wf)) {
        return ['active' => true, 'state' => 'active', 'message' => 'The secret ' . CRON_GITHUB_SECRET . ' is saved. Sitelift could not check the workflow (HTTP ' . $st . '); give the token "Actions: Read and write" so it can.'] + $done;
    }
    $state = (string) ($wf['state'] ?? 'active');
    if ($state === 'disabled_inactivity') {
        [$st2] = cron_github_call($u, 'PUT', '/actions/workflows/' . CRON_GITHUB_WORKFLOW . '/enable');
        if ($st2 === 204 || $st2 === 200) {
            return ['active' => true, 'state' => 'active', 'message' => 'GitHub had paused the hourly workflow after 60 days without activity. Sitelift turned it back on and saved the cron URL.'] + $done;
        }
        return ['active' => false, 'state' => 'needs_permission', 'message' => 'GitHub paused the hourly workflow after 60 days without activity, and the token may not turn it back on. Give it "Actions: Read and write", or enable the workflow in the Actions tab.'] + $done;
    }
    if ($state !== 'active') {
        return ['active' => false, 'state' => 'disabled', 'message' => 'The workflow "Sitelift scheduler" is turned off in ' . $repo . '. Turn it on in the repository\'s Actions tab.'] + $done;
    }
    return ['active' => true, 'state' => 'active', 'message' => 'GitHub Actions opens the cron URL every hour (secret ' . CRON_GITHUB_SECRET . ' in ' . $repo . ').'] + $done;
}

/**
 * Set up automatic scheduling: the system crontab and the GitHub Actions secret. Cheap, never throws.
 * Call it after the first-run admin setup, from the status route (lazily) and on demand.
 * $opts['force']: also re-sync the GitHub secret when nothing changed. Returns the scheduling status.
 */
function cron_auto_setup(array $opts = []): array
{
    $fp = null;
    try {
        $fp = @fopen(data_dir() . '/.lock-cron-auto', 'c');
        if ($fp && !flock($fp, LOCK_EX | LOCK_NB)) {
            fclose($fp);
            $fp = null;
            return cron_scheduling_status(false);
        }
        $sys = cron_setup_system_cron();
        cron_config_update_safe(function (array $c) use ($sys) {
            $c['systemCron'] = $sys;
            return $c;
        });
        cron_github_sync(['force' => !empty($opts['force'])]);
        cron_config_update_safe(function (array $c) {
            $c['autoCheckedAt'] = cron_iso();
            return $c;
        });
        return cron_scheduling_status(false);
    } catch (Throwable $e) {
        error_log('Sitelift cron auto-setup: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
        return ['error' => $e->getMessage()];
    } finally {
        if ($fp) {
            flock($fp, LOCK_UN);
            fclose($fp);
        }
    }
}

/** Lazy setup from the status route: when not checked for 24 h, or the public address just became known. */
function cron_auto_maybe(): void
{
    try {
        $before = (string) (cron_config()['publicBase'] ?? '');
        cron_public_base();
        $cfg = cron_config();
        $last = cron_ts($cfg['autoCheckedAt'] ?? null);
        $baseNew = !empty($GLOBALS['sitelift_cron_base_changed']) && $before !== (string) ($cfg['publicBase'] ?? '');
        if ($last === null || time() - $last > CRON_AUTO_RECHECK || $baseNew) {
            cron_auto_setup();
        }
    } catch (Throwable $e) {
        error_log('Sitelift cron auto-setup: ' . $e->getMessage());
    }
}

/** Which way a background run can start after the response: PHP-FPM, LiteSpeed (Hostinger) or a loopback request. */
function cron_visit_method(): string
{
    if (function_exists('fastcgi_finish_request')) {
        return 'php-fpm';
    }
    if (function_exists('litespeed_finish_request')) {
        return 'litespeed';
    }
    return function_exists('curl_init') ? 'loopback' : 'none';
}

/** Send the response to the client now and keep running (PHP-FPM or LiteSpeed). False when neither is available. */
function cron_finish_response(): bool
{
    if (function_exists('fastcgi_finish_request')) {
        return (bool) @fastcgi_finish_request();
    }
    if (function_exists('litespeed_finish_request')) {
        return (bool) @litespeed_finish_request();
    }
    return false;
}

/** The `scheduling` part of the status: which layers are active and what to do next. */
function cron_scheduling_status(bool $admin): array
{
    $cfg = cron_config();
    $s = cron_status_read();
    $now = time();
    $win = CRON_AUTOMATIC_WINDOW;

    $sys = is_array($cfg['systemCron'] ?? null) ? $cfg['systemCron'] : [];
    $lastCli = cron_ts($s['lastCliAt'] ?? null);
    if ($lastCli !== null && $now - $lastCli <= $win) {
        $system = ['active' => true, 'state' => 'active', 'method' => $sys['method'] ?? 'existing', 'message' => 'The system cron job runs Sitelift every hour.'];
    } elseif (($sys['state'] ?? '') === 'installed') {
        $since = cron_ts($sys['installedAt'] ?? ($sys['checkedAt'] ?? null)) ?? $now;
        $system = $now - $since > $win
            ? ['active' => false, 'state' => 'not_running', 'method' => $sys['method'] ?? 'crontab', 'message' => 'The cron job is in the crontab but has not run in the last 3 hours. This host may not run cron jobs added this way.']
            : ['active' => true, 'state' => 'installed', 'method' => $sys['method'] ?? 'crontab', 'message' => (string) ($sys['message'] ?? 'The hourly cron job is in the crontab.') . ' Waiting for its first run.'];
    } elseif ($sys) {
        $system = ['active' => false, 'state' => (string) ($sys['state'] ?? 'unavailable'), 'method' => (string) ($sys['method'] ?? 'none'), 'message' => (string) ($sys['message'] ?? '')];
    } else {
        $system = ['active' => false, 'state' => 'unknown', 'method' => 'none', 'message' => 'Not checked yet.'];
    }
    $system['lastRunAt'] = $s['lastCliAt'] ?? null;
    $system['checkedAt'] = $sys['checkedAt'] ?? null;

    $g = is_array($cfg['github'] ?? null) ? $cfg['github'] : [];
    $github = [
        'active' => !empty($g['active']),
        'state' => (string) ($g['state'] ?? 'not_connected'),
        'repo' => $admin ? (string) ($g['repo'] ?? '') : '',
        'message' => (string) ($g['message'] ?? 'Not connected. Add the GitHub repository and an access token in App Updates.'),
        'lastSetAt' => $g['lastSetAt'] ?? null,
        'lastPingAt' => $s['lastUrlAt'] ?? null,
        'note' => CRON_GITHUB_NOTE,
    ];

    $method = cron_visit_method();
    $visit = ['available' => $cfg['enabled'] && $method !== 'none', 'method' => $method];

    if (!$cfg['enabled']) {
        $rec = 'The server scheduler is turned off.';
    } elseif ($system['state'] === 'active') {
        $rec = 'The system cron job runs Sitelift every hour. Nothing else is needed.';
    } elseif ($github['active']) {
        $rec = 'GitHub Actions opens the cron URL every hour.' . ($system['active'] ? ' The system cron job is a second trigger.' : '') . ' App visits start a run when scheduled runs are late.';
    } elseif ($system['active']) {
        $rec = 'The system cron job was added and should start within the hour. App visits start a run when it is late.';
    } elseif (in_array($github['state'], ['needs_permission', 'no_workflow', 'disabled'], true)) {
        $rec = 'Finish the GitHub Actions setup (see below) for runs every hour. Until then, Sitelift runs after app visits.';
    } else {
        $rec = 'Connect the GitHub repository in App Updates with a token that can manage Actions secrets, or add an hourly cron job by hand (Manual setup). Until then, Sitelift runs after app visits.';
    }

    return ['systemCron' => $system, 'github' => $github, 'visitFallback' => $visit, 'recommended' => $rec, 'checkedAt' => $cfg['autoCheckedAt'] ?? null];
}

/* --------------------------- Visit fallback --------------------------- */

/**
 * Fire-and-forget request to this install's cron URL (async), for hosts where PHP can't finish the
 * response early. Waits at most about a second, then hangs up; the run continues on the server.
 */
function cron_loopback_kick(string $url): bool
{
    if (!function_exists('curl_init')) {
        return false;
    }
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_NOSIGNAL => true,
        CURLOPT_CONNECTTIMEOUT_MS => 800,
        CURLOPT_TIMEOUT_MS => 1200,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_HTTPHEADER => ['User-Agent: Sitelift-Scheduler'],
    ]);
    curl_exec($ch);
    $st = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $st === 202 || $st === 200 || $st === 0;
}

/**
 * Fallback for hosts where no scheduled trigger works yet: after a signed-in API request, when nothing has
 * run for 2 hours, start a run in the background. PHP-FPM (fastcgi_finish_request) and LiteSpeed
 * (litespeed_finish_request, Hostinger) send the response first and then run; elsewhere a short loopback
 * request to the cron URL (async=1) starts the run in another request.
 */
function cron_maybe_kick(): void
{
    static $checked = false;
    if ($checked) {
        return;
    }
    $checked = true;
    try {
        cron_public_base();
        $method = cron_visit_method();
        if ($method === 'none' || !cron_config()['enabled']) {
            return;
        }
        $s = cron_status_read();
        $last = max(cron_ts($s['lastStartedAt'] ?? null) ?? 0, cron_ts($s['lastKickAt'] ?? null) ?? 0);
        if (time() - $last < CRON_KICK_AFTER || cron_is_running()) {
            return;
        }
        $url = $method === 'loopback' ? base_url() . '/api/cron/run?token=' . rawurlencode(cron_token_safe()) . '&async=1&via=visit' : '';
        cron_status_update(function (array $s) use ($method) {
            $s['lastKickAt'] = cron_iso();
            $s['lastKickMethod'] = $method;
            return $s;
        });
    } catch (Throwable $e) {
        return;
    }
    register_shutdown_function(function () use ($method, $url) {
        try {
            if ($method === 'loopback') {
                cron_loopback_kick($url);
                return;
            }
            cron_finish_response();
            cron_run(['trigger' => 'visit', 'budget' => 100]);
        } catch (Throwable $e) {
            error_log('Sitelift cron (visit): ' . $e->getMessage());
        }
    });
}

/* -------------------------------- Routes -------------------------------- */

/** Status for the app. Full admins also get the cron URL and CLI command. */
function cron_public_status(array $me): array
{
    $cfg = cron_config();
    $s = cron_status_read();
    $tz = cron_workspace_tz();
    $now = time();
    $lastScheduled = cron_ts($s['lastScheduledAt'] ?? null);
    $admin = is_full_admin($me);
    $out = [
        'enabled' => $cfg['enabled'],
        'syncHour' => $cfg['syncHour'],
        'timezone' => $tz,
        'running' => cron_is_running(),
        'automatic' => $cfg['enabled'] && $lastScheduled !== null && $now - $lastScheduled <= CRON_AUTOMATIC_WINDOW,
        'lastScheduledAt' => $s['lastScheduledAt'] ?? null,
        'lastScheduledTrigger' => $s['lastScheduledTrigger'] ?? null,
        'lastStartedAt' => $s['lastStartedAt'] ?? null,
        'lastFinishedAt' => $s['lastFinishedAt'] ?? null,
        'lastTrigger' => $s['lastTrigger'] ?? null,
        'lastWorkAt' => $s['lastWorkAt'] ?? null,
        'lastResult' => $s['lastResult'] ?? null,
        'runs' => array_values((array) ($s['runs'] ?? [])),
        'nextDailySyncAt' => gmdate('c', cron_next_slot($tz, $cfg['syncHour'], $now)),
        'googleSyncAvailable' => function_exists('cron_google_sync'),
        'serverTime' => gmdate('c', $now),
        'canManage' => $admin,
        'scheduling' => cron_scheduling_status($admin),
    ];
    if (user_scope($me) !== null) { // task and error texts name every project
        $mine = [];
        foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
            if (is_array($w)) {
                $mine[(string) ($w['name'] ?? '')] = in_array((string) ($w['id'] ?? ''), user_scope($me), true);
            }
        }
        $other = array_keys(array_filter($mine, fn($ok) => !$ok));
        $clean = function ($v) use (&$clean, $other) {
            if (is_string($v)) {
                return array_filter($other, fn($n) => $n !== '' && str_contains($v, (string) $n)) ? '' : $v;
            }
            if (!is_array($v)) {
                return $v;
            }
            $out = array_map($clean, $v);
            return array_is_list($v) ? array_values(array_filter($out, fn($x) => $x !== '')) : $out;
        };
        $out['lastResult'] = $clean($out['lastResult']);
        $out['runs'] = $clean($out['runs']);
    }
    if ($admin) {
        $out['cronUrl'] = base_url() . '/api/cron/run?token=' . cron_token();
        $out['cliCommand'] = cron_cli_command();
        $out['crontabLine'] = cron_crontab_line();
    }
    return $out;
}

function cron_route(string $r1, string $method): void
{
    // Public, token-protected endpoint for an external cron service: GET /api/cron/run?token=…
    if (($r1 === 'run' || $r1 === '') && $method === 'GET' && isset($_GET['token'])) {
        $key = 'cron-token:' . client_ip();
        throttle($key, 10, 3600, false);
        $token = (string) $_GET['token'];
        if ($token === '' || !hash_equals(cron_token(), $token)) {
            throttle_hit($key);
            json_error(403, 'BAD_TOKEN', 'Invalid scheduler token.');
        }
        throttle('cron-url-runs', CRON_URL_RUNS_PER_HOUR, 3600);
        // via=visit: the loopback request of the visit fallback (does not count as a scheduled call).
        $trigger = ($_GET['via'] ?? '') === 'visit' ? 'visit' : 'url';
        if (!empty($_GET['async'])) {
            ignore_user_abort(true);
            $payload = json_encode(['status' => 'started', 'summary' => 'The scheduler run started in the background.']);
            http_response_code(202);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            if (cron_visit_method() === 'loopback') {
                // No way to finish the response early: send a complete response and keep going.
                header('Content-Length: ' . strlen($payload));
                header('Connection: close');
            }
            echo $payload;
            if (!cron_finish_response()) {
                while (ob_get_level() > 0) {
                    @ob_end_flush();
                }
                @flush();
            }
            cron_run(['trigger' => $trigger, 'budget' => 100]);
            exit;
        }
        $r = cron_run(['trigger' => $trigger, 'budget' => 100]);
        json_out([
            'status' => $r['status'],
            'summary' => $r['summary'],
            'tasksRun' => $r['tasksRun'],
            'skipped' => $r['skipped'],
            'errors' => $r['errors'],
            'durationMs' => $r['durationMs'],
        ]);
    }

    if ($r1 === 'status' && $method === 'GET') {
        $me = require_user();
        cron_auto_maybe();
        json_out(cron_public_status($me));
    }

    if ($r1 === 'run-now' && $method === 'POST') {
        $me = require_full_admin();
        $b = body();
        $site = isset($b['websiteId']) ? trim((string) $b['websiteId']) : '';
        $r = cron_run(['trigger' => 'app', 'force' => !empty($b['force']), 'websiteId' => $site !== '' ? $site : null, 'budget' => 100]);
        json_out(['success' => !in_array($r['status'], ['failed'], true), 'result' => $r, 'status' => cron_public_status($me)]);
    }

    if ($r1 === 'auto-setup' && $method === 'POST') {
        $me = require_full_admin();
        throttle('cron-auto-setup', 20, 600);
        $sched = cron_auto_setup(['force' => true]);
        json_out(['success' => empty($sched['error']), 'scheduling' => $sched, 'status' => cron_public_status($me)]);
    }

    if ($r1 === 'settings' && $method === 'POST') {
        $me = require_full_admin();
        $b = body();
        if (array_key_exists('syncHour', $b) && (!is_numeric($b['syncHour']) || (int) $b['syncHour'] < 0 || (int) $b['syncHour'] > 23)) {
            json_error(422, 'BAD_HOUR', 'The sync hour must be between 0 and 23.');
        }
        cron_token();
        cron_config_update(function (array $c) use ($b) {
            if (array_key_exists('syncHour', $b)) {
                $c['syncHour'] = (int) $b['syncHour'];
            }
            if (array_key_exists('enabled', $b)) {
                $c['enabled'] = (bool) $b['enabled'];
            }
            return $c;
        });
        json_out(['success' => true, 'status' => cron_public_status($me)]);
    }

    if ($r1 === 'rotate-token' && $method === 'POST') {
        $me = require_full_admin();
        cron_config_update(function (array $c) {
            $c['token'] = bin2hex(random_bytes(32));
            return $c;
        });
        // The cron URL changed: update the GitHub secret right away.
        cron_github_sync(['force' => true]);
        json_out(['success' => true, 'status' => cron_public_status($me)]);
    }

    if ($r1 === 'run' && $method === 'GET') {
        json_error(403, 'BAD_TOKEN', 'Invalid scheduler token.');
    }
    json_error(404, 'NOT_FOUND', 'Unknown scheduler endpoint.');
}
