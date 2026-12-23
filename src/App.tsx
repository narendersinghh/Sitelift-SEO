import React, { useState, useEffect, useCallback, lazy, Suspense } from 'react';
import { Sidebar } from './components/Sidebar';
import { TopHeader } from './components/TopHeader';
import { DashboardView } from './components/DashboardView';
import { Website, DecliningPageItem, NavTab } from './types';
import { storage } from './services/storage';
import { initAutomationRunner } from './services/automationRunner';
import { can } from './services/permissions';
import { isTabEnabled, isModuleEnabled, moduleOfTab, moduleLabel } from './services/modules';
import { getCurrentRoute, navigateToRoute, AppTab } from './utils/router';
import { SaveIndicator } from './components/ui/SaveIndicator';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { NewVersionBanner } from './components/ui/NewVersionBanner';
import { CheckCircle2, AlertCircle, Globe, Loader2, PowerOff } from 'lucide-react';
// Screens load on demand so the first page opens faster.
/** Code of each screen, loaded when first opened, or ahead of time once the app is idle (see prefetchScreens). */
const screenLoaders = {
  OptimizationPipelineView: () => import('./components/OptimizationPipelineView'),
  DecliningPagesView: () => import('./components/DecliningPagesView'),
  AllPagesView: () => import('./components/AllPagesView'),
  KeywordsView: () => import('./components/KeywordsView'),
  AiVisibilityView: () => import('./components/AiVisibilityView'),
  InsightsView: () => import('./components/InsightsView'),
  ActivitiesView: () => import('./components/ActivitiesView'),
  ReportsView: () => import('./components/ReportsView'),
  ConnectionsView: () => import('./components/ConnectionsView'),
  WebsitesView: () => import('./components/WebsitesView'),
  CategoryRulesView: () => import('./components/CategoryRulesView'),
  LogsView: () => import('./components/logs/LogsView'),
  UsersView: () => import('./components/UsersView'),
  SettingsView: () => import('./components/SettingsView'),
  UpdatesView: () => import('./components/UpdatesView'),
  AuditHome: () => import('./components/audit/AuditHome'),
  CompetitorsView: () => import('./components/competitors/CompetitorsView'),
  MarketView: () => import('./components/market/MarketView'),
  ResearchScope: () => import('./components/research/ResearchScope'),
  PageDetailModal: () => import('./components/PageDetailModal'),
};

/**
 * Download the other screens' code in the background once the app is idle after sign-in, one at a time, so
 * opening a screen does not wait for the network. Skipped when the browser asks to save data or the connection is slow.
 */
function prefetchScreens(): () => void {
  const c = (navigator as any).connection;
  if (c?.saveData || /2g/.test(c?.effectiveType || '')) return () => {};
  const todo = Object.values(screenLoaders);
  let stop = false;
  const idle = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 300));
  const next = () => {
    if (stop) return;
    const load = todo.shift();
    if (!load) return;
    load().catch(() => {}).finally(() => idle(next));
  };
  const t = setTimeout(() => idle(next), 2500);
  return () => {
    stop = true;
    clearTimeout(t);
  };
}

const OptimizationPipelineView = lazy(() => screenLoaders.OptimizationPipelineView().then(m => ({ default: m.OptimizationPipelineView })));
const DecliningPagesView = lazy(() => screenLoaders.DecliningPagesView().then(m => ({ default: m.DecliningPagesView })));
const AllPagesView = lazy(() => screenLoaders.AllPagesView().then(m => ({ default: m.AllPagesView })));
const KeywordsView = lazy(() => screenLoaders.KeywordsView().then(m => ({ default: m.KeywordsView })));
const AiVisibilityView = lazy(() => screenLoaders.AiVisibilityView().then(m => ({ default: m.AiVisibilityView })));
const InsightsView = lazy(() => screenLoaders.InsightsView().then(m => ({ default: m.InsightsView })));
const ActivitiesView = lazy(() => screenLoaders.ActivitiesView().then(m => ({ default: m.ActivitiesView })));
const ReportsView = lazy(() => screenLoaders.ReportsView().then(m => ({ default: m.ReportsView })));
const ConnectionsView = lazy(() => screenLoaders.ConnectionsView().then(m => ({ default: m.ConnectionsView })));
const WebsitesView = lazy(() => screenLoaders.WebsitesView().then(m => ({ default: m.WebsitesView })));
const CategoryRulesView = lazy(() => screenLoaders.CategoryRulesView().then(m => ({ default: m.CategoryRulesView })));
const LogsView = lazy(() => screenLoaders.LogsView().then(m => ({ default: m.LogsView })));
const UsersView = lazy(() => screenLoaders.UsersView().then(m => ({ default: m.UsersView })));
const SettingsView = lazy(() => screenLoaders.SettingsView().then(m => ({ default: m.SettingsView })));
const UpdatesView = lazy(() => screenLoaders.UpdatesView().then(m => ({ default: m.UpdatesView })));
const AuditHome = lazy(() => screenLoaders.AuditHome().then(m => ({ default: m.AuditHome })));
const CompetitorsView = lazy(() => screenLoaders.CompetitorsView().then(m => ({ default: m.CompetitorsView })));
const MarketView = lazy(() => screenLoaders.MarketView().then(m => ({ default: m.MarketView })));
const ResearchScope = lazy(() => screenLoaders.ResearchScope().then(m => ({ default: m.ResearchScope })));
const PageDetailModal = lazy(() => screenLoaders.PageDetailModal().then(m => ({ default: m.PageDetailModal })));


/** Projects whose insights were brought up to date in this visit. */
const insightsRefreshed = new Set<string>();

export function App({ onLogout }: { onLogout: () => void }) {
  
  // Initialize tab and website from URL route
  const initialRoute = getCurrentRoute();
  const [activeTab, setActiveTabState] = useState<AppTab>(initialRoute.tab);
  const [websites, setWebsites] = useState<Website[]>(() => storage.getWebsites());
  const [activeSiteId, setActiveSiteId] = useState<string>(() => {
    if (initialRoute.siteId) {
      const sites = storage.getWebsites();
      if (sites.some(s => s.id === initialRoute.siteId)) {
        return initialRoute.siteId;
      }
    }
    return storage.getActiveWebsiteId();
  });
  
  const [selectedDecliningItem, setSelectedDecliningItem] = useState<DecliningPageItem | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  
  // Responsive sidebar states
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('sitelift_sidebar_collapsed') === 'true';
  });

  const handleToggleCollapse = () => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('sitelift_sidebar_collapsed', String(next));
      return next;
    });
  };

  const viewTab: AppTab | null = isTabEnabled(activeTab) ? activeTab : null;
  const activeWebsite = websites.find(w => w.id === activeSiteId) || websites[0];

  // The open project's data (metrics, pages, AI and search data) is downloaded when the project is opened.
  const [, setSitesTick] = useState(0);
  const [siteLoad, setSiteLoad] = useState<{ progress: string; error: string; retry: number }>({ progress: '', error: '', retry: 0 });
  useEffect(() => storage.onSitesChange(() => setSitesTick(t => t + 1)), []);
  const activeId = activeWebsite?.id || '';
  const siteReady = storage.isSiteLoaded(activeId);
  useEffect(() => {
    if (activeId && storage.getActiveWebsiteId() !== activeId) storage.setActiveWebsiteId(activeId);
    if (storage.isSiteLoaded(activeId)) {
      storage.releaseOtherSites();
      return;
    }
    let stop = false;
    let paint = 0;
    setSiteLoad(s => ({ ...s, progress: '', error: '' }));
    storage
      .ensureSite(activeId, {
        onProgress: (l, t, done) => {
          if (stop || (!done && Date.now() - paint < 250)) return;
          paint = Date.now();
          const mb = (n: number) => (n / 1048576).toFixed(n >= 10485760 ? 0 : 1);
          setSiteLoad(s => ({ ...s, progress: done ? 'Preparing the data…' : `${mb(l)}${t ? ` of ${mb(t)}` : ''} MB` }));
        }
      })
      .then(() => {
        if (stop) return;
        storage.releaseOtherSites();
        setSitesTick(t => t + 1);
        // insights of a project are brought up to date when it is opened (the daily automation covers open projects only)
        if (!insightsRefreshed.has(activeId) && storage.getGlobalSettings().autoCronEnabled !== false && (isModuleEnabled('insights') || isModuleEnabled('activities'))) {
          insightsRefreshed.add(activeId);
          import('./services/insightEngine').then(m => m.runInsightEngine(activeId)).catch(() => { /* reported by the error hook */ });
        }
      })
      .catch((e: any) => {
        if (!stop) setSiteLoad(s => ({ ...s, error: e?.message || 'Could not load this project.' }));
      });
    return () => {
      stop = true;
    };
  }, [activeId, siteLoad.retry]);
  // The page details belong to one screen of one project (menu, project switch, browser back).
  useEffect(() => setSelectedDecliningItem(null), [activeId, activeTab]);
  // Screens that need the open project's data wait for it; workspace screens do not.
  const needsSite = !!viewTab && !['settings', 'users', 'deployment'].includes(viewTab as string);

  // URL Sync Handler
  const handleNavigateToTab = useCallback((tab: AppTab, siteId?: string) => {
    setActiveTabState(tab);
    navigateToRoute(tab, siteId || activeSiteId);
  }, [activeSiteId]);

  // Synchronize browser history and hash navigation
  useEffect(() => {
    const handleUrlChange = () => {
      const route = getCurrentRoute();
      setActiveTabState(route.tab);
      if (route.siteId && route.siteId !== activeSiteId) {
        const sites = storage.getWebsites();
        if (sites.some(s => s.id === route.siteId)) {
          setActiveSiteId(route.siteId);
          storage.setActiveWebsiteId(route.siteId);
        }
      }
    };

    window.addEventListener('hashchange', handleUrlChange);
    window.addEventListener('popstate', handleUrlChange);

    // If no hash in URL yet, set initial hash route
    if (!window.location.hash) {
      navigateToRoute(activeTab, activeSiteId, true);
    }

    return () => {
      window.removeEventListener('hashchange', handleUrlChange);
      window.removeEventListener('popstate', handleUrlChange);
    };
  }, [activeSiteId, activeTab]);

  // Re-render when a module is switched on or off in Settings.
  const [, setModulesVersion] = useState(0);
  useEffect(() => { const f = () => setModulesVersion(v => v + 1); window.addEventListener('sitelift:modules', f); return () => window.removeEventListener('sitelift:modules', f) }, []);
  useEffect(() => prefetchScreens(), []);

  // Self-running background automation runner (Zero configuration needed)
  useEffect(() => {
    const cleanup = initAutomationRunner();
    return cleanup;
  }, []);

  const refreshAllData = () => {
    const list = storage.getWebsites();
    setWebsites(list);
    if (!list.some(w => w.id === activeSiteId) && list.length > 0) {
      setActiveSiteId(list[0].id);
      storage.setActiveWebsiteId(list[0].id);
      navigateToRoute(activeTab, list[0].id, true);
    }
  };

  const handleSelectWebsite = (id: string) => {
    setActiveSiteId(id);
    storage.setActiveWebsiteId(id);
    navigateToRoute(activeTab, id);
    refreshAllData();
  };

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => setToastMessage(null), 4000);
  };

  const handleLogout = () => {
    onLogout();
  };

  return (
    <div className="h-screen w-screen bg-[#f0f5fa] text-slate-800 flex font-sans selection:bg-blue-600 selection:text-white relative overflow-hidden">
      <NewVersionBanner />

      {/* Left Side Navigation Panel (Dark sticky sidebar) */}
      <Sidebar
        activeTab={activeTab}
        onSelectTab={handleNavigateToTab}
        websites={websites}
        activeWebsite={activeWebsite}
        onLogout={handleLogout}
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleCollapse}
      />

      {/* Main Content Area - Light Blue Theme, Scrollable Independently */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-y-auto overflow-x-hidden z-10 custom-scrollbar bg-[#f0f5fa]">
        
        {/* Top Header Bar */}
        <TopHeader
          activeTab={activeTab}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
          websites={websites}
          activeWebsite={activeWebsite}
          onSelectWebsite={handleSelectWebsite}
          onNavigateToTab={handleNavigateToTab}
        />

        {/* Floating Notification Toast */}
        {toastMessage && (
          <div className="fixed bottom-5 right-5 z-50 animate-in fade-in slide-in-from-bottom-3 duration-200">
            <div className={`px-4 py-3 rounded-xl shadow-lg border flex items-center gap-2.5 text-xs font-semibold ${
              toastMessage.type === 'success'
                ? 'bg-emerald-600 border-emerald-700 text-white'
                : 'bg-rose-600 border-rose-700 text-white'
            }`}>
              {toastMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-white shrink-0" />
              )}
              <span>{toastMessage.text}</span>
            </div>
          </div>
        )}

        {/* Main View Container */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {/* One boundary per screen (reset when the screen changes): a broken screen keeps the menu and header working. */}
          <ErrorBoundary key={activeTab} label="This screen">
          <Suspense fallback={<div className="py-24 flex justify-center text-slate-400" role="status" aria-label="Loading"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
          {needsSite && activeWebsite && !siteReady ? (
            <div className="py-24 flex flex-col items-center gap-3 text-slate-500 text-sm" role="status" data-testid="project-loading">
              {siteLoad.error ? (
                <>
                  <AlertCircle className="w-6 h-6 text-rose-600" />
                  <span className="font-semibold text-slate-800">Could not load {activeWebsite.name}</span>
                  <span className="text-xs text-slate-500 max-w-md text-center">{siteLoad.error}</span>
                  <button onClick={() => setSiteLoad(s => ({ ...s, retry: s.retry + 1 }))} className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#101ec5] hover:bg-blue-800 text-white transition">Try again</button>
                </>
              ) : (
                <>
                  <Loader2 className="w-6 h-6 animate-spin text-[#101ec5]" />
                  <span>Loading {activeWebsite.name}…</span>
                  {siteLoad.progress && <span className="text-xs text-slate-400">{siteLoad.progress}</span>}
                </>
              )}
            </div>
          ) : <>
          {!viewTab && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs max-w-xl mx-auto text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto"><PowerOff className="w-6 h-6" /></div>
              <h2 className="text-lg font-bold text-slate-900">{moduleLabel(moduleOfTab(activeTab)!)} is turned off</h2>
              <p className="text-sm text-slate-500">This module is switched off for the workspace. Its saved data is kept.</p>
              <div className="flex justify-center gap-2 flex-wrap">
                {can('settings') && <button onClick={() => { window.location.hash = '#/settings?section=modules'; }} className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#101ec5] hover:bg-blue-800 text-white transition">Open Settings &gt; Modules</button>}
                <button onClick={() => handleNavigateToTab('dashboard')} className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 transition">Go to Overview</button>
              </div>
            </div>
          )}

          {/* If no website exists yet and user is on a website-specific tab */}
          {viewTab && !activeWebsite && !['websites', 'settings', 'users', 'deployment', 'sync_logs', 'audit', 'competitors', 'market'].includes(viewTab as string) && (
            <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs max-w-2xl mx-auto space-y-6">
              <div className="text-center space-y-1.5">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <Globe className="w-6 h-6" />
                </div>
                <h2 className="text-lg font-bold text-slate-900">Let&rsquo;s set up your first website</h2>
                <p className="text-sm text-slate-500">Three quick steps and Sitelift starts tracking traffic, rankings and declining pages for you.</p>
              </div>
              <ol className="space-y-3">
                {[
                  { n: 1, t: 'Add your website', d: 'Enter the name and domain you want to monitor.', cta: 'Add website', tab: 'websites' },
                  { n: 2, t: 'Connect Google (once)', d: 'Upload a service-account key or sign in with Google. It works for all your websites.', cta: 'Open Google setup', tab: 'settings' },
                  { n: 3, t: 'Pick GA4 & Search Console properties', d: 'Choose the matching properties and import up to 16 months of data.', cta: '', tab: '' }
                ].map(s => (
                  <li key={s.n} className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50/60">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${s.n === 1 ? 'bg-blue-600 text-white' : 'bg-white border border-slate-300 text-slate-600'}`}>{s.n}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-900">{s.t}</p>
                      <p className="text-xs text-slate-500 mt-0.5">{s.d}</p>
                    </div>
                    {s.cta && (
                      <button
                        onClick={() => handleNavigateToTab(s.tab as NavTab)}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold transition shrink-0 ${s.n === 1 ? 'bg-blue-600 hover:bg-blue-700 text-white' : 'bg-white border border-slate-300 hover:bg-slate-100 text-slate-700'}`}
                      >
                        {s.cta}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
            </div>
          )}

          {viewTab === 'dashboard' && activeWebsite && (
            <DashboardView
              key={activeWebsite.id}
              website={activeWebsite}
              websites={websites}
              onSelectWebsite={handleSelectWebsite}
              onNavigateToDeclining={() => handleNavigateToTab('declining_pages')}
              onNavigateToKeywords={() => handleNavigateToTab('keywords')}
              onNavigateToActivities={() => handleNavigateToTab('activities')}
              onNavigateToReports={() => handleNavigateToTab('reports')}
              onNavigateToInsights={() => handleNavigateToTab('insights')}
              onNavigateToWebsites={() => handleNavigateToTab('websites')}
              onOpenPageDetail={item => setSelectedDecliningItem(item)}
            />
          )}

          {viewTab === 'optimization_pipeline' && activeWebsite && (
            <OptimizationPipelineView
              key={activeWebsite.id}
              website={activeWebsite}
              onOpenPageDetail={item => setSelectedDecliningItem(item)}
              onNavigateToCategoryRules={() => handleNavigateToTab('category_rules')}
              onNavigateToActivities={() => handleNavigateToTab('activities')}
            />
          )}

          {viewTab === 'declining_pages' && activeWebsite && (
            <DecliningPagesView
              key={activeWebsite.id}
              website={activeWebsite}
              onOpenPageDetail={item => setSelectedDecliningItem(item)}
              onOpenCategories={() => handleNavigateToTab('category_rules')}
            />
          )}

          {viewTab === 'all_pages' && activeWebsite && (
            <AllPagesView
              key={activeWebsite.id}
              website={activeWebsite}
              onOpenPageDetail={item => setSelectedDecliningItem(item)}
              onOpenCategories={() => handleNavigateToTab('category_rules')}
              onOpenActivityPlanner={() => handleNavigateToTab('activities')}
              onNavigateToConnections={() => handleNavigateToTab('connections')}
              onNavigateToKeywords={() => handleNavigateToTab('keywords')}
            />
          )}

          {viewTab === 'keywords' && activeWebsite && (
            <KeywordsView
              key={activeWebsite.id}
              website={activeWebsite}
              onRefresh={refreshAllData}
            />
          )}

          {viewTab === 'insights' && activeWebsite && (
            <InsightsView
              key={activeWebsite.id}
              website={activeWebsite}
              onNavigateToActivities={() => handleNavigateToTab('activities')}
            />
          )}

          {viewTab === 'ai_visibility' && activeWebsite && (
            <AiVisibilityView
              key={activeWebsite.id}
              website={activeWebsite}
              onNavigateToConnections={() => handleNavigateToTab('connections')}
            />
          )}

          {viewTab === 'activities' && activeWebsite && (
            <ActivitiesView key={activeWebsite.id} website={activeWebsite} />
          )}

          {viewTab === 'reports' && activeWebsite && (
            <ReportsView key={activeWebsite.id} website={activeWebsite} />
          )}

          {viewTab === 'connections' && activeWebsite && (
            <ConnectionsView
              key={activeWebsite.id}
              website={activeWebsite}
              onRefresh={refreshAllData}
              onNavigateToSettings={() => handleNavigateToTab('settings')}
            />
          )}

          {viewTab === 'websites' && (
            <WebsitesView
              websites={websites}
              activeWebsite={activeWebsite}
              onSelectWebsite={handleSelectWebsite}
              onRefresh={refreshAllData}
              onCreated={id => handleNavigateToTab('connections', id)}
              onOpenConnections={id => handleNavigateToTab('connections', id)}
            />
          )}

          {viewTab === 'category_rules' && activeWebsite && (
            <CategoryRulesView
              key={activeWebsite.id}
              website={activeWebsite}
              onRefresh={refreshAllData}
            />
          )}

          {viewTab === 'sync_logs' && <LogsView key={activeWebsite?.id} website={activeWebsite} onRefresh={refreshAllData} />}

          {viewTab === 'users' && (
            <UsersView onRefresh={refreshAllData} />
          )}

          {viewTab === 'settings' && (
            <SettingsView onRefresh={refreshAllData} />
          )}

          {viewTab === 'deployment' && <UpdatesView />}
          {/* Research modules: "This project" or "Any website" (research websites, see docs/RESEARCH_TARGETS.md). */}
          {viewTab === 'audit' && <AuditHome projects={websites} project={activeWebsite} onSelectProject={handleSelectWebsite} />}
          {viewTab === 'competitors' && <ResearchScope module="competitors" title="Competitor analysis" project={activeWebsite}>{w => <CompetitorsView key={w.id} website={w} />}</ResearchScope>}
          {viewTab === 'market' && <ResearchScope module="market" title="Market analysis" project={activeWebsite}>{w => <MarketView key={w.id} website={w} />}</ResearchScope>}
          </>}
          </Suspense>
          </ErrorBoundary>
        </main>
        <SaveIndicator />

        {/* Declining Page Deep Diagnosis & Action Planning Modal */}
        {selectedDecliningItem && activeWebsite && (
          <ErrorBoundary label="The page details">
          <Suspense fallback={null}>
          <PageDetailModal
            item={selectedDecliningItem}
            website={activeWebsite}
            onClose={() => setSelectedDecliningItem(null)}
            onActivityCreated={() => {
              refreshAllData();
              showToast('SEO Activity added to monthly action plan!');
            }}
          />
          </Suspense>
          </ErrorBoundary>
        )}

      </div>

    </div>
  );
}

export default App;
