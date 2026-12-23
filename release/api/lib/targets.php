<?php
declare(strict_types=1);

/*
 * Research websites ("Any website" targets) for the research modules (Site audit, Competitors, Market).
 *
 * A target is any public website someone wants to analyse without making it a project (a prospect, a
 * competitor, a client before onboarding). Targets have ids "ext-" + 16 hex characters; project ids are
 * "site-<timestamp>", so the two never collide and every module route (/api/<module>/<id>/...) accepts
 * either. module_site() turns a target into a site-shaped array with external = true and no Google fields.
 *
 * Store: data_dir()/modules/_targets.json, a JSON list, written atomically under the "targets" lock.
 * Visibility: the creator, and users with the Administrator access level. Creating needs the "sync"
 * permission; editing and deleting need "sync" and being the creator or an Administrator.
 * Contract and examples: docs/RESEARCH_TARGETS.md.
 */

const TARGETS_MAX_PER_USER = 100;
const TARGETS_MAX_KEYWORDS = 200;
const TARGETS_MAX_COMPETITORS = 20;

function is_target_id(string $id): bool
{
    return (bool) preg_match('/^ext-[0-9a-f]{16}$/', $id);
}

function targets_file(): string
{
    $d = data_dir() . '/modules';
    if (!is_dir($d)) {
        @mkdir($d, 0775, true);
    }
    return $d . '/_targets.json';
}

/** @return array[] every stored target (no access check). */
function targets_all(): array
{
    $f = targets_file();
    if (!is_file($f)) {
        return [];
    }
    $d = json_decode((string) @file_get_contents($f), true);
    return is_array($d) ? array_values(array_filter($d, fn($t) => is_array($t) && is_target_id((string) ($t['id'] ?? '')))) : [];
}

function targets_write(array $list): void
{
    $f = targets_file();
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, json_encode(array_values($list), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE), LOCK_EX) === false || !@rename($tmp, $f)) {
        @unlink($tmp);
        json_error(500, 'WRITE_FAILED', 'Could not save the research website.');
    }
    @chmod($f, 0600);
}

/** Administrators (access level) see every target; everyone else only their own. */
function target_visible(array $me, array $t): bool
{
    return user_level($me) === 'admin' || (string) ($t['createdBy'] ?? '') === (string) ($me['id'] ?? '');
}

/** May $me change or delete $t? Needs "sync" plus being the creator or an Administrator. */
function target_editable(array $me, array $t): bool
{
    return user_can($me, 'sync') && target_visible($me, $t);
}

/** @return array[] targets $me may see, most recently used first. */
function targets_list(array $me): array
{
    $list = array_values(array_filter(targets_all(), fn($t) => target_visible($me, $t)));
    usort($list, fn($a, $b) => strcmp((string) ($b['lastUsedAt'] ?? $b['createdAt'] ?? ''), (string) ($a['lastUsedAt'] ?? $a['createdAt'] ?? '')));
    return $list;
}

function target_get(string $id): ?array
{
    if (!is_target_id($id)) {
        return null;
    }
    foreach (targets_all() as $t) {
        if ($t['id'] === $id) {
            return $t;
        }
    }
    return null;
}

/** Insert or replace (by id). Callers hold the "targets" lock when they read-modify-write. */
function target_save(array $t): void
{
    $list = targets_all();
    $found = false;
    foreach ($list as $i => $x) {
        if ($x['id'] === $t['id']) {
            $list[$i] = $t;
            $found = true;
        }
    }
    if (!$found) {
        $list[] = $t;
    }
    targets_write($list);
}

/** Remove a target and every module folder that holds its data. */
function target_delete(string $id): void
{
    if (!is_target_id($id)) {
        return;
    }
    targets_write(array_values(array_filter(targets_all(), fn($t) => $t['id'] !== $id)));
    foreach (glob(data_dir() . '/modules/*', GLOB_ONLYDIR) ?: [] as $moduleDir) {
        targets_rmtree($moduleDir . '/' . $id);
    }
}

function targets_rmtree(string $dir): void
{
    if (!is_dir($dir) || is_link($dir)) {
        return;
    }
    foreach (scandir($dir) ?: [] as $f) {
        if ($f === '.' || $f === '..') {
            continue;
        }
        $p = $dir . '/' . $f;
        is_dir($p) && !is_link($p) ? targets_rmtree($p) : @unlink($p);
    }
    @rmdir($dir);
}

/** Is a module site (from module_site) a research website rather than a project? */
function module_is_external(array $site): bool
{
    return !empty($site['external']) || is_target_id((string) ($site['id'] ?? ''));
}

/** Site-shaped array the module libraries receive for a target (no Google fields). */
function target_as_site(array $t): array
{
    return [
        'id' => $t['id'], 'name' => $t['name'], 'domain' => $t['domain'], 'url' => $t['url'], 'external' => true,
        'country' => $t['country'], 'language' => $t['language'], 'keywords' => $t['keywords'] ?? [], 'competitors' => $t['competitors'] ?? [],
        'createdBy' => $t['createdBy'] ?? '',
    ];
}

/** Record a module visit (lastUsedAt), at most once a minute per target. */
function target_touch(string $id): void
{
    with_lock('targets', function () use ($id) {
        $t = target_get($id);
        if ($t && strtotime((string) ($t['lastUsedAt'] ?? '1970-01-01')) < time() - 60) {
            $t['lastUsedAt'] = gmdate('c');
            target_save($t);
        }
    });
}

/* ------------------------------ Validation ------------------------------ */

/** Test-only switch (never set in production): allows 127.0.0.1 and other ports for local fixture sites. */
function targets_local_ok(): bool
{
    return getenv('SITELIFT_ALLOW_LOCAL_FETCH') === '1';
}

/**
 * Clean an entered website address. Returns ['url','domain','host'] or ['error' => message].
 * url: scheme://domain/ (the root, or the entered path when one was given); domain: lower-case host as
 * entered (www kept) plus a non-default port; host: the bare host name (no www., no port) used to find duplicates.
 * $resolve(host): public IP or null (default sitescan_public_ip); $exists(host): whether DNS knows the host.
 */
function target_normalize_url(string $raw, ?callable $resolve = null, ?callable $exists = null): array
{
    $raw = trim($raw);
    if ($raw === '') {
        return ['error' => 'Enter the website address, for example example.com.'];
    }
    if (strlen($raw) > 2048) {
        return ['error' => 'The address is too long (2,048 characters at most).'];
    }
    if (preg_match('/[\s<>"\\\\^`{|}]/', $raw)) {
        return ['error' => 'The address contains spaces or characters that are not allowed.'];
    }
    if (!preg_match('~^[a-z][a-z0-9+.-]*://~i', $raw)) {
        if (preg_match('~^[a-z][a-z0-9+.-]*:(?!\d)~i', $raw)) {
            return ['error' => 'Only http:// and https:// addresses can be analysed.'];
        }
        $raw = 'https://' . ltrim($raw, '/');
    }
    $p = parse_url($raw);
    if (!is_array($p) || empty($p['host'])) {
        return ['error' => 'This is not a valid website address.'];
    }
    $scheme = strtolower((string) ($p['scheme'] ?? ''));
    if (!in_array($scheme, ['http', 'https'], true)) {
        return ['error' => 'Only http:// and https:// addresses can be analysed.'];
    }
    if (isset($p['user']) || isset($p['pass'])) {
        return ['error' => 'Remove the user name or password from the address.'];
    }
    $host = strtolower(rtrim((string) $p['host'], '.'));
    if (function_exists('idn_to_ascii') && preg_match('/[^\x20-\x7e]/', $host)) {
        $host = strtolower((string) idn_to_ascii($host, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46));
    }
    $local = targets_local_ok();
    $isIp = filter_var(trim($host, '[]'), FILTER_VALIDATE_IP) !== false;
    if ($isIp && !($local && str_starts_with($host, '127.'))) {
        return ['error' => 'Enter a domain name, not an IP address.'];
    }
    if (!$isIp) {
        if (strlen($host) > 253 || !preg_match('/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/', $host)) {
            return ['error' => 'This is not a valid domain name.'];
        }
        $testHost = $local && $host === 'localhost'; // test-only: local fixture sites
        if (!$testHost && (strpos($host, '.') === false || preg_match('/\.(local|localhost|internal|lan|home|corp|intranet|test|invalid|example|onion)$/', $host))) {
            return ['error' => 'Enter a public domain name (for example example.com).'];
        }
    }
    $port = isset($p['port']) ? (int) $p['port'] : null;
    $defaultPort = $scheme === 'https' ? 443 : 80;
    if ($port !== null && $port !== $defaultPort && !$local) {
        return ['error' => 'Only websites on the standard ports (80 and 443) can be analysed.'];
    }
    $resolve ??= fn(string $h) => sitescan_public_ip($h);
    $exists ??= fn(string $h) => filter_var($h, FILTER_VALIDATE_IP) !== false || (bool) gethostbynamel($h);
    if (!$exists($host)) {
        return ['error' => 'Could not find ' . $host . ': the domain does not resolve. Check the spelling.'];
    }
    if ($resolve($host) === null) {
        return ['error' => $host . ' points to a private or reserved network address and cannot be analysed.'];
    }
    $domain = $host . ($port !== null && $port !== $defaultPort ? ':' . $port : '');
    $path = (string) ($p['path'] ?? '');
    $path = $path === '' ? '/' : $path;
    if (strlen($path) > 512) {
        $path = '/';
    }
    return ['url' => $scheme . '://' . $domain . $path, 'domain' => $domain, 'host' => (string) preg_replace('/^www\./', '', $host)];
}

/** Clean a list of keywords or competitor domains. */
function targets_clean_list($in, int $max, bool $domains = false): array
{
    $v = is_array($in) ? $in : preg_split('/[\r\n,]+/', (string) $in);
    $out = [];
    foreach ($v as $x) {
        $x = trim(mb_substr(preg_replace('/\s+/', ' ', (string) $x) ?? '', 0, 200));
        if ($domains) {
            $x = strtolower((string) preg_replace('~^[a-z]+://~i', '', $x));
            $x = explode('/', $x)[0];
            $x = (string) preg_replace('/^www\./', '', rtrim($x, '.'));
            if (!preg_match('/^[a-z0-9.-]+\.[a-z0-9-]{2,}$/', $x)) {
                continue;
            }
        }
        if ($x !== '' && !in_array(mb_strtolower($x), array_map('mb_strtolower', $out), true)) {
            $out[] = $x;
        }
        if (count($out) >= $max) {
            break;
        }
    }
    return $out;
}

function targets_default_country(): string
{
    $s = read_json('state/sitelift_global_settings.json', []);
    foreach (['defaultCountry', 'serpCountry', 'country'] as $k) {
        $c = strtoupper(trim((string) ($s[$k] ?? '')));
        if (preg_match('/^[A-Z]{2}$/', $c)) {
            return $c;
        }
    }
    return 'US';
}

/** Apply editable fields from a request body to $t (name, country, language, keywords, competitors). */
function targets_apply_fields(array $t, array $b): array
{
    if (array_key_exists('name', $b)) {
        $n = trim(mb_substr(preg_replace('/\s+/', ' ', (string) $b['name']) ?? '', 0, 120));
        $t['name'] = $n !== '' ? $n : ($t['name'] ?? $t['domain']);
    }
    if (array_key_exists('country', $b)) {
        $c = strtoupper(trim((string) $b['country']));
        if ($c !== '' && !preg_match('/^[A-Z]{2}$/', $c)) {
            json_error(422, 'INVALID_COUNTRY', 'Country must be a two-letter code such as US or GB.');
        }
        $t['country'] = $c !== '' ? $c : targets_default_country();
    }
    if (array_key_exists('language', $b)) {
        $l = strtolower(trim((string) $b['language']));
        if ($l !== '' && !preg_match('/^[a-z]{2}$/', $l)) {
            json_error(422, 'INVALID_LANGUAGE', 'Language must be a two-letter code such as en or de.');
        }
        $t['language'] = $l !== '' ? $l : 'en';
    }
    if (array_key_exists('keywords', $b)) {
        $t['keywords'] = targets_clean_list($b['keywords'], TARGETS_MAX_KEYWORDS);
    }
    if (array_key_exists('competitors', $b)) {
        $t['competitors'] = targets_clean_list($b['competitors'], TARGETS_MAX_COMPETITORS, true);
    }
    return $t;
}

/** Response shape: the stored record plus who created it and whether $me may change it. */
function target_public(array $me, array $t): array
{
    static $names = null;
    if ($names === null) {
        $names = [];
        foreach (users() as $u) {
            $names[(string) ($u['id'] ?? '')] = (string) ($u['name'] ?? $u['email'] ?? '');
        }
    }
    return $t + ['createdByName' => $names[(string) ($t['createdBy'] ?? '')] ?? '', 'canEdit' => target_editable($me, $t)];
}

/** @return array{count:int,score:?int,at:?string,running:bool}|null null without any audit */
function target_audit_info(string $id): ?array
{
    if (!is_dir(data_dir() . '/modules/audit/' . $id)) {
        return null;
    }
    $runs = array_values(array_filter((array) module_read('audit', $id, 'runs', []), 'is_array'));
    $cur = module_read('audit', $id, 'current', null);
    $running = false;
    if (is_array($cur) && preg_match('/^[a-z0-9_-]+$/i', (string) ($cur['runId'] ?? ''))) {
        $st = json_decode((string) @file_get_contents(data_dir() . '/modules/audit/' . $id . '/' . $cur['runId'] . '/state.json'), true);
        $running = ($st['status'] ?? '') === 'running';
    }
    $full = array_values(array_filter($runs, fn($r) => ($r['mode'] ?? 'site') !== 'list' && empty($r['listKey']) && isset($r['score'])))[0] ?? $runs[0] ?? null;
    return $full || $running ? ['count' => count($runs), 'score' => isset($full['score']) ? (int) $full['score'] : null, 'at' => $full['finishedAt'] ?? null, 'running' => $running] : null;
}

/* -------------------------------- Routes -------------------------------- */

/** /api/targets[/<id>]: GET list, POST create, PATCH update, DELETE remove. */
function targets_route(array $me, string $id, string $method): void
{
    if ($id === '' && $method === 'GET') {
        $list = targets_list($me);
        // Research home of the audit: how many audits each website has and how the newest one went.
        $audit = fn(array $t): array => ['audit' => target_audit_info((string) $t['id'])];
        json_out(['targets' => array_map(fn($t) => target_public($me, $t) + $audit($t), $list), 'canCreate' => user_can($me, 'sync'), 'maxPerUser' => TARGETS_MAX_PER_USER]);
    }
    if ($id === '' && $method === 'POST') {
        require_perm($me, 'sync');
        throttle('targets-create:' . ($me['id'] ?? ''), 60, 3600);
        $b = body();
        $n = target_normalize_url((string) ($b['url'] ?? ''));
        if (isset($n['error'])) {
            json_error(422, 'INVALID_URL', $n['error']);
        }
        [$t, $created] = with_lock('targets', function () use ($me, $b, $n) {
            $uid = (string) ($me['id'] ?? '');
            $mine = array_values(array_filter(targets_all(), fn($t) => (string) ($t['createdBy'] ?? '') === $uid));
            foreach ($mine as $t) {
                if (($t['host'] ?? '') === $n['host']) {
                    $t['lastUsedAt'] = gmdate('c');
                    target_save($t);
                    return [$t, false];
                }
            }
            if (count($mine) >= TARGETS_MAX_PER_USER) {
                json_error(409, 'TARGET_LIMIT', 'You already have ' . TARGETS_MAX_PER_USER . ' research websites, the most one user can keep. Delete ones you no longer need, then add this one.');
            }
            $now = gmdate('c');
            $t = ['id' => 'ext-' . bin2hex(random_bytes(8)), 'url' => $n['url'], 'domain' => $n['domain'], 'host' => $n['host'], 'name' => $n['domain'],
                'country' => targets_default_country(), 'language' => 'en', 'keywords' => [], 'competitors' => [],
                'createdBy' => $uid, 'createdAt' => $now, 'updatedAt' => $now, 'lastUsedAt' => $now];
            $t = targets_apply_fields($t, array_intersect_key($b, array_flip(['name', 'country', 'language', 'keywords', 'competitors'])));
            target_save($t);
            return [$t, true];
        });
        if ($created) {
            log_activity('research_website_added', 'Added research website ' . $t['domain'], null, $me);
        }
        json_out(['success' => true, 'created' => $created, 'target' => target_public($me, $t)]);
    }
    if ($id === '') {
        json_error(405, 'METHOD', 'Unsupported method.');
    }
    $t = target_get($id);
    if (!$t || !target_visible($me, $t)) {
        json_error(404, 'NO_TARGET', 'Research website not found.');
    }
    if ($method === 'GET') {
        json_out(['target' => target_public($me, $t)]);
    }
    if (!target_editable($me, $t)) {
        json_error(403, 'NO_PERMISSION', user_can($me, 'sync') ? 'Only the person who added this website or an Administrator can change it.' : 'Your access level does not allow you to run syncs and audits. Ask an administrator to change it.');
    }
    if ($method === 'PATCH' || $method === 'PUT') {
        $b = body();
        $t = with_lock('targets', function () use ($id, $b) {
            $t = target_get($id);
            if (!$t) {
                json_error(404, 'NO_TARGET', 'Research website not found.');
            }
            $t = targets_apply_fields($t, $b);
            $t['updatedAt'] = gmdate('c');
            target_save($t);
            return $t;
        });
        json_out(['success' => true, 'target' => target_public($me, $t)]);
    }
    if ($method === 'DELETE') {
        with_lock('targets', fn() => target_delete($id));
        log_activity('research_website_deleted', 'Deleted research website ' . $t['domain'] . ' and its research data', null, $me);
        json_out(['success' => true]);
    }
    json_error(405, 'METHOD', 'Unsupported method.');
}
