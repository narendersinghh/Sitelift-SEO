# Sitelift SEO

Private SEO monitoring for your websites: Google Analytics 4 and Search Console data, keyword rank tracking, declining-page detection, an activity planner and monthly reports.

- **Frontend:** React 19, Vite and Tailwind v4, in `src/`.
- **Backend:** a small PHP 8.1+ JSON API in `public/api/` that runs on ordinary shared hosting.
- **Storage:** JSON files kept outside the web root, so no database is needed.

## Deploy (shared hosting, e.g. Hostinger)

1. Run `npm ci && npm run build`.
2. Upload the contents of `dist/` to the domain's document root.
3. Open the site. The first visitor creates the administrator account.
4. Connect Google in **Settings → Google**. A service account is recommended.

Data is stored in `../../sitelift-data` relative to `api/`, which keeps it outside the web root. If that folder isn't writable, the app falls back to `storage/`, which `.htaccess` protects. You can override the location with the `SITELIFT_DATA_DIR` environment variable.

## Connect Google (service account)

1. In Google Cloud, create a service account and download a JSON key.
2. Upload the key in **Settings → Google**.
3. Enable the Search Console API, the Google Analytics Data API and the Google Analytics Admin API. The app gives you one-click links for these.
4. Add the service-account email as a user in Search Console and as a Viewer in GA4.
5. On **API Connection**, pick the properties for each website. Sitelift imports the last 90 days and then refreshes the data daily.

## Scheduler (automatic syncs)

A server-side scheduler keeps the data fresh even when no one has Sitelift open:
- **Google sync:** Search Console and GA4 data for every connected website, once a day after the sync hour (03:00 by default, in the website's timezone).
- **Keyword rank checks:** on each website's cadence (weekly, monthly or on demand), with your SERP provider or Search Console estimates.
- **Retention cleanup:** once a day, using the limits in **Settings → Data Retention**.

Insights, activity plans and monthly reports are prepared in the browser the next time someone opens Sitelift.

Set up one hourly cron job. On Hostinger: **hPanel → Advanced → Cron Jobs**, choose "every hour" and use the command shown on the **Sync & Cron Logs** page, for example:

```bash
php /home/USER/domains/example.com/public_html/api/lib/cron-cli.php
```

Add `--force` to run every task now, or `--site=<website id>` for one website. If your host has no cron jobs, let any cron service open the secret cron URL from the same page every hour (`https://example.com/api/cron/run?token=…`). Until a cron job runs, Sitelift falls back to running these tasks after app visits and in the browser. The page also shows the last runs, the next sync time and a **Run now** button, and lets an administrator change the sync hour, turn the scheduler off or create a new cron URL.

## Updating from GitHub (App Updates)

You can update a deployed Sitelift from the **App Updates** page in the sidebar. Admins only.

1. Enter the repository as `owner/name`.
2. For a private repository, add a fine-grained token with *Contents: Read-only*. The token is stored only on the server.
3. Choose where updates come from:
   - **Latest release:** installs the release's `sitelift-dist.zip`.
   - **Latest commit on a branch:** installs the newest commit of a branch that contains the built app, normally `build`.
4. Click **Check for updates**, then **Install**.

Before replacing any files, the app backs itself up to `sitelift-data/backups/`. It keeps the last three backups, and you can restore any of them from the same page. The data folder is never touched.

The workflow `.github/workflows/sitelift-build.yml` produces the built files the updater installs:
- Each push to `main` refreshes the `build` branch.
- Each published release gets `sitelift-dist.zip` attached.

## Local development

```bash
npm install
npm run build        # builds dist/ (the API is copied from public/)
npm run api          # PHP API + built app on http://127.0.0.1:8099
npm run dev          # Vite dev server on :5173, proxies /api to :8099
```
