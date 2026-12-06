<?php
/**
 * Sitelift core helpers: storage, HTTP, responses, auth sessions.
 */

declare(strict_types=1);

const SITELIFT_VERSION = '2.0.0';

function data_dir(): string
{
    static $dir = null;
    if ($dir !== null) {
        return $dir;
    }
    $candidates = [];
    if (getenv('SITELIFT_DATA_DIR')) {
        $candidates[] = rtrim((string) getenv('SITELIFT_DATA_DIR'), '/');
    }
    // Outside the web root (…/domains/example.com/sitelift-data) when the host allows it.
    $candidates[] = dirname(__DIR__, 4) . '/sitelift-data';
    // Fallback inside the app folder, protected by .htaccess.
    $candidates[] = dirname(__DIR__, 2) . '/storage';

    foreach ($candidates as $c) {
        if ((is_dir($c) || @mkdir($c, 0700, true)) && is_writable($c)) {
            $dir = $c;
            break;
        }
    }
    if ($dir === null) {
        json_error(500, 'STORAGE_UNWRITABLE', 'Sitelift could not find a writable storage folder.');
    }
    if (!is_dir($dir . '/state')) {
        @mkdir($dir . '/state', 0700, true);
    }
    if (!file_exists($dir . '/.htaccess')) {
        @file_put_contents($dir . '/.htaccess', "Require all denied\nDeny from all\n");
        @file_put_contents($dir . '/index.html', '');
    }
    return $dir;
}

function read_json(string $file, $default = null)
{
    $path = data_dir() . '/' . $file;
    if (!is_file($path)) {
        return $default;
    }
    $raw = @file_get_contents($path);
    if ($raw === false || $raw === '') {
        return $default;
    }
    $data = json_decode($raw, true);
    return $data === null ? $default : $data;
}

function write_raw(string $file, string $content): void
{
    $path = data_dir() . '/' . $file;
    $tmp = $path . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $content, LOCK_EX) === false || !@rename($tmp, $path)) {
        @unlink($tmp);
        json_error(500, 'WRITE_FAILED', 'Could not save data to the server.');
    }
    @chmod($path, 0600);
}

function write_json(string $file, $data): void
{
    write_raw($file, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
}

function json_out($data, int $status = 200): void
{
    // Activity queued with log_activity_on_success() is written only for successful responses.
    if (function_exists('logs_flush_deferred')) {
        logs_flush_deferred($status, $data);
    }
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function json_error(int $status, string $code, string $message, array $extra = []): void
{
    // Server-side failures go to Logs → Errors (the exception handler logs its own, richer entry first).
    if ($status >= 500 && empty($GLOBALS['__sl_error_logged']) && function_exists('log_error_event')) {
        $caller = debug_backtrace(DEBUG_BACKTRACE_IGNORE_ARGS, 3);
        $root = dirname(__DIR__, 2) . '/';
        $where = [];
        foreach ($caller as $f) {
            if (isset($f['file'])) {
                $where[] = str_replace($root, '', $f['file']) . ':' . ($f['line'] ?? '?') . ' ' . ($f['function'] ?? '') . '()';
            }
        }
        log_error_event('api', "HTTP {$status} {$code}: {$message}", implode("\n", $where));
    }
    json_out(array_merge(['success' => false, 'error' => $code, 'message' => $message], $extra), $status);
}

function body(): array
{
    static $b = null;
    if ($b === null) {
        $raw = file_get_contents('php://input') ?: '';
        $b = $raw === '' ? [] : (json_decode($raw, true) ?? []);
        if (!is_array($b)) {
            $b = [];
        }
    }
    return $b;
}

function raw_body(): string
{
    return file_get_contents('php://input') ?: '';
}

function client_ip(): string
{
    return $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
}

function is_https(): bool
{
    return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
        || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
        || (($_SERVER['SERVER_PORT'] ?? '') === '443');
}

/** Public base URL of the app (scheme + host + folder), without trailing slash. */
function base_url(): string
{
    $scheme = is_https() ? 'https' : 'http';
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    $script = $_SERVER['SCRIPT_NAME'] ?? '/api/index.php';
    $folder = rtrim(str_replace('\\', '/', dirname(dirname($script))), '/');
    return $scheme . '://' . $host . ($folder === '/' ? '' : $folder);
}

/**
 * Minimal cURL wrapper. Returns [status, decodedJson|null, rawBody].
 */
function http_request(string $method, string $url, array $headers = [], $body = null, int $timeout = 60): array
{
    $ch = curl_init($url);
    $h = [];
    foreach ($headers as $k => $v) {
        $h[] = $k . ': ' . $v;
    }
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_HTTPHEADER => $h,
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, is_string($body) ? $body : json_encode($body));
    }
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($raw === false) {
        return [0, null, $err ?: 'Network error'];
    }
    return [$status, json_decode((string) $raw, true), (string) $raw];
}

/* ---------------------------- Users & sessions ---------------------------- */

function users(): array
{
    return read_json('users.json', []);
}

function save_users(array $users): void
{
    write_json('users.json', array_values($users));
}

function public_user(array $u): array
{
    unset($u['passwordHash']);
    return $u;
}

function sessions(): array
{
    $all = read_json('sessions.json', []);
    $now = time();
    return array_filter($all, fn($s) => ($s['exp'] ?? 0) > $now);
}

function cookie_name(): string
{
    return 'sitelift_session';
}

function set_session_cookie(string $value, int $expires): void
{
    setcookie(cookie_name(), $value, [
        'expires' => $expires,
        'path' => '/',
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}

/** Run $fn while holding an exclusive lock, so concurrent requests cannot lose each other's writes. */
function with_lock(string $name, callable $fn)
{
    $fp = @fopen(data_dir() . '/.lock-' . preg_replace('/[^a-z0-9_-]/i', '', $name), 'c');
    if ($fp) {
        flock($fp, LOCK_EX);
    }
    try {
        return $fn();
    } finally {
        if ($fp) {
            flock($fp, LOCK_UN);
            fclose($fp);
        }
    }
}

function create_session(array $user, bool $remember): void
{
    $token = bin2hex(random_bytes(32));
    $ttl = $remember ? 60 * 60 * 24 * 30 : 60 * 60 * 12;
    with_lock('sessions', function () use ($token, $ttl, $user, $remember) {
        $all = sessions();
        $all[hash('sha256', $token)] = ['uid' => $user['id'], 'exp' => time() + $ttl, 'remember' => $remember];
        write_json('sessions.json', $all);
    });
    set_session_cookie($token, $remember ? time() + $ttl : 0);
}

function destroy_session(): void
{
    $token = $_COOKIE[cookie_name()] ?? '';
    if ($token !== '') {
        with_lock('sessions', function () use ($token) {
            $all = sessions();
            unset($all[hash('sha256', $token)]);
            write_json('sessions.json', $all);
        });
    }
    set_session_cookie('', time() - 3600);
}

/** Sign a user out everywhere (optionally keeping the current browser), e.g. after a password change. */
function revoke_user_sessions(string $uid, bool $keepCurrent = false): void
{
    $keep = $keepCurrent ? hash('sha256', (string) ($_COOKIE[cookie_name()] ?? '')) : '';
    with_lock('sessions', function () use ($uid, $keep) {
        $all = sessions();
        foreach ($all as $k => $s) {
            if (($s['uid'] ?? '') === $uid && $k !== $keep) {
                unset($all[$k]);
            }
        }
        write_json('sessions.json', $all);
    });
}

function current_user(): ?array
{
    static $resolved = false;
    static $user = null;
    if ($resolved) {
        return $user;
    }
    $resolved = true;
    $token = $_COOKIE[cookie_name()] ?? '';
    if ($token === '') {
        return null;
    }
    $sess = sessions()[hash('sha256', $token)] ?? null;
    if (!$sess) {
        return null;
    }
    foreach (users() as $u) {
        if ($u['id'] === $sess['uid'] && ($u['status'] ?? 'active') === 'active') {
            $user = $u;
            return $user;
        }
    }
    return null;
}

function require_user(): array
{
    $u = current_user();
    if (!$u) {
        json_error(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
    }
    return $u;
}

/** Simple file-based throttle: max $limit attempts per $window seconds per key. */
function throttle(string $key, int $limit = 8, int $window = 600, bool $record = true): void
{
    with_lock('throttle', fn() => throttle_locked($key, $limit, $window, $record));
}

/** Record a failed attempt without checking the limit (used for failed logins). */
function throttle_hit(string $key): void
{
    with_lock('throttle', function () use ($key) {
        $all = read_json('throttle.json', []);
        $all[$key][] = time();
        write_json('throttle.json', $all);
    });
}

function throttle_locked(string $key, int $limit, int $window, bool $record): void
{
    $all = read_json('throttle.json', []);
    $now = time();
    foreach ($all as $k => $times) {
        $all[$k] = array_values(array_filter($times, fn($t) => $t > $now - $window));
        if (!$all[$k]) {
            unset($all[$k]);
        }
    }
    $hits = $all[$key] ?? [];
    if (count($hits) >= $limit) {
        write_json('throttle.json', $all);
        json_error(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait a few minutes and try again.');
    }
    if ($record) {
        $hits[] = $now;
        $all[$key] = $hits;
    }
    write_json('throttle.json', $all);
}

function new_id(string $prefix): string
{
    return $prefix . '-' . base_convert((string) time(), 10, 36) . '-' . bin2hex(random_bytes(3));
}

require_once __DIR__ . '/logs.php';

/** Whether a feature module is switched on in Settings > Modules (modules missing from the map are on). */
function module_enabled(string $id): bool
{
    static $map = null;
    if ($map === null) {
        $s = read_json('state/sitelift_global_settings.json', []);
        $map = is_array($s['modules'] ?? null) ? $s['modules'] : [];
    }
    return ($map[$id] ?? true) !== false;
}

/** Stop the request with 403 when a module is switched off. */
function require_module(string $id, string $label): void
{
    if (!module_enabled($id)) {
        json_error(403, 'MODULE_OFF', $label . ' is turned off in Settings > Modules.');
    }
}
