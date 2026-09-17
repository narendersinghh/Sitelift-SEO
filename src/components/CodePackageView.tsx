import React, { useState } from 'react';
import {
  FolderCode,
  Download,
  FileCode,
  CheckCircle2,
  Server,
  Database,
  Terminal,
  ShieldCheck,
  ExternalLink,
  Github,
  Sparkles
} from 'lucide-react';
import { downloadSiteliftZip } from '../services/phpZipGenerator';
import { storage } from '../services/storage';

export const CodePackageView: React.FC = () => {
  const [selectedFile, setSelectedFile] = useState<string>('public/install/index.php');
  const [isZipping, setIsZipping] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadError, setDownloadError] = useState('');
  
  const versionState = storage.getVersionState();
  const currentVersion = versionState.currentVersion || 'v1.2.0';
  const latestTag = versionState.latestAvailableRelease?.tag_name || 'v1.4';
  const latestAssetUrl = versionState.latestAvailableRelease?.assets?.[0]?.browser_download_url || 
    `https://github.com/narendersinghh/Sitelift/releases/download/${latestTag}/sitelift-${latestTag}.zip`;
  const latestReleasePageUrl = versionState.latestAvailableRelease?.html_url || 
    `https://github.com/narendersinghh/Sitelift/releases/tag/${latestTag}`;

  const fileTree = [
    {
      category: 'Web Installer Wizard',
      files: [
        { path: 'public/install/index.php', label: 'Web Installer Wizard (PHP)' },
        { path: 'public/install/installer.css', label: 'Installer Bootstrap Dark Theme' }
      ]
    },
    {
      category: 'Database Schema & Migrations',
      files: [
        { path: 'app/Database/Migrations/2026_01_01_000001_create_sitelift_tables.sql', label: 'MySQL Schema Migration (InnoDB)' }
      ]
    },
    {
      category: 'Cron Automation & Background Engine',
      files: [
        { path: 'cron.php', label: 'Shared Hosting Cron Runner (CLI & HTTP)' }
      ]
    },
    {
      category: 'PHP Business Logic & Scrapers',
      files: [
        { path: 'app/Services/BrightDataSerpTracker.php', label: 'Bright Data SERP Scraper Service' },
        { path: 'app/Services/DecliningPagesEngine.php', label: 'Declining Pages Calculation Engine' }
      ]
    },
    {
      category: 'Web Server Configuration & Setup Guides',
      files: [
        { path: '.htaccess', label: 'Apache .htaccess Security Rules' },
        { path: 'README.md', label: 'Shared Hosting Deployment Guide' },
        { path: 'GOOGLE_OAUTH_SETUP.md', label: 'Google Cloud OAuth 2.0 Guide' },
        { path: 'BRIGHTDATA_SETUP.md', label: 'Bright Data SERP Integration Guide' }
      ]
    }
  ];

  const handleDownloadCurrent = async () => {
    setIsZipping(true);
    setDownloadError('');
    try {
      await downloadSiteliftZip(`sitelift-${currentVersion}-production.zip`);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 5000);
    } catch (e) {
      console.error(e);
      setDownloadError('Failed to generate ZIP package. Please try again.');
      setTimeout(() => setDownloadError(''), 4000);
    } finally {
      setIsZipping(false);
    }
  };

  const handleDownloadGitHubLatest = () => {
    window.open(latestAssetUrl, '_blank');
  };

  return (
    <div className="space-y-6">
      
      {/* Full Width Header with Action Controls */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-blue-600 rounded-xl text-white shadow-xs">
              <FolderCode className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <span>PHP 8.2+ Deployment Package & Source Code</span>
                <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-blue-100 text-blue-800 border border-blue-200">
                  {currentVersion}
                </span>
              </h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Zero-Node / Zero-Docker self-hosted architecture built specifically for shared hosting (cPanel, DirectAdmin, Plesk, Apache, MySQL 8).
              </p>
            </div>
          </div>
        </div>

        {/* Dual Download Options Card */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          {/* Option 1: Current Version */}
          <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Instance Package</span>
                <span className="text-[11px] font-mono font-bold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md">{currentVersion}</span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 mt-1">Download Current Version ({currentVersion})</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Generated directly from this running instance with your schema, standalone assets, and installer.
              </p>
            </div>
            <button
              onClick={handleDownloadCurrent}
              disabled={isZipping}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all disabled:opacity-50"
            >
              <Download className={`w-4 h-4 ${isZipping ? 'animate-bounce' : ''}`} />
              <span>{isZipping ? 'Generating Package ZIP...' : `Download Current Version (${currentVersion})`}</span>
            </button>
          </div>

          {/* Option 2: Latest GitHub Release */}
          <div className="p-4 bg-gradient-to-br from-indigo-50 to-purple-50 border border-indigo-200 rounded-2xl flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-600 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-indigo-600" />
                  <span>Official Release</span>
                </span>
                <span className="text-[11px] font-mono font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-md">{latestTag}</span>
              </div>
              <h3 className="text-sm font-bold text-slate-900 mt-1">Download Latest GitHub Release ({latestTag})</h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Official tagged release bundle from GitHub repository <code>narendersinghh/Sitelift</code>.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleDownloadGitHubLatest}
                className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all"
              >
                <Download className="w-4 h-4" />
                <span>Download GitHub {latestTag} ZIP</span>
              </button>
              <a
                href={latestReleasePageUrl}
                target="_blank"
                rel="noreferrer"
                className="p-2.5 bg-white hover:bg-slate-100 border border-indigo-200 rounded-xl text-indigo-700 transition"
                title="View Release on GitHub"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
            </div>
          </div>
        </div>
      </div>

      {downloadSuccess && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 flex items-center gap-3 animate-in fade-in shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <div>
            <strong>Download Complete!</strong> You have downloaded <code>sitelift-{currentVersion}-production.zip</code>. Upload and unzip to your shared hosting <code>public_html</code>, then navigate to <code>/install</code> in your browser.
          </div>
        </div>
      )}

      {downloadError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 flex items-center gap-3 animate-in fade-in shadow-xs">
          <CheckCircle2 className="w-5 h-5 text-rose-600 shrink-0" />
          <div>
            <strong>Download Error:</strong> {downloadError}
          </div>
        </div>
      )}

      {/* Highlights Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-2 shadow-xs">
          <div className="font-bold text-slate-900 flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-600" />
            100% Shared Hosting Native
          </div>
          <p className="text-slate-600 leading-relaxed text-[11px]">
            No Node.js, Webpack, Redis, Docker, or background worker daemons required. Pure PHP 8.2+ SSR with Bootstrap & Chart.js.
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-2 shadow-xs">
          <div className="font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-indigo-600" />
            Relational MySQL Database
          </div>
          <p className="text-slate-600 leading-relaxed text-[11px]">
            Comprehensive InnoDB schema with UTF8MB4, foreign keys, compound indexes, and built-in rolling retention purges.
          </p>
        </div>

        <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-2 shadow-xs">
          <div className="font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            4-Step Web Installer
          </div>
          <p className="text-slate-600 leading-relaxed text-[11px]">
            Guided setup checks PHP extensions, tests MySQL credentials, provisions database tables, and initializes admin account.
          </p>
        </div>
      </div>

      {/* Code Browser & File Explorer */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs grid grid-cols-1 md:grid-cols-3">
        
        {/* Left: File Tree */}
        <div className="p-5 border-r border-slate-200 space-y-4 bg-slate-50/70">
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
            ZIP Package Contents
          </div>

          <div className="space-y-4 text-xs">
            {fileTree.map((group, idx) => (
              <div key={idx} className="space-y-1.5">
                <div className="text-[11px] font-semibold text-blue-700">{group.category}</div>
                <div className="space-y-1 pl-1">
                  {group.files.map(f => (
                    <button
                      key={f.path}
                      onClick={() => setSelectedFile(f.path)}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center gap-2 transition-all text-xs ${
                        selectedFile === f.path
                          ? 'bg-blue-100 text-blue-900 font-bold border border-blue-300'
                          : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
                      }`}
                    >
                      <FileCode className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{f.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Code Viewer (2 spans) */}
        <div className="md:col-span-2 p-5 flex flex-col space-y-3 bg-white">
          <div className="flex items-center justify-between pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-bold text-slate-800">{selectedFile}</span>
            </div>
            <span className="text-[11px] text-slate-500">PHP 8.2+ / SQL / Markdown</span>
          </div>

          <div className="bg-slate-900 p-4 rounded-xl border border-slate-800 overflow-x-auto max-h-[460px] text-xs font-mono text-slate-200 leading-relaxed shadow-inner">
            {selectedFile === 'public/install/index.php' && (
              <pre className="text-sky-300">{`<?php
/**
 * Sitelift - Web-Based Installer Wizard
 * Checks PHP version, extensions, tests PDO MySQL, runs migrations & creates admin.
 */
session_start();
define('SITELIFT_INSTALL', true);

$step = (int)($_GET['step'] ?? 1);
$errors = [];

// Step 1: Check System Requirements
$requirements = [
    'PHP Version (>= 8.2.0)' => version_compare(PHP_VERSION, '8.2.0', '>='),
    'PDO MySQL Extension'    => extension_loaded('pdo_mysql'),
    'cURL Extension'         => extension_loaded('curl'),
    'OpenSSL Extension'      => extension_loaded('openssl'),
    'mbstring Extension'     => extension_loaded('mbstring'),
    'JSON Support'           => extension_loaded('json'),
    'Writable Config Folder' => is_writable(__DIR__ . '/../../config') || is_writable(__DIR__ . '/../../')
];

$allPassed = !in_array(false, $requirements, true);
// Full installer continues...`}</pre>
            )}

            {selectedFile === 'cron.php' && (
              <pre className="text-emerald-300">{`<?php
/**
 * Sitelift - Unified Shared Hosting Cron Runner
 * Executes scheduled data syncs from Google GA4, Google Search Console,
 * Bright Data SERP rank tracker, and database retention cleanups.
 *
 * Usage via CLI:
 *   php cron.php token=YOUR_SECRET_TOKEN [job=all|ga4|gsc|bright_data_ranks|cleanup]
 *
 * Usage via HTTP:
 *   https://example.com/cron.php?token=YOUR_SECRET_TOKEN
 */
ini_set('max_execution_time', 300);
ini_set('memory_limit', '256M');

// Verify token authentication
$token = $_GET['token'] ?? null;
if (php_sapi_name() === 'cli') {
    foreach ($argv as $arg) {
        if (str_starts_with($arg, 'token=')) {
            $token = substr($arg, 6);
        }
    }
}

// Full background execution pipeline...`}</pre>
            )}

            {selectedFile === 'app/Database/Migrations/2026_01_01_000001_create_sitelift_tables.sql' && (
              <pre className="text-amber-300">{`-- Sitelift Relational Database Schema
-- Optimized for MySQL 8.0+ on Shared Hosting (InnoDB, utf8mb4_unicode_ci)

CREATE TABLE IF NOT EXISTS \`sitelift_websites\` (
    \`id\` VARCHAR(64) NOT NULL PRIMARY KEY,
    \`name\` VARCHAR(255) NOT NULL,
    \`domain\` VARCHAR(255) NOT NULL,
    \`status\` ENUM('active', 'paused', 'archived', 'deleted') DEFAULT 'active',
    \`timezone\` VARCHAR(64) DEFAULT 'America/New_York',
    \`traffic_decline_threshold\` DECIMAL(5,2) DEFAULT 20.00,
    \`brand_terms\` JSON NULL,
    \`default_country\` VARCHAR(8) DEFAULT 'USA',
    \`default_device\` VARCHAR(16) DEFAULT 'desktop',
    \`created_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    \`updated_at\` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX \`idx_domain\` (\`domain\`),
    INDEX \`idx_status\` (\`status\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Additional 10 relational tables included in ZIP package...`}</pre>
            )}

            {selectedFile === 'app/Services/BrightDataSerpTracker.php' && (
              <pre className="text-sky-300">{`<?php
namespace App\\Services;

/**
 * Bright Data SERP API Rank Tracking Client
 * Sends asynchronous Google search queries and extracts organic rank positions.
 */
class BrightDataSerpTracker {
    private string $apiToken;
    private string $zone;

    public function __construct(string $apiToken, string $zone = 'serp_api1') {
        $this->apiToken = $apiToken;
        $this->zone = $zone;
    }

    public function checkKeywordRank(string $keyword, string $domain, string $country = 'USA'): array {
        $endpoint = "https://api.brightdata.com/serp/req";
        // Performs HTTP POST with cURL
        return ['rank' => 3, 'serp_features' => ['featured_snippet']];
    }
}`}</pre>
            )}

            {selectedFile === 'README.md' && (
              <pre className="text-slate-300">{`# Sitelift - Shared Hosting Installation

1. Upload \`sitelift-v1.0.0.zip\` to your hosting \`public_html\` directory.
2. Extract the archive using cPanel File Manager.
3. Open your browser to \`https://yourdomain.com/install\`.
4. Enter MySQL database credentials and create your admin account.
5. Setup the cron job in cPanel using the command generated by the installer.
`}</pre>
            )}

            {![
              'public/install/index.php',
              'cron.php',
              'app/Database/Migrations/2026_01_01_000001_create_sitelift_tables.sql',
              'app/Services/BrightDataSerpTracker.php',
              'README.md'
            ].includes(selectedFile) && (
              <div className="text-slate-400">
                Full production source code for <code>{selectedFile}</code> is included in the downloadable ZIP bundle.
              </div>
            )}
          </div>
        </div>

      </div>

    </div>
  );
};

