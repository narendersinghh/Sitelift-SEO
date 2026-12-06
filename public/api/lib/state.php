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
// Keys only full-access administrators may change (workspace-wide configuration).
const STATE_ADMIN_KEYS = ['sitelift_company_profile', 'sitelift_company_profiles', 'sitelift_report_designs', 'sitelift_ai_settings'];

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

function state_route(string $r1, string $method): void
{
    $me = require_user();
    $scope = user_scope($me);
    $dir = data_dir() . '/state';
    if ($r1 === '' && $method === 'GET') {
        $siteIds = state_site_ids();
        $out = [];
        foreach (glob($dir . '/*.json') ?: [] as $f) {
            $key = basename($f, '.json');
            $out[$key] = state_filter($key, json_decode((string) file_get_contents($f), true), $scope, $siteIds);
        }
        json_out(['state' => (object) $out]);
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
    if ($method === 'PUT' || $method === 'POST') {
        if (in_array($r1, STATE_ADMIN_KEYS, true) && !is_full_admin($me)) {
            json_error(403, 'FORBIDDEN', 'Only administrators with access to all projects can change this setting.');
        }
        $raw = raw_body();
        if (strlen($raw) > 40 * 1024 * 1024) {
            json_error(413, 'TOO_LARGE', 'This data set is too large to save.');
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
        $before = null;
        $stored = null;
        $merged = with_lock('state-' . $r1, function () use ($r1, $value, $deleted, $replace, $scope, &$before, &$stored) {
            $siteIds = state_site_ids();
            $before = state_read($r1);
            $merged = state_merge($r1, $before, $value, $deleted, $replace, $scope, $siteIds);
            write_raw('state/' . $r1 . '.json', json_encode($merged, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
            $stored = $merged;
            return state_filter($r1, $merged, $scope, $r1 === STATE_WEBSITES_KEY ? state_site_ids() : $siteIds);
        });
        // Activity Log: one human-readable summary per save (no-op saves and machine data are skipped or condensed).
        if (function_exists('log_state_save')) {
            log_state_save($r1, $before, $stored, $me);
        }
        // Only send the merged copy back when it differs from what the browser sent (saves bandwidth on big collections).
        json_out(['success' => true] + ($merged === $value ? [] : ['value' => $merged]));
    }
    if ($method === 'DELETE') {
        require_full_admin();
        @unlink($dir . '/' . $r1 . '.json');
        log_activity('data_cleared', 'Cleared ' . (function_exists('logs_state_labels') ? (logs_state_labels()[$r1][0] ?? $r1) : $r1), null, $me);
        json_out(['success' => true]);
    }
    json_error(405, 'METHOD', 'Method not allowed.');
}
