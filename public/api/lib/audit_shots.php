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

/* ------------------------------ Saved homepage ------------------------------
 * A screenshot service can refuse, be blocked by the website or have used up its day. For that case the audit keeps a
 * copy of the homepage's HTML (page.html.gz). The browser draws it in the laptop and phone frames: no limit, no key.
 */

/** Keep the homepage of $url in $dir. False when there is nothing to show: an error, or a page JavaScript builds. */
function audit_save_page(string $dir, string $url): bool
{
    if (is_file($dir . '/page.html.gz')) {
        return true;
    }
    if (!str_starts_with($url, 'https://') && !audit_local_fetch()) {
        return false; // the app runs on https, so a browser would block the style sheets of an http page
    }
    $r = audit_fetch_one($url, ['accept' => 'html', 'keep' => 3000000, 'count' => 3000000, 'timeout' => 20]);
    if ($r['status'] !== 200 || $r['body'] === '') {
        return false;
    }
    $html = audit_page_static(audit_to_utf8($r['body'], $r['headers']), (string) $r['final']);
    $tmp = $dir . '/page.' . bin2hex(random_bytes(4)) . '.tmp';
    return $html !== '' && file_put_contents($tmp, (string) gzencode($html, 6)) !== false && rename($tmp, $dir . '/page.html.gz');
}

/** A page as it looks without scripts: no code, lazy pictures and hidden-until-scrolled parts shown. '' when empty. */
function audit_page_static(string $html, string $url): string
{
    $sub = function (string $re, $to) use (&$html): void {
        $new = is_string($to) ? preg_replace($re, $to, $html) : preg_replace_callback($re, $to, $html);
        $html = $new ?? $html;
    };
    $sub('~<!--.*?-->~s', '');
    $sub('~<script\b[^>]*>.*?</script\s*>~is', '');
    $sub('~<noscript\b[^>]*>(?:(?!</noscript).)*\bjava\s?script\b(?:(?!</noscript).)*</noscript\s*>~is', ''); // "please enable JavaScript"
    $sub('~<(iframe|object|embed|audio|template)\b[^>]*>.*?</\1\s*>~is', '');
    $sub('~<(?:script|iframe|object|embed|base)\b[^>]*>|<meta\b[^>]*http-equiv\s*=\s*["\']?(?:refresh|content-security-policy)[^>]*>~i', '');
    $text = preg_replace('~<(style|noscript|title)\b[^>]*>.*?</\1\s*>|<[^>]+>~is', ' ', $html) ?? '';
    if (mb_strlen(trim((string) preg_replace('/\s+/u', ' ', html_entity_decode($text)))) < 200 && preg_match_all('~<img\b~i', $html) < 3) {
        return '';
    }
    // Style sheets that a script switches on after loading.
    $sub('~<link\b[^>]*>~i', function (array $m): string {
        $t = $m[0];
        if (preg_match('~rel\s*=\s*["\']?preload~i', $t) && preg_match('~as\s*=\s*["\']?style~i', $t)) {
            $t = (string) preg_replace('~rel\s*=\s*(["\']?)preload\1~i', 'rel="stylesheet"', $t);
        } elseif (!preg_match('~rel\s*=\s*["\']?(?:stylesheet|preconnect)~i', $t)) {
            return '';
        }
        $t = (string) preg_replace('~\s(?:data-(?:href|lazy-href|rocket-href)\s*=\s*)(["\'])(.*?)\1~i', ' href=$1$2$1', $t);
        return (string) preg_replace('~\smedia\s*=\s*(["\']?)(?:print|none|not all)\1(?=[\s/>])(?=[^>]*onload)|\son\w+\s*=\s*(?:"[^"]*"|\'[^\']*\')|\sintegrity\s*=\s*(["\']).*?\2|\scrossorigin(?:\s*=\s*(["\']).*?\3)?~i', '', $t);
    });
    // Lazy pictures: the real address waits in a data attribute.
    $sub('~<(?:img|source)\b(?:"[^"]*"|\'[^\']*\'|[^>"\'])*>~i', function (array $m): string {
        $t = $m[0];
        foreach (['src' => 'src|lazy-src|original|lazy|src-img|orig-src', 'srcset' => 'srcset|lazy-srcset'] as $a => $names) {
            if (preg_match('~\sdata-(?:' . $names . ')\s*=\s*("[^"]+"|\'[^\']+\')~i', $t, $x)) {
                $t = (string) preg_replace('~\s' . $a . '\s*=\s*(?:"[^"]*"|\'[^\']*\'|[^\s>]+)~i', '', $t);
                $t = (string) preg_replace('~^<(\w+)~', '<$1 ' . $a . '=' . str_replace(['\\', '$'], ['\\\\', '\\$'], $x[1]), $t);
            }
        }
        return (string) preg_replace('~\sloading\s*=\s*(["\']?)lazy\1~i', '', $t);
    });
    $sub('~<\w+\b[^>]*?\sdata-(?:bg|background|background-image|lazy-background)\s*=\s*["\'](?:url\()?(["\']?)([^"\')]+)\1\)?["\'][^>]*>~i', function (array $m): string {
        $css = 'background-image:url(&quot;' . htmlspecialchars($m[2], ENT_QUOTES, 'UTF-8', false) . '&quot;);';
        return preg_match('~\sstyle\s*=\s*["\']~i', $m[0]) ? (string) preg_replace_callback('~(\sstyle\s*=\s*["\'])~i', fn($q) => $q[1] . $css, $m[0], 1) : substr($m[0], 0, -1) . ' style="' . $css . '">';
    });
    $sub('~(<(?:html|body)\b[^>]*?\sclass\s*=\s*["\'][^"\']*?)\bno-js\b~i', '$1js');
    $css = '.elementor-invisible,.wow,.lazyload,.lazyloading,.lazy,.reveal,.animate-on-scroll,.fade-in,.fade-up,.js-animate,.et_animated,.et-waypoint,.vc_animate_when_almost_visible,.wpb_animate_when_almost_visible,[data-aos],[data-animate],[data-sal],[data-w-id],[data-framer-appear-id]{opacity:1!important;visibility:visible!important;transform:none!important;animation:none!important;clip-path:none!important}'
        . 'img{opacity:1!important}'
        . '#preloader,.preloader,.page-loader,.site-loader,.loader-wrapper,#loader-wrapper,.pace,.elementor-popup-modal,[class*="cookie-consent"],[class*="cookie-notice"],[id*="cookie-notice"],[id*="cookie-law"],.cky-consent-container,.cmplz-cookiebanner,#onetrust-banner-sdk{display:none!important}'
        . 'html,body{overflow:hidden!important;opacity:1!important;visibility:visible!important}*{animation-play-state:paused!important;transition:none!important}';
    $head = '<meta charset="utf-8"><base href="' . htmlspecialchars($url, ENT_QUOTES, 'UTF-8', false) . '"><meta name="referrer" content="no-referrer">';
    $html = (string) preg_replace('~<meta\b[^>]*charset[^>]*>~i', '', $html);
    $at = preg_match('~<head\b[^>]*>~i', $html, $m, PREG_OFFSET_CAPTURE) ? $m[0][1] + strlen($m[0][0]) : 0;
    $html = ($at ? '' : '<!DOCTYPE html>') . substr($html, 0, $at) . $head . substr($html, $at);
    $end = stripos($html, '</head>');
    $style = '<style>' . $css . '</style>';
    return $end === false ? $html . $style : substr($html, 0, $end) . $style . substr($html, $end);
}

/** The saved homepage of an audit, closed off: no scripts, no forms, no access to this app, only styles and pictures. */
function audit_send_page(string $dir): void
{
    $raw = is_file($dir . '/page.html.gz') ? @gzdecode((string) file_get_contents($dir . '/page.html.gz')) : false;
    if (!is_string($raw)) {
        json_error(404, 'NO_PAGE', 'This audit has no saved homepage.');
    }
    while (ob_get_level() > 0) {
        ob_end_clean();
    }
    http_response_code(200);
    $web = audit_local_fetch() ? 'https: http:' : 'https:';
    header('Content-Type: text/html; charset=utf-8');
    header("Content-Security-Policy: sandbox; default-src 'none'; img-src $web data:; style-src $web 'unsafe-inline'; font-src $web data:; media-src 'none'; form-action 'none'; frame-ancestors 'self'");
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: no-referrer');
    header('X-Robots-Tag: noindex');
    header('Cache-Control: private, max-age=2592000, immutable');
    if (gzip_accepted()) {
        header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
        $raw = (string) file_get_contents($dir . '/page.html.gz');
    }
    header('Content-Length: ' . strlen($raw));
    echo $raw;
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
    if ($left() && !is_file($dir . '/page.html.gz') && !audit_save_page($dir, $url)) {
        @touch($dir . '/page.none'); // do not fetch it again for this audit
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
    $dir = audit_run_dir($siteId, $runId);
    if (count(audit_shots($dir)) >= count(AUDIT_SHOTS) || $host === '') {
        return false;
    }
    if (!is_file($dir . '/page.html.gz') && !is_file($dir . '/page.none')) {
        return true; // nothing to show in the meantime yet
    }
    if (google_api_key() === '' && (audit_shot_service_rest() || audit_shot_service('https://' . $host . '/', 'desktop') === '')) {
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
        return ['shots' => audit_shots_for($siteId, $dir), 'page' => is_file($dir . '/page.html.gz'), 'pending' => false];
    }
    $fp = @fopen(data_dir() . '/.lock-audit-shots-' . preg_replace('/[^a-z0-9_-]/i', '', $siteId), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        return ['shots' => audit_shots_for($siteId, $dir), 'page' => is_file($dir . '/page.html.gz'), 'pending' => true];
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
    return ['shots' => audit_shots_for($siteId, $dir), 'page' => is_file($dir . '/page.html.gz'), 'pending' => false];
}
