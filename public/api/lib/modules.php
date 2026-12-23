<?php
declare(strict_types=1);

/*
 * Shared plumbing for the research modules (Site audit, Competitors, Market):
 * per-site access checks, a per-module data folder, and the module libraries.
 * Each module library defines <module>_route(array $me, array $site, string $r2, string $r3, string $method)
 * and may define <module>_cron_task(array $site, array &$b, array &$ctx) for the server scheduler.
 */

const RESEARCH_MODULES = ['audit' => 'Site audit', 'competitors' => 'Competitor analysis', 'market' => 'Market analysis'];

foreach (array_keys(RESEARCH_MODULES) as $m) {
    if (is_file(__DIR__ . '/' . $m . '.php')) {
        require_once __DIR__ . '/' . $m . '.php';
    }
}
require_once __DIR__ . '/pagespeed.php';
require_once __DIR__ . '/targets.php';
require_once __DIR__ . '/domaininfo.php';

/**
 * The website record for $siteId when $me may see it; stops with 404/403 otherwise.
 * Research websites (ids "ext-...", see targets.php) come back site-shaped with external = true.
 */
function module_site(array $me, string $siteId): array
{
    if (is_target_id($siteId)) {
        $t = target_get($siteId);
        if (!$t || !target_visible($me, $t)) {
            json_error(404, 'NO_SITE', 'Website not found.');
        }
        target_touch($siteId);
        return target_as_site($t);
    }
    foreach ((array) (state_read(STATE_WEBSITES_KEY) ?? []) as $w) {
        if (is_array($w) && (string) ($w['id'] ?? '') === $siteId) {
            $scope = user_scope($me);
            if ($scope !== null && !in_array($siteId, $scope, true)) {
                json_error(403, 'NO_ACCESS', 'You do not have access to this website.');
            }
            return $w;
        }
    }
    json_error(404, 'NO_SITE', 'Website not found.');
}

/** Folder for one module's files of one website (created on first use). */
function module_dir(string $module, string $siteId): string
{
    $d = data_dir() . '/modules/' . preg_replace('/[^a-z0-9_-]/i', '', $module) . '/' . preg_replace('/[^a-z0-9_-]/i', '', $siteId);
    if (!is_dir($d)) {
        @mkdir($d, 0775, true);
    }
    return $d;
}

/** Read / write a JSON file inside a module folder. */
function module_read(string $module, string $siteId, string $name, $default = null)
{
    $f = module_dir($module, $siteId) . '/' . basename($name) . '.json';
    if (!is_file($f)) {
        return $default;
    }
    $d = json_decode((string) file_get_contents($f), true);
    return $d === null ? $default : $d;
}

function module_write(string $module, string $siteId, string $name, $data): void
{
    $f = module_dir($module, $siteId) . '/' . basename($name) . '.json';
    $tmp = $f . '.' . bin2hex(random_bytes(4)) . '.tmp';
    file_put_contents($tmp, json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
    rename($tmp, $f);
}

/**
 * /api/<module>/<siteId>/<r2>/<r3>: checks login, the module switch and site access, then hands over.
 * Reading needs access to the website; the module checks further permissions (e.g. 'sync' to run jobs).
 */
function module_route(string $module, string $siteId, string $r2, string $r3, string $method): void
{
    $me = require_user();
    require_module($module, RESEARCH_MODULES[$module]);
    if ($siteId === '') {
        json_error(422, 'NO_SITE', 'Website id is required.');
    }
    if ($module === 'audit' && $siteId === 'reports' && $r2 === '' && $method === 'GET') {
        json_out(audit_reports($me));
    }
    $site = module_site($me, $siteId);
    $fn = $module . '_route';
    if (!function_exists($fn)) {
        json_error(501, 'NOT_READY', RESEARCH_MODULES[$module] . ' is not installed yet.');
    }
    $fn($me, $site, $r2, $r3, $method);
    json_error(404, 'NOT_FOUND', 'Unknown ' . RESEARCH_MODULES[$module] . ' endpoint.');
}
