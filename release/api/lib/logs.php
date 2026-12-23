<?php
/**
 * Sitelift Activity Log and Error Log.
 *
 * Storage (data_dir()/logs/):
 *   activity-YYYY-MM.jsonl   append-only, one JSON entry per line (identical consecutive entries from the same user
 *                            within 2 minutes are merged into one with a count)
 *   errors.json              {"items":[…]} deduplicated by fingerprint, capped at LOGS_ERROR_CAP entries
 *   config.json              {"activityRetentionDays":90,"lastPrunedAt":…}
 *
 * Public helpers other modules may call (all of them are safe: they never throw and never exit):
 *
 *   log_activity(string $action, string $details = '', ?string $websiteId = null, ?array $user = null): void
 *       Record what a person did. $action is snake_case (e.g. "report_exported"). $user defaults to the signed-in user.
 *
 *   log_error_event(string $source, string $message, string $detail = '', string $level = 'error', array $extra = []): void
 *       Record a problem in Logs → Errors. $source: frontend | backend | api | sync | scheduler | conflict.
 *       $level: error | warning. $detail: stack trace or context (truncated to 8 KB). $extra may carry
 *       url, userId, userName, userAgent. Example for the scheduler:
 *           log_error_event('scheduler', 'GSC sync failed for acme.com', $e->getMessage() . "\n" . $e->getTraceAsString());
 *
 *   log_activity_on_success(string $action, string|callable $details, ?string $websiteId = null): void
 *       Queue an entry that is written only when the request ends with a successful json_out() (status < 400).
 *       $details may be a callable receiving the response data and returning a string (or null to skip).
 *
 * Secrets (token=, key=, password=, Authorization headers, bearer tokens) are stripped from everything logged.
 */

declare(strict_types=1);

const LOGS_ERROR_CAP = 2000;
const LOGS_DETAIL_MAX = 8192;
const LOGS_RETENTION_DEFAULT = 90;
const LOGS_RETENTION_MIN = 7;
const LOGS_RETENTION_MAX = 730;
const LOGS_MERGE_WINDOW = 120;
const LOGS_ERROR_SOURCES = ['frontend', 'backend', 'api', 'sync', 'scheduler', 'conflict'];

/* ------------------------------- Utilities ------------------------------- */

function logs_dir(): string
{
    $d = data_dir() . '/logs';
    if (!is_dir($d)) {
        @mkdir($d, 0700, true);
    }
    return $d;
}

/** Atomic write that never exits the request (unlike write_raw, which answers 500 on failure). */
function logs_write_file(string $path, string $content): bool
{
    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $content, LOCK_EX) === false || !@rename($tmp, $path)) {
        @unlink($tmp);
        return false;
    }
    @chmod($path, 0600);
    return true;
}

function logs_cut(string $s, int $max): string
{
    if (strlen($s) <= $max) {
        return $s;
    }
    return mb_strcut($s, 0, $max, 'UTF-8') . '…';
}

/** Remove secrets from free text, URLs and query strings. */
function logs_redact(string $s): string
{
    if ($s === '') {
        return $s;
    }
    $keys = '(?:access_token|refresh_token|id_token|client_secret|clientSecret|api_?key|apiKey|token|key|password|passwd|pwd|secret|auth|signature|sig|code)';
    // query strings / form bodies: token=abc&…
    $s = (string) preg_replace('/([?&;\s"\']' . $keys . ')=([^&\s"\'#]+)/i', '$1=[redacted]', $s);
    $s = (string) preg_replace('/^(' . $keys . ')=([^&\s"\'#]+)/i', '$1=[redacted]', $s);
    // JSON-ish: "password":"…", 'token': '…'
    $s = (string) preg_replace('/(["\']?\b(?:' . $keys . '|newPassword|currentPassword|privateKey|private_key|refreshToken|accessToken)["\']?\s*[:=]\s*)(["\'])(?:\\\\.|(?!\2).)*\2/i', '$1$2[redacted]$2', $s);
    // Authorization headers and bearer tokens.
    $s = (string) preg_replace('/(authorization\s*[:=]\s*)("?)[^\r\n"]+/i', '$1$2[redacted]', $s);
    $s = (string) preg_replace('/\b(bearer|basic)\s+[A-Za-z0-9._~+\/=-]{8,}/i', '$1 [redacted]', $s);
    $s = (string) preg_replace('/\b(token)\s+(?=[A-Za-z0-9._~+\/=-]*\d)[A-Za-z0-9._~+\/=-]{20,}/i', '$1 [redacted]', $s);
    // Google OAuth tokens and PEM private keys.
    $s = (string) preg_replace('/\bya29\.[A-Za-z0-9._-]+/', '[redacted]', $s);
    $s = (string) preg_replace('/\b1\/\/[A-Za-z0-9._-]{20,}/', '[redacted]', $s);
    $s = (string) preg_replace('/-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(-----END [A-Z ]*PRIVATE KEY-----|$)/s', '[redacted private key]', $s);
    return $s;
}

/** Client IP with the last IPv4 octet zeroed (or the IPv6 address cut to its /48 prefix). */
function logs_ip(): string
{
    $ip = client_ip();
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return preg_replace('/\.\d+$/', '.0', $ip);
    }
    if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
        $parts = explode(':', $ip);
        return implode(':', array_slice($parts, 0, 3)) . '::';
    }
    return '';
}

/** "Chrome 131 on Windows" style user agent summary. */
function logs_short_ua(?string $ua = null): string
{
    $ua = $ua ?? (string) ($_SERVER['HTTP_USER_AGENT'] ?? '');
    if ($ua === '') {
        return '';
    }
    $browser = '';
    foreach ([
        'Edge' => '/Edg(?:e|A|iOS)?\/(\d+)/',
        'Opera' => '/OPR\/(\d+)/',
        'Samsung Internet' => '/SamsungBrowser\/(\d+)/',
        'Firefox' => '/(?:Firefox|FxiOS)\/(\d+)/',
        'Chrome' => '/(?:Chrome|CriOS)\/(\d+)/',
        'Safari' => '/Version\/(\d+)[.\d]* .*Safari/',
        'curl' => '/^curl\/(\d+)/',
    ] as $name => $re) {
        if (preg_match($re, $ua, $m)) {
            $browser = $name . ' ' . $m[1];
            break;
        }
    }
    $os = '';
    foreach ([
        'Android' => '/Android/', 'iOS' => '/iPhone|iPad|iPod/', 'Windows' => '/Windows/', 'macOS' => '/Mac OS X|Macintosh/',
        'ChromeOS' => '/CrOS/', 'Linux' => '/Linux/',
    ] as $name => $re) {
        if (preg_match($re, $ua)) {
            $os = $name;
            break;
        }
    }
    if (stripos($ua, 'Headless') !== false) {
        $browser = 'Headless ' . $browser;
    }
    if ($browser === '') {
        return logs_cut($ua, 80);
    }
    return $browser . ($os ? ' on ' . $os : '');
}

function logs_config(): array
{
    $raw = @file_get_contents(logs_dir() . '/config.json');
    $c = $raw ? json_decode($raw, true) : null;
    $c = is_array($c) ? $c : [];
    $days = (int) ($c['activityRetentionDays'] ?? LOGS_RETENTION_DEFAULT);
    $c['activityRetentionDays'] = max(LOGS_RETENTION_MIN, min(LOGS_RETENTION_MAX, $days ?: LOGS_RETENTION_DEFAULT));
    return $c;
}

function logs_save_config(array $c): bool
{
    return logs_write_file(logs_dir() . '/config.json', json_encode($c, JSON_UNESCAPED_SLASHES));
}

/* ------------------------------ Activity log ------------------------------ */

/** @var array<int, array> Entries queued by log_activity_on_success(). */
$GLOBALS['__sl_deferred_activity'] = [];

function log_activity_on_success(string $action, $details, ?string $websiteId = null): void
{
    $GLOBALS['__sl_deferred_activity'][] = [$action, $details, $websiteId];
}

/** Called by json_out(): write queued entries when the response is a success. */
function logs_flush_deferred(int $status, $data): void
{
    $queue = $GLOBALS['__sl_deferred_activity'] ?? [];
    $GLOBALS['__sl_deferred_activity'] = [];
    if ($status >= 400 || !$queue) {
        return;
    }
    foreach ($queue as [$action, $details, $websiteId]) {
        try {
            if (is_callable($details)) {
                $details = $details(is_array($data) ? $data : []);
                if ($details === null) {
                    continue;
                }
            }
            log_activity($action, (string) $details, $websiteId);
        } catch (Throwable $e) {
            // never break the response
        }
    }
}

function log_activity(string $action, string $details = '', ?string $websiteId = null, ?array $user = null): void
{
    static $busy = false;
    if ($busy) {
        return;
    }
    $busy = true;
    try {
        $user = $user ?? (function_exists('current_user') ? current_user() : null);
        $action = strtolower(preg_replace('/[^a-z0-9_]+/i', '_', trim($action)) ?? '');
        $action = trim(substr($action, 0, 60), '_');
        if ($action === '') {
            return;
        }
        $entry = [
            'id' => new_id('act'),
            'at' => gmdate('c'),
            'userId' => (string) ($user['id'] ?? ''),
            'userName' => logs_cut((string) ($user['name'] ?? ''), 80),
            'userEmail' => logs_cut((string) ($user['email'] ?? ''), 120),
            'action' => $action,
            'details' => logs_cut(logs_redact(trim($details)), 1000),
            'ip' => logs_ip(),
            'userAgent' => logs_short_ua(),
        ];
        if ($websiteId !== null && $websiteId !== '') {
            $entry['websiteId'] = logs_cut($websiteId, 80);
        }
        with_lock('logs-activity', function () use ($entry) {
            logs_activity_append($entry);
        });
        logs_maybe_prune();
    } catch (Throwable $e) {
        error_log('Sitelift activity log: ' . $e->getMessage());
    } finally {
        $busy = false;
    }
}

/** Append, or merge into the user's previous identical entry when it is under 2 minutes old. Caller holds the lock. */
function logs_activity_append(array $entry): void
{
    $file = logs_dir() . '/activity-' . gmdate('Y-m') . '.jsonl';
    $fp = @fopen($file, 'c+');
    if (!$fp) {
        return;
    }
    try {
        $size = (int) fstat($fp)['size'];
        $start = max(0, $size - 65536);
        if ($size > 0) {
            fseek($fp, $start);
            $chunk = (string) stream_get_contents($fp);
            if ($start > 0) {
                $nl = strpos($chunk, "\n");
                if ($nl === false) {
                    $chunk = '';
                    $start = $size;
                } else {
                    $chunk = substr($chunk, $nl + 1);
                    $start += $nl + 1;
                }
            }
            $lines = $chunk === '' ? [] : explode("\n", rtrim($chunk, "\n"));
            $offsets = [];
            $pos = $start;
            foreach ($lines as $i => $l) {
                $offsets[$i] = $pos;
                $pos += strlen($l) + 1;
            }
            for ($i = count($lines) - 1, $n = 0; $i >= 0 && $n < 50; $i--, $n++) {
                $prev = json_decode($lines[$i], true);
                if (!is_array($prev) || ($prev['userId'] ?? '') !== $entry['userId'] || $entry['userId'] === '') {
                    continue;
                }
                // The user's most recent entry: merge only when it is identical and recent.
                $same = ($prev['action'] ?? '') === $entry['action'] && ($prev['details'] ?? '') === $entry['details']
                    && ($prev['websiteId'] ?? '') === ($entry['websiteId'] ?? '');
                if ($same && strtotime((string) ($prev['at'] ?? '')) >= time() - LOGS_MERGE_WINDOW) {
                    $prev['count'] = (int) ($prev['count'] ?? 1) + 1;
                    $prev['at'] = $entry['at'];
                    $lines[$i] = json_encode($prev, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
                    $rest = implode("\n", array_slice($lines, $i)) . "\n";
                    ftruncate($fp, $offsets[$i]);
                    fseek($fp, $offsets[$i]);
                    fwrite($fp, $rest);
                    fflush($fp);
                    return;
                }
                break;
            }
        }
        fseek($fp, 0, SEEK_END);
        fwrite($fp, json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n");
        fflush($fp);
    } finally {
        fclose($fp);
    }
    @chmod($file, 0600);
}

/** Delete activity older than the retention window (runs at most once a day, or when forced). */
function logs_maybe_prune(bool $force = false): int
{
    $cfg = logs_config();
    if (!$force && ($cfg['lastPrunedAt'] ?? 0) > time() - 86400) {
        return 0;
    }
    $removed = 0;
    with_lock('logs-activity', function () use ($cfg, &$removed) {
        $cutoff = time() - $cfg['activityRetentionDays'] * 86400;
        $cutMonth = gmdate('Y-m', $cutoff);
        foreach (glob(logs_dir() . '/activity-*.jsonl') ?: [] as $f) {
            if (!preg_match('/activity-(\d{4}-\d{2})\.jsonl$/', $f, $m)) {
                continue;
            }
            if ($m[1] < $cutMonth) {
                $removed += count(file($f, FILE_SKIP_EMPTY_LINES) ?: []);
                @unlink($f);
                continue;
            }
            if ($m[1] === $cutMonth) {
                $keep = [];
                foreach (file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [] as $line) {
                    $e = json_decode($line, true);
                    if (is_array($e) && strtotime((string) ($e['at'] ?? '')) >= $cutoff) {
                        $keep[] = $line;
                    } else {
                        $removed++;
                    }
                }
                if ($removed > 0) {
                    logs_write_file($f, $keep ? implode("\n", $keep) . "\n" : '');
                }
            }
        }
    });
    $cfg['lastPrunedAt'] = time();
    logs_save_config($cfg);
    return $removed;
}

/** Activity entries (newest first) within the last $days days. */
function logs_activity_read(int $days): array
{
    $cutoff = time() - $days * 86400;
    $cutMonth = gmdate('Y-m', $cutoff);
    $files = glob(logs_dir() . '/activity-*.jsonl') ?: [];
    rsort($files);
    $out = [];
    foreach ($files as $f) {
        if (!preg_match('/activity-(\d{4}-\d{2})\.jsonl$/', $f, $m) || $m[1] < $cutMonth) {
            continue;
        }
        $lines = file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        for ($i = count($lines) - 1; $i >= 0; $i--) {
            $e = json_decode($lines[$i], true);
            if (is_array($e) && strtotime((string) ($e['at'] ?? '')) >= $cutoff) {
                $out[] = $e;
            }
        }
    }
    usort($out, fn($a, $b) => strcmp((string) $b['at'], (string) $a['at']));
    return $out;
}

/* ------------------------------- Error log ------------------------------- */

function logs_errors_file(): string
{
    return logs_dir() . '/errors.json';
}

function logs_errors_read(): array
{
    $raw = @file_get_contents(logs_errors_file());
    $d = $raw ? json_decode($raw, true) : null;
    return is_array($d) && is_array($d['items'] ?? null) ? $d['items'] : [];
}

function logs_errors_write(array $items): bool
{
    return logs_write_file(logs_errors_file(), json_encode(['items' => array_values($items)], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
}

/** Stable message for deduplication: numbers, ids, hashes and quoted values do not create new entries. */
function logs_normalise(string $s): string
{
    $s = strtolower($s);
    $s = (string) preg_replace('/https?:\/\/[^\s"\')]+/', 'URL', $s);
    $s = (string) preg_replace('/\b[0-9a-f]{8,}\b/', 'H', $s);
    $s = (string) preg_replace('/\d+/', 'N', $s);
    $s = (string) preg_replace('/\s+/', ' ', $s);
    return trim(substr($s, 0, 300));
}

/** First stack frame of a trace (JS or PHP), without line numbers and build hashes. */
function logs_top_frame(string $detail): string
{
    foreach (preg_split('/\r?\n/', $detail) ?: [] as $line) {
        $line = trim($line);
        if ($line === '') {
            continue;
        }
        if (preg_match('/^(at |#\d+ |[^\s]+@)|\.(php|js|tsx?|mjs)\b/', $line)) {
            $line = (string) preg_replace('/-[A-Za-z0-9_-]{6,12}(\.m?js)/', '$1', $line);
            $line = (string) preg_replace('/https?:\/\/[^\/\s]+/', '', $line);
            return (string) preg_replace('/[:(]\d+(:\d+)?\)?/', '', $line);
        }
    }
    return '';
}

function log_error_event(string $source, string $message, string $detail = '', string $level = 'error', array $extra = []): void
{
    static $busy = false;
    static $seen = [];
    static $writes = 0;
    if ($busy) {
        return;
    }
    $busy = true;
    try {
        $source = in_array($source, LOGS_ERROR_SOURCES, true) ? $source : 'backend';
        $level = $level === 'warning' ? 'warning' : 'error';
        $message = logs_cut(logs_redact(trim($message)), 1000) ?: 'Unknown error';
        $detail = logs_cut(logs_redact($detail), LOGS_DETAIL_MAX);
        $fp = sha1($source . '|' . logs_normalise($message) . '|' . logs_top_frame($detail));
        // In one request, log each problem once (a warning in a loop must not rewrite the file thousands of times).
        if (isset($seen[$fp]) || $writes >= 20) {
            return;
        }
        $seen[$fp] = true;
        $writes++;
        $user = $extra['user'] ?? null;
        if ($user === null && function_exists('current_user')) {
            try {
                $user = current_user();
            } catch (Throwable $e) {
                $user = null;
            }
        }
        $url = (string) ($extra['url'] ?? (($_SERVER['REQUEST_METHOD'] ?? '') !== '' && PHP_SAPI !== 'cli'
            ? ($_SERVER['REQUEST_METHOD'] ?? 'GET') . ' ' . ($_SERVER['REQUEST_URI'] ?? '')
            : (PHP_SAPI === 'cli' ? 'cli: ' . implode(' ', array_slice($GLOBALS['argv'] ?? [], 0, 3)) : '')));
        $now = gmdate('c');
        $row = [
            'fingerprint' => $fp,
            'source' => $source,
            'level' => $level,
            'message' => $message,
            'detail' => $detail,
            'url' => logs_cut(logs_redact($url), 500),
            'userId' => (string) ($extra['userId'] ?? ($user['id'] ?? '')),
            'userName' => logs_cut((string) ($extra['userName'] ?? ($user['name'] ?? '')), 80),
            'appVersion' => logs_cut((string) ($extra['appVersion'] ?? (defined('SITELIFT_VERSION') ? SITELIFT_VERSION : '')), 40),
            'userAgent' => logs_cut((string) ($extra['userAgent'] ?? logs_short_ua()), 160),
        ];
        with_lock('logs-errors', function () use ($row, $now) {
            $items = logs_errors_read();
            $found = false;
            foreach ($items as $i => $it) {
                if (($it['fingerprint'] ?? '') === $row['fingerprint']) {
                    $items[$i] = array_merge($it, array_filter($row, fn($v) => $v !== ''), [
                        'count' => (int) ($it['count'] ?? 1) + 1,
                        'lastSeen' => $now,
                        'status' => 'open',
                    ]);
                    if (($it['status'] ?? 'open') === 'resolved') {
                        $items[$i]['reopenedAt'] = $now;
                    }
                    unset($items[$i]['resolvedAt'], $items[$i]['resolvedBy']);
                    $found = true;
                    break;
                }
            }
            if (!$found) {
                $items[] = ['id' => new_id('err')] + $row + ['firstSeen' => $now, 'lastSeen' => $now, 'count' => 1, 'status' => 'open'];
            }
            if (count($items) > LOGS_ERROR_CAP) {
                // Drop the oldest resolved entries first, then the oldest open ones.
                usort($items, function ($a, $b) {
                    $ra = ($a['status'] ?? '') === 'resolved' ? 0 : 1;
                    $rb = ($b['status'] ?? '') === 'resolved' ? 0 : 1;
                    return $ra <=> $rb ?: strcmp((string) $a['lastSeen'], (string) $b['lastSeen']);
                });
                $items = array_slice($items, count($items) - LOGS_ERROR_CAP);
            }
            logs_errors_write($items);
        });
    } catch (Throwable $e) {
        error_log('Sitelift error log: ' . $e->getMessage());
    } finally {
        $busy = false;
    }
}

/** Compact PHP trace: "#0 lib/state.php:120 state_merge()" lines with paths relative to the app. */
function logs_php_trace(Throwable $e): string
{
    $root = dirname(__DIR__, 2);
    $out = [get_class($e) . ' at ' . str_replace($root . '/', '', $e->getFile()) . ':' . $e->getLine()];
    foreach (array_slice($e->getTrace(), 0, 25) as $i => $f) {
        $where = isset($f['file']) ? str_replace($root . '/', '', $f['file']) . ':' . ($f['line'] ?? '?') : '[internal]';
        $out[] = '#' . $i . ' ' . $where . ' ' . ($f['class'] ?? '') . ($f['type'] ?? '') . ($f['function'] ?? '') . '()';
    }
    if ($e->getPrevious()) {
        $out[] = 'Caused by: ' . $e->getPrevious()->getMessage();
    }
    return implode("\n", $out);
}

/** Install PHP warning, exception-independent fatal error capture. Exceptions are logged by index.php's handler. */
function logs_install_php_handlers(): void
{
    set_error_handler(function (int $no, string $str, string $file = '', int $line = 0): bool {
        // Respect the @ operator and the configured error_reporting level.
        if (!(error_reporting() & $no)) {
            return false;
        }
        $root = dirname(__DIR__, 2);
        $rel = str_replace($root . '/', '', $file);
        $kind = [E_WARNING => 'Warning', E_NOTICE => 'Notice', E_USER_WARNING => 'Warning', E_USER_NOTICE => 'Notice',
            E_DEPRECATED => 'Deprecated', E_USER_DEPRECATED => 'Deprecated', E_USER_ERROR => 'Error', E_RECOVERABLE_ERROR => 'Error'][$no] ?? 'PHP error';
        $trace = [];
        foreach (array_slice(debug_backtrace(DEBUG_BACKTRACE_IGNORE_ARGS), 1, 12) as $i => $f) {
            $trace[] = '#' . $i . ' ' . (isset($f['file']) ? str_replace($root . '/', '', $f['file']) . ':' . ($f['line'] ?? '?') : '[internal]') . ' ' . ($f['function'] ?? '') . '()';
        }
        log_error_event('backend', "PHP {$kind}: {$str}", "{$rel}:{$line}\n" . implode("\n", $trace), in_array($no, [E_USER_ERROR, E_RECOVERABLE_ERROR], true) ? 'error' : 'warning');
        return false; // keep PHP's normal handling (error_log)
    });
    register_shutdown_function(function () {
        $e = error_get_last();
        if (!$e || !in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
            return;
        }
        $rel = str_replace(dirname(__DIR__, 2) . '/', '', (string) $e['file']);
        log_error_event('backend', 'PHP Fatal error: ' . strtok((string) $e['message'], "\n"), $rel . ':' . $e['line'] . "\n" . $e['message']);
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
            echo json_encode(['success' => false, 'error' => 'SERVER_ERROR', 'message' => 'Something went wrong on the server. The problem was recorded in Logs, Errors.']);
        }
    });
}

/* --------------------------------- Export -------------------------------- */

function logs_send_text(string $filename, string $text): void
{
    http_response_code(200);
    header('Content-Type: text/plain; charset=utf-8');
    header('Content-Disposition: attachment; filename="' . $filename . '"');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo $text;
    exit;
}

function logs_errors_text(array $items): string
{
    $lines = [
        'Sitelift error log',
        'Exported: ' . gmdate('Y-m-d H:i:s') . ' UTC  ·  App version ' . SITELIFT_VERSION . '  ·  ' . count($items) . ' ' . (count($items) === 1 ? 'entry' : 'entries'),
        str_repeat('=', 78),
        '',
    ];
    foreach ($items as $n => $e) {
        $lines[] = '#' . ($n + 1) . '  [' . strtoupper((string) ($e['level'] ?? 'error')) . '] [' . ($e['source'] ?? '') . '] ' . ($e['message'] ?? '');
        foreach ([
            'ID' => $e['id'] ?? '', 'Status' => ($e['status'] ?? 'open') . (!empty($e['resolvedAt']) ? ' (resolved ' . $e['resolvedAt'] . (!empty($e['resolvedBy']) ? ' by ' . $e['resolvedBy'] : '') . ')' : ''),
            'Occurrences' => (string) ($e['count'] ?? 1), 'First seen' => $e['firstSeen'] ?? '', 'Last seen' => $e['lastSeen'] ?? '',
            'URL / route' => $e['url'] ?? '', 'User' => trim(($e['userName'] ?? '') . (!empty($e['userId']) ? ' (' . $e['userId'] . ')' : '')),
            'App version' => $e['appVersion'] ?? '', 'User agent' => $e['userAgent'] ?? '', 'Fingerprint' => $e['fingerprint'] ?? '',
        ] as $k => $v) {
            if ($v !== '') {
                $lines[] = str_pad($k . ':', 14) . $v;
            }
        }
        if (!empty($e['detail'])) {
            $lines[] = 'Detail:';
            foreach (preg_split('/\r?\n/', (string) $e['detail']) ?: [] as $d) {
                $lines[] = '    ' . $d;
            }
        }
        $lines[] = str_repeat('-', 78);
    }
    return implode("\n", $lines) . "\n";
}

function logs_activity_text(array $items, int $days, string $filters = ''): string
{
    $lines = [
        'Sitelift activity log',
        'Exported: ' . gmdate('Y-m-d H:i:s') . ' UTC  ·  Last ' . $days . ' days  ·  ' . count($items) . ' ' . (count($items) === 1 ? 'entry' : 'entries'),
        ...($filters !== '' ? ['Filters: ' . $filters] : []),
        str_repeat('=', 78),
    ];
    $sites = [];
    foreach ((array) (function_exists('state_read') ? (state_read('sitelift_websites') ?? []) : []) as $w) {
        if (is_array($w) && isset($w['id'])) {
            $sites[(string) $w['id']] = (string) ($w['name'] ?? $w['domain'] ?? $w['id']);
        }
    }
    foreach ($items as $e) {
        $who = ($e['userName'] ?? '') !== '' ? $e['userName'] . (($e['userEmail'] ?? '') !== '' ? ' <' . $e['userEmail'] . '>' : '') : (($e['userEmail'] ?? '') ?: 'Unknown');
        $line = gmdate('Y-m-d H:i:s', (int) strtotime((string) $e['at'])) . ' UTC  ' . $who . '  ' . ($e['action'] ?? '');
        if (($e['count'] ?? 1) > 1) {
            $line .= ' (x' . $e['count'] . ')';
        }
        $lines[] = $line;
        if (($e['details'] ?? '') !== '') {
            $lines[] = '    ' . $e['details'];
        }
        $meta = [];
        if (!empty($e['websiteId'])) {
            $meta[] = 'Project: ' . ($sites[$e['websiteId']] ?? $e['websiteId']);
        }
        if (!empty($e['ip'])) {
            $meta[] = 'IP: ' . $e['ip'];
        }
        if (!empty($e['userAgent'])) {
            $meta[] = $e['userAgent'];
        }
        if ($meta) {
            $lines[] = '    ' . implode('  ·  ', $meta);
        }
    }
    return implode("\n", $lines) . "\n";
}

/* --------------------------------- Routes -------------------------------- */

function logs_ids_param($v): array
{
    if (is_string($v)) {
        $v = $v === '' ? [] : explode(',', $v);
    }
    if (!is_array($v)) {
        return [];
    }
    return array_values(array_filter(array_map('strval', array_slice($v, 0, 5000)), fn($s) => preg_match('/^[A-Za-z0-9_-]{1,60}$/', $s)));
}

/** Errors thrown by a browser extension (its own code is the first stack frame) are not errors of this app. */
function logs_is_extension_error(string $message, string $detail): bool
{
    $ext = '[a-z-]*extension:\/\/';
    if (preg_match('/' . $ext . '/i', $message)) {
        return true;
    }
    foreach (preg_split('/\r?\n/', trim($detail)) ?: [] as $i => $line) {
        if (preg_match('/^\s*(at\s|[^\s]*@)|^\s*[a-z-]+:\/\//i', $line) && strpos($line, '://') !== false) {
            return (bool) preg_match('/' . $ext . '/i', $line);
        }
    }
    return false;
}

function logs_route(string $r1, string $r2, string $method): void
{
    /* Error report from the browser: signed-in users, or anonymous with a strict per-IP limit (login page). */
    if ($r1 === 'error' && $method === 'POST') {
        $me = current_user();
        if ($me) {
            throttle('logs-err:' . $me['id'], 60, 600);
        } else {
            throttle('logs-err-ip:' . client_ip(), 10, 600);
        }
        $b = body();
        $source = (string) ($b['source'] ?? 'frontend');
        if (!in_array($source, LOGS_ERROR_SOURCES, true) || $source === 'backend' || $source === 'scheduler') {
            $source = 'frontend';
        }
        if ($source === 'frontend' && logs_is_extension_error((string) ($b['message'] ?? ''), (string) ($b['detail'] ?? ''))) {
            json_out(['success' => true, 'ignored' => true]);
        }
        log_error_event(
            $source,
            logs_cut((string) ($b['message'] ?? ''), 1000),
            logs_cut((string) ($b['detail'] ?? ''), LOGS_DETAIL_MAX),
            ($b['level'] ?? '') === 'warning' ? 'warning' : 'error',
            [
                'url' => logs_cut((string) ($b['url'] ?? ''), 500),
                'appVersion' => logs_cut((string) ($b['appVersion'] ?? SITELIFT_VERSION), 40),
                'userAgent' => logs_short_ua(),
                'user' => $me ?: ['id' => '', 'name' => 'Not signed in'],
            ]
        );
        json_out(['success' => true]);
    }

    $me = require_user();

    if ($r1 === 'activity' && $r2 === '' && $method === 'POST') {
        throttle('logs-act:' . $me['id'], 120, 600);
        $b = body();
        $site = isset($b['websiteId']) && is_scalar($b['websiteId']) ? (string) $b['websiteId'] : null;
        if ($site !== null && ($site === '' || !isset(state_site_ids()[$site]) || !state_allowed($site, user_scope($me)))) {
            $site = null;
        }
        log_activity((string) ($b['action'] ?? ''), logs_cut((string) ($b['details'] ?? ''), 500), $site, $me);
        json_out(['success' => true]);
    }

    // Everything below is for administrators with access to every project.
    if (!user_can($me, 'logs') || user_scope($me) !== null) {
        json_error(403, 'FORBIDDEN', 'Viewing activity and error logs needs the Logs permission and access to all projects.');
    }

    if ($r1 === 'settings') {
        if ($method === 'GET') {
            json_out(['activityRetentionDays' => logs_config()['activityRetentionDays'], 'min' => LOGS_RETENTION_MIN, 'max' => LOGS_RETENTION_MAX]);
        }
        if ($method === 'POST') {
            if (!is_full_admin($me)) {
                json_error(403, 'FORBIDDEN', 'Only administrators can change how long logs are kept.');
            }
            $d = body()['activityRetentionDays'] ?? null;
            if (!is_numeric($d) || (int) $d != $d || (int) $d < LOGS_RETENTION_MIN || (int) $d > LOGS_RETENTION_MAX) {
                json_error(422, 'BAD_RETENTION', 'Activity log retention must be a whole number of days between ' . LOGS_RETENTION_MIN . ' and ' . LOGS_RETENTION_MAX . '.');
            }
            $cfg = logs_config();
            $old = $cfg['activityRetentionDays'];
            $cfg['activityRetentionDays'] = (int) $d;
            if (!logs_save_config($cfg)) {
                json_error(500, 'WRITE_FAILED', 'Could not save the log settings.');
            }
            if ($old !== (int) $d) {
                log_activity('settings_updated', "Activity log retention changed from {$old} to {$d} days", null, $me);
            }
            $pruned = logs_maybe_prune(true);
            json_out(['success' => true, 'activityRetentionDays' => (int) $d, 'pruned' => $pruned]);
        }
    }

    if ($r1 === 'activity' && $method === 'GET') {
        $retention = logs_config()['activityRetentionDays'];
        $days = max(1, min($retention, (int) ($_GET['days'] ?? $retention) ?: $retention));
        $items = logs_activity_read($days);
        // Filter options come from the whole period, before the user/action/search filters.
        $usersSeen = [];
        $actions = [];
        foreach ($items as $e) {
            $uid = (string) ($e['userId'] ?? '');
            if (!isset($usersSeen[$uid])) {
                $usersSeen[$uid] = $uid === ''
                    ? ['id' => '_anon', 'name' => 'Not signed in', 'email' => '']
                    : ['id' => $uid, 'name' => (string) ($e['userName'] ?? '') ?: ($e['userEmail'] ?? '') ?: 'Unknown', 'email' => (string) ($e['userEmail'] ?? '')];
            }
            $actions[(string) $e['action']] = ($actions[(string) $e['action']] ?? 0) + 1;
        }
        $user = (string) ($_GET['user'] ?? '');
        $action = (string) ($_GET['action'] ?? '');
        $q = strtolower(trim((string) ($_GET['q'] ?? '')));
        $items = array_values(array_filter($items, function ($e) use ($user, $action, $q) {
            if ($user !== '' && ($e['userId'] ?? '') !== ($user === '_anon' ? '' : $user)) {
                return false;
            }
            if ($action !== '' && ($e['action'] ?? '') !== $action) {
                return false;
            }
            if ($q !== '') {
                $hay = strtolower(($e['details'] ?? '') . ' ' . ($e['action'] ?? '') . ' ' . ($e['userName'] ?? '') . ' ' . ($e['userEmail'] ?? '') . ' ' . ($e['ip'] ?? ''));
                return strpos($hay, $q) !== false;
            }
            return true;
        }));
        if ($r2 === 'export') { // the download has the same filters as the list on screen
            $by = [];
            foreach (['User' => $user === '' ? '' : ($usersSeen[$user === '_anon' ? '' : $user]['name'] ?? $user), 'Action' => $action, 'Search' => $q] as $k => $v) {
                if ($v !== '') {
                    $by[] = $k . ': ' . preg_replace('/\s+/', ' ', $v);
                }
            }
            logs_send_text('sitelift-activity-' . gmdate('Ymd') . '.txt', logs_activity_text($items, $days, implode('  ·  ', $by)));
        }
        $limit = max(1, min(500, (int) ($_GET['limit'] ?? 50) ?: 50));
        $offset = max(0, (int) ($_GET['offset'] ?? 0));
        ksort($actions);
        json_out([
            'items' => array_slice($items, $offset, $limit),
            'total' => count($items),
            'offset' => $offset,
            'limit' => $limit,
            'days' => $days,
            'retentionDays' => $retention,
            'users' => array_values($usersSeen),
            'actions' => $actions,
        ]);
    }

    if ($r1 === 'errors') {
        if ($r2 === '' && $method === 'GET') {
            $items = logs_errors_read();
            $counts = ['open' => 0, 'resolved' => 0, 'all' => count($items)];
            $sources = [];
            foreach ($items as $e) {
                $counts[($e['status'] ?? 'open') === 'resolved' ? 'resolved' : 'open']++;
                $sources[(string) ($e['source'] ?? '')] = true;
            }
            $status = (string) ($_GET['status'] ?? 'open');
            $source = (string) ($_GET['source'] ?? '');
            $q = strtolower(trim((string) ($_GET['q'] ?? '')));
            $items = array_values(array_filter($items, function ($e) use ($status, $source, $q) {
                if ($status !== 'all' && $status !== '' && ($e['status'] ?? 'open') !== $status) {
                    return false;
                }
                if ($source !== '' && ($e['source'] ?? '') !== $source) {
                    return false;
                }
                if ($q !== '') {
                    $hay = strtolower(($e['message'] ?? '') . ' ' . ($e['detail'] ?? '') . ' ' . ($e['url'] ?? '') . ' ' . ($e['userName'] ?? ''));
                    return strpos($hay, $q) !== false;
                }
                return true;
            }));
            usort($items, fn($a, $b) => strcmp((string) $b['lastSeen'], (string) $a['lastSeen']));
            json_out(['items' => $items, 'counts' => $counts, 'sources' => array_keys($sources)]);
        }
        if ($r2 === 'export' && $method === 'GET') {
            $ids = logs_ids_param($_GET['ids'] ?? '');
            $items = logs_errors_read();
            if ($ids) {
                $want = array_fill_keys($ids, true);
                $items = array_values(array_filter($items, fn($e) => isset($want[$e['id'] ?? ''])));
            }
            usort($items, fn($a, $b) => strcmp((string) $b['lastSeen'], (string) $a['lastSeen']));
            logs_send_text('sitelift-errors-' . gmdate('Ymd') . '.txt', logs_errors_text($items));
        }
        if (($r2 === 'resolve' || $r2 === 'delete') && $method === 'POST') {
            $b = body();
            $ids = logs_ids_param($b['ids'] ?? []);
            if (!$ids) {
                json_error(422, 'NO_IDS', 'Select at least one error.');
            }
            $want = array_fill_keys($ids, true);
            $resolved = $r2 === 'resolve' ? ($b['resolved'] ?? true) !== false : false;
            $changed = with_lock('logs-errors', function () use ($r2, $want, $resolved, $me) {
                $items = logs_errors_read();
                $n = 0;
                foreach ($items as $i => $e) {
                    if (!isset($want[$e['id'] ?? ''])) {
                        continue;
                    }
                    $n++;
                    if ($r2 === 'delete') {
                        unset($items[$i]);
                    } elseif ($resolved) {
                        $items[$i]['status'] = 'resolved';
                        $items[$i]['resolvedAt'] = gmdate('c');
                        $items[$i]['resolvedBy'] = (string) ($me['name'] ?? $me['email'] ?? '');
                    } else {
                        $items[$i]['status'] = 'open';
                        unset($items[$i]['resolvedAt'], $items[$i]['resolvedBy']);
                    }
                }
                if ($n > 0 && !logs_errors_write($items)) {
                    json_error(500, 'WRITE_FAILED', 'Could not update the error log.');
                }
                return $n;
            });
            $verb = $r2 === 'delete' ? 'deleted' : ($resolved ? 'marked as resolved' : 'reopened');
            if ($changed > 0) {
                log_activity($r2 === 'delete' ? 'error_logs_deleted' : ($resolved ? 'error_logs_resolved' : 'error_logs_reopened'), $changed . ' error ' . ($changed === 1 ? 'entry' : 'entries') . ' ' . $verb, null, $me);
            }
            json_out(['success' => true, 'changed' => $changed]);
        }
    }

    json_error(404, 'NOT_FOUND', 'Unknown logs endpoint.');
}

/* ------------------------- State save summaries ------------------------- */

/** Friendly names for state keys; null = machine data that is summarised as "Google data synced". */
function logs_state_labels(): array
{
    return [
        'sitelift_websites' => ['Websites', 'website'],
        'sitelift_keywords' => ['Keywords', 'keyword'],
        'sitelift_activities' => ['Activity planner tasks', 'activity_task'],
        'sitelift_reports' => ['Reports', 'report'],
        'sitelift_monthly_reports' => ['Reports', 'report'],
        'sitelift_report_designs' => ['Report designs', 'report_design'],
        'sitelift_company_profile' => ['Company profile', 'company_profile'],
        'sitelift_company_profiles' => ['Company profiles', 'company_profile'],
        'sitelift_global_settings' => ['Settings', 'settings'],
        'sitelift_ai_settings' => ['AI settings', 'settings'],
        'sitelift_category_rules' => ['Category rules', 'category_rule'],
        'sitelift_ga_connections' => ['GA4 property connections', 'property_connection'],
        'sitelift_gsc_connections' => ['Search Console property connections', 'property_connection'],
        'sitelift_submitted_pages' => ['Submitted pages', 'submitted_page'],
        'sitelift_hidden_pages' => ['Hidden pages', 'hidden_page'],
        'sitelift_optimization_pipeline' => ['Optimization pipeline', 'pipeline_item'],
    ];
}

const LOGS_MACHINE_KEYS = ['sitelift_page_metrics', 'sitelift_gsc_metrics', 'sitelift_sync_jobs', 'sitelift_rank_snapshots', 'sitelift_search_extras'];
const LOGS_SILENT_KEYS = ['sitelift_insights', 'sitelift_version_state', 'sitelift_installer_state', 'sitelift_active_website_id', 'sitelift_project_summaries'];

function logs_record_name($item): string
{
    if (!is_array($item)) {
        return '';
    }
    foreach (['name', 'title', 'keyword', 'query', 'url', 'domain', 'label', 'month'] as $f) {
        if (isset($item[$f]) && is_scalar($item[$f]) && trim((string) $item[$f]) !== '') {
            return logs_cut(trim((string) $item[$f]), 60);
        }
    }
    return '';
}

/**
 * Write one activity entry describing a successful state save. $old and $new are the stored values before
 * and after the merge. No-op saves are skipped; machine-written keys are logged as "Google data synced".
 */
function log_state_save(string $key, $old, $new, array $me): void
{
    try {
        if (in_array($key, LOGS_SILENT_KEYS, true)) {
            return;
        }
        if ($old === $new) {
            return;
        }
        if (in_array($key, LOGS_MACHINE_KEYS, true)) {
            // Large machine-written data: no per-record diff, just which project received new rows.
            $sites = [];
            if (is_array($new) && array_is_list($new)) {
                $seen = [];
                foreach ((array) $old as $it) {
                    if (is_array($it) && isset($it['id'])) {
                        $seen[(string) $it['id']] = true;
                    }
                }
                foreach ($new as $it) {
                    if (is_array($it) && isset($it['id']) && !isset($seen[(string) $it['id']])) {
                        $sites[(string) ($it['websiteId'] ?? '')] = true;
                    }
                }
            } elseif (is_array($new) && is_array($old)) {
                foreach ($new as $k => $v) {
                    if (!array_key_exists($k, $old) || $old[$k] !== $v) {
                        $sites[(string) $k] = true;
                    }
                }
            }
            $one = count($sites) === 1 ? (string) array_key_first($sites) : '';
            log_activity('google_data_synced', 'Google data synced', $one !== '' && isset(state_site_ids()[$one]) ? $one : null, $me);
            return;
        }
        $siteOf = fn($item) => is_array($item) ? ($key === 'sitelift_websites' ? (string) ($item['id'] ?? '') : (string) ($item['websiteId'] ?? '')) : '';
        $added = $updated = $removed = [];
        $sites = [];
        $isList = (is_array($new) && array_is_list($new)) && (is_array($old) ? array_is_list($old) : true)
            && state_is_id_list($new) && ($old === null || state_is_id_list($old));
        if ($isList) {
            $o = [];
            foreach ((array) $old as $it) {
                $o[(string) $it['id']] = $it;
            }
            $n = [];
            foreach ($new as $it) {
                $n[(string) $it['id']] = $it;
            }
            foreach ($n as $id => $it) {
                if (!isset($o[$id])) {
                    $added[] = $it;
                    $sites[$siteOf($it)] = true;
                } elseif (json_encode($o[$id]) !== json_encode($it)) {
                    $updated[] = $it;
                    $sites[$siteOf($it)] = true;
                }
            }
            foreach ($o as $id => $it) {
                if (!isset($n[$id])) {
                    $removed[] = $it;
                    $sites[$siteOf($it)] = true;
                }
            }
        } elseif (is_array($new) && is_array($old) && !array_is_list($new) && ($old === [] || !array_is_list($old))) {
            $siteIds = state_site_ids();
            foreach ($new as $k => $v) {
                if (!array_key_exists($k, $old)) {
                    $added[] = is_array($v) ? $v + ['__key' => $k] : ['__key' => $k];
                } elseif (json_encode($old[$k]) !== json_encode($v)) {
                    $updated[] = is_array($v) ? $v + ['__key' => $k] : ['__key' => $k];
                } else {
                    continue;
                }
                $sites[isset($siteIds[(string) $k]) ? (string) $k : ''] = true;
            }
            foreach ($old as $k => $v) {
                if (!array_key_exists($k, $new)) {
                    $removed[] = is_array($v) ? $v + ['__key' => $k] : ['__key' => $k];
                    $sites[isset($siteIds[(string) $k]) ? (string) $k : ''] = true;
                }
            }
        } else {
            $updated[] = [];
        }
        if (!$added && !$updated && !$removed) {
            return;
        }
        $siteList = array_keys(array_filter($sites, fn($v, $k) => $k !== '', ARRAY_FILTER_USE_BOTH));
        $websiteId = count($siteList) === 1 && count($sites) === 1 ? (string) $siteList[0] : null;

        $labels = logs_state_labels();
        if (isset($labels[$key])) {
            [$label, $slug] = $labels[$key];
        } else {
            $label = ucfirst(str_replace('_', ' ', substr($key, 9)));
            $slug = substr($key, 9);
        }
        if ($slug === 'settings' || $slug === 'company_profile' && !$isList) {
            $action = $slug === 'settings' ? 'settings_updated' : 'company_profile_updated';
            $what = [];
            if (is_array($new) && is_array($old) && !array_is_list($new)) {
                foreach ($new as $k => $v) {
                    if (!array_key_exists($k, $old) || json_encode($old[$k]) !== json_encode($v)) {
                        $what[] = (string) $k;
                    }
                }
                // Timestamps the app writes by itself (lastAutomatedCronRun, updatedAt…) are not user changes.
                $what = array_values(array_filter($what, fn($k) => !preg_match('/^last[A-Z]|At$/', $k)));
                if (!$what) {
                    return;
                }
            }
            $details = $label . ' changed' . ($what ? ': ' . logs_cut(implode(', ', array_slice($what, 0, 8)), 300) . (count($what) > 8 ? ' and ' . (count($what) - 8) . ' more' : '') : '');
            log_activity($action, $details, null, $me);
            return;
        }
        $parts = [];
        $describe = function (string $verb, array $list) use (&$parts) {
            if (!$list) {
                return;
            }
            $names = array_values(array_filter(array_map('logs_record_name', $list)));
            if (count($list) <= 3 && count($names) === count($list)) {
                $parts[] = $verb . ' "' . implode('", "', $names) . '"';
            } else {
                $parts[] = count($list) . ' ' . $verb;
            }
        };
        $describe('added', $added);
        $describe('updated', $updated);
        $describe('removed', $removed);
        $action = $slug . '_' . ($added && !$updated && !$removed ? 'added' : ($removed && !$added && !$updated ? 'deleted' : 'updated'));
        log_activity($action, $label . ': ' . implode(', ', $parts), $websiteId, $me);
    } catch (Throwable $e) {
        error_log('Sitelift activity (state): ' . $e->getMessage());
    }
}
