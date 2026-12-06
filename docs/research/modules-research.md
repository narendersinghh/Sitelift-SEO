# Research: data sources and methods for Site audit, Competitors and Market (2026-12-06)

Target runtime: PHP 8.3 shared hosting (hourly cron, cURL, 60-120 s requests, 512 MB to 1 GB RAM).

**Tags:**
- **[DOC]**: read from Google API discovery docs or the Lighthouse 13.7 source.
- **[OFF]**: official text, seen via search.
- **[3P]**: third party only; verify before relying on it.

## Recent changes that matter
- **`num=100` (Sept 2025):** Google stopped honouring `num=100`.
  - Search Console impressions fell around 10-12 Sept 2025 (fewer bot and deep-page impressions, not lost demand).
  - Annotate that break in trend charts.
  - Serper and others may need `page=2` for results 11-20. That costs 1 credit per 10 results, 2 for 11-100.
- **Googlebot fetch limit (Feb 2026):** Googlebot for Search reads only the first **2 MB** of HTML (headers included). Content beyond that is truncated. PDFs: 64 MB.
- **Retired:**
  - Mobile-Friendly Test, its API, and the Mobile Usability report (Dec 2023). URL Inspection's `mobileUsabilityResult` is deprecated.
  - FAQ rich results (2026, verify).
  - HowTo (2023).
  - 7 more types in 2025: Book Actions, Course Info, ClaimReview, Estimated Salary, Learning Video, Special Announcement, Vehicle Listing.
- **Google Trends API:** official API is alpha and invite only. Unofficial endpoints rescale 0-100 on every request and are often answered with 429 from shared IPs.
- **Google Ads Keyword Planner via API:** needs Basic access (Explorer cannot). Since Sept 2026 the access level is tied to the Cloud project.
- **Search Console:**
  - AI Mode and AI Overviews impressions are blended into Performance.
  - A separate Generative AI report exists from June 2026 (data from 18 May 2026).
  - Anonymised queries make the sum of query rows smaller than the totals.

## A. Site audit

### A1. Checks and thresholds

**Status codes**
- 200 for indexable pages.
- Flag 3xx, 4xx and 5xx.
- Soft 404: a 200 response with "not found" text or a tiny body.

**Redirects**
- Googlebot follows up to 10 hops.
- Warn at 2 or more hops; error at 5 or more, or a loop.
- Flag 302/307 used for permanent moves.

**HTML size**
- Error above 2 MB (Googlebot truncates).
- Warn above about 500 KB.

**Page weight (Lighthouse total-byte-weight)** [DOC]
- Scoring curve: p10 2,667 KiB, median 4,000 KiB.
- Good under 1.6 MB, warn over 2.6 MB, poor over 4 MB.

**Core Web Vitals (field data, p75)**
- LCP: good ≤ 2.5 s, poor > 4 s.
- INP: good ≤ 200 ms, poor > 500 ms.
- CLS: good ≤ 0.1, poor > 0.25.
- TTFB: good ≤ 0.8 s, poor > 1.8 s.
- FID is retired.
- Lab LCP scoring [DOC]: mobile p10 2,500 / median 4,000 ms; desktop 1,200 / 2,400 ms.

**Title**
- No official limit; titles are truncated by pixel width.
- Desktop about 580-600 px (about 50-60 characters) [3P].
- Flag: missing, duplicate, under 10 characters, over 600 px.
- Measure pixels with a per-character width table (Arial 20px for titles).

**Meta description**
- No official limit.
- Desktop about 920 px (about 150-160 characters), mobile about 680 px [3P].
- Flag: missing, duplicate, under about 70 characters.
- `nosnippet` / `max-snippet` control the snippet.

**Canonical**
- Exactly one, absolute, in `<head>` or a `Link` header.
- Target must be 200, indexable, not redirected and not blocked.
- Sitemap, hreflang and internal links should agree with it.
- Compare with URL Inspection `googleCanonical` vs `userCanonical`.

**Robots**
- Sources: meta `robots`, meta `googlebot`, `X-Robots-Tag` header (the only option for PDFs and images).
- Directives: noindex, nofollow, none, nosnippet, max-snippet, max-image-preview, max-video-preview, noimageindex, notranslate, unavailable_after, indexifembedded.
- Flag noindex on sitemap URLs or canonical targets.
- Flag noindex on a URL blocked by robots.txt: Google can't see it.
- `noindex` in robots.txt is not supported.

**hreflang**
- Value: ISO 639-1 language, optionally with an ISO 3166-1 alpha-2 region. A region alone is invalid.
- Self-reference plus return links are required (a missing return link means the pair may be ignored).
- `x-default` for the fallback.
- Absolute URLs pointing at canonical 200 indexable pages.
- Use one method per set.
- Search Console's International Targeting report is gone, so the crawler must validate the graph itself.

**Sitemaps**
- Maximum 50,000 URLs or 50 MB uncompressed per file. An index lists up to 50,000 sitemaps.
- `lastmod` must be W3C datetime and is used only if accurate. `priority` and `changefreq` are ignored.
- Reconcile both ways:
  - sitemap URLs that are non-200, noindex, non-canonical or blocked;
  - indexable crawled pages missing from the sitemap.

**Structured data**
- No public Rich Results Test API, so validate locally:
  - parse JSON-LD (and microdata);
  - check the JSON is valid and has `@context` and `@type`;
  - check required and recommended properties per Google feature from a rules table.
- URL Inspection `richResultsResult` gives Google's own view for indexed URLs.
- Show retired types as information only.

**Mixed content**
- On HTTPS pages, `http://` scripts, iframes, CSS and XHR are blocked: error.
- `http://` images and media are upgraded or warned: warning.
- Also flag `http://` canonical and hreflang URLs.

**Other checks**
- Broken internal links.
- Internal links that go through a redirect.
- Orphan pages (in the sitemap or Search Console but not linked).
- Click depth over 3-4.
- Missing or multiple H1.
- Thin content (word count).
- Duplicate content (hash or SimHash).
- Image `alt`, image size, missing width/height.
- Viewport meta.
- Mobile checks come from Lighthouse; no other API exists.

### A2. PageSpeed Insights v5 [DOC]
- **Request:** `GET https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?url=&strategy=mobile|desktop&category=PERFORMANCE&category=ACCESSIBILITY&category=BEST_PRACTICES&category=SEO&key=`
  - Desktop is the default, so always pass `strategy=mobile`.
  - Without a `category`, only Performance runs.
- **Response:**
  - `loadingExperience`: URL field data; may carry `origin_fallback`.
  - `originLoadingExperience`: origin field data.
  - `lighthouseResult`: lab data.
  - `id`: the final URL.
  - Field metrics: `LARGEST_CONTENTFUL_PAINT_MS`, `INTERACTION_TO_NEXT_PAINT`, `CUMULATIVE_LAYOUT_SHIFT_SCORE` (x100), `FIRST_CONTENTFUL_PAINT_MS`, `EXPERIMENTAL_TIME_TO_FIRST_BYTE`.
  - Lighthouse 13 renamed many audits to "insights", so read audit ids defensively.
- **Quota:** 25,000 a day per project with a key; the per-minute limit is unclear.
  - Without a key, the shared pool often returns 429. Treat a key as required.
- **Speed:** 10-40 s per call. Run 1-3 per request or cron tick, and sample one URL per template.
- Implemented in `public/api/lib/pagespeed.php` (`psi_run`).

### A3. CrUX API [DOC]
- **Endpoints:**
  - `POST https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=`
  - `POST https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord?key=`
- **Request body:**
  - `origin` or `url`;
  - `formFactor` PHONE, DESKTOP or TABLET (omit for all);
  - `metrics[]`.
- **History:** `collectionPeriodCount` 1-40 weekly points, each a 28-day window, updated Mondays.
- **Metrics:** `largest_contentful_paint`, `interaction_to_next_paint`, `cumulative_layout_shift`, `first_contentful_paint`, `experimental_time_to_first_byte`, `round_trip_time`, `navigation_types`, `form_factors`.
- **Not enough traffic:** answers 404. Fall back from URL to origin to "no field data".
- Works for any public site, competitors included.
- Free with a key (150 queries per minute, [3P]).
- Implemented in `pagespeed.php` (`crux_query`).

### A4. Search Console URL Inspection [DOC]
- **Request:** `POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect` with `{inspectionUrl, siteUrl, languageCode}`. The `webmasters.readonly` scope works.
- **Quota:** 2,000 a day and 600 a minute per property.
- **`indexStatusResult` fields:**
  - `verdict`: PASS, PARTIAL, FAIL, NEUTRAL;
  - `coverageState`;
  - `robotsTxtState`;
  - `indexingState`: ALLOWED or BLOCKED_BY_META_TAG / HTTP_HEADER / ROBOTS_TXT;
  - `pageFetchState`: SUCCESSFUL, SOFT_404, NOT_FOUND, SERVER_ERROR, REDIRECT_ERROR and others;
  - `lastCrawlTime`, `crawledAs`;
  - `googleCanonical`, `userCanonical`;
  - `sitemap[]`, `referringUrls[]`.
- **Also returned:** `richResultsResult` (`verdict`, `detectedItems[]` with issues).
- **How to spend the quota:** top landing pages, sitemap URLs with no impressions, and canonical mismatches.
- **Calling it:** server side, `google_use_site($siteId)` then `google_api('POST', ...)`.

### A5. Polite crawling (RFC 9309)

**robots.txt**
- Follow up to 5 redirects.
- 4xx: no restrictions.
- 5xx or a network error: disallow all, then retry later.
- Parse at least 500 KiB. Cache for 24 h or less.
- Pick the user-agent group case-insensitively, falling back to `*`.
- The longest match wins; on a tie, Allow wins.
- Support the `*` and `$` wildcards.
- Honour `crawl-delay` if present.

**Crawler identity and pace**
- Own user agent, e.g. `Mozilla/5.0 (compatible; SiteliftSEO/2.0; +https://<host>/)`. Never pose as Googlebot.
- About 1 request a second for your own site, 2-4 parallel with `curl_multi`.
- Competitor sites: 1 request every 2-5 s.
- Honour `Retry-After` on 429/503 and back off. Stop after N consecutive 5xx.

**Batching on shared hosting**
- Each request or cron tick gets about 45 s.
- 10 s timeout per URL. Abort a body at 2 MB.
- Parse with DOMDocument.
- Default max 500 pages, configurable to 10,000; depth 10.
- Normalise URLs. Cap query-string variants per path.
- No JavaScript rendering: rely on PSI for rendered checks.

## B. Competitor analysis

**Rankings**
- A SERP API gives exact positions for one location, language and device, with about ±1-2 positions of noise.
- Sample 100-500 keywords: Search Console queries, tracked keywords, seeds and autocomplete.

**Share of voice**
- Formula: `SoV(d) = Σ_k w_k·CTR(pos_{d,k})·feat_k / Σ_k w_k·Σ_{p≤N} CTR(p)`.
  - `w_k` = volume if known, else Search Console impressions, else 1.
  - Use each domain's best position per keyword.
  - `feat_k` ≈ 0.5-0.6 when an AI Overview is present.
- Present it as relative visibility within the sample, not as traffic.

**CTR curve** (configurable; AWR shape)

| Position | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
|---|---|---|---|---|---|---|---|---|---|---|
| CTR | .20 | .10 | .065 | .045 | .032 | .024 | .018 | .014 | .011 | .006 |

- Positions 11-20: about .002-.005.
- Supporting studies:
  - AI Overview cuts CTR by 58% at position 1, 50.8% at 2, 46.4% at 3 (Ahrefs, Dec 2025).
  - SE Ranking: non-brand position 1 median 9.0% in 2026.
- **Best:** calibrate from the site's own Search Console data (non-brand clicks ÷ impressions by rounded position, then smoothed).

**Overlap and gaps**
- Overlap: Jaccard of each domain's top-N keyword sets.
- Gap: a competitor is in the top 10 and the site is not in the top 20. Weight by volume × CTR. Cluster by ranking URL or topic.
- Both cover the sampled keywords only.

**SERP features (Serper)**
- Fields: `answerBox`, `knowledgeGraph`, `peopleAlsoAsk[]`, `relatedSearches[]`, `topStories`, `images`, `videos`, `places`, `organic[]` with sitelinks.
- DataForSEO also returns `ai_overview`.
- `serp_search()` already returns `paa`, `related`, `features` and `snippetUrl`.

**Serper.dev**
- `POST https://google.serper.dev/{search|autocomplete|places|news|...}` with header `X-API-KEY`.
- Parameters: `q`, `gl`, `hl`, `location`, `num`, `page`, `tbs`.
- Pricing [3P]:
  - 2,500 free;
  - $50 for 50k credits, about $0.30 per 1k at volume;
  - credits expire after 6 months.

**Cheap ways to size a competitor**
- **Page count:** robots.txt `Sitemap:` → count `<loc>` (pages published, not indexed).
- **Speed:** CrUX and PSI.
- **Tech stack:** regex fingerprints (webappanalyzer ruleset is GPL-3.0; write a small own table instead).
- **Ahrefs free Domain Rating:**
  - `POST https://api.ahrefs.com/v3/public/domain-rating-free`, up to 1,000 targets per call, free key;
  - attribution link "Domain Rating by Ahrefs" required.
- **Open PageRank** (now Keywords Everywhere):
  - `POST https://openpagerank.keywordseverywhere.com/v1/domains/bulk`, Bearer key, up to 100 per call;
  - 30k a month free.
- **Moz / Majestic:** paid only.

**DataForSEO (optional paid)**
- **Account:** pay as you go, $50 minimum.
- **SERP:** $0.0006 per SERP (standard).
- **Google Ads search volume:** up to 1,000 keywords per task, about $0.06-0.09.
- **Labs:** `ranked_keywords`, `competitors_domain`, `domain_intersection`, `keyword_ideas`. $0.012 per task + $0.00012 per item.
- **Backlinks:** about $0.02 per request + $0.00003 per row.

## C. Market analysis

**Volumes**
- Keyword Planner needs Basic Ads API access per user; rounded and close-variant merged. Advanced connector only.
- DataForSEO is the practical paid route.
- No free option gives reliable absolute volume:
  - Search Console impressions for top 1-5 positions are a lower bound;
  - Bing Webmaster `GetKeywordStats` (REST) gives free Bing impressions;
  - Trends is relative only.

**Trends**
- Official API: alpha, invite only. Build behind a flag.
- Unofficial: fragile, 429 errors. Paid alternatives: SerpApi and DataForSEO trends.

**Autocomplete and questions**
- `https://suggestqueries.google.com/complete/search?client=firefox&q=&hl=&gl=` returns JSON.
  - Undocumented; use only for low volume, about 1 a second, cached, user triggered.
- Serper `/autocomplete` (`{q, gl, hl}` → `suggestions[].value`) is the compliant choice when a Serper key exists.
- **Question pipeline:**
  1. Seed terms + question modifiers + a-z suffixes, through autocomplete.
  2. People also ask and related searches.
  3. Search Console queries with question words.
  4. Dedupe.
  5. AI clustering.

**Seasonality from 16 months of Search Console**
- **Query:** `searchAnalytics.query` with `dimensions=[date]`, rows up to 25,000, paged with `startRow`. 2-3 day lag. Store daily totals so history grows past 16 months.
- **Year over year:** same period last year; at most 4 overlapping months. Align by weekday (364 days).
- **Smoothing:** a 7-day moving average removes weekday swings; a centred 28/30-day average shows the trend. Compare the slope of the last 90 days with the previous 90.
- **Seasonality index:** month mean ÷ overall mean, or ratio to moving average. Provisional under 24 months.
- **Demand vs performance:** impressions on queries with stable position (|Δpos| < 1) show demand; CTR and position changes show performance.
- **Brand terms:** strip them with the project's brand terms.
- **Measurement breaks to annotate:** Sept 2025 `num=100`, AI Mode blending, anonymised queries.

**AI**
- **Reliable when given data:** clustering, intent and topic labels, summarising SERPs and pages, personas, explaining computed metrics, suggesting seeds (then validated).
- **Not reliable:** absolute volumes, TAM/SAM, competitor traffic or revenue, backlink counts, facts after the model cutoff.
- **Rules:**
  - Ground the model in the retrieved rows.
  - Require a source field for each number, and null instead of guessing.
  - Label every number as one of:
    - Measured (Search Console, GA4, CrUX, crawl);
    - Third party (provider named);
    - Estimated (share of voice, CTR-model clicks);
    - AI estimate (range with basis and confidence, never mixed into measured charts).
  - Strict JSON output: `{value, unit, low, high, basis[], source_ids[], confidence, type}`.

## D. Caveats to show users
- Volumes are rounded, and free volumes are proxies.
- Share of voice and clicks come from a CTR model. AI Overviews cut position-1 CTR by 35-58%.
- Overlap and gaps cover only the sampled keywords.
- A SERP is one location and device at one moment.
- Search Console is anonymised, keeps 16 months, has the Sept 2025 break, and blends AI Mode.
- Lab data is not field data. CrUX covers Chrome users only, over 28 days, and low-traffic pages have none.
- Authority scores (DR, OPR) are third-party link models, not Google signals.
- The crawler does not run JavaScript, and big sites take several runs.
- Structured-data checks are local; only URL Inspection reflects Google.
- AI output is labelled "AI estimate", given as a range with its basis.
