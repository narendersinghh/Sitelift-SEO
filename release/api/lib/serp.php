<?php
/**
 * SERP rank tracking providers (Serper.dev, SerpApi, DataForSEO, Bright Data).
 * API keys are read from the saved Sitelift settings on the server.
 */

declare(strict_types=1);

function serp_settings(array $override = []): array
{
    $s = read_json('state/sitelift_global_settings.json', []) ?: [];
    $provider = $override['provider'] ?? ($s['serpProvider'] ?? 'built_in');
    $key = $override['apiKey'] ?? '';
    if ($key === '') {
        $key = $provider === 'brightdata' ? ($s['brightDataApiToken'] ?? ($s['serpApiKey'] ?? '')) : ($s['serpApiKey'] ?? '');
    }
    return [
        'provider' => $provider,
        'apiKey' => trim((string) $key),
        'zone' => trim((string) ($override['zone'] ?? ($s['brightDataZone'] ?? ''))),
        'endpoint' => trim((string) ($override['endpoint'] ?? ($s['serpApiEndpoint'] ?? ''))),
        'depth' => max(10, min(100, (int) ($s['brightDataDepthLimit'] ?? 100))),
    ];
}

function norm_host(string $u): string
{
    $h = parse_url(strpos($u, '://') ? $u : 'https://' . $u, PHP_URL_HOST) ?: $u;
    return preg_replace('#^www\.#', '', strtolower($h));
}

/**
 * Run one Google search with the configured provider.
 * Returns ['organic' => [[position, url, title], ...]] or ['error' => message].
 */
function serp_search(array $cfg, string $q, string $country, string $lang, string $device): array
{
    $country = strtolower($country ?: 'us');
    $lang = strtolower($lang ?: 'en');
    $device = $device === 'mobile' ? 'mobile' : 'desktop';
    $num = $cfg['depth'];
    $p = $cfg['provider'];
    if ($cfg['apiKey'] === '' && $p !== 'custom') {
        return ['error' => 'No API key saved for this rank tracking provider. Add it in Settings → Rank Tracking.'];
    }
    $organic = [];
    if ($p === 'serper') {
        [$st, $j] = http_request('POST', 'https://google.serper.dev/search', ['X-API-KEY' => $cfg['apiKey'], 'Content-Type' => 'application/json'], ['q' => $q, 'gl' => $country, 'hl' => $lang, 'num' => $num], 60);
        if ($st !== 200) {
            return ['error' => 'Serper: ' . ($j['message'] ?? "HTTP {$st}")];
        }
        foreach (($j['organic'] ?? []) as $o) {
            $organic[] = [(int) ($o['position'] ?? count($organic) + 1), $o['link'] ?? '', $o['title'] ?? ''];
        }
    } elseif ($p === 'serpapi') {
        $url = 'https://serpapi.com/search.json?' . http_build_query(['engine' => 'google', 'q' => $q, 'gl' => $country, 'hl' => $lang, 'num' => $num, 'device' => $device, 'api_key' => $cfg['apiKey']]);
        [$st, $j] = http_request('GET', $url, [], null, 60);
        if ($st !== 200 || !empty($j['error'])) {
            return ['error' => 'SerpApi: ' . ($j['error'] ?? "HTTP {$st}")];
        }
        foreach (($j['organic_results'] ?? []) as $o) {
            $organic[] = [(int) ($o['position'] ?? count($organic) + 1), $o['link'] ?? '', $o['title'] ?? ''];
        }
    } elseif ($p === 'dataforseo') {
        // apiKey = "login:password" or base64 of it.
        $auth = strpos($cfg['apiKey'], ':') !== false ? base64_encode($cfg['apiKey']) : $cfg['apiKey'];
        [$st, $j] = http_request('POST', 'https://api.dataforseo.com/v3/serp/google/organic/live/regular', ['Authorization' => 'Basic ' . $auth, 'Content-Type' => 'application/json'], [[
            'keyword' => $q, 'location_code' => ['us' => 2840, 'gb' => 2826, 'uk' => 2826, 'in' => 2356, 'ca' => 2124, 'au' => 2036, 'de' => 2276, 'fr' => 2250, 'ae' => 2784, 'sg' => 2702, 'nz' => 2554, 'za' => 2710][$country] ?? 2840, 'language_code' => $lang, 'device' => $device, 'depth' => $num, 'se_domain' => 'google.com',
        ]], 90);
        $task = $j['tasks'][0] ?? [];
        if ($st !== 200 || ($task['status_code'] ?? 0) >= 40000) {
            return ['error' => 'DataForSEO: ' . ($task['status_message'] ?? ($j['status_message'] ?? "HTTP {$st}"))];
        }
        foreach (($task['result'][0]['items'] ?? []) as $o) {
            if (($o['type'] ?? '') === 'organic') {
                $organic[] = [(int) ($o['rank_group'] ?? count($organic) + 1), $o['url'] ?? '', $o['title'] ?? ''];
            }
        }
    } elseif ($p === 'brightdata') {
        if ($cfg['zone'] === '') {
            return ['error' => 'Bright Data: add your SERP zone name in Settings → Rank Tracking.'];
        }
        $g = 'https://www.google.com/search?' . http_build_query(['q' => $q, 'gl' => $country, 'hl' => $lang, 'num' => $num, 'brd_json' => 1] + ($device === 'mobile' ? ['brd_mobile' => 1] : []));
        [$st, $j, $raw] = http_request('POST', 'https://api.brightdata.com/request', ['Authorization' => 'Bearer ' . $cfg['apiKey'], 'Content-Type' => 'application/json'], ['zone' => $cfg['zone'], 'url' => $g, 'format' => 'raw'], 90);
        if ($st !== 200) {
            return ['error' => 'Bright Data: ' . ($j['message'] ?? substr($raw, 0, 200) ?: "HTTP {$st}")];
        }
        foreach (($j['organic'] ?? []) as $o) {
            $organic[] = [(int) ($o['rank'] ?? count($organic) + 1), $o['link'] ?? '', $o['title'] ?? ''];
        }
    } else {
        return ['error' => 'Choose a live rank tracking provider (Serper, SerpApi, DataForSEO or Bright Data) in Settings → Rank Tracking.'];
    }
    return ['organic' => $organic];
}

function serp_test(array $b): void
{
    $cfg = serp_settings(array_filter([
        'provider' => $b['provider'] ?? null,
        'apiKey' => trim((string) ($b['apiKey'] ?? $b['token'] ?? '')),
        'zone' => $b['zone'] ?? null,
        'endpoint' => $b['endpoint'] ?? null,
    ], fn($v) => $v !== null && $v !== ''));
    if ($cfg['provider'] === 'built_in') {
        json_out(['success' => true, 'provider' => 'built_in', 'message' => 'Estimate mode is active: positions are estimated from your Search Console average position. Add a SERP API key for exact live rankings.']);
    }
    if ($cfg['provider'] === 'custom') {
        json_error(422, 'UNSUPPORTED', 'Custom endpoints are not supported for live rank checks. Choose Serper, SerpApi, DataForSEO or Bright Data.');
    }
    $cfg['depth'] = 10;
    $r = serp_search($cfg, 'seo tools', 'us', 'en', 'desktop');
    if (isset($r['error'])) {
        json_out(['success' => false, 'error' => 'PROVIDER_ERROR', 'message' => $r['error']]);
    }
    json_out(['success' => true, 'provider' => $cfg['provider'], 'message' => 'Connection verified: received ' . count($r['organic']) . ' live Google results.']);
}

function serp_rank(array $b): void
{
    $cfg = serp_settings();
    $keyword = trim((string) ($b['keyword'] ?? ''));
    $domain = norm_host((string) ($b['domain'] ?? ''));
    if ($keyword === '' || $domain === '') {
        json_error(422, 'MISSING_PARAMS', 'keyword and domain are required.');
    }
    $r = serp_search($cfg, $keyword, (string) ($b['country'] ?? 'us'), (string) ($b['language'] ?? 'en'), (string) ($b['device'] ?? 'desktop'));
    if (isset($r['error'])) {
        json_out(['success' => false, 'message' => $r['error']]);
    }
    $rank = null;
    $url = null;
    foreach ($r['organic'] as [$pos, $link]) {
        $h = norm_host($link);
        if ($h === $domain || substr($h, -strlen('.' . $domain)) === '.' . $domain) {
            $rank = $pos;
            $url = $link;
            break;
        }
    }
    json_out(['success' => true, 'provider' => $cfg['provider'], 'rank' => $rank, 'url' => $url, 'checked' => count($r['organic']), 'top' => array_slice($r['organic'], 0, 10)]);
}
