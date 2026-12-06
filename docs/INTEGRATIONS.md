# Keyword-data integrations (server library)

Shared PHP library for search volume, keyword ideas, autocomplete, Google Trends, Wikipedia/Wikidata,
Web Risk and Stack Exchange. Competitors, Market and other modules call these functions directly;
the browser uses `/api/integrations/*`. Admins set everything up in **Settings > Integrations**.

```php
require_once __DIR__ . '/integrations.php';   // from public/api/lib; pulls in all integ_*.php files
```

| File | Contents |
| --- | --- |
| `public/api/lib/integrations.php` | settings, masking, HTTP client, cache, pacing, `kw_volume_lookup`, routes |
| `public/api/lib/integ_ads.php` | Google Ads Keyword Planner (`kw_volumes`, `kw_ideas`, sign-in) |
| `public/api/lib/integ_bing.php` | Bing Webmaster keyword stats and related keywords |
| `public/api/lib/integ_public.php` | Wikipedia, Wikidata, autocomplete, Trends RSS and alpha API, Web Risk, Stack Exchange |
| `public/api/lib/integ_geo.php` | ISO country/language to Google Ads constants |
| `src/services/integrationsApi.ts` | browser client and TypeScript types for the routes |

## Source labels

Every result carries `source`, `label` (full) and usually `shortLabel` and `kind`, from `INTEG_LABELS`.
Show the full label next to the number (Measured / Third party / Estimated wording).

| source | label | short |
| --- | --- | --- |
| `google_ads` | Third party: Google Ads (rounded) | Google Ads (rounded) |
| `bing` | Third party: Bing (Bing searches only) | Bing searches only |
| `wikipedia` | Measured: Wikipedia pageviews (proxy for interest) | Wikipedia pageviews |
| `wikidata` | Third party: Wikidata | Wikidata |
| `trends` | Third party: Google Trends (relative 0-100) | Google Trends (relative 0-100) |
| `trends_rss` | Third party: Google Trends, Trending now | Google Trends, Trending now |
| `webrisk` | Third party: Google Web Risk | Google Web Risk |
| `stackexchange` | Third party: Stack Exchange | Stack Exchange |
| `autocomplete` | Third party: autocomplete suggestions | Autocomplete |
| `none` | No volume source connected | n/a |

## Functions

Inputs are cleaned the same way everywhere: keywords are lower-cased, whitespace-collapsed and
de-duplicated, max **1000** per call and **80** characters each (longer ones go to `skipped`).
`$country` is ISO 3166-1 alpha-2 (`'us'`, `'IN'`; `uk` is read as `gb`), `$language` an ISO 639-1 code
(`'en'`, `'pt'`, `'zh-tw'`; `he`, `nb`, `fil`, `zh` are aliased). No function throws for a remote failure:
check `ok` / `error`.

### Search volume

```php
kw_volume_source(): string                       // 'google_ads' | 'bing' | 'none'
kw_volume_lookup(array $keywords, string $country, string $language, array $opt = ['budget' => 20]): array
```

Picks Google Ads when connected, else Bing when a key is saved, else `none`. If Google Ads fails outright
and a Bing key exists, Bing answers and the result has `fallbackFrom: 'google_ads'` and `fallbackReason`.

```text
[ok, source, label, shortLabel, kind, country, language,
 rows => [row...], pending => [keyword...], skipped => [keyword...], error => ?string, hint => ?string]
row: keyword, volume (int|null), source, label, shortLabel, kind,
     competition ('LOW'|'MEDIUM'|'HIGH'|null), competitionIndex (0-100|null),
     lowTopOfPageBid, highTopOfPageBid, averageCpc (Ads account currency|null),
     monthly [[month 'YYYY-MM', searches]] oldest first,
     history [[date, exact, broad]] (Bing only), broadVolume (Bing only), closeVariants [],
     noData (bool), cached (bool), fetchedAt (ISO)
```

`pending` is only used by Bing (one call per keyword, about one a second): the request stops after
`budget` seconds and returns the rest. Call again with `pending` until it is empty **or `error` is set**
(`lookupAllVolumes()` in the client does this). With source `none`, rows have `volume: null` and `hint`
says "Connect Google Ads or Bing in Settings > Integrations".

```php
kw_volumes(array $keywords, string $country, string $language): array          // Google Ads only
```
Historical metrics, batches of 1,000 (API max 10,000), `historyMonths` (12-48, default 24) ending with the
last complete month, network `GOOGLE_SEARCH`. Extra keys: `geoTarget`, `languageConstant`, `fromCache`,
`fetched`; rows add `avgLast12` and `matchedText` (Google merges close variants: such keywords get the
variant's metrics). When a batch fails, the remaining batches are not sent; their rows carry `error`.

```php
kw_ideas(array $seed): array
// $seed: keywords? (1-20), url?, site?, country, language, limit (1-2000, default 100)
// -> [ok, source 'google_ads', label, rows => [rows as above, keyword = idea], totalSize, error, invalid, cached]
```
keywords + url = keywordAndUrlSeed, keywords = keywordSeed, url = urlSeed, site = siteSeed (alone).
`invalid: true` means the seed itself was rejected (no Google call made).

```php
bing_keyword_stats(string $q, string $country, string $language): array
// -> [ok, keyword, history [[date, exact, broad]], granularity 'week'|'month', monthlyExact, monthlyBroad, cached, error]
bing_related_keywords(string $q, string $country, string $language): array
// -> [ok, rows => [[keyword, exact, broad]], error]   (Bing rates these low quality: ideas only)
bing_volumes(array $keywords, string $country, string $language, float $budget = 20.0): array
```
Bing answers are parsed defensively (`d` wrapper, `/Date(ms)/` dates, field-name variants). Weekly
impressions are converted to a month as the last 13 weeks x 30.44 / 7; monthly data uses the mean of the
last 12 months.

### Wikipedia and Wikidata (no key)

```php
wiki_interest(string $topic, string $lang, string $from = '', string $to = ''): array
// from/to 'Y-m-d', default the 90 days up to yesterday, max 3 years
// -> [ok, source 'wikipedia', label, kind 'measured', topic, lang, article, url,
//     daily [[date, views]], monthly [[month, views]] (36 complete months), totalViews, avgDaily,
//     yoyChangePct (null without 24 months), seasonality [[month 1-12, index 100 = average]], peakMonth, error]
wikidata_entity_for_domain(string $domain): ?array
// -> null or [id, label, description, officialWebsite, sitelinksCount, wikipedias [lang], url, matchedBy 'P856', source 'wikidata', ...]
```
The article is found with opensearch; pageviews are `user` agent, all access. Wikidata matches are
confirmed by the official website (P856) host. User-Agent and Api-User-Agent:
`SiteliftSEO/2.0 (<this site's URL>; keyword research integration) php-curl` (no personal data).
Paced to one request per 0.5 s across the server.

### Autocomplete (no key)

```php
autocomplete_multi(string $seed, array $sources, string $country, string $language, bool $ignoreSwitches = false): array
// $sources from: google, youtube, bing, duckduckgo, amazon
// -> [seed, country, language, sources => [src => [ok, items [string], error, cached]], merged => [[text, sources [src]]]]
```
Google is always allowed. The others follow the switches in Settings (Amazon is off by default and only
asked when listed). One request per second per host; cached 30 days.

### Google Trends

* **Embed** (browser only): `src/components/integrations/TrendsEmbed.tsx` renders Google's embed pages
  (`trends.google.com/trends/embed/explore/TIMESERIES` and `RELATED_QUERIES`) for up to 5 terms, only when
  shown. CSP: `frame-src 'self' https://trends.google.com` in `public/.htaccess`. Google's loader script
  (`ssl.gstatic.com/trends_nrtr/.../embed_loader.js`) is **not** used, so no third-party script is allowed.
* `trends_trending_now(string $geo, bool $fresh = false): array` (RSS, cached 1 hour)
  `-> [ok, geo, source 'trends_rss', label, items [[title, traffic '200+', trafficMin, pubDate, picture, news [[title, url, source]]]], fetchedAt, cached, error]`
* `trends_api_query(array $terms, string $geo, string $from, string $to, string $granularity = 'WEEK'): array`
  only with "I have Google Trends API access" on and an endpoint saved (off by default).
  `-> [ok, source 'trends', label, points [[date, value, term?]], raw (first 2,000 chars when nothing parsed), error]`

### Web Risk

```php
webrisk_check(array $urls): array    // max 50 URLs, workspace Google API key (Settings > Google & Search APIs)
// -> [ok, source 'webrisk', label, rows => [[url, safe bool|null, threats [MALWARE|SOCIAL_ENGINEERING|UNWANTED_SOFTWARE], expireTime, error, cached]], error]
```
Needs the **Web Risk API enabled on the key's Cloud project** (with billing). Clean answers are cached
6 hours, threats until Google's `expireTime`.

### Stack Exchange

```php
se_questions(string $seed, string $site = 'stackoverflow', int $limit = 20, bool $ignoreSwitch = false): array
// -> [ok, source 'stackexchange', label, site, items [[title, link, score, answers, views, tags, answered, created]], quotaRemaining, cached, error]
```
Auth style setting: `auto` (Authorization header + X-API-Key, then `key=` query parameter on 400/401/403),
`header` or `query`. The API's `backoff` is honoured. Cached 7 days.

## Caching

Files under `data_dir()/integrations/cache/<namespace>/<xx>/<sha1>.json`; pruned at random (1 in 400
writes) after 62 days.

| Namespace | TTL | Key |
| --- | --- | --- |
| `ads-vol` | 30 days | keyword, geo, language, network, months |
| `ads-ideas` | 30 days | seed, geo, language, network, months, limit |
| `bing-kw`, `bing-rel` | 30 days | keyword, country, language |
| `wiki` | 1 day (pageviews), 30 days (article and Wikidata mapping) | URL |
| `ac` | 30 days | source, seed, country, language |
| `trends` | 1 hour | geo |
| `webrisk` | 6 hours or Google's expireTime | URL |
| `se` | 7 days | site, seed, limit |

Access tokens and runtime state are in `integrations/runtime.json`; settings in
`integrations/settings.json` (both under the data folder, never served).

## HTTP and failure behaviour

* All outbound calls go through `integ_http()`: https only, connect timeout 5 s, total 15 s, retries only on
  429 and 5xx (max 2, Retry-After honoured up to 8 s, else 1 s then 2 s with jitter). Redirects only where
  needed (Trends RSS), https only.
* Pacing per host/customer (`integ_pace`): Ads 1.1 s per customer, Bing 1 s, autocomplete 1 s per host,
  Wikimedia 0.5 s. When the wait would be over 10 s the call returns "Busy" instead of blocking.
* Errors are plain sentences with the provider's exact text (Google Ads: message, error code, request id,
  plus a hint for disabled API, permission, retired version, quota). All messages pass `integ_redact()`,
  which removes saved keys, tokens, the Google API key, `key=`/`access_token=` values and `Bearer` tokens.
* A failed Google Ads refresh (`invalid_grant`) marks the sign-in as needing a new sign-in.

## Settings and security

* Stored server side; returned masked (`••••••••` + last 4 when 16+ characters). The refresh token is never
  returned. Sending a masked value keeps the saved secret; an empty string removes it.
* Only users with the `settings` permission can read or change settings, run tests or sign in.
  Changes are logged by field name only (never values).
* Google Ads sign-in reuses the workspace OAuth client and its redirect URI
  (`/api/google/oauth/callback`); states starting with `ads_` are routed to `ads_oauth_callback()`.
  Optional own client per integration. Scope `adwords` (+ `searchtrends` when the Trends API flag is on).
  API version is a setting (default `v26`). No developer-token header (retired in September 2026).
* The Trends API endpoint must be an `https://*.googleapis.com/...` URL (it receives a Google token).

## Routes (`/api/integrations/...`, login required)

| Method and path | Who | Limit | Body / query |
| --- | --- | --- | --- |
| `GET status` | any user | | what is connected (no secrets) |
| `GET settings`, `POST settings` | settings | 120/h | patch: `{ads:{...}, bing:{apiKey}, ...}` |
| `POST test` | settings | 40/h | `{id: ads|bing|wikipedia|autocomplete|trendsRss|trendsApi|webrisk|stackexchange}` |
| `GET ads/oauth-start`, `DELETE ads/oauth` | settings | | |
| `POST volumes` | any user | 120/h when a source is connected | `{keywords[], country, language}` |
| `POST ideas` | any user | 30/h | `{keywords?, url?, site?, country, language, limit?}` |
| `POST autocomplete` | any user | 120/h | `{seed, sources?, country, language}` |
| `GET trending?geo=US` | any user | 60/h | |
| `POST wiki` | any user | 120/h | `{topic, lang, from?, to?}` |

Validation errors are HTTP 422 (`BAD_INPUT`, `TOO_MANY`, `INVALID_SETTING`); a switched-off source is 403
`INTEGRATION_OFF`; Ads ideas without a connection are 422 `NOT_CONNECTED`.

## Country and language table

`integ_geo.php`: 100 countries and 51 languages. Geo target ids are `2000 + ISO 3166-1 numeric`
(`geoTargetConstants/2356` = India), which matches Google's published geotargets CSV for countries.
Language ids are from Google Ads' "Language codes" table (`languageConstants/1000` = English).
Sources: developers.google.com/google-ads/api/data/geotargets and .../codes-formats#languages.

## Verified with real calls vs not verified

Real calls from the build sandbox (only `*.googleapis.com` was reachable):

* Google Ads v26: methods and field names from the official discovery document (revision 20261118);
  live 401 and 404 (retired version) error bodies parsed into the shown messages; OAuth token endpoint
  error (`invalid_client`).
* Web Risk: live 400 "API key not valid" error.

Fixtures only (shapes from documentation, not seen live here): successful Google Ads responses,
Bing Webmaster, Wikipedia pageviews and Wikidata, YouTube/Bing/DuckDuckGo/Amazon suggest, Trends RSS,
Stack Exchange. **Not verified at all:** the Google Trends alpha API (endpoint, request and response),
the Amazon suggest marketplace ids, and the Stack Exchange header-auth change. Check these on the live host
with the Test buttons.
