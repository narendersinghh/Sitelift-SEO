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
require __DIR__ . '/lib/state.php';

/**
 * The Google, scheduler, updater and research-module libraries (most of the PHP code) are loaded only for
 * the routes that use them. Sign-in, users, logs and the frequent state saves need core.php, logs.php and
 * state.php alone, which saves compiling ~15,000 lines per request on hosts without OPcache.
 */
function sitelift_load_all(): void
{
    require_once __DIR__ . '/lib/google.php';
    require_once __DIR__ . '/lib/serp.php';
    require_once __DIR__ . '/lib/updater.php';
    require_once __DIR__ . '/lib/cron_google.php';
    require_once __DIR__ . '/lib/cron.php';
    require_once __DIR__ . '/lib/sitescan.php';
    require_once __DIR__ . '/lib/modules.php';
}

logs_install_php_handlers();

set_exception_handler(function (Throwable $e) {
    error_log('Sitelift: ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
    log_error_event('backend', get_class($e) . ': ' . $e->getMessage(), logs_php_trace($e));
    $GLOBALS['__sl_error_logged'] = true;
    json_error(500, 'SERVER_ERROR', 'Something went wrong on the server. Please try again; if it keeps happening, check the PHP error log.');
});

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$pos = strpos($uriPath, '/api/');
$route = trim($pos === false ? '' : substr($uriPath, $pos + 5), '/');
$parts = $route === '' ? [] : explode('/', $route);

// CSRF protection: state-changing requests must be exact JSON and must not come from another site (see csrf_check).
csrf_check($method);

$r0 = $parts[0] ?? '';
$r1 = $parts[1] ?? '';
$r2 = $parts[2] ?? '';
$r3 = $parts[3] ?? '';

// Light routes run on core + state + logs; everything else (and any new route) gets every library.
$lightRoute = in_array($r0, ['', 'health', 'users', 'logs'], true)
    || ($r0 === 'auth' && $r1 !== 'setup')
    || ($r0 === 'state' && !($r1 === '' && $method === 'GET'));
if (!$lightRoute) {
    sitelift_load_all();
}

switch ($r0) {
    case '':
    case 'health':
        // Server details (PHP version, storage layout) only for signed-in administrators.
        $hu = current_user();
        json_out(['status' => 'healthy', 'version' => SITELIFT_VERSION] + ($hu && is_full_admin($hu) ? [
            'php' => PHP_VERSION,
            'curl' => function_exists('curl_init'),
            'openssl' => function_exists('openssl_sign'),
            'storageWritable' => is_writable(data_dir()),
            'storageOutsideWebRoot' => strpos(data_dir(), dirname(__DIR__)) !== 0,
        ] : []));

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
            log_activity('workspace_setup', 'First administrator account created', null, $user);
            if (function_exists('cron_auto_setup')) {
                try {
                    cron_auto_setup();
                } catch (Throwable $e) {
                }
            }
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
            // Same bcrypt cost whether or not the email exists, so response time does not reveal accounts.
            if (!in_array($email, array_map(fn($u) => strtolower((string) ($u['email'] ?? '')), $all), true)) {
                password_verify($password, '$2y$10$DMejZOO02vW6k1mqCTE48.OVF41tV5xYfoKuLaGedeqUlpbGdhiJC');
            }
            foreach ($all as $i => $u) {
                if (strtolower($u['email']) === $email && password_verify($password, $u['passwordHash'] ?? '')) {
                    if (($u['status'] ?? 'active') !== 'active') {
                        log_activity('login_failed', 'Sign-in refused: account is deactivated', null, $u);
                        json_error(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated. Ask an administrator to re-activate it.');
                    }
                    $u = user_change($u['id'], fn($x) => ['lastLoginAt' => gmdate('c')] + $x) ?? $u;
                    if (($u['status'] ?? 'active') !== 'active') {
                        json_error(403, 'ACCOUNT_INACTIVE', 'This account has been deactivated. Ask an administrator to re-activate it.');
                    }
                    create_session($u, !empty($b['remember']));
                    log_activity('login', 'Signed in' . (!empty($b['remember']) ? ' (remember me)' : ''), null, $u);
                    json_out(['success' => true, 'user' => public_user($u)]);
                }
            }
            throttle_hit('login-ip:' . client_ip());
            throttle_hit('login-email:' . sha1($email));
            $known = null;
            foreach ($all as $u) {
                if (strtolower($u['email']) === $email) {
                    $known = $u;
                }
            }
            log_activity('login_failed', $known ? 'Wrong password' : 'Unknown email address', null, $known ?: ['id' => '', 'name' => '', 'email' => logs_cut($email, 120)]);
            json_error(401, 'INVALID_LOGIN', 'Incorrect email or password.');
        }
        if ($r1 === 'logout' && $method === 'POST') {
            if ($who = current_user()) {
                log_activity('logout', 'Signed out', null, $who);
            }
            destroy_session();
            json_out(['success' => true]);
        }
        // Every other browser and device is signed out; this one stays signed in.
        if ($r1 === 'logout-others' && $method === 'POST') {
            $me = require_user();
            revoke_user_sessions($me['id'], true);
            log_activity('logout_others', 'Signed out on all other devices', null, $me);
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
            $hash = password_hash((string) $b['newPassword'], PASSWORD_DEFAULT);
            user_change($me['id'], fn($x) => ['passwordHash' => $hash] + $x);
            revoke_user_sessions($me['id'], true);
            log_activity('password_changed', 'Changed own password; other sessions were signed out', null, $me);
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
            $scope = user_scope($me);
            if ($scope !== null) { // limited to some projects: only the people there, and only what task assignment needs
                $near = [];
                foreach ($all as $u) {
                    $ids = user_scope($u);
                    $shared = $ids === null ? ['all'] : array_values(array_intersect($ids, $scope));
                    if ($u['id'] === $me['id']) {
                        $near[] = public_user($u);
                    } elseif ($shared) {
                        $near[] = ['id' => $u['id'], 'name' => $u['name'] ?? '', 'title' => $u['title'] ?? '', 'status' => $u['status'] ?? 'active', 'assignedWebsiteIds' => $shared];
                    }
                }
                json_out(['users' => $near]);
            }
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
                'role' => access_input($b)[0],
                'permissions' => access_input($b)[1],
                'status' => ($b['status'] ?? 'active') === 'inactive' ? 'inactive' : 'active',
                'title' => (string) ($b['title'] ?? ''),
                'phone' => (string) ($b['phone'] ?? ''),
                'assignedWebsiteIds' => is_array($b['assignedWebsiteIds'] ?? null) && $b['assignedWebsiteIds'] ? array_values($b['assignedWebsiteIds']) : ['all'],
                'createdAt' => gmdate('c'),
                'lastLoginAt' => null,
            ];
            with_lock('users', function () use ($user) {
                $all = users();
                if (in_array($user['email'], array_map(fn($u) => strtolower((string) ($u['email'] ?? '')), $all), true)) {
                    json_error(409, 'EMAIL_TAKEN', 'A user with this email already exists.');
                }
                $all[] = $user;
                save_users($all);
            });
            log_activity('user_created', 'Created user ' . $user['name'] . ' <' . $user['email'] . '>, ' . ucfirst(user_level($user)) . ', ' . logs_scope_label($user['assignedWebsiteIds']) . ($user['status'] === 'inactive' ? ', inactive' : ''), null, $me);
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
                $before = $all[$idx];
                // The own password or email needs the current password: an unlocked browser must not be enough.
                if ($before['id'] === $me['id'] && (!empty($b['password']) || (isset($b['email']) && strtolower(trim((string) $b['email'])) !== strtolower((string) $before['email'])))) {
                    throttle('password:' . $me['id'], 8, 600);
                    if (!password_verify((string) ($b['currentPassword'] ?? ''), $me['passwordHash'])) {
                        json_error(422, 'WRONG_PASSWORD', 'Enter your current password to change your email or password.');
                    }
                }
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
                if (isset($b['role']) && is_full_admin($me)) {
                    [$role, $perms] = access_input($b);
                    if ($all[$idx]['id'] === $me['id'] && $role !== 'admin') {
                        json_error(422, 'SELF_LEVEL', 'You cannot lower your own access level. Ask another administrator.');
                    }
                    $all[$idx]['role'] = $role;
                    $all[$idx]['permissions'] = $perms;
                }
                if (isset($b['assignedWebsiteIds']) && is_array($b['assignedWebsiteIds']) && is_full_admin($me)) {
                    if ($all[$idx]['id'] === $me['id'] && $b['assignedWebsiteIds'] && !in_array('all', $b['assignedWebsiteIds'], true)) {
                        json_error(422, 'SELF_SCOPE', 'You cannot limit your own project access. Ask another administrator.');
                    }
                    $all[$idx]['assignedWebsiteIds'] = $b['assignedWebsiteIds'] ?: ['all'];
                }
                if (!empty($b['password'])) {
                    if (strlen((string) $b['password']) < 8) {
                        json_error(422, 'WEAK_PASSWORD', 'Password must be at least 8 characters.');
                    }
                    $all[$idx]['passwordHash'] = password_hash((string) $b['password'], PASSWORD_DEFAULT);
                }
                $new = array_filter($all[$idx], fn($v, $k) => !array_key_exists($k, $before) || $before[$k] !== $v, ARRAY_FILTER_USE_BOTH);
                $all[$idx] = user_change($before['id'], fn($x) => $new + $x) ?? $all[$idx]; // only what was changed here
                if (!empty($b['password']) || $all[$idx]['status'] !== 'active') {
                    revoke_user_sessions($all[$idx]['id'], $all[$idx]['id'] === $me['id']);
                }
                logs_user_changes($before, $all[$idx], !empty($b['password']), $me);
                json_out(['success' => true, 'user' => public_user($all[$idx])]);
            }
            if ($method === 'DELETE') {
                if ($all[$idx]['id'] === $me['id']) {
                    json_error(422, 'SELF_DELETE', 'You cannot delete your own account.');
                }
                $gone = $all[$idx];
                with_lock('users', fn() => save_users(array_filter(users(), fn($u) => $u['id'] !== $gone['id'])));
                revoke_user_sessions($gone['id']);
                log_activity('user_deleted', 'Deleted user ' . $gone['name'] . ' <' . $gone['email'] . '>', null, $me);
                json_out(['success' => true]);
            }
        }
        break;

    /* ------------------------------- State ------------------------------ */
    case 'state':
        // Fallback if the system cron stops: a signed-in app load starts an overdue run after responding.
        if ($r1 === '' && $method === 'GET' && current_user()) {
            cron_maybe_kick();
        }
        state_route($r1, $method);
        break;

    /* ------------------------------ Google ------------------------------ */
    case 'google':
        // The OAuth callback is reached by a browser redirect; it is authorised by the session cookie + state.
        if ($r1 === 'oauth' && $r2 === 'callback') {
            // The Google Ads sign-in (Settings > Integrations) reuses this redirect URI; its state starts with "ads_".
            if (strpos((string) ($_GET['state'] ?? ''), 'ads_') === 0) {
                require_once __DIR__ . '/lib/integrations.php';
                ads_oauth_callback();
            }
            oauth_callback();
        }
        $me = require_user();
        // Changing the workspace's Google credentials is reserved for full administrators
        // (also the GET that starts "Sign in with Google": its callback replaces the workspace account).
        if (($method !== 'GET' || ($r1 === 'oauth' && $r2 === 'start')) && in_array($r1, ['mode', 'service-account', 'oauth'], true)) {
            require_full_admin();
        }
        // Project context: a project with its own Google connection uses it for properties, tests and syncs.
        $siteCtx = $_GET['websiteId'] ?? ($method === 'POST' ? (body()['websiteId'] ?? '') : '');
        $siteCtx = is_scalar($siteCtx) ? (string) $siteCtx : '#invalid';
        if ($r1 === 'site') {
            $siteCtx = $r2;
            if ($method !== 'GET' || $r3 === 'oauth-start') {
                require_perm($me, 'connections');
            }
        }
        if ($siteCtx !== '') {
            if (!preg_match('/^[A-Za-z0-9_.:-]{1,80}$/', $siteCtx) || !state_allowed($siteCtx, user_scope($me))) {
                json_error(403, 'FORBIDDEN', 'You do not have access to this project.');
            }
            google_use_site($siteCtx);
        }
        google_check_scope($me, $r1, $method, $siteCtx);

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
                log_activity('google_project_connection_removed', 'Removed the project-level Google connection', $siteCtx, $me);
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
                log_activity('google_project_connection_set', 'Uploaded a project-level service-account key (' . ($sa['client_email'] ?? 'unknown') . ')', $siteCtx, $me);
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
            $oldMode = $cfg['mode'] ?? '';
            $cfg['mode'] = (body()['mode'] ?? '') === 'oauth' ? 'oauth' : 'service_account';
            $cfg['tokenCache'] = [];
            save_google_config($cfg);
            if ($oldMode !== $cfg['mode']) {
                log_activity('google_mode_changed', 'Google connection mode set to ' . ($cfg['mode'] === 'oauth' ? 'Sign in with Google' : 'service account'), null, $me);
            }
            json_out(google_public_status());
        }
        if ($r1 === 'service-account') {
            $cfg = google_config();
            if ($method === 'DELETE') {
                $cfg['serviceAccount'] = null;
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                log_activity('google_key_removed', 'Removed the workspace service-account key', null, $me);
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
                log_activity('google_key_uploaded', 'Uploaded a workspace service-account key (' . ($sa['client_email'] ?? 'unknown') . ')', null, $me);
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
                log_activity('google_oauth_client_saved', 'Saved the Google OAuth client (' . $clientId . ')' . ($secret !== '' ? ' with a new secret' : ''), null, $me);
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
                $was = (string) ($cfg['oauth']['email'] ?? '');
                unset($cfg['oauth']['refreshToken'], $cfg['oauth']['email'], $cfg['oauth']['connectedAt']);
                $cfg['tokenCache'] = [];
                save_google_config($cfg);
                log_activity('google_oauth_disconnected', 'Disconnected the workspace Google account' . ($was !== '' ? ' (' . $was . ')' : ''), null, $me);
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
        if ($r1 === 'page-queries' && $method === 'POST') {
            $out = google_page_queries_data(body());
            if (isset($out['__error'])) {
                json_error(...$out['__error']);
            }
            json_out($out);
        }
        break;

    /* ---------------------------- Scheduler ---------------------------- */
    case 'cron':
        // cron.php owns these routes; record successful admin actions when the response goes out.
        if ($method === 'POST' && $r1 === 'run-now') {
            $runSite = trim((string) (body()['websiteId'] ?? ''));
            log_activity_on_success('scheduler_run_now', function (array $d) {
                $r = (array) ($d['result'] ?? []);
                if (($r['status'] ?? '') === 'failed' || !empty($r['errors'])) {
                    $errs = is_array($r['errors'] ?? null) ? $r['errors'] : [$r['errors'] ?? ''];
                    log_error_event('scheduler', 'Scheduler run (Run now) ' . (($r['status'] ?? '') === 'failed' ? 'failed' : 'finished with errors'),
                        trim(($r['summary'] ?? '') . "\n" . implode("\n", array_map(fn($e) => is_scalar($e) ? (string) $e : json_encode($e), array_slice($errs, 0, 30)))));
                }
                return 'Ran the scheduler now' . (!empty($r['summary']) ? ': ' . $r['summary'] : '') . (isset($r['status']) ? ' (' . $r['status'] . ')' : '');
            }, $runSite !== '' ? $runSite : null);
        } elseif ($method === 'POST' && $r1 === 'settings') {
            $cb = body();
            $bits = [];
            if (array_key_exists('enabled', $cb)) {
                $bits[] = !empty($cb['enabled']) ? 'enabled' : 'disabled';
            }
            if (array_key_exists('syncHour', $cb) && is_numeric($cb['syncHour'])) {
                $bits[] = 'daily sync hour ' . (int) $cb['syncHour'] . ':00';
            }
            log_activity_on_success('scheduler_settings_updated', 'Scheduler settings changed' . ($bits ? ': ' . implode(', ', $bits) : ''));
        } elseif ($method === 'POST' && $r1 === 'rotate-token') {
            log_activity_on_success('scheduler_token_rotated', 'Generated a new scheduler URL token');
        }
        cron_route($r1, $method);
        break;

    /* ----------------------------- Updates ----------------------------- */
    case 'updates':
        // updater.php owns these routes; record installs and rollbacks when they succeed.
        if ($method === 'POST' && $r1 === 'install') {
            log_activity_on_success('app_update_installed', function (array $d) {
                $v = (array) ($d['installed'] ?? ($d['version'] ?? []));
                $label = $v['version'] ?? ($v['tag'] ?? ($v['name'] ?? ($v['sha'] ?? '')));
                return 'Installed an app update' . ($label !== '' && is_scalar($label) ? ' (' . $label . ')' : '');
            });
        } elseif ($method === 'POST' && $r1 === 'rollback') {
            $rb = (string) (body()['id'] ?? '');
            log_activity_on_success('app_update_rolled_back', 'Rolled back the app to backup ' . logs_cut($rb, 80));
        } elseif ($method === 'POST' && $r1 === 'config') {
            log_activity_on_success('app_update_settings_changed', 'Changed App Updates source settings');
        }
        updates_route($r1, $r2, $method);
        break;

    /* ------------------------------- Logs ------------------------------- */
    case 'logs':
        logs_route($r1, $r2, $method);
        break;

    /* --------------------------- Website scan --------------------------- */
    case 'site-scan':
        $me = require_user();
        require_perm($me, 'projects');
        sitescan_route($me);
        break;

    /* ------------- Built-in AI relay (used when the browser cannot reach the provider) ------------- */
    case 'ai':
        $me = require_user();
        require_once __DIR__ . '/lib/ai_proxy.php';
        ai_proxy_route($me, $r1, $method);
        break;

    /* ------------------- Research modules (audit, competitors, market) ------------------- */
    case 'audit':
    case 'competitors':
    case 'market':
        module_route($r0, $r1, $r2, $r3, $method);
        break;

    /* ------------- All Pages: the project's sitemap URLs (see pages_sitemap.php) ------------- */
    case 'pages':
        $me = require_user();
        require_once __DIR__ . '/lib/pages_sitemap.php';
        pages_route($me, $r1, $method);
        break;

    /* --------------- Research websites ("Any website" targets, see targets.php) --------------- */
    case 'targets':
        targets_route(require_user(), $r1, $method);
        break;

    /* ------------- Keyword-data integrations (Settings > Integrations, docs/INTEGRATIONS.md) ------------- */
    case 'integrations':
        require_once __DIR__ . '/lib/integrations.php';
        integrations_route($r1, $r2, $method);
        break;

    /* ------------------------- Google API key test ------------------------- */
    case 'pagespeed':
        $me = require_user();
        require_perm($me, 'settings');
        if ($r1 === 'test' && $method === 'POST') {
            throttle('psitest:' . ($me['id'] ?? ''), 20, 3600);
            // The settings form holds the masked key until a new one is typed: test the saved key then.
            pagespeed_test(state_secret_input('sitelift_global_settings', 'googleApiKey', trim((string) (body()['key'] ?? ''))));
        }
        break;

    /* ------------------------------- SERP ------------------------------- */
    case 'serp':
        $me = require_user();
        if ($r1 === 'test-connection' && $method === 'POST') {
            // Tests can use the saved (paid) key: only people who may change settings, and not in a loop.
            require_perm($me, 'settings');
            throttle('serptest:' . ($me['id'] ?? ''), 20, 3600);
            $sb = body();
            foreach (['apiKey', 'token'] as $sk) {
                if (isset($sb[$sk]) && state_is_masked((string) $sb[$sk])) {
                    unset($sb[$sk]); // masked = the saved key, which serp_settings() reads itself
                }
            }
            serp_test($sb);
        }
        if ($r1 === 'rank' && $method === 'POST') {
            require_perm(current_user(), 'sync');
            require_module('keywords', 'Keyword tracking');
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
            log_activity('google_project_connection_set', 'Connected Google account ' . (google_site_public($pending[0])['identity'] ?: '') . ' to this project', (string) $pending[0]);
            $ok = true;
            $message = 'Google account ' . (google_site_public($pending[0])['identity'] ?: '') . ' connected to this project.';
        } else {
        if (!current_user()) {
            throw new RuntimeException('Your Sitelift session expired. Sign in and try again.');
        }
        if (!is_full_admin(current_user())) {
            throw new RuntimeException('Only administrators with access to all projects can connect the workspace Google account.');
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
        if (!empty($json['refresh_token'])) {
            $cfg['oauth'] = oauth_expiry_fields($cfg['oauth'], $json);
        }
        unset($cfg['oauth']['needsReauth']);
        $cfg['mode'] = 'oauth';
        $cfg['tokenCache'] = ['identity' => 'oauth:' . $cfg['oauth']['clientId'], 'token' => $json['access_token'], 'exp' => time() + (int) ($json['expires_in'] ?? 3600) - 120];
        save_google_config($cfg);
        log_activity('google_oauth_connected', 'Connected workspace Google account' . ($email !== '' ? ' ' . $email : ''));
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
    $out = google_fetch_data($b);
    if (isset($out['__error'])) {
        json_error(...$out['__error']);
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
    $out = google_extras_data($b);
    if (isset($out['__error'])) {
        json_error(...$out['__error']);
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
        'oauth' => oauth_expiry_fields(['refreshToken' => $json['refresh_token'], 'email' => $email, 'connectedAt' => gmdate('c')], $json),
        'tokenCache' => ['identity' => 'oauth:' . ($cfg['oauth']['clientId'] ?? '') . ':' . $email, 'token' => $json['access_token'], 'exp' => time() + (int) ($json['expires_in'] ?? 3600) - 120],
    ];
    with_lock('google-sites', function () use ($siteId, $entry) {
        $all = google_sites();
        $all['sites'][$siteId] = $entry;
        save_google_sites($all);
    });
}

/**
 * Google data for users limited to some projects: properties can only be listed or tested by people who may
 * link them ('connections' or 'projects'), and syncs only read the Search Console / GA4 property that is
 * linked to one of their projects, so they cannot read other clients' analytics through the workspace account.
 * Syncs are also rate limited per user (they cost Google API quota).
 */
function google_check_scope(array $me, string $r1, string $method, string $siteCtx): void
{
    if ($method === 'POST' && in_array($r1, ['fetch', 'extras', 'page-queries'], true)) {
        throttle('gfetch:' . ($me['id'] ?? ''), 900, 3600);
    }
    if (user_scope($me) === null || !in_array($r1, ['properties', 'test', 'fetch', 'extras', 'page-queries'], true)) {
        return;
    }
    if ($siteCtx === '') {
        json_error(403, 'FORBIDDEN', 'Choose one of your projects first.');
    }
    if ($r1 === 'properties' || $r1 === 'test') {
        require_perm($me, 'connections', 'projects');
        return;
    }
    $b = body();
    $site = null;
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && (string) ($w['id'] ?? '') === $siteCtx) {
            $site = $w;
        }
    }
    $gsc = (array) ((state_read('sitelift_gsc_connections') ?? [])[$siteCtx] ?? []);
    $ga = (array) ((state_read('sitelift_ga_connections') ?? [])[$siteCtx] ?? []);
    $siteUrl = trim((string) (is_string($b['siteUrl'] ?? null) ? $b['siteUrl'] : ''));
    $pid = clean_property_id((string) (is_string($b['propertyId'] ?? null) ? $b['propertyId'] : ''));
    $okUrls = array_filter([trim((string) ($gsc['siteUrl'] ?? '')), trim((string) ($site['gscSiteUrl'] ?? ''))]);
    $okPids = array_filter([clean_property_id((string) ($ga['propertyId'] ?? '')), clean_property_id((string) ($site['gaPropertyId'] ?? ''))]);
    if (!$site || ($siteUrl !== '' && !in_array($siteUrl, $okUrls, true)) || ($pid !== '' && !in_array($pid, $okPids, true))) {
        json_error(403, 'FORBIDDEN', 'This Google property is not linked to your project.');
    }
}

/** "all projects" or "2 projects (Acme, Brew)" for activity details. */
function logs_scope_label($ids): string
{
    $ids = is_array($ids) ? array_map('strval', $ids) : ['all'];
    if (!$ids || in_array('all', $ids, true)) {
        return 'access to all projects';
    }
    $names = [];
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && in_array((string) ($w['id'] ?? ''), $ids, true)) {
            $names[] = (string) ($w['name'] ?? $w['id']);
        }
    }
    return 'access to ' . count($ids) . ' ' . (count($ids) === 1 ? 'project' : 'projects') . ($names ? ' (' . logs_cut(implode(', ', $names), 200) . ')' : '');
}

/** One activity entry per kind of change made to a user account. */
function logs_user_changes(array $before, array $after, bool $passwordSet, array $me): void
{
    $who = $after['name'] . ' <' . $after['email'] . '>';
    $self = $after['id'] === $me['id'];
    $fields = [];
    foreach (['name' => 'name', 'email' => 'email', 'title' => 'title', 'phone' => 'phone'] as $f => $label) {
        if ((string) ($before[$f] ?? '') !== (string) ($after[$f] ?? '')) {
            $fields[] = $label;
        }
    }
    if ($fields) {
        log_activity($self ? 'profile_updated' : 'user_updated', ($self ? 'Updated own profile: ' : 'Updated ' . $who . ': ') . implode(', ', $fields), null, $me);
    }
    if (($before['status'] ?? 'active') !== ($after['status'] ?? 'active')) {
        log_activity($after['status'] === 'inactive' ? 'user_deactivated' : 'user_activated', ($after['status'] === 'inactive' ? 'Deactivated ' : 'Re-activated ') . $who, null, $me);
    }
    if (json_encode($before['assignedWebsiteIds'] ?? ['all']) !== json_encode($after['assignedWebsiteIds'] ?? ['all'])) {
        log_activity('user_access_changed', 'Project access for ' . $who . ' changed from ' . preg_replace('/^access to /', '', logs_scope_label($before['assignedWebsiteIds'] ?? ['all'])) . ' to ' . preg_replace('/^access to /', '', logs_scope_label($after['assignedWebsiteIds'] ?? ['all'])), null, $me);
    }
    $lvl = fn($u) => ucfirst(user_level($u)) . (user_level($u) === 'custom' ? ' (' . (implode(', ', user_perms($u)) ?: 'view only') . ')' : '');
    if ($lvl($before) !== $lvl($after)) {
        log_activity('user_role_changed', 'Access level for ' . $who . ' changed from ' . $lvl($before) . ' to ' . $lvl($after), null, $me);
    }
    if ($passwordSet) {
        log_activity($self ? 'password_changed' : 'user_password_reset', $self ? 'Changed own password' : 'Set a new password for ' . $who, null, $me);
    }
}
