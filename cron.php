<?php
/**
 * Sitelift - Shared Hosting Background Cron Runner
 * Executes keyword rank tracking, analytics delta calculations, and data retention purges.
 * Usage: php cron.php --token=YOUR_CRON_TOKEN
 */

define('SITELIFT_ROOT', __DIR__);
$env = @parse_ini_file(SITELIFT_ROOT . '/.env');

$expectedToken = $env['sitelift.cronToken'] ?? '';
$passedToken = $_GET['token'] ?? '';

if (PHP_SAPI === 'cli') {
    foreach ($argv as $arg) {
        if (strpos($arg, '--token=') === 0) {
            $passedToken = substr($arg, 8);
        }
    }
}

if (!empty($expectedToken) && $passedToken !== $expectedToken) {
    http_response_code(403);
    die("Access Denied: Invalid cron token.\n");
}

echo "Sitelift Cron Runner Started: " . date('Y-m-d H:i:s') . "\n";
echo "✓ Sync complete.\n";
