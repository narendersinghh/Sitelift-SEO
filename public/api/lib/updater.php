<?php
/**
 * Self-update from GitHub: latest release (asset zip or source zip) or latest commit on a branch.
 * Public and private repositories (fine-grained token with Contents: read). The token never leaves the server.
 * With "Secrets: Read and write" and "Actions: Read and write" as well, the scheduler (cron.php) uses the same
 * token to store its cron URL as the repository secret SITELIFT_CRON_URL (hourly GitHub Actions trigger).
 * Every install backs up the current app first; any backup can be restored.
 */

declare(strict_types=1);

const UPD_FILE = 'github-update.json';
const UPD_INSTALLED = 'installed-version.json';
const UPD_KEEP_BACKUPS = 3;
const UPD_MAX_BYTES = 150 * 1024 * 1024;

function upd_api(): string
{
    return rtrim((string) (getenv('SITELIFT_GITHUB_API') ?: 'https://api.github.com'), '/');
}

function upd_app_root(): string
{
    return dirname(__DIR__, 2);
}

/** Where updates come from unless an administrator changes it (App Updates, "Update source" tab). */
const UPD_DEFAULT_REPO = 'narendersinghh/Sitelift-SEO';
const UPD_DEFAULT_BRANCH = 'main';

function upd_defaults(): array
{
    return ['repo' => UPD_DEFAULT_REPO, 'mode' => 'commit', 'branch' => UPD_DEFAULT_BRANCH, 'prerelease' => false, 'assetPattern' => '', 'token' => ''];
}

function upd_cfg(): array
{
    $c = array_merge(upd_defaults(), array_filter(read_json(UPD_FILE, []) ?: [], fn($v) => $v !== null));
    if (trim((string) $c['repo']) === '') {
        $c['repo'] = UPD_DEFAULT_REPO;
    }
    // Earlier defaults: a "build" branch made by a GitHub Action (no longer needed) and the development branch, now merged into main.
    if ($c['mode'] === 'commit' && in_array((string) $c['branch'], ['', 'build', 'claude/affectionate-gauss-397ep9'], true) && $c['repo'] === UPD_DEFAULT_REPO) {
        $c['branch'] = UPD_DEFAULT_BRANCH;
    }
    return $c;
}

function upd_public_cfg(): array
{
    $c = upd_cfg();
    $t = (string) $c['token'];
    $c['defaults'] = array_diff_key(upd_defaults(), ['token' => 1]);
    $c['hasToken'] = $t !== '';
    $c['tokenHint'] = $t !== '' ? '••••' . substr($t, -4) : '';
    unset($c['token']);
    return $c;
}

function upd_parse_repo(string $in): string
{
    $in = trim($in);
    $in = preg_replace('#^(https?://)?(www\.)?github\.com/#i', '', $in);
    $in = preg_replace('#(\.git)?/*$#', '', (string) $in);
    $p = explode('/', (string) $in);
    if (count($p) < 2 || !preg_match('/^[A-Za-z0-9-_.]+$/', $p[0]) || !preg_match('/^[A-Za-z0-9-_.]+$/', $p[1])) {
        return '';
    }
    return $p[0] . '/' . $p[1];
}

function upd_headers(array $c, string $accept = 'application/vnd.github+json'): array
{
    $h = ['User-Agent' => 'Sitelift-Updater', 'Accept' => $accept, 'X-GitHub-Api-Version' => '2022-11-28'];
    if (!empty($c['token'])) {
        $h['Authorization'] = 'Bearer ' . $c['token'];
    }
    return $h;
}

/** scheme://host:port of a URL, to tell whether a redirect leaves the origin. */
function upd_origin(string $u): string
{
    return strtolower((string) parse_url($u, PHP_URL_SCHEME)) . '://' . strtolower((string) parse_url($u, PHP_URL_HOST)) . ':' . (parse_url($u, PHP_URL_PORT) ?: '');
}

/**
 * GitHub API request with the configured token. Redirects (renamed repositories) are followed by hand;
 * the token is dropped as soon as a redirect leaves the API origin. Returns [status, json|null, raw].
 * Never stops the request (no json_error), so other features (the scheduler) can use it.
 */
function upd_http(array $c, string $method, string $url, $body = null, int $timeout = 30): array
{
    $headers = upd_headers($c);
    $origin = upd_origin($url);
    for ($hop = 0; $hop < 4; $hop++) {
        $h = [];
        foreach ($headers as $k => $v) {
            $h[] = $k . ': ' . $v;
        }
        if ($body !== null) {
            $h[] = 'Content-Type: application/json';
        }
        $location = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_HTTPHEADER => $h, CURLOPT_FOLLOWLOCATION => false, CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP,
            CURLOPT_HEADERFUNCTION => function ($r, $line) use (&$location) {
                if (stripos($line, 'Location:') === 0) {
                    $location = trim(substr($line, 9));
                }
                return strlen($line);
            },
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, is_string($body) ? $body : json_encode($body));
        } elseif ($method === 'PUT' || $method === 'POST') {
            curl_setopt($ch, CURLOPT_POSTFIELDS, '');
        }
        $raw = curl_exec($ch);
        $st = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        if ($raw === false) {
            return [0, null, $err ?: 'Network error'];
        }
        if (in_array($st, [301, 302, 303, 307, 308], true) && $location !== '') {
            if (!preg_match('#^https?://#i', $location)) {
                $location = preg_replace('#^(https?://[^/]+).*$#i', '$1', $url) . '/' . ltrim($location, '/');
            }
            $url = $location;
            if (upd_origin($url) !== $origin) {
                unset($headers['Authorization']);
            }
            if ($st === 303) {
                $method = 'GET';
                $body = null;
            }
            continue;
        }
        return [$st, json_decode((string) $raw, true), (string) $raw];
    }
    return [0, null, 'Too many redirects.'];
}

function upd_gh(array $c, string $path): array
{
    [$st, $json, $raw] = http_request('GET', upd_api() . '/repos/' . $c['repo'] . $path, upd_headers($c), null, 30);
    if ($st === 200) {
        return is_array($json) ? $json : [];
    }
    if ($st === 0) {
        json_error(502, 'GITHUB_UNREACHABLE', 'Could not reach GitHub from this server: ' . $raw);
    }
    if ($st === 401) {
        json_error(422, 'GITHUB_TOKEN', 'GitHub rejected the access token. Create a new one and paste it again.');
    }
    if ($st === 404) {
        $hint = empty($c['token']) ? ' If the repository is private, add an access token.' : ' Check that the token has access to this repository (Contents: read).';
        json_error(422, 'GITHUB_NOT_FOUND', 'Not found on GitHub: ' . $c['repo'] . $path . '.' . $hint);
    }
    if ($st === 403 || $st === 429) {
        json_error(422, 'GITHUB_LIMIT', 'GitHub refused the request (rate limit or permissions). Adding a token raises the limit. ' . ($json['message'] ?? ''));
    }
    json_error(502, 'GITHUB_ERROR', 'GitHub returned HTTP ' . $st . ': ' . ($json['message'] ?? substr($raw, 0, 200)));
}

/** Work out what the configured source currently points at. */
function upd_latest(array $c): array
{
    if ($c['repo'] === '') {
        json_error(422, 'NO_REPO', 'Add a GitHub repository first.');
    }
    if ($c['mode'] === 'commit') {
        $branch = $c['branch'] !== '' ? $c['branch'] : 'main';
        $cm = upd_gh($c, '/commits/' . rawurlencode($branch));
        $sha = (string) ($cm['sha'] ?? '');
        return [
            'mode' => 'commit', 'ref' => $branch, 'sha' => $sha, 'version' => substr($sha, 0, 7),
            'title' => strtok((string) ($cm['commit']['message'] ?? ''), "\n") ?: 'Commit ' . substr($sha, 0, 7),
            'notes' => (string) ($cm['commit']['message'] ?? ''),
            'date' => (string) ($cm['commit']['committer']['date'] ?? ''),
            'author' => (string) ($cm['commit']['author']['name'] ?? ''),
            'url' => (string) ($cm['html_url'] ?? ''),
            'download' => ['type' => 'zipball', 'ref' => $sha],
        ];
    }
    if (!empty($c['prerelease'])) {
        $list = upd_gh($c, '/releases?per_page=15');
        $rel = null;
        foreach ($list as $r) {
            if (empty($r['draft'])) {
                $rel = $r;
                break;
            }
        }
        if (!$rel) {
            json_error(422, 'NO_RELEASE', 'This repository has no published releases yet.');
        }
    } else {
        $rel = upd_gh($c, '/releases/latest');
    }
    $asset = null;
    $pattern = trim((string) $c['assetPattern']);
    foreach (($rel['assets'] ?? []) as $a) {
        $n = (string) ($a['name'] ?? '');
        if (!preg_match('/\.zip$/i', $n)) {
            continue;
        }
        if ($pattern !== '' ? stripos($n, $pattern) !== false : true) {
            $asset = $a;
            if ($pattern !== '' || preg_match('/dist|build|sitelift/i', $n)) {
                break;
            }
        }
    }
    $tag = (string) ($rel['tag_name'] ?? '');
    return [
        'mode' => 'release', 'ref' => $tag, 'sha' => '', 'version' => $tag,
        'title' => (string) ($rel['name'] ?: $tag),
        'notes' => mb_substr((string) ($rel['body'] ?? ''), 0, 5000),
        'date' => (string) ($rel['published_at'] ?? ''),
        'author' => (string) ($rel['author']['login'] ?? ''),
        'url' => (string) ($rel['html_url'] ?? ''),
        'prerelease' => !empty($rel['prerelease']),
        'asset' => $asset ? ['name' => $asset['name'], 'size' => (int) $asset['size']] : null,
        'download' => $asset ? ['type' => 'asset', 'id' => (int) $asset['id']] : ['type' => 'zipball', 'ref' => $tag],
    ];
}

function upd_installed(): array
{
    return read_json(UPD_INSTALLED, []) ?: [];
}

function upd_is_new(array $latest, array $inst): bool
{
    if (!$inst) {
        return true;
    }
    if ($latest['mode'] === 'commit') {
        return ($inst['sha'] ?? '') !== $latest['sha'];
    }
    return ($inst['version'] ?? '') !== $latest['version'] || ($inst['mode'] ?? '') !== 'release';
}

/** Stream a URL to a file. Follows redirects by hand so the GitHub token is never sent to another host. */
function upd_download(array $c, string $url, string $dest, string $accept): void
{
    $headers = upd_headers($c, $accept);
    for ($hop = 0; $hop < 5; $hop++) {
        $fp = fopen($dest, 'wb');
        if (!$fp) {
            json_error(500, 'TMP_UNWRITABLE', 'Could not write the download to the storage folder.');
        }
        $h = [];
        foreach ($headers as $k => $v) {
            $h[] = $k . ': ' . $v;
        }
        $location = '';
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_FILE => $fp, CURLOPT_HTTPHEADER => $h, CURLOPT_FOLLOWLOCATION => false, CURLOPT_TIMEOUT => 240, CURLOPT_CONNECTTIMEOUT => 15,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTPS | CURLPROTO_HTTP,
            CURLOPT_NOPROGRESS => false,
            CURLOPT_PROGRESSFUNCTION => function ($r, $dlTotal, $dl) {
                return $dl > UPD_MAX_BYTES ? 1 : 0;
            },
            CURLOPT_HEADERFUNCTION => function ($r, $line) use (&$location) {
                if (stripos($line, 'Location:') === 0) {
                    $location = trim(substr($line, 9));
                }
                return strlen($line);
            },
        ]);
        $ok = curl_exec($ch);
        $st = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $err = curl_error($ch);
        curl_close($ch);
        fclose($fp);
        if ($ok === false) {
            json_error(502, 'DOWNLOAD_FAILED', 'Download failed: ' . ($err ?: 'network error'));
        }
        if ($st >= 300 && $st < 400 && $location !== '') {
            $from = upd_origin($url);
            $url = $location;
            if (upd_origin($location) !== $from) {
                $headers = ['User-Agent' => 'Sitelift-Updater', 'Accept' => '*/*'];
            }
            continue;
        }
        if ($st !== 200) {
            json_error(502, 'DOWNLOAD_FAILED', 'GitHub returned HTTP ' . $st . ' for the download.');
        }
        return;
    }
    json_error(502, 'DOWNLOAD_FAILED', 'Too many redirects while downloading.');
}

function upd_rrmdir(string $dir): void
{
    if (!is_dir($dir) || is_link($dir)) {
        @unlink($dir);
        return;
    }
    foreach (scandir($dir) ?: [] as $f) {
        if ($f !== '.' && $f !== '..') {
            upd_rrmdir($dir . '/' . $f);
        }
    }
    @rmdir($dir);
}

function upd_copy(string $src, string $dst): void
{
    if (is_dir($src)) {
        if (!is_dir($dst) && !@mkdir($dst, 0755, true)) {
            throw new RuntimeException('Could not create ' . $dst);
        }
        foreach (scandir($src) ?: [] as $f) {
            if ($f !== '.' && $f !== '..') {
                upd_copy($src . '/' . $f, $dst . '/' . $f);
            }
        }
        return;
    }
    if (!@copy($src, $dst)) {
        throw new RuntimeException('Could not write ' . $dst);
    }
}

function upd_is_app(string $d): bool
{
    return is_file($d . '/index.html') && is_file($d . '/api/index.php') && is_file($d . '/api/lib/core.php');
}

/**
 * Find the built app inside an extracted archive: the repository's release/ folder (committed with every
 * change, so a plain commit or release download works without any GitHub Action), a release zip's root,
 * or dist/. GitHub source downloads wrap everything in one top-level folder.
 */
function upd_find_app(string $x): ?string
{
    $cands = [$x . '/release', $x, $x . '/dist'];
    $top = array_values(array_filter(scandir($x) ?: [], fn($f) => $f !== '.' && $f !== '..' && is_dir($x . '/' . $f)));
    if (count($top) === 1) {
        $cands[] = $x . '/' . $top[0] . '/release';
        $cands[] = $x . '/' . $top[0];
        $cands[] = $x . '/' . $top[0] . '/dist';
    }
    foreach ($cands as $c) {
        if (upd_is_app($c)) {
            return $c;
        }
    }
    return null;
}

/** Top-level entries of the app folder that an update owns (never storage, never other dotfiles). */
function upd_entries(string $dir): array
{
    return array_values(array_filter(scandir($dir) ?: [], fn($f) => $f !== '.' && $f !== '..' && $f !== 'storage' && ($f[0] !== '.' || $f === '.htaccess')));
}

function upd_backup(string $label): string
{
    $root = upd_app_root();
    $id = gmdate('Ymd-His') . '-' . preg_replace('/[^A-Za-z0-9._-]/', '', $label);
    $dst = data_dir() . '/backups/' . $id;
    @mkdir($dst, 0700, true);
    foreach (upd_entries($root) as $e) {
        upd_copy($root . '/' . $e, $dst . '/' . $e);
    }
    write_raw('backups/' . $id . '/.sitelift-backup.json', json_encode(['id' => $id, 'createdAt' => gmdate('c'), 'version' => upd_installed()]));
    $all = upd_backups();
    foreach (array_slice($all, UPD_KEEP_BACKUPS) as $old) {
        upd_rrmdir(data_dir() . '/backups/' . $old['id']);
    }
    return $id;
}

function upd_backups(): array
{
    $dir = data_dir() . '/backups';
    $out = [];
    foreach (is_dir($dir) ? (scandir($dir) ?: []) : [] as $f) {
        $meta = $dir . '/' . $f . '/.sitelift-backup.json';
        if ($f[0] !== '.' && is_file($meta)) {
            $m = json_decode((string) file_get_contents($meta), true) ?: [];
            $out[] = ['id' => $f, 'createdAt' => $m['createdAt'] ?? '', 'version' => $m['version'] ?? []];
        }
    }
    usort($out, fn($a, $b) => strcmp($b['id'], $a['id']));
    return $out;
}

/**
 * Copy the previous build's script and style files (names carry a content hash, so they never clash) into the new
 * assets/ folder. A tab opened before the update still asks for them when it opens another screen; without them
 * that screen fails to load. Files are kept for 30 days after they were first installed, then dropped.
 */
function upd_keep_old_assets(string $oldDir, string $newDir): void
{
    if (!is_dir($oldDir)) {
        return;
    }
    $cut = time() - 30 * 86400;
    foreach (scandir($oldDir) ?: [] as $f) {
        $from = $oldDir . '/' . $f;
        if ($f[0] === '.' || !preg_match('/\.(js|css)$/', $f) || !is_file($from) || is_link($from) || file_exists($newDir . '/' . $f)) {
            continue;
        }
        $mt = (int) @filemtime($from);
        if ($mt < $cut) {
            continue;
        }
        if (@copy($from, $newDir . '/' . $f)) {
            @touch($newDir . '/' . $f, $mt);
        }
    }
}

/** Replace the app files with those in $src. Old api/ is removed so no stale files remain; old assets/ scripts and styles are kept for 30 days (open tabs). */
function upd_swap(string $src): void
{
    $root = upd_app_root();
    foreach (upd_entries($src) as $e) {
        if ($e === '.sitelift-backup.json') {
            continue;
        }
        $to = $root . '/' . $e;
        if (is_dir($src . '/' . $e)) {
            $tmp = $to . '.new-' . bin2hex(random_bytes(3));
            upd_copy($src . '/' . $e, $tmp);
            if ($e === 'assets') {
                upd_keep_old_assets($to, $tmp);
            }
            $old = $to . '.old-' . bin2hex(random_bytes(3));
            if (is_dir($to) && !@rename($to, $old)) {
                upd_rrmdir($tmp);
                throw new RuntimeException('Could not replace ' . $e . '/ (permission denied).');
            }
            if (!@rename($tmp, $to)) {
                @rename($old, $to);
                throw new RuntimeException('Could not move the new ' . $e . '/ into place.');
            }
            upd_rrmdir($old);
        } else {
            upd_copy($src . '/' . $e, $to);
        }
    }
    if (function_exists('opcache_reset')) {
        @opcache_reset();
    }
}

function upd_install(array $c, array $user): array
{
    if (!class_exists('ZipArchive')) {
        json_error(500, 'NO_ZIP', 'The PHP zip extension is not enabled on this server. Enable it in hPanel → Advanced → PHP Configuration.');
    }
    $latest = upd_latest($c);
    $work = data_dir() . '/updates';
    upd_rrmdir($work);
    @mkdir($work, 0700, true);
    $zip = $work . '/package.zip';
    $d = $latest['download'];
    if ($d['type'] === 'asset') {
        upd_download($c, upd_api() . '/repos/' . $c['repo'] . '/releases/assets/' . $d['id'], $zip, 'application/octet-stream');
    } else {
        upd_download($c, upd_api() . '/repos/' . $c['repo'] . '/zipball/' . rawurlencode($d['ref']), $zip, 'application/vnd.github+json');
    }
    $za = new ZipArchive();
    if ($za->open($zip) !== true) {
        upd_rrmdir($work);
        json_error(422, 'BAD_ZIP', 'The downloaded file is not a valid zip archive.');
    }
    for ($i = 0; $i < $za->numFiles; $i++) {
        $n = (string) $za->getNameIndex($i);
        if ($n === '' || $n[0] === '/' || strpos($n, '\\') !== false || preg_match('#(^|/)\.\.(/|$)#', $n)) {
            $za->close();
            upd_rrmdir($work);
            json_error(422, 'UNSAFE_ZIP', 'The archive contains unsafe paths and was rejected.');
        }
    }
    $x = $work . '/x';
    $za->extractTo($x);
    $za->close();
    $app = upd_find_app($x);
    if (!$app) {
        $src = is_file($x . '/package.json') || count(glob($x . '/*/package.json') ?: []) > 0;
        upd_rrmdir($work);
        json_error(422, 'NOT_BUILT', $src
            ? 'This ' . ($latest['mode'] === 'commit' ? 'commit on "' . $latest['ref'] . '"' : 'release') . ' has no built app (no release/ folder). Choose a branch that has one in App Updates, Update source (the default is ' . UPD_DEFAULT_REPO . ', branch ' . UPD_DEFAULT_BRANCH . '), or run "npm run release" and commit the release/ folder.'
            : 'No Sitelift app (index.html + api/) was found in the download.');
    }
    $backup = upd_backup('before-' . ($latest['version'] ?: 'update'));
    try {
        upd_swap($app);
    } catch (Throwable $e) {
        upd_swap(data_dir() . '/backups/' . $backup);
        upd_rrmdir($work);
        json_error(500, 'INSTALL_FAILED', $e->getMessage() . ' Your previous version was restored.');
    }
    upd_rrmdir($work);
    $inst = [
        'mode' => $latest['mode'], 'repo' => $c['repo'], 'ref' => $latest['ref'], 'sha' => $latest['sha'], 'version' => $latest['version'],
        'title' => $latest['title'], 'installedAt' => gmdate('c'), 'installedBy' => $user['email'] ?? '', 'backupId' => $backup,
    ];
    write_json(UPD_INSTALLED, $inst);
    return ['installed' => $inst, 'backupId' => $backup];
}

function updates_route(string $r1, string $r2, string $method): void
{
    $user = require_full_admin();
    $c = upd_cfg();
    if ($r1 === 'config' && $method === 'GET') {
        json_out(['config' => upd_public_cfg(), 'installed' => upd_installed(), 'backups' => upd_backups(), 'appVersion' => SITELIFT_VERSION,
            'zip' => class_exists('ZipArchive'), 'writable' => is_writable(upd_app_root()) && is_writable(upd_app_root() . '/api')]);
    }
    if ($r1 === 'config' && $method === 'POST') {
        $b = body();
        $repo = trim((string) ($b['repo'] ?? '')) === '' ? UPD_DEFAULT_REPO : upd_parse_repo((string) $b['repo']);
        if ($repo === '') {
            json_error(422, 'BAD_REPO', 'Enter the repository as owner/name or a github.com URL.');
        }
        $branch = trim((string) ($b['branch'] ?? ''));
        if ($branch !== '' && !preg_match('#^[A-Za-z0-9._/-]{1,100}$#', $branch)) {
            json_error(422, 'BAD_BRANCH', 'That branch name is not valid.');
        }
        $c['repo'] = $repo;
        $c['mode'] = ($b['mode'] ?? '') === 'commit' ? 'commit' : 'release';
        $c['branch'] = $branch;
        $c['prerelease'] = !empty($b['prerelease']);
        $c['assetPattern'] = substr(trim((string) ($b['assetPattern'] ?? '')), 0, 80);
        if (!empty($b['clearToken'])) {
            $c['token'] = '';
        } elseif (isset($b['token']) && trim((string) $b['token']) !== '') {
            $c['token'] = trim((string) $b['token']);
        }
        write_json(UPD_FILE, $c);
        // With a repository and a token, the scheduler stores its cron URL as a GitHub Actions secret.
        $sched = function_exists('cron_github_sync') ? cron_github_sync(['force' => true]) : null;
        json_out(['config' => upd_public_cfg(), 'scheduling' => $sched ? ['active' => $sched['active'], 'state' => $sched['state'], 'message' => $sched['message']] : null]);
    }
    if ($r1 === 'check' && $method === 'POST') {
        throttle('upd-check', 30, 600);
        $latest = upd_latest($c);
        unset($latest['download']);
        $inst = upd_installed();
        json_out(['latest' => $latest, 'installed' => $inst, 'updateAvailable' => upd_is_new($latest + ['download' => null], $inst)]);
    }
    if ($r1 === 'install' && $method === 'POST') {
        throttle('upd-install', 6, 600);
        @set_time_limit(600);
        json_out(['success' => true] + upd_install($c, $user));
    }
    if ($r1 === 'rollback' && $method === 'POST') {
        $id = (string) (body()['id'] ?? '');
        // A backup folder name: no leading dot, so "." and ".." can never point outside backups/.
        if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/', $id) || !is_dir(data_dir() . '/backups/' . $id)) {
            json_error(404, 'NO_BACKUP', 'That backup no longer exists.');
        }
        $dir = data_dir() . '/backups/' . $id;
        if (!upd_is_app($dir)) {
            json_error(422, 'BAD_BACKUP', 'That backup is incomplete and cannot be restored.');
        }
        $meta = json_decode((string) @file_get_contents($dir . '/.sitelift-backup.json'), true) ?: [];
        $safety = upd_backup('before-rollback');
        upd_swap($dir);
        $prev = $meta['version'] ?? [];
        $prev['installedAt'] = gmdate('c');
        $prev['restoredFrom'] = $id;
        write_json(UPD_INSTALLED, $prev);
        json_out(['success' => true, 'installed' => $prev, 'backupId' => $safety]);
    }
    json_error(404, 'NOT_FOUND', 'Unknown updates endpoint.');
}
