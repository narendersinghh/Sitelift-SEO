<?php
declare(strict_types=1);

/*
 * Site audit add-ons (docs/research/integrations-research.md 5.1, 5.2, 8.1, 8.2):
 * - "history" phase, Lost URLs: historic URLs of the host that answered 200 in the Wayback Machine and now
 *   answer 404/410 or fail without a redirect, each with a suggested redirect target (closest live URL by path);
 * - "domain" phase, Domain health: domain_facts() (RDAP, DNS over HTTPS, TLS certificate, security headers);
 * - limits for audits of research websites (external targets): at most AUDIT_EXT_MAX_RUNNING at once across
 *   the workspace and AUDIT_EXT_DAILY_PER_USER starts per user per day.
 * Outputs (run folder): lost.json, domain.json. Issues are added in finalize (audit_extra_issues).
 */

const AUDIT_LOST_SAMPLE = 500;      // historic URLs read from the Wayback Machine
const AUDIT_LOST_CHECK = 200;       // of those, checked live at most
const AUDIT_LOST_TIMEOUT = 45;      // seconds one Wayback CDX request may take (bounded by the step's time budget)
const AUDIT_LOST_TRIES = 2;         // a full query, then a lighter one after a timeout or a 5xx answer
const AUDIT_LOST_PAUSES = 5;         // pauses the website may ask for (429, 503); 3 in a row end the check
const AUDIT_LOST_NOTE = 'Lost URLs check skipped:';
const AUDIT_EXT_MAX_RUNNING = 2;    // audits of research websites running at the same time (workspace)
const AUDIT_EXT_DAILY_PER_USER = 20; // audits of research websites one user may start per day (UTC)
const AUDIT_EXT_STALE = 900;        // a running external audit untouched for 15 minutes no longer holds a slot

/* ------------------------------- Lost URLs ------------------------------- */

/** Path tokens for similarity: lower-case words of the path without file extensions. */
function audit_path_tokens(string $url): array
{
    $p = (string) (audit_url_parts($url)['path'] ?? parse_url($url, PHP_URL_PATH) ?? '/');
    $p = strtolower(rawurldecode($p));
    $p = (string) preg_replace('/\.(html?|php|aspx?|jsp|cfm)$/', '', $p);
    return array_values(array_filter(preg_split('/[^a-z0-9]+/u', $p) ?: [], fn($t) => $t !== '' && !in_array($t, ['index', 'www', 'html'], true)));
}

function audit_path_segments(string $url): array
{
    $p = (string) (audit_url_parts($url)['path'] ?? '/');
    return array_values(array_filter(explode('/', strtolower(rtrim($p, '/'))), fn($s) => $s !== ''));
}

/**
 * Closest live URL for a lost URL: shared leading folders and shared words in the path, else the home page.
 * $live: live, indexable URLs of the site (the first one whose path is "/" is the fallback).
 */
function audit_suggest_redirect(string $lost, array $live): ?string
{
    if (!$live) {
        return null;
    }
    $lt = array_unique(audit_path_tokens($lost));
    $ls = audit_path_segments($lost);
    $best = null;
    $bestScore = 0.0;
    $home = null;
    foreach ($live as $u) {
        $segs = audit_path_segments($u);
        if (!$segs) {
            $home ??= $u;
            continue;
        }
        $tok = array_unique(audit_path_tokens($u));
        $inter = count(array_intersect($lt, $tok));
        $union = count(array_unique(array_merge($lt, $tok)));
        $j = $union ? $inter / $union : 0.0;
        $cp = 0;
        while ($cp < count($ls) - 1 && $cp < count($segs) && $ls[$cp] === $segs[$cp]) {
            $cp++;
        }
        $score = 2 * $j + 0.5 * $cp;
        if ($score > $bestScore || ($score === $bestScore && $best !== null && strlen($u) < strlen($best))) {
            $bestScore = $score;
            $best = $u;
        }
    }
    return $bestScore >= 0.5 ? $best : ($home ?? $best ?? $live[0]);
}

/** Is a historic URL a page (not an asset, feed or admin URL)? */
function audit_lost_is_page(string $url): bool
{
    $p = audit_url_parts($url);
    if ($p === null) {
        return false;
    }
    $path = strtolower($p['path'] ?: '/');
    if (preg_match('/\.(jpe?g|png|gif|webp|avif|svg|ico|css|js|mjs|json|xml|txt|pdf|zip|gz|mp[34]|woff2?|ttf|eot|rss|atom)$/', $path)) {
        return false;
    }
    if (preg_match('~/(wp-admin|wp-json|wp-login\.php|xmlrpc\.php|cgi-bin|feed)(/|$)~', $path)) {
        return false;
    }
    return strlen($url) <= 600;
}

/** Key that treats http/https and www/non-www as the same URL. */
function audit_lost_key(string $url): string
{
    return strtolower((string) preg_replace('~^https?://(www\.)?~i', '', $url));
}

function audit_phase_history(array &$state, array $site, float $deadline): void
{
    $dir = $state['dir'];
    if (empty($state['settings']['lostUrls'])) {
        $state['history'] = ['skipped' => 'off'];
        $state['phase'] = 'domain';
        return;
    }
    if (!isset($state['history']['todo'])) {
        $h0 = (array) ($state['history'] ?? []);
        $attempt = (int) ($h0['attempts'] ?? 0);
        // archive.org is often slow. Each try gets a request step of its own (up to AUDIT_LOST_TIMEOUT s) rather
        // than the few seconds left after the analysis, and never more than the step's own time budget.
        $left = $deadline - microtime(true) - 3;
        if ($left < 25 && (int) ($h0['waits'] ?? 0) < 2) {
            $state['history'] = ['waits' => (int) ($h0['waits'] ?? 0) + 1] + $h0;
            return; // same phase: audit_step ends this step and the next one starts with its full budget
        }
        $hp = audit_url_parts((string) $state['home']);
        $authority = ($hp['host'] ?? '') . (($hp['port'] ?? null) !== null ? ':' . $hp['port'] : '');
        $w = wayback_history_urls($authority, AUDIT_LOST_SAMPLE, ['timeout' => (int) max(10, min(AUDIT_LOST_TIMEOUT, $left)), 'light' => $attempt > 0]);
        if (empty($w['ok'])) {
            $attempt++;
            if (!empty($w['retryable']) && $attempt < AUDIT_LOST_TRIES) {
                // One more try in the next step, with a lighter query (fewer rows, so the archive answers sooner).
                $state['history'] = ['attempts' => $attempt, 'lastError' => (string) ($w['detail'] ?? $w['error'] ?? '')];
                $state['note'] = 'The Wayback Machine is slow to answer. Trying once more with a smaller query.';
                return;
            }
            $why = (string) ($w['error'] ?? 'The Wayback Machine (web.archive.org) did not answer.');
            $state['history'] = ['skipped' => 'unavailable', 'error' => $why, 'detail' => (string) ($w['detail'] ?? ''), 'attempts' => $attempt, 'retryable' => true];
            $state['notes'][] = AUDIT_LOST_NOTE . ' ' . $why . ' This happens when archive.org is busy and does not affect the rest of the audit. You can retry this check on its own in the Domain tab.';
            $state['phase'] = 'domain';
            return;
        }
        $crawled = [];
        foreach (audit_read_file($dir . '/pages_base.json', []) as $r) {
            $crawled[audit_lost_key((string) $r['url'])] = true;
        }
        $mainRobots = $state['robots'][$state['origin']] ?? null;
        $todo = [];
        $seen = [];
        foreach ((array) $w['urls'] as [$u, $ts]) {
            $n = audit_crawl_url((string) $u); // no tracking variants, nothing under Cloudflare's /cdn-cgi/
            if ($n === null || !audit_in_site($state, $n) || !audit_lost_is_page($n)) {
                continue;
            }
            $k = audit_lost_key($n);
            if (isset($crawled[$k]) || isset($seen[$k])) {
                continue;
            }
            $seen[$k] = true;
            if ($mainRobots && $state['settings']['respectRobots'] && !audit_robots_check($mainRobots, $n, 'self')[0]) {
                continue;
            }
            $todo[] = [$n, (string) $ts];
        }
        // Most recently archived first: those are the most likely to still have links pointing at them.
        usort($todo, fn($a, $b) => strcmp($b[1], $a[1]));
        $state['history'] = ['archived' => count((array) $w['urls']), 'candidates' => count($todo), 'todo' => array_slice($todo, 0, AUDIT_LOST_CHECK),
            'checked' => 0, 'source' => $w['source'] ?? 'Wayback Machine CDX', 'fetchedAt' => $w['fetchedAt'] ?? gmdate('c'), 'cached' => !empty($w['cached'])];
        audit_write_file($dir . '/lost.json', ['rows' => []]);
    }
    $h = &$state['history'];
    $file = audit_read_file($dir . '/lost.json', ['rows' => []]);
    $delay = max(0.25, (float) ($state['crawl']['delay'] ?? 0));
    while ($h['todo'] && microtime(true) < $deadline - 4) {
        $job = array_shift($h['todo']);
        [$u, $ts] = $job;
        $r = audit_fetch_one($u, ['accept' => 'html', 'keep' => 1024, 'count' => 65536, 'timeout' => 10], 5);
        if (in_array($r['status'], [429, 503], true)) {
            // The site asked us to slow down: pause and try this URL once more, then leave it out (it is not "lost").
            $h['row'] = (int) ($h['row'] ?? 0) + 1;
            if ($h['row'] >= 3 || ($h['pauses'] ?? 0) >= AUDIT_LOST_PAUSES) {
                $h['cut'] = count($h['todo']) + 1;
                $h['todo'] = [];
                $state['notes'][] = 'The Lost URLs check stopped early: the website kept asking the crawler to slow down (HTTP ' . $r['status'] . '). ' . $h['cut'] . ' archived URLs were not checked.';
                break;
            }
            if (!empty($job[2])) {
                continue;
            }
            array_unshift($h['todo'], [$u, $ts, 1]);
            $h['pauses'] = (int) ($h['pauses'] ?? 0) + 1;
            $state['pausedUntil'] = time() + max(60, min(600, (int) (audit_retry_after($r['headers']) ?? 120)));
            break;
        }
        $h['row'] = 0;
        $h['checked']++;
        $redirected = count($r['chain']) > 1;
        $gone = in_array($r['status'], [404, 410], true);
        $failed = $r['status'] === 0 && !$redirected;
        if ($gone || $failed) {
            $file['rows'][] = ['url' => $u, 'status' => $r['status'], 'error' => $r['error'], 'final' => $redirected ? $r['final'] : null, 'archived' => preg_match('/^(\d{4})(\d{2})(\d{2})/', $ts, $m) ? "$m[1]-$m[2]-$m[3]" : null];
        }
        if ($delay > 0 && $h['todo']) {
            usleep((int) ($delay * 1000000));
        }
    }
    if (!$h['todo']) {
        $live = [];
        foreach (audit_read_file($dir . '/pages_base.json', []) as $r) {
            if (!empty($r['indexable']) && ($r['cls'] ?? '') === '2xx') {
                $live[] = (string) $r['url'];
            }
        }
        usort($live, fn($a, $b) => strlen($a) <=> strlen($b) ?: strcmp($a, $b));
        foreach ($file['rows'] as &$row) {
            $row['suggest'] = audit_suggest_redirect($row['url'], $live);
        }
        unset($row);
        $h['found'] = count($file['rows']);
        $state['phase'] = 'domain';
    }
    unset($h);
    audit_write_file($dir . '/lost.json', ['rows' => $file['rows'], 'archived' => $state['history']['archived'] ?? 0, 'checked' => $state['history']['checked'] ?? 0,
        'done' => $state['phase'] !== 'history' && empty($state['history']['cut'])]);
}

/**
 * Retry only the Lost URLs check of the latest finished audit (after the Wayback Machine did not answer).
 * Works in steps like the audit itself: each call runs for up to $budget seconds and answers done=false
 * while archived URLs are still being checked. When it is done, the issues, score and summary of that
 * audit are rebuilt (audit_phase_finalize keeps the run's finish time). Errors end the request (json_error).
 */
function audit_lost_retry(array $site, float $budget): array
{
    $siteId = (string) $site['id'];
    $fp = @fopen(data_dir() . '/.lock-audit-step-' . preg_replace('/[^a-z0-9_-]/i', '', $siteId), 'c');
    if (!$fp || !flock($fp, LOCK_EX | LOCK_NB)) {
        if ($fp) {
            fclose($fp);
        }
        return ['busy' => true, 'done' => false];
    }
    ignore_user_abort(true);
    @set_time_limit((int) $budget + 120);
    try {
        // The newest finished audit: the last one started can be a failed one.
        $cur = audit_current($siteId);
        $last = audit_latest_run(audit_runs($siteId));
        $state = $last ? audit_state_load($siteId, (string) $last['id']) : null;
        if (!$state || $state['status'] !== 'done' || ($cur && $cur['status'] === 'running')) {
            json_error(409, 'NOT_AVAILABLE', 'The Lost URLs check can be retried on the latest finished audit, while no other audit is running.');
        }
        if (($state['pausedUntil'] ?? 0) > time()) {
            return ['busy' => false, 'done' => false, 'waitUntil' => $state['pausedUntil'], 'note' => 'The website asked the crawler to slow down. The check goes on in ' . max(1, (int) ceil(($state['pausedUntil'] - time()) / 60)) . ' min.', 'lost' => audit_extra_summary($state)['lost']];
        }
        unset($state['pausedUntil']);
        $h = (array) ($state['history'] ?? []);
        $inProgress = !empty($h['retried']) && !isset($h['skipped']) && !isset($h['found']);
        if (!$inProgress && ($h['skipped'] ?? null) !== 'unavailable') {
            json_error(409, 'NOTHING_TO_RETRY', 'The Lost URLs check of this audit did not fail, so there is nothing to retry.');
        }
        if (!is_file($state['dir'] . '/pages_base.json') || !is_file($state['dir'] . '/issues_base.json')) {
            json_error(409, 'NOT_AVAILABLE', 'This audit no longer has the data needed to retry the check. Run a new audit.');
        }
        if (!$inProgress) {
            $state['history'] = ['retried' => true];
        }
        $state['settings']['lostUrls'] = true;
        $state['phase'] = 'history';
        audit_phase_history($state, $site, microtime(true) + $budget);
        $state['history']['retried'] = true;
        $done = $state['phase'] !== 'history';
        $state['phase'] = 'done';
        if ($done) {
            if (($state['history']['skipped'] ?? null) !== 'unavailable') {
                $state['notes'] = array_values(array_filter((array) ($state['notes'] ?? []), fn($n) => !str_starts_with((string) $n, AUDIT_LOST_NOTE)));
            }
            unset($state['note'], $state['pausedUntil']);
            audit_phase_finalize($state); // rebuilds issues.json, the score and summary.json with the new lost.json
        }
        audit_state_save($state);
        return ['busy' => false, 'done' => $done, 'waitUntil' => $state['pausedUntil'] ?? null, 'note' => $state['note'] ?? null, 'lost' => audit_extra_summary($state)['lost']];
    } finally {
        flock($fp, LOCK_UN);
        fclose($fp);
    }
}

/* ------------------------------ Domain health ------------------------------ */

function audit_phase_domain(array &$state, array $site, float $deadline): void
{
    $state['phase'] = 'speed';
    $hp = audit_url_parts((string) $state['home']);
    if ($hp === null) {
        return;
    }
    $authority = $hp['host'] . ($hp['port'] !== null ? ':' . $hp['port'] : '');
    try {
        $f = domain_facts($authority, ['homeUrl' => $state['home']]);
        audit_write_file($state['dir'] . '/domain.json', $f);
        $state['domainHealth'] = ['ok' => true, 'fetchedAt' => $f['fetchedAt'] ?? gmdate('c')];
    } catch (Throwable $e) {
        $state['domainHealth'] = ['ok' => false, 'error' => $e->getMessage()];
        $state['notes'][] = 'Domain health could not be checked: ' . $e->getMessage();
    }
}

/** Issues from lost.json and domain.json for the finalize step. Same shape as audit_google_issues(). */
function audit_extra_issues(array $state): array
{
    $dir = $state['dir'];
    $iss = [];
    $add = function (string $k, ?int $id, string $url, string $detail = '') use (&$iss) {
        $iss[$k][] = [$id, $url, $detail];
    };
    $lost = audit_read_file($dir . '/lost.json', null);
    foreach ((array) ($lost['rows'] ?? []) as $r) {
        $what = $r['status'] ? 'HTTP ' . $r['status'] . ($r['final'] ? ' after redirecting to ' . $r['final'] : '') : 'Could not be fetched' . ($r['error'] ? ' (' . $r['error'] . ')' : '');
        $add('lost_urls', null, (string) $r['url'], $what . ($r['archived'] ? '; last archived ' . $r['archived'] : '') . ($r['suggest'] ? '; suggested redirect: ' . $r['suggest'] : ''));
    }
    $d = audit_read_file($dir . '/domain.json', null);
    if (is_array($d)) {
        $origin = (string) ($state['origin'] ?? '');
        $tls = $d['tls'] ?? null;
        if (is_array($tls) && !empty($tls['ok']) && $tls['daysLeft'] !== null && $tls['daysLeft'] >= 0 && $tls['daysLeft'] <= 21) {
            $add('cert_expiring', -1, $origin, 'Expires ' . substr((string) $tls['validTo'], 0, 10) . ' (' . $tls['daysLeft'] . ' days)' . ($tls['issuer'] ? ', issued by ' . $tls['issuer'] : ''));
        }
        $reg = $d['registration'] ?? null;
        if (is_array($reg) && !empty($reg['ok']) && $reg['daysToExpiry'] !== null && $reg['daysToExpiry'] <= 30) {
            $add('domain_expiring', -1, $origin, ($d['apex'] ?? '') . ' expires ' . substr((string) $reg['expiresAt'], 0, 10) . ' (' . max(0, (int) $reg['daysToExpiry']) . ' days)' . ($reg['registrar'] ? ', registrar ' . $reg['registrar'] : ''));
        }
        $dns = $d['dns'] ?? null;
        if (is_array($dns) && !empty($dns['ok'])) {
            if (is_array($dns['spf'] ?? null) && empty($dns['spf']['found'])) {
                $add('spf_missing', -1, $origin, 'No v=spf1 TXT record on ' . ($d['apex'] ?? ''));
            } elseif (is_array($dns['spf'] ?? null) && (int) $dns['spf']['count'] > 1) {
                $add('spf_missing', -1, $origin, $dns['spf']['count'] . ' SPF records on ' . ($d['apex'] ?? '') . ': receivers treat this as no valid SPF');
            }
            if (is_array($dns['dmarc'] ?? null) && empty($dns['dmarc']['found'])) {
                $add('dmarc_missing', -1, $origin, 'No v=DMARC1 TXT record on _dmarc.' . ($d['apex'] ?? ''));
            }
        }
        $hd = $d['headers'] ?? null;
        if (is_array($hd) && !empty($hd['ok'])) {
            $missing = [];
            foreach ((array) $hd['checks'] as $c) {
                if ($c['id'] !== 'hsts' && empty($c['optional']) && $c['ok'] === false) {
                    $missing[] = $c['label'];
                }
            }
            if ($missing) {
                $add('security_headers', -1, (string) ($hd['url'] ?? $origin), 'Missing or weak: ' . implode(', ', $missing));
            }
        }
    }
    return $iss;
}

/** Compact domain health and lost-URL facts for summary.json. */
function audit_extra_summary(array $state): array
{
    $dir = $state['dir'];
    $lost = audit_read_file($dir . '/lost.json', null);
    $h = $state['history'] ?? [];
    $d = audit_read_file($dir . '/domain.json', null);
    return [
        'lost' => ['archived' => (int) ($h['archived'] ?? 0), 'candidates' => (int) ($h['candidates'] ?? 0), 'checked' => (int) ($h['checked'] ?? 0), 'found' => count((array) ($lost['rows'] ?? [])),
            'cut' => (int) ($h['cut'] ?? 0), 'skipped' => $h['skipped'] ?? (isset($h['todo']) ? null : (!empty($state['partial']) ? 'stopped' : null)), 'error' => $h['error'] ?? null, 'source' => $h['source'] ?? null, 'fetchedAt' => $h['fetchedAt'] ?? null,
            'retryable' => ($h['skipped'] ?? null) === 'unavailable', 'retried' => !empty($h['retried'])],
        'domainHealth' => is_array($d) ? [
            'tlsDaysLeft' => $d['tls']['daysLeft'] ?? null, 'tlsIssuer' => $d['tls']['issuer'] ?? null, 'domainExpiresAt' => $d['registration']['expiresAt'] ?? null,
            'registeredAt' => $d['registration']['registeredAt'] ?? null, 'dnssec' => $d['dns']['dnssec'] ?? null, 'ipv6' => $d['dns']['ipv6'] ?? null,
            'spf' => isset($d['dns']['spf']) && is_array($d['dns']['spf']) ? !empty($d['dns']['spf']['found']) : null, 'dmarc' => isset($d['dns']['dmarc']) && is_array($d['dns']['dmarc']) ? !empty($d['dns']['dmarc']['found']) : null,
        ] : null,
    ];
}

/* ------------------------- Research website limits ------------------------- */

function audit_ext_counter_file(): string
{
    $d = data_dir() . '/modules';
    if (!is_dir($d)) {
        @mkdir($d, 0775, true);
    }
    return $d . '/_external_audits.json';
}

/** Research-website audits that are running and were advanced in the last 15 minutes (other than $exceptId). */
function audit_ext_running(string $exceptId = ''): array
{
    $out = [];
    foreach (targets_all() as $t) {
        if ($t['id'] === $exceptId || !is_dir(data_dir() . '/modules/audit/' . $t['id'])) {
            continue;
        }
        $cur = audit_current($t['id']);
        if ($cur && $cur['status'] === 'running' && strtotime((string) ($cur['updatedAt'] ?? $cur['startedAt'])) > time() - AUDIT_EXT_STALE) {
            $out[] = $t['id'];
        }
    }
    return $out;
}

function audit_ext_used_today(string $uid): int
{
    $c = json_decode((string) @file_get_contents(audit_ext_counter_file()), true);
    return is_array($c) && ($c['day'] ?? '') === gmdate('Y-m-d') ? (int) ($c['users'][$uid] ?? 0) : 0;
}

/**
 * Start an audit of a research website within the limits. Returns the new state, or stops the request with
 * 429 EXTERNAL_LIMIT (too many running, or the daily cap reached) / 409 ALREADY_RUNNING.
 */
function audit_ext_start(array $site, array $me, array $o = [])
{
    return with_lock('audit-external', function () use ($site, $me, $o) {
        $uid = (string) ($me['id'] ?? '');
        $cur = audit_current((string) $site['id']);
        if (!($cur && $cur['status'] === 'running')) {
            if (count(audit_ext_running((string) $site['id'])) >= AUDIT_EXT_MAX_RUNNING) {
                json_error(429, 'EXTERNAL_LIMIT', 'Two audits of other websites are already running in this workspace, the most allowed at once. Start this one when one of them has finished.');
            }
            if (audit_ext_used_today($uid) >= AUDIT_EXT_DAILY_PER_USER) {
                json_error(429, 'EXTERNAL_LIMIT', 'You have started ' . AUDIT_EXT_DAILY_PER_USER . ' audits of other websites today, the daily limit per user. You can start more tomorrow (UTC); project audits are not limited.');
            }
        }
        $s = audit_start($site, 'manual', $me, $o);
        if (is_string($s)) {
            return $s;
        }
        $f = audit_ext_counter_file();
        $c = json_decode((string) @file_get_contents($f), true);
        if (!is_array($c) || ($c['day'] ?? '') !== gmdate('Y-m-d')) {
            $c = ['day' => gmdate('Y-m-d'), 'users' => []];
        }
        $c['users'][$uid] = (int) ($c['users'][$uid] ?? 0) + 1;
        $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
        if (@file_put_contents($tmp, json_encode($c)) !== false) {
            @rename($tmp, $f);
        }
        return $s;
    });
}
