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
 * API request when nothing has run for 2 hours (cron_maybe_kick, PHP-FPM only).
 *
 * Files in the data folder: cron.json (token, syncHour, enabled) and cron-status.json (last runs and
 * per-site bookkeeping). Nothing in cron_run() may call json_out/json_error on purpose (it also runs in CLI).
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
    return [
        'token' => (string) ($c['token'] ?? ''),
        'syncHour' => max(0, min(23, $hour)),
        'enabled' => ($c['enabled'] ?? true) !== false,
    ];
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
        return ['status' => 'disabled', 'summary' => 'The server scheduler is turned off in Sync & Cron Logs.'] + $base;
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
        'gsc' => null,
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
        foreach ($sites as $site) {
            $id = (string) $site['id'];
            $known[$id] = true;
            $b = is_array($book[$id] ?? null) ? $book[$id] : [];
            foreach (['cron_task_google', 'cron_task_ranks'] as $task) {
                if (cron_time_left($ctx) < 25) {
                    $ctx['deferred']++;
                    continue;
                }
                try {
                    $task($site, $b, $ctx);
                } catch (Throwable $e) {
                    error_log('Sitelift cron: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
                    $ctx['errors'][] = ($task === 'cron_task_google' ? 'Google data sync' : 'Keyword rank check') . ' (' . ($site['name'] ?? $id) . '): ' . $e->getMessage();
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
        ? 'Scheduler finished: ' . $ran . ' task(s) run'
            . ($ctx['failed'] ? ', ' . $ctx['failed'] . ' failed' : '')
            . ($ctx['skipped'] ? ', ' . count($ctx['skipped']) . ' skipped' : '') . '.'
        : 'Everything is up to date. Nothing was due.';
    if ($ctx['deferred']) {
        $summary .= ' ' . $ctx['deferred'] . ' task(s) were left for the next run.';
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
    return $result;
}

function cron_time_left(array $ctx): float
{
    return $ctx['deadline'] - microtime(true);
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

    $r = cron_google_sync($site, 90);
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

/** Port of rankTracker.estimateFromGsc. $rows = this website's GSC rows. */
function cron_estimate_from_gsc(array $rows, string $keyword, string $siteEnd): array
{
    $q = strtolower(trim($keyword));
    $since = cron_add_days($siteEnd, -27);
    $imp = 0;
    $w = 0.0;
    $pages = [];
    foreach ($rows as $r) {
        $d = (string) ($r['date'] ?? '');
        if ($d < $since || $d > $siteEnd || strtolower(trim((string) ($r['query'] ?? ''))) !== $q) {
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
            return ['rank' => (int) $pos, 'url' => (string) $link];
        }
    }
    return ['rank' => null, 'url' => null];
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
    $found = []; // [keyword, rank, url, asOf]

    if ($provider === 'built_in' || $provider === 'custom') {
        if ($ctx['gsc'] === null) {
            $ctx['gsc'] = (array) (state_read('sitelift_gsc_metrics') ?? []);
        }
        $rows = array_values(array_filter($ctx['gsc'], fn($r) => is_array($r) && ($r['websiteId'] ?? null) === $id));
        if (!$rows) {
            $res['errors'][] = 'No Search Console data yet. Connect Search Console for this website (or add a SERP API key in Settings) to get positions.';
        } else {
            $siteEnd = '';
            foreach ($rows as $r) {
                $d = (string) ($r['date'] ?? '');
                if ($d > $siteEnd) {
                    $siteEnd = $d;
                }
            }
            foreach ($active as $k) {
                $e = cron_estimate_from_gsc($rows, (string) ($k['keyword'] ?? ''), $siteEnd);
                $found[] = [$k, $e['rank'], $e['url'], $siteEnd];
            }
            if ($siteEnd < cron_add_days($todayStr, -5)) {
                $res['errors'][] = "Search Console data ends on {$siteEnd}, so these positions are estimates as of that date. Sync Google data for current positions.";
            }
        }
    } else {
        $cfg = serp_settings();
        foreach ($active as $k) {
            if (cron_time_left($ctx) < 15) {
                break; // the rest continues in the next run
            }
            $r = cron_serp_rank($cfg, $k, (string) ($site['domain'] ?? ''));
            if (isset($r['error'])) {
                $res['errors'][] = $r['error'] ?: 'Rank check failed.';
                break;
            }
            $found[] = [$k, $r['rank'], $r['url'], $todayStr];
        }
    }

    if ($found) {
        $nowIso = cron_iso();
        $olds = [];
        // Snapshots first: "previous" = the rank of the latest earlier day (a same-day re-check keeps its previous rank).
        state_update('sitelift_rank_snapshots', function ($list) use ($found, $id, &$olds) {
            $list = is_array($list) && array_is_list($list) ? $list : [];
            foreach ($found as [$k, $rank, $url, $asOf]) {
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
            foreach ($found as [$k, $rank, $url]) {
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
        $cut = gmdate('Y-m-d', time() - max(30, $days ?: 365) * 86400);
        $keep = fn($r) => substr((string) ((is_array($r) ? ($r[$field] ?? '') : '') ?: ''), 0, 10) >= $cut;
        $list = state_read($key);
        if (!is_array($list) || !array_is_list($list) || count(array_filter($list, $keep)) === count($list)) {
            continue; // nothing to prune: don't rewrite the file
        }
        state_update($key, function ($cur) use ($keep, &$removed) {
            $cur = is_array($cur) && array_is_list($cur) ? $cur : [];
            $kept = array_values(array_filter($cur, $keep));
            $removed += count($cur) - count($kept);
            return $kept;
        });
    }
    return $removed;
}

/* --------------------------- Visit fallback --------------------------- */

/**
 * Fallback for hosts where the system cron is not set up yet: after a signed-in API request, when
 * nothing has run for 2 hours, finish the response first (PHP-FPM only) and then run in the background.
 * Without fastcgi_finish_request() it does nothing, so it never slows a request down.
 */
function cron_maybe_kick(): void
{
    static $checked = false;
    if ($checked || !function_exists('fastcgi_finish_request')) {
        return;
    }
    $checked = true;
    try {
        if (!cron_config()['enabled']) {
            return;
        }
        $s = cron_status_read();
        $last = max(cron_ts($s['lastStartedAt'] ?? null) ?? 0, cron_ts($s['lastKickAt'] ?? null) ?? 0);
        if (time() - $last < CRON_KICK_AFTER || cron_is_running()) {
            return;
        }
        cron_status_update(function (array $s) {
            $s['lastKickAt'] = cron_iso();
            return $s;
        });
    } catch (Throwable $e) {
        return;
    }
    register_shutdown_function(function () {
        try {
            @fastcgi_finish_request();
            cron_run(['trigger' => 'visit', 'budget' => 100]);
        } catch (Throwable $e) {
            error_log('Sitelift cron (visit): ' . $e->getMessage());
        }
    });
}

/* -------------------------------- Routes -------------------------------- */

function cron_cli_command(): string
{
    $path = realpath(__DIR__ . '/cron-cli.php') ?: (__DIR__ . '/cron-cli.php');
    return 'php ' . $path;
}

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
    ];
    if ($admin) {
        $out['cronUrl'] = base_url() . '/api/cron/run?token=' . cron_token();
        $out['cliCommand'] = cron_cli_command();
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
        if (!empty($_GET['async']) && function_exists('fastcgi_finish_request')) {
            http_response_code(202);
            header('Content-Type: application/json; charset=utf-8');
            header('Cache-Control: no-store');
            echo json_encode(['status' => 'started', 'summary' => 'The scheduler run started in the background.']);
            @fastcgi_finish_request();
            cron_run(['trigger' => 'url', 'budget' => 100]);
            exit;
        }
        $r = cron_run(['trigger' => 'url', 'budget' => 100]);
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
        json_out(cron_public_status(require_user()));
    }

    if ($r1 === 'run-now' && $method === 'POST') {
        $me = require_full_admin();
        $b = body();
        $site = isset($b['websiteId']) ? trim((string) $b['websiteId']) : '';
        $r = cron_run(['trigger' => 'app', 'force' => !empty($b['force']), 'websiteId' => $site !== '' ? $site : null, 'budget' => 100]);
        json_out(['success' => !in_array($r['status'], ['failed'], true), 'result' => $r, 'status' => cron_public_status($me)]);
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
        json_out(['success' => true, 'status' => cron_public_status($me)]);
    }

    if ($r1 === 'run' && $method === 'GET') {
        json_error(403, 'BAD_TOKEN', 'Invalid scheduler token.');
    }
    json_error(404, 'NOT_FOUND', 'Unknown scheduler endpoint.');
}
