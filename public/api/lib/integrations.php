<?php
declare(strict_types=1);

/*
 * Shared keyword-data integrations (see docs/INTEGRATIONS.md for the PHP contract).
 *
 *   integrations.php  settings, secrets, outbound HTTP (timeouts, retries, pacing), cache, routes,
 *                     kw_volume_lookup() (Google Ads, else Bing, else none)
 *   integ_geo.php     ISO country / language to Google Ads geoTargetConstants / languageConstants
 *   integ_ads.php     Google Ads API Keyword Planner: kw_volumes(), kw_ideas(), OAuth / service account
 *   integ_bing.php    Bing Webmaster keyword stats and related keywords
 *   integ_public.php  Wikipedia pageviews, Wikidata, extra autocomplete, Trends RSS + alpha API,
 *                     Google Web Risk, Stack Exchange
 *
 * Files under data_dir()/integrations/:
 *   settings.json  configuration and secrets (API keys, the Google Ads refresh token). Never sent to the
 *                  browser: integ_public_settings() masks every secret and drops the refresh token.
 *   runtime.json   access-token cache, pending sign-in state, last test results, back-off timers
 *   pace.json      next allowed request time per outbound bucket (host or Ads customer)
 *   cache/<ns>/<xx>/<sha1>.json  cached answers (TTL per namespace)
 *
 * Any module may require_once this file and call the functions directly; nothing here prints output
 * except integrations_route() and the Google Ads OAuth callback.
 */

require_once __DIR__ . '/google.php';
require_once __DIR__ . '/pagespeed.php';
require_once __DIR__ . '/integ_geo.php';
require_once __DIR__ . '/integ_ads.php';
require_once __DIR__ . '/integ_bing.php';
require_once __DIR__ . '/integ_public.php';

const INTEG_CONNECT_TIMEOUT = 5;
const INTEG_TIMEOUT = 15;
const INTEG_MAX_RETRIES = 2;
const INTEG_MAX_KEYWORDS = 1000;
const INTEG_MAX_KEYWORD_LEN = 80;
const INTEG_MASK = '••••••••';
const INTEG_UA = 'SiteliftSEO/2.0';

/** Display labels: Measured / Third party / Estimated convention. */
const INTEG_LABELS = [
    'google_ads' => ['kind' => 'third_party', 'short' => 'Google Ads (rounded)', 'label' => 'Third party: Google Ads (rounded)'],
    'bing' => ['kind' => 'third_party', 'short' => 'Bing searches only', 'label' => 'Third party: Bing (Bing searches only)'],
    'wikipedia' => ['kind' => 'measured', 'short' => 'Wikipedia pageviews', 'label' => 'Measured: Wikipedia pageviews (proxy for interest)'],
    'wikidata' => ['kind' => 'third_party', 'short' => 'Wikidata', 'label' => 'Third party: Wikidata'],
    'trends' => ['kind' => 'third_party', 'short' => 'Google Trends (relative 0-100)', 'label' => 'Third party: Google Trends (relative 0-100)'],
    'trends_rss' => ['kind' => 'third_party', 'short' => 'Google Trends, Trending now', 'label' => 'Third party: Google Trends, Trending now'],
    'webrisk' => ['kind' => 'third_party', 'short' => 'Google Web Risk', 'label' => 'Third party: Google Web Risk'],
    'stackexchange' => ['kind' => 'third_party', 'short' => 'Stack Exchange', 'label' => 'Third party: Stack Exchange'],
    'autocomplete' => ['kind' => 'third_party', 'short' => 'Autocomplete', 'label' => 'Third party: autocomplete suggestions'],
    'none' => ['kind' => 'none', 'short' => 'n/a', 'label' => 'No volume source connected'],
];

/* --------------------------------- Settings --------------------------------- */

function integ_defaults(): array
{
    return [
        'ads' => [
            'customerId' => '', 'loginCustomerId' => '', 'apiVersion' => 'v26', 'auth' => 'oauth',
            'clientId' => '', 'clientSecret' => '', 'refreshToken' => '', 'email' => '', 'connectedAt' => null,
            'scopes' => [], 'historyMonths' => 24, 'network' => 'GOOGLE_SEARCH',
        ],
        'bing' => ['apiKey' => ''],
        'wikipedia' => ['enabled' => true],
        'autocomplete' => ['enabled' => true, 'youtube' => true, 'bing' => true, 'duckduckgo' => true, 'amazon' => false],
        'trendsRss' => ['enabled' => true],
        'trendsApi' => ['enabled' => false, 'endpoint' => ''],
        'webrisk' => ['enabled' => false],
        'stackexchange' => ['enabled' => false, 'key' => '', 'authStyle' => 'auto'],
        'siteUrl' => '',
    ];
}

/** Integration ids and the secret fields each one stores (masked when returned). */
const INTEG_SECRETS = ['ads' => ['clientSecret', 'refreshToken'], 'bing' => ['apiKey'], 'stackexchange' => ['key']];

function integ_settings(): array
{
    static $cache = null;
    if (isset($GLOBALS['__integ_settings_dirty'])) {
        $cache = null;
        unset($GLOBALS['__integ_settings_dirty']);
    }
    if ($cache !== null) {
        return $cache;
    }
    $s = read_json('integrations/settings.json', []);
    $s = is_array($s) ? $s : [];
    $out = integ_defaults();
    foreach ($out as $k => $v) {
        if (is_array($v) && is_array($s[$k] ?? null)) {
            $out[$k] = array_merge($v, array_intersect_key($s[$k], $v));
        } elseif (!is_array($v) && isset($s[$k]) && is_string($s[$k])) {
            $out[$k] = $s[$k];
        }
    }
    return $cache = $out;
}

function integ_write_settings(array $s): void
{
    integ_ensure_dir('');
    write_json('integrations/settings.json', $s);
    $GLOBALS['__integ_settings_dirty'] = true;
}

/** Runtime data (token cache, pending sign-in, test results, back-off). */
function integ_runtime(): array
{
    $r = read_json('integrations/runtime.json', []);
    return is_array($r) ? $r : [];
}

/** Read-modify-write runtime.json under a lock. $fn gets the current array and returns the new one. */
function integ_runtime_update(callable $fn): array
{
    integ_ensure_dir('');
    return with_lock('integ-runtime', function () use ($fn) {
        $next = $fn(integ_runtime());
        write_json('integrations/runtime.json', $next);
        return $next;
    });
}

function integ_ensure_dir(string $sub): string
{
    $d = data_dir() . '/integrations' . ($sub !== '' ? '/' . $sub : '');
    if (!is_dir($d)) {
        @mkdir($d, 0700, true);
    }
    return $d;
}

function integ_mask(string $v): string
{
    return $v === '' ? '' : INTEG_MASK . (strlen($v) >= 16 ? substr($v, -4) : '');
}

function integ_is_masked($v): bool
{
    return is_string($v) && strpos($v, INTEG_MASK) === 0;
}

/** The public URL of this install, used as the contact in User-Agents (never a personal email). */
function integ_site_url(): string
{
    $u = (string) (integ_settings()['siteUrl'] ?? '');
    if ($u === '' && !empty($_SERVER['HTTP_HOST'])) {
        $u = base_url();
    }
    return preg_match('#^https?://[^\s]+$#', $u) ? $u : 'https://sitelift.invalid';
}

function integ_now(): int
{
    return isset($GLOBALS['__integ_now']) ? (int) $GLOBALS['__integ_now'] : time();
}

/* ------------------------------ Status / public ------------------------------ */

/** Last test result per integration: ['ok'=>bool,'message'=>string,'at'=>iso]. */
function integ_set_status(string $id, bool $ok, string $message): void
{
    integ_runtime_update(function (array $r) use ($id, $ok, $message) {
        $r['status'][$id] = ['ok' => $ok, 'message' => integ_redact(mb_substr($message, 0, 600)), 'at' => gmdate('c', integ_now())];
        return $r;
    });
}

function integ_state(string $id, bool $configured, bool $enabled = true): array
{
    $st = integ_runtime()['status'][$id] ?? null;
    if (!$enabled) {
        return ['state' => 'off', 'message' => null, 'at' => null];
    }
    if (!$configured) {
        return ['state' => 'not_set_up', 'message' => null, 'at' => null];
    }
    if (is_array($st) && empty($st['ok'])) {
        return ['state' => 'error', 'message' => (string) ($st['message'] ?? ''), 'at' => $st['at'] ?? null];
    }
    return ['state' => 'connected', 'message' => is_array($st) ? (string) ($st['message'] ?? '') : null, 'at' => is_array($st) ? ($st['at'] ?? null) : null];
}

/** Settings for the Settings page: secrets masked, the refresh token never included. */
function integ_public_settings(): array
{
    $s = integ_settings();
    $a = $s['ads'];
    $client = ads_client();
    $rt = integ_runtime();
    $adsConfigured = ads_connected();
    $adsState = integ_state('ads', $adsConfigured);
    if ($adsConfigured && !empty($rt['adsNeedsReauth']) && $a['auth'] === 'oauth') {
        $adsState = ['state' => 'error', 'message' => 'Google refused the saved sign-in (expired or revoked). Sign in with Google again.', 'at' => $rt['adsNeedsReauth']];
    }
    $saEmail = (string) ((google_config()['serviceAccount'] ?? [])['client_email'] ?? '');
    return [
        'ads' => [
            'customerId' => $a['customerId'], 'loginCustomerId' => $a['loginCustomerId'], 'apiVersion' => $a['apiVersion'],
            'auth' => $a['auth'], 'historyMonths' => (int) $a['historyMonths'], 'network' => $a['network'],
            'clientId' => $a['clientId'], 'clientSecret' => integ_mask($a['clientSecret']),
            'usesWorkspaceClient' => $client['source'] === 'workspace', 'hasOAuthClient' => $client['id'] !== '' && $client['secret'] !== '',
            'signedIn' => $a['refreshToken'] !== '', 'email' => $a['email'], 'connectedAt' => $a['connectedAt'],
            'scopes' => array_values((array) $a['scopes']),
            'serviceAccountEmail' => $saEmail,
            'redirectUri' => oauth_redirect_uri(),
        ] + $adsState,
        'bing' => ['apiKey' => integ_mask($s['bing']['apiKey'])] + integ_state('bing', $s['bing']['apiKey'] !== ''),
        'wikipedia' => ['enabled' => (bool) $s['wikipedia']['enabled'], 'userAgent' => integ_wiki_user_agent()] + integ_state('wikipedia', true, (bool) $s['wikipedia']['enabled']),
        'autocomplete' => $s['autocomplete'] + integ_state('autocomplete', true, (bool) $s['autocomplete']['enabled']),
        'trendsRss' => ['enabled' => (bool) $s['trendsRss']['enabled']] + integ_state('trendsRss', true, (bool) $s['trendsRss']['enabled']),
        'trendsApi' => ['enabled' => (bool) $s['trendsApi']['enabled'], 'endpoint' => $s['trendsApi']['endpoint'], 'hasScope' => in_array(TRENDS_SCOPE, (array) $a['scopes'], true)]
            + integ_state('trendsApi', $s['trendsApi']['endpoint'] !== '', (bool) $s['trendsApi']['enabled']),
        'webrisk' => ['enabled' => (bool) $s['webrisk']['enabled'], 'hasGoogleApiKey' => google_api_key() !== '']
            + integ_state('webrisk', google_api_key() !== '', (bool) $s['webrisk']['enabled']),
        'stackexchange' => ['enabled' => (bool) $s['stackexchange']['enabled'], 'key' => integ_mask($s['stackexchange']['key']), 'authStyle' => $s['stackexchange']['authStyle']]
            + integ_state('stackexchange', true, (bool) $s['stackexchange']['enabled']),
    ];
}

/** What the browser needs to decide what to show (any signed-in user; no secrets, no ids). */
function integ_public_status(): array
{
    $s = integ_settings();
    $src = kw_volume_source();
    return [
        'volumeSource' => $src,
        'volumeLabel' => INTEG_LABELS[$src]['label'],
        'volumeShortLabel' => INTEG_LABELS[$src]['short'],
        'ideas' => ads_connected(),
        'autocomplete' => [
            'enabled' => (bool) $s['autocomplete']['enabled'],
            'sources' => ['google' => true] + array_map('boolval', array_intersect_key($s['autocomplete'], array_flip(['youtube', 'bing', 'duckduckgo', 'amazon']))),
        ],
        'wikipedia' => (bool) $s['wikipedia']['enabled'],
        'trendsRss' => (bool) $s['trendsRss']['enabled'],
        'trendsEmbed' => true,
        'trendsApi' => (bool) $s['trendsApi']['enabled'] && $s['trendsApi']['endpoint'] !== '',
        'webrisk' => (bool) $s['webrisk']['enabled'] && google_api_key() !== '',
        'stackexchange' => (bool) $s['stackexchange']['enabled'],
        'labels' => INTEG_LABELS,
    ];
}

/**
 * Apply a settings patch from the Settings page. Unknown fields are ignored; a masked secret keeps the
 * saved one; an empty string clears it. Returns [newSettings, changedLabels[]] or throws InvalidArgumentException.
 */
function integ_apply_patch(array $cur, array $b): array
{
    $next = $cur;
    $changed = [];
    $str = fn($v, int $max = 200) => is_scalar($v) ? mb_substr(trim((string) $v), 0, $max) : '';
    $secret = function (string $grp, string $f) use (&$next, &$changed, $b, $str) {
        if (!array_key_exists($f, (array) ($b[$grp] ?? []))) {
            return;
        }
        $v = $b[$grp][$f];
        if (integ_is_masked($v)) {
            return;
        }
        $v = $str($v, 500);
        if ($v !== '' && preg_match('/\s/', $v)) {
            throw new InvalidArgumentException('Keys cannot contain spaces.');
        }
        if ($v !== $next[$grp][$f]) {
            $next[$grp][$f] = $v;
            $changed[] = $grp . '.' . $f . ($v === '' ? ' removed' : ' changed');
        }
    };
    $bool = function (string $grp, string $f) use (&$next, &$changed, $b) {
        if (array_key_exists($f, (array) ($b[$grp] ?? [])) && is_bool($b[$grp][$f]) && $b[$grp][$f] !== (bool) $next[$grp][$f]) {
            $next[$grp][$f] = $b[$grp][$f];
            $changed[] = $grp . '.' . $f . ' ' . ($b[$grp][$f] ? 'on' : 'off');
        }
    };
    $plain = function (string $grp, string $f, $v) use (&$next, &$changed) {
        if ($v !== $next[$grp][$f]) {
            $next[$grp][$f] = $v;
            $changed[] = $grp . '.' . $f;
        }
    };

    if (is_array($b['ads'] ?? null)) {
        $a = $b['ads'];
        foreach (['customerId' => 'Customer ID', 'loginCustomerId' => 'Manager (login) customer ID'] as $f => $label) {
            if (array_key_exists($f, $a)) {
                $v = preg_replace('/[\s-]/', '', $str($a[$f], 40)) ?? '';
                if ($v !== '' && !preg_match('/^\d{10}$/', $v)) {
                    throw new InvalidArgumentException($label . ' must be 10 digits, for example 123-456-7890.');
                }
                $plain('ads', $f, $v);
            }
        }
        if (array_key_exists('apiVersion', $a)) {
            $v = strtolower($str($a['apiVersion'], 10)) ?: 'v26';
            if (!preg_match('/^v\d{2,3}$/', $v)) {
                throw new InvalidArgumentException('API version looks like v26.');
            }
            $plain('ads', 'apiVersion', $v);
        }
        if (array_key_exists('auth', $a)) {
            $plain('ads', 'auth', $a['auth'] === 'service_account' ? 'service_account' : 'oauth');
        }
        if (array_key_exists('historyMonths', $a)) {
            if (!is_numeric($a['historyMonths'])) {
                throw new InvalidArgumentException('History months must be a number between 12 and 48.');
            }
            $plain('ads', 'historyMonths', max(12, min(48, (int) $a['historyMonths'])));
        }
        if (array_key_exists('network', $a)) {
            $plain('ads', 'network', $a['network'] === 'GOOGLE_SEARCH_AND_PARTNERS' ? 'GOOGLE_SEARCH_AND_PARTNERS' : 'GOOGLE_SEARCH');
        }
        if (array_key_exists('clientId', $a)) {
            $v = $str($a['clientId'], 200);
            if ($v !== '' && !preg_match('/\.apps\.googleusercontent\.com$/', $v)) {
                throw new InvalidArgumentException('The OAuth Client ID should end with ".apps.googleusercontent.com".');
            }
            if ($v !== $next['ads']['clientId']) {
                // A different OAuth client cannot use the old refresh token.
                $next['ads']['refreshToken'] = '';
                $next['ads']['email'] = '';
                $next['ads']['connectedAt'] = null;
                $next['ads']['scopes'] = [];
            }
            $plain('ads', 'clientId', $v);
        }
        $secret('ads', 'clientSecret');
    }
    if (is_array($b['bing'] ?? null)) {
        $secret('bing', 'apiKey');
    }
    foreach (['wikipedia', 'trendsRss', 'webrisk'] as $g) {
        if (is_array($b[$g] ?? null)) {
            $bool($g, 'enabled');
        }
    }
    if (is_array($b['autocomplete'] ?? null)) {
        foreach (['enabled', 'youtube', 'bing', 'duckduckgo', 'amazon'] as $f) {
            $bool('autocomplete', $f);
        }
    }
    if (is_array($b['trendsApi'] ?? null)) {
        $bool('trendsApi', 'enabled');
        if (array_key_exists('endpoint', $b['trendsApi'])) {
            $v = $str($b['trendsApi']['endpoint'], 300);
            // Only Google API hosts: the saved endpoint is called with a Google access token.
            if ($v !== '' && !preg_match('#^https://[a-z0-9.-]+\.googleapis\.com/[A-Za-z0-9/_.:%-]+$#', $v)) {
                throw new InvalidArgumentException('The Trends API endpoint must be an https://….googleapis.com/… address from your alpha documentation.');
            }
            $plain('trendsApi', 'endpoint', $v);
        }
    }
    if (is_array($b['stackexchange'] ?? null)) {
        $bool('stackexchange', 'enabled');
        $secret('stackexchange', 'key');
        if (array_key_exists('authStyle', $b['stackexchange'])) {
            $v = (string) $b['stackexchange']['authStyle'];
            $plain('stackexchange', 'authStyle', in_array($v, ['auto', 'header', 'query'], true) ? $v : 'auto');
        }
    }
    return [$next, $changed];
}

/* -------------------------------- Redaction -------------------------------- */

/** Remove every saved secret, access token and key-looking query value from a message. */
function integ_redact(string $s): string
{
    $secrets = [];
    $set = integ_settings();
    foreach (INTEG_SECRETS as $g => $fields) {
        foreach ($fields as $f) {
            $secrets[] = (string) ($set[$g][$f] ?? '');
        }
    }
    $secrets[] = function_exists('google_api_key') ? google_api_key() : '';
    $rt = read_json('integrations/runtime.json', []);
    $secrets[] = (string) (($rt['adsToken'] ?? [])['token'] ?? '');
    $secrets[] = (string) (($rt['trendsToken'] ?? [])['token'] ?? '');
    foreach (array_unique(array_filter($secrets, fn($x) => strlen($x) >= 6)) as $x) {
        $s = str_replace($x, '[redacted]', $s);
    }
    $s = preg_replace('/(\b(?:key|apikey|api_key|access_token|client_secret|refresh_token)=)[^&\s"\']+/i', '$1[redacted]', $s) ?? $s;
    $s = preg_replace('/(Bearer\s+)[A-Za-z0-9._~+\/-]+=*/', '$1[redacted]', $s) ?? $s;
    return preg_replace('/\bya29\.[A-Za-z0-9._-]+/', '[redacted]', $s) ?? $s;
}

/* ------------------------------ Outbound HTTP ------------------------------ */

/**
 * One outbound call with the integration rules: connect timeout 5 s, total 15 s (lower with
 * $opt['timeout']), https only, no redirects unless $opt['follow'], and up to 2 retries with
 * back-off only on HTTP 429 and 5xx (Retry-After honoured up to 8 s).
 * Returns ['status'=>int (0 = network error), 'json'=>?array, 'raw'=>string, 'headers'=>[lower-name=>value],
 * 'error'=>?string (redacted), 'attempts'=>int].
 * Tests can replace the network with $GLOBALS['__integ_transport'] = fn($method, $url, $headers, $body) => [status, raw, headers].
 */
function integ_http(string $method, string $url, array $headers = [], $body = null, array $opt = []): array
{
    $timeout = max(1, min(INTEG_TIMEOUT, (int) ($opt['timeout'] ?? INTEG_TIMEOUT)));
    $retries = max(0, min(INTEG_MAX_RETRIES, (int) ($opt['retries'] ?? INTEG_MAX_RETRIES)));
    if (!preg_match('#^https://#i', $url)) {
        return ['status' => 0, 'json' => null, 'raw' => '', 'headers' => [], 'error' => 'Only https addresses are allowed.', 'attempts' => 0];
    }
    $headers += ['User-Agent' => INTEG_UA . ' (+' . integ_site_url() . ')', 'Accept' => 'application/json'];
    $payload = $body === null ? null : (is_string($body) ? $body : json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    $attempt = 0;
    while (true) {
        $attempt++;
        [$status, $raw, $resHeaders, $err] = integ_http_once($method, $url, $headers, $payload, $timeout, !empty($opt['follow']));
        $retryable = $status === 429 || $status >= 500;
        if (!$retryable || $attempt > $retries) {
            break;
        }
        $wait = isset($resHeaders['retry-after']) && is_numeric($resHeaders['retry-after']) ? (float) $resHeaders['retry-after'] : (2 ** ($attempt - 1));
        $wait = min(8.0, max(0.2, $wait)) + mt_rand(0, 250) / 1000;
        if (empty($GLOBALS['__integ_no_sleep'])) {
            usleep((int) ($wait * 1e6));
        }
    }
    $json = json_decode($raw, true);
    return [
        'status' => $status,
        'json' => is_array($json) ? $json : null,
        'raw' => $raw,
        'headers' => $resHeaders,
        'error' => $err !== '' ? integ_redact($err) : null,
        'attempts' => $attempt,
    ];
}

/** @return array{0:int,1:string,2:array,3:string} */
function integ_http_once(string $method, string $url, array $headers, ?string $payload, int $timeout, bool $follow): array
{
    if (isset($GLOBALS['__integ_transport']) && is_callable($GLOBALS['__integ_transport'])) {
        $r = ($GLOBALS['__integ_transport'])($method, $url, $headers, $payload);
        $h = [];
        foreach ((array) ($r[2] ?? []) as $k => $v) {
            $h[strtolower((string) $k)] = (string) $v;
        }
        return [(int) ($r[0] ?? 0), (string) ($r[1] ?? ''), $h, (string) ($r[3] ?? '')];
    }
    $ch = curl_init();
    $h = [];
    foreach ($headers as $k => $v) {
        $h[] = $k . ': ' . $v;
    }
    $resHeaders = [];
    curl_setopt_array($ch, [
        CURLOPT_URL => $url,
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => INTEG_CONNECT_TIMEOUT,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_HTTPHEADER => $h,
        CURLOPT_FOLLOWLOCATION => $follow,
        CURLOPT_MAXREDIRS => 3,
        CURLOPT_ENCODING => '',
        CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$resHeaders) {
            $p = strpos($line, ':');
            if ($p !== false) {
                $resHeaders[strtolower(trim(substr($line, 0, $p)))] = trim(substr($line, $p + 1));
            }
            return strlen($line);
        },
    ]);
    if (defined('CURLOPT_PROTOCOLS_STR')) {
        curl_setopt($ch, CURLOPT_PROTOCOLS_STR, 'https');
        curl_setopt($ch, CURLOPT_REDIR_PROTOCOLS_STR, 'https');
    } else {
        curl_setopt($ch, CURLOPT_PROTOCOLS, CURLPROTO_HTTPS);
        curl_setopt($ch, CURLOPT_REDIR_PROTOCOLS, CURLPROTO_HTTPS);
    }
    if ($payload !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload);
    }
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = $raw === false ? (curl_error($ch) ?: 'Network error') : '';
    curl_close($ch);
    return [$raw === false ? 0 : $status, $raw === false ? '' : (string) $raw, $resHeaders, $err];
}

/**
 * Keep outbound calls to one bucket (a host, or a Google Ads customer) at least $interval seconds apart,
 * across concurrent PHP requests. Waits when needed; returns false (without reserving a slot) when the
 * wait would exceed $maxWait seconds.
 */
function integ_pace(string $bucket, float $interval, float $maxWait = 10.0): bool
{
    integ_ensure_dir('');
    $wait = with_lock('integ-pace', function () use ($bucket, $interval, $maxWait) {
        $p = read_json('integrations/pace.json', []);
        $p = is_array($p) ? $p : [];
        $now = microtime(true);
        $next = (float) ($p[$bucket] ?? 0);
        $wait = max(0.0, $next - $now);
        if ($wait > $maxWait) {
            return -1.0;
        }
        $p[$bucket] = max($now, $next) + $interval;
        foreach ($p as $k => $t) {
            if ((float) $t < $now - 3600) {
                unset($p[$k]);
            }
        }
        write_json('integrations/pace.json', $p);
        return $wait;
    });
    if ($wait < 0) {
        return false;
    }
    if ($wait > 0 && empty($GLOBALS['__integ_no_sleep'])) {
        usleep((int) ($wait * 1e6));
    }
    return true;
}

/* ---------------------------------- Cache ---------------------------------- */

function integ_cache_path(string $ns, string $key): string
{
    $h = sha1($ns . "\n" . $key);
    return data_dir() . '/integrations/cache/' . preg_replace('/[^a-z0-9_-]/i', '', $ns) . '/' . substr($h, 0, 2) . '/' . $h . '.json';
}

/** Cached value for $key when younger than $ttl seconds, else null. Returns ['v'=>value,'t'=>savedAt]. */
function integ_cache_get(string $ns, string $key, int $ttl): ?array
{
    $f = integ_cache_path($ns, $key);
    if (!is_file($f)) {
        return null;
    }
    $d = json_decode((string) @file_get_contents($f), true);
    if (!is_array($d) || !array_key_exists('v', $d) || (int) ($d['t'] ?? 0) <= integ_now() - $ttl) {
        return null;
    }
    return $d;
}

function integ_cache_put(string $ns, string $key, $value): void
{
    $f = integ_cache_path($ns, $key);
    $dir = dirname($f);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, json_encode(['t' => integ_now(), 'v' => $value], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)) !== false) {
        @rename($tmp, $f);
    } else {
        @unlink($tmp);
    }
    if (mt_rand(1, 400) === 1) {
        integ_cache_prune($ns, 62 * 86400);
    }
}

/** Delete cache files in a namespace older than $maxAge seconds. */
function integ_cache_prune(string $ns, int $maxAge): int
{
    $root = data_dir() . '/integrations/cache/' . preg_replace('/[^a-z0-9_-]/i', '', $ns);
    $n = 0;
    clearstatcache();
    foreach (glob($root . '/*/*.json') ?: [] as $f) {
        if (@filemtime($f) < time() - $maxAge && @unlink($f)) {
            $n++;
        }
    }
    return $n;
}

/* ------------------------------ Input helpers ------------------------------ */

/** Lower-case, single-spaced keyword text. */
function integ_norm_kw(string $k): string
{
    $k = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $k) ?? '';
    return mb_strtolower(trim(preg_replace('/\s+/u', ' ', $k) ?? ''));
}

/**
 * Clean a keyword list: strings only, normalised, unique, at most INTEG_MAX_KEYWORDS.
 * Returns [keywords[], skipped[] (too long or not text)].
 */
function integ_clean_keywords($in, int $max = INTEG_MAX_KEYWORDS): array
{
    $out = [];
    $skipped = [];
    foreach (is_array($in) ? $in : [] as $k) {
        if (!is_string($k)) {
            continue;
        }
        $n = integ_norm_kw($k);
        if ($n === '') {
            continue;
        }
        if (mb_strlen($n) > INTEG_MAX_KEYWORD_LEN) {
            $skipped[] = mb_substr($n, 0, INTEG_MAX_KEYWORD_LEN) . '…';
            continue;
        }
        $out[$n] = true;
        if (count($out) >= $max) {
            break;
        }
    }
    return [array_keys($out), $skipped];
}

function integ_clean_country($c): ?string
{
    $c = strtolower(trim(is_string($c) ? $c : ''));
    if ($c === 'uk') {
        $c = 'gb';
    }
    return preg_match('/^[a-z]{2}$/', $c) ? $c : null;
}

function integ_clean_language($l): ?string
{
    $l = strtolower(trim(is_string($l) ? str_replace('_', '-', $l) : ''));
    return preg_match('/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/', $l) ? $l : null;
}

/* ------------------------- Combined volume lookup ------------------------- */

/** Which volume source kw_volume_lookup() will use: google_ads, bing or none. */
function kw_volume_source(): string
{
    if (ads_connected()) {
        return 'google_ads';
    }
    if (bing_key() !== '') {
        return 'bing';
    }
    return 'none';
}

/**
 * Monthly search volume for keywords from the best connected source: Google Ads when connected, else
 * Bing Webmaster when a key is set, else source 'none' (rows with volume null). When Google Ads fails
 * outright and Bing is set, Bing answers instead (fallbackFrom/fallbackReason say why).
 * $opt['budget'] = seconds the Bing loop may spend (default 20); keywords not reached are in 'pending'.
 * Returns ['ok', 'source', 'label', 'shortLabel', 'kind', 'country', 'language', 'rows'=>[unified rows],
 * 'pending'=>[keywords], 'skipped'=>[], 'error'=>?string, 'hint'=>?string, 'fallbackFrom'?, 'fallbackReason'?].
 * Unified row: keyword, volume (int|null), source, label, shortLabel, kind, competition, competitionIndex,
 * lowTopOfPageBid, highTopOfPageBid, monthly [[month 'YYYY-MM', searches]], history (Bing) [[date, exact, broad]],
 * broadVolume (Bing), noData, cached, fetchedAt.
 */
function kw_volume_lookup(array $keywords, string $country, string $language, array $opt = []): array
{
    [$kws, $skipped] = integ_clean_keywords($keywords);
    $country = integ_clean_country($country) ?? 'us';
    $language = integ_clean_language($language) ?? 'en';
    $src = kw_volume_source();
    $base = ['country' => $country, 'language' => $language, 'skipped' => $skipped, 'pending' => []];
    $fallback = [];
    if ($src === 'google_ads') {
        $r = kw_volumes($kws, $country, $language);
        $anyRow = false;
        foreach ($r['rows'] as $row) {
            if (empty($row['error'])) {
                $anyRow = true;
                break;
            }
        }
        if ($r['ok'] || $anyRow || bing_key() === '') {
            return integ_volume_result('google_ads', $r['rows'], $base + ['ok' => $r['ok'], 'error' => $r['error'] ?? null]);
        }
        $fallback = ['fallbackFrom' => 'google_ads', 'fallbackReason' => $r['error'] ?? 'Google Ads did not answer.'];
        $src = 'bing';
    }
    if ($src === 'bing') {
        $r = bing_volumes($kws, $country, $language, (float) ($opt['budget'] ?? 20));
        return integ_volume_result('bing', $r['rows'], ['ok' => $r['ok'], 'error' => $r['error'] ?? null, 'pending' => $r['pending']] + $fallback + $base);
    }
    $rows = [];
    foreach ($kws as $k) {
        $rows[] = integ_empty_row($k, 'none');
    }
    return integ_volume_result('none', $rows, $base + ['ok' => true, 'error' => null, 'hint' => 'Connect Google Ads or Bing in Settings > Integrations to see search volumes.']);
}

function integ_volume_result(string $src, array $rows, array $extra): array
{
    $l = INTEG_LABELS[$src];
    return ['ok' => (bool) ($extra['ok'] ?? true), 'source' => $src, 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind']]
        + $extra + ['rows' => array_values($rows), 'error' => null, 'hint' => null];
}

function integ_empty_row(string $keyword, string $src): array
{
    $l = INTEG_LABELS[$src];
    return [
        'keyword' => $keyword, 'volume' => null, 'source' => $src, 'label' => $l['label'], 'shortLabel' => $l['short'], 'kind' => $l['kind'],
        'competition' => null, 'competitionIndex' => null, 'lowTopOfPageBid' => null, 'highTopOfPageBid' => null, 'averageCpc' => null,
        'monthly' => [], 'history' => [], 'broadVolume' => null, 'closeVariants' => [], 'noData' => true, 'cached' => false, 'fetchedAt' => null,
    ];
}

/* --------------------------------- Routes --------------------------------- */

/**
 * /api/integrations/<r1>/<r2>. Every route needs a signed-in user; settings, tests and the Google Ads
 * sign-in need the 'settings' permission. Paid-quota lookups are rate limited per user.
 */
function integrations_route(string $r1, string $r2, string $method): void
{
    $me = require_user();
    $uid = (string) ($me['id'] ?? '');

    if ($r1 === 'status' && $method === 'GET') {
        json_out(integ_public_status());
    }

    if ($r1 === 'settings') {
        require_perm($me, 'settings');
        if ($method === 'GET') {
            json_out(['settings' => integ_public_settings(), 'status' => integ_public_status()]);
        }
        if ($method === 'POST') {
            throttle('integ-settings:' . $uid, 120, 3600);
            try {
                [$next, $changed] = integ_apply_patch(integ_settings(), body());
            } catch (InvalidArgumentException $e) {
                json_error(422, 'INVALID_SETTING', $e->getMessage());
            }
            $next['siteUrl'] = base_url();
            integ_write_settings($next);
            if ($changed) {
                // Field names only: secret values are never written to the activity log.
                log_activity('integrations_settings', 'Changed integration settings: ' . implode(', ', array_slice($changed, 0, 12)), null, $me);
                $groups = array_unique(array_map(fn($c) => explode('.', $c)[0], $changed));
                integ_runtime_update(function (array $r) use ($groups) {
                    foreach ($groups as $g) {
                        unset($r['status'][$g]);
                    }
                    if (in_array('ads', $groups, true)) {
                        unset($r['adsToken']);
                    }
                    return $r;
                });
            }
            json_out(['success' => true, 'settings' => integ_public_settings(), 'status' => integ_public_status()]);
        }
    }

    if ($r1 === 'test' && $method === 'POST') {
        require_perm($me, 'settings');
        throttle('integ-test:' . $uid, 40, 3600);
        $id = (string) (body()['id'] ?? '');
        $res = integ_run_test($id, body());
        if ($res === null) {
            json_error(422, 'BAD_INTEGRATION', 'Unknown integration.');
        }
        integ_set_status($id, $res['ok'], $res['message']);
        json_out(['success' => $res['ok'], 'message' => $res['message']] + array_diff_key($res, ['ok' => 1, 'message' => 1]) + ['settings' => integ_public_settings()]);
    }

    if ($r1 === 'ads') {
        require_perm($me, 'settings');
        if ($r2 === 'oauth-start' && $method === 'GET') {
            ads_oauth_start($me);
        }
        if ($r2 === 'oauth' && $method === 'DELETE') {
            $s = integ_settings();
            $was = $s['ads']['email'];
            $s['ads']['refreshToken'] = '';
            $s['ads']['email'] = '';
            $s['ads']['connectedAt'] = null;
            $s['ads']['scopes'] = [];
            integ_write_settings($s);
            integ_runtime_update(function (array $r) {
                unset($r['adsToken'], $r['trendsToken'], $r['adsNeedsReauth'], $r['status']['ads']);
                return $r;
            });
            log_activity('integrations_settings', 'Disconnected the Google Ads sign-in' . ($was !== '' ? ' (' . $was . ')' : ''), null, $me);
            json_out(['success' => true, 'settings' => integ_public_settings()]);
        }
    }

    if ($r1 === 'volumes' && $method === 'POST') {
        $b = body();
        [$kws, $country, $language] = integ_lookup_input($b);
        if (kw_volume_source() !== 'none') {
            throttle('integ-volumes:' . $uid, 120, 3600);
        }
        json_out(kw_volume_lookup($kws, $country, $language, ['budget' => 20]));
    }

    if ($r1 === 'ideas' && $method === 'POST') {
        $b = body();
        if (!ads_connected()) {
            json_error(422, 'NOT_CONNECTED', 'Connect Google Ads in Settings > Integrations to get keyword ideas.');
        }
        throttle('integ-ideas:' . $uid, 30, 3600);
        $seed = [
            'keywords' => integ_clean_keywords($b['keywords'] ?? [], 20)[0],
            'url' => is_string($b['url'] ?? null) ? trim($b['url']) : '',
            'site' => is_string($b['site'] ?? null) ? trim($b['site']) : '',
            'country' => integ_clean_country($b['country'] ?? 'us'),
            'language' => integ_clean_language($b['language'] ?? 'en'),
            'limit' => is_numeric($b['limit'] ?? null) ? (int) $b['limit'] : 100,
        ];
        if ($seed['country'] === null || $seed['language'] === null) {
            json_error(422, 'BAD_INPUT', 'country must be a two-letter code and language a code such as en.');
        }
        $r = kw_ideas($seed);
        if (!$r['ok'] && !empty($r['invalid'])) {
            json_error(422, 'BAD_INPUT', (string) $r['error']);
        }
        json_out($r);
    }

    if ($r1 === 'autocomplete' && $method === 'POST') {
        $b = body();
        $seed = is_string($b['seed'] ?? null) ? integ_norm_kw($b['seed']) : '';
        if ($seed === '' || mb_strlen($seed) > INTEG_MAX_KEYWORD_LEN) {
            json_error(422, 'BAD_INPUT', 'seed must be 1 to ' . INTEG_MAX_KEYWORD_LEN . ' characters.');
        }
        $sources = array_values(array_filter((array) ($b['sources'] ?? ['google', 'youtube', 'bing', 'duckduckgo']), 'is_string'));
        $country = integ_clean_country($b['country'] ?? 'us');
        $language = integ_clean_language($b['language'] ?? 'en');
        if ($country === null || $language === null) {
            json_error(422, 'BAD_INPUT', 'country must be a two-letter code and language a code such as en.');
        }
        throttle('integ-ac:' . $uid, 120, 3600);
        json_out(autocomplete_multi($seed, $sources, $country, $language));
    }

    if ($r1 === 'trending' && $method === 'GET') {
        $geo = strtoupper(trim((string) ($_GET['geo'] ?? 'US')));
        if (!preg_match('/^[A-Z]{2}$/', $geo)) {
            json_error(422, 'BAD_INPUT', 'geo must be a two-letter country code.');
        }
        if (!integ_settings()['trendsRss']['enabled']) {
            json_error(403, 'INTEGRATION_OFF', 'Trending now is turned off in Settings > Integrations.');
        }
        throttle('integ-trending:' . $uid, 60, 3600);
        json_out(trends_trending_now($geo));
    }

    if ($r1 === 'wiki' && $method === 'POST') {
        $b = body();
        $topic = is_string($b['topic'] ?? null) ? trim(preg_replace('/\s+/u', ' ', $b['topic']) ?? '') : '';
        $lang = integ_clean_language($b['lang'] ?? 'en');
        if ($topic === '' || mb_strlen($topic) > 120 || $lang === null) {
            json_error(422, 'BAD_INPUT', 'topic (1 to 120 characters) and lang (such as en) are required.');
        }
        foreach (['from', 'to'] as $f) {
            if (isset($b[$f]) && (!is_string($b[$f]) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $b[$f]))) {
                json_error(422, 'BAD_INPUT', "{$f} must be a date like 2026-01-31.");
            }
        }
        if (!integ_settings()['wikipedia']['enabled']) {
            json_error(403, 'INTEGRATION_OFF', 'Wikipedia is turned off in Settings > Integrations.');
        }
        throttle('integ-wiki:' . $uid, 120, 3600);
        json_out(wiki_interest($topic, explode('-', $lang)[0], (string) ($b['from'] ?? ''), (string) ($b['to'] ?? '')));
    }

    json_error(404, 'NOT_FOUND', 'Unknown integrations endpoint.');
}

/** Validate {keywords[], country, language} for lookups. Stops with 422 on bad input. */
function integ_lookup_input(array $b): array
{
    if (!is_array($b['keywords'] ?? null) || !$b['keywords']) {
        json_error(422, 'BAD_INPUT', 'keywords must be a non-empty list.');
    }
    if (count($b['keywords']) > INTEG_MAX_KEYWORDS) {
        json_error(422, 'TOO_MANY', 'At most ' . INTEG_MAX_KEYWORDS . ' keywords per call.');
    }
    $country = integ_clean_country($b['country'] ?? 'us');
    $language = integ_clean_language($b['language'] ?? 'en');
    if ($country === null || $language === null) {
        json_error(422, 'BAD_INPUT', 'country must be a two-letter code (us, gb, in) and language a code such as en.');
    }
    return [$b['keywords'], $country, $language];
}

/** Run the "Test" button of one integration. Returns ['ok','message', extra...] or null for an unknown id. */
function integ_run_test(string $id, array $b): ?array
{
    switch ($id) {
        case 'ads':
            return ads_test();
        case 'bing':
            return bing_test();
        case 'wikipedia':
            $r = wiki_interest('Coffee', 'en', gmdate('Y-m-d', integ_now() - 8 * 86400), gmdate('Y-m-d', integ_now() - 86400));
            return $r['ok']
                ? ['ok' => true, 'message' => 'Wikipedia answered: "' . $r['article'] . '" had ' . number_format((int) $r['totalViews']) . ' views in the last 7 days.']
                : ['ok' => false, 'message' => (string) $r['error']];
        case 'autocomplete':
            $r = autocomplete_multi('coffee', ['google', 'youtube', 'bing', 'duckduckgo'], 'us', 'en', true);
            $lines = [];
            $ok = false;
            foreach ($r['sources'] as $src => $x) {
                $lines[] = $src . ': ' . ($x['ok'] ? count($x['items']) . ' suggestions' : (string) $x['error']);
                $ok = $ok || $x['ok'];
            }
            return ['ok' => $ok, 'message' => implode('; ', $lines) . '.'];
        case 'trendsRss':
            $geo = strtoupper((string) ($b['geo'] ?? 'US'));
            $r = trends_trending_now(preg_match('/^[A-Z]{2}$/', $geo) ? $geo : 'US', true);
            return $r['ok'] ? ['ok' => true, 'message' => 'Trending now answered with ' . count($r['items']) . ' items for ' . $r['geo'] . '.'] : ['ok' => false, 'message' => (string) $r['error']];
        case 'trendsApi':
            return trends_api_test();
        case 'webrisk':
            return webrisk_test();
        case 'stackexchange':
            $r = se_questions('php curl timeout', 'stackoverflow', 3, true);
            return $r['ok'] ? ['ok' => true, 'message' => 'Stack Exchange answered with ' . count($r['items']) . ' questions' . ($r['quotaRemaining'] !== null ? '; quota left today: ' . number_format((int) $r['quotaRemaining']) : '') . '.'] : ['ok' => false, 'message' => (string) $r['error']];
    }
    return null;
}
