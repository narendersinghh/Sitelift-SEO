<?php
// Local development router for `php -S` (mimics the .htaccess rules).
// Start from the repo root: php -S 127.0.0.1:8099 -t dist dev-router.php
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (preg_match('#^/api(/|$)#', $path)) { $_SERVER['SCRIPT_NAME'] = '/api/index.php'; require __DIR__ . '/dist/api/index.php'; return true; }
$file = __DIR__ . '/dist' . $path;
if ($path !== '/' && is_file($file)) { return false; }
readfile(__DIR__ . '/dist/index.html');
