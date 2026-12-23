# Sitelift SEO: status and roadmap

_Last reviewed: 6 December 2026_

This is based on a full code audit and a browser test of every screen on desktop and mobile. Status legend:
- ✅ done in this update
- 🔜 next
- 🗓 later

## 1. Fixed in this update

| Area | What changed |
|---|---|
| Data tables | Related columns merged into two-line cells. Low-priority columns hidden on phones, with details in row popups. All +/− values use one formatter, so "--1", "+-5" and "-0" no longer appear. |
| Reports | Client-ready monthly report with your company branding, more sections, notes per section, print/PDF, HTML and CSV export. See §2. |
| Company profile | Settings → Company holds the details of the agency preparing reports: logo, contact details, brand colour, footer. |
| App Updates | Update from GitHub with one click. The source is preset to this repository (change it under Update source). The built app is committed in `release/`, so no GitHub Action is needed. Automatic backup and one-click rollback. |
| Logo | New mark and wordmark, favicon. |
| Honest data | Removed numbers and labels the app made up (pipeline page details, fallback positions, "detected" SERP features, "Data-verified" badges, rank #15 for unranked keywords). Index status is now "not checked" instead of a fake 100%. |
| Automation | Insights and tasks are generated once per site per month instead of on every run, with no more duplicates. AI suggestions arrive as "suggested". |
| Dates and maths | Month windows are correct in IST. Average positions are weighted by impressions. Brand detection falls back to the domain name. |
| Security | Login lockout per account, counting failed attempts only. Sessions are revoked when a password changes. File locking on sessions and throttling. No internal errors leak to the browser. Limits on rank-check API calls. Content-Security-Policy, HSTS and Permissions-Policy headers. Config and backup files are blocked from the web. |
| Project access | "Project access" on a user is now enforced on the server. A user limited to some websites only receives and can only change those websites' data. Workspace settings, users, Google connection, App Updates and reset need an administrator with access to all projects. |
| Safe saving | Saves are merged per record on the server, so two people (or two tabs) editing different items no longer overwrite each other. A small indicator shows "Saving…" and any failed save with a Retry button. Unsaved changes are kept in the browser and re-sent after a sign-in or network problem. |
| Speed | Screens load on demand, so the first load is about half the size it was. The API Connection page caches the Google property list for 15 minutes and no longer re-matches GA4 and Search Console on every visit. Use "Change properties" or "Test access again" to refresh. |
| Report wording | Reports contain no em dashes. Missing values show "n/a". |
| AI & Search Visibility | New page and report section:<ul><li>Traffic from AI assistants (ChatGPT, Gemini, Perplexity, Copilot, Claude…) via GA4's AI Assistant channel.</li><li>Google's own branded vs non-branded split.</li><li>Discover, News, Image, Video and Lens results.</li><li>Import of Search Console's Generative AI report (AI Overviews and AI Mode clicks). Google does not offer that report through its API yet.</li></ul> |
| Per-project Google account | Each project can use the workspace Google connection, its own service-account key, or its own Google sign-in. |
| Tabs and badges | Tabs are wrapping, selectable capsules everywhere, and badges no longer break onto two lines or float in the middle of a card. |
| Server-side scheduler | Google syncs, keyword rank checks and retention cleanup run on the server from an hourly cron job (`api/lib/cron-cli.php`) or a secret cron URL, even when no one is signed in. Logs, Sync & Cron shows the scheduler status, recent runs and the next sync, with Run now, the sync hour and an on/off switch. The app tells you when new data arrived in the background. Insights, activity plans and reports are still prepared in the browser. |
| Automatic scheduling | No hosting panel setup. The app adds an hourly line to the account's crontab where PHP allows it, stores its cron URL as a GitHub Actions secret for the included `sitelift-cron.yml` workflow (uses the App Updates repository and token), and falls back to signed-in visits. Logs, Sync & Cron shows each layer with a "Set up automatically" button. |
| Logs | One Logs page with tabs: Sync & Cron for everyone; Activity and Errors for full administrators. Activity: sign-ins, user and access changes, Google connections, scheduler and update actions, data saves; kept for a configurable number of days (default 90). Errors: backend exceptions, warnings and 5xx responses, scheduler failures, browser errors, failed API calls, save conflicts; deduplicated, secrets removed, bulk resolve or delete, txt download. |
| Report customization | Several saved company profiles, each with fonts, five colours, three logo variants and a default design. Per report: profile, design, branding overrides, section order, and excluding metrics, keywords, pages and queries. |
| Report designs and PDF | Six designs (Classic, Modern, Minimal, Bold, Executive dark, Editorial). PDF in portrait, landscape or one continuous page with no page breaks, with page headers, footers and page numbers. |
| Rank estimates by market | The built-in rank engine uses Search Console data for each keyword's own country and device. Every rank is labelled Est. (Search Console estimate) or Live (rank provider check), in the app and in reports. |

## 2. What the report now contains

The cover carries your company details. Sections, in order:
- Executive summary: KPIs, with an auto-written narrative of wins, losses and the work done.
- Traffic trend chart: this month vs last month.
- Top pages and top queries, with branded vs non-branded split.
- Keyword ranking distribution, gainers and losers.
- Declining pages and the recovery plan.
- Work completed, work in progress and next month's plan.
- Optimization wins.

Each section can be turned on or off, reordered, and given your own commentary. Export as print/PDF, a self-contained HTML file, or CSV.

## 3. Known gaps, by priority

### 🔜 Next (highest value)

1. ✅ **Server-side scheduler.** Done: see §1. Still to do: prepare insights, activity plans and monthly reports on the server too. _Effort: M._
2. ✅ **Keep full history.** Done: the first sync of a property fetches 180 days, later syncs replace the last 90 days and keep everything older (up to 160,000 rows per project and source, oldest days dropped first). Still to do: import up to 16 months from Search Console. _Effort: M._
3. **Accurate site totals.**
   - Sessions are summed from page-level GA4 rows, which over-counts sessions that view several pages.
   - Search Console totals are summed from query rows, which under-counts because Google hides anonymised queries.
   Fetch the totals separately. _Effort: S–M._
4. **Roles.** Per-website access is now enforced (see §1). Still to do: Manager and read-only Viewer roles. _Effort: S–M._
5. **Keep API keys on the server.**
   - SERP and AI keys are currently sent to the browser.
   - Store them server-side and send AI calls through the server.
   _Effort: M._
6. **Scheduled email reports and alerts.** Monthly report emails to clients. Alerts for traffic drops, ranking drops and sync failures, by email or Slack. _Effort: M._
7. **Shareable read-only report links** for clients, with no login. _Effort: M._
8. **Indexing and Core Web Vitals.**
   - Use the URL Inspection and Sitemaps APIs for real index status.
   - Use the PageSpeed Insights / CrUX APIs for Core Web Vitals.
   _Effort: M._
9. **Charts and annotations** on the dashboard (for example "title changed on 12 Nov"), so wins can be tied to work done. _Effort: M._
10. **Rank tracking depth.** Store the top 10 results and SERP features from each check, and check beyond position 10 where the provider allows. (Live or estimate labels and per-market estimates: done.) _Effort: S–M._

11. **AI Overviews data by API.** When Google adds the Generative AI report to the Search Console API, fetch it automatically instead of importing the export. _Effort: S._
12. **URL Inspection and hourly data.** Index status for key pages, plus Search Console hourly data for the last 10 days. _Effort: S–M._
13. **AI-made report designs.** Describe a look and let the built-in AI create a new report design next to the six built-in ones. _Effort: S–M._

### 🗓 Later
- Two-factor login (TOTP) for staff.
- Full data backup and download.
- GA4 conversions broken down by event (key events).
- Competitor tracking and share of voice from stored SERP results.
- Backlink monitoring through a provider API (DataForSEO or Ahrefs).
- Technical site audit / crawler, run in small batches by the scheduler.
- AI content briefs built from the SERP top 10 and Search Console queries.
- Database storage (SQLite or MySQL) once data grows beyond a few sites × a year of history.
- White-label client portal on a custom domain.

## 4. Suggested phases

- **Phase 1 (1–2 weeks): reliable data.** Scheduler, history merge, accurate totals, keys on the server, roles.
- **Phase 2 (3–4 weeks): agency workflow.** Email reports and alerts, share links, charts and annotations, indexing and CWV, rank-tracking depth.
- **Phase 3: growth features.** Competitors, backlinks, site audit, content briefs, database storage, white-label portal.
