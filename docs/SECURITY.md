# Sitelift security review

Review of the PHP API (`public/api`), the SPA (`src`) and the Apache/LiteSpeed configuration
(`public/.htaccess`), December 2026. Each item says what was checked, what changed and what is left.
Items marked **[module files, not changed here]** are in files owned by other work streams
(`lib/modules.php`, `lib/audit*.php`, `lib/competitors*.php`, `lib/market.php` and their screens).

## Fixed

| Area | Finding | Fix |
| --- | --- | --- |
| Privilege escalation | Any signed-in user (even a viewer) could call `GET /api/google/oauth/start` and finish the callback, replacing the **workspace** Google account (the admin check only covered non-GET requests). The project-level `GET /api/google/site/{id}/oauth-start` had no `connections` check either. | `oauth/start` and its callback now need a full administrator; project `oauth-start` needs `connections` (`index.php`). |
| IDOR (Google data) | A user limited to some projects could call `google/fetch`, `google/extras`, `google/test` and `google/properties` with any Search Console URL / GA4 property id and read other clients' analytics through the workspace Google account. | `google_check_scope()` in `index.php`: for scoped users, fetch/extras need a project of theirs and only read the property linked to it; listing/testing properties needs `connections` or `projects`. |
| Authorization | Users with only `sync` (editors) could re-point a project's GA4 / Search Console link (`sitelift_ga_connections`, `sitelift_gsc_connections`) to another property and then sync it. | `state_check_connections()` (`state.php`): changing the linked property needs `connections` or `projects`; status updates written by syncs stay allowed. |
| Secrets | `GET /api/state` returned the SERP API key, Bright Data token, Google API key (PSI/CrUX), legacy OAuth secret and SERP headers to every signed-in user, including viewers and clients limited to one project. | These fields are masked (`••••••••` + last 4) on every read and in save responses; a save that sends the mask back keeps the stored value (`STATE_SECRET_FIELDS`, `state.php`). The test buttons accept the mask and use the saved key. |
| CSRF | The only check was "Content-Type contains `application/json`", which `text/plain; x=application/json` satisfies (a CORS-safelisted type, so no preflight). The session cookie path was `/`, so it was also sent to the WordPress site on the same domain. | `csrf_check()` (`core.php`): exact `application/json` media type, `Sec-Fetch-Site: cross-site/same-site` refused, `Origin` (or `Referer`) must match the host. The SPA needs no change (same-origin `fetch`/`sendBeacon` send these headers). The cookie is now scoped to the app folder (`cookie_path()`); the old `/` copy is removed on the next sign-in/sign-out. |
| Cost abuse | `POST /api/serp/test-connection` was open to every user with no limit and used the saved (paid) key when none was sent. | Needs `settings`, 20 tests per hour per user. |
| Rate limiting | `throttle()` pruned every key with the window of the current call, so a 10-minute login check erased the hits of hourly limits (SERP 600/h, site scans, scheduler URL). | Each key keeps its own window (`__w` in `throttle.json`); 429 answers send `Retry-After`. Google syncs (`google/fetch`, `google/extras`) are limited to 900 per hour per user. |
| Account enumeration | A login for an unknown email answered ~60 ms faster than a wrong password (no bcrypt). | A dummy `password_verify` runs for unknown emails. |
| Sessions | A new sign-in left the browser's previous session token valid on the server. | The previous token is revoked when a new session is created (`create_session`). |
| Info leak | `GET /api/health` showed the PHP version and storage layout to anyone. | Details only for signed-in full administrators. |
| Data loss | A save of the wrong shape (a map for a list, plain text) or an empty `replace` could drop every project record, also from a viewer, because only the sent records were checked. | `state_check_result()` (`state.php`) checks the merged result under the lock: shape, records of projects outside the user's scope, project and Google link permissions. |
| Accounts | The own password or email could be changed on `/api/users/<id>` without the current password; users limited to projects could list every colleague's email and role; two changes to `users.json` at once could undo each other. | `currentPassword` is required and throttled; scoped users get names only, and only of people on their projects; `user_change()` writes one user under a lock. `POST /api/auth/logout-others` signs out all other devices. |
| Deleted projects | The project's own Google key or sign-in stayed on the server. | Removed with the project; its synced data moves to `backups/deleted-projects` and is removed after 30 days. |
| Updater | `rollback` accepted `.`/`..` style ids (regex allowed leading dots). | Backup ids must start with a letter or digit; updater cURL calls are limited to http(s). |
| Headers | JSON responses had no `nosniff`/CSP when the host does not apply `.htaccess` headers. | `json_send()` adds `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. `index.html` also gets `Cross-Origin-Opener-Policy: same-origin-allow-popups` (keeps the Google sign-in popup working). |
| .htaccess | The rule denying `.json/.log/.zip/.env…` was inside `<IfModule mod_headers.c>` (no protection without mod_headers); dotfiles were not denied; logos/icons without a hash were cached as `immutable` for a year. | Deny rules moved out and dotfiles / `.ini` / `.tmp` added; `immutable` only for hashed files via `assets/.htaccess`; icons cached 7 days; Brotli added next to Deflate. |
| Outbound HTTP | `http_request()` accepted any cURL protocol. | Limited to http/https (all call sites use fixed https hosts). |

## Checked, no change needed

- **Passwords**: `password_hash(PASSWORD_DEFAULT)` (bcrypt), minimum 8 characters, current password required to change it; a password change or deactivation signs out the user's other sessions. No email-based reset flow exists (administrators set passwords).
- **Login throttling**: failed attempts only, 20 per IP and 8 per account per 10 minutes, stored in the data folder (`throttle.json`); password change 8 per 10 minutes.
- **Session cookie**: random 256-bit token, only its SHA-256 is stored; `HttpOnly`, `Secure` on HTTPS, `SameSite=Lax` (Strict would drop the session on the Google OAuth return redirect). Logout deletes the server session and the cookie.
- **CORS**: the API sends no `Access-Control-*` headers, so cross-origin JSON requests fail their preflight.
- **Route authorization**: every route calls `require_user()`; users, Google workspace credentials, scheduler, updater and workspace reset need a full administrator; state saves check `STATE_KEY_PERMS` and project scope (`state_merge`/`state_patch` never write records outside the user's projects); logs need `logs` + all projects.
- **Paths**: state keys `^sitelift_[a-z0-9_]{1,60}$`, upload parts `[a-z0-9]{8,40}` + numeric part, module folders strip everything but `[a-z0-9_-]`, lock names sanitised, updater zip entries with `..`, absolute or backslash paths are rejected.
- **Limits**: state saves ≤ 160 MB (parts ≤ 16 MB, ≤ 64 parts), anonymous error reports 10 per 10 minutes per IP.
- **SSRF**: site scan pins each hop to a checked public IP (`sitescan_public_ip` + `CURLOPT_RESOLVE`, ports 80/443, no credentials in URLs, 4 hops, 1.5 MB). `serp.php`, `pagespeed.php`, `google.php`, `updater.php` only call fixed provider hosts (`serp_test` refuses custom endpoints). The updater follows redirects by hand and drops the GitHub token when the origin changes.
- **Command execution**: only the crontab installer (`cron_exec`), with `proc_open` argument arrays or `escapeshellarg`; no `eval`, `unserialize`, `system` or `shell_exec`.
- **XSS**: the report HTML (`reportHtml.ts`) escapes every interpolated value through `esc()`/the editor helper, colours through `safeColor`, logos through `safeLogoUrl`; the OAuth callback page escapes the message and builds its script payload with `json_encode`. React renders everything else as text. CSP (`script-src 'self'`) blocks inline script.
- **Errors**: `display_errors` is off, the exception handler answers a generic message, paths in logged traces are made relative, secrets are redacted from logs (`logs_redact`).
- **Data folder**: outside the web root when possible (`…/domains/<domain>/sitelift-data`), otherwise `storage/` with its own deny `.htaccess` plus the rewrite rule; files written `0600`, folders `0700`. `api/lib/` is denied by rewrite and its own `.htaccess`. The release layout (`release/`) mirrors `dist/`.

## Residual risks and recommendations

- **AI API key in the browser**: the AI provider is called directly from the browser, so `aiSettings.apiKey` must stay readable by signed-in users (it is not masked). Moving AI calls behind a PHP proxy (with a public-address check for custom endpoints) would keep it server-side.
- **Updater integrity**: downloads come over HTTPS from the GitHub API (commit mode pins the commit SHA), but packages are not signed. Only full administrators can install or change the source.
- **Host header**: `base_url()` trusts `Host`; the scheduler stores its public base URL from signed-in requests (`cron_host_trusted`). On shared hosting the virtual host is selected by `Host`, so a forged value does not reach the app; set `SITELIFT_PUBLIC_URL` behind a proxy.
- **Session lifetime**: absolute 12 hours (30 days with "remember me"), no idle timeout.
- **CSP**: `style-src 'unsafe-inline'` is needed by React inline styles; a custom AI endpoint is blocked by `connect-src` unless added there.
- **Scheduler visit fallback** without PHP-FPM/LiteSpeed sends the cron token in a loopback request to `base_url()`.
- **[module files, not changed here]** Sampled: audit, competitor and domain fetchers use the `sitescan_public_ip` + `CURLOPT_RESOLVE` guard; third-party keys are masked (`cmp_keys_public`, `market_settings_public`); expensive jobs are throttled per project (`audit-start` 20/h, `cmp-run` 10/h, `market-volumes` 5/h, `market-ai` 30/h). `module_write()` in `modules.php` writes without a lock and creates folders `0775` (the rest of the data folder is `0700`); consider `LOCK_EX` + `0700`. The audit crawl start limit is per project, not per user.
