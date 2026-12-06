<?php
declare(strict_types=1);

/*
 * Competitor analysis: page fetching, sitemap counting, tech fingerprints, page facts and third-party authority.
 *
 * Fetching follows the same safety rules as sitescan_get(): http(s) on ports 80/443 only, public IPs only
 * (checked with sitescan_public_ip() on every hop and pinned with CURLOPT_RESOLVE), a byte cap per response.
 *
 * TEST ONLY: when the environment variable SITELIFT_FAKE_SERP points to a fixtures folder, no network is used:
 *   <dir>/serp/<slug>.json      SERP for a keyword (slug = lower-case keyword, non-alphanumerics as "-")
 *   <dir>/web/<host>/<path>     page bodies ("/" = index.html); <file>.headers.json for headers, <file>.redirect for a 301
 *   <dir>/api/crux/<host>.json, <dir>/api/openpagerank.json, <dir>/api/ahrefs.json   API answers
 * Never set it on a real install.
 */

function cmp_fake_dir(): string
{
    $d = (string) getenv('SITELIFT_FAKE_SERP');
    return $d !== '' && is_dir($d) ? rtrim($d, '/') : '';
}

function cmp_slug(string $s): string
{
    return trim((string) preg_replace('/[^a-z0-9]+/', '-', mb_strtolower($s)), '-');
}

/**
 * GET a public URL. $o: maxBytes (default 1.5 MB), timeout (15), accept, onChunk (fn(string $chunk): bool, false stops; body is then not kept).
 * Returns ['status', 'url' final, 'headers' (lower-case name => value), 'body', 'bytes', 'truncated', 'redirects' [urls], 'ms', 'error'].
 */
function cmp_fetch(string $url, array $o = []): array
{
    $max = (int) ($o['maxBytes'] ?? 1500000);
    $timeout = (int) ($o['timeout'] ?? 15);
    $onChunk = $o['onChunk'] ?? null;
    $out = ['status' => 0, 'url' => $url, 'headers' => [], 'body' => '', 'bytes' => 0, 'truncated' => false, 'redirects' => [], 'ms' => 0, 'error' => ''];
    $t0 = microtime(true);
    $fake = cmp_fake_dir();
    for ($hop = 0; $hop < 5; $hop++) {
        $p = parse_url($url);
        $scheme = strtolower((string) ($p['scheme'] ?? ''));
        $host = strtolower((string) ($p['host'] ?? ''));
        if (!in_array($scheme, ['http', 'https'], true) || $host === '' || isset($p['user']) || isset($p['pass'])) {
            $out['error'] = 'Not a public http(s) address.';
            return $out;
        }
        $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
        if (!in_array($port, [80, 443], true)) {
            $out['error'] = 'Only ports 80 and 443 are fetched.';
            return $out;
        }
        $body = '';
        $bytes = 0;
        $stopped = false;
        $headers = [];
        $write = function (string $chunk) use (&$body, &$bytes, &$stopped, $max, $onChunk): bool {
            $bytes += strlen($chunk);
            if ($onChunk) {
                if ($onChunk($chunk) === false) {
                    $stopped = true;
                    return false;
                }
            } else {
                $body .= $chunk;
            }
            if ($bytes > $max) {
                $stopped = true;
                return false;
            }
            return true;
        };
        if ($fake !== '') {
            $path = str_replace('..', '', rawurldecode((string) ($p['path'] ?? '/')));
            $file = $fake . '/web/' . preg_replace('/[^a-z0-9.-]/', '', $host) . (str_ends_with($path, '/') ? $path . 'index.html' : $path);
            if (is_file($file . '.redirect')) {
                $status = 301;
                $loc = trim((string) file_get_contents($file . '.redirect'));
            } elseif (is_file($file)) {
                $status = 200;
                $loc = '';
                $hj = is_file($file . '.headers.json') ? json_decode((string) file_get_contents($file . '.headers.json'), true) : null;
                $headers = is_array($hj) ? array_change_key_case($hj, CASE_LOWER) : ['content-type' => str_ends_with($file, '.xml') ? 'application/xml' : (str_ends_with($file, '.txt') ? 'text/plain' : 'text/html')];
                $fh = fopen($file, 'rb');
                while (!feof($fh)) {
                    if (!$write((string) fread($fh, 8192))) {
                        break;
                    }
                }
                fclose($fh);
            } else {
                $status = 404;
                $loc = '';
            }
        } else {
            $ip = sitescan_public_ip($host);
            if ($ip === null) {
                $out['error'] = 'The address does not resolve to a public IP.';
                return $out;
            }
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => false,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_TIMEOUT => $timeout,
                CURLOPT_CONNECTTIMEOUT => 8,
                CURLOPT_RESOLVE => [$host . ':' . $port . ':' . $ip],
                CURLOPT_HTTPHEADER => ['Accept: ' . ($o['accept'] ?? 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'), 'Accept-Language: en'],
                CURLOPT_USERAGENT => 'Mozilla/5.0 (compatible; SiteliftBot/2.0; competitor analysis)',
                CURLOPT_ENCODING => '',
                CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$headers) {
                    $len = strlen($line);
                    $pos = strpos($line, ':');
                    if ($pos !== false) {
                        $k = strtolower(trim(substr($line, 0, $pos)));
                        $v = trim(substr($line, $pos + 1));
                        $headers[$k] = isset($headers[$k]) ? $headers[$k] . ', ' . $v : $v;
                    } elseif (preg_match('#^HTTP/#', $line)) {
                        $headers = [];
                    }
                    return $len;
                },
                CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use ($write) {
                    return $write($chunk) ? strlen($chunk) : 0;
                },
            ]);
            curl_exec($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $loc = (string) (curl_getinfo($ch, CURLINFO_REDIRECT_URL) ?: '');
            $err = curl_errno($ch) && !$stopped ? curl_error($ch) : '';
            curl_close($ch);
            if ($err !== '' && $status === 0) {
                $out['error'] = $err;
            }
        }
        if ($status >= 300 && $status < 400 && $loc !== '') {
            if (!preg_match('#^https?://#i', $loc)) {
                $loc = $scheme . '://' . $host . (str_starts_with($loc, '/') ? '' : '/') . $loc;
            }
            $out['redirects'][] = $url;
            $url = $loc;
            continue;
        }
        $out['status'] = $status;
        $out['url'] = $url;
        $out['headers'] = $headers;
        $out['body'] = $body;
        $out['bytes'] = $bytes;
        $out['truncated'] = $stopped;
        $out['ms'] = (int) round((microtime(true) - $t0) * 1000);
        return $out;
    }
    $out['error'] = 'Too many redirects.';
    return $out;
}

/* ------------------------------- Sitemaps ------------------------------- */

/**
 * Streaming <loc> counter for one sitemap file (XML, gzipped XML or plain text). Keeps only a short tail between
 * chunks, so a 50 MB sitemap never sits in memory. Feed chunks with ->add(), read ->type, ->locs, ->children.
 */
final class CmpSitemapCounter
{
    public string $type = '';        // urlset | sitemapindex | text
    public int $locs = 0;            // page URLs (urlset / text)
    public int $unique = 0;
    public array $children = [];     // child sitemap URLs (sitemapindex)
    public bool $capped = false;
    private string $buf = '';
    private $inflate = null;
    private bool $started = false;
    private array $seen;
    private int $maxChildren;
    private int $maxUrls;

    public function __construct(array &$seen, int $maxChildren = 500, int $maxUrls = 2000000)
    {
        $this->seen = &$seen;
        $this->maxChildren = $maxChildren;
        $this->maxUrls = $maxUrls;
    }

    public function add(string $chunk): bool
    {
        if (!$this->started) {
            $this->started = true;
            if (strncmp($chunk, "\x1f\x8b", 2) === 0) {
                $this->inflate = inflate_init(ZLIB_ENCODING_GZIP);
            }
        }
        if ($this->inflate) {
            $chunk = (string) @inflate_add($this->inflate, $chunk, ZLIB_SYNC_FLUSH);
        }
        $this->buf .= $chunk;
        if ($this->type === '') {
            if (stripos($this->buf, '<sitemapindex') !== false) {
                $this->type = 'sitemapindex';
            } elseif (stripos($this->buf, '<urlset') !== false) {
                $this->type = 'urlset';
            } elseif (strlen($this->buf) > 512 && strpos(ltrim($this->buf), '<') !== 0) {
                $this->type = 'text';
            }
        }
        $this->scan(false);
        return !$this->capped;
    }

    public function finish(): void
    {
        if ($this->type === '' && trim($this->buf) !== '' && strpos(ltrim($this->buf), '<') !== 0) {
            $this->type = 'text';
        }
        $this->scan(true);
    }

    private function count(string $loc): void
    {
        $loc = trim(html_entity_decode($loc, ENT_QUOTES | ENT_XML1));
        if ($loc === '') {
            return;
        }
        if ($this->type === 'sitemapindex') {
            if (count($this->children) < $this->maxChildren) {
                $this->children[] = $loc;
            }
            return;
        }
        $this->locs++;
        $h = crc32($loc);
        if (!isset($this->seen[$h])) {
            $this->seen[$h] = true;
            $this->unique++;
        }
        if ($this->locs >= $this->maxUrls) {
            $this->capped = true;
        }
    }

    private function scan(bool $final): void
    {
        if ($this->type === 'text') {
            $lines = explode("\n", $this->buf);
            $this->buf = $final ? '' : (string) array_pop($lines);
            foreach ($lines as $l) {
                $l = trim($l);
                if (preg_match('#^https?://#i', $l)) {
                    $this->count($l);
                }
            }
            return;
        }
        if ($this->type === '') {
            if (strlen($this->buf) > 65536) {
                $this->buf = substr($this->buf, -4096);
            }
            return;
        }
        if (preg_match_all('#<loc>\s*(.*?)\s*</loc>#is', $this->buf, $m, PREG_OFFSET_CAPTURE)) {
            foreach ($m[1] as [$loc]) {
                $this->count($loc);
                if ($this->capped) {
                    break;
                }
            }
            $last = end($m[0]);
            $this->buf = substr($this->buf, $last[1] + strlen($last[0]));
        }
        // Keep a tail long enough to hold a split <loc>…</loc>.
        if (strlen($this->buf) > 8192) {
            $p = strripos($this->buf, '<loc');
            $this->buf = $p !== false && strlen($this->buf) - $p < 8192 ? substr($this->buf, $p) : substr($this->buf, -16);
        }
    }
}

/** Sitemap URLs listed in robots.txt ("Sitemap:" lines). */
function cmp_robots_sitemaps(string $robots): array
{
    $out = [];
    foreach (preg_split('/\r?\n/', $robots) as $line) {
        if (preg_match('/^\s*sitemap\s*:\s*(\S+)/i', $line, $m) && preg_match('#^https?://#i', $m[1])) {
            $out[] = $m[1];
        }
    }
    return array_values(array_unique($out));
}

/**
 * Count published page URLs in a site's sitemaps (robots.txt "Sitemap:" lines, else common locations).
 * Streams each file with a byte cap; stops at $deadline (unix time), $maxFiles files or $maxUrls URLs.
 * Returns pages (all <loc> in urlsets), unique (deduplicated), files read / known, complete flag and notes.
 */
function cmp_sitemap_count(string $origin, float $deadline, int $maxFiles = 60, int $maxUrls = 2000000): array
{
    $origin = rtrim($origin, '/');
    $res = ['pages' => 0, 'unique' => 0, 'filesRead' => 0, 'filesKnown' => 0, 'complete' => false, 'found' => 'none', 'sitemaps' => [], 'notes' => []];
    $queue = [];
    $r = cmp_fetch($origin . '/robots.txt', ['maxBytes' => 512000, 'timeout' => 10, 'accept' => 'text/plain,*/*']);
    if ($r['status'] === 200 && stripos((string) ($r['headers']['content-type'] ?? 'text/plain'), 'html') === false) {
        $queue = cmp_robots_sitemaps($r['body']);
        if ($queue) {
            $res['found'] = 'robots.txt';
        }
    }
    if (!$queue) {
        $queue = [$origin . '/sitemap.xml', $origin . '/sitemap_index.xml', $origin . '/wp-sitemap.xml', $origin . '/sitemap-index.xml'];
        $res['found'] = 'guess';
    }
    $guessing = $res['found'] === 'guess';
    $seen = [];
    $visited = [];
    $files = 0;
    $known = count($queue);
    $pages = 0;
    $unique = 0;
    $stoppedBy = '';
    while ($queue) {
        if (microtime(true) > $deadline) {
            $stoppedBy = 'time';
            break;
        }
        if ($files >= $maxFiles) {
            $stoppedBy = 'files';
            break;
        }
        $u = array_shift($queue);
        if (isset($visited[$u])) {
            continue;
        }
        $visited[$u] = true;
        $counter = new CmpSitemapCounter($seen, 500, max(1, $maxUrls - $pages));
        $left = max(3, (int) floor($deadline - microtime(true)));
        $f = cmp_fetch($u, ['maxBytes' => 60000000, 'timeout' => min(20, $left), 'accept' => 'application/xml,text/xml,application/gzip,text/plain,*/*', 'onChunk' => fn($c) => $counter->add($c)]);
        $counter->finish();
        if ($f['status'] !== 200 || $counter->type === '') {
            if (!$guessing) {
                $res['notes'][] = 'Could not read ' . $u . ' (HTTP ' . $f['status'] . ')';
            }
            continue;
        }
        $files++;
        if ($guessing) {
            $res['found'] = 'common location';
            $guessing = false;
            $queue = []; // the first common location that answers is used
        }
        $res['sitemaps'][] = $u;
        if ($counter->type === 'sitemapindex') {
            foreach ($counter->children as $c) {
                if (!isset($visited[$c])) {
                    $queue[] = $c;
                    $known++;
                }
            }
        } else {
            $pages += $counter->locs;
            $unique += $counter->unique;
        }
        if ($f['truncated'] || $counter->capped) {
            $stoppedBy = $counter->capped ? 'urls' : 'size';
            if ($counter->capped) {
                break;
            }
        }
    }
    if ($queue && $stoppedBy === '') {
        $stoppedBy = 'files';
    }
    $res['pages'] = $pages;
    $res['unique'] = $unique;
    $res['filesRead'] = $files;
    $res['filesKnown'] = $known;
    $res['sitemaps'] = array_slice($res['sitemaps'], 0, 20);
    $res['complete'] = $stoppedBy === '' && $files > 0;
    if ($stoppedBy !== '') {
        $res['notes'][] = ['time' => 'Stopped after the time limit', 'files' => 'Stopped after ' . $maxFiles . ' sitemap files', 'urls' => 'Stopped at ' . $maxUrls . ' URLs', 'size' => 'A sitemap file was larger than 60 MB and was cut off'][$stoppedBy] . ', so the count is a minimum.';
    }
    if ($files === 0) {
        $res['notes'][] = 'No readable sitemap found.';
    }
    return $res;
}

/* ---------------------------- Tech fingerprints ---------------------------- */

/**
 * Own fingerprint table (not derived from GPL rulesets). Each rule: name, category, then checks:
 *   'html' => regex on the page source, 'gen' => regex on <meta name="generator">, 'hdr' => [header => regex].
 * A regex group 1, when present, is taken as the version.
 */
const CMP_TECH = [
    ['WordPress', 'CMS', ['html' => '#/wp-(?:content|includes)/#i', 'gen' => '#WordPress\s*([\d.]+)?#i', 'hdr' => ['link' => '#wp-json#i']]],
    ['WooCommerce', 'Ecommerce', ['html' => '#woocommerce#i']],
    ['Elementor', 'Page builder', ['html' => '#elementor(?:-frontend|-kit|/assets)#i', 'gen' => '#Elementor\s*([\d.]+)?#i']],
    ['Divi', 'Page builder', ['html' => '#/themes/Divi/|et_pb_#']],
    ['Yoast SEO', 'SEO plugin', ['html' => '#yoast-schema-graph|optimized with the Yoast#i']],
    ['Rank Math', 'SEO plugin', ['html' => '#rank-math|Rank Math SEO#i']],
    ['Shopify', 'Ecommerce', ['html' => '#cdn\.shopify\.com|Shopify\.theme#', 'hdr' => ['x-shopid' => '#.#', 'x-shopify-stage' => '#.#', 'powered-by' => '#Shopify#i']]],
    ['Wix', 'Website builder', ['html' => '#static\.wixstatic\.com|wix-bolt#i', 'gen' => '#Wix\.com#i', 'hdr' => ['x-wix-request-id' => '#.#']]],
    ['Squarespace', 'Website builder', ['html' => '#static1\.squarespace\.com|Static\.SQUARESPACE_CONTEXT#', 'gen' => '#Squarespace#i']],
    ['Webflow', 'Website builder', ['html' => '#data-wf-(?:page|site)=|assets\.website-files\.com|website-files\.com#', 'gen' => '#Webflow#i']],
    ['Framer', 'Website builder', ['html' => '#framerusercontent\.com|data-framer-#', 'gen' => '#Framer\s*([\w.]+)?#i']],
    ['Weebly', 'Website builder', ['html' => '#editmysite\.com|weebly\.com/#i']],
    ['Duda', 'Website builder', ['html' => '#dudamobile\.com|irp\.cdn-website\.com#i']],
    ['GoDaddy Website Builder', 'Website builder', ['html' => '#img1\.wsimg\.com/isteam#i', 'gen' => '#Starfield#i']],
    ['Drupal', 'CMS', ['html' => '#/sites/(?:default|all)/(?:files|themes|modules)/|drupal-settings-json#i', 'gen' => '#Drupal\s*([\d.]+)?#i', 'hdr' => ['x-generator' => '#Drupal\s*([\d.]+)?#i', 'x-drupal-cache' => '#.#']]],
    ['Joomla', 'CMS', ['html' => '#/media/(?:jui|system)/js/#i', 'gen' => '#Joomla!?\s*([\d.]+)?#i']],
    ['Magento', 'Ecommerce', ['html' => '#Magento_|mage/cookies|/static/version\d+/frontend/#']],
    ['BigCommerce', 'Ecommerce', ['html' => '#cdn\d*\.bigcommerce\.com#i']],
    ['PrestaShop', 'Ecommerce', ['html' => '#prestashop#i', 'gen' => '#PrestaShop#i']],
    ['OpenCart', 'Ecommerce', ['html' => '#index\.php\?route=(?:common|product)/#i']],
    ['Ghost', 'CMS', ['gen' => '#Ghost\s*([\d.]+)?#i']],
    ['HubSpot CMS', 'CMS', ['html' => '#hs-sites\.com|/hs-fs/hubfs/|hubspotusercontent#i', 'hdr' => ['x-hs-hub-id' => '#.#']]],
    ['Contentful', 'Headless CMS', ['html' => '#ctfassets\.net#i']],
    ['Sanity', 'Headless CMS', ['html' => '#cdn\.sanity\.io#i']],
    ['Strapi', 'Headless CMS', ['hdr' => ['x-powered-by' => '#Strapi#i']]],
    ['Next.js', 'JS framework', ['html' => '#__NEXT_DATA__|/_next/static/#', 'hdr' => ['x-powered-by' => '#Next\.js\s*([\d.]+)?#i']]],
    ['Nuxt', 'JS framework', ['html' => '#__NUXT__|/_nuxt/#']],
    ['Gatsby', 'JS framework', ['html' => '#___gatsby#', 'gen' => '#Gatsby\s*([\d.]+)?#i']],
    ['Astro', 'JS framework', ['html' => '#astro-island|/_astro/#', 'gen' => '#Astro\s*v?([\d.]+)?#i']],
    ['Angular', 'JS framework', ['html' => '#\sng-version="([\d.]+)"#']],
    ['SvelteKit', 'JS framework', ['html' => '#__sveltekit|/_app/immutable/#']],
    ['Remix', 'JS framework', ['html' => '#__remixContext#']],
    ['Hugo', 'Static site generator', ['gen' => '#Hugo\s*([\d.]+)?#i']],
    ['Jekyll', 'Static site generator', ['gen' => '#Jekyll\s*v?([\d.]+)?#i']],
    ['jQuery', 'JS library', ['html' => '#jquery(?:[.-]([\d.]+))?(?:\.min)?\.js#i']],
    ['Bootstrap', 'CSS framework', ['html' => '#bootstrap(?:[.-]([\d.]+))?(?:\.min)?\.(?:css|js)#i']],
    ['Google Tag Manager', 'Tag manager', ['html' => '#googletagmanager\.com/gtm\.js|GTM-[A-Z0-9]{4,}#']],
    ['Google Analytics 4', 'Analytics', ['html' => '#gtag/js\?id=G-|gtag\(\s*[\'"]config[\'"]\s*,\s*[\'"]G-#']],
    ['Google Ads', 'Advertising', ['html' => '#gtag/js\?id=AW-|googleadservices\.com#']],
    ['Meta Pixel', 'Advertising', ['html' => '#connect\.facebook\.net/[^"\']*/fbevents\.js|fbq\(\s*[\'"]init#']],
    ['LinkedIn Insight', 'Advertising', ['html' => '#snap\.licdn\.com/li\.lms-analytics#']],
    ['Microsoft Clarity', 'Analytics', ['html' => '#clarity\.ms/tag#']],
    ['Hotjar', 'Analytics', ['html' => '#static\.hotjar\.com|hotjar\.com/c/hotjar#']],
    ['Matomo', 'Analytics', ['html' => '#matomo\.js|piwik\.js#i']],
    ['Plausible', 'Analytics', ['html' => '#plausible\.io/js#']],
    ['HubSpot', 'Marketing automation', ['html' => '#js\.hs-scripts\.com|js\.hsforms\.net#']],
    ['Intercom', 'Live chat', ['html' => '#widget\.intercom\.io|intercomcdn#']],
    ['Tawk.to', 'Live chat', ['html' => '#embed\.tawk\.to#']],
    ['Zendesk', 'Live chat', ['html' => '#static\.zdassets\.com#']],
    ['Crisp', 'Live chat', ['html' => '#client\.crisp\.chat#']],
    ['Drift', 'Live chat', ['html' => '#js\.driftt\.com#']],
    ['OneTrust', 'Cookie consent', ['html' => '#cdn\.cookielaw\.org|optanon#i']],
    ['Cookiebot', 'Cookie consent', ['html' => '#consent\.cookiebot\.com#']],
    ['Google reCAPTCHA', 'Security', ['html' => '#google\.com/recaptcha|recaptcha/api\.js#']],
    ['Cloudflare', 'CDN', ['hdr' => ['server' => '#cloudflare#i', 'cf-ray' => '#.#']]],
    ['Fastly', 'CDN', ['hdr' => ['x-served-by' => '#cache-#', 'via' => '#varnish#i', 'fastly-debug-digest' => '#.#']]],
    ['Akamai', 'CDN', ['hdr' => ['server' => '#AkamaiGHost#i', 'x-akamai-transformed' => '#.#']]],
    ['Amazon CloudFront', 'CDN', ['hdr' => ['x-amz-cf-id' => '#.#', 'via' => '#CloudFront#i']]],
    ['Vercel', 'Hosting', ['hdr' => ['x-vercel-id' => '#.#', 'server' => '#Vercel#i']]],
    ['Netlify', 'Hosting', ['hdr' => ['x-nf-request-id' => '#.#', 'server' => '#Netlify#i']]],
    ['WP Engine', 'Hosting', ['hdr' => ['x-powered-by' => '#WP Engine#i', 'wpe-backend' => '#.#']]],
    ['Kinsta', 'Hosting', ['hdr' => ['x-kinsta-cache' => '#.#']]],
    ['Hostinger', 'Hosting', ['hdr' => ['platform' => '#hostinger#i', 'x-hcdn-request-id' => '#.#']]],
    ['Nginx', 'Web server', ['hdr' => ['server' => '#nginx/?([\d.]+)?#i']]],
    ['Apache', 'Web server', ['hdr' => ['server' => '#Apache/?([\d.]+)?#i']]],
    ['LiteSpeed', 'Web server', ['hdr' => ['server' => '#LiteSpeed#i', 'x-litespeed-cache' => '#.#']]],
    ['Microsoft IIS', 'Web server', ['hdr' => ['server' => '#Microsoft-IIS/?([\d.]+)?#i']]],
    ['PHP', 'Language', ['hdr' => ['x-powered-by' => '#PHP/?([\d.]+)?#i']]],
    ['ASP.NET', 'Framework', ['hdr' => ['x-powered-by' => '#ASP\.NET#i', 'x-aspnet-version' => '#([\d.]+)#']]],
    ['Express', 'Framework', ['hdr' => ['x-powered-by' => '#^Express#i']]],
];

/** Detect technologies from page source and response headers. Returns [['name','category','evidence','version']]. */
function cmp_tech_detect(string $html, array $headers): array
{
    $gen = [];
    if (preg_match_all('#<meta[^>]+name=["\']generator["\'][^>]*>#i', $html, $mm)) {
        foreach ($mm[0] as $tag) {
            if (preg_match('#content=["\']([^"\']+)#i', $tag, $c)) {
                $gen[] = $c[1];
            }
        }
    }
    $headers = array_change_key_case($headers, CASE_LOWER);
    $out = [];
    foreach (CMP_TECH as [$name, $cat, $checks]) {
        $hit = null;
        $ver = null;
        if (isset($checks['gen'])) {
            foreach ($gen as $g) {
                if (preg_match($checks['gen'], $g, $m)) {
                    $hit = 'generator: ' . mb_substr($g, 0, 60);
                    $ver = $m[1] ?? null;
                    break;
                }
            }
        }
        if ($hit === null && isset($checks['hdr'])) {
            foreach ($checks['hdr'] as $h => $re) {
                if (isset($headers[$h]) && preg_match($re, (string) $headers[$h], $m)) {
                    $hit = 'header ' . $h . ': ' . mb_substr((string) $headers[$h], 0, 60);
                    $ver = $m[1] ?? null;
                    break;
                }
            }
        }
        if ($hit === null && isset($checks['html']) && preg_match($checks['html'], $html, $m)) {
            $hit = 'source: ' . mb_substr($m[0], 0, 60);
            $ver = $m[1] ?? null;
        }
        if ($hit !== null) {
            $out[] = ['name' => $name, 'category' => $cat, 'evidence' => $hit, 'version' => $ver !== null && $ver !== '' ? $ver : null];
        }
    }
    return $out;
}

/* ------------------------------- Page facts ------------------------------- */

function cmp_word_count(string $text): int
{
    return (int) preg_match_all('/[\p{L}\p{N}][\p{L}\p{N}\'’-]*/u', $text);
}

/**
 * On-page facts for one fetched HTML page. $keyword (optional) adds keyword placement checks.
 */
function cmp_page_facts(string $html, string $url, array $headers = [], string $keyword = ''): array
{
    $f = [
        'url' => $url, 'title' => '', 'titleLength' => 0, 'description' => '', 'descriptionLength' => 0, 'h1' => [], 'h2' => [], 'h3Count' => 0,
        'wordCount' => 0, 'schemaTypes' => [], 'canonical' => '', 'robots' => '', 'noindex' => false, 'lang' => '', 'hreflang' => 0,
        'internalLinks' => 0, 'externalLinks' => 0, 'images' => 0, 'imagesNoAlt' => 0, 'lists' => 0, 'tables' => 0, 'videos' => 0,
        'questionHeadings' => 0, 'openGraph' => false, 'modified' => null, 'keyword' => null,
    ];
    if ($html === '') {
        return $f;
    }
    $prev = libxml_use_internal_errors(true);
    $doc = new DOMDocument();
    $doc->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    $x = new DOMXPath($doc);
    $clean = fn($s) => trim((string) preg_replace('/\s+/u', ' ', (string) $s));
    $f['title'] = $clean($x->evaluate('string(//title)'));
    $f['titleLength'] = mb_strlen($f['title']);
    $f['description'] = $clean($x->evaluate("string(//meta[translate(@name,'DESCRIPTION','description')='description']/@content)"));
    $f['descriptionLength'] = mb_strlen($f['description']);
    $f['canonical'] = $clean($x->evaluate("string(//link[translate(@rel,'CANONICAL','canonical')='canonical']/@href)"));
    $f['robots'] = $clean($x->evaluate("string(//meta[translate(@name,'ROBOTS','robots')='robots']/@content)"));
    $xr = (string) ($headers['x-robots-tag'] ?? '');
    $f['noindex'] = stripos($f['robots'] . ' ' . $xr, 'noindex') !== false;
    $f['lang'] = $clean($x->evaluate('string(//html/@lang)'));
    $f['hreflang'] = (int) $x->evaluate("count(//link[@hreflang])");
    $f['openGraph'] = (int) $x->evaluate("count(//meta[starts-with(@property,'og:')])") > 0;
    foreach ($x->query('//script[@type="application/ld+json"]') as $s) {
        $j = json_decode($s->textContent, true);
        if (!is_array($j)) {
            continue;
        }
        $nodes = isset($j['@graph']) && is_array($j['@graph']) ? $j['@graph'] : (array_is_list($j) ? $j : [$j]);
        foreach ($nodes as $node) {
            if (!is_array($node)) {
                continue;
            }
            foreach ((array) ($node['@type'] ?? []) as $t) {
                $f['schemaTypes'][] = (string) $t;
            }
            if ($f['modified'] === null && isset($node['dateModified']) && is_string($node['dateModified'])) {
                $f['modified'] = substr($node['dateModified'], 0, 10);
            }
        }
    }
    $f['schemaTypes'] = array_values(array_unique($f['schemaTypes']));
    if ($f['modified'] === null) {
        $m = $clean($x->evaluate("string(//meta[@property='article:modified_time']/@content)"));
        $f['modified'] = $m !== '' ? substr($m, 0, 10) : null;
    }
    foreach ($x->query('//script|//style|//noscript|//template|//svg') as $n) {
        $n->parentNode?->removeChild($n);
    }
    foreach ($x->query('//h1') as $h) {
        $t = $clean($h->textContent);
        if ($t !== '' && count($f['h1']) < 5) {
            $f['h1'][] = mb_substr($t, 0, 200);
        }
    }
    foreach ($x->query('//h2') as $h) {
        $t = $clean($h->textContent);
        if ($t !== '') {
            if (count($f['h2']) < 40) {
                $f['h2'][] = mb_substr($t, 0, 160);
            }
            if (str_ends_with($t, '?')) {
                $f['questionHeadings']++;
            }
        }
    }
    foreach ($x->query('//h3') as $h) {
        $t = $clean($h->textContent);
        $f['h3Count']++;
        if (str_ends_with($t, '?')) {
            $f['questionHeadings']++;
        }
    }
    $host = cmp_host($url);
    foreach ($x->query('//a[@href]') as $a) {
        $href = trim((string) $a->getAttribute('href'));
        if ($href === '' || $href[0] === '#' || preg_match('#^(mailto|tel|javascript):#i', $href)) {
            continue;
        }
        $h = preg_match('#^(https?:)?//#i', $href) ? cmp_host(str_starts_with($href, '//') ? 'https:' . $href : $href) : $host;
        if (cmp_root_domain($h) === cmp_root_domain($host)) {
            $f['internalLinks']++;
        } else {
            $f['externalLinks']++;
        }
    }
    foreach ($x->query('//img') as $img) {
        $f['images']++;
        if (!$img->hasAttribute('alt') || trim($img->getAttribute('alt')) === '') {
            $f['imagesNoAlt']++;
        }
    }
    $f['lists'] = (int) $x->evaluate('count(//ul|//ol)');
    $f['tables'] = (int) $x->evaluate('count(//table)');
    $f['videos'] = (int) $x->evaluate("count(//video|//iframe[contains(@src,'youtube') or contains(@src,'vimeo') or contains(@src,'wistia')])");
    // Main content: <main> or <article>, else <body> without navigation, header, footer and asides.
    $main = $x->query('//main')->item(0) ?: $x->query('//article')->item(0);
    if (!$main) {
        foreach ($x->query('//nav|//header|//footer|//aside') as $n) {
            $n->parentNode?->removeChild($n);
        }
        $main = $x->query('//body')->item(0);
    }
    $text = $main ? $clean($main->textContent) : '';
    $f['wordCount'] = cmp_word_count($text);
    if ($keyword !== '') {
        $kw = cmp_norm_kw($keyword);
        $low = fn($s) => mb_strtolower((string) $s);
        $words = preg_split('/\s+/u', $low($text), 101) ?: [];
        $first100 = implode(' ', array_slice($words, 0, 100));
        $slug = $low(rawurldecode((string) parse_url($url, PHP_URL_PATH)));
        $kwSlug = str_replace(' ', '-', $kw);
        $tokens = array_values(array_filter(explode(' ', $kw), fn($t) => mb_strlen($t) > 2));
        $tokHit = 0;
        foreach ($tokens as $t) {
            if (str_contains($low($f['title']), $t)) {
                $tokHit++;
            }
        }
        $f['keyword'] = [
            'inTitle' => str_contains($low($f['title']), $kw),
            'titleTokens' => $tokens ? round($tokHit / count($tokens), 2) : null,
            'inH1' => (bool) array_filter($f['h1'], fn($h) => str_contains($low($h), $kw)),
            'inH2' => count(array_filter($f['h2'], fn($h) => str_contains($low($h), $kw))),
            'inDescription' => str_contains($low($f['description']), $kw),
            'inUrl' => str_contains($slug, $kwSlug) || str_contains($slug, str_replace(' ', '_', $kw)),
            'inFirst100' => str_contains($first100, $kw),
            'mentions' => $kw === '' ? 0 : substr_count($low($text), $kw),
        ];
    }
    return $f;
}

/* ---------------------------- Third-party authority ---------------------------- */

/** Find the first list of objects in a decoded JSON answer (APIs wrap results differently). */
function cmp_find_items($j): array
{
    if (!is_array($j)) {
        return [];
    }
    if (array_is_list($j) && $j && is_array($j[0])) {
        return $j;
    }
    foreach (['response', 'data', 'results', 'domains', 'targets', 'items'] as $k) {
        if (isset($j[$k]) && is_array($j[$k])) {
            $r = cmp_find_items($j[$k]);
            if ($r) {
                return $r;
            }
        }
    }
    return [];
}

function cmp_first_num(array $a, array $keys): ?float
{
    foreach ($keys as $k) {
        if (isset($a[$k])) {
            if (is_numeric($a[$k])) {
                return (float) $a[$k];
            }
            if (is_array($a[$k])) {
                $v = cmp_first_num($a[$k], $keys);
                if ($v !== null) {
                    return $v;
                }
            }
        }
    }
    return null;
}

/**
 * Open PageRank (0-10, link-based) for up to 100 domains. Returns ['ok', 'values' => domain => ['value','rank'], 'error'].
 * Tries the Keywords Everywhere bulk endpoint, then the classic openpagerank.com endpoint.
 */
function cmp_opr_fetch(array $domains, string $key): array
{
    $domains = array_slice(array_values(array_unique($domains)), 0, 100);
    if (cmp_fake_dir() !== '') {
        $f = cmp_fake_dir() . '/api/openpagerank.json';
        $j = is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
        $st = is_array($j) ? 200 : 404;
    } else {
        [$st, $j] = http_request('POST', 'https://openpagerank.keywordseverywhere.com/v1/domains/bulk', ['Authorization' => 'Bearer ' . $key, 'Content-Type' => 'application/json', 'Accept' => 'application/json'], ['domains' => $domains], 30);
        if ($st === 404 || $st === 405 || $st === 0) {
            $q = implode('&', array_map(fn($d) => 'domains%5B%5D=' . rawurlencode($d), $domains));
            [$st, $j] = http_request('GET', 'https://openpagerank.com/api/v1.0/getPageRank?' . $q, ['API-OPR' => $key, 'Accept' => 'application/json'], null, 30);
        }
    }
    if ($st !== 200) {
        return ['ok' => false, 'values' => [], 'error' => 'Open PageRank: ' . (is_array($j) ? (string) ($j['error'] ?? $j['message'] ?? "HTTP {$st}") : "HTTP {$st}")];
    }
    $vals = [];
    foreach (cmp_find_items($j) as $it) {
        $d = cmp_host((string) ($it['domain'] ?? $it['target'] ?? ''));
        if ($d === '') {
            continue;
        }
        $v = cmp_first_num($it, ['page_rank_decimal', 'pageRankDecimal', 'page_rank', 'pageRank', 'open_page_rank', 'page_rank_integer']);
        $rank = $it['rank'] ?? null;
        $vals[$d] = ['value' => $v, 'rank' => is_numeric($rank) ? (int) $rank : null];
    }
    return ['ok' => true, 'values' => $vals, 'error' => $vals ? '' : 'Open PageRank answered without values.'];
}

/** Ahrefs free Domain Rating (0-100) for up to 1,000 domains. Display requires the attribution "Domain Rating by Ahrefs". */
function cmp_ahrefs_fetch(array $domains, string $key): array
{
    $domains = array_slice(array_values(array_unique($domains)), 0, 1000);
    if (cmp_fake_dir() !== '') {
        $f = cmp_fake_dir() . '/api/ahrefs.json';
        $j = is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
        $st = is_array($j) ? 200 : 404;
    } else {
        [$st, $j] = http_request('POST', 'https://api.ahrefs.com/v3/public/domain-rating-free', ['Authorization' => 'Bearer ' . $key, 'Content-Type' => 'application/json', 'Accept' => 'application/json'], ['targets' => $domains], 30);
    }
    if ($st !== 200) {
        return ['ok' => false, 'values' => [], 'error' => 'Ahrefs: ' . (is_array($j) ? (string) ($j['error'] ?? $j['message'] ?? "HTTP {$st}") : "HTTP {$st}")];
    }
    $vals = [];
    foreach (cmp_find_items($j) as $it) {
        $d = cmp_host((string) ($it['target'] ?? $it['domain'] ?? ''));
        if ($d === '') {
            continue;
        }
        $vals[$d] = ['value' => cmp_first_num($it, ['domain_rating', 'domainRating', 'dr'])];
    }
    return ['ok' => true, 'values' => $vals, 'error' => $vals ? '' : 'Ahrefs answered without values.'];
}

/** CrUX origin record (p75, last 28 days); fixtures in test mode. */
function cmp_crux(string $origin, string $formFactor): array
{
    if (cmp_fake_dir() !== '') {
        $f = cmp_fake_dir() . '/api/crux/' . preg_replace('/[^a-z0-9.-]/', '', cmp_host($origin)) . '.json';
        $j = is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
        return is_array($j) ? $j : ['ok' => false, 'status' => 404, 'error' => 'Not enough Chrome traffic for field data.'];
    }
    return function_exists('crux_query') ? crux_query($origin, $formFactor) : ['ok' => false, 'status' => 0, 'error' => 'CrUX is not available.'];
}

/**
 * Build a competitor (or site) profile: homepage facts, tech, sitemap page count, CrUX origin field data.
 * $deadline bounds the sitemap scan. Authority is fetched separately in bulk.
 */
function cmp_build_profile(string $domain, string $device, float $deadline): array
{
    $p = ['domain' => $domain, 'fetchedAt' => gmdate('c'), 'home' => null, 'tech' => [], 'sitemap' => null, 'crux' => null, 'errors' => []];
    $home = null;
    foreach (['https://' . $domain . '/', 'https://www.' . $domain . '/', 'http://' . $domain . '/'] as $u) {
        if (str_starts_with($domain, 'www.') && str_contains($u, '//www.www.')) {
            continue;
        }
        $r = cmp_fetch($u, ['timeout' => 15]);
        if ($r['status'] === 200 && $r['body'] !== '') {
            $home = $r;
            break;
        }
        $home = $home ?? $r;
    }
    if (!$home || $home['status'] !== 200) {
        $p['errors'][] = 'Homepage: could not read ' . $domain . ' (' . ($home['error'] ?: 'HTTP ' . ($home['status'] ?? 0)) . ').';
    } else {
        $t = sitescan_text($home['body']);
        $facts = cmp_page_facts($home['body'], $home['url'], $home['headers']);
        $p['home'] = [
            'url' => $home['url'], 'status' => $home['status'], 'https' => str_starts_with($home['url'], 'https://'), 'redirects' => $home['redirects'],
            'ms' => $home['ms'], 'bytes' => $home['bytes'], 'title' => $t['title'], 'description' => $t['description'], 'lang' => $t['lang'],
            'headings' => array_slice($t['headings'], 0, 25), 'nav' => array_slice($t['nav'], 0, 30), 'schemaTypes' => $t['schemaTypes'],
            'h1' => $facts['h1'], 'wordCount' => $facts['wordCount'], 'internalLinks' => $facts['internalLinks'], 'externalLinks' => $facts['externalLinks'],
            'hreflang' => $facts['hreflang'], 'canonical' => $facts['canonical'], 'noindex' => $facts['noindex'], 'openGraph' => $facts['openGraph'],
            'images' => $facts['images'], 'imagesNoAlt' => $facts['imagesNoAlt'],
        ];
        $p['tech'] = cmp_tech_detect($home['body'], $home['headers']);
    }
    $origin = $home && $home['status'] === 200 ? (string) preg_replace('#^(https?://[^/]+).*$#', '$1', $home['url']) : 'https://' . $domain;
    $p['origin'] = $origin;
    $p['sitemap'] = cmp_sitemap_count($origin, min($deadline, microtime(true) + 25));
    $ff = $device === 'desktop' ? 'DESKTOP' : 'PHONE';
    $c = cmp_crux($origin, $ff);
    $p['crux'] = ['ok' => (bool) ($c['ok'] ?? false), 'formFactor' => $ff, 'origin' => $origin, 'metrics' => $c['metrics'] ?? null, 'period' => $c['periods'][0] ?? null, 'error' => ($c['ok'] ?? false) ? '' : (string) ($c['error'] ?? '')];
    return $p;
}
