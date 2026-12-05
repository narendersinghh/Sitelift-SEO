<?php
/** Server-side scheduler (owned by the scheduler work). */

declare(strict_types=1);

function cron_route(string $r1, string $method): void
{
    json_error(404, 'NOT_FOUND', 'Scheduler not available yet.');
}
