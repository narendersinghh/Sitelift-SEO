# Research websites ("Any website")

Site audit, Competitors and Market analysis can work on the active project or on any public website. The second
case is a **research website** (internally a "target"): a small record that is not a project and has no Google
connections. An agency uses it to audit a prospect's website and share the result, without creating a project.

This page is the contract between the server (`public/api/lib/targets.php`), the module back ends and the client
(`src/services/targetsApi.ts`, `src/components/research/ResearchScope.tsx`).

## Record

Stored in `data_dir()/modules/_targets.json`. The file holds a JSON array and is written atomically under
`with_lock('targets')`.

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | `ext-` + 16 lower-case hex characters. Project ids start with `site-`, so module code can tell the two apart with `is_target_id()`. |
| `url` | string | Normalised address: `scheme://domain` + path, without the query string or fragment. |
| `domain` | string | The host as entered, lower case, with `www.` kept, plus a non-default port. Shown in the UI and crawled by the audit. |
| `host` | string | Bare host without `www.` and port. Used to find duplicates. |
| `name` | string | Optional label. The UI falls back to `domain`. |
| `country` | string | ISO 3166-1 alpha-2, upper case. Defaults to the workspace default country, else `US`. |
| `language` | string | ISO 639-1, lower case. Defaults to `en`. |
| `keywords` | string[] | Optional seed keywords. Up to 200, de-duplicated case-insensitively. |
| `competitors` | string[] | Optional competitor domains. Up to 20, normalised to bare hosts. |
| `createdBy` | string | User id of the creator. |
| `createdAt`, `updatedAt`, `lastUsedAt` | ISO 8601 | `lastUsedAt` is updated when a module opens the target, at most once a minute. |

API answers also include `createdByName` and `canEdit` (whether the signed-in user may edit or delete it).

## Access rules

| Action | Who |
| --- | --- |
| See, list, open in a module | The creator, or a user with the Administrator access level. Other users get `404 NO_TARGET` / `NO_SITE`, as if it did not exist. |
| Create | Any user with the `sync` permission. |
| Edit, delete | `sync` permission **and** (creator or Administrator). |
| Run module actions (start an audit, ...) | The module's own permission check (`sync` for audits), on a target the user can see. |

Viewers can open the "Any website" tab. They see an explanation and no add form. Because viewers cannot create
targets, their list is empty unless they are Administrators.

## Endpoints

All endpoints need a signed-in user.

### `GET /api/targets`

```json
{ "targets": [ { "id": "ext-3f9a0c1b2d4e5f60", "url": "https://www.example.com/", "domain": "www.example.com",
    "host": "example.com", "name": "Example prospect", "country": "GB", "language": "en",
    "keywords": ["industrial valves"], "competitors": ["rival.com"], "createdBy": "u_1",
    "createdByName": "Test Admin", "canEdit": true, "createdAt": "...", "updatedAt": "...", "lastUsedAt": "..." } ],
  "canCreate": true, "maxPerUser": 100 }
```

The list is sorted by `lastUsedAt`, newest first.

### `POST /api/targets`

Request body: `{ "url": "example.com", "name"?, "country"?, "language"?, "keywords"?, "competitors"? }`.

Response: `{ "success": true, "created": true, "target": { ... } }`.

If the user already has a target for the same `host`, the server returns that target with `created: false` and
does not change it.

URL validation (`target_normalize_url`):
- `https://` is added when the scheme is missing. Only `http` and `https` are allowed.
- Rejected: credentials in the URL, IP literals, single-label and internal names (`localhost`, `.local`,
  `.internal`, ...), non-default ports, more than 2,048 characters, and hosts that do not resolve.
- Every address the host resolves to must be public (`sitescan_public_ip`). This prevents requests to the server's
  own network (SSRF).

### `GET /api/targets/<id>`

Returns `{ "target": { ... } }`. This endpoint was added for deep links.

### `PATCH /api/targets/<id>`

Updates `name`, `country`, `language`, `keywords` and `competitors`. The URL cannot be changed: add a new target
instead. Response: `{ "success": true, "target": { ... } }`.

### `DELETE /api/targets/<id>`

Removes the record and every module's data for it (`data_dir()/modules/*/<id>/`). Response: `{ "success": true }`.

### Errors

| HTTP | `error` | When |
| --- | --- | --- |
| 422 | `INVALID_URL` | The URL failed validation. The message says why, for example "does not resolve". |
| 422 | `INVALID_COUNTRY` / `INVALID_LANGUAGE` | Not a two-letter code. |
| 409 | `TARGET_LIMIT` | The user already has 100 targets. |
| 404 | `NO_TARGET` | Unknown id, or the user cannot see it. |
| 403 | `NO_PERMISSION` | Missing `sync`, or editing someone else's target without being an Administrator. |
| 429 | `TOO_MANY_ATTEMPTS` | More than 60 creates per user per hour (`throttle`). |
| 429 | `EXTERNAL_LIMIT` | Site audit only: 2 external audits are already running in the workspace, or the user has started 20 external audits today (UTC). |

## Server helpers (PHP)

`targets.php` is loaded by `modules.php`, so every module has these helpers:

```php
is_target_id(string $id): bool
targets_list(array $me): array            // targets the user can see, newest use first
target_get(string $id): ?array
target_save(array $t): void
target_delete(string $id): void           // record + data_dir()/modules/*/<id>
target_visible(array $me, array $t): bool
target_editable(array $me, array $t): bool
module_is_external(array $site): bool
```

`module_site($me, $siteId)` accepts a target id. It checks visibility, touches `lastUsedAt` and returns a
site-shaped array:

```php
['id' => 'ext-...', 'name' => ..., 'domain' => 'www.example.com', 'url' => 'https://www.example.com/',
 'external' => true, 'country' => 'GB', 'language' => 'en', 'keywords' => [...], 'competitors' => [...],
 'createdBy' => 'u_1']
```

The array has no `gscSiteUrl`, `gaPropertyId` or other Google fields. Module code must use
`module_is_external($site)` (or `is_target_id($siteId)`) before touching Search Console, Analytics, tracked
keywords or anything else that only projects have.

Module data for a target lives in the same place as project data, `data_dir()/modules/<module>/<ext-id>/`, so
existing storage code works unchanged.

### Cron

Targets never run on a schedule. Hourly cron tasks must skip ids that pass `is_target_id()`. The audit's
`audit_cron_task` returns early for them. An external audit continues only while someone has the page open, which
drives `POST /audit/<id>/step`. An external run that has not been stepped for 15 minutes no longer counts toward
the 2-running limit, and it resumes when the page is opened again.

### Domain facts and Wayback (reusable)

`public/api/lib/domaininfo.php` is loaded by `modules.php`.

```php
domain_facts(string $host, array $opts = []): array
// $opts: parts => ['registration','dns','tls','headers','archive'] (default all), homeUrl, refresh
// Every part: ok, source, fetchedAt, error, plus its data. The whole answer is cached for 7 days.
wayback_first_capture(string $host): array   // { ok, first: 'YYYY-MM-DD', ... } (domain age proxy)
wayback_history_urls(string $host, int $limit = 500): array   // archived HTML URLs, 30-day cache
```

Sources:
- Registration uses RDAP through the IANA bootstrap (Third party). The apex is found with a heuristic, not the
  Public Suffix List, so some unusual suffixes may look up the wrong apex.
- DNS uses DNS over HTTPS: Google first, Cloudflare as fallback (Third party).
- TLS is read from the certificate on port 443 (Measured).
- Security headers are read from the home page response (Measured).
- The archive uses the Wayback Machine CDX API (Third party).

Network calls go only to public addresses, and the User-Agent is `SiteliftSEO/<version> (website audit tool)`. No
user data is sent. Competitors can call `domain_facts($competitorHost, ['parts' => ['registration', 'archive']])`
for domain age and registrar.

## Client

```ts
import { targetsApi, targetAsWebsite, isTargetId } from '../services/targetsApi';
targetsApi.list(); targetsApi.get(id); targetsApi.create(input); targetsApi.update(id, patch); targetsApi.remove(id);
```

- `targetAsWebsite(target)` returns a `Website` with `id` set to the target id, `external` set to the target, an
  empty `brandTerms`, and no Google fields.
- `defaultCountry` and `defaultLanguage` come from the target.
- Views check `website.external` for target-specific behaviour.

### ResearchScope

`App.tsx` wraps Competitors and Market analysis (Site audit has its own start page, see "Site audit specifics"):

```tsx
<ResearchScope module="competitors" title="Competitors" project={activeWebsite}>
  {w => <CompetitorsView website={w} />}
</ResearchScope>
```

What the component does:
- Shows the "This project" / "Any website" tabs. "This project" is disabled when there is no active project,
  and "Any website" is then the default.
- In "Any website", shows a picker (add form, recent list, search, delete) until a target is chosen. After that it
  shows a header strip with the target and a "Change website" button, then renders `children(targetAsWebsite(t))`.
- Keeps the choice in the URL hash, so a link opens the same website for anyone who can see it:
  `#/competitors?scope=any&target=ext-3f9a0c1b2d4e5f60` (helpers `getResearchScope` / `setResearchScope` in
  `src/utils/router.ts`, using `history.replaceState`).
- Also remembers the choice per module in `localStorage` (`sitelift_research_scope_<module>`).
- Choosing another project in the header switches back to "This project".

### How Competitors and Market should treat `website.external`

- There is no Search Console, Analytics, tracked keywords or brand terms. Hide or explain those panels; do not
  call the Google endpoints.
- Seed keywords come from `website.external.keywords` and competitor domains from `website.external.competitors`.
  Country and language come from `website.defaultCountry` and `website.defaultLanguage`.
- Store results under the target id as usual. They are deleted with the target.
- Label data as Measured (crawled by us), Third party (APIs) or Estimated (models), as elsewhere in the app.

## Site audit specifics

- External audits: no schedule, robots.txt is always respected, at most 2 parallel requests, and no URL
  Inspection. The Indexing tab explains that Google shares indexing data only with the verified owner.
- Limits: 2 external audits running per workspace and 20 starts per user per day (UTC), counted in
  `data_dir()/modules/_external_audits.json`. Project audits are not limited.
- Extra phases for every audit:
  - `history`: lost URLs. Up to 500 archived HTML URLs are read from the Wayback Machine, and up to 200 that the
    crawl did not find are checked live. Pages that now return 404 or 410 are listed with a suggested redirect.
    Settings: `lostUrls`, on by default. The CDX query is filtered and collapsed on the archive's side
    (statuscode 200, text/html, one row per URL key). archive.org is often slow: each try gets its own request
    step (up to 45 s), a timeout or 5xx answer is retried once with a lighter query (150 rows), and when that
    also fails the check is skipped without affecting the rest of the audit. It can then be retried on its own
    from the Domain tab (`POST /api/audit/<id>/lost/retry`, called until `done`; latest finished run only).
  - `domain`: domain health through `domain_facts`.
- New issues:
  - `lost_urls` (warning, redirects).
  - `cert_expiring` (21 days or less) and `domain_expiring` (30 days or less): warnings in HTTPS and security.
  - `spf_missing`, `dmarc_missing` and `security_headers`: information only, not scored.
- New read endpoints: `GET /api/audit/<id>/domain` and `GET /api/audit/<id>/lost`.
- Several audits are kept per website (30 by default, the newest 3 with full link and page detail). Each can be
  named, opened, deleted and compared with any other: `POST runs/rename`, `POST runs/delete`.
- An audit covers the whole website, only the pages in its sitemap (`POST start {mode: 'sitemap', sitemap?}`) or only a
  pasted list of URLs (`{list}`). The run stores `mode` (`site`, `sitemap`, `list`) and `listKey`; audits are compared
  automatically only with audits of the same mode and key. Sitemap and list audits follow no links, so click depth,
  orphan pages and lost URLs are left out. A sitemap audit that finds the sitemaps itself counts as the website's
  latest result; one with a named sitemap address, like a list audit, does not. The schedule counts whole-website
  audits only.
- Links to other websites are checked in their own phase (`extlinks`). Answers such as 403 or 429 count as
  "could not verify", not as broken.
- JavaScript is not run. Pages whose content is added in the browser are listed (`js_rendered`), left out of the
  content checks, and a notice explains the alternatives.
- `AuditHome.tsx` has two tabs. "All websites" (`#/site-audit`, opens first) lists the websites with finished audits
  (`GET /api/audit/reports`), with view, download, rename, audit again and delete on each card. "New audit" takes any
  address or a project. Running audits are shown above the cards and are driven from there. "This domain"
  (`?scope=project`) is the audit of the project chosen in the header. `?scope=any&target=ext-...` opens another website;
  Back returns to the list. The settings of an audit open in a pop-up (`SettingsDialog.tsx`).
- Homepage screenshots (computer and phone, `audit_shots.php`) are shown on the page of a single audit and in its visual
  report, not in the list of reports. Every audit takes them once: by PageSpeed Insights when a Google API key is
  saved, else (or when that fails) by the free public API of Microlink (`api.microlink.io`), which receives only the
  public homepage address, needs no key and allows a few pictures a day (after HTTP 429 it is left alone until the
  allowance is back). They are stored in the run folder, served by `GET /api/audit/<id>/shot/<desktop|mobile>?run=` and
  not taken again until the next audit. When the newest audit has none, opening it asks for them with
  `POST /api/audit/<id>/shots` (retried after 6 hours and then less often when it fails); until then the picture of the
  newest audit that has one is shown.
- When no screenshot service answers, the audit keeps a cleaned copy of the homepage (`page.html.gz` in the run folder:
  no scripts, frames or redirects; lazy images and hidden animation parts switched on). It is served by
  `GET /api/audit/<id>/homepage?run=` with a sandbox policy and shown inside the computer and phone frames at 1280 and
  390 px, so every website that sends real HTML has a picture without a key or a daily limit. A page built by
  JavaScript or one that refuses the request gets the drawn picture and a note. Real screenshots replace the copy as
  soon as a service answers.
- "Download report" offers a visual report (HTML or PDF, with the agency's branding or without any company or tool
  name) and the data as one Excel workbook: an overview, the list of all issues with links, one tab per group of
  similar issues, then the complete tables. A single group gets one tab per issue. For other tools there is a ZIP with
  one CSV per group, and single CSV files (`GET export/options`, `GET export/<kind>`).
- The visual report (`auditPresentation.ts`) is built from fixed A4 pages. Its page heights are planned in
  `ROOM`; check every page in portrait and landscape after changing texts or font sizes.

## Test-only settings

Never set these in production:
- `SITELIFT_ALLOW_LOCAL_FETCH=1` allows `127.*` and `localhost` targets on any port, so a local fixture site can be
  crawled.
- `SITELIFT_TEST_ENDPOINTS=http://127.0.0.1:8174` sends DoH, the RDAP bootstrap and CDX calls to a local fixture
  server. It is honoured only together with `SITELIFT_ALLOW_LOCAL_FETCH=1`.
