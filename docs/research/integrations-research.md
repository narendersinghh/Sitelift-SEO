# Research: free data integrations (2026-12-06)

Goal: raise the accuracy of Site audit, Competitor analysis, Market analysis, Keyword tracking, AI & search visibility and Reports. The research modules must also work for **any website**, where there is no Search Console for that site.

Runtime limits: PHP 8.3 on Hostinger shared hosting, cURL only, hourly cron, no daemons. All outbound calls leave from a **shared datacenter IP**.

Read with `docs/research/modules-research.md`. Facts already recorded there are not repeated here: the PSI and CrUX shapes, Serper, DataForSEO, the Ahrefs free DR, and the `num=100` change.

**Already built, so not researched again:**
- PSI and CrUX, including the 40-week history (`crux_query(..., true)`).
- Google suggest.
- Open PageRank (`cmp_*` in `competitors_fetch.php`).
- Ahrefs free DR.
- DataForSEO volumes.

**How facts were verified.** This session could not open pages directly: the sandbox blocks every host except web search. Every fact therefore comes from search-result excerpts of the cited pages. Each fact carries one of these tags:
- **[OFF]**: an official page (Google, Microsoft, Cloudflare, Wikimedia and so on), seen through search excerpts.
- **[3P]**: third-party blogs, forums or client libraries only.
- **[KNOW]**: from prior knowledge, not re-verified this session. Test before relying on it.

Before shipping, an engineer should confirm the request and response shapes with one real call each.

---

## 1. Summary

| Integration | Module(s) | Setup for the user | Limits | Recommendation |
|---|---|---|---|---|
| Google Ads API, Keyword Planner (`generateKeywordIdeas`, `generateKeywordHistoricalMetrics`) | Market, Competitors, Keyword tracking | **Hard.** Needs an Ads account, a Cloud project with **Basic** access (apply; may need brand verification) and OAuth with the `adwords` scope. No developer token since 9 Sep 2026. | 1-2 req/s per customer ID for planning; Basic 15,000 ops/day | **BUILD-OPTIONAL** (advanced connector). The only free source of real Google volumes. |
| Bing Webmaster API, keyword stats (`GetKeywordStats`, `GetRelatedKeywords`, `GetKeyword`) | Market, Keyword tracking, Competitors | Easy: a Bing Webmaster account and an API key. A site in the account may be required (sources conflict). | Not published | **BUILD-OPTIONAL**. Free absolute (Bing) impressions with weekly history for any keyword. |
| Bing Webmaster API, site stats (`GetQueryStats`, `GetRankAndTrafficStats`) | Keyword tracking, Reports (connected sites) | Same key; the site must be verified in Bing | Not published | **BUILD-OPTIONAL**. Adds Bing clicks and impressions next to Search Console. |
| Google Trends, official API (alpha) | Market | Apply to the alpha. Still **invite-only** in late 2026. | Not published | **BUILD-OPTIONAL behind a flag**, only for users with alpha access |
| Google Trends, unofficial web endpoints (`explore`, `widgetdata/multiline`, `relatedsearches`) | Market | none | 429 from datacenter IPs | **SKIP** (blocked from shared hosting, ToS risk) |
| Google Trends, embed widget (runs in the browser) | Market | none | Runs on the user's own IP | **BUILD** (display only; data cannot be read by the app) |
| Google Trends, "Trending now" RSS | Market | none | 10 items per country, current snapshot only | **BUILD** (low value; small cached widget) |
| Wayback Machine CDX and availability API | Site audit, Competitors | none | About 24 req/min hard limit [3P] | **BUILD** |
| RDAP (domain age and expiry) | Competitors, Site audit | none | Varies by registry | **BUILD** |
| Tranco list (popularity rank) | Competitors | none | API 1 query/s; daily list download | **BUILD** |
| Cloudflare Radar domain rank | Competitors | Free Cloudflare token | 1,200 calls per 5 min | **SKIP for now** (adds little over Tranco; licence may be non-commercial [KNOW]) |
| Cloudflare URL Scanner (technologies, agent readiness) | Competitors, AI visibility | Free Cloudflare token and account id | Free: 5,000 **public** scans/month, 1 per 10 s | **BUILD-OPTIONAL** (scans are public) |
| Wikipedia Pageviews API | Market | none (needs a User-Agent with contact details) | 200 req/min with a compliant User-Agent | **BUILD** |
| Wikidata `wbsearchentities` and EntityData | AI visibility, Competitors | none | Same Wikimedia limits | **BUILD** |
| Google Knowledge Graph Search API (legacy) | AI visibility | Existing Google API key; enable the API | 100,000 reads/day [OFF] | **BUILD-OPTIONAL** (legacy; may be retired) |
| DNS over HTTPS (Google `dns.google/resolve`, Cloudflare) | Site audit, Competitors | none | Generous; not published | **BUILD** |
| Google Web Risk Lookup (`uris:search`) | Site audit | Existing Google key; enable the API and billing | Free up to 100,000 calls/month | **BUILD-OPTIONAL** |
| Google Safe Browsing v4/v5 | Site audit | key | Free but **non-commercial only** | **SKIP** (use Web Risk) |
| Extra autocomplete sources (YouTube, Bing, DuckDuckGo, Amazon) | Market | none | Undocumented; low volume only | **BUILD** (user-triggered, cached, like Google suggest) |
| Stack Exchange API 2.3 | Market (questions) | Free key from stackapps.com (effectively needed) | 10,000/day with a key; 300/day without, per IP | **BUILD-OPTIONAL** (technical niches) |
| Reddit Data API | Market | OAuth app plus **manual approval** | 100 QPM per client | **SKIP** (approval; commercial use needs written consent) |
| Common Crawl index (is the site in CC) | AI visibility | none | Heavily rate-limited | **BUILD** (one cached call per domain per crawl) |
| schema.org vocabulary file (local validation) | Site audit | none | One download a month | **BUILD** |
| IndexNow | Site audit (connected sites) | A key file on the client's site | 10,000 URLs per POST | **BUILD-OPTIONAL** |
| Google Cloud Natural Language API | Market, Site audit | Key plus billing | Free tier (size not verified) | **SKIP** (AI already covers it; adds billing setup) |
| Moz API free | Competitors | key | **50 rows/month** | **SKIP** |
| W3C Nu HTML Checker (public instance) | Site audit | none | Undisclosed throttling; automation discouraged | **SKIP** |
| crt.sh | Site audit | none | 5 req/min/IP, frequent 502s | **SKIP** |
| Mozilla HTTP Observatory API v2 | Site audit | none | About 1 scan/host/min [3P] | **SKIP** (compute headers locally) |
| Qualys SSL Labs API v4 | Site audit | Registration | Commercial use not allowed without permission | **SKIP** |
| Brave Search API | Competitors / SERP | Card required | Free tier dropped in 2026 [3P] | **SKIP** |
| Google Custom Search JSON API | SERP | key | Closed; retired 1 Jan 2027 [3P] | **SKIP** |
| Open PageRank / Ahrefs free DR / CrUX History | Competitors | (built) | OPR free: 30,000 domains/month, 60/min [OFF] | Already built: reuse |

---

## 2. Google Trends

### 2.1 Official Google Trends API (alpha)

**Status** [OFF]
- Announced 24 July 2025 as an **alpha** with "rolling" access for a limited group.
- The application page still reads "Get early access to the Google Trends API alpha".
- No general-availability announcement was found up to Dec 2026. A third party (Oct 2026) also says it is still invite-only.
- Sources: https://developers.google.com/search/blog/2025/07/trends-api and https://developers.google.com/search/apis/trends

**Data** [OFF]
- **Consistently scaled** values, so they are not re-normalised to 0-100 on every request. New periods can be appended to a stored series.
- Rolling window of about 5 years (1,800 days).
- Aggregation by day, week, month or year.
- Region and sub-region breakdowns by ISO 3166-2.
- "Trending now" is **not** included.

**Endpoints** [3P, conflicting; Google publishes no public reference]
- One tester describes `POST …/v1alpha/…:fetchTimeSeries`. It returns a long-running operation `name`, which is polled at `https://searchtrends.googleapis.com/v1alpha/operations/...`. Source: https://willmanntobias.medium.com/some-first-discoveries-testing-google-trends-api-v1alpha-7580a31cef01
- Others cite `trends.googleapis.com/v1alpha/trends:query`.
- The reported OAuth scope is `https://www.googleapis.com/auth/searchtrends`, on a Cloud project accepted into the alpha with the API enabled.

**Implementation**
- Build only a thin adapter behind a feature flag "Google Trends API (alpha)".
- It uses the user's Google OAuth (the app already has the OAuth refresh-token flow) plus the extra scope.
- Use whatever endpoint the user's alpha documentation gives; do not hard-code a guessed path.
- Store series per keyword and geo, and append new points.

**Recommendation:** BUILD-OPTIONAL behind a flag. Most users cannot get access.

### 2.2 Unofficial web endpoints

**Endpoints**
- `https://trends.google.com/trends/api/explore`: returns widget tokens.
- Then `…/api/widgetdata/multiline` (interest over time) and `…/api/widgetdata/relatedsearches` (related queries and topics).
- Responses start with the anti-XSSI prefix `)]}'`.

**Status in 2026** [3P]
- pytrends was archived on 17 Apr 2025.
- Several 2026 write-ups say the `widgetdata` calls answer **429 to datacenter ranges** (AWS, GCP, Azure).
- They need an `NID` cookie, and the token and cookie are bound to the requesting IP.
- Sleeping on the same IP "rarely helps". The working fix reported everywhere is residential or sticky proxies.
- Sources:
  - https://dev.to/heyitsgautham/pytrends-is-archived-and-throws-429s-what-still-works-for-google-trends-data-in-2026-1c0n
  - https://github.com/dariomory/trendflow-js

**Other problems**
- Values are re-scaled 0-100 on every request, so they cannot be stitched across requests without overlap anchoring.
- The endpoints are not licensed for automated use.

**Recommendation:** **SKIP** server-side. A Hostinger IP will mostly get 429s, and adding proxies is out of scope.

### 2.3 Embed widget (realistic way to show Trends)

**What it is** [OFF help page, 3P details]
- Trends offers an official "Embed" code for Explore charts.
- It loads `https://ssl.gstatic.com/trends_nrtr/<build>/embed_loader.js`, then calls `trends.embed.renderExploreWidget("TIMESERIES", {comparisonItem:[{keyword, geo, time}], category:0, property:""}, {exploreQuery:"q=…&geo=…&date=…", guestPath:"https://trends.google.com:443/trends/embed/"})`.
- It renders an iframe in the **user's browser**, so the server IP is never involved.
- Sources: https://support.google.com/trends/answer/4365538 and https://damieng.com/blog/2021/07/01/google-trends-in-vue

**Limits**
- The data is not readable by the app (cross-origin iframe), so it cannot feed scores or reports.
- The default snippet uses `document.write`. In React, inject the loader once and call `renderExploreWidget(type, cfg, opts, containerElement)`; the 4th argument renders into an element [KNOW].
- The loader build number changes over time. Update the CSP for `ssl.gstatic.com` and `trends.google.com`.

**Recommendation:** **BUILD**. In Market > Trends tab, show "Interest over time" and "Related queries" widgets for up to 5 seed terms, plus a link "Open in Google Trends". Label it "Google Trends (relative, 0-100)".

### 2.4 "Trending now" RSS

**Request**
- `GET https://trends.google.com/trending/rss?geo=US`
- Google's help page lists "RSS feed" as an export of the Trending now page, without the URL.
- The URL pattern is community-verified [3P].

**Response**
- Each `<item>` has `title`, `pubDate`, `ht:approx_traffic` (a floor, for example "200+"), and `ht:news_item` children (title, url, source).
- 10 items per geo. It is a snapshot with no history.
- Sources: https://support.google.com/trends/answer/3076011 and https://apify.com/automatron/google-trends-now-feed

**Recommendation:** **BUILD**, low priority.
- Cron fetches it once a day per market country.
- Market shows "Trending now in <country>", highlighting items that match the project's `keyTopics` or offerings.
- Mostly news and entertainment, so expect few matches.

---

## 3. Google Keyword Planner via the Google Ads API

### 3.1 Access model (changed Sept 2026)

**Developer tokens are gone** [OFF]
- **Developer tokens were sunset on 9 Sep 2026.**
- Access levels now belong to the **Google Cloud project**. Existing levels were migrated based on API activity in the prior 90 days.
- The `developer-token` header is optional and ignored. Third parties expect future versions to reject it, so **do not send it**.
- Sources:
  - https://developers.google.com/google-ads/api/docs/api-policy/developer-token
  - https://developers.google.com/google-ads/api/docs/api-policy/access-levels

**Access levels**

| Level | What it allows |
|---|---|
| Test | Test accounts only. New projects start here. |
| Explorer | Production accounts, 2,880 ops/day. **Planning services (KeywordPlanIdeaService) are blocked.** |
| Basic | 15,000 ops/day. Includes the permissible use "Researching keywords and recommendations". |
| Standard | Unlimited for most services |

**Getting Basic**
- Apply on the **Google Ads API Overview page in Cloud Console** ("Upgrade access level" > "Apply for access") [OFF].
- Third parties say brand verification of the Cloud project is now a prerequisite [3P].
- Google acknowledged application backlogs in Feb 2026 [3P]: https://ppc.land/google-faces-developer-token-application-backlog-as-new-api-tier-debuts/

**Test accounts**
- Keyword idea services historically return **dummy data** on test accounts (Ads API team, older threads about the legacy service). Not re-confirmed for KeywordPlanIdeaService [3P].
- Test access is useless for real volumes.

**Accounts with no ad spend**
- A Google Ads account with no campaigns can call the API once the project has Basic access.
- Volumes are **rounded buckets** (for example 1,300, 12,100, 40,500) with close variants merged. Google's own sample shows `"avgMonthlySearches": "12100"`.
- The Keyword Planner **UI** shows ranges to low or no-spend accounts.
- **Not verified:** whether the API also degrades to ranges for no-spend accounts. Sources disagree and Google does not document it. Test with the user's account and label values "Google Ads (rounded)".

**Authentication**
- OAuth 2.0 user flow with scope `https://www.googleapis.com/auth/adwords`, signed in by a Google user who can access the Ads account.
- A service-account flow without Workspace exists since Nov 2024 (add the service account email as a user in Google Ads) [OFF blog; forum reports of pending invitations]: https://developers.google.com/ads/blog/posts/2024/11/improved-support-for-service-accounts
- Send `login-customer-id` (10 digits, no hyphens) only when the call goes through a manager (MCC) account [OFF]: https://developers.google.com/google-ads/api/rest/auth

**Versions**
- The current major is **v26** (14 Oct 2026); latest minor is v26.2 (11 Nov 2026). Use path `/v26/` [OFF release notes].
- v22 sunset on 7 Oct 2026.
- From v26 Google ships about two releases a month, and minor versions sunset with their major. Keep the version in one constant.
- Sources: https://developers.google.com/google-ads/api/docs/release-notes and https://developers.google.com/ads/blog/posts/2026/10/google-ads-api-release-and-sunset

### 3.2 `generateKeywordIdeas`

**Request** [OFF path and fields; JSON names follow the proto in camelCase]

```
POST https://googleads.googleapis.com/v26/customers/{CUSTOMER_ID}:generateKeywordIdeas
Authorization: Bearer <access_token>
Content-Type: application/json
login-customer-id: <MCC id>        (only via manager)

{
  "language": "languageConstants/1000",            // English; omit = all languages
  "geoTargetConstants": ["geoTargetConstants/2840"],// US; max 10; empty = all
  "keywordPlanNetwork": "GOOGLE_SEARCH",            // or GOOGLE_SEARCH_AND_PARTNERS (default)
  "includeAdultKeywords": false,
  "pageSize": 1000,
  "historicalMetricsOptions": {
    "yearMonthRange": {"start": {"year": 2025, "month": "DECEMBER"}, "end": {"year": 2026, "month": "NOVEMBER"}},
    "includeAverageCpc": true
  },
  // exactly ONE seed:
  "keywordSeed": {"keywords": ["seo agency"]}                // 1-20 keywords
  // "urlSeed": {"url": "https://example.com/page"}
  // "keywordAndUrlSeed": {"url": "...", "keywords": ["..."]}
  // "siteSeed": {"site": "competitor.com"}                   // up to 250,000 ideas
}
```

**Response** [KNOW field names; int64 values arrive as strings in REST JSON]

```
{"results":[{"text":"seo agency near me",
  "keywordIdeaMetrics":{"competition":"HIGH","competitionIndex":"87",
    "avgMonthlySearches":"2900",
    "monthlySearchVolumes":[{"year":"2026","month":"NOVEMBER","monthlySearches":"2400"}, …],
    "lowTopOfPageBidMicros":"2140000","highTopOfPageBidMicros":"9870000","averageCpcMicros":"…"},
  "closeVariants":[…]}],
 "nextPageToken":"…","totalSize":"…"}
```

- Always follow `nextPageToken`.
- `siteSeed` and `urlSeed` work for **any website**, competitors included. This is the main "any website" gain.
- Source: https://developers.google.com/google-ads/api/docs/keyword-planning/generate-keyword-ideas

### 3.3 `generateKeywordHistoricalMetrics`

**Request**

```
POST https://googleads.googleapis.com/v26/customers/{CUSTOMER_ID}:generateKeywordHistoricalMetrics
{"keywords":["seo agency","seo services"], "language":"languageConstants/1000",
 "geoTargetConstants":["geoTargetConstants/2840"], "keywordPlanNetwork":"GOOGLE_SEARCH",
 "historicalMetricsOptions":{"includeAverageCpc":true}}
```

**Response**
- `results[]` with `{text, closeVariants[], keywordMetrics{…same metrics as above}}`.
- Close variants share one metric row, so de-duplicate.
- The batch limit is commonly cited as 10,000 keywords per request [KNOW; not confirmed this session]. `CollectionSizeError` signals overflow [OFF].
- Up to 4 years of monthly history is available [3P forum]. Data refreshes monthly, so cache for 30 days.
- Source: https://developers.google.com/google-ads/api/docs/keyword-planning/generate-historical-metrics

**Lookups**
- Geo ids come from the geotargets CSV that Google publishes [KNOW] or from `POST /v26/geoTargetConstants:suggest`.
- Language ids: 1000 is English. Get the full list with a GoogleAdsService search `SELECT language_constant.id, language_constant.code FROM language_constant` [KNOW].

### 3.4 Rate limits

**Documented limits** [OFF quotas page]
- "Planning Service requests: 1 QPS".
- The keyword methods are capped at **2 requests/s per customer ID**.
- Over the limit gives `RESOURCE_EXHAUSTED` (429), sometimes with `retryDelay`.

**Implementation**
- Serialise the calls with one lock per customer ID, about 1 request per second.
- One historical-metrics call per 1,000-10,000 keywords is cheap.
- Source: https://developers.google.com/google-ads/api/docs/best-practices/quotas

### 3.5 Terms and risks

- Basic access needs an approved use case; describe it as an "agency keyword research tool for our clients".
- Reselling Keyword Planner data in a public tool could be refused [KNOW, not verified].
- The setup is long (Ads account, Cloud project, Basic application, OAuth). Ship it as an **advanced, optional connector** in Settings > Google, with a step-by-step guide and a "Test connection" button. Keep DataForSEO as the paid alternative.

**Recommendation:** **BUILD-OPTIONAL**. It is the single biggest accuracy gain: real Google volumes, 12-48 month seasonality, competition and CPC for any keyword, and ideas for any domain.

---

## 4. Bing Webmaster Tools API

**Auth and endpoints**
- Key: Bing Webmaster > Settings (gear) > API Access > Generate API key [3P].
- Base URL: `https://ssl.bing.com/webmaster/api.svc/json/<Method>?…&apikey=KEY` [3P; methods confirmed in Microsoft's .NET reference [OFF]: https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi]
- Responses are wrapped as `{"d": …}`. Dates are `"/Date(1733011200000)/"` [KNOW].

**Keyword research methods (not tied to a site)**
- `GetKeywordStats?q=&country=us&language=en-US`
  - Returns history rows `{Query, Impressions, BroadImpressions, Date}`, exact and broad Bing impressions per period.
  - Sources disagree whether rows are weekly (about 25 weeks) or monthly [3P].
- `GetKeyword?q=&country=&language=&startDate=&endDate=`: totals for a range [KNOW params].
- `GetRelatedKeywords?q=&country=&language=&startDate=&endDate=`: related queries with impressions [3P/KNOW].

**Caveats**
- **Site requirement:** one connector doc says at least one verified site is needed; a 2026 blog uses it with only a key. A key is generated per user account, so plan for "add any site to Bing Webmaster first" [3P conflict].
- **Zeros:** a `0` can mean no data in Bing's keyword database, not zero demand.
- **Quality:** a benchmark rated GetRelatedKeywords suggestions low quality. Use it for volumes, not ideas.
- **Bing share:** Bing is a few percent of searches in most markets [KNOW]. Use it as a **relative demand and seasonality signal** and to rank keywords against each other; never present it as Google volume.
- Sources:
  - https://zens.ink/journal/bing-webmaster-api-search-volume/
  - https://docs.nexla.com/user-guides/connectors/bing_webmaster_tools_api
  - https://kenimoto.dev/blog/google-search-demand-suggest-echo-787-queries/

**Site methods** (verified sites in the user's Bing account) [OFF .NET ref]
- `GetQueryStats(siteUrl)`, `GetPageStats`, `GetRankAndTrafficStats`, `GetCrawlStats`, `SubmitUrlBatch`.
- These give Bing clicks and impressions for connected projects.

**Status:** the keyword methods are still documented and used by 2026 third-party tools. Bing's 2026 **AI Performance** report (Copilot citations) has **no API** yet; Microsoft says "more is coming" [OFF/3P]. Sources:
- https://blogs.bing.com/webmaster/February-2026/Introducing-AI-Performance-in-Bing-Webmaster-Tools-Public-Preview
- https://www.seroundtable.com/recap-06-05-2026-41449.html

**Limits:** none published. Use about 1 request per second, cached for 30 days.

**Recommendation:** **BUILD-OPTIONAL**. One key in Settings > Search APIs. Market and Keyword tracking get a "Bing impressions (exact/broad)" column and a history sparkline. Connected sites get Bing traffic.

---

## 5. Domain and history data for any website

### 5.1 Wayback Machine (Internet Archive)

**Availability API**
- `GET https://archive.org/wayback/available?url=example.com/page&timestamp=20250101`
- Returns `{"archived_snapshots":{"closest":{"available":true,"url":"http://web.archive.org/web/2025…/…","timestamp":"2025…","status":"200"}}}`.
- It sometimes returns empty for archived URLs; use CDX instead [3P].

**CDX API** [OFF README: https://github.com/internetarchive/wayback/blob/master/wayback-cdx-server/README.md]
- `GET https://web.archive.org/cdx/search/cdx?url=example.com&output=json&fl=timestamp&limit=1`: **first capture**, a proxy for domain age and online-since.
- `…?url=example.com&matchType=domain&output=json&fl=original,statuscode,mimetype,timestamp&filter=statuscode:200&filter=mimetype:text/html&collapse=urlkey&limit=5000`: **historic URLs**.
  - Compare them with the current crawl. URLs that returned 200 in the past and now give 404 without a redirect are **lost pages / redirect opportunities** (classic backlink reclamation).
- `collapse=timestamp:4` gives one row per year, useful for snapshot cadence and homepage title history.
- The output is a JSON array of arrays with a header row. The default maximum per query is 150,000 rows.

**Rate limits**
- No official number. The `wayback` Python client (June 2026) lowered its default to **24 req/min** "to match the actual hard limits now set on Wayback Machine servers" and pauses on 429 [3P]: https://wayback.readthedocs.io/en/latest/release-history.html
- Use 1 request every 3 s, honour `Retry-After`, and cache for 30 days.
- This works from shared hosting at this volume (a handful of calls per site).

**Recommendation:** **BUILD**, default on. Site audit gets a "Lost URLs" check; Competitors get an "Online since" figure and snapshot history.

### 5.2 RDAP (registration date and expiry)

**Background:** ICANN made RDAP the definitive source for gTLDs on **28 Jan 2025** (WHOIS sunset; .com, .name and .post exceptions for WHOIS) [OFF]: https://icann.org/en/announcements/details/icann-update-launching-rdap-sunsetting-whois-27-01-2025-en

**Lookup**
- Bootstrap file (RFC 9224): `https://data.iana.org/rdap/dns.json`, mapping TLD to RDAP base URL [KNOW]. Cache it for a week.
- Then `GET {base}domain/example.com` with `Accept: application/rdap+json`.
- Or use the redirector `https://rdap.org/domain/example.com` (follow redirects) [KNOW].

**Data**
- `events[]` with `eventAction` = `registration`, `expiration` or `last changed`, plus `eventDate` (ISO).
- Also `status[]` and `nameservers[]` [3P example].

**Caveats** [KNOW]
- Some ccTLDs have no RDAP, or hide dates (several EU ccTLDs). Show "n/a".
- Rate limits are per registry. Cache for 30 days.

**Recommendation:** **BUILD**. Competitor profiles show "Domain registered <year> (age)" and "Expires". The audit warns when the project's own domain expires within 30 days.

### 5.3 Tranco (research-grade popularity rank)

**Daily list**
- `https://tranco-list.eu/top-1m.csv.zip` [3P], with rows `rank,domain`.
- It is hardened against manipulation by aggregating several lists.

**API** [OFF docs via mirror, labelled alpha]
- `GET https://tranco-list.eu/api/ranks/domain/{domain}` returns rank history, with a 429 above **1 query/s**.
- Response shape `{"domain":…, "ranks":[{"date":"YYYY-MM-DD","rank":N}]}` [KNOW].
- Source: https://tranco-list.eu/api_documentation

**Caveats:** most small business sites are **not in the top 1M**. Show "Not in top 1M" rather than 0.

**Recommendation:** **BUILD**. Use per-domain API calls with a 30-day cache. Competitors get a "Global popularity: Tranco #N (trend)" column, useful for big competitors and directories.

### 5.4 Cloudflare Radar rank and URL Scanner

**Radar rank**
- `GET https://api.cloudflare.com/client/v4/radar/ranking/domain/{domain}` with `Authorization: Bearer <token>` [OFF].
- Returns `result.details_0 {rank, bucket, categories[], top_locations[]}`. Exact ranks only for the top 100; otherwise buckets 200…1,000,000.
- Account API limit: 1,200 calls per 5 min.
- Sources: https://developers.cloudflare.com/api/resources/radar/subresources/ranking/subresources/domain/methods/get and https://developers.cloudflare.com/fundamentals/api/reference/limits/
- Radar data is published under CC BY-NC 4.0 [KNOW, verify]. That would make commercial use questionable.
- **SKIP:** coarse buckets plus licence doubt; Tranco covers the need.

**URL Scanner**
- `POST /client/v4/accounts/{account_id}/urlscanner/v2/scan {"url":…,"visibility":"Public"}`, then poll `GET …/urlscanner/v2/result/{uuid}` [KNOW paths].
- Returns detected technologies, page requests, certificates, a screenshot, and, since 12 May 2026, an **Agent Readiness** tab [OFF changelog]: https://developers.cloudflare.com/changelog/post/2026-05-12-url-scanner-report-agent-readiness/
- Free / Radar plan: **5,000 public scans/month, no unlisted scans, 1 scan per 10 s** [OFF]: https://developers.cloudflare.com/security-center/investigate/scan-limits/
- Every scan of a client or competitor URL is **publicly visible** on Radar.
- Related: the Agent Readiness score and isitagentready.com launched 17 Apr 2026: https://blog.cloudflare.com/agent-readiness/

**Recommendation:** **BUILD-OPTIONAL**, off by default. Use it for competitor tech stack (better than the own fingerprint table) and an "agent readiness" check in AI visibility, with a clear notice that scans are public.

### 5.5 Common Crawl presence (AI visibility)

**Requests**
- `GET https://index.commoncrawl.org/collinfo.json` returns the crawls, each with a `cdx-api` URL [KNOW].
- Then `GET {cdx-api}?url=example.com&matchType=domain&output=json&limit=5` to check presence.
- Add `&showNumPages=true` for a rough size [KNOW].

**Limits** [OFF FAQ / status page]
- "Heavily rate limited". Slow down on 503; an IP block lasts 24 h. Sources: https://commoncrawl.org/faq and https://status.commoncrawl.org/
- One call per domain per new crawl (about monthly) is acceptable. Never page through results.

**Recommendation:** **BUILD**, low priority. AI visibility shows "In Common Crawl <crawl id>: yes/no" next to the robots.txt check for `CCBot` (many LLM training sets derive from CC). Label it as an indicator, not proof of training use.

---

## 6. Demand data without Google Trends

### 6.1 Wikipedia Pageviews API

**Request**
- `GET https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/{lang}.wikipedia/all-access/user/{Article_Title}/daily/{YYYYMMDD}/{YYYYMMDD}` (or `/monthly/`).
- No key. Data back to July 2015 [KNOW].

**Response:** `items[] {article, timestamp "2026110100", views}`.

**Rate limits and User-Agent (new in 2026)** [OFF]
- 200 req/min for clients with a compliant User-Agent.
- A non-compliant User-Agent drops to about 10/min shared per IP, or gets a 403.
- The User-Agent must include contact information (URL or email): `SiteliftSEO/2.0 (https://<install host>; <admin email>)`.
- Sources:
  - https://www.mediawiki.org/wiki/Wikimedia_APIs/Rate_limits
  - https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_API_Usage_Guidelines

**Mapping a keyword to an article**
- `GET https://{lang}.wikipedia.org/w/api.php?action=opensearch&search=<q>&limit=3&namespace=0&format=json` [KNOW].
- Let the user confirm the mapping.

**Use:** **absolute** daily demand for entities and topics (products, brands, concepts) for any market language, with year-over-year comparison and a seasonality index over up to 11 years. This complements Trends, which is relative, and Search Console, which covers only connected sites. It does not work for long-tail commercial queries.

**Recommendation:** **BUILD**, default on.

### 6.2 Extra autocomplete sources

All of these are undocumented [KNOW/3P]. Use the same policy as the existing Google suggest: user-triggered, about 1 request per second, cached for 30 days, per-source toggle.

| Source | Request | Response |
|---|---|---|
| YouTube | `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=&hl=&gl=` | `["q",["s1",…]]` (same as the current Google parser) |
| Bing | `https://api.bing.com/osjson.aspx?query=&market=en-US` | OpenSearch `["q",[…]]` |
| DuckDuckGo | `https://duckduckgo.com/ac/?q=&type=list` | `["q",[…]]` |
| Amazon (e-commerce projects only) | `https://completion.amazon.com/api/2017/suggestions?mid=ATVPDKIKX0DER&alias=aps&prefix=` (marketplace id per country) | `{"suggestions":[{"value":…}]}` |

- SearXNG's 2026 code uses `www.bing.com/AS/Suggestions` (HTML) for Bing and `duckduckgo.com/ac` for DuckDuckGo: https://docs.searxng.org/_modules/searx/autocomplete.html. So the Bing osjson endpoint may be legacy; test it.
- **Value:** more and different question ideas (YouTube "how to", Amazon product modifiers).
- **Recommendation:** **BUILD**, default on, with a "Sources" chip per idea.

### 6.3 Questions from communities

**Stack Exchange API 2.3**
- Request: `GET https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=votes&q=<q>&site=stackoverflow&pagesize=50` [KNOW].
- Response: `items[] {title, link, score, answer_count, view_count, tags, is_answered}`, plus `quota_remaining` and `backoff` (must be honoured).
- Quota: 300/day/IP without a key (shared with everyone on the Hostinger IP and reported broken), and **10,000/day** with a free key from https://stackapps.com/apps/oauth/register [3P].
- **Change since June 2026:** keys and tokens can no longer be passed as query parameters. Use an `Authorization: Bearer` header [3P mirror of a Meta announcement]. Verify the exact header.
- About 180 sites exist (cooking, travel, personal finance, and others), so it is useful beyond software [KNOW].
- **Recommendation:** **BUILD-OPTIONAL** (free key).

**Reddit**
- Since about Nov 2025, every new OAuth client needs approval under the Responsible Builder Policy. Commercial use needs written approval. There are reports of unauthenticated `.json` returning 403 from May 2026 [3P, consistent across sources].
- Sources: https://www.activepieces.com/blog/reddit-api-access-in-2026-how-to-get-started and https://data365.co/blog/reddit-api-pricing
- **SKIP.** For Reddit questions, use the SERP provider with `site:reddit.com <topic>` (already possible).

---

## 7. Entities (AI & search visibility)

### 7.1 Wikidata (default)

- Search: `GET https://www.wikidata.org/w/api.php?action=wbsearchentities&search=<brand>&language=en&type=item&limit=5&format=json` returns `search[] {id, label, description}` [KNOW].
- Entity: `GET https://www.wikidata.org/wiki/Special:EntityData/Q123.json`. Read `P856` (official website) to **confirm the entity belongs to the domain**, plus `sitelinks` for Wikipedia articles.
- The same Wikimedia User-Agent and rate rules apply.
- **Recommendation:** **BUILD**. AI visibility shows "Entity presence: Wikidata item (matched by official website), Wikipedia articles in N languages". These are the inputs LLMs and Google's Knowledge Graph rely on.

### 7.2 Google Knowledge Graph Search API (legacy)

**Request**
- `GET https://kgsearch.googleapis.com/v1/entities:search?query=<brand>&key=<API key>&limit=5&languages=en&types=Organization` [KNOW].
- Returns `itemListElement[] {result{"@id":"kg:/g/…", name, "@type"[], description, detailedDescription{articleBody,url}, url}, resultScore}`.
- Free: 100,000 reads/day per project [OFF usage-limits page, version unclear].

**Status**
- Google publishes a "Migrate from legacy Google Knowledge Graph Search API" guide (updated 26 Feb 2026). It points to the Enterprise Knowledge Graph `publicKnowledgeGraphEntities` endpoint, which needs OAuth or a service account.
- No shutdown date for the legacy endpoint was found.
- Source: https://docs.cloud.google.com/enterprise-knowledge-graph/docs/migrate

**Recommendation:** **BUILD-OPTIONAL** with the existing Google API key. Show "Google Knowledge Graph entity: found (kg id, type)". Fail soft if the API is retired.

---

## 8. Site audit add-ons

### 8.1 DNS over HTTPS

**Google**
- `GET https://dns.google/resolve?name=example.com&type=TXT&do=1` [OFF].
- Returns `{"Status":0,"AD":true|false,"Answer":[{"name","type","TTL","data"}]}`.
- GET only; only `name` is required. Google commits to keep `/resolve` [OFF]: https://developers.google.com/speed/public-dns/docs/doh/json

**Cloudflare (fallback)**
- `GET https://cloudflare-dns.com/dns-query?name=&type=` with `Accept: application/dns-json`. Same JSON format [KNOW].

**Checks**
- A and AAAA (IPv6).
- `www` vs apex.
- CAA (type 257).
- DNSSEC (the `AD` flag).
- MX.
- SPF: `v=spf1`, at most 10 DNS lookups.
- DMARC: `_dmarc` TXT with `p=`.

**Notes**
- PHP `dns_get_record()` also works, but DoH gives the DNSSEC flag and avoids the host resolver.
- SPF and DMARC are email deliverability, not ranking. Present them in a "Domain health" panel, not in the SEO score.

**Recommendation:** **BUILD**.

### 8.2 TLS and security headers (local; replaces SSL Labs and Observatory)

**Certificate**
- PHP `stream_socket_client('ssl://host:443', …, stream_context_create(['ssl'=>['capture_peer_cert'=>true]]))` then `openssl_x509_parse()` [KNOW].
- Gives expiry, issuer, and SAN match.

**Headers:** HSTS, CSP, X-Content-Type-Options, Referrer-Policy and others, from the crawler's stored headers.

**Why not the APIs**
- **SSL Labs:** "commercial use is generally not allowed, except with an explicit permission from Qualys". The terms also bar use on a public website [OFF]: https://github.com/ssllabs/ssllabs-scan/blob/master/ssllabs-api-docs-v4.md
- **Mozilla Observatory v2:** `POST https://observatory-api.mdn.mozilla.net/api/v2/scan?host=` [OFF FAQ]. It is free, but the same header checks are easy to do locally. Offer only a "View on MDN Observatory" link.

**Recommendation:** **BUILD local, SKIP both APIs.**

### 8.3 Google Web Risk (malware / phishing flag)

**Request** [OFF]
- `GET https://webrisk.googleapis.com/v1/uris:search?threatTypes=MALWARE&threatTypes=SOCIAL_ENGINEERING&threatTypes=UNWANTED_SOFTWARE&uri=<encoded>&key=<API key>`
- Returns `{}` (clean) or `{"threat":{"threatTypes":[…],"expireTime":…}}`. One URL per call.

**Cost and setup**
- Free up to **100,000 lookups/month**, then $0.50 per 1,000 [OFF].
- The user enables Web Risk on the same Cloud project as their API key, with billing enabled [KNOW].
- Sources: https://docs.cloud.google.com/web-risk/docs/lookup-api and https://cloud.google.com/web-risk/pricing

**Why not Safe Browsing:** Safe Browsing (v4 / v5) is free but restricted to **non-commercial** use, so it is not allowed for an agency tool [OFF]: https://developers.google.com/safe-browsing/reference/Appropriate.Usage

**Recommendation:** **BUILD-OPTIONAL**. Site audit gets a "Security: flagged by Google" error for the homepage and a sample of external link targets.

### 8.4 Structured data: schema.org vocabulary

**Background**
- There is no public Rich Results Test API (noted in modules-research).
- validator.schema.org has no documented API [KNOW].

**Approach**
- Download `https://schema.org/version/latest/schemaorg-current-https.jsonld` monthly by cron [KNOW URL].
- Validate locally that every `@type` exists and every property is defined for the type or its parents. Flag unknown types and properties (typos are common).

**Recommendation:** **BUILD**.

### 8.5 IndexNow (connected sites only)

**Request** [OFF indexnow.org / Bing / Yandex]
- `POST https://api.indexnow.org/indexnow` with `Content-Type: application/json; charset=utf-8`.
- Body: `{"host":"www.example.com","key":"<key>","keyLocation":"https://www.example.com/<key>.txt","urlList":[…≤10,000]}`.
- Responses: 200/202 accepted, 400 bad format, 403 key not valid, 422 URL not on host, 429 too many.
- Sources: https://www.indexnow.org/documentation and https://www.bing.com/indexnow/getstarted

**Notes**
- The key file must be hosted on the client site.
- Google is not a participant (no source shows Google support).

**Recommendation:** **BUILD-OPTIONAL**. After an audit, offer "Notify Bing/Yandex of changed URLs".

### 8.6 Skipped audit services

- **W3C Nu public checker:** W3C rate-limits without disclosing thresholds (about 30 rapid requests from one IP, in a 2016 staff mail). Staff tell automated users to "run a local copy". HTML validity is not a ranking factor. Source: https://lists.w3.org/Archives/Public/www-validator/2016Feb/0010.html
- **crt.sh:** 5 req/min per IP, frequent 502s and timeouts, no SLA. Source: https://groups.google.com/g/crtsh/c/NZJntKrBdmg
- **Moz free:** 50 rows/month, 1 request per 10 s [3P]. Source: https://www.toolsurf.com/moz-api-free-limit-2026/
- **Cloud Natural Language:** billed per 1,000-character unit; the free tier size was not verified. Entity and category output duplicates what the optional AI providers already do, and it needs billing setup. Source: https://cloud.google.com/natural-language/pricing
- **Brave Search API:** the 2,000/month free tier was replaced in early 2026 by $5 monthly credit with a card required [3P]. Source: https://apiserpent.com/blog/free-brave-search-api
- **Google Custom Search JSON API:** closed to new customers; existing ones must move by 1 Jan 2027 [3P]. Source: https://brave.com/learn/google-api-shutdown/
- **Bing Search API:** retired Aug 2025 [KNOW].

---

## 9. Recommended build list (by value)

1. **Google Ads Keyword Planner connector** (BUILD-OPTIONAL, advanced)
   - **Market > Keyword ideas / Questions:** "Volume (Google Ads, rounded)", 12-month sparkline, competition, top-of-page bid range.
   - **Market > Seasonality:** monthly volumes (up to 48 months) for any seed, so the module works for any website.
   - **Competitors > Gaps:** use volume as the weight `w_k`, plus a "Keyword ideas from competitor.com" table via `siteSeed`.
   - **Keyword tracking:** a volume column.
   - **Settings > Google:** setup wizard (customer id, OAuth `adwords` scope, test call).
2. **Bing Webmaster keywords** (BUILD-OPTIONAL, one key)
   - **Market and Keyword tracking:** "Bing impressions (exact / broad)" with weekly history. This is the free fallback for relative volume and seasonality when Ads is not set up.
   - **Connected sites:** Bing clicks and impressions in Keyword tracking and Reports.
3. **Wayback CDX** (BUILD)
   - **Site audit:** a new "Lost URLs" check, listing historic 200 URLs that now 404 without a redirect, with a suggested redirect target.
   - **Competitors > Profile:** "Online since <year>" and snapshot count per year.
4. **Domain facts: RDAP, Tranco, DoH, local TLS** (BUILD)
   - **Competitors > Profile:** domain age and expiry, Tranco rank and trend (or "not in top 1M"), IPv6 and DNSSEC.
   - **Site audit > Domain health panel:** certificate expiry, DNSSEC, CAA, SPF/DMARC, security headers, domain expiry warning.
5. **Wikipedia pageviews + Wikidata** (BUILD)
   - **Market > Topic demand:** daily and monthly views for mapped entities, with YoY change and a seasonality index (absolute, back to 2015, any market language).
   - **AI visibility > Entity presence:** Wikidata item matched by `P856`, plus Wikipedia language count.
6. **Google Trends** (BUILD embed + RSS; official API optional behind a flag)
   - **Market > Trends tab:** official embed widgets (interest over time, related queries) for up to 5 seeds, rendered in the browser.
   - "Trending now in <country>" filtered to project topics.
   - The alpha API adapter only for users with access.
7. **Extra autocomplete sources** (BUILD): **Market > Questions & ideas** gets YouTube, Bing and DuckDuckGo (Amazon for e-commerce), with source chips and per-source toggles.
8. **schema.org vocabulary validation** (BUILD): **Site audit > Structured data** flags unknown types and properties beyond Google's required-property table.
9. **Web Risk** (BUILD-OPTIONAL, existing Google key): a **Site audit** security error when the site or sampled outbound links are flagged.
10. **AI visibility extras** (BUILD / OPTIONAL)
    - Common Crawl presence and CCBot robots status (default on).
    - Knowledge Graph entity lookup (optional, existing key).
    - Cloudflare URL Scanner agent-readiness and tech stack (optional; public scans).
11. **Stack Exchange questions** (BUILD-OPTIONAL key): **Market > Questions** shows top-voted questions per seed with views and answer counts.
12. **IndexNow** (BUILD-OPTIONAL, connected sites): **Site audit**, "Notify Bing/Yandex" after fixes.

**Labels on screen:** follow the existing rule (Measured / Third party / Estimated / AI estimate).
- Google Ads volumes: "Third party: Google Ads (rounded)".
- Bing: "Third party: Bing (Bing searches only)".
- Wikipedia: "Measured: Wikipedia pageviews (proxy for interest)".
- Trends: "Google Trends (relative 0-100)".

## 10. Not verified (check with one real call before shipping)

- **Google Trends alpha:** exact endpoint and host (`trends.googleapis.com` vs `searchtrends.googleapis.com`), OAuth scope, quotas.
- **Google Ads:**
  - whether no-spend accounts receive bucketed values or ranges through the API;
  - whether brand verification is mandatory for Basic;
  - the 10,000-keyword limit for historical metrics;
  - REST JSON field names (taken from the proto);
  - whether test accounts return dummy keyword data today.
- **Bing Webmaster:** whether a verified site is required for keyword methods; weekly vs monthly granularity of `GetKeywordStats`; exact JSON field names (`BroadImpressions`); `GetRelatedKeywords` parameters; whether `api.bing.com/osjson.aspx` suggestions still answer.
- **Tranco:** API response shape and current rate limit (docs labelled alpha).
- **Cloudflare:** Radar data licence (CC BY-NC 4.0?), the exact token permission name for Radar and URL Scanner, URL Scanner v2 paths.
- **Stack Exchange:** the exact auth header after the June 2026 change (`Authorization: Bearer` vs `X-API-Key`).
- **Others:**
  - Amazon, DuckDuckGo and YouTube suggest URLs and shapes;
  - the Wikidata, Common Crawl, RDAP bootstrap and schema.org file URLs (all [KNOW]);
  - the Natural Language API free tier;
  - legacy Knowledge Graph API shutdown timing;
  - the Wayback hard limit (only a third-party client states 24/min).
