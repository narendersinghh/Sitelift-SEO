<?php
/**
 * Google authentication (service account JWT or OAuth refresh token) and
 * Search Console / GA4 API helpers. Credentials never leave the server.
 */

declare(strict_types=1);

const GOOGLE_SCOPES = [
    'https://www.googleapis.com/auth/analytics.readonly',
    'https://www.googleapis.com/auth/webmasters.readonly',
];
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

function google_config(): array
{
    $cfg = read_json('google.json', []);
    $cfg += ['mode' => 'service_account', 'serviceAccount' => null, 'oauth' => [], 'tokenCache' => []];
    return $cfg;
}

function save_google_config(array $cfg): void
{
    write_json('google.json', $cfg);
}

/** Status safe to send to the browser (no secrets). */
function google_public_status(): array
{
    $cfg = google_config();
    $sa = $cfg['serviceAccount'];
    $o = $cfg['oauth'];
    return [
        'mode' => $cfg['mode'],
        'serviceAccount' => $sa ? [
            'email' => $sa['client_email'] ?? '',
            'projectId' => $sa['project_id'] ?? '',
            'savedAt' => $sa['_savedAt'] ?? null,
        ] : null,
        'oauth' => [
            'clientId' => $o['clientId'] ?? '',
            'hasClientSecret' => !empty($o['clientSecret']),
            'connected' => !empty($o['refreshToken']),
            'email' => $o['email'] ?? '',
            'connectedAt' => $o['connectedAt'] ?? null,
            'redirectUri' => oauth_redirect_uri(),
        ] + oauth_public_health($o),
        'connected' => ($cfg['mode'] === 'service_account' && $sa) || ($cfg['mode'] === 'oauth' && !empty($o['refreshToken'])),
        'identity' => $cfg['mode'] === 'service_account' ? ($sa['client_email'] ?? '') : ($o['email'] ?? ''),
    ];
}

function oauth_redirect_uri(): string
{
    return base_url() . '/api/google/oauth/callback';
}

function b64url(string $s): string
{
    return rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
}

/** Validate a service account JSON; returns the decoded array or an error string. */
function parse_service_account($input)
{
    $sa = is_array($input) ? $input : json_decode((string) $input, true);
    if (!is_array($sa)) {
        return 'That file is not valid JSON. Upload the .json key file you downloaded from Google Cloud.';
    }
    if (($sa['type'] ?? '') !== 'service_account') {
        if (isset($sa['web']) || isset($sa['installed'])) {
            return 'This is an OAuth client file, not a service account key. Use the "Sign in with Google" option for OAuth clients, or create a service account key (IAM & Admin → Service Accounts → Keys → Add key → JSON).';
        }
        return 'This JSON is not a service account key ("type" must be "service_account").';
    }
    if (empty($sa['client_email']) || empty($sa['private_key'])) {
        return 'The key file is missing client_email or private_key. Download a fresh JSON key from Google Cloud.';
    }
    if (!openssl_pkey_get_private($sa['private_key'])) {
        return 'The private key in this file could not be read. Download a fresh JSON key from Google Cloud.';
    }
    return $sa;
}

/** Exchange a service account for an access token. Returns [token, expiresAt] or throws. */
function service_account_token(array $sa): array
{
    $now = time();
    $header = b64url(json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
    $claims = b64url(json_encode([
        'iss' => $sa['client_email'],
        'scope' => implode(' ', GOOGLE_SCOPES),
        'aud' => $sa['token_uri'] ?? GOOGLE_TOKEN_URL,
        'iat' => $now,
        'exp' => $now + 3600,
    ]));
    $sig = '';
    if (!openssl_sign($header . '.' . $claims, $sig, $sa['private_key'], OPENSSL_ALGO_SHA256)) {
        throw new RuntimeException('Could not sign the service account request (invalid private key).');
    }
    [$status, $json] = http_request('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
        'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        'assertion' => $header . '.' . $claims . '.' . b64url($sig),
    ]), 30);
    if ($status !== 200 || empty($json['access_token'])) {
        $msg = rtrim((string) ($json['error_description'] ?? ($json['error'] ?? 'Google did not accept the service account key.')), '.') . '.';
        if ($status === 0) {
            $msg = 'Could not reach Google from this server. Please try again in a minute.';
        } elseif (($json['error'] ?? '') === 'invalid_grant' || stripos($msg, 'Invalid JWT') !== false) {
            $msg .= ' The key may have been deleted or the server clock is wrong. Create a new key in Google Cloud and upload it again.';
        }
        throw new RuntimeException($msg);
    }
    return [$json['access_token'], $now + (int) ($json['expires_in'] ?? 3600) - 120];
}

/**
 * Google says how long a sign-in lasts when it is limited (apps left in "Testing" are signed out
 * after 7 days): refresh_token_expires_in. No value means the sign-in does not expire on a timer.
 */
function oauth_expiry_fields(array $o, array $tokenResponse): array
{
    $in = (int) ($tokenResponse['refresh_token_expires_in'] ?? 0);
    $o['refreshExpiresAt'] = $in > 0 ? gmdate('c', time() + $in) : null;
    $o['expiryChecked'] = true;
    return $o;
}

/** Browser-safe sign-in health: when it expires and whether Google has already refused it. */
function oauth_public_health(array $o): array
{
    return [
        'expiresAt' => $o['refreshExpiresAt'] ?? null,
        'expiryChecked' => !empty($o['expiryChecked']),
        'needsReauth' => $o['needsReauth'] ?? null,
    ];
}

/** Remember that Google refused a sign-in (expired or revoked) so the app can ask for a new one. */
function oauth_mark_needs_reauth(?string $siteId, string $why): void
{
    $now = gmdate('c');
    if ($siteId !== null) {
        $first = with_lock('google-sites', function () use ($siteId, $now) {
            $all = google_sites();
            if (!isset($all['sites'][$siteId]['oauth']) || !empty($all['sites'][$siteId]['oauth']['needsReauth'])) {
                return false;
            }
            $all['sites'][$siteId]['oauth']['needsReauth'] = $now;
            save_google_sites($all);
            return true;
        });
    } else {
        $cfg = google_config();
        $first = empty($cfg['oauth']['needsReauth']);
        if ($first) {
            $cfg['oauth']['needsReauth'] = $now;
            save_google_config($cfg);
        }
    }
    if ($first && function_exists('log_error_event')) {
        log_error_event('google', 'Google sign-in expired or was revoked' . ($siteId !== null ? ' for project ' . $siteId : ''), $why . "\nSign in with Google again in Settings, Google & Search APIs" . ($siteId !== null ? ' (project connection)' : '') . '.');
    }
}

function oauth_refresh_token(array $o): array
{
    [$status, $json] = http_request('POST', GOOGLE_TOKEN_URL, ['Content-Type' => 'application/x-www-form-urlencoded'], http_build_query([
        'grant_type' => 'refresh_token',
        'refresh_token' => $o['refreshToken'],
        'client_id' => $o['clientId'],
        'client_secret' => $o['clientSecret'],
    ]), 30);
    if ($status !== 200 || empty($json['access_token'])) {
        $msg = $json['error_description'] ?? ($json['error'] ?? 'Could not refresh the Google sign-in.');
        // invalid_grant = the sign-in expired (7-day "Testing" limit) or was revoked: it needs a new sign-in.
        throw new RuntimeException($msg . ' Please sign in with Google again in Settings, Google & Search APIs.', ($json['error'] ?? '') === 'invalid_grant' ? 401 : 0);
    }
    return [$json['access_token'], time() + (int) ($json['expires_in'] ?? 3600) - 120];
}

/* ---------- Per-project connections ----------
 * A project (website) can use its own Google credentials instead of the workspace connection:
 * its own service-account key, or its own Google sign-in (using the workspace OAuth client).
 * Stored in google-sites.json: ['sites' => [siteId => entry], 'pending' => [state => [siteId, exp]]].
 */
function google_sites(): array
{
    return read_json('google-sites.json', []) + ['sites' => [], 'pending' => []];
}

function save_google_sites(array $d): void
{
    write_json('google-sites.json', $d);
}

/** Use this project's own connection (if it has one) for the rest of the request. */
function google_use_site(?string $siteId): void
{
    $GLOBALS['sl_google_site'] = $siteId !== null && $siteId !== '' ? $siteId : null;
}

/** The current project's own connection entry, or null when it uses the workspace connection. */
function google_site_entry(): ?array
{
    $id = $GLOBALS['sl_google_site'] ?? null;
    if ($id === null) {
        return null;
    }
    $e = google_sites()['sites'][$id] ?? null;
    if (!is_array($e)) {
        return null;
    }
    $ok = ($e['mode'] ?? '') === 'service_account' ? !empty($e['serviceAccount']) : !empty($e['oauth']['refreshToken']);
    return $ok ? $e : null;
}

/** Browser-safe status of one project's own connection. */
function google_site_public(string $siteId): array
{
    $e = google_sites()['sites'][$siteId] ?? null;
    if (!is_array($e)) {
        return ['override' => false, 'mode' => null, 'identity' => '', 'connectedAt' => null];
    }
    $sa = $e['serviceAccount'] ?? null;
    $isSa = ($e['mode'] ?? '') === 'service_account';
    return [
        'override' => true,
        'mode' => $e['mode'],
        'identity' => $isSa ? ($sa['client_email'] ?? '') : ($e['oauth']['email'] ?? ''),
        'projectId' => $isSa ? ($sa['project_id'] ?? '') : '',
        'connectedAt' => $isSa ? ($sa['_savedAt'] ?? null) : ($e['oauth']['connectedAt'] ?? null),
    ] + ($isSa ? [] : ['oauthHealth' => oauth_public_health((array) ($e['oauth'] ?? []))]);
}

/** The Google identity used for the current request (project connection first, then workspace). */
function google_effective_identity(): string
{
    $e = google_site_entry();
    if ($e) {
        return ($e['mode'] === 'service_account' ? 'sa:' . ($e['serviceAccount']['client_email'] ?? '') : 'oauth:' . ($e['oauth']['email'] ?? '')) . '@site';
    }
    $cfg = google_config();
    return $cfg['mode'] . ':' . (google_public_status()['identity'] ?? '');
}

/** Returns a valid access token for the active connection, or throws. */
function google_access_token(bool $forceRefresh = false): string
{
    $site = google_site_entry();
    if ($site) {
        $id = $GLOBALS['sl_google_site'];
        $mode = $site['mode'];
        if ($mode === 'service_account') {
            $identity = 'sa:' . $site['serviceAccount']['client_email'];
        } else {
            $w = google_config()['oauth'];
            if (empty($w['clientId']) || empty($w['clientSecret'])) {
                throw new RuntimeException('This project signs in with its own Google account, but the OAuth client was removed from Settings, Google & Search APIs. Add it again, or switch this project to a service account.');
            }
            $identity = 'oauth:' . $w['clientId'] . ':' . ($site['oauth']['email'] ?? '');
        }
        $cache = $site['tokenCache'] ?? [];
        if (!$forceRefresh && ($cache['identity'] ?? '') === $identity && ($cache['exp'] ?? 0) > time()) {
            return $cache['token'];
        }
        try {
            [$token, $exp] = $mode === 'service_account'
                ? service_account_token($site['serviceAccount'])
                : oauth_refresh_token(['refreshToken' => $site['oauth']['refreshToken'], 'clientId' => $w['clientId'], 'clientSecret' => $w['clientSecret']]);
        } catch (RuntimeException $e) {
            if ($mode !== 'service_account' && $e->getCode() === 401) {
                oauth_mark_needs_reauth((string) $id, $e->getMessage());
            }
            throw $e;
        }
        with_lock('google-sites', function () use ($id, $identity, $token, $exp) {
            $all = google_sites();
            if (isset($all['sites'][$id])) {
                $all['sites'][$id]['tokenCache'] = ['identity' => $identity, 'token' => $token, 'exp' => $exp];
                unset($all['sites'][$id]['oauth']['needsReauth']);
                save_google_sites($all);
            }
        });
        return $token;
    }
    $cfg = google_config();
    $mode = $cfg['mode'];
    if ($mode === 'service_account') {
        if (!$cfg['serviceAccount']) {
            throw new RuntimeException('No Google service account is connected yet. Go to Settings, Google & Search APIs and upload your service account key.');
        }
        $identity = 'sa:' . $cfg['serviceAccount']['client_email'];
    } else {
        if (empty($cfg['oauth']['refreshToken'])) {
            throw new RuntimeException('Google sign-in is not connected yet. Go to Settings, Google & Search APIs and click "Sign in with Google".');
        }
        $identity = 'oauth:' . ($cfg['oauth']['clientId'] ?? '');
    }
    $cache = $cfg['tokenCache'];
    if (!$forceRefresh && ($cache['identity'] ?? '') === $identity && ($cache['exp'] ?? 0) > time()) {
        return $cache['token'];
    }
    try {
        [$token, $exp] = $mode === 'service_account'
            ? service_account_token($cfg['serviceAccount'])
            : oauth_refresh_token($cfg['oauth']);
    } catch (RuntimeException $e) {
        if ($mode !== 'service_account' && $e->getCode() === 401) {
            oauth_mark_needs_reauth(null, $e->getMessage());
        }
        throw $e;
    }
    $cfg = google_config();
    unset($cfg['oauth']['needsReauth']);
    $cfg['tokenCache'] = ['identity' => $identity, 'token' => $token, 'exp' => $exp];
    save_google_config($cfg);
    return $token;
}

/**
 * Turn a Google API error into a friendly message with an action link when possible.
 * Returns ['message' => string, 'actionUrl' => ?string, 'reason' => ?string].
 */
function google_error(int $status, $json, string $api): array
{
    $err = $json['error'] ?? [];
    $msg = is_array($err) ? ($err['message'] ?? '') : (string) $err;
    $reason = null;
    $actionUrl = null;
    foreach (($err['details'] ?? []) as $d) {
        if (!empty($d['reason'])) {
            $reason = $d['reason'];
        }
        foreach (($d['links'] ?? []) as $l) {
            if (!empty($l['url'])) {
                $actionUrl = $l['url'];
            }
        }
        if (!empty($d['metadata']['activationUrl'])) {
            $actionUrl = $d['metadata']['activationUrl'];
        }
    }
    if (!$actionUrl && preg_match('#https://console\.(?:developers|cloud)\.google\.com/\S+#', $msg, $m)) {
        $actionUrl = rtrim($m[0], '.');
    }
    $identity = google_public_status()['identity'];
    if ($reason === 'SERVICE_DISABLED' || stripos($msg, 'has not been used in project') !== false || stripos($msg, 'is disabled') !== false) {
        $friendly = "The {$api} is not enabled in your Google Cloud project yet. Click \"Fix it\" to enable it, wait one minute, then try again.";
    } elseif ($status === 403 || $status === 401) {
        $friendly = $status === 401
            ? 'Google rejected the credentials. Reconnect your Google account in Settings, Google & Search APIs.'
            : "Access denied. Make sure {$identity} has been added as a user on this property (see the setup steps), then try again.";
        if ($msg) {
            $friendly .= ' Google said: ' . $msg;
        }
    } elseif ($status === 404) {
        $friendly = 'Google could not find this property. Check the property ID / site URL, or pick it from the list.';
    } elseif ($status === 0) {
        $friendly = 'Could not reach Google: ' . ($msg ?: 'network error') . '.';
    } else {
        $friendly = $msg ?: "Google API error (HTTP {$status}).";
    }
    return ['message' => $friendly, 'actionUrl' => $actionUrl, 'reason' => $reason, 'status' => $status];
}

/** Google answers that are worth asking again a moment later: too many requests, or a problem on its side. */
function google_is_temporary(int $status): bool
{
    return in_array($status, [429, 500, 502, 503, 504], true);
}

/** Call a Google API with the stored credentials. Returns [status, json]. Retries once on 401, twice on a temporary error. */
function google_api(string $method, string $url, $body = null, int $timeout = 90): array
{
    $token = google_access_token();
    $headers = ['Authorization' => 'Bearer ' . $token, 'Accept' => 'application/json'];
    if ($body !== null) {
        $headers['Content-Type'] = 'application/json';
    }
    [$status, $json] = http_request($method, $url, $headers, $body, $timeout);
    if ($status === 401) {
        $headers['Authorization'] = 'Bearer ' . google_access_token(true);
        [$status, $json] = http_request($method, $url, $headers, $body, $timeout);
    }
    foreach ([2, 5] as $wait) {
        if (!google_is_temporary($status) || getenv('SITELIFT_NO_RETRY') === '1') {
            break;
        }
        sleep($wait);
        [$status, $json] = http_request($method, $url, $headers, $body, $timeout);
    }
    return [$status, $json];
}

function clean_property_id(string $v): string
{
    $v = trim($v);
    if (preg_match('#/p(\d+)#i', $v, $m) || preg_match('#properties/(\d+)#i', $v, $m)) {
        return $m[1];
    }
    return preg_replace('/[^0-9A-Za-z-]/', '', $v) ?? '';
}

function gsc_sites(): array
{
    [$status, $json] = google_api('GET', 'https://searchconsole.googleapis.com/webmasters/v3/sites');
    if ($status !== 200) {
        return ['error' => google_error($status, $json, 'Google Search Console API')];
    }
    $sites = [];
    foreach (($json['siteEntry'] ?? []) as $s) {
        if (($s['permissionLevel'] ?? '') === 'siteUnverifiedUser') {
            continue;
        }
        $sites[] = ['siteUrl' => $s['siteUrl'], 'permissionLevel' => $s['permissionLevel'] ?? ''];
    }
    usort($sites, fn($a, $b) => strcmp($a['siteUrl'], $b['siteUrl']));
    return ['sites' => $sites];
}

function ga4_properties(): array
{
    $props = [];
    $pageToken = '';
    for ($i = 0; $i < 10; $i++) {
        $url = 'https://analyticsadmin.googleapis.com/v1beta/accountSummaries?pageSize=200' . ($pageToken ? '&pageToken=' . urlencode($pageToken) : '');
        [$status, $json] = google_api('GET', $url);
        if ($status !== 200) {
            return ['error' => google_error($status, $json, 'Google Analytics Admin API'), 'properties' => $props];
        }
        foreach (($json['accountSummaries'] ?? []) as $acc) {
            foreach (($acc['propertySummaries'] ?? []) as $p) {
                $props[] = [
                    'propertyId' => str_replace('properties/', '', $p['property']),
                    'displayName' => $p['displayName'] ?? '',
                    'account' => $acc['displayName'] ?? '',
                ];
            }
        }
        $pageToken = $json['nextPageToken'] ?? '';
        if (!$pageToken) {
            break;
        }
    }
    return ['properties' => $props];
}

/** Find the GA4 web stream domain(s) for a property (best effort, used for auto-matching). */
function ga4_stream_hosts(string $propertyId): array
{
    [$status, $json] = google_api('GET', "https://analyticsadmin.googleapis.com/v1beta/properties/{$propertyId}/dataStreams?pageSize=50", null, 20);
    if ($status !== 200) {
        return [];
    }
    $hosts = [];
    foreach (($json['dataStreams'] ?? []) as $s) {
        $u = $s['webStreamData']['defaultUri'] ?? '';
        if ($u) {
            $hosts[] = preg_replace('#^www\.#', '', strtolower((string) parse_url(strpos($u, '://') ? $u : 'https://' . $u, PHP_URL_HOST)));
        }
    }
    return $hosts;
}

/**
 * Match a domain to a GA4 property through its web streams. Stream hosts are fetched in parallel
 * (up to 40 properties) and cached for a day, so repeat visits cost no Google calls.
 */
function ga4_match_by_stream(array $props, string $domain): ?string
{
    $cache = read_json('google-cache.json', []);
    $hosts = $cache['streams'] ?? [];
    $fresh = fn($pid) => isset($hosts[$pid]) && ($hosts[$pid]['at'] ?? 0) > time() - 86400;
    foreach ($props as $p) {
        if ($fresh($p['propertyId']) && in_array($domain, $hosts[$p['propertyId']]['hosts'], true)) {
            return (string) $p['propertyId'];
        }
    }
    $todo = array_values(array_filter(array_slice($props, 0, 40), fn($p) => !$fresh($p['propertyId'])));
    if (!$todo || !function_exists('curl_multi_init')) {
        return null;
    }
    try {
        $token = google_access_token();
    } catch (Throwable $e) {
        return null;
    }
    $mh = curl_multi_init();
    $handles = [];
    foreach ($todo as $p) {
        $ch = curl_init("https://analyticsadmin.googleapis.com/v1beta/properties/{$p['propertyId']}/dataStreams?pageSize=50");
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_HTTPHEADER => ['Authorization: Bearer ' . $token]]);
        curl_multi_add_handle($mh, $ch);
        $handles[$p['propertyId']] = $ch;
    }
    do {
        $st = curl_multi_exec($mh, $running);
        if ($running) {
            curl_multi_select($mh, 1.0);
        }
    } while ($running && $st === CURLM_OK);
    $match = null;
    foreach ($handles as $pid => $ch) {
        $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $json = json_decode((string) curl_multi_getcontent($ch), true);
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        if ($code !== 200) {
            continue;
        }
        $list = [];
        foreach (($json['dataStreams'] ?? []) as $s) {
            $u = $s['webStreamData']['defaultUri'] ?? '';
            if ($u) {
                $list[] = preg_replace('#^www\.#', '', strtolower((string) parse_url(strpos($u, '://') ? $u : 'https://' . $u, PHP_URL_HOST)));
            }
        }
        $hosts[$pid] = ['at' => time(), 'hosts' => $list];
        if (!$match && in_array($domain, $list, true)) {
            $match = (string) $pid;
        }
    }
    curl_multi_close($mh);
    $cache = read_json('google-cache.json', []);
    $cache['streams'] = $hosts;
    write_json('google-cache.json', $cache);
    return $match;
}

function ga4_run_report(string $propertyId, array $req): array
{
    return google_api('POST', "https://analyticsdata.googleapis.com/v1beta/properties/{$propertyId}:runReport", $req, 120);
}

function gsc_query(string $siteUrl, array $req): array
{
    return google_api('POST', 'https://searchconsole.googleapis.com/webmasters/v3/sites/' . rawurlencode($siteUrl) . '/searchAnalytics/query', $req, 120);
}

/**
 * Run several Google API calls in parallel with the stored credentials.
 * $reqs: key => [method, url, body|null, timeout]. Returns key => [status, json].
 * Falls back to sequential google_api() calls when curl_multi is unavailable; 401s are retried once with a fresh token.
 */
function google_api_multi(array $reqs): array
{
    if (!$reqs) {
        return [];
    }
    if (!function_exists('curl_multi_init')) {
        $out = [];
        foreach ($reqs as $k => [$m, $u, $b, $t]) {
            $out[$k] = google_api($m, $u, $b, $t);
        }
        return $out;
    }
    $token = google_access_token();
    $mh = curl_multi_init();
    $handles = [];
    foreach ($reqs as $k => [$m, $u, $b, $t]) {
        $h = ['Authorization: Bearer ' . $token, 'Accept: application/json'];
        $ch = curl_init($u);
        $opts = [CURLOPT_CUSTOMREQUEST => $m, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $t, CURLOPT_CONNECTTIMEOUT => 15, CURLOPT_FOLLOWLOCATION => false];
        if ($b !== null) {
            $h[] = 'Content-Type: application/json';
            $opts[CURLOPT_POSTFIELDS] = is_string($b) ? $b : json_encode($b);
        }
        $opts[CURLOPT_HTTPHEADER] = $h;
        curl_setopt_array($ch, $opts);
        curl_multi_add_handle($mh, $ch);
        $handles[$k] = $ch;
    }
    do {
        $st = curl_multi_exec($mh, $running);
        if ($running) {
            curl_multi_select($mh, 1.0);
        }
    } while ($running && $st === CURLM_OK);
    $out = [];
    $retry = [];
    foreach ($handles as $k => $ch) {
        $raw = curl_multi_getcontent($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_multi_remove_handle($mh, $ch);
        curl_close($ch);
        if ($code === 401 || google_is_temporary($code)) {
            $renew = ($renew ?? false) || $code === 401;
            $retry[] = $k;
            continue;
        }
        $json = json_decode((string) $raw, true);
        if ($code === 0 && !is_array($json)) {
            $json = ['error' => ['message' => $err ?: 'network error']];
        }
        $out[$k] = [$code, $json];
    }
    curl_multi_close($mh);
    if ($retry) {
        if (!empty($renew)) {
            google_access_token(true);
        }
        foreach ($retry as $k) {
            [$m, $u, $b, $t] = $reqs[$k];
            $out[$k] = google_api($m, $u, $b, $t);
        }
    }
    return $out;
}

function gsc_query_url(string $siteUrl): string
{
    return 'https://searchconsole.googleapis.com/webmasters/v3/sites/' . rawurlencode($siteUrl) . '/searchAnalytics/query';
}

function ga4_report_url(string $propertyId): string
{
    return "https://analyticsdata.googleapis.com/v1beta/properties/{$propertyId}:runReport";
}

/**
 * Drop tracking parameters (utm_*, click ids) and the fragment, so /page/?utm_source=chatgpt.com counts as /page/.
 * Other query parameters are kept: they can be real, different pages.
 */
/**
 * Search Console clicks per page and day (no query dimension, so anonymised queries are counted): the numbers the
 * Pages report shows. Rows: [date, path, clicks, impressions, position]; the path has no host, query or hash and no
 * trailing slash (except "/"), and variants of one path are added up. Returns ['rows' => ...] or ['error' => ...].
 */
function gsc_page_daily(string $site, string $start, string $end): array
{
    $acc = [];
    $r = gsc_rows_by_window($site, $start, $end, ['dimensions' => ['date', 'page'], 'type' => 'web'], 200000, function (array $r) use (&$acc) {
        $path = page_path_key((string) $r['keys'][1]);
        $k = $r['keys'][0] . "\0" . $path;
        $imp = (int) $r['impressions'];
        if (!isset($acc[$k])) {
            $acc[$k] = [$r['keys'][0], $path, 0, 0, 0.0];
        }
        $acc[$k][2] += (int) $r['clicks'];
        $acc[$k][3] += $imp;
        $acc[$k][4] += (float) ($r['position'] ?? 0) * max(1, $imp);
    });
    if (isset($r['error'])) {
        return $r;
    }
    $rows = [];
    foreach ($acc as $a) {
        $rows[] = [$a[0], $a[1], $a[2], $a[3], $a[4] > 0 ? round($a[4] / max(1, $a[3]), 1) : null];
    }
    return ['rows' => $rows, 'from' => $r['from']];
}

/** [start, end] parts of a period, newest first. */
function google_windows(string $start, string $end, int $days): array
{
    $out = [];
    for ($to = $end; $to >= $start; $to = gmdate('Y-m-d', strtotime($from . ' -1 day'))) {
        $from = max($start, gmdate('Y-m-d', strtotime($to . ' -' . ($days - 1) . ' days')));
        $out[] = [$from, $to];
    }
    return $out;
}

/**
 * Search Console rows of a period with a date dimension, asked month by month (three at a time), newest first. Search
 * Console returns at most 25,000 rows per request, so one request for the whole period loses days on larger websites.
 * $each receives every row. Stops at $max rows, always after a complete part: 'from' is the first day covered.
 * Any failed request makes the whole call an error, so a gap is never mistaken for "no clicks".
 */
function gsc_rows_by_window(string $site, string $start, string $end, array $query, int $max, callable $each): array
{
    $n = 0;
    $covered = $end;
    foreach (array_chunk(google_windows($start, $end, 30), 3) as $batch) {
        $req = fn(array $w, int $row): array => ['POST', gsc_query_url($site), $query + ['startDate' => $w[0], 'endDate' => $w[1], 'rowLimit' => 25000, 'startRow' => $row, 'dataState' => 'all'], 120];
        $res = google_api_multi(array_map(fn($w) => $req($w, 0), $batch));
        foreach ($batch as $i => $w) {
            [$status, $json] = $res[$i];
            unset($res[$i]);
            for ($row = 0; ; $row += 25000) {
                if ($row > 0) {
                    [$status, $json] = google_api(...$req($w, $row));
                }
                if ($status !== 200) {
                    return ['error' => google_error($status, $json, 'Google Search Console API')];
                }
                $got = $json['rows'] ?? [];
                unset($json);
                foreach ($got as $r) {
                    $each($r);
                }
                $n += count($got);
                if (count($got) < 25000 || $row >= 75000) {
                    break;
                }
            }
            $covered = $w[0];
            if ($n >= $max) {
                return ['from' => $covered];
            }
        }
    }
    return ['from' => $covered];
}

/** Yesterday where the website is (its time zone, else the workspace's): the last complete day. */
function google_last_day($websiteId): string
{
    $tz = null;
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && is_scalar($websiteId) && (string) ($w['id'] ?? '') === (string) $websiteId) {
            $tz = $w['timezone'] ?? null;
        }
    }
    foreach ([$tz, ((array) (state_read('sitelift_global_settings') ?? []))['timezone'] ?? null, 'Asia/Kolkata'] as $z) {
        try {
            if (is_string($z) && $z !== '') {
                return (new DateTimeImmutable('yesterday', new DateTimeZone($z)))->format('Y-m-d');
            }
        } catch (Throwable $e) {
            continue; // not a time zone
        }
    }
    return gmdate('Y-m-d', strtotime('-1 day'));
}

/**
 * Search Console RE2 pattern for every URL of one page: any host of the property, the path with or without a
 * trailing slash, percent-encoded or not, with any query string or fragment.
 */
function gsc_page_regex(string $path): string
{
    $q = fn(string $s) => preg_replace('/[^A-Za-z0-9_\/%~ \x80-\xff]/', '\\\\$0', $s);
    if ($path === '/') {
        return '^https?://[^/]+/?([?#].*)?$';
    }
    $alts = [$q($path)];
    $enc = implode('/', array_map('rawurlencode', explode('/', $path)));
    if ($enc !== $path) {
        $alts[] = $q($enc);
    }
    return '^https?://[^/]+(' . implode('|', $alts) . ')/?([?#].*)?$';
}

/**
 * One page's Search Console numbers for two periods, read live: page totals (every query, anonymised ones
 * included) and the per-query rows Google reports for the page. The difference between the two is what
 * Google leaves out of query rows (anonymised and very rare queries).
 * Returns ['cur' => side, 'prev' => side]; side: clicks, impressions, position, queries [[query, clicks, impressions, position]], truncated.
 */
function google_page_queries_data(array $b): array
{
    $site = trim((string) (is_string($b['siteUrl'] ?? null) ? $b['siteUrl'] : ''));
    $page = trim((string) (is_string($b['page'] ?? null) ? $b['page'] : ''));
    if ($site === '' || strlen($site) > 300) {
        return ['__error' => [422, 'MISSING_SOURCE', 'Choose a Search Console property for this website first.']];
    }
    if ($page === '' || strlen($page) > 2000) {
        return ['__error' => [422, 'BAD_REQUEST', 'page is required.']];
    }
    $win = [];
    foreach (['cur', 'prev'] as $k) {
        $w = $b[$k] ?? null;
        if (!is_array($w) || count($w) !== 2 || !is_string($w[0] ?? null) || !is_string($w[1] ?? null) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $w[0]) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $w[1]) || $w[0] > $w[1]) {
            return ['__error' => [422, 'BAD_REQUEST', "{$k} must be [from, to] dates (YYYY-MM-DD)."]];
        }
        $win[$k] = $w;
    }
    try {
        google_access_token();
    } catch (Throwable $e) {
        return ['error' => ['message' => $e->getMessage()]];
    }
    $url = gsc_query_url($site);
    $filter = [['filters' => [['dimension' => 'page', 'operator' => 'includingRegex', 'expression' => gsc_page_regex(page_path_key($page))]]]];
    $reqs = [];
    foreach ($win as $k => [$from, $to]) {
        $base = ['startDate' => $from, 'endDate' => $to, 'type' => 'web', 'dataState' => 'all', 'dimensionFilterGroups' => $filter];
        $reqs[$k . ':t'] = ['POST', $url, $base + ['dimensions' => ['page'], 'rowLimit' => 1000], 120];
        $reqs[$k . ':q'] = ['POST', $url, $base + ['dimensions' => ['query'], 'rowLimit' => 25000], 120];
    }
    $res = google_api_multi($reqs);
    $out = [];
    foreach (array_keys($win) as $k) {
        foreach (['t', 'q'] as $part) {
            [$status, $json] = $res["{$k}:{$part}"] ?? [0, null];
            if ($status !== 200) {
                return ['error' => google_error((int) $status, $json, 'Google Search Console API')];
            }
        }
        $c = 0;
        $i = 0;
        $pw = 0.0;
        foreach (($res["{$k}:t"][1]['rows'] ?? []) as $r) {
            $c += (int) $r['clicks'];
            $i += (int) $r['impressions'];
            $pw += (float) ($r['position'] ?? 0) * max(1, (int) $r['impressions']);
        }
        $qs = [];
        foreach (($res["{$k}:q"][1]['rows'] ?? []) as $r) {
            $qs[] = [(string) $r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], round((float) ($r['position'] ?? 0), 1)];
        }
        $out[$k] = ['clicks' => $c, 'impressions' => $i, 'position' => $i > 0 ? round($pw / $i, 1) : null, 'queries' => $qs, 'truncated' => count($qs) >= 25000];
    }
    return $out;
}

/** "/path" of a URL: no host, query or hash, decoded, without a trailing slash (except "/"). */
function page_path_key(string $url): string
{
    $p = preg_match('#^https?://[^/?\#]+([^?\#]*)#i', $url, $m) ? $m[1] : preg_replace('/[?#].*$/s', '', $url);
    $p = rawurldecode((string) $p);
    if ($p === '' || $p[0] !== '/') {
        $p = '/' . $p;
    }
    return strlen($p) > 1 ? (rtrim($p, '/') ?: '/') : $p;
}

function strip_tracking_params(string $url): string
{
    $url = preg_replace('/#.*$/s', '', $url);
    $q = strpos($url, '?');
    if ($q === false) {
        return $url;
    }
    $keep = [];
    foreach (explode('&', substr($url, $q + 1)) as $part) {
        if ($part === '') {
            continue;
        }
        $name = strtolower(urldecode(explode('=', $part, 2)[0]));
        if (preg_match('/^(utm_[a-z0-9_]*|gclid|gclsrc|gbraid|wbraid|fbclid|msclkid|dclid|yclid|twclid|ttclid|li_fat_id|mc_cid|mc_eid|_ga|_gl|_hsenc|_hsmi|srsltid|igshid|ref_src|si)$/', $name)) {
            continue;
        }
        $keep[] = $part;
    }
    return substr($url, 0, $q) . ($keep ? '?' . implode('&', $keep) : '');
}

/**
 * Merge Search Console rows whose page differs only by tracking parameters.
 * $keyCols: leading key columns (page column already cleaned); then clicks, impressions, ctr, position.
 */
function gsc_merge_rows(array $rows, int $keyCols): array
{
    $acc = [];
    foreach ($rows as $r) {
        $k = implode("\x1f", array_slice($r, 0, $keyCols));
        [$c, $i, , $p] = array_slice($r, $keyCols, 4);
        if (!isset($acc[$k])) {
            $acc[$k] = [array_slice($r, 0, $keyCols), 0, 0, 0.0, 0];
        }
        $a = &$acc[$k];
        $a[1] += $c;
        $a[2] += $i;
        $a[3] += $p * max(1, $i);
        $a[4] += max(1, $i);
        unset($a);
    }
    $out = [];
    foreach ($acc as [$keys, $c, $i, $pw, $pi]) {
        $out[] = array_merge($keys, [$c, $i, $i > 0 ? round($c / $i, 4) : 0, $pi > 0 ? round($pw / $pi, 1) : 0]);
    }
    return $out;
}

/**
 * Fetch GSC + GA4 data for one website and return compact rows.
 * Returns the response array, or ['__error' => [status, code, message]] when the request cannot run.
 * GSC rows: [date, query, page, clicks, impressions, ctr, position]
 * GSC pages: [page, clicks, impressions, ctr, position], last 90 days; null + pagesError when only that request failed
 * gsc.from / ga4.from: first day the rows cover (later than startDate when a very large website reaches the row limit)
 * GA4 rows: [date, landingPage, channelGroup, sessions, users, engagedSessions, engagementRate, keyEvents]
 */
function google_fetch_data(array $b): array
{
    try {
        google_access_token();
    } catch (Throwable $e) {
        return ['__error' => [400, 'NOT_CONNECTED', $e->getMessage()]];
    }
    $days = max(7, min(480, (int) ($b['days'] ?? 90)));
    $end = google_last_day($b['websiteId'] ?? null);
    $start = gmdate('Y-m-d', strtotime($end . ' -' . ($days - 1) . ' days'));
    $out = ['startDate' => $start, 'endDate' => $end];

    $site = trim((string) ($b['siteUrl'] ?? ''));
    if ($site !== '') {
        $rows = [];
        $r = gsc_rows_by_window($site, $start, $end, ['dimensions' => ['date', 'query', 'page']], 100000, function (array $r) use (&$rows) {
            $rows[] = [$r['keys'][0], $r['keys'][1], strip_tracking_params((string) $r['keys'][2]), (int) $r['clicks'], (int) $r['impressions'], round((float) $r['ctr'], 4), round((float) $r['position'], 1)];
        });
        if (isset($r['error'])) {
            $out['gsc'] = $r;
        } else {
            // The page list always describes the last 90 days, also when more history is fetched.
            $pagesFrom = max($start, gmdate('Y-m-d', strtotime($end . ' -89 days')));
            $out['gsc'] = ['rows' => gsc_merge_rows($rows, 3), 'from' => $r['from'], 'pages' => null, 'pagesFrom' => $pagesFrom];
            unset($rows);
            [$status, $json] = gsc_query($site, ['startDate' => $pagesFrom, 'endDate' => $end, 'dimensions' => ['page'], 'rowLimit' => 25000, 'dataState' => 'all']);
            if ($status === 200) {
                $pages = [];
                foreach (($json['rows'] ?? []) as $p) {
                    $pages[] = [strip_tracking_params((string) $p['keys'][0]), (int) $p['clicks'], (int) $p['impressions'], round((float) $p['ctr'], 4), round((float) $p['position'], 1)];
                }
                $out['gsc']['pages'] = gsc_merge_rows($pages, 1);
            } else {
                $out['gsc']['pagesError'] = google_error($status, $json, 'Google Search Console API');
            }
        }
    }

    $pid = clean_property_id((string) ($b['propertyId'] ?? ''));
    if ($pid !== '') {
        $metricSets = [['sessions', 'totalUsers', 'engagedSessions', 'engagementRate', 'keyEvents'], ['sessions', 'totalUsers', 'engagedSessions', 'engagementRate', 'conversions']];
        $rows = [];
        $err = null;
        foreach ($metricSets as $metrics) {
            $rows = [];
            $err = null;
            $from = $end;
            // Two months at a time, newest first; stops after a complete part once there are 100,000 rows.
            foreach (google_windows($start, $end, 60) as [$ws, $we]) {
                for ($offset = 0; $offset < 200000; $offset += 50000) {
                    [$status, $json] = ga4_run_report($pid, [
                        'dateRanges' => [['startDate' => $ws, 'endDate' => $we]],
                        // Landing page, not pagePath: with pagePath GA4 counts a session once for every page it viewed,
                        // so the sum is far above the real session count. Landing page sessions add up to the property total.
                        'dimensions' => [['name' => 'date'], ['name' => 'landingPage'], ['name' => 'sessionDefaultChannelGroup']],
                        'metrics' => array_map(fn($m) => ['name' => $m], $metrics),
                        'limit' => 50000, 'offset' => $offset,
                    ]);
                    if ($status !== 200) {
                        $err = google_error($status, $json, 'Google Analytics Data API');
                        break 2;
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
                $from = $ws;
                if (count($rows) >= 100000) {
                    break;
                }
            }
            if (!$err || stripos($err['message'], 'keyEvents') === false) {
                break;
            }
        }
        $out['ga4'] = $err ? ['error' => $err] : ['rows' => $rows, 'from' => $from];
    }
    return $out;
}

/**
 * AI & search visibility data that the main sync does not cover.
 * aiReferrals.rows: [date, sessionSource, landingPage, sessions, engagedSessions, keyEvents]   (GA4)
 * searchTypes[type]: [date, clicks, impressions, position|null]   (Search Console, type = discover, googleNews, news, image, video, webMultimodal)
 * branded.rows: [date, 'BRANDED'|'NON_BRANDED', clicks, impressions, position]   (Search Console brandedClassification)
 * Returns the response array, or ['__error' => [status, code, message]] on a validation / connection error.
 * The Search Console queries and the first GA4 query run in parallel.
 */
function google_extras_data(array $b): array
{
    foreach (['siteUrl', 'propertyId'] as $k) {
        if (isset($b[$k]) && !is_string($b[$k])) {
            return ['__error' => [422, 'BAD_REQUEST', "{$k} must be a string."]];
        }
    }
    if (isset($b['days']) && !is_numeric($b['days'])) {
        return ['__error' => [422, 'BAD_REQUEST', 'days must be a number.']];
    }
    $site = trim((string) ($b['siteUrl'] ?? ''));
    $pid = clean_property_id((string) ($b['propertyId'] ?? ''));
    if ($site === '' && $pid === '') {
        return ['__error' => [422, 'MISSING_SOURCE', 'Choose a Search Console property and/or GA4 property for this website first.']];
    }
    if (strlen($site) > 300) {
        return ['__error' => [422, 'BAD_REQUEST', 'siteUrl is too long.']];
    }
    try {
        google_access_token();
    } catch (Throwable $e) {
        return ['__error' => [400, 'NOT_CONNECTED', $e->getMessage()]];
    }
    $days = max(7, min(480, (int) ($b['days'] ?? 90)));
    $end = google_last_day($b['websiteId'] ?? null);
    $start = gmdate('Y-m-d', strtotime($end . ' -' . ($days - 1) . ' days'));
    $out = ['startDate' => $start, 'endDate' => $end];

    $types = ['discover', 'googleNews', 'news', 'image', 'video', 'webMultimodal'];
    $reqs = [];
    if ($site !== '') {
        $url = gsc_query_url($site);
        foreach ($types as $t) {
            $reqs['type:' . $t] = ['POST', $url, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date'], 'type' => $t, 'dataState' => 'all', 'rowLimit' => 25000], 120];
        }
        // Site totals per day (property aggregation, includes anonymised queries): the numbers Search Console shows.
        $reqs['web'] = ['POST', $url, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date'], 'type' => 'web', 'dataState' => 'all', 'rowLimit' => 25000], 120];
        $reqs['branded'] = ['POST', $url, ['startDate' => $start, 'endDate' => $end, 'dimensions' => ['date', 'brandedClassification'], 'type' => 'web', 'dataState' => 'all', 'rowLimit' => 25000], 120];
        // Rank estimates per country and device: the tracked keywords only, last 28 days, split by country/device/page.
        $segStart = gmdate('Y-m-d', strtotime($end . ' -27 days'));
        foreach (gsc_keyword_regex_chunks($b['keywords'] ?? []) as $i => $rx) {
            $reqs['seg:' . $i] = ['POST', $url, [
                'startDate' => $segStart, 'endDate' => $end, 'type' => 'web', 'dataState' => 'all', 'rowLimit' => 25000,
                'dimensions' => ['query', 'country', 'device', 'page'],
                'dimensionFilterGroups' => [['filters' => [['dimension' => 'query', 'operator' => 'includingRegex', 'expression' => $rx]]]],
            ], 120];
        }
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
    // GA4 totals per day and channel (no page dimension, so nothing is lost to row limits): the numbers GA4 shows.
    $chReq = fn(int $set): array => ['POST', ga4_report_url($pid), [
        'dateRanges' => [['startDate' => $start, 'endDate' => $end]],
        'dimensions' => [['name' => 'date'], ['name' => 'sessionDefaultChannelGroup']],
        'metrics' => array_map(fn($m) => ['name' => $m], [['sessions', 'totalUsers', 'engagedSessions', 'keyEvents'], ['sessions', 'totalUsers', 'engagedSessions', 'conversions']][$set]),
        'limit' => 25000,
    ], 120];
    if ($ga4Valid) {
        $reqs['ga4'] = $ga4Req();
        $reqs['ga4ch'] = $chReq(0);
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

    if ($ga4Valid) {
        [$status, $json] = $res['ga4ch'];
        if ($status === 400 && stripos(json_encode($json) ?: '', 'keyEvents') !== false) {
            [$m, $u, $body, $t] = $chReq(1);
            [$status, $json] = google_api($m, $u, $body, $t);
        }
        if ($status !== 200) {
            $out['channelDaily'] = ['error' => google_error($status, $json, 'Google Analytics Data API')];
        } else {
            $rows = [];
            foreach (($json['rows'] ?? []) as $r) {
                $d = $r['dimensionValues'];
                $mv = $r['metricValues'];
                $date = $d[0]['value'];
                $rows[] = [substr($date, 0, 4) . '-' . substr($date, 4, 2) . '-' . substr($date, 6, 2), (string) ($d[1]['value'] ?: 'Unassigned'), (int) $mv[0]['value'], (int) $mv[1]['value'], (int) $mv[2]['value'], round((float) $mv[3]['value'], 2)];
            }
            $out['channelDaily'] = ['rows' => $rows];
        }
    }

    if ($site !== '') {
        [$status, $json] = $res['web'];
        if ($status !== 200) {
            $out['webDaily'] = ['error' => google_error($status, $json, 'Google Search Console API')];
        } else {
            $list = [];
            foreach (($json['rows'] ?? []) as $r) {
                $list[] = [$r['keys'][0], (int) $r['clicks'], (int) $r['impressions'], isset($r['position']) ? round((float) $r['position'], 1) : null];
            }
            $out['webDaily'] = ['rows' => $list];
        }
        $out['pageDaily'] = gsc_page_daily($site, $start, $end);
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

        $segKeys = array_values(array_filter(array_keys($res), fn($k) => strpos((string) $k, 'seg:') === 0));
        if ($segKeys) {
            $segRows = [];
            $segErr = null;
            foreach ($segKeys as $k) {
                [$status, $json] = $res[$k];
                if ($status !== 200) {
                    $segErr = google_error($status, $json, 'Google Search Console API');
                    continue;
                }
                foreach (($json['rows'] ?? []) as $r) {
                    // [query, country (ISO alpha-3, lower case), device (MOBILE/DESKTOP/TABLET), page, clicks, impressions, position]
                    $segRows[] = [(string) $r['keys'][0], strtolower((string) $r['keys'][1]), strtoupper((string) $r['keys'][2]), (string) $r['keys'][3], (int) $r['clicks'], (int) $r['impressions'], round((float) ($r['position'] ?? 0), 1)];
                }
            }
            $out['rankSegments'] = $segErr && !$segRows
                ? ['error' => $segErr]
                : ['startDate' => gmdate('Y-m-d', strtotime($end . ' -27 days')), 'endDate' => $end, 'rows' => $segRows];
        }
    }
    return $out;
}

/**
 * Turn tracked keywords into Search Console query regexes (RE2, exact match, case-insensitive like GSC's
 * lower-cased queries), split so each expression stays well under the API's length limit.
 * @return string[]
 */
function gsc_keyword_regex_chunks($keywords): array
{
    if (!is_array($keywords)) {
        return [];
    }
    $terms = [];
    foreach (array_slice($keywords, 0, 1000) as $k) {
        if (!is_string($k)) {
            continue;
        }
        $k = mb_strtolower(trim(preg_replace('/\s+/u', ' ', $k)));
        if ($k !== '' && mb_strlen($k) <= 200) {
            $terms[$k] = addcslashes($k, '\\.+*?[](){}^$|');
        }
    }
    $chunks = [];
    $cur = [];
    $len = 0;
    foreach ($terms as $t) {
        if ($cur && $len + strlen($t) + 1 > 3500) {
            $chunks[] = '^(' . implode('|', $cur) . ')$';
            $cur = [];
            $len = 0;
        }
        $cur[] = $t;
        $len += strlen($t) + 1;
    }
    if ($cur) {
        $chunks[] = '^(' . implode('|', $cur) . ')$';
    }
    return array_slice($chunks, 0, 10);
}

