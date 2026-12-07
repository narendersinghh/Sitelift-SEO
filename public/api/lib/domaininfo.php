<?php
declare(strict_types=1);

/*
 * Domain facts for any website (Site audit "Domain health", Competitor profiles):
 * - registration: RDAP (IANA bootstrap file, RFC 9224) for registration, expiry, registrar, name servers;
 * - dns: DNS over HTTPS JSON API (dns.google, Cloudflare as fallback) for A/AAAA, CAA, MX, SPF and DMARC
 *   TXT records and the DNSSEC "AD" flag;
 * - tls: the certificate the site presents on port 443 (PHP stream context capture_peer_cert);
 * - headers: HTTP security headers of the home page (HSTS, CSP, X-Content-Type-Options, X-Frame-Options or
 *   frame-ancestors, Referrer-Policy, Permissions-Policy);
 * - archive: first capture in the Wayback Machine (CDX API), a proxy for "online since".
 * Each part carries ok, source, fetchedAt and error; a failed part never fails the others.
 * Results are cached for 7 days in data_dir()/cache/domaininfo/. The Wayback "historic URLs" list used by
 * the audit's Lost URLs check is here too (wayback_history_urls), cached for 30 days.
 *
 * Only the website's own host is user controlled: the TLS and header checks go through the public-address
 * guard (sitescan_public_ip). DoH, RDAP and Wayback are fixed third-party hosts.
 */

const DOMAININFO_CACHE_DAYS = 7;
const WAYBACK_CACHE_DAYS = 30;
const DOMAININFO_TIMEOUT = 12;

/** User agent for third-party lookups: names the app, no personal or installation data. */
function domaininfo_ua(): string
{
    return 'SiteliftSEO/' . (defined('SITELIFT_VERSION') ? SITELIFT_VERSION : '2') . ' (website audit tool)';
}

/**
 * Third-party endpoint URLs. Test-only: with SITELIFT_ALLOW_LOCAL_FETCH=1 and SITELIFT_TEST_ENDPOINTS=<base>,
 * every lookup goes to a local fixture server (<base>/dns, /rdap-bootstrap, /cdx). Never set in production.
 */
function domaininfo_endpoint(string $name): string
{
    $test = getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1' ? (string) getenv('SITELIFT_TEST_ENDPOINTS') : '';
    if ($test !== '') {
        $test = rtrim($test, '/');
        return ['dns_google' => $test . '/dns', 'dns_cloudflare' => $test . '/dns', 'rdap_bootstrap' => $test . '/rdap-bootstrap', 'wayback_cdx' => $test . '/cdx'][$name] ?? $test;
    }
    return [
        'dns_google' => 'https://dns.google/resolve',
        'dns_cloudflare' => 'https://cloudflare-dns.com/dns-query',
        'rdap_bootstrap' => 'https://data.iana.org/rdap/dns.json',
        'wayback_cdx' => 'https://web.archive.org/cdx/search/cdx',
    ][$name];
}

function domaininfo_cache_dir(string $sub): string
{
    $d = data_dir() . '/cache/' . $sub;
    if (!is_dir($d)) {
        @mkdir($d, 0775, true);
    }
    return $d;
}

function domaininfo_cache_get(string $sub, string $key, int $days)
{
    $f = domaininfo_cache_dir($sub) . '/' . sha1($key) . '.json';
    if (!is_file($f) || filemtime($f) < time() - $days * 86400) {
        return null;
    }
    $d = json_decode((string) @file_get_contents($f), true);
    return is_array($d) ? $d : null;
}

function domaininfo_cache_put(string $sub, string $key, array $data): void
{
    $f = domaininfo_cache_dir($sub) . '/' . sha1($key) . '.json';
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE)) !== false) {
        @rename($tmp, $f);
    }
}

/**
 * GET a fixed third-party URL (DoH, RDAP, Wayback). Follows up to 3 redirects to https URLs only.
 * Returns ['status' => int, 'body' => string, 'error' => string, 'headers' => array].
 */
function domaininfo_get(string $url, array $headers = [], int $timeout = DOMAININFO_TIMEOUT, int $maxBytes = 3145728): array
{
    for ($hop = 0; $hop <= 3; $hop++) {
        $body = '';
        $hdrs = [];
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => false,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_USERAGENT => domaininfo_ua(),
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_ENCODING => '',
            CURLOPT_HEADERFUNCTION => function ($ch, $h) use (&$hdrs) {
                $line = trim($h);
                if (preg_match('~^HTTP/\S+\s+\d{3}~', $line)) {
                    $hdrs = [];
                } elseif (($c = strpos($line, ':')) !== false) {
                    $hdrs[strtolower(trim(substr($line, 0, $c)))] = trim(substr($line, $c + 1));
                }
                return strlen($h);
            },
            CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body, $maxBytes) {
                $body .= $chunk;
                return strlen($body) > $maxBytes ? 0 : strlen($chunk);
            },
        ]);
        curl_setopt($ch, ...(defined('CURLOPT_PROTOCOLS_STR') ? [CURLOPT_PROTOCOLS_STR, 'http,https'] : [CURLOPT_PROTOCOLS, CURLPROTO_HTTP | CURLPROTO_HTTPS]));
        curl_exec($ch);
        $errno = curl_errno($ch);
        $err = curl_error($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $loc = (string) (curl_getinfo($ch, CURLINFO_REDIRECT_URL) ?: '');
        curl_close($ch);
        if ($status >= 300 && $status < 400 && $loc !== '' && str_starts_with($loc, 'https://')) {
            $url = $loc;
            continue;
        }
        if ($errno !== 0 && !($errno === 23 && strlen($body) > $maxBytes)) {
            return ['status' => $status, 'body' => '', 'error' => ($errno === 28 ? 'Timed out' : 'Network error') . ($err !== '' ? ' (' . $err . ')' : ''), 'headers' => $hdrs];
        }
        return ['status' => $status, 'body' => $body, 'error' => $status >= 200 && $status < 300 ? '' : 'HTTP ' . $status, 'headers' => $hdrs];
    }
    return ['status' => 0, 'body' => '', 'error' => 'Too many redirects', 'headers' => []];
}

/**
 * Registrable domain without a public-suffix list: the last two labels, or three when the second-level
 * label is a common registry label under a two-letter country code (example.co.uk, example.com.au).
 */
function domaininfo_apex(string $host): string
{
    $host = strtolower(rtrim(explode(':', $host)[0], '.'));
    if (filter_var($host, FILTER_VALIDATE_IP)) {
        return $host;
    }
    $l = explode('.', $host);
    $n = count($l);
    if ($n <= 2) {
        return $host;
    }
    $sld = $l[$n - 2];
    $tld = $l[$n - 1];
    $take = strlen($tld) === 2 && in_array($sld, ['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go', 'gob', 'nic', 'ltd', 'plc', 'sch', 'mil', 'nom', 'info', 'biz'], true) ? 3 : 2;
    return implode('.', array_slice($l, -$take));
}

/* ------------------------------- DNS over HTTPS ------------------------------- */

/** Parse a DoH JSON answer ({"Status":0,"AD":true,"Answer":[{name,type,TTL,data}]}). */
function domaininfo_dns_parse($j): array
{
    if (!is_array($j) || !isset($j['Status'])) {
        return ['ok' => false, 'error' => 'Unreadable DNS answer'];
    }
    $answers = [];
    foreach ((array) ($j['Answer'] ?? []) as $a) {
        if (is_array($a) && isset($a['data'])) {
            $data = (string) $a['data'];
            // TXT data comes quoted and may be split in 255-byte strings: "v=spf1 " "include:x -all"
            if ((int) ($a['type'] ?? 0) === 16) {
                $data = preg_match_all('/"((?:[^"\\\\]|\\\\.)*)"/', $data, $m) ? implode('', array_map('stripcslashes', $m[1])) : trim($data, '"');
            }
            $answers[] = ['type' => (int) ($a['type'] ?? 0), 'data' => $data, 'ttl' => (int) ($a['TTL'] ?? 0)];
        }
    }
    // Status 3 (NXDOMAIN) is a valid "no record" answer, not a failure.
    $st = (int) $j['Status'];
    return ['ok' => in_array($st, [0, 3], true), 'status' => $st, 'ad' => !empty($j['AD']), 'answers' => $answers, 'error' => in_array($st, [0, 3], true) ? '' : 'DNS error code ' . $st];
}

/** One DoH lookup with Google first and Cloudflare as fallback. $type: A, AAAA, TXT, CAA, MX, NS. */
function domaininfo_dns(string $name, string $type): array
{
    $tries = [
        ['dns.google', domaininfo_endpoint('dns_google') . '?name=' . rawurlencode($name) . '&type=' . $type . '&do=1', []],
        ['cloudflare-dns.com', domaininfo_endpoint('dns_cloudflare') . '?name=' . rawurlencode($name) . '&type=' . $type . '&do=1', ['Accept: application/dns-json']],
    ];
    $last = 'No DNS answer';
    foreach ($tries as [$src, $url, $h]) {
        $r = domaininfo_get($url, array_merge(['Accept: application/dns-json, application/json'], $h), 8, 262144);
        if ($r['error'] !== '') {
            $last = $src . ': ' . $r['error'];
            continue;
        }
        $p = domaininfo_dns_parse(json_decode($r['body'], true));
        $p['source'] = $src;
        if ($p['ok']) {
            return $p;
        }
        $last = $src . ': ' . $p['error'];
    }
    return ['ok' => false, 'error' => $last, 'answers' => [], 'ad' => false, 'source' => 'DNS over HTTPS'];
}

/** SPF and DMARC facts from TXT records. */
function domaininfo_mail_policy(array $spfTxt, array $dmarcTxt): array
{
    $spf = array_values(array_filter($spfTxt, fn($t) => preg_match('/^v=spf1(\s|$)/i', trim($t))));
    $dmarc = array_values(array_filter($dmarcTxt, fn($t) => preg_match('/^v=DMARC1\s*(;|$)/i', trim($t))));
    $policy = null;
    if ($dmarc && preg_match('/(?:^|;)\s*p\s*=\s*([a-z]+)/i', $dmarc[0], $m)) {
        $policy = strtolower($m[1]);
    }
    $lookups = 0;
    if ($spf) {
        $lookups = preg_match_all('/(?:^|\s)[+\-~?]?(include:|a\b|a:|mx\b|mx:|ptr\b|ptr:|exists:|redirect=)/i', $spf[0]);
    }
    return [
        'spf' => ['found' => (bool) $spf, 'record' => $spf[0] ?? null, 'count' => count($spf), 'lookups' => $spf ? $lookups : null, 'all' => $spf && preg_match('/\s([+\-~?]?all)\b/i', $spf[0], $mm) ? strtolower($mm[1]) : null],
        'dmarc' => ['found' => (bool) $dmarc, 'record' => $dmarc[0] ?? null, 'policy' => $policy],
    ];
}

function domaininfo_dns_part(string $host, string $apex): array
{
    $a = domaininfo_dns($host, 'A');
    if (!$a['ok']) {
        return ['ok' => false, 'source' => 'DNS over HTTPS', 'fetchedAt' => gmdate('c'), 'error' => $a['error']];
    }
    $aaaa = domaininfo_dns($host, 'AAAA');
    $caa = domaininfo_dns($apex, 'CAA');
    $mx = domaininfo_dns($apex, 'MX');
    $txt = domaininfo_dns($apex, 'TXT');
    $dm = domaininfo_dns('_dmarc.' . $apex, 'TXT');
    $pick = fn(array $r, int $type) => array_values(array_map(fn($x) => $x['data'], array_filter($r['answers'] ?? [], fn($x) => $x['type'] === $type)));
    $mail = domaininfo_mail_policy($pick($txt, 16), $pick($dm, 16));
    return [
        'ok' => true, 'source' => 'DNS over HTTPS (' . $a['source'] . ')', 'fetchedAt' => gmdate('c'), 'error' => '',
        'a' => $pick($a, 1), 'aaaa' => $aaaa['ok'] ? $pick($aaaa, 28) : null, 'ipv6' => $aaaa['ok'] ? (bool) $pick($aaaa, 28) : null,
        'caa' => $caa['ok'] ? $pick($caa, 257) : null, 'mx' => $mx['ok'] ? $pick($mx, 15) : null,
        'spf' => $txt['ok'] ? $mail['spf'] : null, 'dmarc' => $dm['ok'] ? $mail['dmarc'] : null,
        'dnssec' => (bool) ($a['ad'] ?? false),
        'partialErrors' => array_values(array_filter([$aaaa['ok'] ? '' : 'AAAA: ' . $aaaa['error'], $caa['ok'] ? '' : 'CAA: ' . $caa['error'], $txt['ok'] ? '' : 'TXT: ' . $txt['error'], $dm['ok'] ? '' : 'DMARC: ' . $dm['error']])),
    ];
}

/* ----------------------------------- RDAP ----------------------------------- */

/** RDAP base URL for a TLD from the IANA bootstrap file (cached 7 days), or null. */
function domaininfo_rdap_base(string $tld, ?string &$error = null): ?string
{
    $boot = domaininfo_cache_get('domaininfo', 'rdap-bootstrap', DOMAININFO_CACHE_DAYS);
    if (!$boot) {
        $r = domaininfo_get(domaininfo_endpoint('rdap_bootstrap'), ['Accept: application/json'], 15);
        $j = $r['error'] === '' ? json_decode($r['body'], true) : null;
        if (!is_array($j) || !isset($j['services'])) {
            $error = 'RDAP bootstrap file unavailable' . ($r['error'] !== '' ? ' (' . $r['error'] . ')' : '');
            return null;
        }
        $boot = ['services' => $j['services']];
        domaininfo_cache_put('domaininfo', 'rdap-bootstrap', $boot);
    }
    return domaininfo_rdap_base_from($boot, $tld);
}

function domaininfo_rdap_base_from(array $boot, string $tld): ?string
{
    foreach ((array) ($boot['services'] ?? []) as $svc) {
        if (!is_array($svc) || count($svc) < 2) {
            continue;
        }
        if (in_array(strtolower($tld), array_map('strtolower', (array) $svc[0]), true)) {
            foreach ((array) $svc[1] as $u) {
                if (str_starts_with((string) $u, 'https://')) {
                    return rtrim((string) $u, '/') . '/';
                }
            }
            return isset($svc[1][0]) ? rtrim((string) $svc[1][0], '/') . '/' : null;
        }
    }
    return null;
}

/** Parse an RDAP domain object: events, registrar, status, name servers. */
function domaininfo_rdap_parse($j, int $now = 0): array
{
    $now = $now ?: time();
    if (!is_array($j) || (($j['objectClassName'] ?? '') !== 'domain' && !isset($j['events']))) {
        return ['ok' => false, 'error' => 'Unreadable RDAP answer'];
    }
    $ev = [];
    foreach ((array) ($j['events'] ?? []) as $e) {
        $a = strtolower((string) ($e['eventAction'] ?? ''));
        if ($a !== '' && !empty($e['eventDate']) && !isset($ev[$a])) {
            $ev[$a] = (string) $e['eventDate'];
        }
    }
    $registrar = null;
    foreach ((array) ($j['entities'] ?? []) as $en) {
        if (in_array('registrar', (array) ($en['roles'] ?? []), true)) {
            foreach ((array) ($en['vcardArray'][1] ?? []) as $v) {
                if (($v[0] ?? '') === 'fn' && is_string($v[3] ?? null)) {
                    $registrar = $v[3];
                }
            }
            $registrar ??= isset($en['publicIds'][0]['identifier']) ? 'IANA ' . $en['publicIds'][0]['identifier'] : null;
        }
    }
    $reg = $ev['registration'] ?? null;
    $exp = $ev['expiration'] ?? null;
    $regT = $reg ? strtotime($reg) : false;
    $expT = $exp ? strtotime($exp) : false;
    return [
        'ok' => true, 'error' => '',
        'registeredAt' => $regT ? gmdate('c', $regT) : null,
        'expiresAt' => $expT ? gmdate('c', $expT) : null,
        'updatedAt' => isset($ev['last changed']) && strtotime($ev['last changed']) ? gmdate('c', strtotime($ev['last changed'])) : null,
        'ageYears' => $regT ? round(($now - $regT) / (365.25 * 86400), 1) : null,
        'daysToExpiry' => $expT ? (int) floor(($expT - $now) / 86400) : null,
        'registrar' => $registrar,
        'status' => array_values(array_map('strval', (array) ($j['status'] ?? []))),
        'nameservers' => array_values(array_filter(array_map(fn($n) => strtolower((string) ($n['ldhName'] ?? '')), (array) ($j['nameservers'] ?? [])))),
    ];
}

function domaininfo_rdap_part(string $apex): array
{
    $out = ['ok' => false, 'source' => 'RDAP', 'fetchedAt' => gmdate('c'), 'error' => ''];
    if (filter_var($apex, FILTER_VALIDATE_IP)) {
        return ['error' => 'IP address, no domain registration'] + $out;
    }
    $dot = strrpos($apex, '.');
    $tld = $dot === false ? $apex : substr($apex, $dot + 1);
    $err = null;
    $base = domaininfo_rdap_base($tld, $err);
    if ($base === null) {
        return ['error' => $err ?? ('The .' . $tld . ' registry offers no RDAP service')] + $out;
    }
    $r = domaininfo_get($base . 'domain/' . rawurlencode($apex), ['Accept: application/rdap+json, application/json'], 12, 1048576);
    $out['source'] = 'RDAP (' . (parse_url($base, PHP_URL_HOST) ?: 'registry') . ')';
    if ($r['error'] !== '') {
        return ['error' => $r['status'] === 404 ? 'The registry has no record of ' . $apex : 'Registry lookup failed: ' . $r['error']] + $out;
    }
    $p = domaininfo_rdap_parse(json_decode($r['body'], true));
    return $p + $out;
}

/* ------------------------------------ TLS ------------------------------------ */

/** Certificate facts from openssl_x509_parse() output. */
function domaininfo_cert_summary(array $c, string $host, int $now = 0): array
{
    $now = $now ?: time();
    $san = [];
    foreach (explode(',', (string) ($c['extensions']['subjectAltName'] ?? '')) as $x) {
        $x = trim($x);
        if (stripos($x, 'DNS:') === 0) {
            $san[] = strtolower(substr($x, 4));
        }
    }
    $cn = strtolower((string) ($c['subject']['CN'] ?? ''));
    $names = $san ?: ($cn !== '' ? [$cn] : []);
    $host = strtolower($host);
    $match = false;
    foreach ($names as $n) {
        if ($n === $host || (str_starts_with($n, '*.') && substr_count($host, '.') === substr_count($n, '.') && str_ends_with($host, substr($n, 1)))) {
            $match = true;
        }
    }
    $issuer = $c['issuer']['O'] ?? ($c['issuer']['CN'] ?? null);
    $to = isset($c['validTo_time_t']) ? (int) $c['validTo_time_t'] : null;
    $from = isset($c['validFrom_time_t']) ? (int) $c['validFrom_time_t'] : null;
    return [
        'issuer' => is_array($issuer) ? implode(', ', $issuer) : $issuer, 'issuerCn' => is_array($c['issuer']['CN'] ?? null) ? null : ($c['issuer']['CN'] ?? null),
        'subject' => $cn ?: null, 'names' => array_slice($names, 0, 20), 'hostMatch' => $match,
        'validFrom' => $from ? gmdate('c', $from) : null, 'validTo' => $to ? gmdate('c', $to) : null,
        'daysLeft' => $to ? (int) floor(($to - $now) / 86400) : null, 'expired' => $to !== null && $to < $now,
    ];
}

function domaininfo_tls_part(string $host): array
{
    $out = ['ok' => false, 'source' => 'Direct TLS connection', 'fetchedAt' => gmdate('c'), 'error' => ''];
    if (!function_exists('openssl_x509_parse') || !function_exists('stream_socket_client')) {
        return ['error' => 'OpenSSL is not available on this server'] + $out;
    }
    $ip = sitescan_public_ip($host);
    if ($ip === null) {
        return ['error' => 'The host does not resolve to a public IP address'] + $out;
    }
    $grab = function (bool $verify) use ($host, $ip) {
        $ctx = stream_context_create(['ssl' => ['capture_peer_cert' => true, 'verify_peer' => $verify, 'verify_peer_name' => $verify, 'peer_name' => $host, 'SNI_enabled' => true, 'allow_self_signed' => !$verify]]);
        $errno = 0;
        $errstr = '';
        $addr = (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) ? '[' . $ip . ']' : $ip) . ':443';
        $s = @stream_socket_client('ssl://' . $addr, $errno, $errstr, 8, STREAM_CLIENT_CONNECT, $ctx);
        if (!$s) {
            return [null, $errstr !== '' ? $errstr : 'Could not connect on port 443'];
        }
        $p = stream_context_get_params($s);
        fclose($s);
        $cert = $p['options']['ssl']['peer_certificate'] ?? null;
        return [$cert ? openssl_x509_parse($cert) : null, $cert ? '' : 'No certificate received'];
    };
    [$parsed, $err] = $grab(true);
    $valid = $parsed !== null;
    $verifyError = $valid ? '' : $err;
    if (!$parsed) {
        [$parsed, $err2] = $grab(false);
        if (!$parsed) {
            return ['error' => 'No HTTPS on port 443 (' . ($err2 ?: $err) . ')'] + $out;
        }
    }
    $sum = domaininfo_cert_summary((array) $parsed, $host);
    return ['ok' => true, 'valid' => $valid && !$sum['expired'] && $sum['hostMatch'], 'verifyError' => $verifyError] + $sum + $out;
}

/* ------------------------------ Security headers ------------------------------ */

/** Security header checks for a response's headers (name => [values] or name => value, lower-case names). */
function domaininfo_header_checks(array $headers, bool $https): array
{
    $h = [];
    foreach ($headers as $k => $v) {
        $h[strtolower((string) $k)] = is_array($v) ? implode(', ', array_map('strval', $v)) : (string) $v;
    }
    $csp = $h['content-security-policy'] ?? null;
    $fa = $csp !== null && preg_match('/(?:^|;)\s*frame-ancestors\s+([^;]*)/i', $csp, $m) ? trim($m[1]) : null;
    $hsts = $h['strict-transport-security'] ?? null;
    $maxAge = $hsts !== null && preg_match('/max-age\s*=\s*"?(\d+)/i', $hsts, $mm) ? (int) $mm[1] : null;
    $xfo = $h['x-frame-options'] ?? null;
    $xcto = $h['x-content-type-options'] ?? null;
    $rp = $h['referrer-policy'] ?? null;
    $pp = $h['permissions-policy'] ?? null;
    return [
        ['id' => 'hsts', 'label' => 'Strict-Transport-Security (HSTS)', 'ok' => $https ? ($maxAge !== null && $maxAge >= 15552000) : null, 'present' => $hsts !== null, 'value' => $hsts,
            'note' => !$https ? 'Only sent over HTTPS' : ($hsts === null ? 'Missing' : ($maxAge === null || $maxAge < 15552000 ? 'max-age is shorter than 6 months' : ''))],
        ['id' => 'csp', 'label' => 'Content-Security-Policy', 'ok' => $csp !== null, 'present' => $csp !== null, 'value' => $csp !== null ? mb_substr($csp, 0, 300) : null, 'note' => $csp === null ? 'Missing' : ''],
        ['id' => 'xcto', 'label' => 'X-Content-Type-Options', 'ok' => $xcto !== null && stripos($xcto, 'nosniff') !== false, 'present' => $xcto !== null, 'value' => $xcto, 'note' => $xcto === null ? 'Missing' : (stripos($xcto, 'nosniff') === false ? 'Should be "nosniff"' : '')],
        ['id' => 'frame', 'label' => 'X-Frame-Options or frame-ancestors', 'ok' => $xfo !== null || $fa !== null, 'present' => $xfo !== null || $fa !== null, 'value' => $fa !== null ? 'frame-ancestors ' . $fa : $xfo, 'note' => $xfo === null && $fa === null ? 'Missing: other sites can frame the page' : ''],
        ['id' => 'referrer', 'label' => 'Referrer-Policy', 'ok' => $rp !== null, 'present' => $rp !== null, 'value' => $rp, 'note' => $rp === null ? 'Missing (browsers default to strict-origin-when-cross-origin)' : ''],
        ['id' => 'permissions', 'label' => 'Permissions-Policy', 'ok' => $pp !== null, 'present' => $pp !== null, 'value' => $pp !== null ? mb_substr($pp, 0, 200) : null, 'note' => $pp === null ? 'Missing (optional)' : '', 'optional' => true],
    ];
}

/** Fetch the home page headers (each redirect hop checked against the public-address guard). */
function domaininfo_headers_part(string $url): array
{
    $out = ['ok' => false, 'source' => 'Home page response', 'fetchedAt' => gmdate('c'), 'error' => '', 'url' => $url];
    for ($hop = 0; $hop < 6; $hop++) {
        $p = parse_url($url);
        $scheme = strtolower((string) ($p['scheme'] ?? ''));
        $host = strtolower((string) ($p['host'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true) || $host === '' || isset($p['user'])) {
            return ['error' => 'Not an http(s) URL'] + $out;
        }
        $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
        $local = getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1';
        if (!in_array($port, [80, 443], true) && !$local) {
            return ['error' => 'Port ' . $port . ' is not allowed'] + $out;
        }
        $ip = sitescan_public_ip($host);
        if ($ip === null) {
            return ['error' => 'The host does not resolve to a public IP address'] + $out;
        }
        $hdrs = [];
        $ch = curl_init($url);
        $opts = [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => 12, CURLOPT_CONNECTTIMEOUT => 6, CURLOPT_NOBODY => false,
            CURLOPT_USERAGENT => defined('AUDIT_UA') ? AUDIT_UA : domaininfo_ua(), CURLOPT_ENCODING => '',
            CURLOPT_HEADERFUNCTION => function ($ch, $h) use (&$hdrs) {
                $line = trim($h);
                if (preg_match('~^HTTP/\S+\s+\d{3}~', $line)) {
                    $hdrs = [];
                } elseif (($c = strpos($line, ':')) !== false) {
                    $hdrs[strtolower(trim(substr($line, 0, $c)))][] = trim(substr($line, $c + 1));
                }
                return strlen($h);
            },
            CURLOPT_WRITEFUNCTION => fn($ch, $chunk) => 0, // headers are enough
        ];
        if (!filter_var($host, FILTER_VALIDATE_IP)) {
            $opts[CURLOPT_RESOLVE] = [$host . ':' . $port . ':' . $ip];
        }
        curl_setopt_array($ch, $opts);
        curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $loc = (string) (curl_getinfo($ch, CURLINFO_REDIRECT_URL) ?: '');
        $err = curl_error($ch);
        curl_close($ch);
        if ($status >= 300 && $status < 400 && $loc !== '') {
            $url = $loc;
            continue;
        }
        if ($status === 0) {
            return ['error' => 'Could not load the home page' . ($err !== '' ? ' (' . $err . ')' : '')] + $out;
        }
        return ['ok' => true, 'url' => $url, 'status' => $status, 'https' => $scheme === 'https', 'checks' => domaininfo_header_checks($hdrs, $scheme === 'https'), 'server' => $hdrs['server'][0] ?? null] + $out;
    }
    return ['error' => 'Too many redirects'] + $out;
}

/* ---------------------------------- Wayback ---------------------------------- */

/** Parse CDX JSON output (array of arrays, first row = field names) into rows keyed by field name. */
function wayback_parse_cdx(string $raw): array
{
    $j = json_decode($raw, true);
    if (!is_array($j) || !$j) {
        return [];
    }
    $head = array_map('strval', (array) array_shift($j));
    $out = [];
    foreach ($j as $row) {
        if (is_array($row) && count($row) === count($head)) {
            $out[] = array_combine($head, array_map('strval', $row));
        }
    }
    return $out;
}

/** First Wayback capture of a host (proxy for "online since"). */
function wayback_first_capture(string $host): array
{
    $out = ['ok' => false, 'source' => 'Wayback Machine', 'fetchedAt' => gmdate('c'), 'error' => '', 'firstCapture' => null];
    $r = domaininfo_get(domaininfo_endpoint('wayback_cdx') . '?url=' . rawurlencode($host) . '&output=json&fl=timestamp,original&limit=1', ['Accept: application/json'], 20, 65536);
    if ($r['error'] !== '') {
        return ['error' => $r['status'] === 429 ? 'Wayback Machine rate limit reached, try later' : 'Wayback Machine unavailable (' . $r['error'] . ')'] + $out;
    }
    $rows = wayback_parse_cdx($r['body']);
    $ts = $rows[0]['timestamp'] ?? '';
    $t = preg_match('/^(\d{4})(\d{2})(\d{2})/', $ts, $m) ? $m[1] . '-' . $m[2] . '-' . $m[3] : null;
    return ['ok' => true, 'firstCapture' => $t] + $out;
}

/**
 * Historic HTML URLs of a host that answered 200 when archived (Wayback CDX, one row per URL, newest capture
 * date kept when the archive returns several). The CDX index ignores "www.", so www and bare hosts are both
 * included. Cached 30 days (a light result only 3 days, so the next audit tries the full list again).
 *
 * The CDX server does the filtering (statuscode:200, text/html), collapses captures to one per URL key and
 * stops after $limit rows. archive.org is often slow, so the caller sets the timeout ($opts['timeout'],
 * default 45 s) and can ask for a light query ($opts['light']: at most 150 rows, which the server reaches
 * sooner) when a full one timed out.
 * Returns ['ok','urls' => [[url, lastTimestamp]], 'error','detail','retryable','light','source','fetchedAt','cached'];
 * retryable is true for a timeout, a network error or a 5xx answer (worth one more try), false for 429.
 */
function wayback_history_urls(string $host, int $limit = 500, array $opts = []): array
{
    $bare = (string) preg_replace('/^www\./', '', strtolower(explode(':', $host)[0]));
    $key = 'hist:' . strtolower($host) . ':' . $limit;
    $c = domaininfo_cache_get('wayback', $key, WAYBACK_CACHE_DAYS);
    if ($c && (empty($c['light']) || strtotime((string) ($c['fetchedAt'] ?? '')) > time() - 3 * 86400)) {
        return ['cached' => true] + $c;
    }
    $light = !empty($opts['light']);
    $rows = $light ? min(150, $limit) : $limit;
    $timeout = max(5, min(60, (int) ($opts['timeout'] ?? 45)));
    $q = '?url=' . rawurlencode(strtolower($host) . '/') . '&matchType=prefix&output=json&fl=original,timestamp'
        . '&filter=statuscode:200&filter=mimetype:text/html&collapse=urlkey&limit=' . max(1, min(5000, $rows));
    $r = domaininfo_get(domaininfo_endpoint('wayback_cdx') . $q, ['Accept: application/json'], $timeout, 4194304);
    $out = ['ok' => false, 'source' => 'Wayback Machine CDX', 'fetchedAt' => gmdate('c'), 'error' => '', 'detail' => '', 'retryable' => false, 'light' => $light, 'urls' => []];
    if ($r['error'] === '' && trim($r['body']) !== '' && !is_array(json_decode($r['body'], true))) {
        $r['error'] = 'Unreadable answer'; // e.g. an HTML error page with status 200
    }
    if ($r['error'] !== '') {
        $st = (int) $r['status'];
        $timedOut = str_starts_with($r['error'], 'Timed out');
        $msg = $st === 429 ? 'The Wayback Machine (web.archive.org) asked us to slow down (HTTP 429).'
            : ($timedOut ? 'The Wayback Machine (web.archive.org) took too long to answer.'
            : ($st >= 500 ? 'The Wayback Machine (web.archive.org) is busy (HTTP ' . $st . ').'
            : ($st === 0 ? 'The Wayback Machine (web.archive.org) could not be reached.' : 'The Wayback Machine (web.archive.org) answered ' . $r['error'] . '.')));
        return ['error' => $msg, 'detail' => $r['error'], 'retryable' => $st !== 429 && ($st === 0 || $st >= 500 || $timedOut || $r['error'] === 'Unreadable answer')] + $out;
    }
    $seen = [];
    foreach (wayback_parse_cdx($r['body']) as $row) {
        $u = trim((string) ($row['original'] ?? ''));
        if ($u === '' || ($row['statuscode'] ?? '200') !== '200') {
            continue;
        }
        if (!preg_match('~^https?://~i', $u)) {
            $u = 'http://' . $u;
        }
        $h = strtolower((string) parse_url($u, PHP_URL_HOST));
        if ((string) preg_replace('/^www\./', '', $h) !== $bare) {
            continue;
        }
        $k = strtolower(preg_replace('~^https?://(www\.)?~i', '', $u));
        if (!isset($seen[$k]) || strcmp((string) ($row['timestamp'] ?? ''), (string) $seen[$k][1]) > 0) {
            $seen[$k] = [$u, (string) ($row['timestamp'] ?? '')];
        }
    }
    $out = ['ok' => true, 'urls' => array_values($seen)] + $out;
    domaininfo_cache_put('wayback', $key, $out);
    return $out;
}

/* ------------------------------- All facts ------------------------------- */

/**
 * Domain facts for a host (e.g. "www.example.com"). $opts: homeUrl (default https://host/), refresh (skip cache),
 * parts (subset of registration, dns, tls, headers, archive). Cached 7 days per host.
 */
function domain_facts(string $host, array $opts = []): array
{
    $host = strtolower(trim($host));
    $hostOnly = explode(':', $host)[0];
    $apex = domaininfo_apex($hostOnly);
    $parts = $opts['parts'] ?? ['registration', 'dns', 'tls', 'headers', 'archive'];
    $key = $host . '|' . implode(',', $parts) . '|' . (string) ($opts['homeUrl'] ?? '');
    if (empty($opts['refresh'])) {
        $c = domaininfo_cache_get('domaininfo', $key, DOMAININFO_CACHE_DAYS);
        if ($c) {
            return ['cached' => true] + $c;
        }
    }
    $isIp = (bool) filter_var($hostOnly, FILTER_VALIDATE_IP);
    $na = fn(string $src, string $why) => ['ok' => false, 'source' => $src, 'fetchedAt' => gmdate('c'), 'error' => $why];
    $out = ['host' => $host, 'apex' => $apex, 'fetchedAt' => gmdate('c')];
    foreach ($parts as $p) {
        try {
            $out[$p] = match ($p) {
                'registration' => $isIp ? $na('RDAP', 'IP address, no domain registration') : domaininfo_rdap_part($apex),
                'dns' => $isIp ? $na('DNS over HTTPS', 'IP address, no DNS records') : domaininfo_dns_part($hostOnly, $apex),
                'tls' => domaininfo_tls_part($hostOnly),
                'headers' => domaininfo_headers_part((string) ($opts['homeUrl'] ?? ('https://' . $host . '/'))),
                'archive' => $isIp ? $na('Wayback Machine', 'IP address') : wayback_first_capture($hostOnly),
                default => $na('', 'Unknown part'),
            };
        } catch (Throwable $e) {
            $out[$p] = $na($p, 'Lookup failed: ' . $e->getMessage());
        }
    }
    domaininfo_cache_put('domaininfo', $key, $out);
    return ['cached' => false] + $out;
}

/* ---------------------------------- Tranco ---------------------------------- */

/**
 * Tranco list rank of a registrable domain (research-grade popularity list of the top 1 million sites, built
 * from several sources so it is hard to manipulate). API: GET https://tranco-list.eu/api/ranks/domain/<domain>,
 * documented as alpha, at most 1 query a second. Cached 30 days. Test-only base: SITELIFT_TEST_ENDPOINTS + /tranco/.
 * Returns ['ok', 'rank' => ?int (latest; null = not in the top 1M), 'date', 'best', 'change' (latest minus oldest
 * in the history: negative = rising), 'days', 'error', 'source' => 'Tranco', 'cached'].
 */
function tranco_rank(string $domain): array
{
    $domain = strtolower(trim($domain));
    $out = ['ok' => false, 'rank' => null, 'date' => null, 'best' => null, 'change' => null, 'days' => 0, 'error' => null, 'source' => 'Tranco', 'cached' => false];
    if (!preg_match('/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/', $domain)) {
        return ['error' => 'Not a domain name'] + $out;
    }
    $c = domaininfo_cache_get('tranco', $domain, WAYBACK_CACHE_DAYS);
    if ($c) {
        return ['cached' => true] + $c;
    }
    $test = getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1' ? (string) getenv('SITELIFT_TEST_ENDPOINTS') : '';
    $base = $test !== '' ? rtrim($test, '/') . '/tranco/' : 'https://tranco-list.eu/api/ranks/domain/';
    // One query a second across the install.
    with_lock('tranco-pace', function () {
        $f = domaininfo_cache_dir('tranco') . '/.pace';
        $last = (float) @file_get_contents($f);
        $wait = $last + 1.1 - microtime(true);
        if ($wait > 0 && $wait < 3) {
            usleep((int) ($wait * 1e6));
        }
        @file_put_contents($f, (string) microtime(true));
    });
    $r = domaininfo_get($base . rawurlencode($domain), ['Accept: application/json'], 10, 262144);
    if ($r['error'] !== '' && $r['status'] !== 404) {
        return ['error' => $r['status'] === 429 ? 'Tranco asked us to slow down, try again later' : 'Tranco did not answer (' . $r['error'] . ')'] + $out;
    }
    $j = json_decode($r['body'], true);
    $res = tranco_summarise(is_array($j) ? $j : []);
    domaininfo_cache_put('tranco', $domain, $res);
    return $res;
}

/** Summary of a Tranco ranks answer {"domain", "ranks": [{"date", "rank"}]}. No ranks = not in the top 1 million. */
function tranco_summarise(array $j): array
{
    $ranks = [];
    foreach ((array) ($j['ranks'] ?? []) as $x) {
        if (is_array($x) && isset($x['date'], $x['rank']) && is_numeric($x['rank']) && preg_match('/^\d{4}-\d{2}-\d{2}/', (string) $x['date'])) {
            $ranks[substr((string) $x['date'], 0, 10)] = (int) $x['rank'];
        }
    }
    ksort($ranks);
    $out = ['ok' => true, 'rank' => null, 'date' => null, 'best' => null, 'change' => null, 'days' => count($ranks), 'error' => null, 'source' => 'Tranco', 'cached' => false];
    if ($ranks) {
        $dates = array_keys($ranks);
        $last = end($dates);
        $out['rank'] = $ranks[$last];
        $out['date'] = $last;
        $out['best'] = min($ranks);
        $out['change'] = count($ranks) > 1 ? $ranks[$last] - $ranks[$dates[0]] : null;
    }
    return $out;
}
