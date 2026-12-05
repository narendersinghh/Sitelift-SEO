<?php
/**
 * Sitelift API router.
 * All routes live under /api/*. Data is stored as JSON files outside the web root when possible.
 */

declare(strict_types=1);

ini_set('display_errors', '0');
error_reporting(E_ALL);
set_time_limit(300);

require __DIR__ . '/lib/core.php';
require __DIR__ . '/lib/google.php';
require __DIR__ . '/lib/serp.php';
require __DIR__ . '/lib/updater.php';
require __DIR__ . '/lib/state.php';
require __DIR__ . '/lib/cron_google.php';
require __DIR__ . '/lib/cron.php';

set_exception_handler(function (Throwable $e) {
    error_log('Sitelift: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    json_error(500, 'SERVER_ERROR', 'Something went wrong on the server. Please try again; if it keeps happening, check the PHP error log.');
});

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$pos = strpos($uriPath, '/api/');
$route = trim($pos === false ? '' : substr($uriPath, $pos + 5), '/');
$parts = $route === '' ? [] : explode('/', $route);

// CSRF protection: state-changing requests must be JSON (cannot be sent cross-site without CORS preflight).
$isMutation = in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true);
if ($isMutation && stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') === false) {
    json_error(415, 'JSON_REQUIRED', 'Requests must be sent as application/json.');
}

$r0 = $parts[0] ?? '';
$r1 = $parts[1] ?? '';
$r2 = $parts[2] ?? '';
$r3 = $parts[3] ?? '';

switch ($r0) {
    case '':
    case 'health':
        json_out([
            'status' => 'healthy',
            'version' => SITELIFT_VERSION,
            'php' => PHP_VERSION,
            'curl' => function_exists('curl_init'),
            'openssl' => function_exists('openssl_sign'),
            'storageWritable' => is_writable(data_dir()),
            'storageOutsideWebRoot' => strpos(data_dir(), dirname(__DIR__)) !== 0,
        ]);

    /* ------------------------------- Auth ------------------------------- */
    case 'auth':
        if ($r1 === 'status' && $method === 'GET') {
            $u = current_user();
            json_out(['setupRequired' => count(users()) === 0, 'user' => $u ? public_user($u) : null, 'version' => SITELIFT_VERSION]);
        }
        if ($r1 === 'setup' && $method === 'POST') {
            if (count(users()) > 0) {
                json_error(409, 'ALREADY_SETUP', 'An administrator already exists. Please sign in.');
            }
            $b = body();
            $name = trim((string) ($b['name'] ?? ''));
            $email = strtolower(trim((string) ($b['email'] ?? '')));
            $password = (string) ($b['password'] ?? '');
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                json_error(422, 'INVALID_EMAIL', 'Please enter a valid email address.');
            }
            if (strlen($password) < 8) {
                json_error(422, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
            }
            $user = [
                'id' => new_id('usr'),
                'name' => $name ?: explode('@', $email)[0],
                'email' => $email,
                'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
                'role' => 'admin',
                'status' => 'active',
                'title' => 'Administrator',
                'assignedWebsiteIds' => ['all'],
                'createdAt' => gmdate('c'),
                'lastLoginAt' => gmdate('c'),
            ];
            save_users([$user]);
            create_session($user, true);
            json_out(['success' => true, 'user' => public_user($user)]);
        }
        if ($r1 === 'login' && $method === 'POST') {
            $b = body();
            $email = strtolower(trim((string) ($b['email'] ?? '')));
            // Only failed attempts count: 20 per IP and 8 per account in 10 minutes.
            throttle('login-ip:' . client_ip(), 20, 600, false);
            throttle('login-email:' . sha1($email), 8, 600, false);
            $password = (string) ($b['password'] ?? '');
            $all = users();
            foreach ($all as $i => $u) {
                if (strtolower($u['email']) === $email && password_verify($password, $u['passwordHash'] ?? '')) {
                    if (($u['status'] ?? 'active') !== 'active') {
                        json_error(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated. Ask an administrator to re-activate it.');
                    }
                    $all[$i]['lastLoginAt'] = gmdate('c');
                    save_users($all);
                    create_session($all[$i], !empty($b['remember']));
                    json_out(['success' => true, 'user' => public_user($all[$i])]);
                }
            }
            throttle_hit('login-ip:' . client_ip());
            throttle_hit('login-email:' . sha1($email));
            json_error(401, 'INVALID_LOGIN', 'Incorrect email or password.');
        }
        if ($r1 === 'logout' && $method === 'POST') {
            destroy_session();
            json_out(['success' => true]);
        }
        if ($r1 === 'password' && $method === 'POST') {
            $me = require_user();
            $b = body();
            throttle('password:' . $me['id'], 8, 600);
            if (!password_verify((string) ($b['currentPassword'] ?? ''), $me['passwordHash'])) {
                json_error(422, 'WRONG_PASSWORD', 'Your current password is incorrect.');
            }
            if (strlen((string) ($b['newPassword'] ?? '')) < 8) {
                json_error(422, 'WEAK_PASSWORD', 'New password must be at least 8 characters.');
            }
            $all = users();
            foreach ($all as $i => $u) {
                if ($u['id'] === $me['id']) {
                    $all[$i]['passwordHash'] = password_hash((string) $b['newPassword'], PASSWORD_DEFAULT);
                }
            }
            save_users($all);
            revoke_user_sessions($me['id'], true);
            json_out(['success' => true]);
        }
        break;

    /* ------------------------------- Users ------------------------------ */
    case 'users':
        $me = require_user();
        $all = users();
        // Only administrators with access to every project manage accounts; others may only edit their own profile.
        if ($method !== 'GET' && !is_full_admin($me) && !($method === 'PATCH' && $r1 === $me['id'])) {
            json_error(403, 'FORBIDDEN', 'Only administrators with access to all projects can manage users.');
        }
        if ($r1 === '' && $method === 'GET') {
            json_out(['users' => array_map('public_user', $all)]);
        }
        if ($r1 === '' && $method === 'POST') {
            $b = body();
            $email = strtolower(trim((string) ($b['email'] ?? '')));
            if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                json_error(422, 'INVALID_EMAIL', 'Please enter a valid email address.');
            }
            foreach ($all as $u) {
                if (strtolower($u['email']) === $email) {
                    json_error(409, 'EMAIL_TAKEN', 'A user with this email already exists.');
                }
            }
            $password = (string) ($b['password'] ?? '');
            if (strlen($password) < 8) {
                json_error(422, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
            }
            $user = [
                'id' => new_id('usr'),
                'name' => trim((string) ($b['name'] ?? '')) ?: explode('@', $email)[0],
                'email' => $email,
                'passwordHash' => password_hash($password, PASSWORD_DEFAULT),
                'role' => 'admin',
                'status' => ($b['status'] ?? 'active') === 'inactive' ? 'inactive' : 'active',
                'title' => (string) ($b['title'] ?? ''),
                'phone' => (string) ($b['phone'] ?? ''),
                'assignedWebsiteIds' => is_array($b['assignedWebsiteIds'] ?? null) && $b['assignedWebsiteIds'] ? array_values($b['assignedWebsiteIds']) : ['all'],
                'createdAt' => gmdate('c'),
                'lastLoginAt' => null,
            ];
            $all[] = $user;
            save_users($all);
            json_out(['success' => true, 'user' => public_user($user)]);
        }
        if ($r1 !== '') {
            $idx = null;
            foreach ($all as $i => $u) {
                if ($u['id'] === $r1) {
                    $idx = $i;
                }
            }
            if ($idx === null) {
                json_error(404, 'NOT_FOUND', 'User not found.');
            }
            if ($method === 'PATCH') {
                $b = body();
                foreach (['name', 'title', 'phone'] as $f) {
                    if (isset($b[$f])) {
                        $all[$idx][$f] = trim((string) $b[$f]);
                    }
                }
                if (isset($b['email'])) {
                    $email = strtolower(trim((string) $b['email']));
                    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
                        json_error(422, 'INVALID_EMAIL', 'Please enter a valid email address.');
                    }
                    foreach ($all as $j => $u) {
                        if ($j !== $idx && strtolower($u['email']) === $email) {
                            json_error(409, 'EMAIL_TAKEN', 'A user with this email already exists.');
                        }
                    }
                    $all[$idx]['email'] = $email;
                }
                if (isset($b['status']) && is_full_admin($me)) {
                    if ($all[$idx]['id'] === $me['id'] && $b['status'] !== 'active') {
                        json_error(422, 'SELF_DEACTIVATE', 'You cannot deactivate your own account.');
                    }
                    $all[$idx]['status'] = $b['status'] === 'inactive' ? 'inactive' : 'active';
                }
                if (isset($b['assignedWebsiteIds']) && is_array($b['assignedWebsiteIds']) && is_full_admin($me)) {
                    $all[$idx]['assignedWebsiteIds'] = $b['assignedWebsiteIds'] ?: ['all'];
                }
                if (!empty($b['password'])) {
                    if (strlen((string) $b['password']) < 8) {
                        json_error(422, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
                    }
                    $all[$idx]['passwordHash'] = password_hash((string) $b['password'], PASSWORD_DEFAULT);
                }
                save_users($all);
                if (!empty($b['password']) || $all[$idx]['status'] !== 'active') {
                    revoke_user_sessions($all[$idx]['id'], $all[$idx]['id'] === $me['id']);
                }
                json_out(['success' => true, 'user' => public_user($all[$idx])]);
            }
            if ($method === 'DELETE') {
                if ($all[$idx]['id'] === $me['id']) {
                    json_error(422, 'SELF_DELETE', 'You cannot delete your own account.');
                }
                array_splice($all, $idx, 1);
                save_users($all);
                json_out(['success' => true]);
            }
        }
        break;

    /* ------------------------------- State ------------------------------ */
    case 'state':
        state_route($r1, $method);
        break;

    /* ------------------------------ Google ------------------------------ */
    case 'google':
        // The OAuth callback is reached by a browser redirect; it is authorised by the session cookie + state.
        if ($r1 === 'oauth' && $r2 === 'callback') {
            oauth_callback();
        }
        $me = require_user();
        // Changing the workspace's Google credentials is reserved for full administrators.
        if ($method !== 'GET' && in_array($r1, ['mode', 'service-account', 'oauth'], true)) {
            require_full_admin();
        }
        // Project context: a project with its own Google connection uses it for properties, tests and syncs.
        $siteCtx = $_GET['websiteId'] ?? ($method === 'POST' ? (body()['websiteId'] ?? '') : '');
        $siteCtx = is_scalar($siteCtx) ? (string) $siteCtx : '#invalid';
        if ($r1 === 'site') {
            $siteCtx = $r2;
        }
        if ($siteCtx !== '') {
            if (!preg_match('/^[A-Za-z0-9_.:-]{1,80}$/', $siteCtx) || !state_allowed($siteCtx, user_scope($me))) {
                json_error(403, 'FORBIDDEN', 'You do not have access to this project.');
            }
            google_use_site($siteCtx);
        }

        if ($r1 === 'status' && $method === 'GET') {
            $st = google_public_status();
            $scope = user_scope($me);
            $st['projects'] = (object) [];
            foreach (array_keys(google_sites()['sites']) as $sid) {
                if (state_allowed((string) $sid, $scope)) {
                    $st['projects']->{$sid} = google_site_public((string) $sid);
                }
            }
            json_out($st);
        }
        if ($r1 === 'site') {
            if (!isset(state_site_ids()[$siteCtx])) {
                json_error(404, 'NO_PROJECT', 'This project no longer exists.');
            }
            if ($r3 === '' && $method === 'GET') {
                json_out(google_site_public($siteCtx));
            }
            if ($r3 === '' && $method === 'DELETE') {
                with_lock('google-sites', function () use ($siteCtx) {
                    $all = google_sites();
                    unset($all['sites'][$siteCtx]);
                    save_google_sites($all);
                });
                json_out(google_site_public($siteCtx));
            }
            if ($r3 === 'service-account' && $method === 'POST') {
                $sa = parse_service_account(body()['json'] ?? '');
                if (is_string($sa)) {
                    json_error(422, 'INVALID_KEY', $sa);
                }
                try {
                    service_account_token($sa);
                } catch (Throwable $e) {
                    json_error(422, 'KEY_REJECTED', 'Google rejected this key: ' . $e->getMessage());
                }
                $sa['_savedAt'] = gmdate('c');
                with_lock('google-sites', function () use ($siteCtx, $sa) {
                    $all = google_sites();
                    $all['sites'][$siteCtx] = ['mode' => 'service_account', 'serviceAccount' => $sa, 'tokenCache' => []];
                    save_google_sites($all);
                });
                json_out(google_site_public($siteCtx));
            }
            if ($r3 === 'oauth-start' && $method === 'GET') {
                $w = google_config()['oauth'];
                if (empty($w['clientId']) || empty($w['clientSecret'])) {
                    json_error(422, 'MISSING_CLIENT', 'An administrator must add the OAuth Client ID and Secret in Settings → Google Connection first.');
                }
                $state = bin2hex(random_bytes(16));
                with_lock('google-sites', function () use ($siteCtx, $state, $me) {
                    $all = google_sites();
                    $all['pending'] = array_filter($all['pending'], fn($p) => ($p[1] ?? 0) > time());
                    $all['pending'][$state] = [$siteCtx, time() + 900, $me['id'] ?? ''];
                    save_google_sites($all);
                });
                header('Location: https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query([
                    'client_id' => $w['clientId'],
                    'redirect_uri' => oauth_redirect_uri(),
                    'response_type' => 'code',
                    'scope' => implode(' ', array_merge(GOOGLE_SCOPES, ['openid', 'email'])),
                    'access_type' => 'offline',
                    'prompt' => 'consent select_account',
                    'state' => $state,
                ]), true, 302);
                exit;
            }
            json_error(404, 'NOT_FOUND', 'Unknown project connection action.');
        }
        if ($r1 === 'mode' && $method === 'POST') {
            $cfg = google_config();
            $cfg['mode'] = (body()['mode'] ?? '') === 'oauth' ? 'oauth' : 'service_account';
            $cfg['tokenCache'] = [];
            save_google_config($cfg);
            json_out(google_public_status());
        }
        if ($r1 === 'service-account') {
            $cfg = google_config();
            if ($method === 'DELETE') {
                $cfg['serviceAccount'] = null;
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                json_out(google_public_status());
            }
            if ($method === 'POST') {
                $sa = parse_service_account(body()['json'] ?? '');
                if (is_string($sa)) {
                    json_error(422, 'INVALID_KEY', $sa);
                }
                try {
                    service_account_token($sa);
                } catch (Throwable $e) {
                    json_error(422, 'KEY_REJECTED', 'Google rejected this key: ' . $e->getMessage());
                }
                $sa['_savedAt'] = gmdate('c');
                $cfg['serviceAccount'] = $sa;
                $cfg['mode'] = 'service_account';
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                json_out(google_public_status());
            }
        }
        if ($r1 === 'oauth') {
            $cfg = google_config();
            if ($r2 === 'config' && $method === 'POST') {
                $b = body();
                $clientId = trim((string) ($b['clientId'] ?? ''));
                $secret = trim((string) ($b['clientSecret'] ?? ''));
                if (!preg_match('/\.apps\.googleusercontent\.com$/', $clientId)) {
                    json_error(422, 'INVALID_CLIENT_ID', 'The Client ID should end with ".apps.googleusercontent.com".');
                }
                if ($secret === '' && empty($cfg['oauth']['clientSecret'])) {
                    json_error(422, 'MISSING_SECRET', 'Please paste the Client Secret.');
                }
                if (($cfg['oauth']['clientId'] ?? '') !== $clientId) {
                    unset($cfg['oauth']['refreshToken'], $cfg['oauth']['email'], $cfg['oauth']['connectedAt']);
                }
                $cfg['oauth']['clientId'] = $clientId;
                if ($secret !== '') {
                    $cfg['oauth']['clientSecret'] = $secret;
                }
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                json_out(google_public_status());
            }
            if ($r2 === 'start' && $method === 'GET') {
                if (empty($cfg['oauth']['clientId']) || empty($cfg['oauth']['clientSecret'])) {
                    json_error(422, 'MISSING_CLIENT', 'Save your OAuth Client ID and Secret first.');
                }
                $state = bin2hex(random_bytes(16));
                $cfg['oauth']['pendingState'] = $state;
                save_google_config($cfg);
                $url = 'https://accounts.google.com/o/oauth2/v2/auth?' . http_build_query([
                    'client_id' => $cfg['oauth']['clientId'],
                    'redirect_uri' => oauth_redirect_uri(),
                    'response_type' => 'code',
                    'scope' => implode(' ', array_merge(GOOGLE_SCOPES, ['openid', 'email'])),
                    'access_type' => 'offline',
                    'prompt' => 'consent',
                    'include_granted_scopes' => 'true',
                    'state' => $state,
                ]);
                header('Location: ' . $url, true, 302);
                exit;
            }
            if ($r2 === '' && $method === 'DELETE') {
                unset($cfg['oauth']['refreshToken'], $cfg['oauth']['email'], $cfg['oauth']['connectedAt']);
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                json_out(google_public_status());
            }
        }
        if ($r1 === 'properties' && $method === 'GET') {
            try {
                google_access_token();
            } catch (Throwable $e) {
                json_error(400, 'NOT_CONNECTED', $e->getMessage());
            }
            // Property lists change rarely: cache them for 15 minutes per Google identity (Refresh list bypasses it).
            $cacheKey = sha1(google_effective_identity());
            $cache = read_json('google-cache.json', []);
            $hit = $cache['props'][$cacheKey] ?? null;
            if (empty($_GET['refresh']) && $hit && ($hit['at'] ?? 0) > time() - 900) {
                [$gsc, $ga4] = [$hit['gsc'], $hit['ga4']];
            } else {
                $gsc = gsc_sites();
                $ga4 = ga4_properties();
                if (empty($gsc['error']) && empty($ga4['error'])) {
                    $cache['props'] = array_filter((array) ($cache['props'] ?? []), fn($c) => ($c['at'] ?? 0) > time() - 900);
                    $cache['props'][$cacheKey] = ['at' => time(), 'gsc' => $gsc, 'ga4' => $ga4];
                    write_json('google-cache.json', $cache);
                }
            }
            $domain = strtolower(preg_replace('#^(https?://)?(www\.)?#', '', trim((string) ($_GET['domain'] ?? ''))));
            $domain = rtrim(explode('/', $domain)[0], '.');
            $suggest = ['gscSiteUrl' => null, 'ga4PropertyId' => null];
            if ($domain !== '') {
                $best = null;
                foreach (($gsc['sites'] ?? []) as $s) {
                    $u = strtolower($s['siteUrl']);
                    $host = strpos($u, 'sc-domain:') === 0 ? substr($u, 10) : preg_replace('#^www\.#', '', (string) parse_url($u, PHP_URL_HOST));
                    if ($host === $domain) {
                        // Prefer domain properties, then https URL-prefix.
                        $score = strpos($u, 'sc-domain:') === 0 ? 3 : (strpos($u, 'https://') === 0 ? 2 : 1);
                        if (!$best || $score > $best[0]) {
                            $best = [$score, $s['siteUrl']];
                        }
                    }
                }
                $suggest['gscSiteUrl'] = $best[1] ?? null;
                $props = $ga4['properties'] ?? [];
                $root = explode('.', $domain)[0];
                foreach ($props as $p) {
                    $dn = strtolower($p['displayName'] . ' ' . $p['account']);
                    if (strpos($dn, $domain) !== false) {
                        $suggest['ga4PropertyId'] = $p['propertyId'];
                        break;
                    }
                }
                if (!$suggest['ga4PropertyId'] && empty($_GET['nomatch'])) {
                    $suggest['ga4PropertyId'] = ga4_match_by_stream($props, $domain);
                }
                if (!$suggest['ga4PropertyId'] && strlen($root) > 3) {
                    foreach ($props as $p) {
                        if (strpos(strtolower($p['displayName']), $root) !== false) {
                            $suggest['ga4PropertyId'] = $p['propertyId'];
                            break;
                        }
                    }
                }
            }
            $siteConn = google_site_entry();
            $ident = $siteConn ? google_site_public($siteCtx)['identity'] : google_public_status()['identity'];
            json_out(['identity' => $ident, 'projectConnection' => (bool) $siteConn, 'gsc' => $gsc, 'ga4' => $ga4, 'suggested' => $suggest]);
        }
        if ($r1 === 'test' && $method === 'POST') {
            $b = body();
            try {
                google_access_token();
            } catch (Throwable $e) {
                json_error(400, 'NOT_CONNECTED', $e->getMessage());
            }
            if (($b['type'] ?? '') === 'gsc') {
                $site = trim((string) ($b['siteUrl'] ?? ''));
                if ($site === '') {
                    json_error(422, 'MISSING_SITE', 'Choose a Search Console property first.');
                }
                [$status, $json] = gsc_query($site, ['startDate' => gmdate('Y-m-d', strtotime('-30 days')), 'endDate' => gmdate('Y-m-d'), 'rowLimit' => 1]);
                if ($status !== 200) {
                    json_out(['success' => false] + google_error($status, $json, 'Google Search Console API'), 200);
                }
                json_out(['success' => true, 'message' => "Connected to Search Console property {$site}."]);
            }
            if (($b['type'] ?? '') === 'ga4') {
                $pid = clean_property_id((string) ($b['propertyId'] ?? ''));
                if (preg_match('/^G-/i', $pid)) {
                    json_error(422, 'MEASUREMENT_ID', "\"{$pid}\" is a Measurement ID. Sitelift needs the numeric Property ID (GA4 → Admin → Property details), or just pick the property from the list.");
                }
                if (!preg_match('/^\d+$/', $pid)) {
                    json_error(422, 'INVALID_PROPERTY', 'Enter the numeric GA4 Property ID (for example 345678901) or pick it from the list.');
                }
                [$status, $json] = ga4_run_report($pid, ['dateRanges' => [['startDate' => '7daysAgo', 'endDate' => 'today']], 'metrics' => [['name' => 'sessions']], 'limit' => 1]);
                if ($status !== 200) {
                    json_out(['success' => false] + google_error($status, $json, 'Google Analytics Data API'), 200);
                }
                $sessions = (int) ($json['rows'][0]['metricValues'][0]['value'] ?? 0);
                json_out(['success' => true, 'propertyId' => $pid, 'message' => "Connected to GA4 property {$pid} ({$sessions} sessions in the last 7 days)."]);
            }
            json_error(422, 'BAD_TYPE', 'type must be "gsc" or "ga4".');
        }
        if ($r1 === 'fetch' && $method === 'POST') {
            google_fetch(body());
        }
        if ($r1 === 'extras' && $method === 'POST') {
            google_extras(body());
        }
        break;

    /* ---------------------------- Scheduler ---------------------------- */
    case 'cron':
        cron_route($r1, $method);
        break;

    /* ----------------------------- Updates ----------------------------- */
    case 'updates':
        updates_route($r1, $r2, $method);
        break;

    /* ------------------------------- SERP ------------------------------- */
    case 'serp':
        require_user();
        if ($r1 === 'test-connection' && $method === 'POST') {
            serp_test(body());
        }
        if ($r1 === 'rank' && $method === 'POST') {
            throttle('serp:' . (current_user()['id'] ?? ''), 600, 3600);
            serp_rank(body());
        }
        break;
}

json_error(404, 'NOT_FOUND', 'Unknown API endpoint: ' . $method . ' /api/' . $route);

/* ========================================================================== */

function oauth_callback(): void
{
    $cfg = google_config();
    $ok = false;
    $message = '';
    $back = base_url() . '/#/settings';
    $state = (string) ($_GET['state'] ?? '');
    $pending = $state !== '' ? (google_sites()['pending'][$state] ?? null) : null;
    if ($pending) {
        $back = base_url() . '/#/connections';
    }
    try {
        if ($pending) {
            oauth_callback_project($cfg, $state, $pending);
            $ok = true;
            $message = 'Google account ' . (google_site_public($pending[0])['identity'] ?: '') . ' connected to this project.';
        } else {
        if (!current_user()) {
            throw new RuntimeException('Your Sitelift session expired. Sign in and try again.');
        }
        if (!empty($_GET['error'])) {
            throw new RuntimeException('Google returned: ' . $_GET['error']);
        }
        $state = (string) ($_GET['state'] ?? '');
        if ($state === '' || !hash_equals((string) ($cfg['oauth']['pendingState'] ?? ''), $state)) {
            throw new RuntimeException('The sign-in request expired. Please click "Sign in with Google" again.');
        }
        [$status, $json] = http_request('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
            'code' => (string) ($_GET['code'] ?? ''),
            'client_id' => $cfg['oauth']['clientId'],
            'client_secret' => $cfg['oauth']['clientSecret'],
            'redirect_uri' => oauth_redirect_uri(),
            'grant_type' => 'authorization_code',
        ]), 30);
        if ($status !== 200 || empty($json['access_token'])) {
            throw new RuntimeException($json['error_description'] ?? ($json['error'] ?? 'Token exchange failed.'));
        }
        $refresh = $json['refresh_token'] ?? ($cfg['oauth']['refreshToken'] ?? '');
        if (!$refresh) {
            throw new RuntimeException('Google did not return a refresh token. Remove Sitelift from https://myaccount.google.com/permissions and sign in again.');
        }
        $email = '';
        [$us, $uj] = http_request('GET', 'https://openidconnect.googleapis.com/v1/userinfo', ['Authorization' => 'Bearer ' . $json['access_token']], null, 15);
        if ($us === 200) {
            $email = (string) ($uj['email'] ?? '');
        }
        unset($cfg['oauth']['pendingState']);
        $cfg['oauth']['refreshToken'] = $refresh;
        $cfg['oauth']['email'] = $email;
        $cfg['oauth']['connectedAt'] = gmdate('c');
        $cfg['mode'] = 'oauth';
        $cfg['tokenCache'] = ['identity' => 'oauth:' . $cfg['oauth']['clientId'], 'token' => $json['access_token'], 'exp' => time() + (int) ($json['expires_in'] ?? 3600) - 120];
        save_google_config($cfg);
        $ok = true;
        $message = 'Google account ' . ($email ?: '') . ' connected.';
        }
    } catch (Throwable $e) {
        $message = $e->getMessage();
    }
    header('Content-Type: text/html; charset=utf-8');
    $title = $ok ? 'Google connected' : 'Google sign-in failed';
    $color = $ok ? '#16a34a' : '#dc2626';
    $payload = json_encode(['type' => 'SITELIFT_GOOGLE_OAUTH', 'ok' => $ok, 'message' => $message]);
    $msg = htmlspecialchars($message, ENT_QUOTES);
    $backEsc = htmlspecialchars($back, ENT_QUOTES);
    echo "<!doctype html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>{$title}</title>"
        . "<style>body{font-family:Inter,system-ui,sans-serif;background:#f4f6fb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px}"
        . ".c{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:32px;max-width:420px;text-align:center}h1{font-size:20px;color:{$color};margin:0 0 8px}p{color:#475569;font-size:14px;line-height:1.5}a{color:#101ec5;font-weight:600}</style></head>"
        . "<body><div class='c'><h1>{$title}</h1><p>{$msg}</p><p><a href='{$backEsc}'>Return to Sitelift</a></p></div>"
        . "<script>try{if(window.opener){window.opener.postMessage({$payload},location.origin);setTimeout(function(){window.close()},1200)}else{setTimeout(function(){location.href='{$backEsc}'},2000)}}catch(e){}</script></body></html>";
    exit;
}

/**
 * Fetch GSC + GA4 data for one website and return compact rows.
 * GSC rows: [date, query, page, clicks, impressions, ctr, position]
 * GSC pages: [page, clicks, impressions, ctr, position]
 * GA4 rows: [date, pagePath, channelGroup, sessions, users, engagedSessions, engagementRate, keyEvents]
 */
function google_fetch(array $b): void
{
    try {
        google_access_token();
    } catch (Throwable $e) {
        json_error(400, 'NOT_CONNECTED', $e->getMessage());
    }
    $days = max(7, min(480, (int) ($b['days'] ?? 90)));
    $end = gmdate('Y-m-d', strtotime('-1 day'));
    $start = gmdate('Y-m-d', strtotime("-{$days} days"));
    $out = ['startDate' => $start, 'endDate' => $end];

    $site = trim((string) ($b['siteUrl'] ?? ''));
    if ($site !== '') {
        $rows = [];
        $err = null;
        for ($startRow = 0; $startRow < 50000; $startRow += 25000) {
            [$status, $json] = gsc_query($site, [
                'startDate' => $start, 'endDate' => $end,
                'dimensions' => ['date', 'query', 'page'],
                'rowLimit' => 25000, 'startRow' => $startRow, 'dataState' => 'all',
            ]);
            if ($status !== 200) {
                $err = google_error($status, $json, 'Google Search Console API');
                break;
            }
            foreach (($json['rows'] ?? []) as $r) {
                $rows[] = [$r['keys'][0], $r['keys'][1], $r['keys'][2], (int) $r['clicks'], (int) $r['impressions'], round((float) $r['ctr'], 4), round((float) $r['position'], 1)];
            }
            if (count($json['rows'] ?? []) < 25000) {
                break;
            }
        }
        $pages = [];
        if (!$err) {
            [$status, $json] = gsc_query($site, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['page'], 'rowLimit' => 25000, 'dataState' => 'all']);
            if ($status === 200) {
                foreach (($json['rows'] ?? []) as $r) {
                    $pages[] = [$r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], round((float) $r['ctr'], 4), round((float) $r['position'], 1)];
                }
            }
        }
        $out['gsc'] = $err ? ['error' => $err] : ['rows' => $rows, 'pages' => $pages];
    }

    $pid = clean_property_id((string) ($b['propertyId'] ?? ''));
    if ($pid !== '') {
        $metricSets = [['sessions', 'totalUsers', 'engagedSessions', 'engagementRate', 'keyEvents'], ['sessions', 'totalUsers', 'engagedSessions', 'engagementRate', 'conversions']];
        $rows = [];
        $err = null;
        foreach ($metricSets as $metrics) {
            $rows = [];
            $err = null;
            for ($offset = 0; $offset < 100000; $offset += 50000) {
                [$status, $json] = ga4_run_report($pid, [
                    'dateRanges' => [['startDate' => $start, 'endDate' => $end]],
                    'dimensions' => [['name' => 'date'], ['name' => 'pagePath'], ['name' => 'sessionDefaultChannelGroup']],
                    'metrics' => array_map(fn($m) => ['name' => $m], $metrics),
                    'limit' => 50000, 'offset' => $offset,
                ]);
                if ($status !== 200) {
                    $err = google_error($status, $json, 'Google Analytics Data API');
                    break;
                }
                foreach (($json['rows'] ?? []) as $r) {
                    $d = $r['dimensionValues'];
                    $m = $r['metricValues'];
                    $date = $d[0]['value'];
                    $rows[] = [substr($date, 0, 4) . '-' . substr($date, 4, 2) . '-' . substr($date, 6, 2), $d[1]['value'], $d[2]['value'], (int) $m[0]['value'], (int) $m[1]['value'], (int) $m[2]['value'], round((float) $m[3]['value'], 4), (float) $m[4]['value']];
                }
                if (($json['rowCount'] ?? 0) <= $offset + 50000) {
                    break;
                }
            }
            if (!$err || stripos($err['message'], 'keyEvents') === false) {
                break;
            }
        }
        $out['ga4'] = $err ? ['error' => $err] : ['rows' => $rows];
    }
    json_out($out);
}

/**
 * AI & search visibility data that the main sync does not cover.
 * aiReferrals.rows: [date, sessionSource, landingPage, sessions, engagedSessions, keyEvents]   (GA4)
 * searchTypes[type]: [date, clicks, impressions, position|null]   (Search Console, type = discover, googleNews, news, image, video, webMultimodal)
 * branded.rows: [date, 'BRANDED'|'NON_BRANDED', clicks, impressions, position]   (Search Console brandedClassification)
 * The Search Console queries and the first GA4 query run in parallel.
 */
function google_extras(array $b): void
{
    foreach (['siteUrl', 'propertyId'] as $k) {
        if (isset($b[$k]) && !is_string($b[$k])) {
            json_error(422, 'BAD_REQUEST', "{$k} must be a string.");
        }
    }
    if (isset($b['days']) && !is_numeric($b['days'])) {
        json_error(422, 'BAD_REQUEST', 'days must be a number.');
    }
    $site = trim((string) ($b['siteUrl'] ?? ''));
    $pid = clean_property_id((string) ($b['propertyId'] ?? ''));
    if ($site === '' && $pid === '') {
        json_error(422, 'MISSING_SOURCE', 'Choose a Search Console property and/or GA4 property for this website first.');
    }
    if (strlen($site) > 300) {
        json_error(422, 'BAD_REQUEST', 'siteUrl is too long.');
    }
    try {
        google_access_token();
    } catch (Throwable $e) {
        json_error(400, 'NOT_CONNECTED', $e->getMessage());
    }
    $days = max(7, min(480, (int) ($b['days'] ?? 90)));
    $end = gmdate('Y-m-d', strtotime('-1 day'));
    $start = gmdate('Y-m-d', strtotime("-{$days} days"));
    $out = ['startDate' => $start, 'endDate' => $end];

    $types = ['discover', 'googleNews', 'news', 'image', 'video', 'webMultimodal'];
    $reqs = [];
    if ($site !== '') {
        $url = gsc_query_url($site);
        foreach ($types as $t) {
            $reqs['type:' . $t] = ['POST', $url, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date'], 'type' => $t, 'dataState' => 'all', 'rowLimit' => 25000], 120];
        }
        $reqs['branded'] = ['POST', $url, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date', 'brandedClassification'], 'type' => 'web', 'dataState' => 'all', 'rowLimit' => 25000], 120];
    }

    // GA4: AI Assistant channel OR ai-assistant medium OR a known AI referrer domain (sessionSource).
    $aiRegex = '^(chatgpt\.com|chat\.openai\.com|openai\.com|perplexity\.ai|www\.perplexity\.ai|gemini\.google\.com|bard\.google\.com|copilot\.microsoft\.com|copilot\.cloud\.microsoft|claude\.ai|chat\.deepseek\.com|deepseek\.com|grok\.com|x\.ai|meta\.ai|chat\.mistral\.ai|you\.com|phind\.com|poe\.com)$';
    $ga4Valid = $pid !== '' && preg_match('/^\d+$/', $pid);
    $clauses = [
        'sessionDefaultChannelGroup' => ['EXACT', 'AI Assistant'],
        'sessionMedium' => ['EXACT', 'ai-assistant'],
        'sessionSource' => ['FULL_REGEXP', $aiRegex],
    ];
    $metricSets = [['sessions', 'engagedSessions', 'keyEvents'], ['sessions', 'engagedSessions', 'conversions']];
    $ms = 0;
    $ga4Req = function () use (&$clauses, &$ms, $metricSets, $start, $end, $pid): array {
        $expr = [];
        foreach ($clauses as $field => [$match, $value]) {
            $expr[] = ['filter' => ['fieldName' => $field, 'stringFilter' => ['matchType' => $match, 'value' => $value]]];
        }
        return ['POST', ga4_report_url($pid), [
            'dateRanges' => [['startDate' => $start, 'endDate' => $end]],
            'dimensions' => [['name' => 'date'], ['name' => 'sessionSource'], ['name' => 'landingPage']],
            'metrics' => array_map(fn($m) => ['name' => $m], $metricSets[$ms]),
            'dimensionFilter' => ['orGroup' => ['expressions' => $expr]],
            'orderBys' => [['dimension' => ['dimensionName' => 'date'], 'desc' => true]],
            'limit' => 25000,
        ], 120];
    };
    if ($ga4Valid) {
        $reqs['ga4'] = $ga4Req();
    }

    $res = google_api_multi($reqs);

    if ($pid !== '') {
        if (!$ga4Valid) {
            $out['aiReferrals'] = ['error' => ['message' => preg_match('/^G-/i', $pid) ? "\"{$pid}\" is a Measurement ID, not the numeric GA4 Property ID." : 'The GA4 Property ID must be numeric.', 'actionUrl' => null, 'reason' => null, 'status' => 422]];
        } else {
            [$status, $json] = $res['ga4'];
            for ($attempt = 0; $status === 400 && $attempt < 4; $attempt++) {
                $msg = (string) (is_array($json['error'] ?? null) ? ($json['error']['message'] ?? '') : ($json['error'] ?? ''));
                if ($ms === 0 && stripos($msg, 'keyEvents') !== false) {
                    $ms = 1;
                } else {
                    $drop = null;
                    foreach ($clauses as $field => [, $value]) {
                        if (stripos($msg, $field) !== false || stripos($msg, $value) !== false) {
                            $drop = $field;
                            break;
                        }
                    }
                    if ($drop === null || count($clauses) < 2) {
                        break;
                    }
                    unset($clauses[$drop]);
                }
                [$m, $u, $body, $t] = $ga4Req();
                [$status, $json] = google_api($m, $u, $body, $t);
            }
            if ($status !== 200) {
                $out['aiReferrals'] = ['error' => google_error($status, $json, 'Google Analytics Data API')];
            } else {
                $rows = [];
                foreach (($json['rows'] ?? []) as $r) {
                    $d = $r['dimensionValues'];
                    $mv = $r['metricValues'];
                    $date = $d[0]['value'];
                    $rows[] = [substr($date, 0, 4) . '-' . substr($date, 4, 2) . '-' . substr($date, 6, 2), $d[1]['value'], $d[2]['value'], (int) $mv[0]['value'], (int) $mv[1]['value'], round((float) $mv[2]['value'], 2)];
                }
                $out['aiReferrals'] = ['rows' => $rows];
            }
        }
    }

    if ($site !== '') {
        $out['searchTypes'] = [];
        $typeErrors = [];
        foreach ($types as $t) {
            [$status, $json] = $res['type:' . $t];
            if ($status === 400) {
                continue; // search type not supported for this property / API version
            }
            if ($status !== 200) {
                $typeErrors[] = ['type' => $t] + google_error($status, $json, 'Google Search Console API');
                continue;
            }
            $noPos = in_array($t, ['discover', 'googleNews'], true);
            $list = [];
            foreach (($json['rows'] ?? []) as $r) {
                $list[] = [$r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], $noPos || !isset($r['position']) ? null : round((float) $r['position'], 1)];
            }
            $out['searchTypes'][$t] = $list;
        }
        if ($typeErrors) {
            $out['searchTypesErrors'] = $typeErrors;
        }
        $out['searchTypes'] = (object) $out['searchTypes'];

        [$status, $json] = $res['branded'];
        if ($status === 400) {
            $out['branded'] = ['eligible' => false, 'rows' => []];
        } elseif ($status !== 200) {
            $out['branded'] = ['error' => google_error($status, $json, 'Google Search Console API')];
        } else {
            $rows = [];
            foreach (($json['rows'] ?? []) as $r) {
                $cls = strtoupper((string) ($r['keys'][1] ?? ''));
                if ($cls !== 'BRANDED' && $cls !== 'NON_BRANDED') {
                    continue;
                }
                $rows[] = [$r['keys'][0], $cls, (int) $r['clicks'], (int) $r['impressions'], round((float) ($r['position'] ?? 0), 1)];
            }
            $out['branded'] = ['eligible' => (bool) $rows, 'rows' => $rows];
        }
    }
    json_out($out);
}

/** Finish a project-level Google sign-in: store the refresh token on that project only. */
function oauth_callback_project(array $cfg, string $state, array $pending): void
{
    [$siteId, $exp, $uid] = $pending + [null, 0, ''];
    with_lock('google-sites', function () use ($state) {
        $all = google_sites();
        unset($all['pending'][$state]);
        save_google_sites($all);
    });
    $me = current_user();
    if (!$me) {
        throw new RuntimeException('Your Sitelift session expired. Sign in and try again.');
    }
    if ($exp < time() || !hash_equals((string) $uid, (string) ($me['id'] ?? ''))) {
        throw new RuntimeException('The sign-in request expired. Please click "Sign in with Google" again.');
    }
    if (!empty($_GET['error'])) {
        throw new RuntimeException('Google returned: ' . $_GET['error']);
    }
    [$status, $json] = http_request('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
        'code' => (string) ($_GET['code'] ?? ''),
        'client_id' => $cfg['oauth']['clientId'] ?? '',
        'client_secret' => $cfg['oauth']['clientSecret'] ?? '',
        'redirect_uri' => oauth_redirect_uri(),
        'grant_type' => 'authorization_code',
    ]), 30);
    if ($status !== 200 || empty($json['access_token'])) {
        throw new RuntimeException($json['error_description'] ?? ($json['error'] ?? 'Token exchange failed.'));
    }
    if (empty($json['refresh_token'])) {
        throw new RuntimeException('Google did not return a refresh token. Remove Sitelift from https://myaccount.google.com/permissions and sign in again.');
    }
    $email = '';
    [$us, $uj] = http_request('GET', 'https://openidconnect.googleapis.com/v1/userinfo', ['Authorization' => 'Bearer ' . $json['access_token']], null, 15);
    if ($us === 200) {
        $email = (string) ($uj['email'] ?? '');
    }
    $entry = [
        'mode' => 'oauth',
        'oauth' => ['refreshToken' => $json['refresh_token'], 'email' => $email, 'connectedAt' => gmdate('c')],
        'tokenCache' => ['identity' => 'oauth:' . ($cfg['oauth']['clientId'] ?? '') . ':' . $email, 'token' => $json['access_token'], 'exp' => time() + (int) ($json['expires_in'] ?? 3600) - 120],
    ];
    with_lock('google-sites', function () use ($siteId, $entry) {
        $all = google_sites();
        $all['sites'][$siteId] = $entry;
        save_google_sites($all);
    });
}
