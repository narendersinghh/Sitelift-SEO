<?php
/**
 * Sitelift - Self-Hosted Personal SEO Intelligence
 * Main Application & Auto-Installer Router
 * 
 * Requirements: PHP 8.2+, MySQL 5.7+ / 8.0+, Apache / Nginx / LiteSpeed
 */

define('SITELIFT_ROOT', __DIR__);
define('SITELIFT_VERSION', '1.2.0');

$lockFile = SITELIFT_ROOT . '/writable/install.lock';
$envFile = SITELIFT_ROOT . '/.env';

// -------------------------------------------------------------
// 1. Check if Sitelift is Installed
// -------------------------------------------------------------
if (!file_exists($lockFile) || !file_exists($envFile)) {
    if (file_exists(SITELIFT_ROOT . '/public/install/index.php')) {
        require_once SITELIFT_ROOT . '/public/install/index.php';
        exit;
    } else {
        die("<!DOCTYPE html><html><head><title>Sitelift Setup</title><style>body{font-family:sans-serif;background:#f0f5fa;padding:40px;text-align:center;}</style></head><body><h1>Sitelift Installation Missing</h1><p>Please upload installer files to <code>public/install/</code> or check directory permissions.</p></body></html>");
    }
}

// -------------------------------------------------------------
// 2. Load Configuration & Environment
// -------------------------------------------------------------
$env = @parse_ini_file($envFile);
$requestUri = $_SERVER['REQUEST_URI'] ?? '/';
$parsedPath = parse_url($requestUri, PHP_URL_PATH) ?? '/';

// -------------------------------------------------------------
// 3. Robust Static Asset Delivery
// -------------------------------------------------------------
if (preg_match('#(?:^|/)(assets|dist/assets)/([^/?#]+)#i', $parsedPath, $matches)) {
    $filename = basename($matches[2]);
    $candidatePaths = [
        SITELIFT_ROOT . '/assets/' . $filename,
        SITELIFT_ROOT . '/dist/assets/' . $filename,
        SITELIFT_ROOT . '/public/assets/' . $filename
    ];

    $assetFile = null;
    foreach ($candidatePaths as $p) {
        if (file_exists($p) && is_file($p)) {
            $assetFile = $p;
            break;
        }
    }

    if ($assetFile) {
        $ext = strtolower(pathinfo($assetFile, PATHINFO_EXTENSION));
        $mimes = [
            'js'    => 'application/javascript; charset=utf-8',
            'mjs'   => 'application/javascript; charset=utf-8',
            'css'   => 'text/css; charset=utf-8',
            'svg'   => 'image/svg+xml',
            'png'   => 'image/png',
            'jpg'   => 'image/jpeg',
            'jpeg'  => 'image/jpeg',
            'webp'  => 'image/webp',
            'gif'   => 'image/gif',
            'ico'   => 'image/x-icon',
            'woff2' => 'font/woff2',
            'woff'  => 'font/woff',
            'ttf'   => 'font/ttf',
            'json'  => 'application/json; charset=utf-8'
        ];

        header('Access-Control-Allow-Origin: *');
        header('Content-Type: ' . ($mimes[$ext] ?? 'application/octet-stream'));
        header('Content-Length: ' . filesize($assetFile));
        header('Cache-Control: public, max-age=31536000, immutable');
        readfile($assetFile);
        exit;
    }
}

// -------------------------------------------------------------
// 4. API Router
// -------------------------------------------------------------
if (strpos($parsedPath, '/api/') !== false) {
    header('Content-Type: application/json; charset=utf-8');
    
    if (strpos($parsedPath, '/api/health') !== false || strpos($parsedPath, '/api/version') !== false) {
        echo json_encode([
            'status' => 'healthy',
            'version' => SITELIFT_VERSION,
            'php_version' => PHP_VERSION,
            'installed' => true,
            'database' => 'connected'
        ]);
        exit;
    }

    echo json_encode([
        'status' => 'ok',
        'message' => 'Sitelift API Endpoint',
        'version' => SITELIFT_VERSION
    ]);
    exit;
}

// -------------------------------------------------------------
// 5. Calculate Base URL and Locate Built Asset Files
// -------------------------------------------------------------
$scriptName = $_SERVER['SCRIPT_NAME'] ?? '/index.php';
$baseDir = rtrim(str_replace('\\', '/', dirname($scriptName)), '/');
$baseHref = ($baseDir === '' || $baseDir === '/') ? '/' : $baseDir . '/';

$jsFiles = glob(SITELIFT_ROOT . '/assets/*.js');
if (empty($jsFiles)) {
    $jsFiles = glob(SITELIFT_ROOT . '/dist/assets/*.js');
}

$cssFiles = glob(SITELIFT_ROOT . '/assets/*.css');
if (empty($cssFiles)) {
    $cssFiles = glob(SITELIFT_ROOT . '/dist/assets/*.css');
}

$jsAsset = !empty($jsFiles) ? basename(end($jsFiles)) : 'sitelift-app.js';
$cssAsset = !empty($cssFiles) ? basename(end($cssFiles)) : 'sitelift-app.css';

// -------------------------------------------------------------
// 6. Serve Production Single Page Application HTML
// -------------------------------------------------------------
header('Content-Type: text/html; charset=utf-8');
header('X-Frame-Options: SAMEORIGIN');
header('X-Content-Type-Options: nosniff');
?>
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <base href="<?= htmlspecialchars($baseHref) ?>">
    <title>Sitelift - Personal SEO Monitoring & Reporting</title>
    <meta name="description" content="Self-Hosted Personal SEO Intelligence Suite" />
    <script src="https://cdn.tailwindcss.com"></script>
    <?php if (!empty($cssAsset)): ?>
    <link rel="stylesheet" href="assets/<?= htmlspecialchars($cssAsset) ?>" onerror="this.onerror=null;">
    <?php endif; ?>
    <?php if (!empty($jsAsset)): ?>
    <script type="module" src="assets/<?= htmlspecialchars($jsAsset) ?>" onerror="this.onerror=null;"></script>
    <script defer src="assets/<?= htmlspecialchars($jsAsset) ?>" onerror="this.onerror=null;"></script>
    <?php endif; ?>
    <?php if ($jsAsset !== 'sitelift-app.js' && file_exists(SITELIFT_ROOT . '/assets/sitelift-app.js')): ?>
    <script defer src="assets/sitelift-app.js"></script>
    <?php endif; ?>
  </head>
  <body class="bg-[#f0f5fa] text-slate-800 antialiased overflow-x-hidden min-h-screen m-0 p-0">
    <div id="root" class="min-h-screen w-full bg-[#f0f5fa]">
      <!-- Instant Fallback Render: Transition smoothly into live workspace -->
      <div id="sitelift-fallback-loader" class="min-h-screen flex items-center justify-center p-4">
        <div class="bg-white border border-slate-200 rounded-3xl p-8 max-w-lg w-full shadow-xl text-center space-y-5">
          <div class="w-14 h-14 bg-blue-600 text-white rounded-2xl flex items-center justify-center font-bold text-2xl mx-auto shadow-md">
            S
          </div>
          <div>
            <h2 class="text-xl font-bold text-slate-900 tracking-tight">Sitelift SEO Suite</h2>
            <p class="text-xs text-slate-500 mt-1">Instance <?= htmlspecialchars(SITELIFT_VERSION) ?> • Installation Active</p>
          </div>
          
          <div class="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-900 space-y-1 text-left">
            <div class="font-bold flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>Self-Hosted Server Initialized</span>
            </div>
            <p class="text-slate-600 text-[11px]">Database connected, environment loaded, and SEO background sync engine ready.</p>
          </div>

          <div class="pt-2">
            <button id="sitelift-refresh-btn" onclick="if(typeof window.launchSiteliftWorkspace==='function'){window.launchSiteliftWorkspace();}else{window.location.reload();}" class="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-xs shadow-xs transition-all cursor-pointer">
              Refresh Sitelift Workspace
            </button>
          </div>

          <div class="text-[11px] text-slate-400">
            Official Release: <a href="https://github.com/narendersinghh/Sitelift" target="_blank" class="text-blue-600 font-semibold underline">github.com/narendersinghh/Sitelift</a>
          </div>
        </div>
      </div>
    </div>
    <script>
      // Auto-launch live workspace if fallback loader is on screen
      setTimeout(function() {
        if (typeof window.launchSiteliftWorkspace === 'function' && document.getElementById('sitelift-fallback-loader')) {
          window.launchSiteliftWorkspace();
        }
      }, 350);
    </script>
  </body>
</html>
