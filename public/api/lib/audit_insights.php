<?php
declare(strict_types=1);

/*
 * Site audit insights read from the page HTML before boilerplate is removed: JavaScript-built pages, share tags,
 * tracking tags, author and date signals, custom extraction (CSS selector or XPath) and common phrases.
 * The 'insights' phase aggregates them (and the link list, see audit_links.php) after the page analysis:
 *   insights.json  {js, trackers, trust, phrases, links, domains, issues}
 *   extract.json   {rules: [name], rows: [[pageId, url, [value|null, ...]]]}
 *   texts.ndjson   main text of up to AUDIT_TEXT_PAGES pages, deleted once the phrases are counted
 */

const AUDIT_TEXT_PAGES = 1500;       // pages whose text is kept for the phrase count
const AUDIT_TEXT_BYTES = 20000;      // main text kept per page
const AUDIT_PHRASE_PAGES = 400;      // pages counted (best linked first)
const AUDIT_PHRASES_KEEP = 200;      // phrases kept per length
const AUDIT_EXTRACT_RULES = 20;
const AUDIT_EXTRACT_VALUES = 5;      // values kept per rule and page
const AUDIT_EXTRACT_CHARS = 300;

/* ------------------------- CSS selector to XPath ------------------------- */

/** XPath string literal (concat() when the text holds both quote types). */
function audit_xpath_quote(string $s): string
{
    if (!str_contains($s, "'")) {
        return "'" . $s . "'";
    }
    if (!str_contains($s, '"')) {
        return '"' . $s . '"';
    }
    return "concat('" . str_replace("'", "',\"'\",'", $s) . "')";
}

/** Conditions of one compound selector (".price[data-x='1']:first-child"): [tag, "[..][..]"] or null when not understood. */
function audit_css_compound(string $s): ?array
{
    $tag = '*';
    $cond = '';
    if (preg_match('/^(\*|[a-zA-Z][\w-]*)/', $s, $m)) {
        $tag = strtolower($m[1]);
        $s = substr($s, strlen($m[0]));
    }
    while ($s !== '') {
        if (preg_match('/^#([\w-]+)/u', $s, $m)) {
            $cond .= '[@id=' . audit_xpath_quote($m[1]) . ']';
        } elseif (preg_match('/^\.([\w-]+)/u', $s, $m)) {
            $cond .= "[contains(concat(' ',normalize-space(@class),' ')," . audit_xpath_quote(' ' . $m[1] . ' ') . ')]';
        } elseif (preg_match('/^\[\s*([\w:-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|\'([^\']*)\'|([^\]\s]+))\s*)?\]/u', $s, $m)) {
            $a = '@' . strtolower($m[1]);
            $op = $m[2] ?? '';
            $val = ($m[3] ?? '') !== '' ? $m[3] : (($m[4] ?? '') !== '' ? $m[4] : ($m[5] ?? ''));
            $v = audit_xpath_quote($val);
            $cond .= match ($op) {
                '' => "[$a]",
                '=' => "[$a=$v]",
                '~=' => "[contains(concat(' ',normalize-space($a),' ')," . audit_xpath_quote(' ' . $val . ' ') . ')]',
                '|=' => "[$a=$v or starts-with($a," . audit_xpath_quote($val . '-') . ')]',
                '^=' => "[starts-with($a,$v)]",
                '$=' => "[substring($a,string-length($a)-" . max(0, mb_strlen($val) - 1) . ")=$v]",
                '*=' => "[contains($a,$v)]",
            };
        } elseif (preg_match('/^:(first-child|last-child|only-child|first-of-type|last-of-type|empty)/', $s, $m)) {
            $cond .= match ($m[1]) {
                'first-child' => '[not(preceding-sibling::*)]',
                'last-child' => '[not(following-sibling::*)]',
                'only-child' => '[not(preceding-sibling::*) and not(following-sibling::*)]',
                'first-of-type' => "[not(preceding-sibling::$tag)]",
                'last-of-type' => "[not(following-sibling::$tag)]",
                'empty' => '[not(*) and not(normalize-space(.))]',
            };
        } elseif (preg_match('/^:nth-(child|of-type)\(\s*(\d+|odd|even)\s*\)/', $s, $m)) {
            $c = 'count(preceding-sibling::' . ($m[1] === 'child' ? '*' : $tag) . ')';
            $cond .= $m[2] === 'odd' ? "[$c mod 2 = 0]" : ($m[2] === 'even' ? "[$c mod 2 = 1]" : '[' . $c . '=' . ((int) $m[2] - 1) . ']');
        } elseif (preg_match('/^:contains\(\s*(?:"([^"]*)"|\'([^\']*)\'|([^)]*))\s*\)/u', $s, $m)) {
            $cond .= '[contains(.,' . audit_xpath_quote(end($m)) . ')]';
        } elseif (preg_match('/^:not\(([^()]+)\)/u', $s, $m)) {
            $in = audit_css_compound(trim($m[1]));
            if ($in === null) {
                return null;
            }
            $cond .= '[not(self::' . $in[0] . $in[1] . ')]';
        } else {
            return null;
        }
        $s = substr($s, strlen($m[0]));
    }
    return [$tag, $cond];
}

/** Translate a CSS selector to XPath. Returns null when the selector uses something that is not supported. */
function audit_css_to_xpath(string $css): ?string
{
    // Split into tokens: compound selectors and combinators, keeping [..], (..) and quoted text together.
    $parts = [];
    foreach (preg_split('/,(?=(?:[^"\'\[\]()]|"[^"]*"|\'[^\']*\'|\[[^\]]*\]|\([^)]*\))*$)/u', trim($css)) ?: [] as $sel) {
        if (!preg_match_all('/\s*([>+~])\s*|(\s+)|((?:[^\s>+~\[(]|\[[^\]]*\]|\((?:[^()"\']|"[^"]*"|\'[^\']*\')*\))+)/u', trim($sel), $m, PREG_SET_ORDER) || implode('', array_column($m, 0)) !== trim($sel)) {
            return null;
        }
        $xp = '';
        $axis = '//';
        foreach ($m as $t) {
            if (($t[1] ?? '') !== '') {
                $axis = $t[1];
            } elseif (($t[2] ?? '') !== '') {
                $axis = '//';
            } else {
                $c = audit_css_compound($t[3]);
                if ($c === null || $axis === '') {
                    return null;
                }
                $xp .= match ($axis) {
                    '//' => '//' . $c[0] . $c[1],
                    '>' => '/' . $c[0] . $c[1],
                    '+' => '/following-sibling::*[1][self::' . $c[0] . ']' . $c[1],
                    '~' => '/following-sibling::' . $c[0] . $c[1],
                };
                $axis = '';
            }
        }
        if ($xp === '' || $axis !== '' || !str_starts_with($xp, '//')) {
            return null;
        }
        $parts[] = $xp;
    }
    return $parts ? implode('|', $parts) : null;
}

/** Is this selector written as XPath (starts with "/" or "(")? */
function audit_is_xpath(string $sel): bool
{
    return $sel !== '' && ($sel[0] === '/' || $sel[0] === '(');
}

/** XPath for a rule's selector, checked against an empty document; null when it is not valid. */
function audit_rule_xpath(string $sel): ?string
{
    static $cache = [];
    if (array_key_exists($sel, $cache)) {
        return $cache[$sel];
    }
    $xp = audit_is_xpath($sel) ? $sel : audit_css_to_xpath($sel);
    if ($xp !== null) {
        $doc = new DOMDocument();
        $doc->loadXML('<html/>');
        $res = @(new DOMXPath($doc))->query($xp);
        $xp = $res === false ? null : $xp;
    }
    return $cache[$sel] = $xp;
}

/** Clean the extraction rules of the settings: [{name, sel, get: text|attr|html, attr}]. Unusable rows are dropped. */
function audit_clean_extract($in): array
{
    $out = [];
    foreach (is_array($in) ? $in : [] as $r) {
        $sel = mb_substr(trim((string) ($r['sel'] ?? '')), 0, 300);
        if ($sel === '' || audit_rule_xpath($sel) === null) {
            continue;
        }
        $get = in_array($r['get'] ?? '', ['text', 'attr', 'html'], true) ? $r['get'] : 'text';
        $attr = $get === 'attr' ? (string) preg_replace('/[^\w:-]/', '', (string) ($r['attr'] ?? '')) : '';
        if ($get === 'attr' && $attr === '') {
            $get = 'text';
        }
        $name = mb_substr(trim((string) ($r['name'] ?? '')), 0, 60);
        $out[] = ['name' => $name !== '' ? $name : $sel, 'sel' => $sel, 'get' => $get, 'attr' => $attr];
        if (count($out) >= AUDIT_EXTRACT_RULES) {
            break;
        }
    }
    return $out;
}

/** Values of the extraction rules on one page: per rule a list of up to AUDIT_EXTRACT_VALUES strings. */
function audit_extract_custom(DOMDocument $doc, DOMXPath $x, array $rules): array
{
    $out = [];
    foreach ($rules as $r) {
        $xp = audit_rule_xpath((string) $r['sel']);
        $vals = [];
        $nodes = $xp !== null ? @$x->query($xp) : false;
        foreach ($nodes ?: [] as $n) {
            if ($r['get'] === 'html') {
                $v = (string) $doc->saveHTML($n);
            } elseif ($r['get'] === 'attr') {
                $v = $n instanceof DOMElement ? $n->getAttribute($r['attr']) : '';
            } elseif ($n instanceof DOMElement && trim($n->textContent) === '') {
                // Tags without text: take the value a person would expect.
                $v = $n->getAttribute(match (strtolower($n->tagName)) {
                    'meta' => 'content', 'img', 'iframe', 'video', 'source' => 'src', 'link', 'a' => 'href', 'input' => 'value', default => 'title',
                });
            } else {
                $v = $n->textContent;
            }
            $v = trim((string) preg_replace('/\s+/u', ' ', (string) $v));
            if ($v !== '') {
                $vals[] = mb_strlen($v) > AUDIT_EXTRACT_CHARS ? mb_substr($v, 0, AUDIT_EXTRACT_CHARS) . '...' : $v;
            }
            if (count($vals) >= AUDIT_EXTRACT_VALUES) {
                break;
            }
        }
        $out[] = $vals;
    }
    return $out;
}

/* --------------------------- Signals from the DOM --------------------------- */

/** Tracking and marketing tags in the served HTML: ["GA4 G-XXXX", ...]. */
function audit_trackers(string $html): array
{
    $out = [];
    $all = function (string $re, string $label) use ($html, &$out) {
        if (preg_match_all($re, $html, $m)) {
            foreach (array_unique($m[1]) as $id) {
                $out[$label . ($id !== '' ? ' ' . $id : '')] = true;
            }
        }
    };
    $all('/["\'=](G-[A-Z0-9]{6,12})\b/', 'Google Analytics 4');
    $all('/["\'=](GTM-[A-Z0-9]{4,10})\b/', 'Google Tag Manager');
    $all('/["\'](UA-\d{4,10}-\d{1,3})["\']/', 'Universal Analytics (retired)');
    $all('/["\'=](AW-\d{6,14})\b/', 'Google Ads');
    $all('/fbq\(\s*["\']init["\']\s*,\s*["\'](\d{5,20})["\']/', 'Meta Pixel');
    $all('/hjid\s*:\s*(\d{4,10})/', 'Hotjar');
    $all('~clarity\.ms/tag/([a-z0-9]{5,15})|"clarity",\s*"script",\s*"([a-z0-9]{5,15})"~', 'Microsoft Clarity');
    $all('/_linkedin_partner_id\s*=\s*["\'](\d{3,12})["\']/', 'LinkedIn Insight');
    $all('/ttq\.load\(\s*["\']([A-Z0-9]{10,30})["\']/', 'TikTok Pixel');
    $all('~js(?:-[a-z0-9]+)?\.hs-scripts\.com/(\d{4,12})\.js~', 'HubSpot');
    foreach (['Mixpanel' => 'mixpanel.init(', 'Matomo' => 'matomo.js', 'Plausible' => 'plausible.io/js', 'Segment' => 'cdn.segment.com/analytics'] as $label => $needle) {
        if (str_contains($html, $needle)) {
            $out[$label] = true;
        }
    }
    return array_slice(array_map('strval', array_keys($out)), 0, 20);
}

/** JavaScript signals read before scripts are removed; audit_js_verdict() decides once the words are counted. */
function audit_js_signals(DOMXPath $x, string $html): array
{
    $fw = null;
    foreach (['Next.js' => '/__NEXT_DATA__|\/_next\/static/', 'Nuxt' => '/__NUXT__|\/_nuxt\//', 'Gatsby' => '/___gatsby/', 'Angular' => '/ng-version=|<app-root/', 'SvelteKit' => '/__sveltekit|data-sveltekit/', 'Vue' => '/data-v-app|\bid="?app"?[ >]/', 'React' => '/data-reactroot|\bid="?root"?[ >]/'] as $n => $re) {
        if (preg_match($re, $html)) {
            $fw = $n;
            break;
        }
    }
    $root = false;
    foreach ($x->query('//*[@id="root" or @id="app" or @id="__next" or @id="__nuxt" or @id="___gatsby" or @id="svelte" or @id="main-app" or @id="react-root"]|//app-root') as $n) {
        $t = '';
        foreach ($x->query('.//text()[not(ancestor::script) and not(ancestor::style) and not(ancestor::noscript)]', $n) as $tx) {
            $t .= $tx->nodeValue;
            if (strlen($t) > 400) {
                break;
            }
        }
        $root = mb_strlen(trim((string) preg_replace('/\s+/u', ' ', $t))) < 80;
        break;
    }
    $ns = false;
    foreach ($x->query('//noscript') as $n) {
        if (preg_match('/(enable|requires?|need|activate|turn on|without)\b.{0,40}javascript|javascript\b.{0,40}(enabled?|required|disabled|to run)/i', $n->textContent)) {
            $ns = true;
            break;
        }
    }
    return ['fw' => $fw, 'root' => $root, 'noscript' => $ns, 'scripts' => $x->query('//script[@src]')->length];
}

/**
 * Does the page need JavaScript to show its content? Returns the reason, or null for a normal page.
 * Deliberately strict: a page with real text in its HTML is never reported.
 */
function audit_js_verdict(array $s, int $words, int $wordsAll): ?string
{
    if ($s['root'] && $words < 60) {
        return 'The app container is empty in the HTML';
    }
    if ($s['noscript'] && $wordsAll < 80) {
        return 'The page asks visitors to enable JavaScript';
    }
    if ($s['scripts'] >= 2 && $wordsAll < 15) {
        return 'Almost no text in the HTML, only scripts';
    }
    return null;
}

/** Share tags, author and date signals. */
function audit_page_signals(DOMXPath $x, array $jsonld, callable $clean): array
{
    $og = [];
    foreach ($x->query('//meta[@property or @name][@content]') as $m) {
        $k = strtolower(trim($m->getAttribute('property') ?: $m->getAttribute('name')));
        if (in_array($k, ['og:title', 'og:description', 'og:image', 'og:type', 'og:url', 'twitter:card', 'twitter:image'], true) && !isset($og[$k])) {
            $v = mb_substr($clean($m->getAttribute('content')), 0, 500);
            if ($v !== '') {
                $og[$k] = $v;
            }
        }
    }
    $ld = implode(' ', $jsonld);
    $au = $clean($x->evaluate('string(//meta[' . audit_xl('@name') . "='author']/@content)"));
    if ($au === '' && preg_match('/"author"\s*:\s*(?:\[\s*)?(?:\{[^{}]*?"name"\s*:\s*"([^"]{2,80})"|"([^"]{2,80})")/', $ld, $m)) {
        $au = $clean(json_decode('"' . (($m[1] ?? '') !== '' ? $m[1] : ($m[2] ?? '')) . '"') ?? '');
    }
    if ($au === '') {
        $au = $clean($x->evaluate('string((//*[@rel="author"]|//*[@itemprop="author"])[1])'));
    }
    $date = $clean($x->evaluate('string(//meta[@property="article:modified_time"]/@content)')) ?: $clean($x->evaluate('string(//meta[@property="article:published_time"]/@content)'));
    if ($date === '' && preg_match('/"date(?:Modified|Published)"\s*:\s*"([^"]{8,40})"/', $ld, $m)) {
        $date = $m[1];
    }
    if ($date === '') {
        $date = $clean($x->evaluate('string(//article//time/@datetime)'));
    }
    return ['og' => $og, 'author' => $au !== '' ? mb_substr($au, 0, 80) : null, 'date' => $date !== '' ? mb_substr($date, 0, 25) : null, 'sameAs' => str_contains($ld, '"sameAs"')];
}

/** Text of a region with a separator between block elements, so phrases never run across two blocks. */
function audit_block_text(DOMXPath $x, DOMNode $main, int $max = AUDIT_TEXT_BYTES): string
{
    static $inline = ['a' => 1, 'b' => 1, 'strong' => 1, 'i' => 1, 'em' => 1, 'span' => 1, 'u' => 1, 'small' => 1, 'sup' => 1, 'sub' => 1, 'mark' => 1, 'code' => 1, 'abbr' => 1, 'font' => 1, 'cite' => 1, 'q' => 1, 'time' => 1, 'label' => 1];
    $out = '';
    $last = null;
    foreach ($x->query('.//text()', $main) as $t) {
        $v = (string) preg_replace('/\s+/u', ' ', $t->nodeValue);
        if (trim($v) === '') {
            $out .= ' ';
            continue;
        }
        $b = $t->parentNode;
        while ($b && isset($inline[strtolower($b->nodeName)])) {
            $b = $b->parentNode;
        }
        if ($last !== null && $b !== $last) {
            $out .= ' | ';
        }
        $last = $b;
        $out .= $v;
        if (strlen($out) > $max) {
            break;
        }
    }
    return trim(mb_strcut($out, 0, $max, 'UTF-8'));
}

/* --------------------------------- Phrases --------------------------------- */

/** Common function words (English, German, French, Spanish, Italian, Portuguese, Dutch): a phrase never starts or ends with one. */
function audit_stopwords(): array
{
    static $s = null;
    return $s ??= array_flip(preg_split('/\s+/', "a about above after again all also an and any are aren't as at be because been before being below between both but by can can't could did do does doesn't doing don't down during each few for from further get had has have having he her here hers him his how i if in into is isn't it it's its itself just let's may me might more most must my no nor not now of off on once one only or other our ours out over own same she should so some such than that that's the their theirs them then there there's these they they're this those through to too under until up upon us very was we we're we've were what when where which while who whom why will with within without won't would you you'll you're you've your yours
        der die das den dem des ein eine einer eines einem einen und oder aber auch auf aus bei bis durch für gegen ich ihr ihre ihrer im in ist mit nach nicht noch nur sich sie sind über um uns unser unsere von vom vor war was wenn werden wie wir wird zu zum zur zwischen als an am es er hat haben kann können
        le la les un une des du de et ou mais donc car dans en sur sous par pour avec sans au aux ce ces cet cette il elle ils elles nous vous je tu est sont être avoir pas plus ne qui que quoi dont où son sa ses leur leurs notre nos votre vos se si y
        el los las unos unas y o pero con sin sobre entre hasta desde por para del al es son ser estar no más su sus lo que como este esta estos estas muy ya también nuestro nuestra
        il lo gli i uno e ed ma con su per tra fra di da dal della delle dei degli nel nella sono essere non più che chi come questo questa anche alla alle si ci
        os as um uma uns umas com sem sob até do da dos das no na nos nas ao aos à às não mais seu sua seus suas são ser foi também
        het een en of maar op aan bij naar voor van met zonder door te ten ter niet meer deze dit die dat zijn is wordt worden ook onze uw je wij we ze"));
}

/** Count phrases of $n words into $counts (word sequence => uses) from block text. */
function audit_phrase_count(string $text, int $n, array &$counts): void
{
    $stop = audit_stopwords();
    foreach (preg_split('/[.!?;:|•,()\[\]{}"“”\n]+/u', $text) ?: [] as $seg) {
        $w = audit_words($seg);
        $c = count($w);
        for ($i = 0; $i + $n <= $c; $i++) {
            $a = $w[$i];
            $z = $w[$i + $n - 1];
            if (isset($stop[$a]) || isset($stop[$z]) || mb_strlen($a) < 2 || mb_strlen($z) < 2 || is_numeric($a) && ($n === 1 || is_numeric($z))) {
                continue;
            }
            $k = $n === 1 ? $a : implode(' ', array_slice($w, $i, $n));
            $counts[$k] = ($counts[$k] ?? 0) + 1;
        }
    }
}

/** The most used 2 and 3 word phrases of one page (used at least twice). */
function audit_page_phrases(string $text): array
{
    $c = [];
    audit_phrase_count($text, 2, $c);
    audit_phrase_count($text, 3, $c);
    $c = array_filter($c, fn($n) => $n >= 2);
    uksort($c, fn($a, $b) => $c[$b] <=> $c[$a] ?: substr_count((string) $b, ' ') <=> substr_count((string) $a, ' ') ?: strcmp((string) $a, (string) $b));
    $out = [];
    foreach ($c as $k => $n) {
        // Skip "valve systems" when "control valve systems" is already listed with the same count.
        foreach ($out as [$p, $pn]) {
            if ($pn === $n && str_contains(' ' . $p . ' ', ' ' . $k . ' ')) {
                continue 2;
            }
        }
        $out[] = [(string) $k, $n];
        if (count($out) >= 6) {
            break;
        }
    }
    return $out;
}

/** Site phrases from texts.ndjson: per length 1 to 4 a list of [phrase, uses, pages, titles, h1s, linkTexts]. */
function audit_site_phrases(string $dir, array $rows, array $anchors): array
{
    $want = [];
    $titles = [];
    $h1s = [];
    uasort($rows, fn($a, $b) => ($b['ls'] ?? 0) <=> ($a['ls'] ?? 0));
    foreach ($rows as $r) {
        if (!$r['indexable'] || !empty($r['js'])) {
            continue;
        }
        if (count($want) < AUDIT_PHRASE_PAGES) {
            $want[$r['id']] = true;
        }
    }
    $texts = [];
    $fh = @fopen($dir . '/texts.ndjson', 'rb');
    while ($fh && ($line = fgets($fh)) !== false) {
        $t = json_decode($line, true);
        if (is_array($t) && isset($want[$t[0]])) {
            $texts[$t[0]] = (string) @gzinflate((string) base64_decode((string) $t[1]));
        }
    }
    if ($fh) {
        fclose($fh);
    }
    $byId = array_column($rows, null, 'id');
    foreach (array_keys($texts) as $id) {
        $titles[] = ' ' . implode(' ', audit_words((string) ($byId[$id]['title'] ?? ''))) . ' ';
        $h1s[] = ' ' . implode(' ', audit_words((string) ($byId[$id]['h1'] ?? ''))) . ' ';
    }
    $anc = [];
    foreach ($anchors as $a => $n) {
        $anc[] = [' ' . implode(' ', audit_words((string) $a)) . ' ', $n];
    }
    $out = ['pages' => count($texts), 'n' => []];
    foreach ([1, 2, 3, 4] as $n) {
        $uses = [];
        $pages = [];
        foreach ($texts as $t) {
            $c = [];
            audit_phrase_count($t, $n, $c);
            foreach ($c as $k => $v) {
                $uses[$k] = ($uses[$k] ?? 0) + $v;
                $pages[$k] = ($pages[$k] ?? 0) + 1;
            }
            if (count($uses) > 400000) { // very large sites: drop phrases seen once so far
                $uses = array_filter($uses, fn($v) => $v > 1);
                $pages = array_intersect_key($pages, $uses);
            }
        }
        $uses = array_filter($uses, fn($v) => $v > 1);
        arsort($uses);
        $list = [];
        foreach (array_slice($uses, 0, AUDIT_PHRASES_KEEP, true) as $k => $v) {
            $needle = ' ' . $k . ' ';
            $list[] = [(string) $k, $v, $pages[$k], count(array_filter($titles, fn($t) => str_contains($t, $needle))), count(array_filter($h1s, fn($t) => str_contains($t, $needle))),
                array_sum(array_map(fn($a) => str_contains($a[0], $needle) ? $a[1] : 0, $anc))];
        }
        $out['n'][$n] = $list;
    }
    return $out;
}

/* ------------------------------ Trust checklist ------------------------------ */

/** Pages and markup that help people (and Google's quality raters) trust a website. Facts only, no invented score. */
function audit_trust_checks(array $state, array $rows, array $links): array
{
    $t = (array) ($state['trust'] ?? []);
    $find = function (string $urlRe, string $textRe) use ($rows, $links): ?string {
        foreach ($rows as $r) {
            if ($r['status'] === 200 && preg_match($urlRe, (string) parse_url($r['url'], PHP_URL_PATH))) {
                return $r['url'];
            }
        }
        foreach ($links as $l) {
            if ($l[8] && $l[6] === 200 && preg_match($textRe, $l[1])) {
                return $l[0];
            }
        }
        return null;
    };
    $social = [];
    foreach ($links as $l) {
        if (!$l[8] && preg_match('~^https?://(?:[a-z-]+\.)?(facebook|instagram|linkedin|youtube|x|twitter|tiktok|pinterest)\.com/(?!sharer|share|intent|dialog)[\w@.-]~i', $l[0], $m)) {
            $social[ucfirst(strtolower($m[1]))] = true;
        }
    }
    $html = max(1, (int) ($t['html'] ?? 0));
    $page = fn(string $id, string $label, ?string $url, string $tip) => ['id' => $id, 'label' => $label, 'ok' => $url !== null, 'detail' => $url ?? 'Not found among the crawled pages and links', 'url' => $url, 'tip' => $tip];
    return [
        $page('about', 'About page', $find('~/(about|about-us|who-we-are|our-story|company|ueber-uns|uber-uns|a-propos|qui-sommes-nous|sobre|chi-siamo|over-ons)[^/]*/?$~i', '/^\s*(about( us)?|who we are|our story|über uns|à propos|sobre( nosotros)?|chi siamo|over ons)\b/iu'), 'Say who is behind the website and why they are qualified.'),
        $page('contact', 'Contact page', $find('~/(contact|contact-us|kontakt|contacto|contatti|contato|get-in-touch)[^/]*/?$~i', '/^\s*(contact( us)?|get in touch|kontakt|contacto|contatti|contato|nous contacter)\b/iu'), 'Give a real address, phone number or email.'),
        $page('privacy', 'Privacy policy', $find('~(privacy|datenschutz|confidentialite|privacidad)~i', '/privacy|datenschutz|confidentialit|privacidad/iu'), 'Required in most countries when you collect any data.'),
        $page('terms', 'Terms or conditions', $find('~/(terms|conditions|tos|agb|legal|refund|returns)~i', '/\b(terms|conditions|agb|legal|refund policy|returns)\b/iu'), 'Expected on shops and services, together with refund and delivery rules.'),
        ['id' => 'org', 'label' => 'Organization structured data', 'ok' => !empty($t['org']), 'detail' => !empty($t['org']) ? 'Found on ' . $t['org'] . ' page(s)' : 'No Organization or LocalBusiness markup found', 'url' => null, 'tip' => 'Name, logo and contact details in structured data help Google recognise the business.'],
        ['id' => 'social', 'label' => 'Links to social profiles', 'ok' => (bool) $social || !empty($t['sameAs']), 'detail' => $social ? implode(', ', array_keys($social)) : (!empty($t['sameAs']) ? 'Listed in structured data (sameAs)' : 'None found'), 'url' => null, 'tip' => 'Link to the official profiles and list them as sameAs in structured data.'],
        ['id' => 'author', 'label' => 'Named authors', 'ok' => ($t['author'] ?? 0) > 0, 'detail' => ($t['author'] ?? 0) . ' of ' . $html . ' pages name an author', 'url' => null, 'tip' => 'Matters most for articles: show who wrote them and link to a short biography.'],
        ['id' => 'date', 'label' => 'Published or updated dates', 'ok' => ($t['date'] ?? 0) > 0, 'detail' => ($t['date'] ?? 0) . ' of ' . $html . ' pages show a date', 'url' => null, 'tip' => 'Readers want to know how current an article is.'],
        ['id' => 'https', 'label' => 'Secure connection (HTTPS)', 'ok' => !empty($state['https']), 'detail' => !empty($state['https']) ? 'The website uses HTTPS' : 'The website does not use HTTPS', 'url' => null, 'tip' => 'Browsers warn visitors on pages without HTTPS.'],
    ];
}

/* ----------------------------- Insights phase ----------------------------- */

/** After the page analysis: link list, broken external links, phrases, trust checklist and extracted data. */
function audit_phase_insights(array &$state): void
{
    @set_time_limit(300);
    $dir = $state['dir'];
    $rows = audit_read_file($dir . '/pages_base.json', []);
    $lk = audit_links_build($dir, $rows);
    $out = ['js' => $state['js'] ?? null, 'trackers' => $state['trackers'] ?? [], 'trust' => audit_trust_checks($state, $rows, $lk['rows']), 'links' => $lk['summary'], 'domains' => $lk['domains'], 'issues' => $lk['issues']];
    $out['phrases'] = audit_site_phrases($dir, $rows, $lk['anchors']);
    audit_write_file($dir . '/links.json', $lk['rows']);
    audit_write_file($dir . '/insights.json', $out);
    @unlink($dir . '/texts.ndjson');
    $rules = (array) ($state['settings']['extract'] ?? []);
    if ($rules) {
        $ex = [];
        $byId = array_column($rows, 'url', 'id');
        $fh = @fopen($dir . '/pages.ndjson', 'rb');
        while ($fh && ($line = fgets($fh)) !== false) {
            if (!str_contains($line, '"xt":')) {
                continue;
            }
            $r = json_decode($line, true);
            if (isset($r['html']['xt'], $byId[$r['id']])) {
                $ex[] = [$r['id'], $r['u'], $r['html']['xt']];
            }
        }
        if ($fh) {
            fclose($fh);
        }
        audit_write_file($dir . '/extract.json', ['rules' => array_map(fn($r) => ['name' => $r['name'], 'sel' => $r['sel']], $rules), 'rows' => $ex]);
    }
    unset($state['trust']);
    $state['phase'] = 'history';
}

/** Try extraction rules on one page of the website (settings screen). */
function audit_extract_test(array $site, string $url, array $rules): array
{
    $url = trim($url) === '' ? '/' : trim($url);
    $host = audit_site_host($site);
    if (!preg_match('~^https?://~i', $url)) {
        $url = 'https://' . ($url[0] === '/' ? $host . $url : $url);
    }
    $u = audit_url_norm($url);
    if ($u === null || audit_site_key($u) !== audit_site_key('https://' . $host . '/')) {
        json_error(422, 'BAD_URL', 'Enter a page of ' . $host . ' to test the rules on.');
    }
    if (module_is_external($site) && !audit_robots_check(audit_robots_fetch(audit_origin($u)), $u, 'self')[0]) {
        json_error(422, 'BLOCKED', 'The robots.txt of this website does not allow this page to be read.');
    }
    $r = audit_fetch_one($u, ['accept' => 'html'], 5);
    if ($r['status'] === 0 && $r['error'] !== '' && str_starts_with($u, 'https://')) {
        $r = audit_fetch_one('http://' . substr($u, 8), ['accept' => 'html'], 5);
    }
    if ($r['status'] < 200 || $r['status'] >= 300 || $r['body'] === '') {
        json_error(422, 'FETCH_FAILED', 'The page could not be read: ' . ($r['error'] ?: 'HTTP ' . $r['status']) . '.');
    }
    $f = audit_extract($r['body'], $r['final'], $r['headers'], ['extract' => $rules]);
    return ['url' => $r['final'], 'values' => $f['xt'] ?? [], 'js' => $f['js'] ?? null];
}

/* ------------------------------ Site structure ------------------------------ */

/** Folder tree of the crawled pages: [{path, name, depth, pages, errors, warnings, score, clicks, kids}]. */
function audit_structure(array $rows, int $maxDepth = 4): array
{
    $tree = [];
    $clicks = false;
    foreach ($rows as $r) {
        if (str_contains((string) $r['ct'], 'html') === false && $r['cls'] === '2xx') {
            continue;
        }
        $path = (string) (parse_url($r['url'], PHP_URL_PATH) ?? '/');
        $seg = array_values(array_filter(explode('/', $path), fn($s) => $s !== ''));
        $isDir = str_ends_with($path, '/');
        $clicks = $clicks || $r['clicks'] !== null;
        $cur = '/';
        $keys = [$cur];
        foreach (array_slice($seg, 0, $maxDepth) as $i => $s) {
            if ($i === count($seg) - 1 && !$isDir) {
                break; // the page itself belongs to its folder
            }
            $cur .= $s . '/';
            $keys[] = $cur;
        }
        foreach ($keys as $d => $k) {
            $t = &$tree[$k];
            $t ??= ['path' => $k, 'depth' => $d, 'pages' => 0, 'indexable' => 0, 'e' => 0, 'w' => 0, 'ls' => 0, 'clicks' => 0];
            $t['pages']++;
            $t['indexable'] += $r['indexable'] ? 1 : 0;
            $t['e'] += $r['e'] ? 1 : 0;
            $t['w'] += $r['w'] ? 1 : 0;
            $t['ls'] += (int) ($r['ls'] ?? 0);
            $t['clicks'] += (int) ($r['clicks'] ?? 0);
            unset($t);
        }
    }
    foreach ($tree as &$t) {
        $t['ls'] = $t['pages'] ? (int) round($t['ls'] / $t['pages']) : 0;
        $t['clicks'] = $clicks ? $t['clicks'] : null;
    }
    unset($t);
    // Folders holding a single page are listed with their parent; the rest is ordered as a tree, biggest first.
    $tree = array_filter($tree, fn($t) => $t['pages'] > 1 || $t['depth'] === 0);
    $kids = [];
    foreach ($tree as $k => $t) {
        if ($t['depth'] > 0) {
            $par = preg_replace('~[^/]+/$~', '', $k);
            while (!isset($tree[$par]) && $par !== '/') {
                $par = preg_replace('~[^/]+/$~', '', $par);
            }
            $kids[$par][] = $k;
        }
    }
    $out = [];
    $walk = function (string $k) use (&$walk, &$out, $tree, $kids) {
        $c = $kids[$k] ?? [];
        usort($c, fn($a, $b) => $tree[$b]['pages'] <=> $tree[$a]['pages'] ?: strcmp($a, $b));
        $out[] = $tree[$k] + ['kids' => count($c)];
        foreach ($c as $x) {
            if (count($out) < 1000) {
                $walk($x);
            }
        }
    };
    if (isset($tree['/'])) {
        $walk('/');
    }
    return $out;
}
