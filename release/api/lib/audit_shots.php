<?php
declare(strict_types=1);

/*
 * Site audit: screenshots of the homepage on desktop and mobile. PageSpeed Insights takes them when a Google API key
 * is saved (it does so anyway for the speed test); otherwise, and when PageSpeed fails, the free public API of
 * Microlink does, which needs no key and allows a few pictures a day. Only the public homepage address is sent. An
 * audit keeps its pictures in its folder and they are not taken again: only a new audit brings new ones. When the
 * newest audit has none, they are taken once its page is opened (audit_site_shots).
 */

const AUDIT_SHOTS = ['desktop', 'mobile'];
const AUDIT_SHOT_VIEW = ['desktop' => [1280, 800], 'mobile' => [390, 750]];

/** Check and store one picture. */
function audit_store_shot(string $dir, string $device, string $raw): bool
{
    if (!in_array($device, AUDIT_SHOTS, true) || strlen($raw) < 500 || strlen($raw) > 3000000) {
        return false;
    }
    $i = @getimagesizefromstring($raw);
    if (!is_array($i) || !in_array($i['mime'], ['image/jpeg', 'image/webp', 'image/png'], true) || $i[0] < 100) {
        return false;
    }
    $f = $dir . '/shot-' . $device . '.img';
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    return @file_put_contents($tmp, $raw) !== false && @rename($tmp, $f);
}

/** Keep the screenshot PageSpeed took of the page (a small JPEG as a data URI). */
function audit_save_shot(string $dir, string $device, $data): bool
{
    if (!is_string($data) || !preg_match('#^data:image/(?:jpeg|webp|png);base64,#', $data, $m)) {
        return false;
    }
    $raw = base64_decode(substr($data, strlen($m[0])), true);
    return is_string($raw) && audit_store_shot($dir, $device, $raw);
}

/** Which screenshots an audit has of its own. */
function audit_shots(string $dir): array
{
    return array_values(array_filter(AUDIT_SHOTS, fn($s) => is_file($dir . '/shot-' . $s . '.img')));
}

/** Picture for an audit: its own, else the one of the newest audit that has one. '' when there is none. */
function audit_shot_file(string $siteId, string $dir, string $device, ?array $runs = null): string
{
    $n = '/shot-' . $device . '.img';
    foreach ([$dir, module_dir('audit', $siteId)] as $d) { // the website's folder: pictures taken by an earlier version
        if (is_file($d . $n)) {
            return $d . $n;
        }
    }
    foreach (array_slice($runs ?? audit_runs($siteId), 0, 10) as $r) {
        if (is_file($f = audit_run_dir($siteId, (string) $r['id']) . $n)) {
            return $f;
        }
    }
    return '';
}

function audit_shots_for(string $siteId, string $dir, ?array $runs = null): array
{
    return array_values(array_filter(AUDIT_SHOTS, fn($s) => audit_shot_file($siteId, $dir, $s, $runs) !== ''));
}

function audit_shots_clear(string $siteId): void
{
    foreach (array_merge(AUDIT_SHOTS, ['']) as $s) {
        @unlink(module_dir('audit', $siteId) . ($s === '' ? '/shots.json' : '/shot-' . $s . '.img'));
    }
}

function audit_send_shot(string $siteId, string $dir, string $device): void
{
    $f = in_array($device, AUDIT_SHOTS, true) ? audit_shot_file($siteId, $dir, $device) : '';
    if ($f === '') {
        json_error(404, 'NO_SHOT', 'This audit has no screenshot.');
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    header('Content-Type: ' . ((@getimagesize($f)['mime'] ?? '') ?: 'image/jpeg'));
    header('X-Content-Type-Options: nosniff');
    header('Content-Length: ' . filesize($f));
    // Its own picture never changes; a borrowed one is replaced as soon as this audit has its own.
    header('Cache-Control: private, ' . (dirname($f) === rtrim($dir, '/') ? 'max-age=2592000, immutable' : 'no-store'));
    readfile($f);
    exit;
}

/** Address of the free screenshot API. Test-only override as in domaininfo_endpoint(). '' for a private host. */
function audit_shot_service(string $url, string $device): string
{
    [$w, $h] = AUDIT_SHOT_VIEW[$device];
    $q = '?' . http_build_query(['url' => $url, 'screenshot' => 'true', 'screenshot.type' => 'jpeg', 'meta' => 'false', 'embed' => 'screenshot.url', 'viewport.width' => $w, 'viewport.height' => $h]
        + ($device === 'mobile' ? ['viewport.isMobile' => 'true', 'viewport.deviceScaleFactor' => 2] : ['viewport.deviceScaleFactor' => 1]));
    $test = getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1' ? (string) getenv('SITELIFT_TEST_ENDPOINTS') : '';
    if ($test !== '') {
        return rtrim($test, '/') . '/shots' . $q;
    }
    $host = strtolower((string) parse_url($url, PHP_URL_HOST));
    if (!str_contains($host, '.') || filter_var($host, FILTER_VALIDATE_IP) || preg_match('/\.(local|localhost|test|internal|invalid|example)$/', $host)) {
        return '';
    }
    return 'https://api.microlink.io/' . $q;
}

/** When the free API's daily allowance is used up, it is not asked again before this time (0: ask). */
function audit_shot_service_rest(?int $until = null): int
{
    $f = data_dir() . '/modules/_shot_service.json';
    if ($until !== null) {
        @file_put_contents($f, json_encode(['until' => $until]), LOCK_EX);
        return $until;
    }
    $t = (int) (json_decode((string) @file_get_contents($f), true)['until'] ?? 0);
    return $t > time() ? $t : 0;
}

/** Take the missing pictures of $url into $dir. Returns the devices that still have none. */
function audit_take_shots(string $dir, string $url): array
{
    $left = fn() => array_values(array_diff(AUDIT_SHOTS, audit_shots($dir)));
    if ($left() && google_api_key() !== '') {
        $reqs = [];
        foreach ($left() as $d) {
            $reqs[$d] = [$url, $d];
        }
        audit_psi_multi($reqs, 60, $dir, $url, ['PERFORMANCE']);
    }
    foreach ($left() as $d) {
        $api = audit_shot_service($url, $d);
        if ($api === '' || audit_shot_service_rest()) {
            break;
        }
        $reset = 0;
        $ch = curl_init($api);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 35, CURLOPT_CONNECTTIMEOUT => 8, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | ($api[4] === ':' ? CURLPROTO_HTTP : 0),
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS, CURLOPT_USERAGENT => 'SiteliftSEO (website audit tool)', CURLOPT_HEADERFUNCTION => function ($ch, $h) use (&$reset) {
                if (preg_match('/^x-rate-limit-reset:\s*(\d+)/i', $h, $m)) {
                    $reset = (int) $m[1];
                }
                return strlen($h);
            }]);
        $raw = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($code === 429) {
            audit_shot_service_rest(max(time() + 3600, min($reset, time() + 86400)));
        } elseif ($code === 200 && is_string($raw)) {
            audit_store_shot($dir, $d, $raw);
        }
    }
    return $left();
}

/** The step of an audit that takes the pictures PageSpeed has not taken yet. Never stops the audit. */
function audit_phase_shots(array &$state): void
{
    if (empty($state['partial']) && ($state['home'] ?? '') !== '' && count(audit_shots($state['dir'])) < count(AUDIT_SHOTS)) {
        audit_take_shots($state['dir'], (string) $state['home']);
    }
    $state['phase'] = 'inspect';
}

/** Does the newest audit still miss pictures of its own, and may they be asked for now? */
function audit_shots_due(string $siteId, string $runId, string $host): bool
{
    if (count(audit_shots(audit_run_dir($siteId, $runId))) >= count(AUDIT_SHOTS) || $host === '' || (google_api_key() === '' && (audit_shot_service_rest() || audit_shot_service('https://' . $host . '/', 'desktop') === ''))) {
        return false;
    }
    $s = (array) module_read('audit', $siteId, 'shots', []);
    // A new audit, or a Google API key saved since the last try, changes everything: do not wait.
    return (int) ($s['next'] ?? 0) <= time() || ($s['run'] ?? '') !== $runId || (empty($s['key']) && google_api_key() !== '');
}

/** Take the missing pictures of the newest audit of a website. pending: another request is taking them right now. */
function audit_site_shots(array $site): array
{
    $siteId = (string) $site['id'];
    $run = audit_latest_run(audit_runs($siteId));
    if (!$run) {
        json_error(404, 'NO_RUN', 'No finished audit yet. Start an audit first.');
    }
    $dir = audit_run_dir($siteId, (string) $run['id']);
    if (!audit_shots_due($siteId, (string) $run['id'], audit_site_host($site))) {
        return ['shots' => audit_shots_for($siteId, $dir), 'pending' => false];
    }
    $fp = @fopen(data_dir() . '/.lock-audit-shots-' . preg_replace('/[^a-z0-9_-]/i', '', $siteId), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        return ['shots' => audit_shots_for($siteId, $dir), 'pending' => true];
    }
    ignore_user_abort(true);
    @set_time_limit(180);
    $s = (array) module_read('audit', $siteId, 'shots', []);
    $home = (string) (audit_read_file($dir . '/summary.json', [])['home'] ?? '') ?: 'https://' . audit_site_host($site) . '/';
    if (($s['run'] ?? '') !== $run['id']) {
        $s = [];
    }
    foreach (AUDIT_SHOTS as $d) { // pictures an earlier version took for this audit
        $old = module_dir('audit', $siteId) . '/shot-' . $d . '.img';
        if (is_file($old) && filemtime($old) >= (int) strtotime((string) ($run['finishedAt'] ?? 'now')) && !is_file($dir . '/shot-' . $d . '.img')) {
            @rename($old, $dir . '/shot-' . $d . '.img');
        }
    }
    if (!audit_take_shots($dir, $home)) {
        audit_shots_clear($siteId);
        $s = [];
    } elseif (google_api_key() === '' && audit_shot_service_rest()) {
        $s = ['fails' => (int) ($s['fails'] ?? 0), 'next' => audit_shot_service_rest()]; // the day's allowance is used up: not this website's fault
    } else {
        $fails = (int) ($s['fails'] ?? 0) + 1;
        $s = ['fails' => $fails, 'next' => time() + (int) min(7 * 86400, 21600 * 2 ** ($fails - 1))];
    }
    if ($s) {
        module_write('audit', $siteId, 'shots', $s + ['key' => google_api_key() !== '', 'run' => $run['id']]);
    }
    flock($fp, LOCK_UN);
    fclose($fp);
    return ['shots' => audit_shots_for($siteId, $dir), 'pending' => false];
}
