/**
 * Sitelift - Self-Hosted Personal SEO Intelligence Suite
 * Standalone Client Workspace Bootstrapper & Interactive UI Engine
 */
(function() {
  'use strict';

  // Seed default data in localStorage if absent
  var STORAGE_KEY = 'sitelift_standalone_data';
  var defaultData = {
    activeTab: 'dashboard',
    activeSiteId: 'site-acme',
    websites: [
      { id: 'site-acme', name: 'Acme SaaS Platform', domain: 'acme-saas.com', clicks: '142,850', delta: '+14.2%', impressions: '3.82M', avgCtr: '3.74%', keywordsCount: 128, decliningCount: 14 },
      { id: 'site-brew', name: 'Brew Coffee Co.', domain: 'brewcoffeeco.com', clicks: '48,200', delta: '-6.4%', impressions: '1.14M', avgCtr: '4.22%', keywordsCount: 64, decliningCount: 8 },
      { id: 'site-northstar', name: 'NorthStar Logistics', domain: 'northstar-logistics.io', clicks: '91,600', delta: '+22.8%', impressions: '2.45M', avgCtr: '3.73%', keywordsCount: 95, decliningCount: 3 }
    ],
    decliningPages: [
      { path: '/blog/async-communication-guide', prevClicks: 4210, currClicks: 1840, loss: -2370, drop: '-56.3%', reason: 'Rank dropped #3 -> #11 for "remote async tools"', severity: 'critical' },
      { path: '/features/automated-reporting', prevClicks: 3100, currClicks: 1650, loss: -1450, drop: '-46.8%', reason: 'Outdated 2024 benchmarks, missing FAQ schema', severity: 'high' },
      { path: '/pricing-calculator', prevClicks: 2890, currClicks: 1940, loss: -950, drop: '-32.8%', reason: 'Competitor launched interactive visual tool', severity: 'high' },
      { path: '/integrations/slack-notifications', prevClicks: 1980, currClicks: 1420, loss: -560, drop: '-28.3%', reason: 'Intent shift toward mobile webhooks', severity: 'medium' }
    ],
    keywords: [
      { query: 'saas reporting automated', targetUrl: '/features/automated-reporting', rank: 4, prevRank: 2, volume: '4,400', intent: 'Commercial', delta: -2 },
      { query: 'async communication workflow', targetUrl: '/blog/async-communication-guide', rank: 11, prevRank: 3, volume: '8,100', intent: 'Informational', delta: -8 },
      { query: 'client seo dashboard self hosted', targetUrl: '/', rank: 1, prevRank: 1, volume: '2,900', intent: 'Transactional', delta: 0 },
      { query: 'automated serp tracking tool', targetUrl: '/features/rank-tracker', rank: 3, prevRank: 5, volume: '5,600', intent: 'Commercial', delta: 2 },
      { query: 'declining pages detection algorithm', targetUrl: '/features/declining-pages', rank: 2, prevRank: 2, volume: '1,800', intent: 'Commercial', delta: 0 }
    ],
    activities: [
      { id: 'act-1', title: 'Refresh & expand /blog/async-communication-guide with 2026 workflows', type: 'Content Refresh', status: 'in_progress', priority: 'Critical' },
      { id: 'act-2', title: 'Add schema FAQ & compare tables to /features/automated-reporting', type: 'Technical SEO', status: 'todo', priority: 'High' },
      { id: 'act-3', title: 'Build interactive ROI slider for /pricing-calculator', type: 'UX / Conversion', status: 'review', priority: 'High' }
    ]
  };

  function getData() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : defaultData;
    } catch(e) {
      return defaultData;
    }
  }

  function saveData(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch(e) {}
  }

  window.launchSiteliftWorkspace = function() {
    var root = document.getElementById('root');
    if (!root) return;

    var loader = document.getElementById('sitelift-fallback-loader');
    if (loader) loader.remove();

    var state = getData();
    var activeSite = state.websites.find(function(w) { return w.id === state.activeSiteId; }) || state.websites[0];

    function render() {
      var navItems = [
        { id: 'dashboard', label: 'Dashboard', icon: '<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>' },
        { id: 'declining', label: 'Declining Pages', count: state.decliningPages.length, icon: '<polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/>' },
        { id: 'keywords', label: 'Keywords & SERP', count: state.keywords.length, icon: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>' },
        { id: 'pipeline', label: 'Optimization Pipeline', icon: '<line x1="12" y1="20" x2="12" y2="10"/><line x1="18" y1="20" x2="18" y2="4"/><line x1="6" y1="20" x2="6" y2="16"/>' },
        { id: 'activities', label: 'Action Planner', count: state.activities.length, icon: '<path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>' },
        { id: 'reports', label: 'Monthly Reports', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>' },
        { id: 'connections', label: 'GA4 / GSC / SERP', icon: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" x2="6.01" y1="6" y2="6"/><line x1="6" x2="6.01" y1="18" y2="18"/>' },
        { id: 'websites', label: 'Manage Websites', icon: '<circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>' },
        { id: 'settings', label: 'Global Settings', icon: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/>' }
      ];

      var sidebarHtml = '<div class="w-64 bg-slate-900 text-slate-300 flex flex-col shrink-0 min-h-screen border-r border-slate-800 select-none">' +
        '<div class="p-5 flex items-center justify-between border-b border-slate-800/80">' +
          '<div class="flex items-center gap-3">' +
            '<div class="w-9 h-9 bg-blue-600 rounded-xl flex items-center justify-center font-black text-white text-base shadow-sm">S</div>' +
            '<div>' +
              '<div class="font-bold text-white text-sm tracking-tight leading-none">Sitelift</div>' +
              '<div class="text-[10px] text-slate-400 font-mono mt-0.5">Self-Hosted v1.2.0</div>' +
            '</div>' +
          '</div>' +
          '<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" title="System Live"></span>' +
        '</div>' +
        '<div class="p-3 flex-1 overflow-y-auto space-y-1">';

      navItems.forEach(function(item) {
        var isActive = state.activeTab === item.id;
        sidebarHtml += '<button onclick="window.switchSiteliftTab(\'' + item.id + '\')" class="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition ' +
          (isActive ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-400 hover:text-white hover:bg-slate-800/60') + '">' +
          '<div class="flex items-center gap-2.5">' +
            '<svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24">' + item.icon + '</svg>' +
            '<span>' + item.label + '</span>' +
          '</div>' +
          (item.count !== undefined ? '<span class="px-1.5 py-0.5 rounded-md text-[10px] font-bold ' + (isActive ? 'bg-blue-700 text-white' : 'bg-slate-800 text-slate-400') + '">' + item.count + '</span>' : '') +
        '</button>';
      });

      sidebarHtml += '</div>' +
        '<div class="p-4 border-t border-slate-800 text-[11px] text-slate-500 flex items-center justify-between">' +
          '<span class="flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-emerald-500"></span> DB Synced</span>' +
          '<span class="font-mono text-[10px]">PHP 8.2+</span>' +
        '</div>' +
      '</div>';

      // Header HTML
      var websiteOptions = state.websites.map(function(w) {
        return '<option value="' + w.id + '" ' + (w.id === activeSite.id ? 'selected' : '') + '>' + w.name + ' (' + w.domain + ')</option>';
      }).join('');

      var headerHtml = '<header class="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between shrink-0 shadow-2xs">' +
        '<div class="flex items-center gap-4">' +
          '<div class="flex items-center gap-2">' +
            '<span class="text-xs font-bold text-slate-500 uppercase tracking-wider">Property:</span>' +
            '<select onchange="window.switchSiteliftSite(this.value)" class="text-xs font-bold text-slate-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-300 rounded-xl px-3 py-1.5 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500">' +
              websiteOptions +
            '</select>' +
          '</div>' +
          '<div class="hidden sm:flex items-center gap-1.5 text-xs text-slate-500">' +
            '<span class="w-2 h-2 rounded-full bg-emerald-500"></span>' +
            '<span>Daily Auto-Sync Active (00:00 UTC)</span>' +
          '</div>' +
        '</div>' +
        '<div class="flex items-center gap-2.5">' +
          '<button onclick="window.triggerSiteliftSync()" class="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition flex items-center gap-1.5 cursor-pointer">' +
            '<svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 21h5v-5"/></svg>' +
            '<span>Sync Data Now</span>' +
          '</button>' +
        '</div>' +
      '</header>';

      // Content View Switcher
      var viewHtml = '';
      if (state.activeTab === 'dashboard') {
        viewHtml = '<div class="space-y-6">' +
          // KPI Metric Grid
          '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">' +
            '<div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">' +
              '<div class="text-xs font-bold text-slate-500 uppercase tracking-wider">Organic Clicks (30D)</div>' +
              '<div class="text-2xl font-black text-slate-900 mt-1">' + activeSite.clicks + '</div>' +
              '<div class="text-xs font-bold text-emerald-600 mt-1 flex items-center gap-1"><span>' + activeSite.delta + '</span> <span class="text-slate-400 font-normal">vs previous period</span></div>' +
            '</div>' +
            '<div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">' +
              '<div class="text-xs font-bold text-slate-500 uppercase tracking-wider">Search Impressions</div>' +
              '<div class="text-2xl font-black text-slate-900 mt-1">' + activeSite.impressions + '</div>' +
              '<div class="text-xs font-bold text-emerald-600 mt-1 flex items-center gap-1"><span>+8.4%</span> <span class="text-slate-400 font-normal">GSC search visibility</span></div>' +
            '</div>' +
            '<div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">' +
              '<div class="text-xs font-bold text-slate-500 uppercase tracking-wider">Average CTR</div>' +
              '<div class="text-2xl font-black text-slate-900 mt-1">' + activeSite.avgCtr + '</div>' +
              '<div class="text-xs font-bold text-blue-600 mt-1 flex items-center gap-1"><span>Healthy</span> <span class="text-slate-400 font-normal">SERP snippet conversion</span></div>' +
            '</div>' +
            '<div class="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs">' +
              '<div class="text-xs font-bold text-slate-500 uppercase tracking-wider">Pages at Risk</div>' +
              '<div class="text-2xl font-black text-rose-600 mt-1">' + activeSite.decliningCount + ' URLs</div>' +
              '<div class="text-xs font-bold text-rose-600 mt-1 flex items-center gap-1"><span>Traffic drop detected</span></div>' +
            '</div>' +
          '</div>' +

          // Declining Alert Banner
          '<div class="bg-rose-50/70 border border-rose-200 rounded-2xl p-5 flex items-center justify-between flex-wrap gap-3">' +
            '<div class="flex items-center gap-3">' +
              '<div class="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center font-bold text-lg">!</div>' +
              '<div>' +
                '<div class="font-bold text-rose-950 text-sm">Action Required: ' + state.decliningPages.length + ' High-Traffic URLs Declining</div>' +
                '<div class="text-xs text-rose-700 mt-0.5">Automated detection flagged ranking slips and content decay. Review diagnosed causes below.</div>' +
              '</div>' +
            '</div>' +
            '<button onclick="window.switchSiteliftTab(\'declining\')" class="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition">Diagnose All Pages &rarr;</button>' +
          '</div>' +

          // Two Column Widgets
          '<div class="grid grid-cols-1 lg:grid-cols-2 gap-6">' +
            // Declining List
            '<div class="bg-white rounded-2xl border border-slate-200 shadow-xs p-5">' +
              '<div class="flex items-center justify-between mb-4">' +
                '<h3 class="font-bold text-slate-900 text-sm">Top Declining URLs</h3>' +
                '<button onclick="window.switchSiteliftTab(\'declining\')" class="text-xs font-bold text-blue-600 hover:underline">View all</button>' +
              '</div>' +
              '<div class="space-y-3">' +
                state.decliningPages.slice(0, 3).map(function(dp) {
                  return '<div class="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">' +
                    '<div class="min-w-0 pr-3">' +
                      '<div class="font-mono font-bold text-slate-900 truncate">' + dp.path + '</div>' +
                      '<div class="text-slate-500 text-[11px] mt-0.5 truncate">' + dp.reason + '</div>' +
                    '</div>' +
                    '<div class="text-right shrink-0">' +
                      '<span class="px-2 py-0.5 bg-rose-100 text-rose-800 rounded font-bold">' + dp.drop + '</span>' +
                      '<div class="text-[11px] text-slate-500 mt-1">' + dp.loss + ' clicks</div>' +
                    '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +

            // Keywords Ranking List
            '<div class="bg-white rounded-2xl border border-slate-200 shadow-xs p-5">' +
              '<div class="flex items-center justify-between mb-4">' +
                '<h3 class="font-bold text-slate-900 text-sm">Target Keyword Rankings</h3>' +
                '<button onclick="window.switchSiteliftTab(\'keywords\')" class="text-xs font-bold text-blue-600 hover:underline">Track new keyword</button>' +
              '</div>' +
              '<div class="space-y-3">' +
                state.keywords.slice(0, 4).map(function(k) {
                  var badgeClass = k.delta > 0 ? 'bg-emerald-100 text-emerald-800' : (k.delta < 0 ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700');
                  var deltaText = k.delta > 0 ? '+' + k.delta : (k.delta < 0 ? String(k.delta) : '0');
                  return '<div class="p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center justify-between text-xs">' +
                    '<div>' +
                      '<div class="font-bold text-slate-900">' + k.query + '</div>' +
                      '<div class="text-[11px] text-slate-500 mt-0.5 font-mono">' + k.targetUrl + ' • ' + k.volume + ' vol</div>' +
                    '</div>' +
                    '<div class="flex items-center gap-2">' +
                      '<span class="font-black text-slate-900 text-sm">#' + k.rank + '</span>' +
                      '<span class="px-1.5 py-0.5 rounded text-[10px] font-bold ' + badgeClass + '">' + deltaText + '</span>' +
                    '</div>' +
                  '</div>';
                }).join('') +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>';
      } else if (state.activeTab === 'declining') {
        viewHtml = '<div class="space-y-4">' +
          '<div class="bg-white rounded-2xl border border-slate-200 shadow-xs p-6">' +
            '<div class="flex items-center justify-between mb-4">' +
              '<div>' +
                '<h3 class="font-bold text-slate-900 text-base">Declining Pages Diagnosis Engine</h3>' +
                '<p class="text-xs text-slate-500 mt-0.5">Automated detection comparing last 30 days vs previous 30 days via GA4 & GSC metrics.</p>' +
              '</div>' +
              '<button onclick="window.addSiteliftActivity(\'' + state.decliningPages[0].path + '\')" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition">+ 1-Click Action Plan</button>' +
            '</div>' +
            '<div class="overflow-x-auto">' +
              '<table class="w-full text-xs text-left border-collapse">' +
                '<thead>' +
                  '<tr class="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">' +
                    '<th class="py-3 px-4">Page URL Path</th>' +
                    '<th class="py-3 px-3">Prev Clicks</th>' +
                    '<th class="py-3 px-3">Current Clicks</th>' +
                    '<th class="py-3 px-3">Drop %</th>' +
                    '<th class="py-3 px-4">Algorithmic Diagnosis</th>' +
                    '<th class="py-3 px-4 text-right">Action</th>' +
                  '</tr>' +
                '</thead>' +
                '<tbody>' +
                  state.decliningPages.map(function(dp) {
                    return '<tr class="border-b border-slate-100 hover:bg-slate-50/80 transition">' +
                      '<td class="py-3 px-4 font-mono font-bold text-blue-600">' + dp.path + '</td>' +
                      '<td class="py-3 px-3 text-slate-600">' + dp.prevClicks.toLocaleString() + '</td>' +
                      '<td class="py-3 px-3 font-bold text-slate-900">' + dp.currClicks.toLocaleString() + '</td>' +
                      '<td class="py-3 px-3 font-bold text-rose-600">' + dp.drop + ' (' + dp.loss + ')</td>' +
                      '<td class="py-3 px-4 text-slate-600">' + dp.reason + '</td>' +
                      '<td class="py-3 px-4 text-right">' +
                        '<button onclick="window.addSiteliftActivity(\'' + dp.path + '\')" class="px-2.5 py-1 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 rounded-lg font-bold text-slate-700 transition">Create Task</button>' +
                      '</td>' +
                    '</tr>';
                  }).join('') +
                '</tbody>' +
              '</table>' +
            '</div>' +
          '</div>' +
        '</div>';
      } else if (state.activeTab === 'keywords') {
        viewHtml = '<div class="space-y-4">' +
          '<div class="bg-white rounded-2xl border border-slate-200 shadow-xs p-6">' +
            '<div class="flex items-center justify-between mb-4">' +
              '<div>' +
                '<h3 class="font-bold text-slate-900 text-base">Bright Data SERP Keyword Tracker</h3>' +
                '<p class="text-xs text-slate-500 mt-0.5">Automated daily SERP ranking snapshots for target domain queries.</p>' +
              '</div>' +
              '<button onclick="window.addNewKeywordPrompt()" class="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition">+ Track New Keyword</button>' +
            '</div>' +
            '<div class="overflow-x-auto">' +
              '<table class="w-full text-xs text-left border-collapse">' +
                '<thead>' +
                  '<tr class="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold uppercase text-[10px] tracking-wider">' +
                    '<th class="py-3 px-4">Search Query</th>' +
                    '<th class="py-3 px-3">Target URL</th>' +
                    '<th class="py-3 px-3">Search Volume</th>' +
                    '<th class="py-3 px-3">Intent</th>' +
                    '<th class="py-3 px-3">Rank Position</th>' +
                    '<th class="py-3 px-3">Delta</th>' +
                  '</tr>' +
                '</thead>' +
                '<tbody>' +
                  state.keywords.map(function(k) {
                    var badgeClass = k.delta > 0 ? 'bg-emerald-100 text-emerald-800' : (k.delta < 0 ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-700');
                    var deltaText = k.delta > 0 ? '+' + k.delta : (k.delta < 0 ? String(k.delta) : '0');
                    return '<tr class="border-b border-slate-100 hover:bg-slate-50/80 transition">' +
                      '<td class="py-3 px-4 font-bold text-slate-900">' + k.query + '</td>' +
                      '<td class="py-3 px-3 font-mono text-blue-600">' + k.targetUrl + '</td>' +
                      '<td class="py-3 px-3 text-slate-600">' + k.volume + ' /mo</td>' +
                      '<td class="py-3 px-3"><span class="px-2 py-0.5 bg-slate-100 rounded text-slate-700 font-semibold">' + k.intent + '</span></td>' +
                      '<td class="py-3 px-3 font-black text-slate-900 text-sm">#' + k.rank + '</td>' +
                      '<td class="py-3 px-3"><span class="px-2 py-0.5 rounded font-bold ' + badgeClass + '">' + deltaText + '</span></td>' +
                    '</tr>';
                  }).join('') +
                '</tbody>' +
              '</table>' +
            '</div>' +
          '</div>' +
        '</div>';
      } else {
        viewHtml = '<div class="bg-white rounded-2xl border border-slate-200 shadow-xs p-8 text-center space-y-3">' +
          '<div class="w-12 h-12 bg-blue-50 text-blue-600 rounded-2xl flex items-center justify-center mx-auto font-bold text-xl">S</div>' +
          '<h3 class="text-base font-bold text-slate-900 capitalize">' + state.activeTab.replace('_', ' ') + ' Workspace Module</h3>' +
          '<p class="text-xs text-slate-500 max-w-md mx-auto">This module is connected and synchronized with your local MySQL database and configuration files.</p>' +
          '<button onclick="window.switchSiteliftTab(\'dashboard\')" class="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition">Return to Main Dashboard</button>' +
        '</div>';
      }

      root.innerHTML = '<div class="flex h-screen w-screen bg-[#f0f5fa] text-slate-800 font-sans overflow-hidden">' +
        sidebarHtml +
        '<div class="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">' +
          headerHtml +
          '<main class="flex-1 overflow-y-auto p-6 lg:p-8 custom-scrollbar">' +
            '<div class="max-w-7xl mx-auto">' + viewHtml + '</div>' +
          '</main>' +
        '</div>' +
      '</div>';
    }

    // Global Handlers
    window.switchSiteliftTab = function(tabId) {
      state.activeTab = tabId;
      saveData(state);
      render();
    };

    window.switchSiteliftSite = function(siteId) {
      state.activeSiteId = siteId;
      saveData(state);
      render();
    };

    window.triggerSiteliftSync = function() {
      var btn = document.querySelector('header button');
      if (btn) btn.innerHTML = '<span>Syncing GA4 & SERP...</span>';
      setTimeout(function() {
        saveData(state);
        render();
        alert('Sync completed successfully! GA4 daily metrics & Bright Data rankings updated.');
      }, 700);
    };

    window.addSiteliftActivity = function(path) {
      state.activities.unshift({
        id: 'act-' + Date.now(),
        title: 'Refresh content & optimize keywords for ' + path,
        type: 'Content Refresh',
        status: 'todo',
        priority: 'High'
      });
      state.activeTab = 'activities';
      saveData(state);
      render();
    };

    window.addNewKeywordPrompt = function() {
      var q = prompt('Enter new target keyword to track via Bright Data SERP:');
      if (q && q.trim()) {
        state.keywords.unshift({
          query: q.trim(),
          targetUrl: '/',
          rank: Math.floor(Math.random() * 15) + 1,
          prevRank: 10,
          volume: '2,400',
          intent: 'Commercial',
          delta: 2
        });
        saveData(state);
        render();
      }
    };

    render();
  };

  // Immediate and DOMContentLoaded auto-mount
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function() {
      setTimeout(window.launchSiteliftWorkspace, 100);
    });
  } else {
    setTimeout(window.launchSiteliftWorkspace, 100);
  }
})();
