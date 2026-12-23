<?php
/**
 * Server-side Google sync for the scheduler.
 *
 * A PHP port of syncWebsiteGoogleData() / syncSearchExtras() in src/services/google.ts: the same
 * Google requests (google_fetch_data / google_extras_data, shared with the /api/google routes) and the
 * same transform + store, so a scheduled sync leaves exactly the data a browser sync would leave
 * (same keys, record shapes, ids, rounding, replace / merge rules, connection status and sync job log).
 *
 *   cron_google_sync(array $site, int $days = 90): array   fetch + store (+ search extras), like syncWebsiteGoogleData
 *   cron_extras_sync(array $site, int $days = 90): array   fetch + store of the search extras, like syncSearchExtras
 *   cron_google_store(array $site, array $data, int $days, ?string $startedAt): array   store a google/fetch response
 *   cron_extras_store(array $site, array $data): array      store a google/extras response
 *
 * Keep this file in step with src/services/google.ts (and the storage.ts methods it calls).
 */

declare(strict_types=1);

const CG_UNDEF = "\0undefined";
const CG_EXTRA_TYPES = ['discover', 'googleNews', 'news', 'image', 'video', 'webMultimodal'];
const CG_MAX_AI_REFERRAL_ROWS = 20000;
const CG_MAX_SYNC_JOBS = 100;
/** Days of history fetched the first time a property is synced, so "last 90 days vs previous 90 days" works at once. */
const CG_FIRST_DAYS = 180;
/** Most rows kept per project and collection: the oldest days go first. */
const CG_MAX_SITE_ROWS = 160000;
const CG_MAX_PAGE_DAILY = 200000;
/** JavaScript's \s / String.prototype.trim() white space, for /u patterns. */
const CG_JS_WS = '\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}';

/* ------------------------------------------------------------------ */
/* Entry points                                                         */
/* ------------------------------------------------------------------ */

/**
 * Fetch live GA4 + Search Console data for a website (a record of sitelift_websites) and store it,
 * then sync the AI & search visibility extras (best effort). Mirrors syncWebsiteGoogleData().
 * Returns ['ok', 'gscRows', 'ga4Rows', 'pages', 'errors' => [['message', 'actionUrl', ...]], 'summary', 'extras'].
 */
function cron_google_sync(array $site, int $days = 90): array
{
    cg_raise_memory();
    [$siteUrl, $propertyId] = cron_google_sources($site);
    if (!cg_truthy($siteUrl) && !cg_truthy($propertyId)) {
        return cg_sync_result([['message' => 'Choose a Search Console property and/or GA4 property for this website first.', 'actionUrl' => null]]);
    }
    $startedAt = cg_iso_now();
    google_use_site((string) $site['id']);
    try {
        $fetch = function (int $days) use ($siteUrl, $propertyId, $site): array {
            try {
                return google_fetch_data(['siteUrl' => $siteUrl, 'propertyId' => $propertyId, 'days' => $days, 'websiteId' => $site['id']]);
            } catch (Throwable $e) {
                return ['__error' => [500, 'ERROR', $e->getMessage() ?: 'Could not reach Google.']];
            }
        };
        $data = $fetch($days);
        if ($days > 90 && (isset($data['__error']) || isset($data['gsc']['error']) || isset($data['ga4']['error']))) {
            $days = 90; // the long first import did not work: the usual period is better than nothing
            $data = $fetch($days);
        }
        $result = cron_google_store($site, $data, $days, $startedAt);
        unset($data);
        if (!isset($result['fetchFailed'])) {
            // AI & search visibility extras: best effort, never fails the main sync.
            try {
                $result['extras'] = cron_extras_sync($site, $days);
            } catch (Throwable $e) {
                $result['extras'] = ['ok' => false, 'errors' => [$e->getMessage()]];
            }
        }
        unset($result['fetchFailed']);
        $result['days'] = $days;
        return $result;
    } finally {
        google_use_site(null);
    }
}

/** Days to fetch: more the first time a property is synced (and after another property was chosen), 90 after that. */
function cg_sync_days(array $site): int
{
    [$siteUrl, $propertyId, $gaConn, $gscConn] = cron_google_sources($site);
    foreach ([[$siteUrl, $gscConn], [$propertyId, $gaConn]] as [$source, $conn]) {
        if (cg_truthy($source) && (empty($conn['dataFrom']) || ($conn['dataSource'] ?? '') !== $source)) {
            return CG_FIRST_DAYS;
        }
    }
    return 90;
}

/**
 * Fetch AI assistant referrals (GA4), extra Search Console search types and the branded split and merge
 * them into sitelift_search_extras (older history kept, fetched window replaced, aiOverview untouched).
 * Mirrors syncSearchExtras(). Returns ['ok' => bool, 'errors' => string[]].
 */
function cron_extras_sync(array $site, int $days = 90): array
{
    [$siteUrl, $propertyId] = cron_google_sources($site);
    if (!cg_truthy($siteUrl) && !cg_truthy($propertyId)) {
        return ['ok' => false, 'errors' => ['Choose a Search Console property and/or GA4 property for this website first.']];
    }
    google_use_site((string) $site['id']);
    try {
        try {
            $keywords = [];
            if (cg_truthy($siteUrl)) {
                foreach ((array) (state_read('sitelift_keywords') ?? []) as $k) {
                    if (is_array($k) && ($k['websiteId'] ?? null) === $site['id'] && ($k['status'] ?? '') === 'active') {
                        $t = preg_replace('/\s+/u', ' ', mb_strtolower(trim((string) ($k['keyword'] ?? ''))));
                        if ($t !== '') {
                            $keywords[$t] = true;
                        }
                    }
                }
            }
            $data = google_extras_data(['websiteId' => $site['id'], 'siteUrl' => $siteUrl, 'propertyId' => $propertyId, 'days' => $days, 'keywords' => array_slice(array_keys($keywords), 0, 1000)]);
        } catch (Throwable $e) {
            return ['ok' => false, 'errors' => [$e->getMessage() ?: 'Could not reach Google.']];
        }
        if (isset($data['__error'])) {
            return ['ok' => false, 'errors' => [(string) ($data['__error'][2] ?? '') ?: 'Could not reach Google.']];
        }
        return cron_extras_store($site, $data);
    } finally {
        google_use_site(null);
    }
}

/**
 * The Search Console site URL and the cleaned GA4 property id of a website, resolved like the browser:
 * the saved connection first, then the website's own fields. Returns [siteUrl, propertyId, gaConn, gscConn].
 */
function cron_google_sources(array $site): array
{
    $id = (string) $site['id'];
    $ga = state_read('sitelift_ga_connections');
    $gsc = state_read('sitelift_gsc_connections');
    $gaConn = is_array($ga) && is_array($ga[$id] ?? null) ? $ga[$id] : null;
    $gscConn = is_array($gsc) && is_array($gsc[$id] ?? null) ? $gsc[$id] : null;
    $siteUrl = cg_or($gscConn['siteUrl'] ?? null, $site['gscSiteUrl'] ?? null, '');
    $propertyId = cg_clean_property_id(cg_str(cg_or($gaConn['propertyId'] ?? null, $site['gaPropertyId'] ?? null, '')));
    return [is_string($siteUrl) ? $siteUrl : cg_str($siteUrl), $propertyId, $gaConn, $gscConn];
}

/* ------------------------------------------------------------------ */
/* Main sync: transform + store                                         */
/* ------------------------------------------------------------------ */

/**
 * Store a google/fetch response (google_fetch_data(), or ['__error' => [status, code, message]]).
 * The part of syncWebsiteGoogleData() after the request; does not run the search extras.
 * The result carries 'fetchFailed' => true when nothing could be stored (the browser stops there too).
 */
function cron_google_store(array $site, array $data, int $days = 90, ?string $startedAt = null): array
{
    $wid = $site['id'];
    $sid = (string) $wid;
    [$siteUrl, $propertyId, $gaConn, $gscConn] = cron_google_sources($site);
    if (!cg_truthy($siteUrl) && !cg_truthy($propertyId)) {
        return cg_sync_result([['message' => 'Choose a Search Console property and/or GA4 property for this website first.', 'actionUrl' => null]]) + ['fetchFailed' => true];
    }
    $startedAt = $startedAt ?? cg_iso_now();
    if (isset($data['__error'])) {
        $msg = (string) ($data['__error'][2] ?? '');
        return cg_sync_result([['message' => $msg !== '' ? $msg : 'Could not reach Google.', 'actionUrl' => null]]) + ['fetchFailed' => true];
    }

    $configured = [];
    foreach ((array) ($site['brandTerms'] ?? []) as $b) {
        $b = cg_lower(cg_trim(cg_str($b)));
        if ($b !== '') {
            $configured[] = $b;
        }
    }
    $brand = $configured ?: cg_brand_terms_from_domain(cg_str(cg_or($site['domain'] ?? null, $siteUrl)));
    $now = cg_iso_now();
    $result = ['ok' => false, 'gscRows' => 0, 'ga4Rows' => 0, 'pages' => 0, 'errors' => [], 'summary' => ''];

    // ---- Search Console ----
    if (cg_truthy($siteUrl) && cg_truthy($data['gsc'] ?? null)) {
        $gscData = $data['gsc'];
        if (cg_truthy($gscData['error'] ?? null)) {
            $err = (array) $gscData['error'];
            $result['errors'][] = cg_error_with_message($err, 'Search Console: ' . cg_str($err['message'] ?? ''));
            $conn = $gscConn ?? ['websiteId' => $wid, 'siteUrl' => $siteUrl];
            $conn['status'] = 'error';
            $conn['lastError'] = $err['message'] ?? CG_UNDEF;
            $conn['lastSyncStatus'] = 'failed';
            cg_save_connection('sitelift_gsc_connections', $conn);
        } else {
            $rows = is_array($gscData['rows'] ?? null) ? $gscData['rows'] : [];
            // No page list: only that request failed, so the stored list stays.
            $pagesIn = is_array($gscData['pages'] ?? null) ? $gscData['pages'] : null;
            $pagesFrom = cg_str($gscData['pagesFrom'] ?? '');
            $from = cg_str($gscData['from'] ?? $data['startDate'] ?? '');
            if ($pagesIn === null && isset($gscData['pagesError'])) {
                $result['errors'][] = cg_error_with_message((array) $gscData['pagesError'], 'Search Console page list: ' . cg_str($gscData['pagesError']['message'] ?? ''));
            }
            unset($gscData);
            $list = [];
            // Per page: query aggregates (impression-weighted position), in first-seen order like the Map in TS.
            $byPage = [];
            $pathCache = [];
            $nth = [];
            foreach ($rows as $r) {
                [$date, $query, $page, $clicks, $impressions, $ctr, $position] = array_pad(array_values((array) $r), 7, null);
                $q = cg_str($query);
                $pageKey = cg_str($page);
                $path = $pathCache[$pageKey] ??= cg_path_of($pageKey);
                $isBranded = false;
                if ($brand) {
                    $ql = cg_lower($q);
                    foreach ($brand as $b) {
                        if (str_contains($ql, $b)) {
                            $isBranded = true;
                            break;
                        }
                    }
                }
                $list[] = [
                    'id' => "gsc-{$sid}-{$date}-" . ($nth[$date] = ($nth[$date] ?? -1) + 1),
                    'websiteId' => $wid,
                    'date' => $date,
                    'query' => $q,
                    'pageUrl' => $page,
                    'cleanPath' => $path,
                    'category' => 'General',
                    'country' => 'global',
                    'device' => 'desktop',
                    'clicks' => cg_n($clicks),
                    'impressions' => cg_n($impressions),
                    'ctr' => cg_fixed_num(cg_float($ctr) * 100, 2),
                    'position' => cg_n($position),
                    'isBranded' => $isBranded,
                ];
                if (strcmp(cg_str($date), $pagesFrom) < 0) {
                    continue; // the page list describes its own period
                }
                $a = &$byPage[$pageKey][$q];
                if ($a === null) {
                    $a = ['query' => $q, 'clicks' => 0, 'impressions' => 0, 'posW' => 0, 'posI' => 0, 'isBranded' => $isBranded];
                }
                $a['clicks'] += cg_float_or_int($clicks);
                $a['impressions'] += cg_float_or_int($impressions);
                if (cg_float($position) > 0) {
                    $imp = max(1, cg_float_or_int($impressions));
                    $a['posW'] += cg_float_or_int($position) * $imp;
                    $a['posI'] += $imp;
                }
                unset($a);
            }
            unset($rows, $pathCache);
            $count = count($list);
            $same = ($gscConn['dataSource'] ?? $siteUrl) === $siteUrl; // rows of another property are not kept
            $first = cg_save_site_rows('sitelift_gsc_metrics', $wid, $list, $same ? $from : '');
            unset($list);
            $result['gscRows'] = $count;

            $pages = [];
            foreach ($pagesIn ?? [] as $i => $p) {
                [$url, $clicks, $impressions, $ctr, $position] = array_pad(array_values((array) $p), 5, null);
                $path = cg_path_of(cg_str($url));
                $aggs = array_values($byPage[cg_str($url)] ?? []);
                usort($aggs, fn($x, $y) => cg_cmp_num($y['clicks'], $x['clicks']) ?: cg_cmp_num($y['impressions'], $x['impressions']));
                $topQueries = [];
                foreach (array_slice($aggs, 0, 10) as $a) {
                    $topQueries[] = [
                        'query' => $a['query'],
                        'clicks' => cg_n($a['clicks']),
                        'impressions' => cg_n($a['impressions']),
                        'ctr' => cg_truthy($a['impressions']) ? cg_fixed_num(($a['clicks'] / $a['impressions']) * 100, 1) : 0,
                        'position' => cg_truthy($a['posI']) ? cg_fixed_num($a['posW'] / $a['posI'], 1) : 0,
                        'isBranded' => $a['isBranded'],
                    ];
                }
                $seen = cg_float($impressions) > 0;
                // sitemapSubmitted / mobileUsability / coreWebVitals are undefined (not checked) and so not stored.
                $pages[] = [
                    'id' => "page-{$sid}-{$i}",
                    'websiteId' => $wid,
                    'pageUrl' => $url,
                    'cleanPath' => $path,
                    'title' => cg_title_from_path($path),
                    'category' => 'General',
                    'indexStatus' => $seen ? 'indexed' : 'unknown',
                    'indexStatusLabel' => $seen ? 'Seen in search (has impressions)' : 'Index status not checked',
                    'lastCrawledAt' => '',
                    'totalSessions' => 0,
                    'totalClicks' => cg_n($clicks),
                    'totalImpressions' => cg_n($impressions),
                    'avgPosition' => cg_n($position),
                    'ctr' => cg_fixed_num(cg_float($ctr) * 100, 2),
                    'isZeroTraffic' => cg_js_eq_zero($clicks),
                    'isZeroImpressions' => cg_js_eq_zero($impressions),
                    'isTopPerformer' => cg_float($clicks) > 50,
                    'topQueries' => $topQueries,
                ];
            }
            if ($pagesIn !== null) {
                state_update_site('sitelift_submitted_pages', $sid, function ($map) use ($sid, $pages) {
                    $map = is_array($map) ? $map : [];
                    $map[$sid] = $pages;
                    return $map;
                });
            }
            unset($byPage, $pagesIn);
            $result['pages'] = count($pages);
            unset($pages);
            $conn = $gscConn ?? ['websiteId' => $wid, 'siteUrl' => $siteUrl, 'createdAt' => $now];
            $conn['siteUrl'] = $siteUrl;
            $conn['status'] = 'connected';
            $conn['lastError'] = CG_UNDEF;
            $conn['lastSyncedAt'] = $now;
            $conn['lastSyncAt'] = $now;
            $conn['lastSyncStatus'] = 'success';
            $conn['autoSyncEnabled'] = true;
            $conn['dataSource'] = $siteUrl;
            $conn['dataFrom'] = $first !== '' ? $first : $from;
            cg_save_connection('sitelift_gsc_connections', $conn);
            cg_add_job($wid, 'gsc_daily_sync', $startedAt, $count);
        }
    }

    // ---- GA4 ----
    if (cg_truthy($propertyId) && cg_truthy($data['ga4'] ?? null)) {
        $gaData = $data['ga4'];
        if (cg_truthy($gaData['error'] ?? null)) {
            $err = (array) $gaData['error'];
            $result['errors'][] = cg_error_with_message($err, 'GA4: ' . cg_str($err['message'] ?? ''));
            $conn = $gaConn ?? ['websiteId' => $wid, 'propertyId' => $propertyId];
            $conn['status'] = 'error';
            $conn['lastError'] = $err['message'] ?? CG_UNDEF;
            $conn['lastSyncStatus'] = 'failed';
            cg_save_connection('sitelift_ga_connections', $conn);
        } else {
            $host = preg_replace('#/.*$#s', '', preg_replace('#^https?://#', '', cg_str($site['domain'] ?? '')));
            $rows = is_array($gaData['rows'] ?? null) ? $gaData['rows'] : [];
            $from = cg_str($gaData['from'] ?? $data['startDate'] ?? '');
            $sumFrom = cg_str($data['gsc']['pagesFrom'] ?? '') ?: gmdate('Y-m-d', (int) strtotime(cg_str($data['endDate'] ?? 'today') . ' -89 days'));
            unset($gaData);
            $list = [];
            $sessionMap = [];
            $nth = [];
            foreach ($rows as $r) {
                [$date, $path, $channel, $sessions, $users, $engaged, $engRate, $keyEvents] = array_pad(array_values((array) $r), 8, null);
                $ch = cg_str(cg_truthy($channel) ? $channel : 'Unassigned');
                $organic = $ch === 'Organic Search';
                $chl = cg_lower($ch);
                $pathS = cg_str($path);
                $clean = explode('?', $pathS, 2)[0];
                $list[] = [
                    'id' => "ga4-{$sid}-{$date}-" . ($nth[$date] = ($nth[$date] ?? -1) + 1),
                    'websiteId' => $wid,
                    'date' => $date,
                    'pagePath' => $path,
                    'fullUrl' => "https://{$host}{$pathS}",
                    'hostname' => $host,
                    'cleanPath' => $clean,
                    'category' => 'General',
                    'source' => $organic ? 'google' : $chl,
                    'medium' => $organic ? 'organic' : $chl,
                    'channelGroup' => $ch,
                    'country' => 'global',
                    'device' => 'desktop',
                    'sessions' => cg_n($sessions),
                    'users' => cg_n($users),
                    'engagedSessions' => cg_n($engaged),
                    'engagementRate' => cg_n($engRate),
                    'conversions' => cg_n($keyEvents),
                ];
                if (strcmp(cg_str($date), $sumFrom) >= 0) {
                    $sessionMap[$clean] = cg_float_or_int($sessionMap[$clean] ?? 0) + cg_float_or_int($sessions);
                }
            }
            unset($rows);
            $count = count($list);
            $same = ($gaConn['dataSource'] ?? $propertyId) === $propertyId;
            $first = cg_save_site_rows('sitelift_page_metrics', $wid, $list, $same ? $from : '');
            $result['ga4Rows'] = $count;
            state_update_site('sitelift_submitted_pages', $sid, function ($map) use ($wid, $sid, $list, $sessionMap) {
                $map = is_array($map) ? $map : [];
                $current = cg_submitted_pages($map, $wid, $list);
                if ($current) {
                    foreach ($current as &$p) {
                        $s = $sessionMap[cg_str($p['cleanPath'] ?? '')] ?? 0;
                        $p['totalSessions'] = cg_n($s);
                        $p['isZeroTraffic'] = cg_js_eq_zero($s) && cg_js_eq_zero($p['totalClicks'] ?? null);
                    }
                    unset($p);
                    $map[$sid] = $current;
                }
                return $map;
            });
            unset($list, $sessionMap);
            $conn = $gaConn ?? ['websiteId' => $wid, 'propertyId' => $propertyId, 'createdAt' => $now];
            $conn['propertyId'] = $propertyId;
            $conn['status'] = 'connected';
            $conn['lastError'] = CG_UNDEF;
            $conn['lastSyncedAt'] = $now;
            $conn['lastSyncAt'] = $now;
            $conn['lastSyncStatus'] = 'success';
            $conn['autoSyncEnabled'] = true;
            $conn['dataSource'] = $propertyId;
            $conn['dataFrom'] = $first !== '' ? $first : $from;
            cg_save_connection('sitelift_ga_connections', $conn);
            cg_add_job($wid, 'ga4_daily_sync', $startedAt, $count);
        }
    }

    foreach ($result['errors'] as $err) {
        cg_add_job($wid, str_starts_with($err['message'], 'GA4') ? 'ga4_daily_sync' : 'gsc_daily_sync', $startedAt, 0, $err['message']);
    }
    $result['ok'] = !$result['errors'];

    $hasErr = function (string $prefix) use ($result): bool {
        foreach ($result['errors'] as $e) {
            if (str_starts_with($e['message'], $prefix)) {
                return true;
            }
        }
        return false;
    };
    $parts = [];
    if (cg_truthy($siteUrl) && !$hasErr('Search Console')) {
        $parts[] = "{$result['pages']} pages and " . number_format($result['gscRows']) . ' Search Console rows';
    }
    if (cg_truthy($propertyId) && !$hasErr('GA4')) {
        $parts[] = number_format($result['ga4Rows']) . ' GA4 rows';
    }
    $result['summary'] = $parts ? 'Imported ' . implode(' and ', $parts) . " (last {$days} days)." : '';
    if ($result['errors']) {
        $result['summary'] = ($result['summary'] !== '' ? $result['summary'] . ' ' : '') . implode(' ', array_column($result['errors'], 'message'));
    }
    return $result;
}

/** A SyncResult that failed before anything was stored. */
function cg_sync_result(array $errors): array
{
    return ['ok' => false, 'gscRows' => 0, 'ga4Rows' => 0, 'pages' => 0, 'errors' => $errors, 'summary' => $errors[0]['message']];
}

/** {...error, message} plus actionUrl (null when Google gave none). */
function cg_error_with_message(array $err, string $message): array
{
    $err['message'] = $message;
    $err += ['actionUrl' => null];
    return $err;
}

/**
 * Store one website's fetched rows: they replace everything from day $from on; older stored days are kept (from '' on:
 * nothing is kept). Above CG_MAX_SITE_ROWS the oldest days are dropped. Returns the first day stored ('' when empty).
 */
function cg_save_site_rows(string $key, $wid, array &$list, string $from = ''): string
{
    $first = '';
    state_update_site($key, (string) $wid, function ($all) use ($wid, &$list, $from, &$first) {
        $old = [];
        $perDay = [];
        foreach ($from !== '' && is_array($all) ? $all : [] as $m) {
            $d = is_array($m) ? (string) ($m['date'] ?? '') : '';
            if ($d !== '' && $d < $from && (!isset($m['websiteId']) || $m['websiteId'] === $wid)) {
                $old[] = $m;
                $perDay[$d] = ($perDay[$d] ?? 0) + 1;
            }
        }
        unset($all);
        krsort($perDay);
        $room = CG_MAX_SITE_ROWS - count($list);
        $cut = '9';
        foreach ($perDay as $d => $n) {
            if (($room -= $n) < 0) {
                break;
            }
            $cut = (string) $d;
        }
        $out = [];
        foreach ($old as $m) {
            if ($m['date'] >= $cut) {
                $out[] = $m;
            }
        }
        unset($old);
        foreach ($list as $m) {
            $out[] = $m;
        }
        foreach ($out as $m) {
            if ($first === '' || $m['date'] < $first) {
                $first = (string) $m['date'];
            }
        }
        return $out;
    });
    return $first;
}

/** storage.saveGscConnection / saveGaConnection: all[conn.websiteId] = conn. */
function cg_save_connection(string $key, array $conn): void
{
    foreach ($conn as $k => $v) {
        if ($v === CG_UNDEF) {
            unset($conn[$k]);
        }
    }
    state_update($key, function ($all) use ($conn) {
        $all = is_array($all) ? $all : [];
        $all[cg_str($conn['websiteId'] ?? '')] = $conn;
        return $all;
    });
}

/** addJob() + storage.addSyncJob(): newest first, last 100 kept. */
function cg_add_job($wid, string $jobType, string $startedAt, int $records, ?string $error = null): void
{
    $job = [
        'id' => 'job-' . base_convert((string) (int) floor(microtime(true) * 1000), 10, 36) . '-' . substr(str_shuffle(str_repeat('0123456789abcdefghijklmnopqrstuvwxyz', 4)), 0, 4),
        'websiteId' => $wid,
        'jobType' => $jobType,
        'status' => $error !== null ? 'failed' : 'completed',
        'startedAt' => $startedAt,
        'endedAt' => cg_iso_now(),
        'lastSyncedDate' => cg_today(),
        'attempts' => 1,
        'recordsProcessed' => $records,
    ];
    if ($error !== null) {
        $job['errorMessage'] = $error;
    }
    state_update('sitelift_sync_jobs', function ($list) use ($job) {
        $list = is_array($list) && array_is_list($list) ? $list : [];
        array_unshift($list, $job);
        return array_slice($list, 0, CG_MAX_SYNC_JOBS);
    });
}

/**
 * storage.getSubmittedPages(websiteId), given the stored sitelift_submitted_pages map and this website's
 * page metrics: the pages saved by the last Search Console sync, or (when there are none) pages derived
 * from the stored GA4 + Search Console rows. Hidden pages are left out.
 */
function cg_submitted_pages(array $map, $wid, array $pageMetrics): array
{
    $sid = (string) $wid;
    $hiddenAll = state_read('sitelift_hidden_pages');
    $hidden = [];
    foreach ((array) (is_array($hiddenAll) ? ($hiddenAll[$sid] ?? []) : []) as $h) {
        $hidden[cg_str($h)] = true;
    }
    $visible = function (array $list) use ($hidden): array {
        if (!$hidden) {
            return $list;
        }
        return array_values(array_filter($list, fn($p) => !isset($hidden[cg_str($p['cleanPath'] ?? null)])));
    };
    $explicit = $map[$sid] ?? null;
    if (is_array($explicit) && count($explicit) > 0) {
        return $visible(array_values($explicit));
    }

    // Derived from the stored rows (storage.ts getSubmittedPages fallback).
    $websites = array_values(array_filter((array) (state_read('sitelift_websites') ?? []), fn($w) => is_array($w) && ($w['status'] ?? null) !== 'deleted'));
    $website = null;
    foreach ($websites as $w) {
        if (($w['id'] ?? null) === $wid) {
            $website = $w;
            break;
        }
    }
    $website = $website ?? ($websites[0] ?? null);
    $domain = cg_str(cg_or($website['domain'] ?? null, ''));

    $urlMap = [];
    $newEntry = fn(string $url, $cleanPath, $category) => ['pageUrl' => $url, 'cleanPath' => $cleanPath, 'category' => $category, 'sessions' => 0, 'clicks' => 0, 'impressions' => 0, 'positions' => [], 'posW' => 0, 'posI' => 0, 'queries' => []];
    foreach ($pageMetrics as $m) {
        $url = cg_str(cg_or($m['fullUrl'] ?? null, 'https://' . $domain . cg_str($m['pagePath'] ?? null)));
        if (!isset($urlMap[$url])) {
            $urlMap[$url] = $newEntry($url, cg_or($m['cleanPath'] ?? null, $m['pagePath'] ?? null), cg_or($m['category'] ?? null, 'General'));
        }
        $urlMap[$url]['sessions'] += cg_float_or_int($m['sessions'] ?? 0);
    }
    $gscAll = state_read_site('sitelift_gsc_metrics', $sid);
    foreach (is_array($gscAll) ? $gscAll : [] as $g) {
        if (!is_array($g) || ($g['websiteId'] ?? null) !== $wid) {
            continue;
        }
        $url = cg_str(cg_or($g['pageUrl'] ?? null, 'https://' . $domain . cg_str($g['cleanPath'] ?? null)));
        if (!isset($urlMap[$url])) {
            $urlMap[$url] = $newEntry($url, $g['cleanPath'] ?? null, cg_or($g['category'] ?? null, 'General'));
        }
        $e = &$urlMap[$url];
        $imp = cg_float_or_int($g['impressions'] ?? 0);
        $e['clicks'] += cg_float_or_int($g['clicks'] ?? 0);
        $e['impressions'] += $imp;
        $pos = cg_float_or_int($g['position'] ?? 0);
        if ($pos > 0) {
            $e['positions'][] = $pos;
            $e['posW'] += $pos * ($imp ?: 0);
            $e['posI'] += $imp ?: 0;
        }
        $q = cg_str($g['query'] ?? null);
        // A plain object in TS: inherited names are never own entries ("constructor" reads Object, "__proto__" the prototype).
        if ($q !== 'constructor' && $q !== '__proto__') {
            if (!isset($e['queries'][$q])) {
                $e['queries'][$q] = ['query' => $g['query'] ?? null, 'clicks' => 0, 'impressions' => 0, 'ctr' => 0, 'position' => $g['position'] ?? null, 'isBranded' => $g['isBranded'] ?? null];
            }
            $e['queries'][$q]['clicks'] += cg_float_or_int($g['clicks'] ?? 0);
            $e['queries'][$q]['impressions'] += $imp;
        }
        unset($e);
    }
    unset($gscAll);

    $result = [];
    $idx = 0;
    foreach (cg_js_object_values($urlMap) as $entry) {
        if ($entry['posI'] > 0) {
            $avgPos = cg_fixed_num($entry['posW'] / $entry['posI'], 1);
        } elseif ($entry['positions']) {
            $sum = 0;
            foreach ($entry['positions'] as $p) {
                $sum += $p;
            }
            $avgPos = cg_fixed_num($sum / count($entry['positions']), 1);
        } else {
            $avgPos = 0;
        }
        $ctr = $entry['impressions'] > 0 ? cg_fixed_num(($entry['clicks'] / $entry['impressions']) * 100, 2) : 0;
        $indexed = $entry['impressions'] > 0;
        $label = $indexed ? 'Indexed (has impressions)' : ($entry['sessions'] > 0 ? 'Getting traffic' : 'No search data yet');
        $top = [];
        foreach (cg_js_object_values($entry['queries']) as $q) {
            $q['clicks'] = cg_n($q['clicks']);
            $q['impressions'] = cg_n($q['impressions']);
            $q['ctr'] = $q['impressions'] > 0 ? cg_fixed_num(($q['clicks'] / $q['impressions']) * 100, 1) : 0;
            $top[] = $q;
        }
        usort($top, fn($a, $b) => cg_cmp_num($b['clicks'], $a['clicks']));
        $top = array_slice($top, 0, 10);
        $cleanPath = cg_str($entry['cleanPath']);
        $slug = str_replace('-', ' ', str_replace('/', ' > ', preg_replace('#^/#', '', $cleanPath)));
        $title = $slug !== '' ? cg_upper_word_starts($slug) : 'Homepage • Main Portal';
        $result[] = [
            'id' => 'page-sub-' . $idx . '-' . cg_js_non_alnum_to_dash($cleanPath),
            'websiteId' => $wid,
            'pageUrl' => $entry['pageUrl'],
            'cleanPath' => $entry['cleanPath'],
            'title' => $title,
            'category' => $entry['category'],
            'indexStatus' => $indexed ? 'indexed' : 'unknown',
            'indexStatusLabel' => $label,
            'lastCrawledAt' => '',
            'totalSessions' => cg_n($entry['sessions']),
            'totalClicks' => cg_n($entry['clicks']),
            'totalImpressions' => cg_n($entry['impressions']),
            'avgPosition' => $avgPos,
            'ctr' => $ctr,
            'isZeroTraffic' => $entry['sessions'] == 0 && $entry['clicks'] == 0,
            'isZeroImpressions' => $entry['impressions'] == 0,
            'isTopPerformer' => $entry['clicks'] > 150 || $entry['sessions'] > 500,
            'topQueries' => $top,
        ];
        $idx++;
    }
    $result = $visible($result);
    usort($result, fn($a, $b) => cg_cmp_num($b['totalClicks'], $a['totalClicks']));
    return $result;
}

/* ------------------------------------------------------------------ */
/* Search extras: transform + store                                     */
/* ------------------------------------------------------------------ */

/** Store a google/extras response (google_extras_data()). The part of syncSearchExtras() after the request. */
function cron_extras_store(array $site, array $data): array
{
    $wid = $site['id'];
    $sid = (string) $wid;
    [$siteUrl, $propertyId] = cron_google_sources($site);
    if (!cg_truthy($siteUrl) && !cg_truthy($propertyId)) {
        return ['ok' => false, 'errors' => ['Choose a Search Console property and/or GA4 property for this website first.']];
    }
    if (isset($data['__error'])) {
        return ['ok' => false, 'errors' => [(string) ($data['__error'][2] ?? '') ?: 'Could not reach Google.']];
    }
    $from = $data['startDate'] ?? null;
    $to = $data['endDate'] ?? null;
    $errors = [];

    $next = state_update_site('sitelift_search_extras', $sid, function ($all) use ($sid, $wid, $data, $from, $to, $siteUrl, $propertyId, &$errors) {
        $all = is_array($all) ? $all : [];
        $prev = is_array($all[$sid] ?? null) ? $all[$sid] : null;
        // History of another Search Console or GA4 property does not belong to this one.
        foreach ([['gscSource', $siteUrl, ['searchTypes', 'branded', 'rankSegments', 'webDaily', 'pageDaily', 'startDate']], ['gaSource', $propertyId, ['aiReferrals', 'channelDaily', 'startDate']]] as [$f, $now, $parts]) {
            if ($prev !== null && isset($prev[$f]) && $prev[$f] !== $now) {
                $prev = array_diff_key($prev, array_flip($parts));
            }
        }
        $patch = ['syncedAt' => cg_iso_now(), 'gscSource' => $siteUrl, 'gaSource' => $propertyId];

        // ---- GA4 AI assistant referrals ----
        if (cg_truthy($propertyId) && cg_truthy($data['aiReferrals'] ?? null)) {
            $ai = $data['aiReferrals'];
            if (cg_truthy($ai['error'] ?? null)) {
                $patch['aiReferralsError'] = cg_or($ai['error']['message'] ?? null, 'GA4 request failed.');
                $errors[] = 'AI referrals (GA4): ' . cg_str($patch['aiReferralsError']);
            } else {
                $fresh = [];
                foreach ((array) ($ai['rows'] ?? []) as $r) {
                    $r = array_values((array) $r);
                    $fresh[] = [
                        'date' => cg_str($r[0] ?? null),
                        'source' => cg_str(cg_or($r[1] ?? null, '(not set)')),
                        'landingPage' => cg_str(cg_or($r[2] ?? null, '/')),
                        'sessions' => cg_number_or_zero($r[3] ?? null),
                        'engagedSessions' => cg_number_or_zero($r[4] ?? null),
                        'keyEvents' => cg_number_or_zero($r[5] ?? null),
                    ];
                }
                $merged = cg_merge_by_date($prev['aiReferrals'] ?? null, $fresh, $from, $to);
                $patch['aiReferrals'] = count($merged) > CG_MAX_AI_REFERRAL_ROWS ? array_slice($merged, count($merged) - CG_MAX_AI_REFERRAL_ROWS) : $merged;
                $patch['aiReferralsError'] = CG_UNDEF;
            }
        }

        // ---- Search Console: extra search types + branded split ----
        if (cg_truthy($siteUrl) && cg_truthy($data['searchTypes'] ?? null)) {
            $st = $data['searchTypes'];
            $st = is_object($st) ? get_object_vars($st) : (array) $st;
            $prevTypes = is_array($prev['searchTypes'] ?? null) ? $prev['searchTypes'] : [];
            $types = $prevTypes;
            foreach (CG_EXTRA_TYPES as $t) {
                $rows = $st[$t] ?? null;
                if (is_array($rows) && array_is_list($rows)) {
                    $types[$t] = cg_merge_by_date($prevTypes[$t] ?? null, cg_daily_rows($rows), $from, $to);
                }
            }
            $patch['searchTypes'] = $types;
            $typeErrors = cg_truthy($data['searchTypesErrors'] ?? null) ? (array) $data['searchTypesErrors'] : [];
            if ($typeErrors) {
                $msgs = [];
                foreach ($typeErrors as $e) {
                    $msgs[] = cg_str(cg_or(is_array($e) ? ($e['message'] ?? null) : null, 'Search Console request failed.'));
                }
                $patch['searchTypesError'] = implode(' ', array_values(array_unique($msgs)));
                $errors[] = 'Search types (Search Console): ' . $patch['searchTypesError'];
            } else {
                $patch['searchTypesError'] = CG_UNDEF;
            }
        }
        if (cg_truthy($siteUrl) && cg_truthy($data['branded'] ?? null)) {
            $br = $data['branded'];
            if (cg_truthy($br['error'] ?? null)) {
                $patch['brandedError'] = cg_or($br['error']['message'] ?? null, 'Search Console request failed.');
                $errors[] = 'Branded split (Search Console): ' . cg_str($patch['brandedError']);
            } else {
                $rows = (array) ($br['rows'] ?? []);
                $pick = function (string $cls) use ($rows): array {
                    $out = [];
                    foreach ($rows as $r) {
                        $r = array_values((array) $r);
                        if (($r[1] ?? null) === $cls) {
                            $out[] = [$r[0] ?? null, $r[2] ?? null, $r[3] ?? null, $r[4] ?? null];
                        }
                    }
                    return cg_daily_rows($out);
                };
                $prevBranded = is_array($prev['branded'] ?? null) ? $prev['branded'] : null;
                $patch['branded'] = cg_truthy($br['eligible'] ?? null)
                    ? [
                        'eligible' => true,
                        'branded' => cg_merge_by_date($prevBranded['branded'] ?? null, $pick('BRANDED'), $from, $to),
                        'nonBranded' => cg_merge_by_date($prevBranded['nonBranded'] ?? null, $pick('NON_BRANDED'), $from, $to),
                    ]
                    : ['eligible' => false, 'branded' => cg_or($prevBranded['branded'] ?? null, []), 'nonBranded' => cg_or($prevBranded['nonBranded'] ?? null, [])];
                $patch['brandedError'] = CG_UNDEF;
            }
        }

        if (cg_truthy($siteUrl) && cg_truthy($data['rankSegments'] ?? null)) {
            $rs = $data['rankSegments'];
            if (cg_truthy($rs['error'] ?? null)) {
                $patch['rankSegmentsError'] = cg_or($rs['error']['message'] ?? null, 'Search Console request failed.');
                $errors[] = 'Rank estimates by country and device (Search Console): ' . cg_str($patch['rankSegmentsError']);
            } else {
                $patch['rankSegments'] = ['startDate' => $rs['startDate'] ?? null, 'endDate' => $rs['endDate'] ?? null, 'fetchedAt' => cg_iso_now(), 'rows' => array_values((array) ($rs['rows'] ?? []))];
                $patch['rankSegmentsError'] = CG_UNDEF;
            }
        }

        // ---- Exact totals (used for headline numbers) ----
        if (cg_truthy($siteUrl) && cg_truthy($data['webDaily'] ?? null)) {
            $wd = $data['webDaily'];
            if (cg_truthy($wd['error'] ?? null)) {
                $patch['webDailyError'] = cg_or($wd['error']['message'] ?? null, 'Search Console request failed.');
                $errors[] = 'Daily totals (Search Console): ' . cg_str($patch['webDailyError']);
            } else {
                $patch['webDaily'] = cg_merge_by_date($prev['webDaily'] ?? null, cg_daily_rows((array) ($wd['rows'] ?? [])), $from, $to);
                $patch['webDailyError'] = CG_UNDEF;
            }
        }
        if (cg_truthy($siteUrl) && cg_truthy($data['pageDaily'] ?? null)) {
            $pd = $data['pageDaily'];
            if (cg_truthy($pd['error'] ?? null)) {
                $patch['pageDailyError'] = cg_or($pd['error']['message'] ?? null, 'Search Console request failed.');
                $errors[] = 'Clicks per page (Search Console): ' . cg_str($patch['pageDailyError']);
            } else {
                $rows = [];
                foreach ((array) ($pd['rows'] ?? []) as $r) {
                    $r = array_values((array) $r);
                    $rows[] = [cg_str($r[0] ?? null), cg_str($r[1] ?? null), cg_number_or_zero($r[2] ?? null), cg_number_or_zero($r[3] ?? null), isset($r[4]) && is_numeric($r[4]) ? (float) $r[4] : null];
                }
                $patch['pageDaily'] = cg_merge_page_daily($prev['pageDaily'] ?? null, $rows, cg_str($pd['from'] ?? $from), cg_str($to));
                $patch['pageDailyError'] = CG_UNDEF;
            }
        }
        if (cg_truthy($propertyId) && cg_truthy($data['channelDaily'] ?? null)) {
            $cd = $data['channelDaily'];
            if (cg_truthy($cd['error'] ?? null)) {
                $patch['channelDailyError'] = cg_or($cd['error']['message'] ?? null, 'GA4 request failed.');
                $errors[] = 'Daily totals (GA4): ' . cg_str($patch['channelDailyError']);
            } else {
                $fresh = [];
                foreach ((array) ($cd['rows'] ?? []) as $r) {
                    $r = array_values((array) $r);
                    $fresh[] = ['date' => cg_str($r[0] ?? null), 'channel' => cg_str(cg_or($r[1] ?? null, 'Unassigned')), 'sessions' => cg_number_or_zero($r[2] ?? null), 'users' => cg_number_or_zero($r[3] ?? null), 'engagedSessions' => cg_number_or_zero($r[4] ?? null), 'keyEvents' => cg_number_or_zero($r[5] ?? null)];
                }
                $patch['channelDaily'] = cg_merge_by_date($prev['channelDaily'] ?? null, $fresh, $from, $to);
                $patch['channelDailyError'] = CG_UNDEF;
            }
        }

        // Coverage: earliest kept row, latest fetched day.
        $pick = fn(string $k) => array_key_exists($k, $patch) && $patch[$k] !== null ? $patch[$k] : ($prev[$k] ?? null);
        $typesNow = $pick('searchTypes');
        $brandedNow = $pick('branded');
        $lists = [$pick('aiReferrals')];
        foreach (is_array($typesNow) ? $typesNow : [] as $l) {
            $lists[] = $l;
        }
        $lists[] = is_array($brandedNow) ? ($brandedNow['branded'] ?? null) : null;
        $lists[] = is_array($brandedNow) ? ($brandedNow['nonBranded'] ?? null) : null;
        $dates = [$from, $prev['startDate'] ?? null];
        foreach ($lists as $l) {
            $dates[] = is_array($l) && isset($l[0]) && is_array($l[0]) ? ($l[0]['date'] ?? null) : null;
        }
        $dates = array_values(array_filter($dates, 'cg_truthy'));
        usort($dates, fn($a, $b) => strcmp(cg_str($a), cg_str($b)));
        $patch['startDate'] = $dates[0] ?? CG_UNDEF;
        $prevEnd = $prev['endDate'] ?? null;
        $patch['endDate'] = cg_truthy($prevEnd) && strcmp(cg_str($prevEnd), cg_str($to)) > 0 ? $prevEnd : $to;

        // storage.saveSearchExtras: {...all[id], ...patch, websiteId}. aiOverview and unknown fields are kept.
        $next = $prev ?? [];
        foreach ($patch as $k => $v) {
            if ($v === CG_UNDEF) {
                unset($next[$k]);
            } else {
                $next[$k] = $v;
            }
        }
        $next['websiteId'] = $wid;
        $all[$sid] = $next;
        return $all;
    });
    unset($next);
    return ['ok' => !$errors, 'errors' => $errors];
}

/** Clicks per page and day: older stored days are kept when they connect to the fetched ones, up to CG_MAX_PAGE_DAILY rows. */
function cg_merge_page_daily($stored, array $rows, string $from, string $to): array
{
    $before = gmdate('Y-m-d', (int) strtotime($from . ' -1 day'));
    if (is_array($stored) && is_array($stored['rows'] ?? null) && ($stored['from'] ?? '') < $from && ($stored['to'] ?? '') >= $before) {
        $perDay = [];
        foreach ($stored['rows'] as $r) {
            if ($r[0] < $from) {
                $perDay[$r[0]] = ($perDay[$r[0]] ?? 0) + 1;
            }
        }
        krsort($perDay);
        $room = CG_MAX_PAGE_DAILY - count($rows);
        $cut = (string) $stored['from'];
        foreach ($perDay as $d => $n) {
            if (($room -= $n) < 0) {
                $cut = gmdate('Y-m-d', (int) strtotime($d . ' +1 day'));
                break;
            }
        }
        foreach ($stored['rows'] as $r) {
            if ($r[0] < $from && $r[0] >= $cut) {
                $rows[] = $r;
            }
        }
        $from = min($from, $cut);
    }
    return ['from' => $from, 'to' => $to, 'rows' => $rows];
}

/** Keep stored rows dated before / after the fetched window, replace everything inside it; sorted by date. */
function cg_merge_by_date($stored, array $fresh, $from, $to): array
{
    $out = [];
    foreach (is_array($stored) ? $stored : [] as $r) {
        $d = is_array($r) ? ($r['date'] ?? null) : null;
        if ($d === null || $from === null || $to === null) {
            continue; // undefined < x and undefined > x are both false
        }
        if (strcmp(cg_str($d), cg_str($from)) < 0 || strcmp(cg_str($d), cg_str($to)) > 0) {
            $out[] = $r;
        }
    }
    foreach ($fresh as $r) {
        $out[] = $r;
    }
    usort($out, fn($a, $b) => strcmp(cg_str($a['date'] ?? ''), cg_str($b['date'] ?? '')));
    return $out;
}

/** [date, clicks, impressions, position|null] rows to SearchDaily records. */
function cg_daily_rows(array $rows): array
{
    $out = [];
    foreach ($rows as $r) {
        $r = array_values((array) $r);
        $d = ['date' => cg_str($r[0] ?? null), 'clicks' => cg_number_or_zero($r[1] ?? null), 'impressions' => cg_number_or_zero($r[2] ?? null)];
        $pos = $r[3] ?? null;
        if ($pos !== null && cg_js_number($pos) > 0) {
            $d['position'] = cg_n(cg_js_number($pos));
        }
        $out[] = $d;
    }
    return $out;
}

/* ------------------------------------------------------------------ */
/* Helpers that reproduce the TS / JavaScript semantics                 */
/* ------------------------------------------------------------------ */

/** A sync holds up to 100,000 new rows plus the project's stored ones. */
function cg_raise_memory(): void
{
    $cur = trim((string) ini_get('memory_limit'));
    if ($cur === '-1') {
        return;
    }
    $n = (int) $cur;
    $u = strtolower(substr($cur, -1));
    $bytes = $u === 'g' ? $n * 1073741824 : ($u === 'm' ? $n * 1048576 : ($u === 'k' ? $n * 1024 : $n));
    if ($bytes < 1536 * 1048576) {
        @ini_set('memory_limit', '1536M');
    }
}

/** JavaScript truthiness of a JSON value. */
function cg_truthy($v): bool
{
    if (is_array($v) || is_object($v)) {
        return true;
    }
    if (is_float($v)) {
        return $v != 0.0 && !is_nan($v);
    }
    return $v !== null && $v !== false && $v !== '' && $v !== 0;
}

/** a || b || c */
function cg_or(...$vals)
{
    foreach ($vals as $v) {
        if (cg_truthy($v)) {
            return $v;
        }
    }
    return end($vals);
}

/** String(v) for JSON values. */
function cg_str($v): string
{
    if (is_string($v)) {
        return $v;
    }
    if ($v === null) {
        return 'null';
    }
    if (is_bool($v)) {
        return $v ? 'true' : 'false';
    }
    if (is_int($v)) {
        return (string) $v;
    }
    if (is_float($v)) {
        return (string) cg_n($v);
    }
    return is_array($v) ? '' : (string) $v;
}

function cg_float($v): float
{
    return (float) cg_js_number($v);
}

/** Number value for arithmetic: ints stay ints (exact like JS doubles below 2^53). */
function cg_float_or_int($v)
{
    return is_int($v) || is_float($v) ? $v : cg_js_number($v);
}

/** Number(v) */
function cg_js_number($v)
{
    if (is_int($v) || is_float($v)) {
        return $v;
    }
    if ($v === null || $v === false) {
        return 0;
    }
    if ($v === true) {
        return 1;
    }
    if (is_string($v)) {
        $t = cg_trim($v);
        if ($t === '') {
            return 0;
        }
        return is_numeric($t) ? $t + 0 : NAN;
    }
    return NAN;
}

/** Number(v) || 0 */
function cg_number_or_zero($v)
{
    $n = cg_js_number($v);
    return is_float($n) && (is_nan($n) || $n == 0.0) ? 0 : cg_n($n);
}

/** v === 0 for a JSON number. */
function cg_js_eq_zero($v): bool
{
    return (is_int($v) || is_float($v)) && $v == 0;
}

/** Numeric comparison for sort callbacks (a - b). */
function cg_cmp_num($a, $b): int
{
    return cg_float_or_int($a) <=> cg_float_or_int($b);
}

/**
 * A number as the browser would store it: the server decodes JSON, so integral numbers are ints.
 * (PHP would otherwise write 3.0 where JavaScript writes 3.)
 */
function cg_n($v)
{
    if (is_float($v) && is_finite($v) && $v == floor($v) && abs($v) < 9007199254740992.0) {
        return (int) $v;
    }
    return $v;
}

/** Number(x.toFixed(digits)) */
function cg_fixed_num($x, int $digits)
{
    return cg_n((float) cg_to_fixed((float) $x, $digits));
}

/** Number.prototype.toFixed: rounds the exact binary value, ties away from zero. */
function cg_to_fixed(float $x, int $f): string
{
    if (is_nan($x)) {
        return 'NaN';
    }
    if (is_infinite($x)) {
        return $x > 0 ? 'Infinity' : '-Infinity';
    }
    if (abs($x) >= 1e21) {
        return (string) $x;
    }
    $neg = $x < 0;
    $s = sprintf('%.' . ($f + 30) . 'F', abs($x));
    [$ip, $fp] = explode('.', $s) + [1 => ''];
    $digits = $ip . substr($fp, 0, $f);
    if (($fp[$f] ?? '0') >= '5') {
        $i = strlen($digits) - 1;
        while ($i >= 0) {
            if ($digits[$i] === '9') {
                $digits[$i] = '0';
                $i--;
            } else {
                $digits[$i] = chr(ord($digits[$i]) + 1);
                break;
            }
        }
        if ($i < 0) {
            $digits = '1' . $digits;
        }
    }
    $intPart = $f > 0 ? substr($digits, 0, -$f) : $digits;
    $out = ($intPart === '' ? '0' : $intPart) . ($f > 0 ? '.' . substr($digits, -$f) : '');
    return ($neg ? '-' : '') . $out;
}

/** String.prototype.trim() */
function cg_trim(string $s): string
{
    $r = @preg_replace('/^[' . CG_JS_WS . ']+|[' . CG_JS_WS . ']+$/u', '', $s);
    return $r ?? trim($s, " \t\n\r\0\x0B\f");
}

/** String.prototype.toLowerCase() */
function cg_lower(string $s): string
{
    return mb_check_encoding($s, 'UTF-8') ? mb_strtolower($s, 'UTF-8') : strtolower($s);
}

/** Length in UTF-16 code units, like String.prototype.length. */
function cg_js_len(string $s): int
{
    if (!mb_check_encoding($s, 'UTF-8')) {
        return strlen($s);
    }
    return intdiv(strlen(mb_convert_encoding($s, 'UTF-16LE', 'UTF-8')), 2);
}

/** s.replace(/\b\w/g, l => l.toUpperCase()) */
function cg_upper_word_starts(string $s): string
{
    return preg_replace_callback('/(?<![A-Za-z0-9_])[a-z]/', fn($m) => strtoupper($m[0]), $s);
}

/** s.replace(/[^a-zA-Z0-9]/g, '-'): one dash per UTF-16 code unit. */
function cg_js_non_alnum_to_dash(string $s): string
{
    $r = @preg_replace('/[\x{10000}-\x{10FFFF}]/u', '--', $s);
    if ($r === null) {
        return preg_replace('/[^a-zA-Z0-9]/', '-', $s);
    }
    return preg_replace('/[^a-zA-Z0-9]/u', '-', $r);
}

/** Object.values() order: integer-like keys ascending first, then the other keys in insertion order. */
function cg_js_object_values(array $obj): array
{
    $ints = [];
    $rest = [];
    foreach ($obj as $k => $v) {
        $ks = (string) $k;
        if (preg_match('/^(0|[1-9][0-9]*)$/', $ks) && (float) $ks < 4294967295) {
            $ints[$ks] = $v;
        } else {
            $rest[] = $v;
        }
    }
    if (!$ints) {
        return $rest;
    }
    uksort($ints, fn($a, $b) => (float) $a <=> (float) $b);
    return array_merge(array_values($ints), $rest);
}

/** The current time as Date.prototype.toISOString() writes it. */
function cg_iso_now(): string
{
    $t = microtime(true);
    $s = (int) floor($t);
    return gmdate('Y-m-d\TH:i:s', $s) . sprintf('.%03dZ', min(999, (int) floor(($t - $s) * 1000)));
}

/** today() of src/utils/dates.ts: the local date, in the workspace's time zone (Settings) on the server. */
function cg_today(): string
{
    static $tz = null;
    if ($tz === null) {
        $tz = date_default_timezone_get();
        $settings = state_read('sitelift_global_settings');
        $name = is_array($settings) ? ($settings['timezone'] ?? '') : '';
        if (is_string($name) && $name !== '') {
            try {
                new DateTimeZone($name);
                $tz = $name;
            } catch (Throwable $e) {
                /* keep the server default */
            }
        }
    }
    return (new DateTimeImmutable('now', new DateTimeZone($tz)))->format('Y-m-d');
}

/** cleanPropertyId() of google.ts: accepts 123, properties/123 or a GA4 URL. */
function cg_clean_property_id(string $v): string
{
    $s = cg_trim($v);
    if (preg_match('#/p(\d+)#i', $s, $m) || preg_match('#properties/(\d+)#i', $s, $m)) {
        return $m[1];
    }
    $s = preg_replace('#^properties/#i', '', $s);
    $r = @preg_replace('/[#' . CG_JS_WS . ']/u', '', $s);
    return $r ?? preg_replace('/[#\s]/', '', $s);
}

/** brandTermsFromDomain() of google.ts. */
function cg_brand_terms_from_domain(string $domain): array
{
    $host = cg_lower(cg_trim($domain));
    $host = preg_replace('/^sc-domain:/', '', $host);
    $host = preg_replace('#^[a-z]+://#', '', $host);
    $host = preg_replace('#[/?\#:][^\n\r]*\z#', '', $host); // /[/?#:].*$/ (no s flag, $ = end of input)
    $host = preg_replace('/^www\./', '', $host);
    $labels = array_values(array_filter(explode('.', $host), fn($l) => $l !== ''));
    if (!$labels) {
        return [];
    }
    $root = $labels[0];
    $n = count($labels);
    if ($n >= 2) {
        $sld = $labels[$n - 2];
        $tld = $labels[$n - 1];
        $multi = $n >= 3 && cg_js_len($tld) === 2 && in_array($sld, ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ltd', 'plc', 'gen', 'firm', 'ind'], true);
        $root = $multi ? $labels[$n - 3] : $sld;
    }
    $re = fn(string $u, string $a, string $rep, string $s) => @preg_replace($u, $rep, $s) ?? preg_replace($a, $rep, $s);
    $variants = [
        $root,
        $re('/[\-_' . CG_JS_WS . ']+/u', '/[-_\s]+/', '', $root),
        $re('/[\-_]+/u', '/[-_]+/', ' ', $root),
    ];
    $out = [];
    foreach ($variants as $v) {
        $v = cg_trim($v);
        $bare = $re('/[' . CG_JS_WS . ']/u', '/\s/', '', $v);
        if (cg_js_len($bare) >= 3 && !in_array($v, $out, true)) {
            $out[] = $v;
        }
    }
    return $out;
}

/** titleFromPath() of google.ts. */
function cg_title_from_path(string $path): string
{
    $slug = preg_replace('#^/|/$#', '', $path);
    $slug = str_replace('/', ' › ', $slug);
    $slug = preg_replace('/[-_]/', ' ', $slug);
    return $slug !== '' ? cg_upper_word_starts($slug) : 'Homepage';
}

/**
 * pathOf() of google.ts: new URL(url).pathname || '/', or the URL minus scheme + host when it cannot be parsed.
 * Follows the WHATWG URL parser for the cases Search Console URLs can take (percent-encoding, dot segments,
 * backslashes, invalid hosts / ports).
 */
function cg_path_of(string $url): string
{
    $p = cg_url_pathname($url);
    if ($p === null) {
        $p = preg_replace('#^https?://[^/]+#', '', $url);
        return $p !== '' ? $p : '/';
    }
    return $p !== '' ? $p : '/';
}

/** The WHATWG pathname of an absolute URL, or null when new URL() would throw. */
function cg_url_pathname(string $url): ?string
{
    $u = preg_replace('/^[\x00-\x20]+|[\x00-\x20]+$/', '', $url);
    $u = str_replace(["\t", "\n", "\r"], '', $u);
    if (!preg_match('/^([A-Za-z][A-Za-z0-9+.\-]*):(.*)$/s', $u, $m)) {
        return null;
    }
    $scheme = strtolower($m[1]);
    $rest = $m[2];
    $special = in_array($scheme, ['http', 'https', 'ws', 'wss', 'ftp', 'file'], true);
    if ($special) {
        $rest = str_replace('\\', '/', $rest);
    }
    $rest = preg_replace('/[?#].*$/s', '', $rest);
    if ($special || str_starts_with($rest, '//')) {
        if ($special && $scheme !== 'file') {
            $rest = ltrim($rest, '/');
        } elseif (str_starts_with($rest, '//')) {
            $rest = substr($rest, 2);
        }
        $slash = strpos($rest, '/');
        $authority = $slash === false ? $rest : substr($rest, 0, $slash);
        $path = $slash === false ? '' : substr($rest, $slash);
        if ($scheme !== 'file' && !cg_url_authority_ok($authority, $special)) {
            return null;
        }
        if ($path === '') {
            return $special ? '/' : '';
        }
        return cg_url_path($path);
    }
    // Opaque path (e.g. sc-domain:example.com): C0 controls and non-ASCII are percent-encoded.
    return preg_replace_callback('/[\x00-\x1F\x7F-\xFF]/', fn($c) => sprintf('%%%02X', ord($c[0])), $rest);
}

function cg_url_authority_ok(string $authority, bool $special): bool
{
    $at = strrpos($authority, '@');
    $hostport = $at === false ? $authority : substr($authority, $at + 1);
    if ($hostport === '' && $special) {
        return false;
    }
    if (str_starts_with($hostport, '[')) {
        $end = strpos($hostport, ']');
        if ($end === false) {
            return false;
        }
        $port = substr($hostport, $end + 1);
        if ($port !== '' && !preg_match('/^:\d*$/', $port)) {
            return false;
        }
        $port = ltrim($port, ':');
        return $port === '' || (int) $port <= 65535;
    }
    $colon = strrpos($hostport, ':');
    $host = $colon === false ? $hostport : substr($hostport, 0, $colon);
    $port = $colon === false ? '' : substr($hostport, $colon + 1);
    if ($port !== '' && (!ctype_digit($port) || (int) ltrim($port, '0') > 65535)) {
        return false;
    }
    if ($host === '') {
        return !$special;
    }
    if (!$special) {
        return !preg_match('/[\x00\x09\x0A\x0D #\/:<>?@\[\\\\\]^|]/', $host);
    }
    $decoded = rawurldecode($host);
    if (preg_match('/[\x00-\x20#%\/:<>?@\[\\\\\]^|\x7F]/', $decoded)) {
        return false;
    }
    // A host ending in a number must be a valid IPv4 address.
    $labels = explode('.', strtolower($decoded));
    if (end($labels) === '' && count($labels) > 1) {
        array_pop($labels);
    }
    $last = end($labels);
    if (preg_match('/^(\d+|0x[0-9a-f]*)$/', (string) $last)) {
        if (count($labels) > 4) {
            return false;
        }
        $nums = [];
        foreach ($labels as $l) {
            if (preg_match('/^0x([0-9a-f]*)$/', $l, $mm)) {
                $nums[] = $mm[1] === '' ? 0 : hexdec($mm[1]);
            } elseif (preg_match('/^0[0-7]+$/', $l)) {
                $nums[] = octdec($l);
            } elseif (preg_match('/^\d+$/', $l)) {
                $nums[] = (float) $l;
            } else {
                return false;
            }
        }
        $lastN = array_pop($nums);
        foreach ($nums as $x) {
            if ($x > 255) {
                return false;
            }
        }
        return $lastN < 256 ** (5 - count($labels));
    }
    return true;
}

/** Percent-encode a special URL's path and resolve dot segments. */
function cg_url_path(string $path): string
{
    $segments = explode('/', substr($path, 1));
    $out = [];
    $n = count($segments);
    foreach ($segments as $i => $seg) {
        $seg = preg_replace_callback('/[\x00-\x20"<>`{}\x7F-\xFF]/', fn($c) => sprintf('%%%02X', ord($c[0])), $seg);
        $isLast = $i === $n - 1;
        $l = strtolower($seg);
        if (in_array($l, ['..', '.%2e', '%2e.', '%2e%2e'], true)) {
            array_pop($out);
            if ($isLast) {
                $out[] = '';
            }
        } elseif ($l === '.' || $l === '%2e') {
            if ($isLast) {
                $out[] = '';
            }
        } else {
            $out[] = $seg;
        }
    }
    return '/' . implode('/', $out);
}
