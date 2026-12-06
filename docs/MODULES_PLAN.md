# Plan: Site audit, Competitor analysis, Market analysis, and reports for all modules

Research behind every threshold and data source: `docs/research/modules-research.md`.

**Principles**
- **Measure, don't guess:** every number on screen is labelled with its source:
  - **Measured:** crawl, Search Console, GA4, CrUX, PSI.
  - **Third party:** the provider is named.
  - **Estimated:** a model such as the CTR curve.
  - **AI estimate:** a range with its basis, never mixed into measured charts.
- **Free first:** paid data (SERP credits, DataForSEO) is optional and estimated before a run.
- **Built for shared hosting:** work runs in short batches (about 40 s), driven by the browser while the screen is open and by the hourly server scheduler otherwise. Results are files under `data_dir()/modules/<module>/<siteId>/`.

## Shared plumbing (done, owned by the lead)

**Modules switch**
- `src/services/modules.ts`: `isModuleEnabled(id)`; the Settings > Modules tab.
- Server side: `module_enabled($id)` and `require_module($id, $label)` in `public/api/lib/core.php`.

**Module router** (`public/api/lib/modules.php`)
- Routing: `/api/<audit|competitors|market>/<siteId>/<r2>/<r3>` → `module_route()`.
  - It checks login, the module switch and site access (`user_scope`).
  - Then it calls `<module>_route(array $me, array $site, string $r2, string $r3, string $method)`.
  - The module function must `json_out` / `json_error` itself; falling through gives 404.
- Data helpers: `module_dir`, `module_read($module,$siteId,$name,$default)`, `module_write(...)` (atomic).
- Scheduler hook:
  - `public/api/lib/cron.php` `cron_site_tasks()` already calls `audit_cron_task`, `competitors_cron_task` and `market_cron_task` when they exist and the module is on.
  - Signature: `fn(array $site, array &$b, array &$ctx): void`.
  - Use `cron_time_left($ctx)` (seconds) to stop in time.
  - Push readable lines to `$ctx['tasksRun'][]` and errors to `$ctx['errors'][]`.
  - `$b` is the per-site cron bookkeeping array (persisted).

**Speed data** (`public/api/lib/pagespeed.php`)
- `psi_run($url, 'mobile'|'desktop')`: scores, lab data and field data.
- `crux_query($originOrUrl, $formFactor = '', $history = false)`.
- `google_api_key()`: the key is in Settings > Google & Search APIs.

**SERP** (`public/api/lib/serp.php`)
- `serp_settings()` then `serp_search($cfg, $q, $country, $lang, $device)`.
- Returns `organic [[pos,url,title]]`, `paa[]`, `related[]`, `features[]` and `snippetUrl`, or `['error'=>...]`.
- `norm_host()`.
- The provider `built_in` has no live SERP: modules must say so and offer the Search Console-only parts.

**Page fetching** (`public/api/lib/sitescan.php`)
- `sitescan_get($url)` → `[status, finalUrl, body]`.
- SSRF safe: public IPs only, re-checked on every redirect, 1.5 MB cap.
- The audit crawler needs headers, redirect chains and timing, so it writes its own fetcher on the same safety rules: reuse `sitescan_public_ip()` and `CURLOPT_RESOLVE` pinning.

**Google APIs**
- `google_use_site($siteId)`, then `google_api($method, $url, $body)` → `[status, json]`.
- Also `gsc_query($siteUrl, $req)`.
- The site record has `gscSiteUrl`, `domain`, `brandTerms[]`, `timezone`, and `business` (BusinessProfile: competitors[], markets[], offerings[], keyTopics[] and more).

**Stored state the server can read with `state_read()`**
- `sitelift_websites`, `sitelift_keywords` (websiteId, keyword, currentRank, targetUrl, country, device, status).
- `sitelift_gsc_metrics` (Search Console query rows by day; check the shape in `src/types.ts` `GscQueryMetricDaily`).
- `sitelift_page_metrics`, `sitelift_search_extras`.

**Permissions**
- Reading needs site access only.
- Starting runs, spending credits and changing module settings need `user_can($me, 'sync')`, checked by the module.

**Client**
- `api(path, {method, body})` from `src/services/api.ts`.
- AI: `aiService.callModel(storage.getSettings().aiSettings, system, prompt)` from `src/services/aiService.ts`. It is only available when `aiSettings.enabled` and a key exist; show AI features as optional.
- `businessContext(website)` from `src/services/businessAi.ts`.
- `can('sync')` from `src/services/permissions.ts`.

**UI rules**
- **Brand:** colours black, `#101ec5` (primary) and `#f5d708` (accent); headings `font-heading` (Inter Tight), body Inter.
- **Cards:** white cards with `border-slate-200 rounded-2xl shadow-xs`.
- **Badges:** `whitespace-nowrap shrink-0`, placed right after the text (never `ml-auto`).
- **Text:**
  - No em dashes anywhere in UI or report text.
  - Missing values show "n/a".
  - Short, plain wording.
- **Tables:** compact. Sorting and filters where lists exceed about 20 rows. CSV export for issue lists.
- **States:** every screen handles empty, loading, running (progress), error and module-limits states.
- **Layout:** mobile-friendly.

## Module 1: Site audit (owner: audit agent)

**Files**
- Server: `public/api/lib/audit.php` (plus `audit_*.php` helpers if large).
- Client:
  - `src/components/audit/*` (replace the placeholder `AuditView.tsx`; keep the export name and the `{website}` prop);
  - `src/services/auditApi.ts`;
  - `src/services/auditReport.ts`;
  - `src/types/audit.ts`.

**Crawl**
- Start from the homepage, robots.txt `Sitemap:` lines and `/sitemap.xml` (index + children, also `.gz`).
- RFC 9309 robots parser for the user agent `SiteliftSEO` with fallback to `*`.
- Same host only, `www` and non-`www` treated as the site.
- Settings per site: max pages (default 500, up to 10,000), max depth 10, include/exclude patterns, crawl delay, respect robots.
- Queue and results in files; resumable.
- `curl_multi` with 2-4 parallel fetches, about 40 s per step.
- Records per URL:
  - status, redirect chain, final URL, content type, HTML bytes, TTFB/total time;
  - headers (X-Robots-Tag, Link canonical);
  - depth, inlinks/outlinks.

**Checks (from research A1)**
- Status codes and soft 404.
- Redirect chains, loops, temporary redirects.
- HTML > 2 MB (error) and > 500 KB (warning).
- Title: missing, duplicate, too short, pixel width.
- Meta description: missing, duplicate, short, pixel width.
- H1: missing or multiple.
- Canonical: missing, multiple, relative, non-200/redirected/noindex/blocked target, cross-domain.
- Robots: meta and header directives, noindex in sitemap, noindex blocked by robots.txt.
- hreflang: codes, self-reference, return links, x-default, targets.
- Sitemap reconciliation, both directions.
- Structured data: JSON-LD parse and a required-properties table for the main Google features; retired types shown as information.
- Mixed content.
- Links: broken internal links, internal links through redirects, orphans (sitemap or Search Console pages without inlinks), click depth > 4.
- Content: thin content, exact duplicates (hash) and near duplicates (SimHash).
- Images: missing alt, missing width/height, large images (from a HEAD Content-Length on a sample).
- Viewport meta, `lang` attribute, http → https, and the www/non-www redirect consistency.

**Speed**
- PSI mobile + desktop on a sample: the homepage plus one URL per template (group URLs by path pattern).
- Cap: N per run, set in settings (default 10).
- CrUX for the origin (current + 40-week history) and for the sampled URLs.

**Indexing**
- When Search Console is connected: URL Inspection on a prioritised sample (the research A4 order), capped (default 100 per run, hard cap 2,000 a day).
- Show coverage state, Google vs declared canonical, last crawl and rich results.

**Scoring**
- Each issue has severity (error, warning, notice), category, affected URLs, why it matters and how to fix.
- Health score = 100 minus weighted issues normalised by pages; the formula is explained in the UI.
- Keep the last 10 runs and show a comparison with the previous run (new, fixed and persisting issues).

**UI**
- Overview: score, trend, categories, top issues.
- Issues list, grouped, with an affected-URLs drawer.
- Pages table with filters.
- Page detail.
- Speed tab, Indexing tab, Settings.
- Run controls with progress; CSV export.

**Scheduler**
- Optional schedule per site: off, weekly or monthly.
- `audit_cron_task` continues a running crawl or starts a scheduled one.

**Report data**
- `auditReport.ts` exports `getAuditReportData(websiteId): Promise<AuditReportData | null>`.
- Contents: score, previous score, counts by severity and category, top 10 issues with counts, CWV summary, indexing summary, run date.

## Module 2: Competitor analysis (owner: competitors agent)

**Files**
- Server: `public/api/lib/competitors.php`.
- Client:
  - `src/components/competitors/*` (replace the placeholder);
  - `src/services/competitorsApi.ts`;
  - `src/services/competitorsReport.ts`;
  - `src/types/competitors.ts`.

**Keyword sample**
- Sources:
  - tracked keywords;
  - top non-brand Search Console queries by impressions (from stored Search Console rows; brand terms from `site.brandTerms`);
  - user-added keywords.
- Default 100, max 500.
- Country, language and device per site settings.
- Show the estimated SERP credits before a run (`ceil(depth/10)` per keyword on Serper) and require confirmation.
- Cache each SERP for 7 days.

**Competitor discovery**
- Domains in the sampled SERPs (exclude marketplaces and directories through an editable ignore list, e.g. wikipedia.org, youtube.com, amazon.*, reddit.com, quora.com, facebook.com, linkedin.com).
- Plus `business.competitors` from the project profile.
- Plus manual entries.
- The user confirms the competitor set (up to 10).

**Metrics**
- Share of voice per domain from the research B formula:
  - CTR curve editable;
  - "Calibrate from my Search Console" fits the curve from the site's own non-brand clicks/impressions by position, with a fallback to the default curve;
  - AI Overview factor applied when the SERP has `ai_overview`.
- Average position and the number of keywords in the top 3 / top 10 / top 20.
- Keyword overlap (Jaccard) matrix.
- Keyword gaps: competitor in the top 10, site not in the top 20, weighted by weight × CTR.
- Wins and losses: where the site outranks or is outranked.
- SERP features: frequency, and who owns the featured snippet.
- History: keep snapshots per run, with a share-of-voice trend.

**Competitor profiles**
- Homepage scan (title, description, headings, schema types, nav) via `sitescan_get` / `sitescan_text`.
- Sitemap page count (published pages).
- CrUX origin CWV.
- Tech stack from a small own fingerprint table (WordPress, Shopify, Wix, Webflow, Next.js, and others).
- Optional free authority: Open PageRank (key in module settings) and Ahrefs free DR (key + required attribution text "Domain Rating by Ahrefs").
- For a gap keyword: compare the competitor ranking page with the site page (word count, headings, schema, title).

**AI (optional)**
- Summarise each competitor's positioning and the content gaps from the retrieved data only.
- Labelled "AI summary".

**Without a SERP provider**
- The module explains what needs a key.
- It still offers the profile comparison of the listed competitors.

**Scheduler**
- Optional monthly refresh of the sample (credits shown in settings).

**Report data**
- `competitorsReport.ts` exports `getCompetitorsReportData(websiteId)`.
- Contents: share-of-voice table (site + competitors), change vs previous, top gaps, top wins, feature ownership, run date, sample size and the method note.

## Module 3: Market analysis (owner: market agent)

**Files**
- Server: `public/api/lib/market.php`.
- Client:
  - `src/components/market/*` (replace the placeholder);
  - `src/services/marketApi.ts`;
  - `src/services/marketReport.ts`;
  - `src/types/market.ts`.

**Demand and trend (Search Console, measured)**
- From stored Search Console daily rows (client storage `getGscQueries(siteId)` / `getGscMetrics`, or server-side through Search Console when more history is needed).
- Non-brand vs brand split (`site.brandTerms`).
- 7-day and 28-day moving averages.
- Year over year where overlap exists.
- 90 vs 90-day slope.
- Seasonality index by month, labelled provisional under 24 months.
- Demand vs performance split (impressions on stable-position queries).
- Annotations for the Sept 2025 `num=100` break and blended AI Mode data.

**Topics**
- Cluster queries into topics:
  - deterministic first: shared tokens / n-grams with stemming;
  - optionally refined and labelled by AI.
- Per topic: impressions, clicks, CTR, average position, trend and opportunity score.
- Opportunity: impressions × (CTR the curve expects at a target position − current CTR), explained.
- Intent labels: informational, commercial, transactional, navigational, by rules (question words, "buy", "price", "near me", "best", "vs") with optional AI refinement.

**Questions and expansion**
- Seed terms from `business.offerings`, `business.keyTopics` and top topics.
- Autocomplete:
  - Serper `/autocomplete` when the provider is Serper;
  - otherwise Google suggest (low volume, cached, user triggered, about 1 per second);
  - a-z and question-modifier expansion with caps.
- People also ask and related searches from `serp_search` when a SERP provider exists.
- Mark each idea as "already ranking" (in Search Console), "new" or "competitor covers" (if competitor data exists).

**Seasonality outside your own data (optional)**
- If a DataForSEO key is set in module settings: Google Ads search volume and 12-month trend for up to N keywords.
- Show the cost estimate first.
- Labelled "Third party: DataForSEO (Google Ads)".

**AI market brief (optional)**
- Built from the business profile plus the computed tables: audience segments, positioning, opportunities, risks.
- Every number must cite a source field.
- Sizing only as AI estimate ranges with their basis.
- Strict JSON as in research C, rendered with labels.

**Report data**
- `marketReport.ts` exports `getMarketReportData(websiteId)`.
- Contents: demand trend summary (non-brand impressions and the change), top growing / declining topics, seasonality peaks, top opportunities, top questions, and the AI brief (if generated, labelled).

## Reports for all modules (after the report-builder update lands)

- Add section ids `audit`, `competitors`, `market` to the builder.
- Data comes from the three `get*ReportData` functions at generation time; the snapshot is stored in the report.
- Each section is hidden when its module is off or has no data.
- Existing sections also respect module switches:
  - keywords → `keywords`;
  - AI visibility → `ai_visibility`;
  - activities → `activities`;
  - pipeline → `pipeline`;
  - pages and declining → `seo`.
- A "Research report" preset: audit + competitors + market + recommendations.

## Testing

- **PHP units:** robots.txt matcher, URL normaliser, pixel width, SimHash, hreflang graph, share-of-voice math, CTR calibration, seasonality index, clustering.
- **Local server:** the sandbox has no external DNS, so crawl tests use a local fixture site served by `php -S` (add a test-only override so the crawler may fetch 127.0.0.1; the override must be off in production and only enabled by an env var).
- **Playwright:** each screen in its states, with no console errors.
- **Checks:** `npx tsc --noEmit -p .` passes.
