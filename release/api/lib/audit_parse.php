<?php
declare(strict_types=1);

/*
 * Site audit: turns one HTML response into compact page facts (no HTML is kept), plus the
 * measurements behind the on-page checks: pixel width of titles and descriptions, SimHash
 * fingerprints for near-duplicate detection and local structured-data validation.
 */

/* ------------------------------ Pixel width ------------------------------ */

/**
 * Arial advance widths (1/1000 em; Arial is metric-compatible with Helvetica) for printable ASCII 32-126.
 * Google shows desktop titles in about 20px Arial and descriptions in about 14px.
 */
const AUDIT_ARIAL = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space ! " # $ % & ' ( ) * + , - . /
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0-9 : ; < = > ?
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ A-O
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P-Z [ \ ] ^ _
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` a-o
    556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,       // p-z { | } ~
];

/** Widths of common non-ASCII characters (1/1000 em). */
function audit_arial_extra(int $cp): ?int
{
    static $m = [
        0x00A0 => 278, 0x00A9 => 737, 0x00AE => 737, 0x00B0 => 400, 0x00B7 => 278, 0x00D7 => 584, 0x00F7 => 584,
        0x00AB => 556, 0x00BB => 556, 0x00A3 => 556, 0x20AC => 556, 0x00A5 => 556, 0x00A2 => 556, 0x00BF => 611, 0x00A1 => 333,
        0x2013 => 556, 0x2014 => 1000, 0x2018 => 222, 0x2019 => 222, 0x201A => 222, 0x201C => 333, 0x201D => 333, 0x201E => 333,
        0x2022 => 350, 0x2026 => 1000, 0x2122 => 1000, 0x2039 => 333, 0x203A => 333, 0x00DF => 611, 0x00C6 => 1000, 0x00E6 => 889,
        0x0152 => 1000, 0x0153 => 944, 0x00D8 => 778, 0x00F8 => 611, 0x0131 => 278, 0x2192 => 1000, 0x2190 => 1000, 0x2605 => 1000, 0x2713 => 1000,
    ];
    return $m[$cp] ?? null;
}

/** Width of one character in 1/1000 em. */
function audit_char_width(string $ch): int
{
    $cp = mb_ord($ch, 'UTF-8');
    if ($cp === false) {
        return 556;
    }
    if ($cp >= 32 && $cp <= 126) {
        return AUDIT_ARIAL[$cp - 32];
    }
    $x = audit_arial_extra($cp);
    if ($x !== null) {
        return $x;
    }
    // Accented Latin letters take the width of their base letter.
    if ($cp < 0x0250 && class_exists('Normalizer')) {
        $base = preg_replace('/\p{Mn}+/u', '', (string) Normalizer::normalize($ch, Normalizer::FORM_D));
        if ($base !== '' && $base !== $ch && mb_strlen($base) === 1) {
            return audit_char_width($base);
        }
    }
    if (preg_match('/\p{Mn}/u', $ch)) {
        return 0; // combining marks
    }
    // CJK, kana, hangul and full-width forms are square.
    if (($cp >= 0x1100 && $cp <= 0x11FF) || ($cp >= 0x2E80 && $cp <= 0xA4CF) || ($cp >= 0xAC00 && $cp <= 0xD7AF) || ($cp >= 0xF900 && $cp <= 0xFAFF) || ($cp >= 0xFF00 && $cp <= 0xFF60) || ($cp >= 0x1F300 && $cp <= 0x1FAFF)) {
        return 1000;
    }
    if (preg_match('/\p{Lu}/u', $ch)) {
        return 667;
    }
    return 556; // average lower-case width for other scripts
}

/** Rendered width in pixels of $s in Arial at $px font size. */
function audit_px(string $s, float $px = 20.0): int
{
    $total = 0;
    foreach (preg_split('//u', $s, -1, PREG_SPLIT_NO_EMPTY) ?: [] as $ch) {
        $total += audit_char_width($ch);
    }
    return (int) round($total * $px / 1000);
}

/* -------------------------------- SimHash -------------------------------- */

/** Word tokens (letters and digits, lower case). CJK characters count as one token each. */
function audit_words(string $text): array
{
    $text = mb_strtolower($text, 'UTF-8');
    preg_match_all('/[\p{Han}\p{Hiragana}\p{Katakana}\p{Hangul}]|[\p{L}\p{N}][\p{L}\p{N}\p{Mn}\'’_-]*/u', $text, $m);
    return $m[0];
}

/** 64-bit SimHash (Charikar) of word 3-shingles, as 16 hex characters. */
function audit_simhash(array $words): string
{
    $n = count($words);
    if ($n === 0) {
        return '0000000000000000';
    }
    $shingles = [];
    if ($n < 3) {
        $shingles[implode(' ', $words)] = 1;
    } else {
        for ($i = 0; $i <= $n - 3; $i++) {
            $k = $words[$i] . ' ' . $words[$i + 1] . ' ' . $words[$i + 2];
            $shingles[$k] = ($shingles[$k] ?? 0) + 1;
        }
    }
    $v = array_fill(0, 64, 0);
    foreach ($shingles as $sh => $w) {
        $h = unpack('J', substr(md5((string) $sh, true), 0, 8))[1];
        for ($b = 0; $b < 64; $b++) {
            $v[$b] += (($h >> $b) & 1) ? $w : -$w;
        }
    }
    $out = 0;
    for ($b = 0; $b < 64; $b++) {
        if ($v[$b] > 0) {
            $out |= (1 << $b);
        }
    }
    return sprintf('%016x', $out);
}

/** Hamming distance between two 16-hex SimHashes. */
function audit_hamming(string $a, string $b): int
{
    $x = unpack('J', hex2bin($a))[1] ^ unpack('J', hex2bin($b))[1];
    $c = 0;
    for ($i = 0; $i < 64; $i++) {
        $c += ($x >> $i) & 1;
    }
    return $c;
}

/* ---------------------------- Structured data ---------------------------- */

/**
 * Google rich-result features: required and recommended properties (Search Central documentation).
 * "a|b" = either property satisfies it; "a.b" = nested property; arrays are checked item by item.
 */
function audit_sd_rules(): array
{
    return [
        'Article' => ['feature' => 'Article', 'req' => [], 'rec' => ['headline', 'image', 'datePublished', 'dateModified', 'author.name']],
        'NewsArticle' => ['feature' => 'Article', 'req' => [], 'rec' => ['headline', 'image', 'datePublished', 'dateModified', 'author.name']],
        'BlogPosting' => ['feature' => 'Article', 'req' => [], 'rec' => ['headline', 'image', 'datePublished', 'dateModified', 'author.name']],
        'Product' => ['feature' => 'Product snippet', 'req' => ['name', 'offers|review|aggregateRating'], 'rec' => ['image', 'description', 'offers.price|offers.lowPrice|offers.priceSpecification.price', 'offers.priceCurrency|offers.priceSpecification.priceCurrency', 'offers.availability', 'brand.name', 'sku|gtin|gtin13|gtin12|gtin8|gtin14|mpn']],
        'Offer' => ['feature' => 'Merchant listing', 'req' => ['price|priceSpecification.price', 'priceCurrency|priceSpecification.priceCurrency'], 'rec' => ['availability', 'url']],
        'BreadcrumbList' => ['feature' => 'Breadcrumb', 'req' => ['itemListElement', 'itemListElement.position', 'itemListElement.name|itemListElement.item.name'], 'rec' => ['itemListElement.item|itemListElement.@id']],
        'Organization' => ['feature' => 'Organization', 'req' => [], 'rec' => ['name', 'url', 'logo', 'sameAs']],
        'LocalBusiness' => ['feature' => 'Local business', 'req' => ['name', 'address'], 'rec' => ['telephone', 'url', 'geo', 'openingHoursSpecification|openingHours', 'priceRange', 'image']],
        'Event' => ['feature' => 'Event', 'req' => ['name', 'startDate', 'location'], 'rec' => ['endDate', 'eventStatus', 'image', 'description', 'offers', 'organizer', 'performer', 'location.address|location.url']],
        'Recipe' => ['feature' => 'Recipe', 'req' => ['name', 'image'], 'rec' => ['author', 'datePublished', 'description', 'recipeIngredient', 'recipeInstructions', 'totalTime', 'recipeYield', 'nutrition.calories', 'aggregateRating']],
        'VideoObject' => ['feature' => 'Video', 'req' => ['name', 'thumbnailUrl', 'uploadDate'], 'rec' => ['description', 'contentUrl|embedUrl', 'duration']],
        'JobPosting' => ['feature' => 'Job posting', 'req' => ['title', 'description', 'datePosted', 'hiringOrganization', 'jobLocation|applicantLocationRequirements'], 'rec' => ['validThrough', 'employmentType', 'baseSalary', 'identifier']],
        'Review' => ['feature' => 'Review snippet', 'req' => ['author', 'reviewRating', 'reviewRating.ratingValue', 'itemReviewed'], 'rec' => ['datePublished']],
        'AggregateRating' => ['feature' => 'Review snippet', 'req' => ['ratingValue', 'ratingCount|reviewCount'], 'rec' => ['bestRating']],
        'SoftwareApplication' => ['feature' => 'Software app', 'req' => ['name', 'offers.price|offers.lowPrice', 'aggregateRating|review'], 'rec' => ['applicationCategory', 'operatingSystem']],
        'QAPage' => ['feature' => 'Q&A', 'req' => ['mainEntity', 'mainEntity.name', 'mainEntity.answerCount', 'mainEntity.acceptedAnswer|mainEntity.suggestedAnswer'], 'rec' => ['mainEntity.text', 'mainEntity.datePublished']],
        'DiscussionForumPosting' => ['feature' => 'Discussion forum', 'req' => ['author', 'datePublished', 'text|image|video'], 'rec' => ['headline', 'url']],
        'ProfilePage' => ['feature' => 'Profile page', 'req' => ['mainEntity', 'mainEntity.name|mainEntity.alternateName'], 'rec' => ['dateCreated', 'dateModified']],
        'Dataset' => ['feature' => 'Dataset', 'req' => ['name', 'description'], 'rec' => ['url', 'license', 'creator']],
        'Movie' => ['feature' => 'Movie carousel', 'req' => ['name', 'image'], 'rec' => ['dateCreated', 'director', 'aggregateRating']],
        'Course' => ['feature' => 'Course list', 'req' => ['name', 'description'], 'rec' => ['provider', 'offers', 'hasCourseInstance']],
    ];
}

/** Types whose Google rich result was retired: shown as information only. */
function audit_sd_retired(): array
{
    return [
        'FAQPage' => 'FAQ rich results were limited in 2023 and retired in 2026 (verify in Search Central).',
        'HowTo' => 'How-to rich results were retired in 2023.',
        'ClaimReview' => 'Fact check rich results were retired in 2025.',
        'SpecialAnnouncement' => 'Special announcement rich results were retired in 2025.',
        'Vehicle' => 'Vehicle listing rich results were retired in 2025.',
        'Car' => 'Vehicle listing rich results were retired in 2025.',
        'Occupation' => 'Estimated salary rich results were retired in 2025.',
        'Book' => 'Book actions rich results were retired in 2025.',
        'LearningResource' => 'Learning video rich results were retired in 2025.',
    ];
}

/** LocalBusiness subtypes we recognise by name (checked with the LocalBusiness rules). */
function audit_sd_rule_for(string $type): ?string
{
    $rules = audit_sd_rules();
    if (isset($rules[$type])) {
        return $type;
    }
    if (preg_match('/(Business|Store|Restaurant|Hotel|Dentist|Clinic|Physician|Office|Agency|Shop|Bakery|Cafe|CafeOrCoffeeShop|Bar|Gym|Salon|Attorney|Plumber|Electrician|Locksmith|HVACBusiness|RealEstateAgent|AutoRepair|AutoDealer|MedicalBusiness|Hospital|Pharmacy|LodgingBusiness|FoodEstablishment)$/', $type)) {
        return 'LocalBusiness';
    }
    if (in_array($type, ['ScholarlyArticle', 'TechArticle', 'Report', 'SatiricalArticle', 'AnalysisNewsArticle', 'OpinionNewsArticle', 'ReportageNewsArticle', 'LiveBlogPosting'], true)) {
        return 'Article';
    }
    if (in_array($type, ['MobileApplication', 'WebApplication', 'VideoGame'], true)) {
        return 'SoftwareApplication';
    }
    if ($type === 'AggregateOffer') {
        return null;
    }
    return null;
}

/** Does $node have the property path (with "|" alternatives and "." nesting)? */
function audit_sd_has($node, string $path): bool
{
    foreach (explode('|', $path) as $alt) {
        if (audit_sd_path($node, explode('.', $alt))) {
            return true;
        }
    }
    return false;
}

function audit_sd_path($node, array $keys): bool
{
    if (!$keys) {
        return $node !== null && $node !== '' && $node !== [];
    }
    if (is_array($node) && array_is_list($node)) {
        foreach ($node as $item) {
            if (audit_sd_path($item, $keys)) {
                return true;
            }
        }
        return false;
    }
    if (!is_array($node)) {
        return false;
    }
    $k = array_shift($keys);
    if (!array_key_exists($k, $node)) {
        // schema.org URLs as keys (expanded JSON-LD) are accepted too.
        foreach (['http://schema.org/' . $k, 'https://schema.org/' . $k] as $alt) {
            if (array_key_exists($alt, $node)) {
                return audit_sd_path($node[$alt], $keys);
            }
        }
        return false;
    }
    return audit_sd_path($node[$k], $keys);
}

/** Short type name: "https://schema.org/Product" => "Product". */
function audit_sd_type_name($t): string
{
    $t = (string) $t;
    $t = preg_replace('~^https?://schema\.org/~i', '', $t);
    return (string) preg_replace('~^schema:~i', '', $t);
}

/** Flatten JSON-LD into typed nodes (top level, @graph and nested entities with an @type). */
function audit_sd_nodes($data, array &$out, int $depth = 0): void
{
    if ($depth > 8 || !is_array($data)) {
        return;
    }
    if (array_is_list($data)) {
        foreach ($data as $d) {
            audit_sd_nodes($d, $out, $depth + 1);
        }
        return;
    }
    if (isset($data['@graph'])) {
        audit_sd_nodes($data['@graph'], $out, $depth + 1);
    }
    if (isset($data['@type'])) {
        $out[] = ['node' => $data, 'depth' => $depth];
    }
    foreach ($data as $k => $v) {
        if ($k !== '@graph' && is_array($v)) {
            audit_sd_nodes($v, $out, $depth + 1);
        }
    }
}

/**
 * Validate structured data blocks. $jsonld: raw script texts; $micro: [['type'=>..., 'props'=>[...]]].
 * Returns ['types'=>[], 'items'=>[['type','feature','missing'=>[], 'recommended'=>[]]], 'errors'=>[], 'retired'=>[['type','note']]].
 */
function audit_sd_check(array $jsonld, array $micro): array
{
    $res = ['types' => [], 'items' => [], 'errors' => [], 'retired' => [], 'formats' => []];
    $rules = audit_sd_rules();
    $retired = audit_sd_retired();
    $nodes = [];
    foreach ($jsonld as $i => $raw) {
        $res['formats']['json-ld'] = true;
        $txt = trim(preg_replace('/^\s*<!--|-->\s*$/', '', (string) $raw));
        if ($txt === '') {
            continue;
        }
        $data = json_decode($txt, true);
        if (!is_array($data)) {
            $res['errors'][] = 'JSON-LD block ' . ($i + 1) . ' is not valid JSON (' . json_last_error_msg() . ').';
            continue;
        }
        $top = array_is_list($data) ? $data : [$data];
        foreach ($top as $t) {
            if (!is_array($t)) {
                continue;
            }
            $ctx = $t['@context'] ?? null;
            $ctxStr = is_array($ctx) ? json_encode($ctx) : (string) $ctx;
            if ($ctx === null) {
                $res['errors'][] = 'JSON-LD block ' . ($i + 1) . ' has no @context.';
            } elseif (!preg_match('~schema\.org~i', $ctxStr)) {
                $res['errors'][] = 'JSON-LD block ' . ($i + 1) . ' uses @context "' . mb_substr($ctxStr, 0, 60) . '" instead of https://schema.org.';
            }
            if (!isset($t['@type']) && !isset($t['@graph'])) {
                $res['errors'][] = 'JSON-LD block ' . ($i + 1) . ' has no @type.';
            }
        }
        audit_sd_nodes($data, $nodes);
    }
    foreach ($micro as $m) {
        $res['formats']['microdata'] = true;
        $nodes[] = ['node' => ['@type' => $m['type']] + array_fill_keys($m['props'], 'x'), 'depth' => 0, 'micro' => true];
    }
    $seen = [];
    foreach ($nodes as $n) {
        foreach ((array) $n['node']['@type'] as $t) {
            $type = audit_sd_type_name($t);
            if ($type === '') {
                continue;
            }
            $res['types'][$type] = true;
            if (isset($retired[$type])) {
                $res['retired'][$type] = $retired[$type];
                continue;
            }
            $rk = audit_sd_rule_for($type);
            // Nested Offer / AggregateRating / Review are checked as part of their parent.
            if ($rk === null || ($n['depth'] > 1 && in_array($rk, ['Offer', 'AggregateRating', 'Review', 'Organization'], true))) {
                continue;
            }
            $rule = $rules[$rk];
            $missing = array_values(array_filter($rule['req'], fn($p) => !audit_sd_has($n['node'], $p)));
            $rec = array_values(array_filter($rule['rec'], fn($p) => !audit_sd_has($n['node'], $p)));
            if (!empty($n['micro'])) {
                // Microdata properties are only known at the top level: skip nested paths.
                $missing = array_values(array_filter($missing, fn($p) => strpos($p, '.') === false));
                $rec = array_values(array_filter($rec, fn($p) => strpos($p, '.') === false));
            }
            $key = $type . '|' . implode(',', $missing);
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;
            $res['items'][] = ['type' => $type, 'feature' => $rule['feature'], 'missing' => $missing, 'recommended' => $rec];
        }
    }
    if (isset($res['types']['WebSite'])) {
        foreach ($nodes as $n) {
            if (in_array('WebSite', array_map('audit_sd_type_name', (array) $n['node']['@type']), true) && audit_sd_has($n['node'], 'potentialAction')) {
                $res['retired']['WebSite SearchAction'] = 'The sitelinks search box was retired in November 2024; the SearchAction markup has no effect.';
            }
        }
    }
    $res['types'] = array_keys($res['types']);
    $res['formats'] = array_keys($res['formats']);
    $ret = [];
    foreach ($res['retired'] as $t => $note) {
        $ret[] = ['type' => $t, 'note' => $note];
    }
    $res['retired'] = $ret;
    return $res;
}

/* ------------------------------ Page facts ------------------------------ */

/** Lower-case XPath comparison helper. */
function audit_xl(string $attr): string
{
    return "translate($attr,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz')";
}

/** Does a rel attribute contain the token? */
function audit_rel_has(string $rel, string $token): bool
{
    return in_array($token, preg_split('/\s+/', strtolower(trim($rel))) ?: [], true);
}

/** Robots directives from a meta content or X-Robots-Tag value. Returns directive => value|true for the generic agent and googlebot. */
function audit_robots_directives(array $values): array
{
    $out = [];
    $known = ['all', 'noindex', 'nofollow', 'none', 'nosnippet', 'max-snippet', 'max-image-preview', 'max-video-preview', 'noimageindex', 'notranslate', 'unavailable_after', 'indexifembedded', 'noarchive', 'nocache', 'index', 'follow'];
    foreach ($values as $v) {
        $agent = null;
        // X-Robots-Tag may start with a user agent: "googlebot: noindex, nofollow".
        if (preg_match('/^\s*([a-z0-9_\-]+)\s*:\s*(.*)$/i', $v, $m) && !in_array(strtolower($m[1]), $known, true)) {
            $agent = strtolower($m[1]);
            $v = $m[2];
        }
        if ($agent !== null && $agent !== 'googlebot') {
            continue;
        }
        foreach (preg_split('/\s*,\s*/', strtolower(trim($v))) ?: [] as $d) {
            if ($d === '') {
                continue;
            }
            $parts = explode(':', $d, 2);
            $name = trim($parts[0]);
            $out[$name] = isset($parts[1]) ? trim($parts[1]) : true;
        }
    }
    if (isset($out['none'])) {
        $out['noindex'] = true;
        $out['nofollow'] = true;
    }
    return $out;
}

/** A page's text as UTF-8, whatever character set it declares ($charset: the declared one, '' when none). */
function audit_to_utf8(string $html, array $headers, ?string &$charset = null): string
{
    $charset = '';
    if (preg_match('/charset=([\w\-]+)/i', (string) ($headers['content-type'][0] ?? ''), $m)) {
        $charset = strtolower($m[1]);
    } elseif (preg_match('/<meta[^>]+charset=["\']?([\w\-]+)/i', substr($html, 0, 4096), $m)) {
        $charset = strtolower($m[1]);
    }
    if ($charset !== '' && !in_array($charset, ['utf-8', 'utf8'], true) && in_array(strtoupper($charset), array_map('strtoupper', mb_list_encodings()), true)) {
        $html = (string) mb_convert_encoding($html, 'UTF-8', $charset);
        // libxml would honour the old meta charset over the UTF-8 hint, so rewrite it.
        $head = (string) preg_replace('/(<meta[^>]+charset=["\']?)[\w\-]+/i', '${1}utf-8', substr($html, 0, 4096));
        $html = $head . substr($html, 4096);
    } elseif (!mb_check_encoding($html, 'UTF-8')) {
        $html = (string) mb_convert_encoding($html, 'UTF-8', 'Windows-1252');
    }
    return $html;
}

/**
 * Extract the facts the checks need from one HTML page.
 * $url: final URL of the page. $headers: response headers (lower-case keys). $site: ['key' => site key, 'https' => bool].
 * Returns facts plus 'links' => [[absUrl, nofollow(bool), emptyAnchor(bool)]...] for the crawler (not stored).
 */
function audit_extract(string $html, string $url, array $headers, array $site): array
{
    $f = [];
    $html = audit_to_utf8($html, $headers, $charset);
    $f['charset'] = $charset;
    $prev = libxml_use_internal_errors(true);
    $doc = new DOMDocument();
    $doc->loadHTML('<?xml encoding="UTF-8">' . $html, LIBXML_NONET | LIBXML_NOWARNING | LIBXML_NOERROR | LIBXML_COMPACT | LIBXML_PARSEHUGE);
    libxml_clear_errors();
    libxml_use_internal_errors($prev);
    $x = new DOMXPath($doc);
    $clean = fn($s) => trim((string) preg_replace('/\s+/u', ' ', (string) $s));

    // <base href> changes how relative links resolve.
    $base = $url;
    $bh = $clean($x->evaluate('string(//head/base/@href)'));
    if ($bh !== '') {
        $base = audit_url_resolve($url, $bh) ?? $url;
    }

    // Title
    $titles = $x->query('//head/title');
    if (!$titles->length) {
        $titles = $x->query('//title[not(ancestor::svg)]');
    }
    $f['titleCount'] = $titles->length;
    $f['title'] = $titles->length ? mb_substr($clean($titles->item(0)->textContent), 0, 300) : null;
    $f['titlePx'] = $f['title'] !== null ? audit_px($f['title'], 20) : 0;

    // Meta description
    $descs = $x->query('//meta[' . audit_xl('@name') . "='description']");
    $f['descCount'] = $descs->length;
    $f['desc'] = $descs->length ? mb_substr($clean($descs->item(0)->getAttribute('content')), 0, 500) : null;
    $f['descPx'] = $f['desc'] !== null ? audit_px($f['desc'], 14) : 0;

    // Robots meta + X-Robots-Tag
    $metaRobots = [];
    foreach ($x->query('//meta[' . audit_xl('@name') . "='robots' or " . audit_xl('@name') . "='googlebot']") as $m) {
        $metaRobots[] = (string) $m->getAttribute('content');
    }
    $f['metaRobots'] = $metaRobots ? implode(', ', $metaRobots) : null;

    // Canonicals: <link> in head/body, plus the HTTP Link header (handled by the crawler).
    $canon = [];
    foreach ($x->query('//link[@rel]') as $l) {
        if (!audit_rel_has($l->getAttribute('rel'), 'canonical')) {
            continue;
        }
        $href = trim($l->getAttribute('href'));
        $inBody = (bool) $x->query('ancestor::body', $l)->length;
        $canon[] = ['href' => mb_substr($href, 0, 2000), 'abs' => $href === '' ? null : audit_url_resolve($base, $href), 'where' => $inBody ? 'body' : 'head', 'relative' => $href !== '' && !preg_match('~^https?://~i', $href)];
    }
    $f['canon'] = $canon;

    // hreflang annotations in <head>
    $hl = [];
    foreach ($x->query('//link[@rel][@hreflang]') as $l) {
        if (!audit_rel_has($l->getAttribute('rel'), 'alternate')) {
            continue;
        }
        $href = trim($l->getAttribute('href'));
        $hl[] = [trim($l->getAttribute('hreflang')), $href === '' ? null : audit_url_resolve($base, $href), 'html', $href !== '' && !preg_match('~^https?://~i', $href)];
        if (count($hl) >= 300) {
            break;
        }
    }
    $f['hreflang'] = $hl;

    $f['lang'] = $clean($x->evaluate('string(//html/@lang)')) ?: null;
    $vp = $x->query('//meta[' . audit_xl('@name') . "='viewport']");
    $f['viewport'] = $vp->length ? $clean($vp->item(0)->getAttribute('content')) : null;
    $mr = $x->query('//meta[' . audit_xl('@http-equiv') . "='refresh']");
    $f['metaRefresh'] = null;
    if ($mr->length) {
        $c = (string) $mr->item(0)->getAttribute('content');
        $target = preg_match('/url\s*=\s*[\'"]?([^\'"]+)/i', $c, $mm) ? audit_url_resolve($base, trim($mm[1])) : null;
        $f['metaRefresh'] = ['delay' => (int) $c, 'url' => $target];
    }
    $f['amp'] = null;
    foreach ($x->query('//link[@rel][@href]') as $l) {
        if (audit_rel_has($l->getAttribute('rel'), 'amphtml')) {
            $f['amp'] = audit_url_resolve($base, $l->getAttribute('href'));
        }
    }

    // Headings
    $h1s = [];
    foreach ($x->query('//h1') as $h) {
        $t = $clean($h->textContent);
        if ($t === '') {
            foreach ($x->query('.//img[@alt]', $h) as $img) {
                $t = $clean($img->getAttribute('alt'));
            }
        }
        $h1s[] = mb_substr($t, 0, 200);
    }
    $f['h1Count'] = count(array_filter($h1s, fn($t) => $t !== ''));
    $f['h1Empty'] = count($h1s) - $f['h1Count'];
    $f['h1'] = array_slice(array_values(array_filter($h1s, fn($t) => $t !== '')), 0, 3);
    $f['h2Count'] = $x->query('//h2')->length;

    // Structured data
    $jsonld = [];
    foreach ($x->query('//script[@type]') as $s) {
        if (preg_match('~^\s*application/ld\+json\s*(;.*)?$~i', $s->getAttribute('type'))) {
            $jsonld[] = $s->textContent;
        }
    }
    $micro = [];
    foreach ($x->query('//*[@itemscope][@itemtype][not(@itemprop)]') as $it) {
        $props = [];
        foreach ($x->query('.//*[@itemprop]', $it) as $p) {
            foreach (preg_split('/\s+/', trim($p->getAttribute('itemprop'))) ?: [] as $pn) {
                $props[$pn] = true;
            }
        }
        foreach (preg_split('/\s+/', trim($it->getAttribute('itemtype'))) ?: [] as $t) {
            $micro[] = ['type' => audit_sd_type_name($t), 'props' => array_keys($props)];
        }
        if (count($micro) > 30) {
            break;
        }
    }
    $f['sd'] = ($jsonld || $micro) ? audit_sd_check($jsonld, $micro) : null;

    // Mixed content (only on HTTPS pages)
    $isHttps = str_starts_with($url, 'https://');
    $active = [];
    $passive = [];
    $forms = 0;
    if ($isHttps) {
        $act = ['//script[@src]' => 'src', '//iframe[@src]' => 'src', '//object[@data]' => 'data', '//embed[@src]' => 'src', '//frame[@src]' => 'src'];
        foreach ($act as $q => $a) {
            foreach ($x->query($q) as $n) {
                $v = trim($n->getAttribute($a));
                if (stripos($v, 'http://') === 0) {
                    $active[$v] = true;
                }
            }
        }
        foreach ($x->query('//link[@rel][@href]') as $n) {
            if (audit_rel_has($n->getAttribute('rel'), 'stylesheet') || audit_rel_has($n->getAttribute('rel'), 'preload') || audit_rel_has($n->getAttribute('rel'), 'modulepreload')) {
                $v = trim($n->getAttribute('href'));
                if (stripos($v, 'http://') === 0) {
                    $active[$v] = true;
                }
            }
        }
        foreach (['//img[@src]' => 'src', '//audio[@src]' => 'src', '//video[@src]' => 'src', '//source[@src]' => 'src', '//video[@poster]' => 'poster', '//input[@type="image"][@src]' => 'src'] as $q => $a) {
            foreach ($x->query($q) as $n) {
                $v = trim($n->getAttribute($a));
                if (stripos($v, 'http://') === 0) {
                    $passive[$v] = true;
                }
            }
        }
        foreach ($x->query('//img[@srcset]|//source[@srcset]') as $n) {
            foreach (explode(',', $n->getAttribute('srcset')) as $cand) {
                $v = trim(explode(' ', trim($cand))[0]);
                if (stripos($v, 'http://') === 0) {
                    $passive[$v] = true;
                }
            }
        }
        foreach ($x->query('//form[@action]') as $n) {
            if (stripos(trim($n->getAttribute('action')), 'http://') === 0) {
                $forms++;
            }
        }
    }
    $f['mixed'] = ($active || $passive || $forms) ? ['active' => count($active), 'passive' => count($passive), 'forms' => $forms, 'samples' => array_slice(array_merge(array_keys($active), array_keys($passive)), 0, 6)] : null;

    // Images
    $imgs = 0;
    $noAlt = 0;
    $noDim = 0;
    $sample = [];
    $noAltSamples = [];
    foreach ($x->query('//img') as $img) {
        $imgs++;
        $src = trim($img->getAttribute('src'));
        if ($src === '' || str_starts_with($src, 'data:')) {
            foreach (['data-src', 'data-lazy-src', 'data-original'] as $lazy) {
                if (trim($img->getAttribute($lazy)) !== '') {
                    $src = trim($img->getAttribute($lazy));
                    break;
                }
            }
        }
        $abs = $src !== '' && !str_starts_with($src, 'data:') ? audit_url_resolve($base, $src) : null;
        if (!$img->hasAttribute('alt')) {
            $noAlt++;
            if ($abs && count($noAltSamples) < 5) {
                $noAltSamples[] = $abs;
            }
        }
        if (!$img->hasAttribute('width') || !$img->hasAttribute('height')) {
            // CSS aspect-ratio or explicit inline sizes also reserve space.
            $style = strtolower($img->getAttribute('style'));
            if (!(str_contains($style, 'aspect-ratio') || (str_contains($style, 'width') && str_contains($style, 'height')))) {
                $noDim++;
            }
        }
        if ($abs && count($sample) < 8 && !in_array($abs, $sample, true)) {
            $sample[] = $abs;
        }
    }
    $f['imgs'] = $imgs;
    $f['imgNoAlt'] = $noAlt;
    $f['imgNoAltSamples'] = $noAltSamples;
    $f['imgNoDim'] = $noDim;
    $f['imgSample'] = $sample;

    // Links
    $links = [];
    foreach ($x->query('//a[@href]|//area[@href]') as $a) {
        $href = trim($a->getAttribute('href'));
        if ($href === '' || $href[0] === '#') {
            continue;
        }
        $abs = audit_url_resolve($base, $href);
        if ($abs === null) {
            continue;
        }
        $text = $clean($a->textContent);
        if ($text === '') {
            foreach ($x->query('.//img[@alt]', $a) as $img) {
                $text .= $clean($img->getAttribute('alt'));
            }
            $text .= $clean($a->getAttribute('aria-label')) . $clean($a->getAttribute('title'));
        }
        $links[] = [$abs, audit_rel_has($a->getAttribute('rel'), 'nofollow'), $text === '', mb_substr($text, 0, 120), audit_link_pos($a), $clean($a->textContent) === '' && $x->query('.//img', $a)->length > 0];
        if (count($links) >= 2000) {
            break;
        }
    }
    $f['links'] = $links;

    // Share tags, tracking tags, author and date, JavaScript signals and custom extraction (all need the full document).
    $f += audit_page_signals($x, $jsonld, $clean);
    $f['trk'] = audit_trackers($html);
    if (!empty($site['extract'])) {
        $f['xt'] = audit_extract_custom($doc, $x, $site['extract']);
    }
    $jsSig = audit_js_signals($x, $html);

    // Main text: body without scripts, navigation and boilerplate regions.
    foreach ($x->query('//script|//style|//noscript|//template|//svg|//iframe') as $n) {
        $n->parentNode?->removeChild($n);
    }
    $body = $x->query('//body')->item(0);
    $full = $body ? $clean($body->textContent) : '';
    foreach ($x->query('//nav|//header|//footer|//aside|//*[@role="navigation"]|//*[@role="banner"]|//*[@role="contentinfo"]') as $n) {
        $n->parentNode?->removeChild($n);
    }
    $main = $x->query('//main')->item(0) ?? $x->query('//*[@role="main"]')->item(0) ?? $body;
    $text = $main ? $clean($main->textContent) : '';
    $words = audit_words($text);
    $f['words'] = count($words);
    $f['wordsAll'] = count(audit_words($full));
    $why = audit_js_verdict($jsSig, $f['words'], $f['wordsAll']);
    $f['js'] = $why !== null ? ['why' => $why, 'fw' => $jsSig['fw']] : null;
    $f['text'] = $main && $why === null ? audit_block_text($x, $main) : '';
    $f['phrases'] = $f['text'] !== '' ? audit_page_phrases($f['text']) : [];
    $f['textHash'] = count($words) ? md5(implode(' ', $words)) : null;
    $f['simhash'] = count($words) >= 50 ? audit_simhash($words) : null;
    // "Not found" wording in the title or H1 (a bare "404" only when it is the whole title or next to "error"/"not found").
    $th = ($f['title'] ?? '') . ' | ' . implode(' | ', $f['h1']);
    $f['soft404Text'] = (bool) preg_match('/\b(page not found|404 not found|not found \(404\)|error 404|404 error|could not be found|cannot be found|can\'t be found|no longer (exists|available)|page does not exist|page doesn\'t exist|nothing (was )?found)\b/i', $th)
        || (bool) preg_match('/^\s*(404|not found)\s*$/i', (string) ($f['title'] ?? ''));
    return $f;
}
