<?php
/**
 * Sitelift core helpers: storage, HTTP, responses, auth sessions.
 */

declare(strict_types=1);

const SITELIFT_VERSION = '2.0.0';
/** Read from the downloaded package by the updater of the installed version. */
const SITELIFT_MIN_PHP = '8.1';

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
    json_send((string) json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), $status);
}

/**
 * Send an already encoded JSON body and stop. API responses are never cached, never rendered as a page
 * and never framed. Bodies over 2 KB are gzip-compressed here when the web server does not do it already
 * (PHP's zlib.output_compression), so large workspace loads stay small on hosts without mod_deflate.
 */
function json_send(string $json, int $status = 200): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('Referrer-Policy: no-referrer');
    if (strlen($json) > 2048 && !headers_sent() && function_exists('gzencode') && !ini_get('zlib.output_compression')
        && preg_match('/(^|[\s,])gzip($|[\s,;])/i', (string) ($_SERVER['HTTP_ACCEPT_ENCODING'] ?? ''))) {
        $gz = gzencode($json, 5);
        if ($gz !== false) {
            header('X-Sitelift-Size: ' . strlen($json));
            header('Content-Encoding: gzip');
            header('Vary: Accept-Encoding');
            header('Content-Length: ' . strlen($gz));
            echo $gz;
            exit;
        }
    }
    echo $json;
    exit;
}

/** Whether the client accepts a gzip body and PHP is not compressing output itself. */
function gzip_accepted(): bool
{
    return function_exists('gzencode') && !ini_get('zlib.output_compression')
        && (bool) preg_match('/(^|[\s,])gzip($|[\s,;])/i', (string) ($_SERVER['HTTP_ACCEPT_ENCODING'] ?? ''));
}

/** Send an already gzip-compressed JSON body (same headers as json_send) and stop. $gz is a body or a file path. */
function json_send_gzip(string $gz, bool $isFile = false): void
{
    http_response_code(200);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
    header('Referrer-Policy: no-referrer');
    header('Content-Encoding: gzip');
    header('Vary: Accept-Encoding');
    header('Content-Length: ' . ($isFile ? (int) filesize($gz) : strlen($gz)));
    // Unpacked size (gzip trailer), so the app can show download progress.
    $tail = $isFile ? (string) @file_get_contents($gz, false, null, max(0, (int) filesize($gz) - 4), 4) : substr($gz, -4);
    if (strlen($tail) === 4) {
        header('X-Sitelift-Size: ' . unpack('V', $tail)[1]);
    }
    if ($isFile) {
        readfile($gz);
    } else {
        echo $gz;
    }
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

/**
 * Cross-site request forgery guard for state-changing requests (POST, PUT, PATCH, DELETE).
 * 1. The body must be declared exactly as application/json. Browsers cannot send that type cross-origin
 *    without a CORS preflight (which this API never approves), unlike text/plain or form posts; the media
 *    type is compared exactly, so "text/plain; x=application/json" is refused too.
 * 2. Browsers mark every request with Sec-Fetch-Site and send Origin on POSTs: a request started by
 *    another site (or a sibling subdomain) is refused. Requests without these headers (scripts, cron
 *    services, very old browsers) fall back to rule 1 and the SameSite=Lax session cookie.
 */
function csrf_check(string $method): void
{
    if (!in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
        return;
    }
    $type = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
    if ($type !== 'application/json') {
        json_error(415, 'JSON_REQUIRED', 'Requests must be sent as application/json.');
    }
    $site = strtolower((string) ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? ''));
    if ($site === 'cross-site' || $site === 'same-site') {
        json_error(403, 'CROSS_SITE', 'This request came from another website and was blocked.');
    }
    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin === '') {
        $ref = (string) ($_SERVER['HTTP_REFERER'] ?? '');
        $origin = $ref !== '' ? (string) preg_replace('#^([a-z][a-z0-9+.-]*://[^/?\#]+).*$#i', '$1', $ref) : '';
    }
    if ($origin !== '') {
        $host = strtolower((string) parse_url($origin, PHP_URL_HOST));
        $port = parse_url($origin, PHP_URL_PORT);
        $scheme = strtolower((string) parse_url($origin, PHP_URL_SCHEME));
        $seen = $host . ($port && !(($scheme === 'https' && (int) $port === 443) || ($scheme === 'http' && (int) $port === 80)) ? ':' . $port : '');
        $hosts = [(string) ($_SERVER['HTTP_HOST'] ?? ''), trim(explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_HOST'] ?? ''))[0])];
        $hosts = array_map(fn($h) => strtolower((string) preg_replace('/:(80|443)$/', '', $h)), array_filter($hosts, fn($h) => $h !== ''));
        if ($origin === 'null' || $host === '' || !in_array($seen, $hosts, true)) {
            json_error(403, 'CROSS_SITE', 'This request came from another website and was blocked.');
        }
    }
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
    // One handle per request: curl_reset() keeps its open connections, DNS and TLS session caches, so
    // repeated calls to the same API (Google pages, SERP checks) skip the TCP + TLS handshake.
    static $ch = null;
    if ($ch === null) {
        $ch = curl_init();
    } else {
        curl_reset($ch);
    }
    $h = [];
    foreach ($headers as $k => $v) {
        $h[] = $k . ': ' . $v;
    }
    curl_setopt_array($ch, [
        CURLOPT_URL => $url,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_HTTPHEADER => $h,
        CURLOPT_FOLLOWLOCATION => false,
        // Accept gzip/deflate (decoded by cURL): Google and SERP APIs answer with much smaller bodies.
        CURLOPT_ENCODING => '',
        CURLOPT_USERAGENT => 'Sitelift/' . SITELIFT_VERSION . ' (gzip)',
    ]);
    curl_setopt($ch, ...(defined('CURLOPT_PROTOCOLS_STR') ? [CURLOPT_PROTOCOLS_STR, 'http,https'] : [CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS]));
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, is_string($body) ? $body : json_encode($body));
    }
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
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

/** Change one user on the freshest copy of the list, so a sign-in and an edit at the same moment cannot undo each other. */
function user_change(string $id, callable $fn): ?array
{
    return with_lock('users', function () use ($id, $fn) {
        $all = users();
        foreach ($all as $i => $u) {
            if (($u['id'] ?? '') === $id) {
                $all[$i] = $fn($u);
                save_users($all);
                return $all[$i];
            }
        }
        return null;
    });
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

/** URL path of the app folder ("/" or "/seo/"): the session cookie is scoped to it, not to the whole domain. */
function cookie_path(): string
{
    $script = str_replace('\\', '/', (string) ($_SERVER['SCRIPT_NAME'] ?? '/api/index.php'));
    $folder = rtrim(dirname(dirname($script)), '/');
    return preg_match('#^[A-Za-z0-9/._~-]*$#', $folder) ? $folder . '/' : '/';
}

function set_session_cookie(string $value, int $expires): void
{
    $path = cookie_path();
    // SameSite=Lax (not Strict): the Google sign-in returns through a top-level redirect from accounts.google.com.
    setcookie(cookie_name(), $value, [
        'expires' => $expires,
        'path' => $path,
        'secure' => is_https(),
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    // Older versions scoped the cookie to "/" (sent to every app on the domain): remove that copy.
    if ($path !== '/' && isset($_COOKIE[cookie_name()])) {
        setcookie(cookie_name(), '', ['expires' => time() - 3600, 'path' => '/', 'secure' => is_https(), 'httponly' => true, 'samesite' => 'Lax']);
    }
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
    // Always a fresh random token (no session fixation); a token this browser held before is revoked.
    $token = bin2hex(random_bytes(32));
    $previous = (string) ($_COOKIE[cookie_name()] ?? '');
    $ttl = $remember ? 60 * 60 * 24 * 30 : 60 * 60 * 12;
    with_lock('sessions', function () use ($token, $ttl, $user, $remember, $previous) {
        $all = sessions();
        if ($previous !== '') {
            unset($all[hash('sha256', $previous)]);
        }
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

/**
 * Each key keeps its own window (stored under "__w"), so a short-window check (logins, 10 minutes) no
 * longer drops the hits an hourly limit (SERP, site scans, scheduler URL) still has to count.
 */
function throttle_locked(string $key, int $limit, int $window, bool $record): void
{
    $all = read_json('throttle.json', []);
    $win = is_array($all['__w'] ?? null) ? $all['__w'] : [];
    unset($all['__w']);
    $win[$key] = $window;
    $now = time();
    foreach ($all as $k => $times) {
        $w = (int) ($win[$k] ?? 3600);
        $all[$k] = array_values(array_filter((array) $times, fn($t) => $t > $now - $w));
        if (!$all[$k]) {
            unset($all[$k], $win[$k]);
        }
    }
    $win = array_intersect_key($win, $all + [$key => 1]);
    $hits = $all[$key] ?? [];
    if (count($hits) >= $limit) {
        write_json('throttle.json', $all + ['__w' => $win]);
        $wait = max(1, (int) ceil(((int) min($hits) + $window - $now) / 60));
        header('Retry-After: ' . ((int) min($hits) + $window - $now));
        json_error(429, 'TOO_MANY_ATTEMPTS', 'Too many attempts. Please wait ' . ($wait === 1 ? 'a minute' : $wait . ' minutes') . ' and try again.');
    }
    if ($record) {
        $hits[] = $now;
        $all[$key] = $hits;
    }
    write_json('throttle.json', $all + ['__w' => $win]);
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
