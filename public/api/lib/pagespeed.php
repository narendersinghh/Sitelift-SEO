<?php
declare(strict_types=1);

/*
 * PageSpeed Insights v5 (lab + field data) and Chrome UX Report (field data) helpers.
 * Both use the workspace Google API key from Settings > Google & Search APIs (googleApiKey).
 * Without a key PSI shares an anonymous pool that often answers 429, so a key is treated as required.
 */

function google_api_key(): string
{
    $s = read_json('state/sitelift_global_settings.json', []) ?: [];
    return trim((string) ($s['googleApiKey'] ?? ''));
}

/**
 * Run PageSpeed Insights for one URL. $strategy: mobile|desktop.
 * Returns ['ok'=>true, 'finalUrl', 'scores'=>[performance, accessibility, best-practices, seo] (0-100 or null),
 * 'lab'=>[lcpMs, cls, tbtMs, fcpMs, speedIndexMs, ttfbMs, bytes], 'field'=>['scope'=>url|origin|null, metrics...], 'raw'=>[audits subset]]
 * or ['ok'=>false, 'error'=>message, 'status'=>http].
 */
function psi_run(string $url, string $strategy = 'mobile'): array
{
    $key = google_api_key();
    if ($key === '') {
        return ['ok' => false, 'status' => 0, 'error' => 'Add a Google API key in Settings > Google & Search APIs to run PageSpeed checks.'];
    }
    $q = 'url=' . rawurlencode($url) . '&strategy=' . ($strategy === 'desktop' ? 'desktop' : 'mobile') . '&key=' . rawurlencode($key);
    foreach (['PERFORMANCE', 'ACCESSIBILITY', 'BEST_PRACTICES', 'SEO'] as $c) {
        $q .= '&category=' . $c;
    }
    [$st, $j] = http_request('GET', 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed?' . $q, [], null, 90);
    if ($st !== 200 || !is_array($j)) {
        return ['ok' => false, 'status' => $st, 'error' => 'PageSpeed Insights: ' . (is_array($j) ? ($j['error']['message'] ?? "HTTP {$st}") : "HTTP {$st}")];
    }
    $lh = $j['lighthouseResult'] ?? [];
    $a = $lh['audits'] ?? [];
    $num = fn(string $id) => isset($a[$id]['numericValue']) ? (float) $a[$id]['numericValue'] : null;
    $scores = [];
    foreach (['performance', 'accessibility', 'best-practices', 'seo'] as $c) {
        $s = $lh['categories'][$c]['score'] ?? null;
        $scores[$c] = $s === null ? null : (int) round($s * 100);
    }
    return [
        'ok' => true,
        'finalUrl' => (string) ($j['id'] ?? $url),
        'strategy' => $strategy,
        'scores' => $scores,
        'lab' => [
            'lcpMs' => $num('largest-contentful-paint'),
            'cls' => $num('cumulative-layout-shift'),
            'tbtMs' => $num('total-blocking-time'),
            'fcpMs' => $num('first-contentful-paint'),
            'speedIndexMs' => $num('speed-index'),
            'ttfbMs' => $num('server-response-time'),
            'bytes' => $num('total-byte-weight'),
        ],
        'field' => psi_field($j['loadingExperience'] ?? null) ?? psi_field($j['originLoadingExperience'] ?? null, 'origin'),
        'fetchedAt' => gmdate('c'),
    ];
}

/** Field metrics from a PSI loadingExperience block; null when there is no data. CLS comes back x100 and is scaled to the real value. */
function psi_field($le, string $scope = 'url'): ?array
{
    if (!is_array($le) || empty($le['metrics'])) {
        return null;
    }
    if (($le['origin_fallback'] ?? false) === true) {
        $scope = 'origin';
    }
    $m = $le['metrics'];
    $p = fn(string $k) => isset($m[$k]['percentile']) ? (float) $m[$k]['percentile'] : null;
    $cat = fn(string $k) => $m[$k]['category'] ?? null;
    $cls = $p('CUMULATIVE_LAYOUT_SHIFT_SCORE');
    return [
        'scope' => $scope,
        'overall' => $le['overall_category'] ?? null,
        'lcpMs' => $p('LARGEST_CONTENTFUL_PAINT_MS'), 'lcpCategory' => $cat('LARGEST_CONTENTFUL_PAINT_MS'),
        'inpMs' => $p('INTERACTION_TO_NEXT_PAINT'), 'inpCategory' => $cat('INTERACTION_TO_NEXT_PAINT'),
        'cls' => $cls === null ? null : $cls / 100, 'clsCategory' => $cat('CUMULATIVE_LAYOUT_SHIFT_SCORE'),
        'fcpMs' => $p('FIRST_CONTENTFUL_PAINT_MS'),
        'ttfbMs' => $p('EXPERIMENTAL_TIME_TO_FIRST_BYTE'),
    ];
}

/**
 * Chrome UX Report record (p75 field data, last 28 days). $target is an origin (https://example.com) or a full URL.
 * $formFactor: PHONE|DESKTOP|TABLET|'' (all). $history=true returns weekly periods (up to 40).
 * Returns ['ok'=>true, 'scope'=>origin|url, 'metrics'=>[name=>p75 or list of p75 for history], 'periods'=>[...]] or ['ok'=>false,'status','error'] (404 = not enough traffic).
 */
function crux_query(string $target, string $formFactor = '', bool $history = false): array
{
    $key = google_api_key();
    if ($key === '') {
        return ['ok' => false, 'status' => 0, 'error' => 'Add a Google API key in Settings > Google & Search APIs to read Chrome UX Report data.'];
    }
    $isOrigin = !preg_match('#^https?://[^/]+/.+#', $target);
    $body = [$isOrigin ? 'origin' : 'url' => $isOrigin ? rtrim($target, '/') : $target, 'metrics' => ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift', 'first_contentful_paint', 'experimental_time_to_first_byte']];
    if ($formFactor !== '') {
        $body['formFactor'] = strtoupper($formFactor);
    }
    if ($history) {
        $body['collectionPeriodCount'] = 40;
    }
    $ep = $history ? 'queryHistoryRecord' : 'queryRecord';
    [$st, $j] = http_request('POST', 'https://chromeuxreport.googleapis.com/v1/records:' . $ep . '?key=' . rawurlencode($key), ['Content-Type' => 'application/json'], $body, 30);
    if ($st !== 200 || !is_array($j)) {
        return ['ok' => false, 'status' => $st, 'error' => $st === 404 ? 'Not enough Chrome traffic for field data.' : 'CrUX: ' . (is_array($j) ? ($j['error']['message'] ?? "HTTP {$st}") : "HTTP {$st}")];
    }
    $rec = $j['record'] ?? [];
    $out = [];
    foreach (($rec['metrics'] ?? []) as $name => $m) {
        if ($history) {
            $out[$name] = array_map(fn($v) => $v === null || $v === 'NaN' ? null : (float) $v, $m['percentilesTimeseries']['p75s'] ?? []);
        } else {
            $out[$name] = isset($m['percentiles']['p75']) ? (float) $m['percentiles']['p75'] : null;
        }
    }
    return ['ok' => true, 'scope' => $isOrigin ? 'origin' : 'url', 'metrics' => $out, 'periods' => $history ? ($rec['collectionPeriods'] ?? []) : [$rec['collectionPeriod'] ?? null]];
}

/** Check a key against the CrUX API (fast; PSI takes 10-40 s). */
function pagespeed_test(string $key): void
{
    if ($key === '') {
        json_error(422, 'NO_KEY', 'Enter an API key first.');
    }
    [$st, $j] = http_request('POST', 'https://chromeuxreport.googleapis.com/v1/records:queryRecord?key=' . rawurlencode($key), ['Content-Type' => 'application/json'], ['origin' => 'https://www.google.com'], 30);
    if ($st === 200) {
        json_out(['success' => true, 'message' => 'Key works: Chrome UX Report answered. Make sure the PageSpeed Insights API is enabled on the same project too.']);
    }
    $msg = is_array($j) ? (string) ($j['error']['message'] ?? '') : '';
    if ($st === 0) {
        json_out(['success' => false, 'message' => 'Could not reach Google from this server. Check the server\'s internet connection and try again.']);
    }
    $hint = stripos($msg, 'not been used') !== false || stripos($msg, 'disabled') !== false ? ' Enable the Chrome UX Report API in Cloud Console.' : '';
    $lead = in_array($st, [400, 401, 403], true) ? 'Google rejected this key' : 'Google could not check the key right now (error ' . $st . ')';
    json_out(['success' => false, 'message' => $lead . ($msg !== '' ? ': ' . rtrim($msg, '.') . '.' : '.') . $hint]);
}
