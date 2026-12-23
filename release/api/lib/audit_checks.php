<?php
declare(strict_types=1);

/*
 * Site audit: issue catalogue, cross-page checks (duplicates, canonicals, hreflang graph, sitemap
 * reconciliation, links, orphans, click depth), scoring and the comparison with the previous run.
 * Thresholds follow docs/research/modules-research.md section A.
 */

const AUDIT_CATEGORIES = [
    'crawl' => 'Crawling and status codes',
    'redirects' => 'Redirects',
    'indexing' => 'Indexability and canonicals',
    'sitemaps' => 'Sitemaps',
    'onpage' => 'Titles, descriptions and headings',
    'content' => 'Content',
    'links' => 'Links',
    'international' => 'hreflang',
    'structured' => 'Structured data',
    'security' => 'HTTPS and security',
    'performance' => 'Speed',
    'images' => 'Images',
    'mobile' => 'Mobile and language',
];

/** Severity weights used by the health score (per distinct issue on a page; site-wide issues in points). */
const AUDIT_PAGE_WEIGHT = ['error' => 1.0, 'warning' => 0.25, 'notice' => 0.05];
const AUDIT_SITE_POINTS = ['error' => 5, 'warning' => 2, 'notice' => 0];

/**
 * Issue catalogue: id => [severity, category, title, why it matters, how to fix, (optional) weight 0 = information only].
 */
function audit_issue_defs(): array
{
    static $d = null;
    if ($d !== null) {
        return $d;
    }
    $d = [
        // Crawling and status codes
        'status_4xx' => ['error', 'crawl', 'Internal URLs return 4xx', 'Pages that answer 404, 410 or another 4xx cannot rank, and links to them waste crawl budget and frustrate visitors.', 'Restore the page, or 301-redirect the URL to the closest live page, and update the internal links that point to it.'],
        'status_5xx' => ['error', 'crawl', 'Server errors (5xx)', 'Google slows down crawling and may drop pages that keep answering 5xx.', 'Check the server and application logs for these URLs and fix the error. If the server was overloaded, raise its capacity or caching.'],
        'fetch_failed' => ['error', 'crawl', 'Pages could not be fetched', 'Timeouts, refused connections and TLS errors mean neither visitors nor Googlebot can load the page.', 'Open the URL yourself and check the server, firewall and certificate. Slow pages may need caching or a faster host.'],
        'soft_404' => ['warning', 'crawl', 'Possible soft 404 pages', 'A page that says "not found" (or matches the site\'s 404 template) but answers 200 is treated as a soft 404 and is not indexed.', 'Return a real 404 or 410 status for missing content, or add real content if the page should exist.'],
        'site_soft404' => ['error', 'crawl', 'Missing pages return 200 instead of 404', 'A made-up URL answered 200. Every broken link then looks like a real page, which creates soft 404s and duplicate content.', 'Configure the server or CMS so unknown URLs return a 404 status with your error page.'],
        'blocked_robots' => ['notice', 'crawl', 'URLs blocked by robots.txt', 'Googlebot cannot crawl these URLs, so their content is not used for ranking. They can still be indexed without content if linked.', 'If these pages should rank, remove the Disallow rule. If they should stay out of Google, allow crawling and use noindex instead.'],
        'robots_unreachable' => ['error', 'crawl', 'robots.txt could not be read', 'When robots.txt answers 5xx or does not respond, Google treats the whole site as disallowed and stops crawling it.', 'Make /robots.txt answer 200 (or 404 if you have no rules). Check the server for errors on that path.'],
        'robots_missing' => ['notice', 'crawl', 'No robots.txt file', 'Without robots.txt every URL may be crawled. That is fine, but the file is also the standard place to list your sitemaps.', 'Add a /robots.txt with your Sitemap: lines and any rules you need.'],
        'robots_noindex' => ['warning', 'crawl', 'robots.txt uses an unsupported noindex rule', 'Google stopped supporting "noindex:" in robots.txt in 2019. Those rules are ignored.', 'Remove the noindex lines and use a robots meta tag or an X-Robots-Tag header on the pages instead.'],
        'robots_too_big' => ['warning', 'crawl', 'robots.txt is larger than 500 KiB', 'Google ignores rules after the first 500 KiB of robots.txt.', 'Shorten the file: merge rules with wildcards and remove obsolete lines.'],
        'html_too_big' => ['error', 'crawl', 'HTML larger than 2 MB', 'Googlebot reads only the first 2 MB of an HTML file. Content and links after that point are ignored.', 'Remove inline data, base64 images, large inline scripts and repeated markup, or split the page.'],
        'html_large' => ['warning', 'crawl', 'HTML larger than 500 KB', 'Very large HTML slows down loading on mobile networks and gets close to the 2 MB Googlebot limit.', 'Move inline scripts, styles and data into cached files and trim repeated markup.'],
        'param_variants' => ['notice', 'crawl', 'Many URL parameter variants', 'One path is reachable with many query strings (filters, sorting, tracking). This wastes crawl budget and creates duplicates.', 'Link to clean URLs, add canonicals to the parameter versions, and avoid crawlable filter combinations.'],
        'crawl_limit' => ['notice', 'crawl', 'Crawl stopped at the page limit', 'The audit reached the maximum number of pages, so some URLs were not checked.', 'Raise "Max pages" in the audit settings, or narrow the crawl with include and exclude patterns.', 0],

        // Redirects
        'redirect_chain' => ['warning', 'redirects', 'Redirect chains (2 or more hops)', 'Every extra hop adds latency and loses a little reliability. Googlebot follows at most 10 hops.', 'Point the first URL (and internal links) straight to the final destination.'],
        'redirect_chain_long' => ['error', 'redirects', 'Redirect chains of 5 or more hops', 'Long chains are slow and risk hitting Googlebot\'s 10-hop limit, after which the target is not indexed.', 'Replace the chain with a single 301 to the final URL.'],
        'redirect_loop' => ['error', 'redirects', 'Redirect loops', 'The URL redirects back to itself, so it can never load for visitors or Googlebot.', 'Fix the redirect rules so the URL ends on a page that answers 200.'],
        'redirect_temp' => ['warning', 'redirects', 'Temporary redirects (302, 303, 307)', 'Temporary redirects tell Google the old URL may come back, so it may keep the old URL indexed.', 'If the move is permanent, use a 301 or 308 redirect.'],
        'redirect_broken' => ['error', 'redirects', 'Redirects to broken pages', 'The redirect ends on a 4xx or 5xx page, so visitors and link value end on an error.', 'Point the redirect at a live page that answers 200.'],
        'redirect_external' => ['notice', 'redirects', 'Redirects to another website', 'Internal URLs that send visitors to another domain are worth checking: they are often old campaigns or mistakes.', 'Confirm each redirect is intended, and link to the destination directly.'],
        'meta_refresh' => ['warning', 'redirects', 'Meta refresh redirects', 'Meta refresh is slower than a server redirect and is not always treated as one.', 'Replace it with a 301 redirect on the server.'],

        // Indexability and canonicals
        'noindex' => ['notice', 'indexing', 'Pages marked noindex', 'These pages ask Google not to index them. Check that every one of them really should stay out of search.', 'Remove noindex (meta robots or X-Robots-Tag) from pages that should rank.', 0],
        'noindex_blocked' => ['error', 'indexing', 'noindex on URLs blocked by robots.txt', 'Google cannot crawl a URL blocked by robots.txt, so it never sees the noindex and may keep the URL indexed.', 'Allow crawling of these URLs in robots.txt so Google can see the noindex.'],
        'unavailable_after' => ['warning', 'indexing', 'unavailable_after date has passed', 'Google stops showing a page after its unavailable_after date, the same as noindex.', 'Remove or update the unavailable_after directive if the page should stay in search.'],
        'nofollow_page' => ['notice', 'indexing', 'Pages with a nofollow robots directive', 'Google does not follow any link on these pages, so the pages they link to get less discovery and link value.', 'Remove nofollow from the robots meta tag unless you have a clear reason for it.'],
        'nosnippet' => ['notice', 'indexing', 'Snippets restricted', 'nosnippet or max-snippet:0 hides the description in Google results, which usually lowers the click-through rate.', 'Remove the restriction unless the text must not be shown in search.', 0],
        'canonical_missing' => ['warning', 'indexing', 'Canonical missing', 'Without a canonical Google chooses one itself, which can pick a parameter or duplicate version of the page.', 'Add <link rel="canonical" href="..."> with the absolute URL of the preferred version to the <head>.'],
        'canonical_multiple' => ['error', 'indexing', 'Conflicting canonicals', 'The page declares more than one different canonical (in HTML and/or the Link header). Google may ignore all of them.', 'Keep exactly one canonical, in the <head> or the Link header, with one URL.'],
        'canonical_relative' => ['notice', 'indexing', 'Relative canonical URL', 'Google accepts relative canonicals but recommends absolute URLs; relative ones break easily on staging sites and parameter URLs.', 'Use the full absolute URL, including https:// and the host.'],
        'canonical_body' => ['error', 'indexing', 'Canonical outside the <head>', 'Google ignores rel=canonical in the <body>. This often happens when an element in the head (like an iframe or a div) closes it early.', 'Move the canonical into the <head> and remove invalid elements from the head.'],
        'canonical_to_error' => ['error', 'indexing', 'Canonical points to a broken URL', 'The canonical target answers 4xx or 5xx, so Google cannot use it and the signal is lost.', 'Point the canonical at the live, preferred URL (often the page itself).'],
        'canonical_to_redirect' => ['warning', 'indexing', 'Canonical points to a redirect', 'Canonicals should name the final URL. Pointing at a redirect sends mixed signals.', 'Update the canonical to the redirect\'s final destination.'],
        'canonical_to_noindex' => ['error', 'indexing', 'Canonical points to a noindex page', 'The page says "index that one instead", but that one says "do not index me". Google may index neither.', 'Make the canonical target indexable, or point the canonical elsewhere.'],
        'canonical_to_blocked' => ['error', 'indexing', 'Canonical points to a URL blocked by robots.txt', 'Google cannot crawl the canonical target to confirm it.', 'Allow the target in robots.txt or choose another canonical.'],
        'canonical_chain' => ['warning', 'indexing', 'Canonical points to a page with another canonical', 'A canonical chain (A to B, B to C) weakens the signal; Google may pick its own canonical.', 'Point every page directly at the final canonical URL.'],
        'canonical_external' => ['notice', 'indexing', 'Canonical points to another domain', 'Cross-domain canonicals hand the ranking to the other site. That is right for syndicated content and wrong for everything else.', 'Check that each cross-domain canonical is intended.'],
        'canonicalised' => ['notice', 'indexing', 'Pages canonicalised to another URL', 'These pages name a different URL as canonical, so they are not indexed themselves. This is expected for duplicates and parameter pages.', 'Check that the list holds only duplicates. Link internally to the canonical URL instead of these versions.', 0],

        // Sitemaps
        'sitemap_missing' => ['warning', 'sitemaps', 'No XML sitemap found', 'A sitemap helps Google discover new and updated pages, especially pages with few internal links.', 'Create an XML sitemap with your indexable URLs, list it in robots.txt and submit it in Search Console.'],
        'sitemap_not_in_robots' => ['notice', 'sitemaps', 'Sitemap not listed in robots.txt', 'Listing sitemaps in robots.txt lets every search engine find them without manual submission.', 'Add a "Sitemap: https://.../sitemap.xml" line to robots.txt.'],
        'sitemap_error' => ['error', 'sitemaps', 'Sitemap could not be read', 'A sitemap that does not answer 200 or is not valid XML is ignored by Google.', 'Open the sitemap URL, fix the server error or the XML, and resubmit it in Search Console.'],
        'sitemap_redirect' => ['warning', 'sitemaps', 'Declared sitemap URL redirects', 'robots.txt or a sitemap index lists a sitemap URL that redirects. Google follows the redirect, but a sitemap should be listed at its final address.', 'Change the Sitemap: line in robots.txt (or the entry in the sitemap index) to the final URL shown, and submit that URL in Search Console.'],
        'sitemap_too_big' => ['error', 'sitemaps', 'Sitemap over the size limits', 'A sitemap file may hold at most 50,000 URLs and 50 MB uncompressed. Google rejects larger files.', 'Split it into several sitemaps and list them in a sitemap index.'],
        'sitemap_lastmod' => ['warning', 'sitemaps', 'Invalid or future lastmod dates', 'Google uses lastmod only when it is a valid W3C date and accurate. Wrong dates make Google ignore it.', 'Write lastmod in W3C format (e.g. 2026-05-01 or 2026-05-01T10:00:00+00:00) and only change it when the content changes.'],
        'sitemap_foreign' => ['warning', 'sitemaps', 'Sitemap lists URLs of another host', 'URLs on a different host than the sitemap are ignored unless both are verified in the same Search Console account.', 'Keep each sitemap on the host of the URLs it lists.'],
        'sm_redirect' => ['warning', 'sitemaps', 'Sitemap URLs that redirect', 'Sitemaps should list final URLs only. Redirecting URLs waste crawl budget and weaken the canonical signal.', 'Replace each redirecting URL with its final destination.'],
        'sm_error' => ['error', 'sitemaps', 'Sitemap URLs with errors', 'Sitemap URLs that answer 4xx, 5xx or fail to load tell Google the sitemap is not reliable.', 'Remove dead URLs from the sitemap or fix the pages.'],
        'sm_noindex' => ['error', 'sitemaps', 'noindex URLs in the sitemap', 'Submitting a URL in the sitemap and marking it noindex sends Google contradictory signals.', 'Remove noindex pages from the sitemap, or remove the noindex if the page should rank.'],
        'sm_noncanonical' => ['warning', 'sitemaps', 'Non-canonical URLs in the sitemap', 'Sitemaps should list canonical URLs only. Listing duplicates makes Google doubt your canonicals.', 'List the canonical version of each page instead.'],
        'sm_blocked' => ['error', 'sitemaps', 'Sitemap URLs blocked by robots.txt', 'Google cannot crawl these submitted URLs.', 'Remove them from the sitemap, or allow them in robots.txt.'],
        'not_in_sitemap' => ['notice', 'sitemaps', 'Indexable pages missing from the sitemap', 'Pages that are indexable but missing from the sitemap may be discovered and refreshed more slowly.', 'Add these pages to the sitemap, or make them non-indexable if they should not rank.'],

        // Titles, descriptions, headings
        'title_missing' => ['error', 'onpage', 'Title missing or empty', 'The title is the main headline in Google results and a strong relevance signal. Without one Google writes its own.', 'Add a unique, descriptive <title> to every page.'],
        'title_multiple' => ['warning', 'onpage', 'More than one title tag', 'Several <title> tags make it unclear which one should be used.', 'Keep a single <title> in the <head>.'],
        'title_duplicate' => ['warning', 'onpage', 'Duplicate titles', 'Indexable pages with the same title compete with each other and look identical in results.', 'Write a unique title for each page that names its specific topic.'],
        'title_short' => ['warning', 'onpage', 'Title too short (under 10 characters)', 'Very short titles waste the most visible spot in the search result and rarely describe the page.', 'Write a title of about 30 to 60 characters with the main topic and, if room is left, the brand.'],
        'title_long' => ['notice', 'onpage', 'Title wider than 600 px', 'Google cuts desktop titles at about 600 pixels, so the end of the title is replaced by "..." or rewritten.', 'Shorten the title so the important words fit in about 600 px (roughly 55 to 60 characters).'],
        'desc_missing' => ['warning', 'onpage', 'Meta description missing', 'Without a description Google picks text from the page, which is often less persuasive.', 'Add a meta description of about 120 to 155 characters that summarises the page and invites the click.'],
        'desc_duplicate' => ['warning', 'onpage', 'Duplicate meta descriptions', 'The same description on many pages makes results look alike and is often ignored by Google.', 'Write a specific description for each important page.'],
        'desc_short' => ['notice', 'onpage', 'Meta description under 70 characters', 'Short descriptions leave most of the snippet space unused.', 'Expand it to about 120 to 155 characters.'],
        'desc_long' => ['notice', 'onpage', 'Meta description wider than 920 px', 'Google cuts desktop descriptions at about 920 pixels (about 680 px on mobile).', 'Put the key message in the first 120 characters and trim the rest.'],
        'desc_multiple' => ['notice', 'onpage', 'More than one meta description', 'Several description tags make it unclear which one Google should use.', 'Keep a single meta description.'],
        'h1_missing' => ['warning', 'onpage', 'H1 missing', 'The H1 is the visible main heading; it helps visitors and search engines understand the topic.', 'Add one H1 that states the page topic.'],
        'h1_multiple' => ['notice', 'onpage', 'More than one H1', 'Several H1s are allowed, but a single clear H1 makes the page structure easier to follow.', 'Use one H1 for the main heading and H2/H3 for sections.'],

        'h1_duplicate' => ['notice', 'onpage', 'Duplicate H1 headings', 'Indexable pages with the same H1 look alike to searchers and may target the same search terms.', 'Give each page its own H1 that says what makes that page different.'],
        'social_tags' => ['notice', 'onpage', 'Incomplete share tags (Open Graph, X)', 'Without these tags, links shared on Facebook, LinkedIn, WhatsApp or X show no picture or a random one. They do not affect rankings.', 'Add og:title, og:image (1200 x 630 px) and twitter:card to the page template. Most SEO plugins do this with one setting.', 0],

        // Content
        'js_rendered' => ['notice', 'content', 'Pages that need JavaScript to show their content', 'The HTML of these pages holds almost no text: it is added by JavaScript after loading. Google can render JavaScript, but later and less reliably, and many other crawlers and AI assistants do not. This audit reads the HTML as served, so it cannot judge the content of these pages.', 'Ask the developer to turn on server-side rendering, static generation or prerendering. To audit the finished page, use a crawler with JavaScript rendering, or test single pages with URL Inspection in Search Console.', 0],
        'thin_content' => ['notice', 'content', 'Thin content (under 200 words)', 'Pages with very little main text rarely rank and can make the site look low quality when there are many of them.', 'Add useful content, merge thin pages into stronger ones, or noindex pages with no search value.'],
        'dup_exact' => ['warning', 'content', 'Exact duplicate pages', 'Indexable pages with identical main content compete with each other; Google indexes one and ignores the rest.', 'Keep one version and 301-redirect or canonicalise the others to it.'],
        'dup_near' => ['notice', 'content', 'Near-duplicate pages', 'Pages whose main text is almost the same (SimHash distance of 3 bits or less out of 64) may be treated as duplicates.', 'Make each page clearly different, or consolidate them with redirects or canonicals.'],

        // Internal links
        'broken_links' => ['error', 'links', 'Pages with broken internal links', 'Links to pages that answer 4xx or 5xx send visitors and Googlebot to dead ends.', 'Update or remove each broken link listed on the page.'],
        'links_to_redirect' => ['notice', 'links', 'Internal links to redirects', 'Linking to a redirecting URL adds a hop for every visitor and every crawl.', 'Change these links to point at the final URL.'],
        'orphan' => ['warning', 'links', 'Orphan pages', 'These pages are in the sitemap or get Search Console impressions, but no crawled page links to them, so they get little link value.', 'Link to each orphan page from related pages or navigation, or retire it if it is obsolete.'],
        'ext_broken' => ['warning', 'links', 'Broken links to other websites', 'Links to pages that no longer exist frustrate visitors and make the content look out of date.', 'Update the link to the new address, link to another source, or remove it.'],
        'deep_pages' => ['notice', 'links', 'Pages more than 4 clicks from the homepage', 'Deep pages are crawled less often and get less internal link value.', 'Link to important deep pages from the homepage, hubs or category pages.'],
        'nofollow_internal' => ['notice', 'links', 'Internal links with nofollow', 'nofollow on internal links stops link value flowing within your own site.', 'Remove rel="nofollow" from internal links.'],
        'empty_anchor' => ['notice', 'links', 'Links without anchor text', 'Links with no text (and no image alt) give Google no context about the target page and are not accessible.', 'Add descriptive link text, an aria-label, or alt text on linked images.'],
        'tracking_missing' => ['notice', 'content', 'Pages without the analytics tag', 'Visits to these pages are not measured, so traffic and conversions in Google Analytics are too low.', 'Add the tag to the template of these pages, unless they are left out on purpose.', 0],
        'no_outlinks' => ['notice', 'links', 'Pages without internal links', 'Pages with no links to other pages of the site are dead ends for visitors and crawlers.', 'Add navigation or contextual links to related pages.'],
        'tracking_params' => ['notice', 'links', 'Internal links with tracking parameters', 'utm_ and click-id parameters on internal links create duplicate URLs and break analytics attribution.', 'Remove tracking parameters from internal links; use them only for external campaigns.'],

        // hreflang
        'hreflang_invalid' => ['error', 'international', 'Invalid hreflang codes', 'Google ignores hreflang values that are not ISO 639-1 language codes, optionally with an ISO 3166-1 region (e.g. en-GB).', 'Fix the codes: use a hyphen, a two-letter language and an optional two-letter region (GB, not UK).'],
        'hreflang_no_self' => ['warning', 'international', 'hreflang without self-reference', 'Each page in a hreflang set should list itself as well as its alternates.', 'Add a hreflang entry that points to the page itself.'],
        'hreflang_no_return' => ['error', 'international', 'Missing hreflang return links', 'If page B does not link back to page A, Google may ignore the A-B pair.', 'Make every alternate page list all the others, including the one that links to it.'],
        'hreflang_bad_target' => ['error', 'international', 'hreflang points to broken, redirected or non-canonical URLs', 'hreflang must point to canonical pages that answer 200 and are indexable; other targets are ignored.', 'Point each hreflang entry at the final, canonical URL of the alternate page.'],
        'hreflang_no_xdefault' => ['notice', 'international', 'No x-default in hreflang set', 'x-default tells Google which page to show visitors whose language is not in the set.', 'Add hreflang="x-default" pointing to your language selector or main version.'],
        'hreflang_conflict' => ['error', 'international', 'Same hreflang code for different URLs', 'One code points to two or more different URLs in the same set, so Google cannot tell which to show.', 'Keep exactly one URL per language-region code.'],
        'hreflang_relative' => ['warning', 'international', 'Relative hreflang URLs', 'Google requires fully-qualified URLs in hreflang annotations.', 'Use absolute URLs including https:// and the host.'],
        'hreflang_mixed_methods' => ['notice', 'international', 'hreflang set in more than one way', 'Using the HTML head, HTTP headers and sitemaps for the same pages makes conflicts likely.', 'Choose one method per set and remove the others.'],
        'hreflang_lang_mismatch' => ['notice', 'international', 'hreflang language differs from the page lang attribute', 'The page\'s own hreflang language does not match its <html lang>, which suggests one of them is wrong.', 'Make the lang attribute and the self-referencing hreflang name the same language.'],
        'hreflang_http' => ['warning', 'security', 'hreflang points to HTTP URLs', 'On an HTTPS site, http:// alternates point at redirecting or insecure URLs.', 'Use the https:// URLs in hreflang.'],

        // Structured data
        'sd_invalid' => ['error', 'structured', 'Invalid structured data', 'JSON-LD that does not parse, or has no @context or @type, is ignored by Google.', 'Validate the markup (e.g. with the Rich Results Test) and fix the syntax.'],
        'sd_missing_required' => ['error', 'structured', 'Structured data missing required properties', 'Items without the required properties are not eligible for the rich result.', 'Add the listed required properties to the markup.'],
        'sd_missing_recommended' => ['notice', 'structured', 'Structured data missing recommended properties', 'Recommended properties make the rich result more complete and more likely to show.', 'Add the listed recommended properties where the information exists on the page.', 0],
        'sd_retired' => ['notice', 'structured', 'Markup for retired rich results', 'Google no longer shows rich results for these types. The markup does no harm but brings no rich result.', 'No action needed. Keep it if other consumers use it, or remove it to simplify the page.', 0],

        // HTTPS and security
        'no_https' => ['error', 'security', 'Site is not served over HTTPS', 'HTTPS is a ranking signal and browsers mark HTTP pages as "Not secure".', 'Install a TLS certificate and redirect every HTTP URL to HTTPS with a 301.'],
        'tls_error' => ['error', 'security', 'HTTPS certificate problem', 'Browsers show a security warning and Googlebot may fail to crawl the site.', 'Renew or fix the certificate so it is valid for every host name the site uses.'],
        'http_no_redirect' => ['error', 'security', 'HTTP does not redirect to HTTPS', 'The HTTP version answers on its own, creating a duplicate, insecure copy of the site.', 'Add a server-wide 301 redirect from http:// to https://.'],
        'http_temp_redirect' => ['warning', 'security', 'HTTP to HTTPS redirect is temporary', 'A 302 for a permanent move keeps the HTTP URLs in Google longer.', 'Change the redirect to a 301 or 308.'],
        'www_both' => ['error', 'security', 'www and non-www both serve the site', 'Both host names answer 200 instead of one redirecting to the other, so the whole site exists twice.', 'Pick one host name and 301-redirect the other to it.'],
        'www_temp' => ['warning', 'security', 'www redirect is temporary', 'A temporary redirect between www and non-www keeps both versions in Google.', 'Use a 301 or 308 redirect.'],
        'home_chain' => ['notice', 'security', 'Homepage variants redirect in several hops', 'For example http://www to https://www to https://. Each hop adds delay for visitors arriving on old links.', 'Redirect every variant straight to the final homepage URL in one hop.'],
        'hsts_missing' => ['notice', 'security', 'No HSTS header', 'Strict-Transport-Security tells browsers to always use HTTPS, which protects visitors and saves a redirect.', 'Send "Strict-Transport-Security: max-age=31536000" on HTTPS responses once HTTPS works everywhere.', 0],
        'mixed_active' => ['error', 'security', 'Mixed content: scripts, styles or frames over HTTP', 'Browsers block http:// scripts, stylesheets and frames on HTTPS pages, which can break the page.', 'Load these resources over https:// or host them yourself.'],
        'mixed_passive' => ['warning', 'security', 'Mixed content: images or media over HTTP', 'Browsers upgrade or warn about http:// images and media on HTTPS pages.', 'Change the image and media URLs to https://.'],
        'mixed_form' => ['warning', 'security', 'Forms submit over HTTP', 'Form data sent to an http:// address is not encrypted and browsers warn visitors.', 'Change the form action to an https:// URL.'],
        'links_http' => ['warning', 'security', 'Internal links to HTTP URLs', 'Links to http:// versions of your pages force a redirect and can leak an insecure first request.', 'Update internal links to https://.'],
        'canonical_http' => ['warning', 'security', 'Canonical points to an HTTP URL', 'On an HTTPS site an http:// canonical names the insecure, redirecting version as preferred.', 'Use the https:// URL in the canonical.'],

        // Speed
        'ttfb_slow' => ['warning', 'performance', 'Slow server response (over 1.8 s)', 'Time to first byte over 1.8 s is "poor" by Google\'s thresholds and delays everything else on the page. Measured from the Sitelift server.', 'Add page caching, a CDN, or a faster host; check slow database queries and plugins.'],
        'ttfb_medium' => ['notice', 'performance', 'Server response over 0.8 s', 'Time to first byte above 0.8 s misses Google\'s "good" threshold. Measured from the Sitelift server.', 'Cache pages and static files, and review server-side processing time.'],
        'cwv_poor' => ['error', 'performance', 'Core Web Vitals are poor (field data)', 'Real Chrome users (CrUX, p75 over 28 days) see poor loading, responsiveness or stability. Page experience is part of ranking.', 'Fix the metrics marked poor, starting with the PageSpeed recommendations on the Speed tab.'],
        'cwv_ni' => ['warning', 'performance', 'Core Web Vitals need improvement (field data)', 'Real users see results between the good and poor thresholds for at least one Core Web Vital.', 'Work through the PageSpeed recommendations for the metric that needs improvement.'],
        'psi_low' => ['warning', 'performance', 'Low PageSpeed score (under 50)', 'Lighthouse lab tests show slow loading on this page template. Lab data is not field data, but it shows what to fix.', 'Open the Speed tab and fix the top recommendations (images, render-blocking resources, JavaScript).'],
        'psi_mid' => ['notice', 'performance', 'PageSpeed score between 50 and 89', 'The template loads at an average speed in lab tests.', 'Apply the top recommendations listed on the Speed tab.'],
        'page_weight' => ['warning', 'performance', 'Heavy pages (over 4 MB)', 'Lighthouse treats more than 4 MB of total transfer as poor; heavy pages are slow on mobile data.', 'Compress and resize images, lazy-load media and remove unused JavaScript.'],
        'page_weight_mid' => ['notice', 'performance', 'Page weight over 2.6 MB', 'Above about 2.6 MB Lighthouse starts to mark total byte weight as a problem.', 'Compress images and trim scripts and fonts.'],

        // Images
        'img_alt' => ['warning', 'images', 'Images missing alt text', 'Alt text describes the image for screen readers and Google Images. Use alt="" for decorative images.', 'Add an alt attribute to every <img>: a short description, or empty for decoration.'],
        'img_dims' => ['notice', 'images', 'Images without width and height', 'Without dimensions the browser cannot reserve space, which causes layout shift (CLS).', 'Add width and height attributes (or a CSS aspect-ratio) to images.'],
        'img_large' => ['warning', 'images', 'Images over 1 MB', 'Large image files slow down loading, especially Largest Contentful Paint on mobile.', 'Resize to the displayed size and compress (WebP or AVIF).'],
        'img_heavy' => ['notice', 'images', 'Images between 200 KB and 1 MB', 'These images could probably be smaller without visible loss.', 'Compress them and serve modern formats.'],
        'img_broken' => ['error', 'images', 'Broken images', 'Images that answer 4xx or 5xx show as broken on the page.', 'Fix the image URL or upload the missing file.'],

        // Mobile and language
        'viewport_missing' => ['warning', 'mobile', 'Viewport meta tag missing', 'Without <meta name="viewport"> phones render the page at desktop width, which fails mobile usability.', 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.'],
        'viewport_bad' => ['notice', 'mobile', 'Viewport blocks zoom or lacks device-width', 'user-scalable=no or maximum-scale=1 stops visitors zooming, and a fixed width breaks responsive layout.', 'Use content="width=device-width, initial-scale=1" without zoom limits.'],
        'lang_missing' => ['notice', 'mobile', 'lang attribute missing', 'The lang attribute tells browsers and screen readers the page language.', 'Add lang to the <html> tag, e.g. <html lang="en">.'],

        // Search Console URL Inspection
        'gsc_not_indexed' => ['warning', 'indexing', 'Indexable pages not indexed by Google', 'URL Inspection says Google has not indexed these pages even though they look indexable to the crawler.', 'Check the coverage state: improve content and internal links for "crawled, not indexed", and request indexing after fixes.'],
        'gsc_canonical' => ['warning', 'indexing', 'Google chose a different canonical', 'Google ignored the declared canonical and picked another URL, usually because of duplicates or conflicting signals.', 'Make internal links, the sitemap, redirects and the canonical all point at the same URL.'],
        'gsc_rich_errors' => ['warning', 'structured', 'Rich result issues reported by Google', 'URL Inspection found errors in the structured data Google parsed for these pages.', 'Fix the listed items and use "Validate fix" in Search Console.'],
        'gsc_fetch_error' => ['error', 'indexing', 'Google could not fetch the page', 'URL Inspection reports a fetch problem (blocked, soft 404, server or redirect error) on Google\'s last crawl.', 'Fix the reported problem and request indexing again.'],

        // Lost URLs (Wayback Machine) and domain health (audit_extra.php)
        'lost_urls' => ['warning', 'redirects', 'Archived pages now return 404 (lost URLs)', 'These URLs answered 200 when the Wayback Machine archived them but now return 404, 410 or fail without a redirect. Links and bookmarks on other websites still point at them, so those visitors and the link value are lost.', 'Add a 301 redirect from each URL to the suggested live page (or a better replacement), or restore the content if it still matters.'],
        'cert_expiring' => ['warning', 'security', 'TLS certificate expires within 21 days', 'When the certificate expires, browsers block the site with a full-page security warning and Googlebot cannot crawl it over HTTPS.', 'Renew the certificate now and check that automatic renewal (for example Let\'s Encrypt or the host\'s AutoSSL) works.'],
        'domain_expiring' => ['warning', 'security', 'Domain registration expires within 30 days', 'If the domain lapses, the website and email stop working and the name can be bought by someone else.', 'Renew the domain at the registrar or confirm that auto-renew is on with a valid payment method.'],
        'spf_missing' => ['notice', 'security', 'No valid SPF record', 'SPF tells mail servers which servers may send email for the domain. Without one, contact-form and newsletter mail is more likely to land in spam. Not a ranking factor.', 'Publish one TXT record starting with "v=spf1" that lists your mail senders, for example "v=spf1 include:_spf.google.com ~all".', 0],
        'dmarc_missing' => ['notice', 'security', 'No DMARC record', 'DMARC protects the domain from being used in phishing email and is required by Gmail and Yahoo for bulk senders. Not a ranking factor.', 'Add a TXT record at _dmarc.<domain>, starting with "v=DMARC1; p=none; rua=mailto:..." and tighten the policy later.', 0],
        'security_headers' => ['notice', 'security', 'Security headers missing on the home page', 'Headers such as Content-Security-Policy, X-Content-Type-Options and X-Frame-Options protect visitors against script injection and clickjacking. Not a ranking factor, but a trust and safety signal.', 'Add the missing headers in the server or CDN configuration (for example in .htaccess or the CDN\'s response header rules).', 0],
    ];
    return $d;
}

/* -------------------------------- hreflang -------------------------------- */

function audit_iso639_1(): array
{
    static $s = null;
    return $s ??= array_flip(explode(' ', 'aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu'));
}

function audit_iso3166(): array
{
    static $s = null;
    return $s ??= array_flip(explode(' ', 'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'));
}

/**
 * Validate a hreflang value. Returns [ok(bool), reason(string), normalised code(lower-case language, upper-case region)].
 */
function audit_hreflang_code(string $code): array
{
    $c = trim($code);
    if (strtolower($c) === 'x-default') {
        return [true, '', 'x-default'];
    }
    if ($c === '') {
        return [false, 'empty value', ''];
    }
    if (strpos($c, '_') !== false) {
        return [false, '"' . $c . '" uses an underscore; use a hyphen (' . str_replace('_', '-', $c) . ')', ''];
    }
    if (!preg_match('/^([A-Za-z]{2,3})(?:-([A-Za-z]{4}))?(?:-([A-Za-z]{2}|\d{3}))?$/', $c, $m)) {
        return [false, '"' . $c . '" is not a language-region code', ''];
    }
    $lang = strtolower($m[1]);
    $script = $m[2] ?? '';
    $region = strtoupper($m[3] ?? '');
    $langs = audit_iso639_1();
    $regions = audit_iso3166();
    if (!isset($langs[$lang])) {
        if ($region === '' && $script === '' && isset($regions[strtoupper($lang)])) {
            return [false, '"' . $c . '" is a region without a language (e.g. en-' . strtoupper($lang) . ')', ''];
        }
        return [false, '"' . $lang . '" is not an ISO 639-1 language code', ''];
    }
    if ($region !== '') {
        if ($region === 'UK') {
            return [false, '"' . $c . '" uses UK; the ISO code for the United Kingdom is GB', ''];
        }
        if (ctype_digit($region)) {
            return [false, '"' . $c . '": numeric regions (UN M.49) are not supported by Google', ''];
        }
        if (!isset($regions[$region])) {
            return [false, '"' . $region . '" is not an ISO 3166-1 alpha-2 region', ''];
        }
    }
    return [true, '', $lang . ($script !== '' ? '-' . ucfirst(strtolower($script)) : '') . ($region !== '' ? '-' . $region : '')];
}

/**
 * Validate the hreflang graph.
 * $pages: id => ['url' => string, 'state' => 'ok'|'redirect'|'error'|'noindex'|'noncanonical'|'blocked'|null (not crawled), 'lang' => ?string, 'alts' => [[code, href|null, method, relative(bool)]]]
 * $byUrl: url => id for every known URL. $https: whether the site runs on HTTPS.
 * Returns ['issues' => [issueId => [[pageId, detail]...]], 'sets' => count of pages with hreflang, 'unchecked' => count of alternates not crawled].
 */
function audit_hreflang_analyze(array $pages, array $byUrl, bool $https = true): array
{
    $iss = [];
    $add = function (string $k, int $id, string $detail) use (&$iss) {
        $iss[$k][] = [$id, $detail];
    };
    $sets = 0;
    $unchecked = 0;
    // Map each page to the set of URLs it lists (for return-link checks).
    $lists = [];
    foreach ($pages as $id => $p) {
        foreach ($p['alts'] ?? [] as $a) {
            if ($a[1] !== null && audit_hreflang_code((string) $a[0])[0]) {
                $lists[$id][$a[1]] = true; // entries with invalid codes are ignored by Google, so they are no return link
            }
        }
    }
    foreach ($pages as $id => $p) {
        $alts = $p['alts'] ?? [];
        if (!$alts || ($p['state'] ?? null) !== 'ok') {
            continue; // only indexable pages' annotations count
        }
        $sets++;
        $url = $p['url'];
        $methods = [];
        $byCode = [];
        $hasX = false;
        $self = false;
        $selfCodes = [];
        $bad = [];
        foreach ($alts as [$code, $href, $method, $relative]) {
            $methods[$method] = true;
            [$ok, $why, $norm] = audit_hreflang_code((string) $code);
            if (!$ok) {
                $bad[] = $why;
                continue;
            }
            if ($href === null) {
                $bad[] = '"' . $code . '" has an empty href';
                continue;
            }
            if ($relative) {
                $add('hreflang_relative', $id, $norm . ': ' . $href);
            }
            if ($https && str_starts_with($href, 'http://')) {
                $add('hreflang_http', $id, $norm . ': ' . $href);
            }
            if ($norm === 'x-default') {
                $hasX = true;
            }
            $byCode[$norm][$href] = true;
            if ($href === $url) {
                $self = true;
                if ($norm !== 'x-default') {
                    $selfCodes[] = $norm;
                }
                continue;
            }
            $tid = $byUrl[$href] ?? null;
            $t = $tid !== null ? ($pages[$tid] ?? null) : null;
            if ($t === null || ($t['state'] ?? null) === null) {
                $unchecked++;
                continue;
            }
            if ($t['state'] !== 'ok') {
                $label = ['redirect' => 'redirects', 'error' => 'is broken', 'noindex' => 'is noindex', 'noncanonical' => 'is canonicalised elsewhere', 'blocked' => 'is blocked by robots.txt'][$t['state']] ?? $t['state'];
                $add('hreflang_bad_target', $id, $norm . ': ' . $href . ' ' . $label);
                continue;
            }
            if (!isset($lists[$tid][$url])) {
                $add('hreflang_no_return', $id, $norm . ': ' . $href . ' does not link back');
            }
        }
        if ($bad) {
            $add('hreflang_invalid', $id, implode('; ', array_slice(array_unique($bad), 0, 4)));
        }
        foreach ($byCode as $code => $hrefs) {
            if (count($hrefs) > 1) {
                $add('hreflang_conflict', $id, $code . ' points to ' . count($hrefs) . ' URLs');
            }
        }
        if (!$self) {
            $add('hreflang_no_self', $id, count($alts) . ' alternates, none for this URL');
        }
        if (!$hasX && count($byCode) > 1) {
            $add('hreflang_no_xdefault', $id, count($byCode) . ' languages, no x-default');
        }
        if (count($methods) > 1) {
            $add('hreflang_mixed_methods', $id, implode(' + ', array_keys($methods)));
        }
        if ($selfCodes && !empty($p['lang'])) {
            $pl = strtolower(explode('-', str_replace('_', '-', (string) $p['lang']))[0]);
            $hlLangs = array_map(fn($c) => strtolower(explode('-', $c)[0]), $selfCodes);
            if (!in_array($pl, $hlLangs, true)) {
                $add('hreflang_lang_mismatch', $id, 'hreflang ' . implode(', ', array_unique($selfCodes)) . ' vs lang="' . $p['lang'] . '"');
            }
        }
    }
    return ['issues' => $iss, 'sets' => $sets, 'unchecked' => $unchecked];
}

/* ------------------------------ Duplicates ------------------------------ */

/**
 * Near-duplicate clusters by SimHash: candidates share one of four 16-bit bands (which finds every
 * pair within 3 bits), then the real distance is checked. Returns [id => [otherId, distance, clusterSize]].
 */
function audit_near_duplicates(array $hashes, int $maxDist = 3): array
{
    $parent = [];
    $find = function ($x) use (&$parent, &$find) {
        while ($parent[$x] !== $x) {
            $parent[$x] = $parent[$parent[$x]];
            $x = $parent[$x];
        }
        return $x;
    };
    foreach ($hashes as $id => $h) {
        $parent[$id] = $id;
    }
    $best = [];
    for ($band = 0; $band < 4; $band++) {
        $buckets = [];
        foreach ($hashes as $id => $h) {
            $buckets[substr($h, $band * 4, 4)][] = $id;
        }
        foreach ($buckets as $ids) {
            $n = count($ids);
            if ($n < 2) {
                continue;
            }
            for ($i = 0; $i < $n; $i++) {
                // Very large buckets (templated pages) are compared with a window to stay fast.
                $lim = min($n, $i + 1 + ($n > 400 ? 60 : $n));
                for ($j = $i + 1; $j < $lim; $j++) {
                    $a = $ids[$i];
                    $b = $ids[$j];
                    $d = audit_hamming($hashes[$a], $hashes[$b]);
                    if ($d > $maxDist) {
                        continue;
                    }
                    $ra = $find($a);
                    $rb = $find($b);
                    if ($ra !== $rb) {
                        $parent[$ra] = $rb;
                    }
                    if (!isset($best[$a]) || $d < $best[$a][1]) {
                        $best[$a] = [$b, $d];
                    }
                    if (!isset($best[$b]) || $d < $best[$b][1]) {
                        $best[$b] = [$a, $d];
                    }
                }
            }
        }
    }
    $size = [];
    foreach ($best as $id => $_) {
        $r = $find($id);
        $size[$r] = ($size[$r] ?? 0) + 1;
    }
    $out = [];
    foreach ($best as $id => [$other, $d]) {
        $out[$id] = [$other, $d, $size[$find($id)]];
    }
    return $out;
}

/* ------------------------------- Templates ------------------------------- */

/** Template key used to sample one URL per page type for PageSpeed: "/", "/{page}", "/blog/*", "/blog/*\/*". */
function audit_template_key(string $url): string
{
    $path = (string) (audit_url_parts($url)['path'] ?? '/');
    $segs = array_values(array_filter(explode('/', $path), fn($s) => $s !== ''));
    if (!$segs) {
        return '/';
    }
    if (count($segs) === 1) {
        return '/{page}';
    }
    return '/' . $segs[0] . str_repeat('/*', count($segs) - 1);
}

/* -------------------------------- Scoring -------------------------------- */

/**
 * Health score from issue instances. $issues: issueId => [[pageId | -1 (site-wide) | null (no record), url, detail]...]; $pageCount: URLs audited.
 * Page penalty = min(1, sum of weights of the distinct issues on the page); score = 100 x (1 - average penalty) - site points.
 */
function audit_score(array $issues, int $pageCount, ?string $category = null): array
{
    $defs = audit_issue_defs();
    $pen = [];
    $site = 0;
    foreach ($issues as $iid => $inst) {
        $def = $defs[$iid] ?? null;
        if (!$def || ($category !== null && $def[1] !== $category)) {
            continue;
        }
        $w = array_key_exists(5, $def) ? (float) $def[5] : AUDIT_PAGE_WEIGHT[$def[0]];
        if ($w <= 0) {
            continue;
        }
        $seen = [];
        foreach ($inst as $i) {
            if ($i[0] === null) {
                continue; // a URL without a crawl record (e.g. an uncrawled orphan): listed, not scored
            }
            $pid = (int) $i[0];
            if ($pid < 0) {
                $site += AUDIT_SITE_POINTS[$def[0]];
                break; // one site-wide deduction per issue type
            }
            if (isset($seen[$pid])) {
                continue;
            }
            $seen[$pid] = true;
            $pen[$pid] = ($pen[$pid] ?? 0) + $w;
        }
    }
    $sum = 0.0;
    foreach ($pen as $p) {
        $sum += min(1.0, $p);
    }
    $avg = $pageCount > 0 ? $sum / $pageCount : 0.0;
    $site = min(30, $site);
    $score = (int) max(0, min(100, round(100 * (1 - $avg) - $site)));
    return ['score' => $score, 'avgPenalty' => round($avg, 4), 'sitePoints' => $site, 'pagesWithPenalty' => count($pen)];
}
