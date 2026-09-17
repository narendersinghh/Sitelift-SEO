<?php
namespace App\Services;

class DecliningPagesEngine {
    public static function computeDelta($currentClicks, $previousClicks) {
        if ($previousClicks == 0) return 0;
        return round((($currentClicks - $previousClicks) / $previousClicks) * 100, 1);
    }
}
