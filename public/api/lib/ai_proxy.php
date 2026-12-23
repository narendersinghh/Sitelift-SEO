<?php
declare(strict_types=1);

/*
 * Server-side relay for the built-in AI: POST /api/ai/complete {system, prompt, temperature?, model?, maxTokens?}.
 *
 * The browser normally calls the AI provider itself. It uses this relay when that call cannot leave the browser
 * (the page's Content-Security-Policy only allows the four big providers, so a custom endpoint is always blocked;
 * a proxy, extension or network filter can block the others). The provider, API key and custom endpoint are read
 * from the saved global settings here and never from the request, so the relay cannot send the key anywhere else.
 * A custom endpoint must resolve to a public address (same guard as the website scan), checked before each call.
 * Provider failures answer HTTP 424 with the provider's own message (they are not server errors, so they are not
 * written to Logs, Errors).
 */

require_once __DIR__ . '/sitescan.php';

const AI_PROXY_MAX_PROMPT = 400000; // characters of system + prompt
const AI_PROXY_TIMEOUT = 100;       // seconds for one provider call

/** The saved AI settings (provider, key, model, endpoint). */
function ai_proxy_settings(): array
{
    $g = state_read('sitelift_global_settings');
    $ai = is_array($g) && is_array($g['aiSettings'] ?? null) ? $g['aiSettings'] : [];
    return [
        // Only an explicit false turns the AI off (settings saved before the switch existed count as on, as Settings shows them).
        'enabled' => !array_key_exists('enabled', $ai) || !in_array($ai['enabled'], [false, 'false', 0, '0'], true),
        'provider' => in_array($ai['provider'] ?? '', ['gemini', 'openai', 'anthropic', 'openrouter', 'custom'], true) ? $ai['provider'] : 'openai',
        'apiKey' => trim((string) ($ai['apiKey'] ?? '')),
        'model' => trim((string) ($ai['model'] ?? '')),
        'customEndpoint' => trim((string) ($ai['customEndpoint'] ?? '')),
        'temperature' => is_numeric($ai['temperature'] ?? null) ? (float) $ai['temperature'] : 0.7,
    ];
}

/**
 * A custom endpoint the server may call: http(s), no credentials in the URL, a public address.
 * @return array{0:string,1:string,2:int,3:string}|null url, host, port, pinned ip
 */
function ai_proxy_endpoint(string $url): ?array
{
    $p = parse_url($url);
    if (!is_array($p)) {
        return null;
    }
    $scheme = strtolower((string) ($p['scheme'] ?? ''));
    $host = strtolower((string) ($p['host'] ?? ''));
    if (!in_array($scheme, ['http', 'https'], true) || $host === '' || isset($p['user']) || isset($p['pass'])) {
        return null;
    }
    $port = (int) ($p['port'] ?? ($scheme === 'https' ? 443 : 80));
    $ip = sitescan_public_ip(trim($host, '[]'));
    return $ip === null ? null : [$url, $host, $port, $ip];
}

/**
 * One JSON POST. Redirects are not followed (a redirect could lead to a private address).
 * @return array{0:int,1:string,2:string} status, body, curl error
 */
function ai_proxy_post(string $url, array $headers, array $payload, ?array $pin = null): array
{
    $ch = curl_init($url);
    $opts = [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => (string) json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER => array_merge(['Content-Type: application/json', 'Accept: application/json'], $headers),
        CURLOPT_TIMEOUT => AI_PROXY_TIMEOUT,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_USERAGENT => 'Sitelift-SEO/' . (defined('SITELIFT_VERSION') ? SITELIFT_VERSION : '2') . ' (AI relay)',
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
    ];
    if ($pin) {
        $opts[CURLOPT_RESOLVE] = [$pin[1] . ':' . $pin[2] . ':' . $pin[3]];
    }
    curl_setopt_array($ch, $opts);
    $body = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_errno($ch) ? curl_error($ch) : '';
    curl_close($ch);
    return [$status, is_string($body) ? $body : '', $err];
}

/** Provider error text from a JSON error body (OpenAI, Anthropic, Gemini and OpenRouter shapes). */
function ai_proxy_error_detail(string $body): string
{
    $j = json_decode($body, true);
    if (!is_array($j)) {
        return mb_substr(trim(strip_tags($body)), 0, 200);
    }
    $e = $j['error'] ?? null;
    $msg = is_array($e) ? ($e['message'] ?? '') : (is_string($e) ? $e : ($j['message'] ?? ''));
    return mb_substr(trim((string) $msg), 0, 400);
}

/** POST /api/ai/complete */
function ai_proxy_route(array $me, string $r1, string $method): void
{
    if ($r1 !== 'complete' || $method !== 'POST') {
        json_error(404, 'NOT_FOUND', 'Unknown AI route.');
    }
    $ai = ai_proxy_settings();
    if (!$ai['enabled'] || ($ai['apiKey'] === '' && ($ai['customEndpoint'] === '' || $ai['provider'] === 'gemini'))) {
        json_error(409, 'AI_NOT_SET_UP', 'The built-in AI is not set up. Add an AI provider and key in Settings, AI, then try again.');
    }
    // Every call costs the agency money: a generous hourly limit per user stops a loop, not normal work.
    throttle('ai:' . ($me['id'] ?? ''), 150, 3600);
    set_time_limit(120);

    $b = body();
    $system = is_string($b['system'] ?? null) ? $b['system'] : '';
    $prompt = is_string($b['prompt'] ?? null) ? $b['prompt'] : '';
    if (trim($prompt) === '') {
        json_error(422, 'EMPTY_PROMPT', 'Nothing to send to the AI.');
    }
    if (strlen($system) + strlen($prompt) > AI_PROXY_MAX_PROMPT) {
        json_error(413, 'PROMPT_TOO_LONG', 'The request for the AI is too long.');
    }
    $temperature = is_numeric($b['temperature'] ?? null) ? max(0.0, min(2.0, (float) $b['temperature'])) : $ai['temperature'];
    $maxTokens = is_numeric($b['maxTokens'] ?? null) ? max(1, min(16000, (int) $b['maxTokens'])) : 2000;
    // The model may come from the request (a screen can ask for another model of the same provider), never the key or endpoint.
    $reqModel = trim((string) ($b['model'] ?? ''));
    $model = $reqModel !== '' && preg_match('#^[A-Za-z0-9._:/@+-]{1,120}$#', $reqModel) ? $reqModel : $ai['model'];

    $provider = $ai['provider'];
    $key = $ai['apiKey'];
    // Gemini always uses Google's API (the browser call ignores the custom endpoint for it too).
    $custom = $provider === 'gemini' ? '' : $ai['customEndpoint'];
    $pin = null;
    if ($custom !== '') {
        $pin = ai_proxy_endpoint($custom);
        if ($pin === null) {
            json_error(422, 'BAD_ENDPOINT', 'The custom AI endpoint in Settings, AI must be a public http(s) address. Private and local addresses cannot be used from the server.');
        }
    }

    if ($provider === 'gemini') {
        $name = 'Gemini';
        $m = $model !== '' ? $model : 'gemini-2.5-flash';
        $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($m) . ':generateContent';
        $headers = ['x-goog-api-key: ' . $key];
        $payload = ['contents' => [['parts' => [['text' => $prompt]]]], 'generationConfig' => ['temperature' => $temperature, 'maxOutputTokens' => $maxTokens]];
        if ($system !== '') {
            $payload['systemInstruction'] = ['parts' => [['text' => $system]]];
        }
    } elseif ($provider === 'anthropic') {
        $name = 'Anthropic';
        $url = $custom !== '' ? $custom : 'https://api.anthropic.com/v1/messages';
        $headers = ['x-api-key: ' . $key, 'anthropic-version: 2023-06-01'];
        // 'claude-3-5-sonnet' was the preset of older versions: Anthropic has no such model.
        // No temperature: current Claude models refuse it. Their thinking counts towards max_tokens, so leave room for the answer.
        $payload = ['model' => $model !== '' && $model !== 'claude-3-5-sonnet' ? $model : 'claude-sonnet-5-6', 'max_tokens' => 16000, 'messages' => [['role' => 'user', 'content' => $prompt]]];
        if ($system !== '') {
            $payload['system'] = $system;
        }
    } else {
        // OpenAI, OpenRouter and any OpenAI-compatible endpoint (provider "custom" or a custom endpoint).
        $isRouter = $provider === 'openrouter';
        $name = $custom !== '' ? 'The custom AI endpoint' : ($isRouter ? 'OpenRouter' : 'OpenAI');
        $url = $custom !== '' ? $custom : ($isRouter ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions');
        $headers = $key !== '' ? ['Authorization: Bearer ' . $key] : [];
        if ($isRouter) {
            $headers[] = 'X-Title: Sitelift SEO';
        }
        $messages = $system !== '' ? [['role' => 'system', 'content' => $system]] : [];
        $messages[] = ['role' => 'user', 'content' => $prompt];
        $payload = ['model' => $model !== '' ? $model : ($isRouter ? 'openai/gpt-4o-mini' : 'gpt-4o-mini'), 'messages' => $messages, 'temperature' => $temperature];
    }

    [$status, $raw, $err] = ai_proxy_post($url, $headers, $payload, $pin);
    if ($status === 0) {
        $why = stripos($err, 'timed out') !== false ? 'it did not answer within ' . AI_PROXY_TIMEOUT . ' seconds' : 'the server could not connect' . ($err !== '' ? ' (' . $err . ')' : '');
        json_error(424, 'AI_UNREACHABLE', $name . ' could not be reached from the server: ' . $why . '.');
    }
    if ($status < 200 || $status >= 300) {
        $detail = ai_proxy_error_detail($raw);
        json_error(424, 'AI_PROVIDER_ERROR', $name . ' returned HTTP ' . $status . ($detail !== '' ? ': ' . $detail : '.'), ['providerStatus' => $status]);
    }
    $j = json_decode($raw, true);
    if (!is_array($j)) {
        json_error(424, 'AI_BAD_REPLY', $name . ' sent a reply that is not JSON.');
    }
    if ($provider === 'gemini') {
        $text = '';
        foreach ((array) ($j['candidates'][0]['content']['parts'] ?? []) as $part) {
            $text .= is_array($part) ? (string) ($part['text'] ?? '') : '';
        }
    } elseif ($provider === 'anthropic') {
        if (($j['stop_reason'] ?? '') === 'refusal') {
            json_error(424, 'AI_REFUSED', 'Claude declined to answer this request.');
        }
        $text = '';
        foreach ((array) ($j['content'] ?? []) as $c) {
            $text .= is_array($c) ? (string) ($c['text'] ?? '') : '';
        }
    } else {
        $text = (string) ($j['choices'][0]['message']['content'] ?? '');
    }
    json_out(['text' => $text, 'via' => 'server']);
}
