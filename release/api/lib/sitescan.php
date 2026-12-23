<?php
declare(strict_types=1);

/*
 * Website scan for the AI business profile: reads a project's homepage (and an About page when
 * linked) and returns the visible facts as plain text. Only public http(s) addresses are fetched
 * (no private, loopback or link-local IPs, re-checked on every redirect), at most 1.5 MB per page.
 */

/**
 * Is this a public internet address? The IPv4 address inside a mapped, compatible, NAT64 or 6to4 IPv6 address is
 * checked instead of the wrapper, and the ranges PHP's filter lets through (carrier NAT, benchmarking, protocol
 * assignments, multicast) count as private.
 */
function sitescan_ip_public(string $ip): bool
{
    $b = @inet_pton($ip);
    if ($b === false || !filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
        return false;
    }
    if (strlen($b) === 16) {
        $h = bin2hex($b);
        $zero = str_repeat('0', 16);
        foreach (['0000' . $zero . 'ffff' => 12, '00000000' . $zero => 12, '0064ff9b' . $zero => 12, '2002' => 2] as $prefix => $at) {
            if (str_starts_with($h, (string) $prefix)) {
                return sitescan_ip_public((string) inet_ntop(substr($b, $at, 4)));
            }
        }
        return (ord($b[0]) & 0xe0) === 0x20 && !str_starts_with($h, '20010000'); // global unicast only, no Teredo
    }
    $n = ip2long($ip);
    foreach (['100.64.0.0' => 10, '192.0.0.0' => 24, '198.18.0.0' => 15, '224.0.0.0' => 4] as $net => $bits) {
        if (($n >> (32 - $bits)) === (ip2long($net) >> (32 - $bits))) {
            return false;
        }
    }
    return true;
}

function sitescan_public_ip(string $host): ?string
{
    $ips = filter_var($host, FILTER_VALIDATE_IP) ? [$host] : (gethostbynamel($host) ?: []);
    // Test-only: local fixture sites (php -S 127.0.0.1:...) may be fetched when SITELIFT_ALLOW_LOCAL_FETCH=1.
    // Production never sets this variable, so loopback, private and reserved addresses stay blocked there.
    $allowLoopback = getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1';
    foreach ($ips as $ip) {
        if ($allowLoopback && str_starts_with($ip, '127.')) {
            continue;
        }
        if (!sitescan_ip_public($ip)) {
            return null;
        }
    }
    return $ips[0] ?? null;
}

/** User-Agent for website reads: a normal browser string (some sites and firewalls block bot-like agents) plus the app name. */
const SITESCAN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Sitelift-SEO/2';

/** @return array{0:int,1:string,2:string} status, final url, body */
function sitescan_get(string $url): array
{
    $r = sitescan_fetch($url);
    return [$r['status'], $r['url'], $r['body']];
}

/**
 * GET a public page (redirects followed by hand, each hop re-checked).
 * @return array{status:int,url:string,body:string,error:string} error: '', 'blocked', 'dns', 'timeout', 'connect', 'redirects'
 */
function sitescan_fetch(string $url): array
{
    for ($hop = 0; $hop < 5; $hop++) {
        $p = parse_url($url);
        $scheme = strtolower((string) ($p['scheme'] ?? ''));
        $host = strtolower((string) ($p['host'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true) || $host === '' || isset($p['user']) || isset($p['pass'])) {
            return ['status' => 0, 'url' => $url, 'body' => '', 'error' => 'blocked'];
        }
        $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
        if (!in_array($port, [80, 443], true)) {
            return ['status' => 0, 'url' => $url, 'body' => '', 'error' => 'blocked'];
        }
        $ip = sitescan_public_ip($host);
        if ($ip === null) {
            $known = filter_var($host, FILTER_VALIDATE_IP) || gethostbynamel($host);
            return ['status' => 0, 'url' => $url, 'body' => '', 'error' => $known ? 'blocked' : 'dns'];
        }
        $body = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => false,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_RESOLVE => [$host . ':' . $port . ':' . $ip],
            CURLOPT_HTTPHEADER => [
                'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language: en-US,en;q=0.9',
                'Cache-Control: no-cache',
                'Upgrade-Insecure-Requests: 1',
            ],
            CURLOPT_USERAGENT => SITESCAN_UA,
            CURLOPT_ENCODING => '',
            CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body) {
                $body .= $chunk;
                return strlen($body) > 1500000 ? 0 : strlen($chunk);
            },
        ]);
        curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $loc = (string) (curl_getinfo($ch, CURLINFO_REDIRECT_URL) ?: '');
        curl_close($ch);
        if ($status >= 300 && $status < 400 && $loc !== '') {
            $url = $loc;
            continue;
        }
        // 23 = the write callback stopped at the size cap: the page is used as read so far.
        $error = $status === 0 && $errno !== 23 ? ($errno === CURLE_OPERATION_TIMEDOUT ? 'timeout' : 'connect') : '';
        return ['status' => $status, 'url' => $url, 'body' => $body, 'error' => $error];
    }
    return ['status' => 0, 'url' => $url, 'body' => '', 'error' => 'redirects'];
}

function sitescan_text(string $html): array
{
    $out = ['title' => '', 'description' => '', 'headings' => [], 'nav' => [], 'text' => '', 'schemaTypes' => [], 'lang' => '', 'links' => []];
    if ($html === '') {
        return $out;
    }
    // Keep words of neighbouring blocks apart once tags are stripped.
    $html = preg_replace('#<(/?(?:p|div|h[1-6]|li|br|section|article|td|th|tr|header|footer|nav|a|span|button)\b)#i', ' <$1', $html) ?? $html;
    $prev = libxml_use_internal_errors(true);
    $doc = new DOMDocument();
    $doc->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    $x = new DOMXPath($doc);
    $clean = fn($s) => trim(preg_replace('/\s+/u', ' ', (string) $s));
    $out['title'] = $clean($x->evaluate('string(//title)'));
    $out['lang'] = $clean($x->evaluate('string(//html/@lang)'));
    foreach (['description', 'og:description'] as $m) {
        $v = $clean($x->evaluate("string(//meta[@name='$m' or @property='$m']/@content)"));
        if ($v !== '') {
            $out['description'] = $v;
            break;
        }
    }
    foreach ($x->query('//script[@type="application/ld+json"]') as $s) {
        $j = json_decode($s->textContent, true);
        foreach ((isset($j['@graph']) ? $j['@graph'] : [$j]) as $node) {
            if (is_array($node) && isset($node['@type'])) {
                foreach ((array) $node['@type'] as $t) {
                    $out['schemaTypes'][] = (string) $t;
                }
            }
        }
    }
    $out['schemaTypes'] = array_values(array_unique($out['schemaTypes']));
    foreach ($x->query('//script|//style|//noscript|//svg|//iframe|//form') as $n) {
        $n->parentNode?->removeChild($n);
    }
    foreach ($x->query('//h1|//h2|//h3') as $h) {
        $t = $clean($h->textContent);
        if ($t !== '' && mb_strlen($t) < 160 && count($out['headings']) < 40) {
            $out['headings'][] = $t;
        }
    }
    foreach ($x->query('//nav//a|//header//a') as $a) {
        $t = $clean($a->textContent);
        if ($t !== '' && mb_strlen($t) < 40 && !in_array($t, $out['nav'], true) && count($out['nav']) < 40) {
            $out['nav'][] = $t;
        }
    }
    foreach ($x->query('//a[@href]') as $a) {
        $out['links'][] = ['href' => (string) $a->getAttribute('href'), 'text' => $clean($a->textContent)];
    }
    $body = $x->query('//main')->item(0) ?: $x->query('//body')->item(0);
    $out['text'] = $body ? mb_substr($clean($body->textContent), 0, 6000) : '';
    return $out;
}

/** Plain-words reason a website could not be read, for the business profile screens. */
function sitescan_reason(array $r): string
{
    $s = (int) $r['status'];
    if ($s === 403 || $s === 401 || $s === 429 || $s === 503) {
        return 'the site refused the request (HTTP ' . $s . '); it probably blocks automated visits or uses a firewall';
    }
    if ($s >= 400) {
        return 'the site answered with HTTP ' . $s;
    }
    if ($s === 200) {
        return 'the page was empty';
    }
    return match ($r['error']) {
        'dns' => 'the domain could not be found (DNS)',
        'blocked' => 'the address is private or not allowed',
        'timeout' => 'the site did not answer in time',
        'redirects' => 'the site redirects too many times',
        default => 'the server could not connect to it',
    };
}

/**
 * GET /api/site-scan?domain=example.com
 * Always answers 200 for a valid domain: {ok:true, ...pages} or {ok:false, status, reason, tried}. A site that cannot be
 * read is not an error for the caller: the business profile is then written from the name, domain and other signals.
 */
function sitescan_route(array $me): void
{
    $domain = strtolower(trim((string) ($_GET['domain'] ?? '')));
    $domain = preg_replace('#^https?://#', '', $domain);
    $domain = explode('/', $domain)[0];
    $domain = explode(':', $domain)[0];
    if ($domain === '' || !preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $domain)) {
        json_error(422, 'BAD_DOMAIN', 'Enter a valid domain first, e.g. example.com.');
    }
    throttle('sitescan:' . ($me['id'] ?? ''), 30, 3600);
    $bare = preg_replace('/^www\./', '', $domain);
    // The domain as entered first, then the other www variant; https before http.
    $hosts = array_values(array_unique([$domain, $domain === $bare ? 'www.' . $bare : $bare]));
    $tried = [];
    $res = null;
    $first = null;
    $noDns = [];
    foreach (['https', 'http'] as $scheme) {
        foreach ($hosts as $h) {
            if (isset($noDns[$h])) {
                continue;
            }
            $r = sitescan_fetch($scheme . '://' . $h . '/');
            $tried[] = $scheme . '://' . $h . '/ ' . ($r['status'] ? 'HTTP ' . $r['status'] : ($r['error'] ?: 'no answer'));
            $first ??= $r;
            // Prefer an answer with an HTTP status over a connection failure when reporting why.
            if ($first['status'] === 0 && $r['status'] !== 0) {
                $first = $r;
            }
            if ($r['status'] === 200 && trim($r['body']) !== '') {
                $res = $r;
                break 2;
            }
            if ($r['error'] === 'dns') {
                $noDns[$h] = true;
            }
        }
    }
    if ($res === null) {
        json_out(['ok' => false, 'domain' => $domain, 'status' => (int) ($first['status'] ?? 0), 'reason' => sitescan_reason($first ?? ['status' => 0, 'error' => 'connect']), 'tried' => $tried]);
    }
    $final = $res['url'];
    $home = sitescan_text($res['body']);
    $pages = [['url' => $final, 'title' => $home['title'], 'description' => $home['description'], 'headings' => $home['headings'], 'text' => $home['text']]];
    // One more page that usually describes the business best.
    foreach ($home['links'] as $l) {
        if (!preg_match('/\b(about|about-us|who-we-are|company|our-story|services)\b/i', $l['href'] . ' ' . $l['text'])) {
            continue;
        }
        $u = $l['href'];
        if (str_starts_with($u, '/') && !str_starts_with($u, '//')) {
            $p = parse_url($final);
            $u = $p['scheme'] . '://' . $p['host'] . $u;
        }
        if (parse_url($u, PHP_URL_HOST) !== parse_url($final, PHP_URL_HOST)) {
            continue;
        }
        [$s2, $f2, $h2] = sitescan_get($u);
        if ($s2 === 200 && $h2 !== '') {
            $t = sitescan_text($h2);
            $pages[] = ['url' => $f2, 'title' => $t['title'], 'description' => $t['description'], 'headings' => array_slice($t['headings'], 0, 20), 'text' => mb_substr($t['text'], 0, 3000)];
        }
        break;
    }
    json_out(['ok' => true, 'domain' => $domain, 'lang' => $home['lang'], 'nav' => $home['nav'], 'schemaTypes' => $home['schemaTypes'], 'pages' => $pages]);
}
