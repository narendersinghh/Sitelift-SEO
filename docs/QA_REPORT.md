# QA report: full app sweep (errors, UI and UX, small text)

Date: 2026-12-06. Build tested: release commit `41e7016` (HEAD at the start), then the working tree with the fixes below.

## How it was tested

- Build: read-only copy of HEAD (`git checkout-index`), `vite build`, served with `php -S` and a copy of the realistic synced data (one project, Digital Nil, with GA4 / Search Console data but no Google credentials on the server).
- Second data copy with an empty workspace (fresh setup, no projects, no Google) for first-run and empty states, and a third with no users at all for the setup screen.
- Roles: users created through the Users API as admin: viewer (all projects), editor, client (viewer limited to one project) and manager (limited to a second project).
- Sandbox has no internet, so Google, SERP, AI and GitHub calls fail.
- Scripts (reusable, in the session scratchpad `qa/` folder):
  - `sweep.cjs`: logs in, visits every route and every capsule sub-tab at 1366 / 1024 / 390 px, prints console errors, page errors, failed requests (>= 400), error boundaries, blank screens, horizontal overflow, text under 12 px (and under 11 px), em dashes and raw error text per screen.
  - `actions.cjs`: main actions (add / edit / delete project, filters, page detail modal, date picker, add keyword, research and GSC import modals, AI data fetch, insights re-evaluate, generate plan, new / delete task, pipeline export CSV, category rules, add user, settings key test, AI test, run automation, connections, sync, updates, audit / competitors / market runs, logout).
  - PHP: every `php -S` log was checked for `PHP Warning / Notice / Deprecated / Fatal` and `Sitelift:` lines, and the data folders for a backend error log.
- Screenshots: `qa/shots/sweep-<label>/` (per route, width and sub-tab), `qa/shots/actions/` (HEAD), `qa/shots/actions-wt/` (after fixes).

## Summary

| Severity | Found | Fixed | Left for owner |
|---|---|---|---|
| Blocker | 0 | 0 | 0 |
| Major | 5 | 4 | 1 |
| Minor | 12 | 8 | 4 |
| Polish | 9 | 5 | 2 (2 more need no change or are a design call) |

No console errors, page errors, error boundaries, blank screens, unexpected failed requests or PHP warnings were found on any screen for any role on the release build. The only failed requests are the expected offline ones (Google not connected, 400 / 422), and the app shows them as friendly messages. "Pages showing errors" could not be reproduced on the release build; the problems found are wrong or empty values, hand-made dialogs, unclear messages and small text.

## Issues

Status: **fixed** (in this pass) or **left for owner** (file is owned by another agent right now).

### Major

1. **Empty status badge and empty timezone / brand terms for projects saved without those fields** (Overview, Websites, Market brand share). Steps: open Overview or Websites with a project record that has only id, name and domain (older versions, imports, API). An empty green pill shows next to the name, an empty yellow pill on the Websites card, Timezone is blank and Brand Keywords is an empty list. Root cause: `storage.getWebsites()` returned raw records; screens assume `status`, `timezone` and `brandTerms` exist. Screenshot: `sweep-admin/1366-dashboard.png`, `sweep-admin/1366-websites.png`. **Fixed**: `src/services/storage.ts` fills defaults (status active, timezone empty = workspace default, brand terms []) without changing object identity for complete records; Websites card shows "Default (Asia/Kolkata)" and "None set. Add them with Edit ..."; Overview only shows a status badge for non-active projects.
2. **Hand-made dialogs without focus trap, Escape, `role="dialog"` or a portal** (Websites add / edit / delete, Users add / edit / delete, Activity Planner new task and date range, App Updates install / restore). The overlay did not cover the sidebar (sidebar stayed clickable behind the dialog), keyboard focus could leave the dialog and screen readers did not announce it. Screenshot: `actions/01-add_project_modal.png`. **Fixed**: all converted to the shared `ui/Modal` (portal, focus trap, Escape, focus return, labelled by their heading; forms do not close on backdrop click). Files: `WebsitesView.tsx`, `UsersView.tsx`, `ActivitiesView.tsx`, `UpdatesView.tsx`.
3. **New task could not be created without a description, with no hint why** (Activity Planner > New Task). Steps: enter a title, click Create Activity: the browser blocks on the description ("Please fill out this field") although nothing marks it required and the save code treats it as optional. Screenshot: `actions-wt/13-activities_new_task_submit.png`. **Fixed**: description is optional (marked "(optional)"), title marked with *, all labels linked to their fields.
4. **Text under 12 px across the app** (the user's request). 677 class uses of 9 / 10 / 11 px in screens this pass may edit. **Fixed**: bumped by 1 px (`text-[9px]` -> 10, `text-[10px]` -> 11, `text-[11px]` -> 12) in 31 files; the three 9 px badges went to 11 px (Rank source badge, Activity preset badge, Brand query badge). Shared CSS (`src/index.css`) has no small sizes. 407 small-text uses remain in files owned by other agents (list below).
5. **Settings > Database & Reset confirmation is a hand-made dialog** (`src/components/SettingsView.tsx:1029`): same problems as 2. **Left for owner** (Settings): replace the `fixed inset-0` div with `<Modal labelledBy=...>` from `ui/Modal`.

### Minor

6. **API key test showed raw "Google answered HTTP 400"** (Settings > Google & Search APIs > Test key; offline it would say "HTTP 0"). Screenshot: `actions/39-settings_test_api_key.png`. **Fixed** in `public/api/lib/pagespeed.php`: "Google rejected this key: ...", "Could not reach Google from this server. Check the server's internet connection and try again." for no network, "Google could not check the key right now (error N)" otherwise.
7. **Missing values shown as an em dash or en dash instead of "n/a"** (All Pages "Not indexed" card and page modal position, Page detail modal CTR / position / clicks, Optimization Pipeline detail, Overview CTR, Google panel project id). **Fixed** in `AllPagesView.tsx`, `PageDetailModal.tsx`, `OptimizationPipelineView.tsx`, `DashboardView.tsx`, `GoogleConnectionPanel.tsx`.
8. **Overview cards for a project without Google or keywords** showed "CTR: —", "0 in Top 3 (0 in Top 10) +0 gains 0 drops". Screenshot: `manager-dashboard.png`. **Fixed**: "Link Search Console to see clicks", "No keywords tracked yet", no "+" on zero, singular / plural ("1 gain", "1 page losing traffic").
9. **Organic clicks change had no label** ("−12.7%" floating after CTR and impressions). **Fixed**: "−12.7% vs prev." with a tooltip, items wrap cleanly.
10. **Overview KPI cards were clickable divs** (not reachable by keyboard). **Fixed**: `role="button"`, `tabIndex`, Enter / Space.
11. **Users: you could click deactivate / delete on your own account** and only got a server error. **Fixed**: both disabled for your own row with a tooltip; icon buttons now name the user in their accessible label; password marked required when adding a user.
12. **Websites card: "Active" badge meant "selected"** while the status badge also says Active; "1 Keywords"; "Sessions & Clicks" did not say which period. **Fixed**: "Selected", singular / plural, "Sessions & Clicks (all data)" with tooltip; delete button has an accessible name; timezone and brand terms labels linked to their fields.
13. **Page titles did not match the sidebar / content**: "All Submitted Pages" (pages are not submitted; index status is not checked), "Google API Integrations" (sidebar: API Connection), Websites subtitle listed settings that do not exist. **Fixed** in `TopHeader.tsx` and the All Pages empty state.
14. **Site audit failure message ends with two periods** ("... public IP address.. Check the settings"). Screenshot: `actions/48-site_audit_run.png`. **Left for owner** (Site audit): `public/api/lib/audit_crawl.php:204` appends "." and `src/components/audit/AuditView.tsx:276` appends ". " again; drop one (trim trailing "." from `cur.error`).
15. **Market: "Google is not connected: No Google service account is connected yet ..."** repeats itself, and the "All impressions" KPI label wraps around its badge. Screenshot: `actions/50-market_run.png`. **Left for owner** (Market): in `public/api/lib/market.php` pass the Google message through without the "Google is not connected:" prefix; in `src/components/market/OverviewTab.tsx` put the "Measured" badge on its own line or `whitespace-nowrap` the label.
16. **Onboarding step text uses an em dash** ("Upload a service-account key or sign in with Google — works for all websites."). **Left for owner** (App): `src/App.tsx:220`, replace "— works" with ". It works".
17. **Small SVG chart labels** (9 to 10 px) in `src/components/market/charts.tsx:100-223`, `src/components/competitors/charts.tsx:77`, `src/components/audit/ui.tsx:338-358`. **Left for owner** (Market, Competitors, Site audit): use `fontSize={11}` minimum.

### Polish

18. Browser tab title used an em dash ("Sitelift SEO — Digital Nil"). **Fixed** in `index.html`.
19. Em dashes in UI text: Google panel help ("for each website — Sitelift lists ..."), client secret placeholder, "— Select a property —", "One source needs attention — use ...". **Fixed** in `GoogleConnectionPanel.tsx`, `ConnectionsView.tsx`.
20. "1 task(s) run" in run summaries. **Fixed** in `SyncLogsView.tsx`, `services/cronEngine.ts`, `services/automationRunner.ts`, `public/api/lib/cron.php`.
21. Users screen used teal for its header icon, buttons and focus rings while the brand colours are black / #101ec5 / #f5d708. **Fixed**: switched to the blue scale (blue-600 = #101ec5).
22. Overview at 1024 px scrolled sideways by 8 px: the "0 Critical" badge did not fit next to "Declining pages" in the narrow card; the clicks row also left a dangling "•" when it wrapped. Screenshot: `sweep-wt/1024-dashboard.png`. **Fixed** in `DashboardView.tsx`: header wraps, the Critical badge only shows when there are critical pages, separators replaced by spacing.
23. Activity log shows a report title with an em dash ("SEO Performance Report — November 2026"): historical data written by an older version; new titles use a colon (`reportGenerator.ts:385`). No change needed.
24. Keywords bulk delete confirm says "remove 1 selected keywords" (`src/components/KeywordsView.tsx:177`). **Left for owner** (Keywords): pluralize.
25. Server messages say "Go to Settings → Google Connection"; the Settings tab is named "Google & Search APIs" (the panel inside it is "Google connection"). Messages come from `public/api/lib/google.php`, `cron_google.php` and `market.php`. **Left for owner** (Google / Market): use "Settings > Google & Search APIs" and no arrows.
26. Activity Planner board has no page-level empty state that points to "Generate Monthly Plan" when the month is empty (each lane says "No tasks in this lane"). Not changed (design call).

## Text under 12 px left in files owned by other agents

407 uses of `text-[8-11px]` or SVG `fontSize` 8-11 (counts per file):
SettingsView.tsx 29, integrations/KeywordDemandPanel.tsx 28, KeywordResearchModal.tsx 28, settings/IntegrationsSettings.tsx 25, reports/brandingControls.tsx 20, audit/OverviewTab.tsx 20, KeywordsView.tsx 18, competitors/SetupTab.tsx 15, reports/CompanyProfileSettings.tsx 14, audit/PageDetailModal.tsx 14, market/IdeasTab.tsx 13, market/charts.tsx 12, market/DemandTab.tsx 12, audit/ui.tsx 12, market/TopicsTab.tsx 10, competitors/charts.tsx 9, competitors/MethodTab.tsx 8, audit/SpeedTab.tsx 8, research/ResearchScope.tsx 7, reports/DesignLibrary.tsx 7, market/ui.tsx 7, market/BriefTab.tsx 7, competitors/ui.tsx 6, competitors/ProfilesTab.tsx 6, reports/reportUi.tsx 5, competitors/PageCompareModal.tsx 5, audit/DomainTab.tsx 5, audit/AuditView.tsx 5, integrations/TrendsEmbed.tsx 4, competitors/KeywordsTab.tsx 4, competitors/AiSummaryBox.tsx 4, audit/IssuesTab.tsx 4, audit/IndexingTab.tsx 4, reports/builder/StepDesign.tsx 3, market/SettingsTab.tsx 3, market/OverviewTab.tsx 3, competitors/OverviewTab.tsx 3, competitors/HeadToHeadTab.tsx 3, audit/SettingsTab.tsx 3, audit/PagesTab.tsx 3, market/MarketView.tsx 2, competitors/GapsTab.tsx 2, competitors/CompetitorsView.tsx 2, reports/builder/PresetPicker.tsx 1, reports/builder/BusinessCard.tsx 1, projects/BusinessProfileEditor.tsx 1, integrations/VolumeBits.tsx 1, competitors/FeaturesTab.tsx 1 (all under `src/components/`).

Same sweep for each owner (run in this order so sizes do not cascade):
`perl -pi -e 's/text-\[11px\]/text-[12px]/g; s/text-\[10px\]/text-[11px]/g; s/text-\[9px\]/text-[10px]/g' <files>`, then raise any 10 px badge to 11 px and SVG `fontSize` 9 / 10 to 11.

## Sweep results (fixed working-tree build)

- `sweep.cjs` all routes and sub-tabs at 1366 and 390 px (106 screens) plus all routes at 1024 px: 0 console errors, 0 page errors, 0 failed requests, 0 error boundaries, 0 blank screens, 0 raw error texts, 0 overflow screens.
- Text under 11 px is left only on Keyword Tracking, Competitors, Market Analysis and Settings (owned by other agents). Screens owned by this pass have no text under 11 px; 11 px remains only for badges, table headers and other deliberate small labels.
- Em dashes left: only in historical Activity log entries (old report titles).
- `actions.cjs` (52 checks): all dialogs open as `role="dialog"`, validation messages show, offline Google / AI / audit / market calls end in friendly messages, CSV export downloads, no console errors other than the expected 400 / 422 for Google not connected.
- PHP: no warnings, notices or fatals in any `php -S` log, no backend error log written.
- `tsc --noEmit`: clean on HEAD plus these changes. On the live tree only `src/components/reports/brandingControls.tsx` fails (reports work in progress). Engine suite 135/135 and report-builder suite 104/104 pass on HEAD plus these changes; on the live tree they fail inside `src/components/reports/themes.ts` (reports work in progress).
