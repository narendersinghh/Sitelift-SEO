<?php
/**
 * Workspace state: per-user project scope and merge-on-save.
 *
 * Collections are stored as JSON per key. Saves merge by record id, so two tabs or two people editing
 * different records no longer overwrite each other, and a user limited to some projects can neither
 * see nor change other projects' records.
 */

declare(strict_types=1);

const STATE_WEBSITES_KEY = 'sitelift_websites';

/** null = every project, otherwise the allowed website ids. */
function user_scope(array $u): ?array
{
    $ids = $u['assignedWebsiteIds'] ?? ['all'];
    if (!is_array($ids) || !$ids || in_array('all', $ids, true)) {
        return null;
    }
    return array_values(array_map('strval', $ids));
}

function is_full_admin(array $u): bool
{
    return ($u['role'] ?? 'admin') === 'admin' && user_scope($u) === null;
}

/* ---------------------------- Access levels ---------------------------- */
// What a user may change. Viewing is always allowed within the user's projects; users, app updates,
// Google credentials and the scheduler stay with Administrators (full access to all projects).
const ACCESS_PERMS = ['projects', 'reports', 'settings', 'connections', 'keywords', 'sync', 'logs'];
const ACCESS_LEVELS = [
    'admin' => ACCESS_PERMS,
    'manager' => ACCESS_PERMS,
    'editor' => ['reports', 'keywords', 'sync'],
    'viewer' => [],
];
const ACCESS_PERM_LABELS = [
    'projects' => 'add, edit or delete projects',
    'reports' => 'create, edit or delete reports',
    'settings' => 'change settings',
    'connections' => 'change Google connections',
    'keywords' => 'change keywords, rules and pages',
    'sync' => 'run syncs and rank checks',
    'logs' => 'view activity and error logs',
];
// Saved collections and the permissions that may change them (any one of them is enough). Unlisted
// keys hold data written by syncs and are open to everyone who can see the project.
const STATE_KEY_PERMS = [
    'sitelift_monthly_reports' => ['reports'],
    'sitelift_report_designs' => ['reports', 'settings'],
    'sitelift_global_settings' => ['settings'],
    'sitelift_company_profile' => ['settings'],
    'sitelift_company_profiles' => ['settings'],
    'sitelift_ai_settings' => ['settings'],
    'sitelift_ga_connections' => ['connections', 'sync'],
    'sitelift_gsc_connections' => ['connections', 'sync'],
    'sitelift_keywords' => ['keywords', 'sync'],
    'sitelift_category_rules' => ['keywords'],
    'sitelift_hidden_pages' => ['keywords'],
    'sitelift_submitted_pages' => ['keywords'],
    'sitelift_activities' => ['keywords'],
    'sitelift_insights' => ['keywords', 'sync'],
    'sitelift_search_extras' => ['sync'],
];

function user_level(array $u): string
{
    $r = (string) ($u['role'] ?? 'admin');
    return isset(ACCESS_LEVELS[$r]) || $r === 'custom' ? $r : 'admin';
}

/** @return string[] */
function user_perms(array $u): array
{
    $level = user_level($u);
    if ($level === 'custom') {
        return array_values(array_intersect(ACCESS_PERMS, array_map('strval', (array) ($u['permissions'] ?? []))));
    }
    return ACCESS_LEVELS[$level];
}

function user_can(array $u, string ...$perms): bool
{
    return (bool) array_intersect($perms, user_perms($u));
}

function require_perm(array $u, string ...$perms): void
{
    if (!user_can($u, ...$perms)) {
        json_error(403, 'NO_PERMISSION', 'Your access level does not allow you to ' . (ACCESS_PERM_LABELS[$perms[0]] ?? 'do this') . '. Ask an administrator to change it.');
    }
}

/** Clean a requested access level + permission list (for user create/update). */
function access_input(array $b): array
{
    $role = (string) ($b['role'] ?? 'admin');
    if (!isset(ACCESS_LEVELS[$role]) && $role !== 'custom') {
        $role = 'admin';
    }
    $perms = $role === 'custom' ? array_values(array_intersect(ACCESS_PERMS, array_map('strval', (array) ($b['permissions'] ?? [])))) : [];
    return [$role, $perms];
}

/** Project records: adding, removing or renaming needs "projects"; Google link fields need "connections". */
function state_check_websites(array $me, $before, $value, array $deleted, bool $patch): void
{
    if (user_can($me, 'projects')) {
        return;
    }
    $old = [];
    foreach (state_is_id_list($before) ? $before : [] as $w) {
        $old[(string) $w['id']] = $w;
    }
    if ($deleted) {
        foreach ($deleted as $id) {
            if (isset($old[(string) $id])) {
                require_perm($me, 'projects');
            }
        }
    }
    $core = ['name', 'domain', 'timezone', 'brandTerms', 'status', 'trafficDeclineThreshold', 'business'];
    $link = ['gscSiteUrl', 'gaPropertyId', 'googleAuthSource'];
    foreach (is_array($value) && array_is_list($value) ? $value : [] as $w) {
        if (!is_array($w) || !isset($w['id'])) {
            continue;
        }
        $o = $old[(string) $w['id']] ?? null;
        if ($o === null) {
            require_perm($me, 'projects');
        }
        foreach ($core as $f) {
            if (json_encode($o[$f] ?? null) !== json_encode($w[$f] ?? null)) {
                require_perm($me, 'projects');
            }
        }
        foreach ($link as $f) {
            if (json_encode($o[$f] ?? null) !== json_encode($w[$f] ?? null)) {
                require_perm($me, 'connections', 'projects');
            }
        }
    }
}

/**
 * GA4 / Search Console links (sitelift_ga_connections, sitelift_gsc_connections): syncs update their status
 * ('sync'), but pointing a project at another property needs 'connections' or 'projects', like the link
 * fields of the project itself. Copying the project's own saved link into the map stays allowed.
 */
function state_check_connections(array $me, string $key, $before, $value, array $deleted): void
{
    if (user_can($me, 'connections', 'projects')) {
        return;
    }
    $field = $key === 'sitelift_ga_connections' ? 'propertyId' : 'siteUrl';
    $siteField = $key === 'sitelift_ga_connections' ? 'gaPropertyId' : 'gscSiteUrl';
    $old = is_array($before) && !array_is_list($before) ? $before : [];
    $sites = [];
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && isset($w['id'])) {
            $sites[(string) $w['id']] = (string) ($w[$siteField] ?? '');
        }
    }
    $linkOf = fn($entry) => is_array($entry) ? trim((string) ($entry[$field] ?? '')) : '';
    foreach ($deleted as $k) {
        if ($linkOf($old[(string) $k] ?? null) !== '') {
            require_perm($me, 'connections', 'projects');
        }
    }
    if (!is_array($value) || ($value !== [] && array_is_list($value))) {
        return;
    }
    foreach ($value as $k => $entry) {
        $now = $linkOf($entry);
        if ($now !== $linkOf($old[(string) $k] ?? null) && $now !== '' && $now !== trim($sites[(string) $k] ?? '')) {
            require_perm($me, 'connections', 'projects');
        }
    }
}

/* ------------------------------ Secret fields ------------------------------ */
// Keys used only by the server (SERP providers, Google API key, legacy OAuth secret) are never sent to the
// browser in full: reads get "••••••••" plus the last 4 characters, and a save that sends that mask back
// keeps the stored value. The AI key stays readable: the browser calls the AI provider directly.
const STATE_SECRET_FIELDS = ['sitelift_global_settings' => ['serpApiKey', 'brightDataApiToken', 'googleApiKey', 'googleClientSecret', 'serpCustomHeaders', 'cronSecretToken']];
const STATE_SECRET_MASK = '••••••••';

function state_is_masked($v): bool
{
    return is_string($v) && str_starts_with($v, STATE_SECRET_MASK);
}

/** The value as the browser may see it. */
function state_mask_secrets(string $key, $value)
{
    if (!isset(STATE_SECRET_FIELDS[$key]) || !is_array($value)) {
        return $value;
    }
    foreach (STATE_SECRET_FIELDS[$key] as $f) {
        if (is_string($value[$f] ?? null) && $value[$f] !== '' && !state_is_masked($value[$f])) {
            $value[$f] = STATE_SECRET_MASK . (strlen($value[$f]) >= 16 ? substr($value[$f], -4) : '');
        }
    }
    return $value;
}

/** Put the stored secrets back where a save sent the mask (unchanged field). */
function state_restore_secrets(string $key, $merged, $before)
{
    if (!isset(STATE_SECRET_FIELDS[$key]) || !is_array($merged)) {
        return $merged;
    }
    foreach (STATE_SECRET_FIELDS[$key] as $f) {
        if (state_is_masked($merged[$f] ?? null)) {
            $old = is_array($before) ? ($before[$f] ?? '') : '';
            $merged[$f] = is_string($old) && !state_is_masked($old) ? $old : '';
        }
    }
    return $merged;
}

/** A submitted secret: the stored one when the browser sent the mask back. */
function state_secret_input(string $key, string $field, string $submitted): string
{
    if (!state_is_masked($submitted)) {
        return $submitted;
    }
    $s = state_read($key);
    return is_array($s) && is_string($s[$field] ?? null) ? $s[$field] : '';
}

function require_full_admin(): array
{
    $u = require_user();
    if (!is_full_admin($u)) {
        json_error(403, 'FORBIDDEN', 'Only administrators with access to all projects can do this.');
    }
    return $u;
}

function state_read(string $key)
{
    $f = data_dir() . '/state/' . $key . '.json';
    return is_file($f) ? json_decode((string) file_get_contents($f), true) : null;
}

/**
 * Read-modify-write one state key on the server (used by the server-side scheduler).
 * Holds the same lock as browser saves, so the two never interleave. $fn receives the current
 * value (null when the key doesn't exist) and returns the new value.
 */
function state_update(string $key, callable $fn)
{
    if (!preg_match('/^sitelift_[a-z0-9_]{1,60}$/', $key)) {
        throw new InvalidArgumentException('Invalid state key.');
    }
    return with_lock('state-' . $key, function () use ($key, $fn) {
        $next = $fn(state_read($key));
        write_raw('state/' . $key . '.json', json_encode($next, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
        return $next;
    });
}

/** Whether a stored file holds valid JSON (json_validate() on PHP 8.3+, which does not build the value). */
function state_valid_json(string $raw): bool
{
    if ($raw === '') {
        return false;
    }
    return function_exists('json_validate') ? json_validate($raw) : json_decode($raw) !== null || strtolower(trim($raw)) === 'null';
}

function state_site_ids(): array
{
    $ids = [];
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && isset($w['id'])) {
            $ids[(string) $w['id']] = true;
        }
    }
    return $ids;
}

function state_is_id_list($v): bool
{
    if (!is_array($v) || !array_is_list($v)) {
        return false;
    }
    foreach ($v as $item) {
        if (!is_array($item) || !array_key_exists('id', $item)) {
            return false;
        }
    }
    return true;
}

/** The website a record belongs to, or null for workspace-wide records. */
function state_site_of(string $key, array $item): ?string
{
    if ($key === STATE_WEBSITES_KEY) {
        return (string) $item['id'];
    }
    return isset($item['websiteId']) && $item['websiteId'] !== '' ? (string) $item['websiteId'] : null;
}

function state_allowed(?string $site, ?array $scope): bool
{
    return $scope === null || $site === null || in_array($site, $scope, true);
}

/** Remove records of projects the user cannot access. */
function state_filter(string $key, $value, ?array $scope, array $siteIds)
{
    if ($scope === null || !is_array($value)) {
        return $value;
    }
    if (state_is_id_list($value)) {
        return array_values(array_filter($value, fn($i) => state_allowed(state_site_of($key, $i), $scope)));
    }
    if (!array_is_list($value)) {
        foreach (array_keys($value) as $k) {
            if (isset($siteIds[(string) $k]) && !in_array((string) $k, $scope, true)) {
                unset($value[$k]);
            }
        }
    }
    return $value;
}

/**
 * Merge an incoming save into the stored value.
 * - Lists of records: incoming records replace stored ones by id; stored records the client never saw are kept;
 *   records the client deleted ($deleted ids) are removed. $replace drops every stored record in scope first.
 * - Maps keyed by website id: same idea per key.
 * - Anything else: the incoming value wins.
 * Records outside the user's scope are always kept as stored and can never be written by that user.
 */
function state_merge(string $key, $current, $incoming, array $deleted, bool $replace, ?array $scope, array $siteIds)
{
    $del = array_fill_keys(array_map('strval', $deleted), true);
    // {} from the browser decodes to []; when the stored value is a map, treat it as an empty map
    // (otherwise a user limited to some projects could wipe other projects' entries).
    if ($incoming === [] && is_array($current) && $current !== [] && !array_is_list($current)) {
        $incomingMap = true;
    } else {
        $incomingMap = is_array($incoming) && $incoming !== [] && !array_is_list($incoming);
    }
    if (!$incomingMap && state_is_id_list($incoming) && ($current === null || state_is_id_list($current))) {
        $out = [];
        $seen = [];
        foreach ($incoming as $item) {
            $site = state_site_of($key, $item);
            if ($scope !== null && $site !== null && !in_array($site, $scope, true)) {
                continue;
            }
            $id = (string) $item['id'];
            if (isset($seen[$id])) {
                continue;
            }
            $seen[$id] = true;
            $out[] = $item;
        }
        foreach ((array) $current as $item) {
            $id = (string) $item['id'];
            if (isset($seen[$id])) {
                continue;
            }
            $inScope = state_allowed(state_site_of($key, $item), $scope);
            if ($inScope && ($replace || isset($del[$id]))) {
                continue;
            }
            $out[] = $item;
        }
        return $out;
    }
    // An empty array is stored for an empty map; treat it as one.
    $currentIsMap = is_array($current) && ($current === [] ? $incomingMap : !array_is_list($current));
    if ($incomingMap && $currentIsMap) {
        $siteKeyed = false;
        foreach (array_keys($incoming + $current) as $k) {
            if (isset($siteIds[(string) $k])) {
                $siteKeyed = true;
                break;
            }
        }
        if ($siteKeyed) {
            $out = $current;
            foreach (array_keys($current) as $k) {
                $k = (string) $k;
                $inScope = !isset($siteIds[$k]) || $scope === null || in_array($k, $scope, true);
                if ($inScope && ($replace || isset($del[$k]))) {
                    unset($out[$k]);
                }
            }
            foreach ($incoming as $k => $v) {
                $k = (string) $k;
                if (isset($siteIds[$k]) && $scope !== null && !in_array($k, $scope, true)) {
                    continue;
                }
                $out[$k] = $v;
            }
            return $out;
        }
    }
    return $incoming;
}

/**
 * Apply a partial save: only the records that changed are sent, plus the ids (or map keys) that were removed.
 * Everything else stays as stored, in its stored order. New list records listed in $front go first.
 */
function state_patch(string $key, $current, $incoming, array $deleted, string $kind, array $front, array $order, ?array $scope, array $siteIds)
{
    $del = array_fill_keys(array_map('strval', $deleted), true);
    $incoming = is_array($incoming) ? $incoming : [];
    if ($kind === 'list') {
        $current = state_is_id_list($current) ? $current : [];
        $pos = [];
        foreach ($current as $i => $item) {
            $pos[(string) $item['id']] = $i;
        }
        $head = [];
        $tail = [];
        $isFront = array_fill_keys(array_map('strval', $front), true);
        foreach ($incoming as $item) {
            if (!is_array($item) || !array_key_exists('id', $item) || !state_allowed(state_site_of($key, $item), $scope)) {
                continue;
            }
            $id = (string) $item['id'];
            if (isset($pos[$id])) {
                if (state_allowed(state_site_of($key, $current[$pos[$id]]), $scope)) {
                    $current[$pos[$id]] = $item;
                }
            } elseif (isset($isFront[$id])) {
                $head[$id] = $item;
            } else {
                $tail[$id] = $item;
            }
        }
        $out = array_values($head);
        foreach ($current as $item) {
            $id = (string) $item['id'];
            if (isset($del[$id]) && state_allowed(state_site_of($key, $item), $scope)) {
                continue;
            }
            $out[] = $item;
        }
        foreach ($tail as $item) {
            $out[] = $item;
        }
        if ($order) {
            $rank = array_flip(array_map('strval', $order));
            $n = count($rank);
            $keyed = [];
            foreach ($out as $i => $item) {
                $keyed[] = [$rank[(string) $item['id']] ?? $n + $i, $item];
            }
            usort($keyed, fn($a, $b) => $a[0] <=> $b[0]);
            $out = array_column($keyed, 1);
        }
        return $out;
    }
    $out = is_array($current) && ($current === [] || !array_is_list($current)) ? $current : [];
    $blocked = fn($k) => isset($siteIds[$k]) && $scope !== null && !in_array($k, $scope, true);
    foreach (array_keys($del) as $k) {
        if (!$blocked((string) $k)) {
            unset($out[$k]);
        }
    }
    foreach ($incoming as $k => $v) {
        if (!$blocked((string) $k)) {
            $out[$k] = $v;
        }
    }
    return $out;
}

/** Large saves arrive in parts (?part=1&parts=N&upload=ID). Returns the whole body once the last part is in. */
function state_collect_parts(string $key, array $me): ?string
{
    $parts = (int) ($_GET['parts'] ?? 1);
    if ($parts <= 1) {
        return null;
    }
    $part = (int) ($_GET['part'] ?? 0);
    $upload = (string) ($_GET['upload'] ?? '');
    if ($parts > 64 || $part < 1 || $part > $parts || !preg_match('/^[a-z0-9]{8,40}$/', $upload)) {
        json_error(400, 'BAD_PART', 'Invalid upload part.');
    }
    $dir = data_dir() . '/tmp';
    @mkdir($dir, 0700, true);
    foreach (glob($dir . '/part-*') ?: [] as $f) {
        if (@filemtime($f) < time() - 3600) {
            @unlink($f);
        }
    }
    $base = $dir . '/part-' . preg_replace('/[^a-z0-9_-]/i', '', (string) ($me['id'] ?? 'u')) . '-' . $key . '-' . $upload . '-';
    $raw = raw_body();
    if (strlen($raw) > 16 * 1024 * 1024) {
        json_error(413, 'TOO_LARGE', 'Upload part is too large.');
    }
    file_put_contents($base . $part, $raw);
    for ($i = 1; $i <= $parts; $i++) {
        if (!is_file($base . $i)) {
            json_out(['success' => true, 'part' => $part]);
        }
    }
    $all = '';
    for ($i = 1; $i <= $parts; $i++) {
        $all .= (string) file_get_contents($base . $i);
        @unlink($base . $i);
    }
    return $all;
}

/** Keep one compressed workspace body (see state_route); older copies are removed. */
function state_cache_store(string $file, string $gz): void
{
    $dir = dirname($file);
    if (!is_dir($dir)) {
        @mkdir($dir, 0700, true);
    }
    foreach (glob($dir . '/state-*.json.gz') ?: [] as $old) {
        if ($old !== $file) {
            @unlink($old);
        }
    }
    $tmp = $file . '.' . bin2hex(random_bytes(4)) . '.tmp';
    if (@file_put_contents($tmp, $gz) !== false && @rename($tmp, $file)) {
        @chmod($file, 0600);
    } else {
        @unlink($tmp);
    }
}

function state_route(string $r1, string $method): void
{
    $me = require_user();
    $scope = user_scope($me);
    $dir = data_dir() . '/state';
    if ($r1 === '' && $method === 'GET') {
        $siteIds = $scope === null ? [] : state_site_ids();
        $files = glob($dir . '/*.json') ?: [];
        // Users with every project get the same body until a state file changes: keep it compressed on disk, so a
        // sign-in reads one small file instead of reading, checking and compressing every collection again.
        $cacheFile = '';
        if ($scope === null && gzip_accepted()) {
            $sig = [SITELIFT_VERSION];
            foreach ($files as $f) {
                $st = @stat($f);
                $sig[] = basename($f) . ':' . ($st ? $st['ino'] . ':' . $st['mtime'] . ':' . $st['size'] : '-');
            }
            $cacheFile = data_dir() . '/cache/state-' . substr(hash('sha256', implode("\n", $sig)), 0, 32) . '.json.gz';
            if (is_file($cacheFile)) {
                if (function_exists('logs_flush_deferred')) {
                    logs_flush_deferred(200, []);
                }
                json_send_gzip($cacheFile, true);
            }
        }
        $out = [];
        foreach ($files as $f) {
            $key = basename($f, '.json');
            $raw = (string) file_get_contents($f);
            // Users with every project get the stored JSON as it is (no decode + re-encode of large collections).
            if ($scope === null && !isset(STATE_SECRET_FIELDS[$key]) && state_valid_json($raw)) {
                $out[] = json_encode($key, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . ':' . $raw;
                continue;
            }
            $v = state_mask_secrets($key, state_filter($key, json_decode($raw, true), $scope, $siteIds));
            $out[] = json_encode($key, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE) . ':' . json_encode($v, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            unset($raw, $v);
        }
        if (function_exists('logs_flush_deferred')) {
            logs_flush_deferred(200, []);
        }
        $body = '{"state":{' . implode(',', $out) . '}}';
        unset($out);
        if ($cacheFile !== '' && strlen($body) > 65536) {
            $gz = gzencode($body, 5);
            if ($gz !== false) {
                unset($body);
                state_cache_store($cacheFile, $gz);
                json_send_gzip($gz);
            }
        }
        json_send($body);
    }
    if ($r1 === 'reset' && $method === 'POST') {
        require_full_admin();
        $bk = data_dir() . '/backups/state-before-reset-' . gmdate('Ymd-His');
        @mkdir($bk, 0700, true);
        foreach (glob($dir . '/*.json') ?: [] as $f) {
            @copy($f, $bk . '/' . basename($f));
            @unlink($f);
        }
        log_activity('workspace_reset', 'Deleted all workspace data (a backup was kept on the server)', null, $me);
        json_out(['success' => true]);
    }
    if (!preg_match('/^sitelift_[a-z0-9_]{1,60}$/', $r1)) {
        json_error(400, 'BAD_KEY', 'Invalid state key.');
    }
    if ($method === 'GET') {
        $f = $dir . '/' . $r1 . '.json';
        $raw = is_file($f) ? (string) file_get_contents($f) : '';
        if ($scope === null && !isset(STATE_SECRET_FIELDS[$r1]) && state_valid_json($raw)) {
            json_send('{"value":' . $raw . '}');
        }
        json_out(['value' => state_mask_secrets($r1, state_filter($r1, $raw === '' ? null : json_decode($raw, true), $scope, state_site_ids()))]);
    }
    if ($method === 'PUT' || $method === 'POST') {
        if (isset(STATE_KEY_PERMS[$r1])) {
            require_perm($me, ...STATE_KEY_PERMS[$r1]);
        }
        $raw = state_collect_parts($r1, $me) ?? raw_body();
        if (strlen($raw) > 160 * 1024 * 1024) {
            json_error(413, 'TOO_LARGE', 'This data set is too large to save.');
        }
        if (strlen($raw) > 8 * 1024 * 1024) {
            $ml = trim((string) ini_get('memory_limit'));
            $n = (int) $ml * (['g' => 1073741824, 'm' => 1048576, 'k' => 1024][strtolower(substr($ml, -1))] ?? 1);
            if ($ml !== '-1' && $n < 1024 * 1048576) {
                @ini_set('memory_limit', '1024M');
            }
        }
        $body = json_decode($raw, true);
        if (json_last_error() !== JSON_ERROR_NONE) {
            json_error(400, 'BAD_JSON', 'Invalid JSON payload.');
        }
        // v2 clients send {"__sl":2,"value":…,"deleted":[…],"replace":bool}; older clients send the bare value.
        $envelope = is_array($body) && ($body['__sl'] ?? null) === 2;
        $value = $envelope ? ($body['value'] ?? null) : $body;
        $deleted = $envelope && is_array($body['deleted'] ?? null) ? $body['deleted'] : [];
        $replace = $envelope ? !empty($body['replace']) : $scope === null;
        // "patch" saves carry only the changed records ("list" or "map"); the rest stays as stored.
        $patch = $envelope && in_array($body['patch'] ?? null, ['list', 'map'], true) ? $body['patch'] : null;
        $front = $patch && is_array($body['front'] ?? null) ? $body['front'] : [];
        $order = $patch && is_array($body['order'] ?? null) ? $body['order'] : [];
        unset($body, $raw);
        if ($r1 === STATE_WEBSITES_KEY) {
            state_check_websites($me, state_read($r1), $value, $deleted, (bool) $patch);
        }
        if ($r1 === 'sitelift_ga_connections' || $r1 === 'sitelift_gsc_connections') {
            state_check_connections($me, $r1, state_read($r1), $value, $deleted);
        }
        $before = null;
        $stored = null;
        $size = 0;
        $merged = with_lock('state-' . $r1, function () use ($r1, $value, $deleted, $replace, $patch, $front, $order, $scope, &$before, &$stored, &$size) {
            $siteIds = state_site_ids();
            $before = state_read($r1);
            $merged = $patch ? state_patch($r1, $before, $value, $deleted, $patch, $front, $order, $scope, $siteIds) : state_merge($r1, $before, $value, $deleted, $replace, $scope, $siteIds);
            $merged = state_restore_secrets($r1, $merged, $before);
            $json = json_encode($merged, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
            $size = strlen((string) $json);
            write_raw('state/' . $r1 . '.json', $json);
            unset($json);
            $stored = $merged;
            return state_filter($r1, $merged, $scope, $r1 === STATE_WEBSITES_KEY ? state_site_ids() : $siteIds);
        });
        $merged = state_mask_secrets($r1, $merged);
        // Activity Log: one human-readable summary per save (no-op saves and machine data are skipped or condensed).
        if (function_exists('log_state_save')) {
            log_state_save($r1, $before, $stored, $me);
        }
        // Only send the merged copy back when it differs from what the browser sent (saves bandwidth on big collections).
        // Small collections come back merged (they include changes saved meanwhile by others); big ones stay where they are.
        json_out(['success' => true] + ($merged === $value || ($patch && $size > 2 * 1024 * 1024) ? [] : ['value' => $merged]));
    }
    if ($method === 'DELETE') {
        require_full_admin();
        @unlink($dir . '/' . $r1 . '.json');
        log_activity('data_cleared', 'Cleared ' . (function_exists('logs_state_labels') ? (logs_state_labels()[$r1][0] ?? $r1) : $r1), null, $me);
        json_out(['success' => true]);
    }
    json_error(405, 'METHOD', 'Method not allowed.');
}
