<?php
declare(strict_types=1);

/*
 * Website scan for the AI business profile: reads a project's homepage (and an About page when
 * linked) and returns the visible facts as plain text. Only public http(s) addresses are fetched
 * (no private, loopback or link-local IPs, re-checked on every redirect), at most 1.5 MB per page.
 */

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
        if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE)) {
            return null;
        }
    }
    return $ips[0] ?? null;
}

/** @return array{0:int,1:string,2:string} status, final url, body */
function sitescan_get(string $url): array
{
    for ($hop = 0; $hop < 4; $hop++) {
        $p = parse_url($url);
        $scheme = strtolower((string) ($p['scheme'] ?? ''));
        $host = strtolower((string) ($p['host'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true) || $host === '' || isset($p['user']) || isset($p['pass'])) {
            return [0, $url, ''];
        }
        $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
        if (!in_array($port, [80, 443], true)) {
            return [0, $url, ''];
        }
        $ip = sitescan_public_ip($host);
        if ($ip === null) {
            return [0, $url, ''];
        }
        $body = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => false,
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_CONNECTTIMEOUT => 8,
            CURLOPT_RESOLVE => [$host . ':' . $port . ':' . $ip],
            CURLOPT_HTTPHEADER => ['Accept: text/html,application/xhtml+xml', 'Accept-Language: en'],
            CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; SiteliftBot/2.0; business profile)',
            CURLOPT_ENCODING => '',
            CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$body) {
                $body .= $chunk;
                return strlen($body) > 1500000 ? 0 : strlen($chunk);
            },
        ]);
        curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $loc = (string) (curl_getinfo($ch, CURLINFO_REDIRECT_URL) ?: '');
        curl_close($ch);
        if ($status >= 300 && $status < 400 && $loc !== '') {
            $url = $loc;
            continue;
        }
        return [$status, $url, $body];
    }
    return [0, $url, ''];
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

/** GET /api/site-scan?domain=example.com */
function sitescan_route(array $me): void
{
    $domain = strtolower(trim((string) ($_GET['domain'] ?? '')));
    $domain = preg_replace('#^https?://#', '', $domain);
    $domain = explode('/', $domain)[0];
    if ($domain === '' || !preg_match('/^[a-z0-9.-]+\.[a-z]{2,}$/', $domain)) {
        json_error(422, 'BAD_DOMAIN', 'Enter a valid domain first, e.g. example.com.');
    }
    throttle('sitescan:' . ($me['id'] ?? ''), 30, 3600);
    [$status, $final, $html] = sitescan_get('https://' . $domain . '/');
    if ($status !== 200 || $html === '') {
        [$status, $final, $html] = sitescan_get('http://' . $domain . '/');
    }
    if ($status !== 200 || $html === '') {
        json_error(502, 'FETCH_FAILED', 'Could not read ' . $domain . ' (HTTP ' . $status . '). Check the domain, or fill in the business profile by hand.');
    }
    $home = sitescan_text($html);
    $pages = [['url' => $final, 'title' => $home['title'], 'description' => $home['description'], 'headings' => $home['headings'], 'text' => $home['text']]];
    // One more page that usually describes the business best.
    foreach ($home['links'] as $l) {
        if (!preg_match('/\b(about|about-us|who-we-are|company|our-story|services)\b/i', $l['href'] . ' ' . $l['text'])) {
            continue;
        }
        $u = $l['href'];
        if (str_starts_with($u, '/')) {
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
    json_out(['domain' => $domain, 'lang' => $home['lang'], 'nav' => $home['nav'], 'schemaTypes' => $home['schemaTypes'], 'pages' => $pages]);
}
