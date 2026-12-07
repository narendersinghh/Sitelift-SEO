<?php
declare(strict_types=1);

/*
 * Site audit: URL normalising (RFC 3986), robots.txt (RFC 9309) and a polite, SSRF-safe fetcher.
 *
 * Fetch safety (same rules as sitescan.php): http(s) only, no user info, ports 80/443, the host must
 * resolve to public IPs only (sitescan_public_ip) and the connection is pinned to the checked IP with
 * CURLOPT_RESOLVE. Redirects are never followed by cURL: every hop is checked again by the caller.
 * Bodies are kept up to 2 MB (what Googlebot reads) and counted up to 4 MB to measure size.
 */

const AUDIT_UA = 'Mozilla/5.0 (compatible; SiteliftSEO/2.0)';
const AUDIT_UA_TOKEN = 'siteliftseo';
const AUDIT_KEEP_BYTES = 2097152;     // 2 MiB parsed, like Googlebot
const AUDIT_COUNT_BYTES = 4194304;    // counted up to 4 MiB, then the download stops
const AUDIT_TIMEOUT = 12;

/** Test-only switch (never set in production): allows 127.0.0.1 and any port for the local fixture site. */
function audit_local_fetch(): bool
{
    return getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1';
}

/* ------------------------------- URLs ------------------------------- */

/** Split a URI reference (RFC 3986 appendix B). Values are null when the part is absent. */
function audit_uri_split(string $u): array
{
    preg_match('~^(?:([^:/?#]+):)?(?://([^/?#]*))?([^?#]*)(?:\?([^#]*))?(?:#(.*))?$~s', $u, $m, PREG_UNMATCHED_AS_NULL);
    return [
        'scheme' => $m[1] ?? null,
        'authority' => $m[2] ?? null,
        'path' => $m[3] ?? '',
        'query' => $m[4] ?? null,
        'fragment' => $m[5] ?? null,
    ];
}

/** RFC 3986 5.2.4 remove_dot_segments. */
function audit_remove_dots(string $path): string
{
    $out = [];
    $in = $path;
    while ($in !== '') {
        if (str_starts_with($in, '../')) {
            $in = substr($in, 3);
        } elseif (str_starts_with($in, './')) {
            $in = substr($in, 2);
        } elseif (str_starts_with($in, '/./')) {
            $in = substr($in, 2);
        } elseif ($in === '/.') {
            $in = '/';
        } elseif (str_starts_with($in, '/../')) {
            $in = substr($in, 3);
            array_pop($out);
        } elseif ($in === '/..') {
            $in = '/';
            array_pop($out);
        } elseif ($in === '.' || $in === '..') {
            $in = '';
        } else {
            $p = strpos($in, '/', $in[0] === '/' ? 1 : 0);
            $seg = $p === false ? $in : substr($in, 0, $p);
            $out[] = $seg;
            $in = $p === false ? '' : substr($in, $p);
        }
    }
    return implode('', $out);
}

/** Resolve $ref against an absolute $base (RFC 3986 5.2.2). Returns null for non-http(s) results. */
function audit_url_resolve(string $base, string $ref): ?string
{
    // HTML strips leading/trailing whitespace and removes tabs and newlines inside URLs.
    $ref = str_replace(["\t", "\n", "\r"], '', trim($ref, " \t\n\r\f\v\0"));
    if (preg_match('~^(javascript|mailto|tel|data|sms|ftp|file|about|blob):~i', $ref)) {
        return null;
    }
    $r = audit_uri_split($ref);
    $b = audit_uri_split($base);
    if ($r['scheme'] !== null) {
        $t = ['scheme' => $r['scheme'], 'authority' => $r['authority'], 'path' => audit_remove_dots($r['path']), 'query' => $r['query']];
    } else {
        if ($r['authority'] !== null) {
            $t = ['authority' => $r['authority'], 'path' => audit_remove_dots($r['path']), 'query' => $r['query']];
        } else {
            if ($r['path'] === '') {
                $t = ['path' => $b['path'], 'query' => $r['query'] ?? $b['query']];
            } else {
                if ($r['path'][0] === '/') {
                    $t = ['path' => audit_remove_dots($r['path'])];
                } else {
                    $merged = ($b['authority'] !== null && $b['path'] === '') ? '/' . $r['path'] : (($p = strrpos($b['path'], '/')) === false ? $r['path'] : substr($b['path'], 0, $p + 1) . $r['path']);
                    $t = ['path' => audit_remove_dots($merged)];
                }
                $t['query'] = $r['query'];
            }
            $t['authority'] = $b['authority'];
        }
        $t['scheme'] = $b['scheme'];
    }
    if ($t['scheme'] === null || !in_array(strtolower($t['scheme']), ['http', 'https'], true) || $t['authority'] === null) {
        return null;
    }
    return audit_url_norm($t['scheme'] . '://' . $t['authority'] . $t['path'] . ($t['query'] !== null ? '?' . $t['query'] : ''));
}

/**
 * Percent-encoding normalisation: %xx in upper case, unreserved characters decoded, characters that
 * are not allowed in $allowed (and all non-ASCII bytes) encoded. Used for URLs and robots.txt patterns.
 */
function audit_pct_norm(string $s, string $allowed): string
{
    $out = '';
    $n = strlen($s);
    for ($i = 0; $i < $n; $i++) {
        $c = $s[$i];
        if ($c === '%' && $i + 2 < $n && ctype_xdigit($s[$i + 1] . $s[$i + 2])) {
            $ch = chr(hexdec(substr($s, $i + 1, 2)));
            $out .= preg_match('/[A-Za-z0-9\-._~]/', $ch) ? $ch : '%' . strtoupper(substr($s, $i + 1, 2));
            $i += 2;
        } elseif (ord($c) < 128 && (ctype_alnum($c) || strpos('-._~' . $allowed, $c) !== false)) {
            $out .= $c;
        } else {
            $out .= '%' . strtoupper(str_pad(dechex(ord($c)), 2, '0', STR_PAD_LEFT));
        }
    }
    return $out;
}

/** Parse an absolute http(s) URL into parts; null when it is not one (or has user info). */
function audit_url_parts(string $u): ?array
{
    $s = audit_uri_split($u);
    if ($s['scheme'] === null || $s['authority'] === null) {
        return null;
    }
    $scheme = strtolower($s['scheme']);
    if (!in_array($scheme, ['http', 'https'], true) || strpos($s['authority'], '@') !== false) {
        return null;
    }
    $auth = $s['authority'];
    $port = null;
    if (preg_match('~^(\[[^\]]+\]|[^:]*)(?::(\d*))?$~', $auth, $m)) {
        $host = $m[1];
        $port = isset($m[2]) && $m[2] !== '' ? (int) $m[2] : null;
    } else {
        return null;
    }
    $host = rtrim(strtolower(rawurldecode($host)), '.');
    if ($host === '') {
        return null;
    }
    if (preg_match('/[^\x20-\x7e]/', $host) && function_exists('idn_to_ascii')) {
        $a = idn_to_ascii($host, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46);
        if ($a === false) {
            return null;
        }
        $host = $a;
    }
    if (!preg_match('/^(\[[0-9a-f:.]+\]|[a-z0-9_.\-]+)$/', $host)) {
        return null;
    }
    if ($port === ($scheme === 'https' ? 443 : 80)) {
        $port = null;
    }
    return ['scheme' => $scheme, 'host' => $host, 'port' => $port, 'path' => $s['path'], 'query' => $s['query']];
}

/** Normalised absolute URL (no fragment, default port dropped, dot segments removed, %xx normalised). */
function audit_url_norm(string $u): ?string
{
    $p = audit_url_parts($u);
    if ($p === null) {
        return null;
    }
    $path = audit_pct_norm(audit_remove_dots($p['path']), "!$&'()*+,;=:@/");
    if ($path === '') {
        $path = '/';
    }
    $q = $p['query'];
    $q = $q === null || $q === '' ? '' : '?' . audit_pct_norm($q, "!$&'()*+,;=:@/?");
    return $p['scheme'] . '://' . $p['host'] . ($p['port'] !== null ? ':' . $p['port'] : '') . $path . $q;
}

/**
 * Query parameters that only carry campaign or click tracking (they never select different content), so a
 * URL with them is the same page as the URL without them. utm_* is matched by prefix.
 */
const AUDIT_TRACKING_PARAMS = ['gclid', 'gbraid', 'wbraid', 'gclsrc', 'dclid', 'fbclid', 'msclkid', 'yclid', 'mc_cid', 'mc_eid', '_ga', '_gl', 'srsltid', 'igshid', 'ref_src', '_hsenc', '_hsmi'];

function audit_is_tracking_param(string $name): bool
{
    $n = strtolower(rawurldecode($name));
    return str_starts_with($n, 'utm_') || in_array($n, AUDIT_TRACKING_PARAMS, true);
}

/**
 * The URL without tracking parameters (see AUDIT_TRACKING_PARAMS) and without a fragment. Other query
 * parameters are kept as they are, in their order. Works on any absolute URL; normalise it first.
 */
function audit_strip_tracking(string $url): string
{
    $hash = strpos($url, '#');
    if ($hash !== false) {
        $url = substr($url, 0, $hash);
    }
    $q = strpos($url, '?');
    if ($q === false) {
        return $url;
    }
    $keep = [];
    foreach (explode('&', substr($url, $q + 1)) as $pair) {
        if ($pair === '') {
            continue;
        }
        if (!audit_is_tracking_param(explode('=', $pair, 2)[0])) {
            $keep[] = $pair;
        }
    }
    return substr($url, 0, $q) . ($keep ? '?' . implode('&', $keep) : '');
}

/**
 * Cloudflare-internal URL (path under /cdn-cgi/): email address obfuscation (/cdn-cgi/l/email-protection),
 * challenge, trace and RUM endpoints that Cloudflare injects into the served HTML. They are not part of
 * the site's own content, so the audit neither crawls nor reports them.
 */
function audit_is_cf_internal(string $url): bool
{
    $p = audit_url_parts($url);
    return $p !== null && stripos($p['path'], '/cdn-cgi/') === 0;
}

/**
 * The form in which a discovered URL enters the crawl: normalised, without tracking parameters and
 * fragment. Null for URLs the audit ignores (not http(s), Cloudflare-internal).
 */
function audit_crawl_url(string $url): ?string
{
    $n = audit_url_norm($url);
    if ($n === null || audit_is_cf_internal($n)) {
        return null;
    }
    return audit_strip_tracking($n);
}

/** "host[:port]" without a leading www. (the site key: www and non-www are the same site). */
function audit_site_key(string $url): string
{
    $p = audit_url_parts($url);
    if ($p === null) {
        return '';
    }
    return preg_replace('/^www\./', '', $p['host']) . ($p['port'] !== null ? ':' . $p['port'] : '');
}

function audit_origin(string $url): string
{
    $p = audit_url_parts($url);
    return $p === null ? '' : $p['scheme'] . '://' . $p['host'] . ($p['port'] !== null ? ':' . $p['port'] : '');
}

/** Path plus query, as robots.txt rules see it. */
function audit_path_query(string $url): string
{
    $p = audit_url_parts($url);
    if ($p === null) {
        return '/';
    }
    $path = $p['path'] === '' ? '/' : $p['path'];
    return $path . ($p['query'] !== null && $p['query'] !== '' ? '?' . $p['query'] : '');
}

/** Include/exclude patterns: "*" matches anything; a pattern without a leading "/" or "*" matches anywhere. */
function audit_pattern_match(string $pattern, string $pathQuery): bool
{
    $pattern = trim($pattern);
    if ($pattern === '') {
        return false;
    }
    $anchored = $pattern[0] === '/';
    $re = '~' . ($anchored ? '^' : '') . str_replace('\*', '.*', preg_quote($pattern, '~')) . '~i';
    return (bool) preg_match($re, $pathQuery);
}

/* ------------------------------ robots.txt ------------------------------ */

/**
 * Parse robots.txt (RFC 9309). Returns ['groups' => [['agents'=>[token...], 'rules'=>[[allow(bool), pattern]], 'delay'=>?float]],
 * 'sitemaps' => [url...], 'noindexLines' => int, 'lines' => int].
 */
function audit_robots_parse(string $txt): array
{
    $txt = substr($txt, 0, 512000); // parse at least 500 KiB
    if (str_starts_with($txt, "\xEF\xBB\xBF")) {
        $txt = substr($txt, 3);
    }
    $groups = [];
    $cur = null;
    $lastWasAgent = false;
    $sitemaps = [];
    $noindex = 0;
    $lines = preg_split('/\r\n|\r|\n/', $txt) ?: [];
    foreach ($lines as $line) {
        $h = strpos($line, '#');
        if ($h !== false) {
            $line = substr($line, 0, $h);
        }
        $line = trim($line);
        if ($line === '' || strpos($line, ':') === false) {
            continue;
        }
        [$k, $v] = explode(':', $line, 2);
        $k = strtolower(trim($k));
        $v = trim($v);
        if ($k === 'user-agent' || $k === 'useragent' || $k === 'user agent') {
            if (!$lastWasAgent || $cur === null) {
                if ($cur !== null) {
                    $groups[] = $cur;
                }
                $cur = ['agents' => [], 'rules' => [], 'delay' => null];
            }
            $tok = $v === '*' ? '*' : strtolower((string) preg_replace('/[^A-Za-z_\-].*$/s', '', $v));
            if ($tok !== '') {
                $cur['agents'][] = $tok;
            }
            $lastWasAgent = true;
            continue;
        }
        if ($k === 'sitemap') {
            if ($v !== '') {
                $sitemaps[] = $v;
            }
            continue; // not a group member
        }
        if ($k === 'noindex') {
            $noindex++;
        }
        $lastWasAgent = false;
        if ($cur === null) {
            continue; // rules before any user-agent line are ignored
        }
        if ($k === 'allow' || $k === 'disallow') {
            if ($v !== '') {
                $cur['rules'][] = [$k === 'allow', $v];
            }
        } elseif ($k === 'crawl-delay' && is_numeric($v)) {
            $cur['delay'] = (float) $v;
        }
    }
    if ($cur !== null) {
        $groups[] = $cur;
    }
    return ['groups' => $groups, 'sitemaps' => array_values(array_unique($sitemaps)), 'noindexLines' => $noindex, 'lines' => count($lines)];
}

/** Rules for one product token (case-insensitive), merged across its groups, falling back to "*". */
function audit_robots_for(array $parsed, string $token): array
{
    $token = strtolower($token);
    foreach ([$token, '*'] as $want) {
        $rules = [];
        $delay = null;
        $hit = false;
        foreach ($parsed['groups'] as $g) {
            if (in_array($want, $g['agents'], true)) {
                $hit = true;
                $rules = array_merge($rules, $g['rules']);
                if ($g['delay'] !== null) {
                    $delay = $g['delay'];
                }
            }
        }
        if ($hit) {
            return ['group' => $want, 'rules' => $rules, 'delay' => $delay];
        }
    }
    return ['group' => null, 'rules' => [], 'delay' => null];
}

/** Does a robots pattern match a path? Returns the match length (pattern octets) or -1. */
function audit_robots_match(string $pattern, string $path): int
{
    $pat = audit_pct_norm($pattern, "!$&'()*+,;=:@/?");
    $end = str_ends_with($pat, '$');
    if ($end) {
        $pat = substr($pat, 0, -1);
    }
    $re = '~^' . str_replace('\*', '.*', preg_quote($pat, '~')) . ($end ? '$' : '') . '~s';
    return preg_match($re, $path) ? strlen($pattern) : -1;
}

/**
 * Is $pathQuery allowed by $rules ([[allow, pattern]...])? The longest match wins; on a tie Allow wins.
 * Returns [allowed(bool), matched rule ("Disallow: /x") or null].
 */
function audit_robots_allowed(array $rules, string $pathQuery): array
{
    $path = audit_pct_norm($pathQuery, "!$&'()*+,;=:@/?");
    if ($path === '/robots.txt') {
        return [true, null];
    }
    $best = -1;
    $allow = true;
    $rule = null;
    foreach ($rules as [$isAllow, $pattern]) {
        $len = audit_robots_match($pattern, $path);
        if ($len < 0) {
            continue;
        }
        if ($len > $best || ($len === $best && $isAllow && !$allow)) {
            $best = $len;
            $allow = $isAllow;
            $rule = ($isAllow ? 'Allow: ' : 'Disallow: ') . $pattern;
        }
    }
    return [$allow, $rule];
}

/* ------------------------------- Fetching ------------------------------- */

/** Public IP for a host (cached for this request), or null when it is private, reserved or unknown. */
function audit_host_ip(string $host): ?string
{
    static $cache = [];
    $h = trim($host, '[]');
    if (!array_key_exists($h, $cache)) {
        $cache[$h] = sitescan_public_ip($h);
    }
    return $cache[$h];
}

/**
 * Create a cURL handle for one request without following redirects.
 * $o: method GET|HEAD, accept 'html'|'xml'|'any'|'none' (body types that are read), headers[] extra.
 * Returns [CurlHandle, stdClass $r] or a string error (unsafe URL).
 */
function audit_curl(string $url, array $o = [])
{
    $p = audit_url_parts($url);
    if ($p === null) {
        return 'Not an http(s) URL';
    }
    $port = $p['port'] ?? ($p['scheme'] === 'https' ? 443 : 80);
    if (!in_array($port, [80, 443], true) && !audit_local_fetch()) {
        return 'Port ' . $port . ' is not allowed';
    }
    $ip = audit_host_ip($p['host']);
    if ($ip === null) {
        return 'The host does not resolve to a public IP address';
    }
    $r = new stdClass();
    $r->url = $url;
    $r->code = 0;
    $r->headers = [];
    $r->body = '';
    $r->bytes = 0;
    $r->truncated = false;
    $r->skipped = false;
    $r->first = true;
    $r->ct = '';
    $accept = $o['accept'] ?? 'html';
    $keep = $o['keep'] ?? AUDIT_KEEP_BYTES;
    $count = $o['count'] ?? AUDIT_COUNT_BYTES;
    $sink = $o['sink'] ?? null; // a stream to write the body to (sitemaps)
    $ch = curl_init($url);
    $hdr = array_merge([
        'Accept: ' . ($accept === 'xml' ? 'application/xml,text/xml;q=0.9,*/*;q=0.5' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'),
        'Accept-Language: en',
    ], $o['headers'] ?? []);
    $opts = [
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => $o['timeout'] ?? AUDIT_TIMEOUT,
        CURLOPT_CONNECTTIMEOUT => 6,
        CURLOPT_USERAGENT => AUDIT_UA,
        CURLOPT_HTTPHEADER => $hdr,
        CURLOPT_ENCODING => '',
        CURLOPT_HEADERFUNCTION => function ($ch, $h) use ($r) {
            $len = strlen($h);
            $line = trim($h);
            if (preg_match('~^HTTP/\S+\s+(\d{3})~', $line, $m)) {
                $r->headers = [];
                $r->code = (int) $m[1];
            } elseif (($c = strpos($line, ':')) !== false) {
                $r->headers[strtolower(trim(substr($line, 0, $c)))][] = trim(substr($line, $c + 1));
            }
            return $len;
        },
        CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use ($r, $accept, $keep, $count, $sink) {
            if ($r->first) {
                $r->first = false;
                $r->ct = strtolower(trim(explode(';', (string) ($r->headers['content-type'][0] ?? ''))[0]));
                $isHtml = $r->ct === '' || str_contains($r->ct, 'html');
                $isXml = str_contains($r->ct, 'xml') || str_contains($r->ct, 'gzip') || $r->ct === 'text/plain' || $r->ct === 'application/octet-stream';
                $read = ($r->code >= 200 && $r->code < 300) && ($accept === 'any' || ($accept === 'html' && $isHtml) || ($accept === 'xml' && ($isXml || $isHtml)));
                if (!$read) {
                    $r->skipped = true;
                    return 0;
                }
            }
            $len = strlen($chunk);
            $r->bytes += $len;
            if ($sink) {
                fwrite($sink, $chunk);
            } elseif (strlen($r->body) < $keep) {
                $r->body .= substr($chunk, 0, $keep - strlen($r->body));
            }
            if ($r->bytes >= $count) {
                $r->truncated = true;
                return 0;
            }
            return $len;
        },
    ];
    if (($o['method'] ?? 'GET') === 'HEAD') {
        $opts[CURLOPT_NOBODY] = true;
    }
    if (!filter_var(trim($p['host'], '[]'), FILTER_VALIDATE_IP)) {
        $opts[CURLOPT_RESOLVE] = [$p['host'] . ':' . $port . ':' . $ip];
    }
    if (defined('CURLOPT_PROTOCOLS')) {
        $opts[CURLOPT_PROTOCOLS] = CURLPROTO_HTTP | CURLPROTO_HTTPS;
    }
    curl_setopt_array($ch, $opts);
    return [$ch, $r];
}

/** Collect the outcome of a finished handle into $r (status, timing, error, location). */
function audit_curl_finish($ch, stdClass $r, int $errno = -1): stdClass
{
    if ($errno < 0) {
        $errno = curl_errno($ch);
    }
    $r->status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE) ?: $r->code;
    $r->ttfb = (int) round(((float) curl_getinfo($ch, CURLINFO_STARTTRANSFER_TIME)) * 1000);
    $r->total = (int) round(((float) curl_getinfo($ch, CURLINFO_TOTAL_TIME)) * 1000);
    $r->error = '';
    // 23 = we stopped reading on purpose (not HTML, redirect body, or size cap).
    if ($errno !== 0 && !($errno === 23 && ($r->skipped || $r->truncated))) {
        $r->error = audit_curl_error_text($errno, curl_error($ch));
        if ($r->status >= 200 && $r->status < 300 && $errno === 28 && $r->bytes > 0) {
            $r->error = 'Timed out while downloading the page';
        }
    }
    $loc = $r->headers['location'][0] ?? '';
    $r->location = $loc !== '' ? audit_url_resolve($r->url, $loc) : null;
    $r->locationRaw = $loc;
    return $r;
}

function audit_curl_error_text(int $errno, string $msg): string
{
    $map = [6 => 'DNS lookup failed', 7 => 'Connection refused', 28 => 'Timed out', 35 => 'TLS handshake failed', 51 => 'TLS certificate does not match the host', 52 => 'Empty reply from server', 56 => 'Connection reset', 60 => 'TLS certificate problem', 47 => 'Too many redirects'];
    return ($map[$errno] ?? 'Network error') . ($msg !== '' ? ' (' . $msg . ')' : '');
}

/**
 * Fetch one URL, following up to $maxHops redirects with every hop checked. Used for robots.txt,
 * homepage variants and sitemaps. Returns ['status','final','chain'=>[[url,status]],'headers','body','bytes','error','ttfb','total','ct','truncated'].
 */
function audit_fetch_one(string $url, array $o = [], int $maxHops = 5): array
{
    $chain = [];
    $cur = $url;
    for ($hop = 0; $hop <= $maxHops; $hop++) {
        $h = audit_curl($cur, $o);
        if (is_string($h)) {
            return ['status' => 0, 'final' => $cur, 'chain' => $chain, 'headers' => [], 'body' => '', 'bytes' => 0, 'error' => $h, 'ttfb' => 0, 'total' => 0, 'ct' => '', 'truncated' => false];
        }
        [$ch, $r] = $h;
        curl_exec($ch);
        audit_curl_finish($ch, $r);
        curl_close($ch);
        $chain[] = [$cur, $r->status];
        if ($r->status >= 300 && $r->status < 400 && $r->location) {
            if (in_array($r->location, array_column($chain, 0), true)) {
                return ['status' => $r->status, 'final' => $r->location, 'chain' => $chain, 'headers' => $r->headers, 'body' => '', 'bytes' => 0, 'error' => 'Redirect loop', 'ttfb' => $r->ttfb, 'total' => $r->total, 'ct' => $r->ct, 'truncated' => false];
            }
            $cur = $r->location;
            continue;
        }
        return ['status' => $r->status, 'final' => $cur, 'chain' => $chain, 'headers' => $r->headers, 'body' => $r->body, 'bytes' => $r->bytes, 'error' => $r->error, 'ttfb' => $r->ttfb, 'total' => $r->total, 'ct' => $r->ct, 'truncated' => $r->truncated];
    }
    return ['status' => 0, 'final' => $cur, 'chain' => $chain, 'headers' => [], 'body' => '', 'bytes' => 0, 'error' => 'Too many redirects', 'ttfb' => 0, 'total' => 0, 'ct' => '', 'truncated' => false];
}

/**
 * Fetch and parse robots.txt for an origin (RFC 9309: up to 5 redirects, 4xx = no rules,
 * 5xx or network error = everything disallowed until it can be read).
 */
function audit_robots_fetch(string $origin): array
{
    $res = audit_fetch_one($origin . '/robots.txt', ['accept' => 'any', 'keep' => 512000, 'count' => 1048576], 5);
    $st = $res['status'];
    $out = ['origin' => $origin, 'status' => $st, 'fetchedAt' => gmdate('c'), 'final' => $res['final'], 'error' => $res['error'], 'bytes' => $res['bytes'],
        'mode' => 'rules', 'self' => ['group' => null, 'rules' => [], 'delay' => null], 'google' => ['group' => null, 'rules' => [], 'delay' => null], 'sitemaps' => [], 'noindexLines' => 0, 'redirects' => count($res['chain']) - 1];
    if ($st >= 200 && $st < 300 && $res['error'] === '') {
        $p = audit_robots_parse($res['body']);
        $out['self'] = audit_robots_for($p, AUDIT_UA_TOKEN);
        $out['google'] = audit_robots_for($p, 'googlebot');
        $out['sitemaps'] = $p['sitemaps'];
        $out['noindexLines'] = $p['noindexLines'];
        $out['tooBig'] = $res['bytes'] > 512000;
    } elseif ($st >= 400 && $st < 500) {
        $out['mode'] = 'allow_all';
    } else {
        $out['mode'] = 'disallow_all';
    }
    return $out;
}

/** Robots verdict for a URL given a fetched robots record and 'self' or 'google'. */
function audit_robots_check(array $robots, string $url, string $who = 'self'): array
{
    if (($robots['mode'] ?? 'rules') === 'allow_all') {
        return [true, null];
    }
    if (($robots['mode'] ?? '') === 'disallow_all') {
        return [false, 'robots.txt could not be read (HTTP ' . ($robots['status'] ?? 0) . ')'];
    }
    return audit_robots_allowed($robots[$who]['rules'] ?? [], audit_path_query($url));
}

/** Seconds from a Retry-After header (delta seconds or HTTP date), or null. */
function audit_retry_after(array $headers): ?int
{
    $v = trim((string) ($headers['retry-after'][0] ?? ''));
    if ($v === '') {
        return null;
    }
    if (ctype_digit($v)) {
        return (int) $v;
    }
    $t = strtotime($v);
    return $t ? max(0, $t - time()) : null;
}
