<?php
/**
 * Sitelift scheduler, command-line entry point for the hourly system cron job.
 *
 *   php /path/to/api/lib/cron-cli.php            run the tasks that are due
 *   php /path/to/api/lib/cron-cli.php --force    run every task now
 *   php /path/to/api/lib/cron-cli.php --site=ID  only this website
 *
 * Prints a one-line summary. Exit code 0 when no task failed, 1 otherwise.
 * Sitelift adds this job to the account's crontab by itself when the host allows it (cron_auto_setup),
 * tagged "# sitelift:<install id>"; otherwise add it by hand, every hour.
 * This folder is blocked from the web (lib/.htaccess); the script also refuses to run outside the CLI.
 */

declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit('Forbidden');
}

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

require __DIR__ . '/core.php';
require __DIR__ . '/google.php';
require __DIR__ . '/serp.php';
require __DIR__ . '/updater.php'; // GitHub token + helpers for the GitHub Actions scheduling layer
require __DIR__ . '/state.php';
require __DIR__ . '/cron_google.php';
require __DIR__ . '/cron.php';
require __DIR__ . '/sitescan.php';
require __DIR__ . '/modules.php';

$force = false;
$site = null;
foreach (array_slice($argv ?? [], 1) as $arg) {
    if ($arg === '--force') {
        $force = true;
    } elseif (strpos($arg, '--site=') === 0) {
        $site = substr($arg, 7);
    } elseif ($arg === '--help' || $arg === '-h') {
        echo "Usage: php cron-cli.php [--force] [--site=<website id>]\n";
        exit(0);
    } else {
        fwrite(STDERR, "Unknown option: {$arg}\n");
        exit(2);
    }
}

// Helpers shared with the web API stop with json_error() on a storage failure; make that a failed run.
$GLOBALS['sitelift_cron_cli_done'] = false;
register_shutdown_function(function () {
    if (!$GLOBALS['sitelift_cron_cli_done']) {
        fwrite(STDERR, "\nSitelift scheduler stopped unexpectedly. Check the PHP error log.\n");
        exit(1);
    }
});

$r = cron_run(['trigger' => 'cli', 'force' => $force, 'websiteId' => $site, 'budget' => 840]);
$GLOBALS['sitelift_cron_cli_done'] = true;

$line = '[' . gmdate('Y-m-d H:i:s') . ' UTC] Sitelift scheduler: ' . $r['status'] . '. ' . $r['summary'];
if ($r['tasksRun']) {
    $line .= ' Ran: ' . implode('; ', $r['tasksRun']) . '.';
}
if ($r['skipped']) {
    $line .= ' Skipped: ' . implode('; ', $r['skipped']);
}
if ($r['errors']) {
    $line .= ' Errors: ' . implode('; ', $r['errors']);
}
echo $line . ' (' . round($r['durationMs'] / 1000, 1) . "s)\n";
exit($r['errors'] ? 1 : 0);
