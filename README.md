# Sitelift SEO

Private SEO monitoring for your websites: Google Analytics 4 and Search Console data, keyword rank tracking, declining-page detection, an activity planner and monthly reports.

- **Frontend:** React 19, Vite and Tailwind v4, in `src/`.
- **Backend:** a small PHP 8.1+ JSON API in `public/api/` that runs on ordinary shared hosting.
- **Storage:** JSON files kept outside the web root, so no database is needed.

## Deploy (shared hosting, e.g. Hostinger)

1. Run `npm ci && npm run build`.
2. Upload the contents of `dist/` to the domain's document root.
3. Open the site. The first visitor creates the administrator account.
4. Connect Google in **Settings → Google** with a service account or Google sign-in (OAuth). The page compares the two.

Data is stored in `../../sitelift-data` relative to `api/`, which keeps it outside the web root. If that folder isn't writable, the app falls back to `storage/`, which `.htaccess` protects. You can override the location with the `SITELIFT_DATA_DIR` environment variable.

## Connect Google (service account)

1. In Google Cloud, create a service account and download a JSON key.
2. Upload the key in **Settings → Google**.
3. Enable the Search Console API, the Google Analytics Data API and the Google Analytics Admin API. The app gives you one-click links for these.
4. Add the service-account email as a user in Search Console and as a Viewer in GA4.
5. On **API Connection**, pick the properties for each website. Sitelift imports the last 180 days, then refreshes the data daily and keeps the older days for a year (Settings, Storage).

## Scheduler (automatic syncs)

A server-side scheduler keeps the data fresh even when no one has Sitelift open:
- **Google sync:** Search Console and GA4 data for every connected website, once a day after the sync hour (03:00 by default, in the website's timezone).
- **Keyword rank checks:** on each website's cadence (weekly, monthly or on demand), with your SERP provider or Search Console estimates.
- **Retention cleanup:** once a day, using the limits in **Settings → Data Retention**.

Insights, activity plans and monthly reports are prepared in the browser the next time someone opens Sitelift.

### Scheduling sets itself up

Sitelift needs something to start it every hour. It sets this up by itself, in layers, with no work in the hosting panel. **Logs → Sync & Cron → Scheduling** shows which layers are active, and **Set up automatically** checks them again (this also runs after the first admin account is created and once a day).

1. **System cron.** When PHP may run the `crontab` program, Sitelift adds one hourly line to the account's crontab, tagged `# sitelift:<install id>`. Other lines are never changed. If an hourly cron job already runs Sitelift, nothing is added. Many shared hosts (including Hostinger) don't allow this, and the next layer takes over.
2. **GitHub Actions.** `.github/workflows/sitelift-cron.yml` opens the secret cron URL every hour (minute 7). Sitelift saves that URL as the repository secret `SITELIFT_CRON_URL` when **App Updates** has the repository and a fine-grained token with **Secrets: Read and write** and **Actions: Read and write** (in addition to *Contents: Read*). The secret is updated whenever the update source is saved or the cron URL is renewed. The site must be reachable on a public `https://` address. Without the secret (forks, unconfigured repositories) the workflow does nothing. GitHub can delay scheduled runs, and pauses them in public repositories after 60 days without activity; Sitelift turns a paused workflow back on when its token allows it.
3. **Visit fallback.** When nothing has run for 2 hours, the next signed-in app load starts a run in the background (PHP-FPM, LiteSpeed/Hostinger, or a short loopback request to the cron URL).

### Manual setup (fallback)

If no automatic layer is active, open **Manual setup** on the same page:
- **Cron job:** on Hostinger, **hPanel → Advanced → Cron Jobs**, choose "every hour" and use the command shown, for example:

  ```bash
  php /home/USER/domains/example.com/public_html/api/lib/cron-cli.php
  ```

  Add `--force` to run every task now, or `--site=<website id>` for one website.
- **Cron URL:** let any cron service open the secret URL (`https://example.com/api/cron/run?token=…`) every hour.

The page also shows the last runs, the next sync time and a **Run now** button, and lets an administrator change the sync hour, turn the scheduler off or create a new cron URL. Environment variables: `SITELIFT_AUTO_CRON=0` stops Sitelift from editing the crontab, and `SITELIFT_PUBLIC_URL` sets the public address when the app runs behind a proxy.

## Updating from GitHub (App Updates)

You can update a deployed Sitelift from the **App Updates** page in the sidebar. Admins only.

The update source is filled in already: repository `narendersinghh/Sitelift-SEO`, latest commit on branch `main`. Change it under the **Update source** tab if you fork the app or want another branch. **Use default source** puts it back.

1. Click **Check for updates**, then **Install**.
2. For a private repository, add a fine-grained token with *Contents: Read-only* under **Update source**. The token is stored only on the server. Add *Secrets: Read and write* and *Actions: Read and write* to let Sitelift schedule itself through GitHub Actions (see Scheduler).

Updates need no GitHub Action. The built app is committed in the repository's `release/` folder, and the updater installs that folder from the commit (or release) it downloads. After changing the code, run `npm run release` and commit `release/` together with the source.

Before replacing any files, the app backs itself up to `sitelift-data/backups/`. It keeps the last three backups, and you can restore any of them from the same page. The new files are copied first and then swapped in one go; if anything fails, the installed version stays as it was. The scheduler also keeps a daily copy of users, settings, projects, tasks and reports for 7 days in `sitelift-data/backups/daily/`. The data folder is never touched.

## Local development

```bash
npm install
npm run build        # builds dist/ (the API is copied from public/)
npm run release      # builds release/, the folder App Updates installs; commit it with your changes
npm run api          # PHP API + built app on http://127.0.0.1:8099
npm run dev          # Vite dev server on :5173, proxies /api to :8099
```
