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
        ],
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
        throw new RuntimeException($msg . ' Please sign in with Google again in Settings → Google Connection.');
    }
    return [$json['access_token'], time() + (int) ($json['expires_in'] ?? 3600) - 120];
}

/** Returns a valid access token for the active connection, or throws. */
function google_access_token(bool $forceRefresh = false): string
{
    $cfg = google_config();
    $mode = $cfg['mode'];
    if ($mode === 'service_account') {
        if (!$cfg['serviceAccount']) {
            throw new RuntimeException('No Google service account is connected yet. Go to Settings → Google Connection and upload your service account key.');
        }
        $identity = 'sa:' . $cfg['serviceAccount']['client_email'];
    } else {
        if (empty($cfg['oauth']['refreshToken'])) {
            throw new RuntimeException('Google sign-in is not connected yet. Go to Settings → Google Connection and click "Sign in with Google".');
        }
        $identity = 'oauth:' . ($cfg['oauth']['clientId'] ?? '');
    }
    $cache = $cfg['tokenCache'];
    if (!$forceRefresh && ($cache['identity'] ?? '') === $identity && ($cache['exp'] ?? 0) > time()) {
        return $cache['token'];
    }
    [$token, $exp] = $mode === 'service_account'
        ? service_account_token($cfg['serviceAccount'])
        : oauth_refresh_token($cfg['oauth']);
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
            ? 'Google rejected the credentials. Reconnect your Google account in Settings → Google Connection.'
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

/** Call a Google API with the stored credentials. Returns [status, json]. Retries once on 401. */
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
            return $p['propertyId'];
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
            $match = $pid;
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
