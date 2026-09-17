import {
  Website,
  GaConnection,
  GscConnection,
  PageMetricDaily,
  GscQueryMetricDaily,
  Keyword,
  KeywordRankSnapshot,
  CategoryRule,
  Insight,
  Activity,
  MonthlyReport,
  GlobalSettings,
  SyncJob,
  InstallerState,
  SubmittedPageItem,
  PageIndexStatus,
  AppVersionState,
  ReleaseSnapshot,
  GitHubReleaseInfo,
  AuthUser,
  UserAccount
} from '../types';

import {
  initialWebsites,
  initialGaConnections,
  initialGscConnections,
  initialCategoryRules,
  initialKeywords,
  initialRankSnapshots,
  generateMockPageMetrics,
  generateMockGscMetrics,
  initialInsights,
  initialActivities,
  initialMonthlyReports,
  initialGlobalSettings,
  initialSyncJobs,
  initialInstallerState
} from '../data/mockData';

const STORAGE_KEYS = {
  WEBSITES: 'sitelift_websites',
  GA_CONNECTIONS: 'sitelift_ga_connections',
  GSC_CONNECTIONS: 'sitelift_gsc_connections',
  CATEGORY_RULES: 'sitelift_category_rules',
  KEYWORDS: 'sitelift_keywords',
  RANK_SNAPSHOTS: 'sitelift_rank_snapshots',
  PAGE_METRICS: 'sitelift_page_metrics',
  GSC_METRICS: 'sitelift_gsc_metrics',
  INSIGHTS: 'sitelift_insights',
  ACTIVITIES: 'sitelift_activities',
  MONTHLY_REPORTS: 'sitelift_monthly_reports',
  GLOBAL_SETTINGS: 'sitelift_global_settings',
  SYNC_JOBS: 'sitelift_sync_jobs',
  INSTALLER_STATE: 'sitelift_installer_state',
  ACTIVE_WEBSITE_ID: 'sitelift_active_website_id',
  AUTH_USER: 'sitelift_auth_user',
  USERS: 'sitelift_users',
  VERSION_STATE: 'sitelift_version_state',
  SUBMITTED_PAGES: 'sitelift_submitted_pages'
};

const initialUsers: UserAccount[] = [
  {
    id: 'usr-admin-1',
    name: 'Primary Administrator',
    email: 'admin@sitelift.local',
    role: 'admin',
    status: 'active',
    title: 'System Admin',
    assignedWebsiteIds: ['all'],
    lastLoginAt: '2026-09-05T09:15:00Z',
    createdAt: '2026-01-01T00:00:00Z'
  },
  {
    id: 'usr-seo-2',
    name: 'Sarah Jenkins',
    email: 'sarah.j@sitelift.agency',
    role: 'admin',
    status: 'active',
    title: 'SEO Lead',
    assignedWebsiteIds: ['all'],
    lastLoginAt: '2026-09-04T16:42:00Z',
    createdAt: '2026-02-15T10:30:00Z'
  },
  {
    id: 'usr-analyst-3',
    name: 'Marcus Vance',
    email: 'marcus.vance@sitelift.agency',
    role: 'admin',
    status: 'active',
    title: 'Project Admin',
    assignedWebsiteIds: ['site-acme', 'site-brew'],
    lastLoginAt: '2026-09-03T11:20:00Z',
    createdAt: '2026-03-01T14:00:00Z'
  },
  {
    id: 'usr-viewer-4',
    name: 'David Chen',
    email: 'david.chen@acmecorp.io',
    role: 'admin',
    status: 'inactive',
    title: 'Client Admin',
    assignedWebsiteIds: ['site-acme'],
    lastLoginAt: '2026-08-28T08:12:00Z',
    createdAt: '2026-04-10T09:00:00Z'
  }
];

class StorageService {
  private get<T>(key: string, fallback: T): T {
    try {
      const data = localStorage.getItem(key);
      return data ? JSON.parse(data) : fallback;
    } catch {
      return fallback;
    }
  }

  private set<T>(key: string, value: T): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.error('Failed to save to localStorage:', e);
    }
  }

  // Initialize defaults if empty
  public init(): void {
    if (!localStorage.getItem(STORAGE_KEYS.WEBSITES)) {
      this.resetToDefaults();
    } else {
      this.autoSyncGa4GscDailyAtMidnight();
    }
  }

  public resetToDefaults(): void {
    this.set(STORAGE_KEYS.WEBSITES, initialWebsites);
    this.set(STORAGE_KEYS.GA_CONNECTIONS, initialGaConnections);
    this.set(STORAGE_KEYS.GSC_CONNECTIONS, initialGscConnections);
    this.set(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    this.set(STORAGE_KEYS.KEYWORDS, initialKeywords);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    this.set(STORAGE_KEYS.PAGE_METRICS, generateMockPageMetrics());
    this.set(STORAGE_KEYS.GSC_METRICS, generateMockGscMetrics());
    this.set(STORAGE_KEYS.INSIGHTS, initialInsights);
    this.set(STORAGE_KEYS.ACTIVITIES, initialActivities);
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    this.set(STORAGE_KEYS.GLOBAL_SETTINGS, initialGlobalSettings);
    this.set(STORAGE_KEYS.SYNC_JOBS, initialSyncJobs);
    this.set(STORAGE_KEYS.INSTALLER_STATE, initialInstallerState);
    this.set(STORAGE_KEYS.ACTIVE_WEBSITE_ID, 'site-acme');
    this.set(STORAGE_KEYS.USERS, initialUsers);
    this.set(STORAGE_KEYS.AUTH_USER, {
      id: 'usr-1',
      email: 'admin@sitelift.local',
      name: 'Primary Administrator',
      role: 'admin',
      loggedInAt: new Date().toISOString(),
      csrfToken: 'csrf_' + Math.random().toString(36).substring(2, 15)
    });
  }

  /**
   * Cleans only demo/mock data to start as a fresh application.
   * - Retains all existing app configuration, API keys, OAuth credentials, global settings, and auth users.
   * - Retains user-created custom websites/projects (removes default mock demo properties 'site-acme', 'site-brew', 'site-northstar').
   * - If no custom website remains, keeps the active website list empty or ready for the user to add new projects.
   * - Clears demo keywords, mock page metrics, mock GSC search metrics, mock rank snapshots, mock insights, mock activities, and mock reports associated with demo sites.
   */
  public clearDemoData(): { customWebsitesKept: number } {
    const demoSiteIds = new Set(['site-acme', 'site-brew', 'site-northstar']);
    
    // 1. Filter out only demo websites, preserving any added custom websites/projects
    const allWebsites = this.getWebsites();
    const customWebsites = allWebsites.filter(w => !demoSiteIds.has(w.id));
    this.set(STORAGE_KEYS.WEBSITES, customWebsites);

    // Update active website ID if the current active was a demo site
    const currentActiveId = this.getActiveWebsiteId();
    if (demoSiteIds.has(currentActiveId)) {
      if (customWebsites.length > 0) {
        this.setActiveWebsiteId(customWebsites[0].id);
      } else {
        this.setActiveWebsiteId('');
      }
    }

    // 2. Clean GA & GSC connections for demo sites
    const gaConns = this.getGaConnections();
    const gscConns = this.getGscConnections();
    const filteredGa: Record<string, GaConnection> = {};
    const filteredGsc: Record<string, GscConnection> = {};

    Object.keys(gaConns).forEach(siteId => {
      if (!demoSiteIds.has(siteId)) {
        filteredGa[siteId] = gaConns[siteId];
      }
    });

    Object.keys(gscConns).forEach(siteId => {
      if (!demoSiteIds.has(siteId)) {
        filteredGsc[siteId] = gscConns[siteId];
      }
    });

    this.set(STORAGE_KEYS.GA_CONNECTIONS, filteredGa);
    this.set(STORAGE_KEYS.GSC_CONNECTIONS, filteredGsc);

    // 3. Clean Category Rules for demo sites
    const allRules = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, []);
    const customRules = allRules.filter(r => !demoSiteIds.has(r.websiteId));
    this.set(STORAGE_KEYS.CATEGORY_RULES, customRules);

    // 4. Clean Keywords & Rank Snapshots for demo sites
    const allKeywords = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, []);
    const customKeywords = allKeywords.filter(k => !demoSiteIds.has(k.websiteId));
    this.set(STORAGE_KEYS.KEYWORDS, customKeywords);

    const customKeywordIds = new Set(customKeywords.map(k => k.id));
    const allSnapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, []);
    const customSnapshots = allSnapshots.filter(s => customKeywordIds.has(s.keywordId));
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, customSnapshots);

    // 5. Clean Page Metrics & GSC Metrics for demo sites
    const allPageMetrics = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
    const customPageMetrics = allPageMetrics.filter(m => !demoSiteIds.has(m.websiteId));
    this.set(STORAGE_KEYS.PAGE_METRICS, customPageMetrics);

    const allGscMetrics = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
    const customGscMetrics = allGscMetrics.filter(m => !demoSiteIds.has(m.websiteId));
    this.set(STORAGE_KEYS.GSC_METRICS, customGscMetrics);

    // 6. Clean Insights, Activities, Reports, and Sync Jobs for demo sites
    const allInsights = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, []);
    this.set(STORAGE_KEYS.INSIGHTS, allInsights.filter(i => !demoSiteIds.has(i.websiteId)));

    const allActivities = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, []);
    this.set(STORAGE_KEYS.ACTIVITIES, allActivities.filter(a => !demoSiteIds.has(a.websiteId)));

    const allReports = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, []);
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, allReports.filter(r => !demoSiteIds.has(r.websiteId)));

    const allSyncJobs = this.get<SyncJob[]>(STORAGE_KEYS.SYNC_JOBS, []);
    this.set(STORAGE_KEYS.SYNC_JOBS, allSyncJobs.filter(j => !demoSiteIds.has(j.websiteId)));

    return { customWebsitesKept: customWebsites.length };
  }

  // Auth User
  public getAuthUser(): AuthUser | null {
    const user = this.get<AuthUser | null>(STORAGE_KEYS.AUTH_USER, null);
    if (!user) return null;

    // Check session expiration (if not "keep logged in")
    if (user.expiresAt) {
      const expiryTimestamp = new Date(user.expiresAt).getTime();
      if (!isNaN(expiryTimestamp) && Date.now() > expiryTimestamp) {
        // Session expired (e.g. 24 hours without "keep logged in")
        this.logout();
        return null;
      }
    }

    return user;
  }

  public setAuthUser(user: AuthUser | null): void {
    this.set(STORAGE_KEYS.AUTH_USER, user);
  }

  // Active Website
  public getActiveWebsiteId(): string {
    return this.get<string>(STORAGE_KEYS.ACTIVE_WEBSITE_ID, 'site-acme');
  }

  public setActiveWebsiteId(id: string): void {
    this.set(STORAGE_KEYS.ACTIVE_WEBSITE_ID, id);
  }

  public getActiveWebsite(): Website | undefined {
    const websites = this.getWebsites();
    const activeId = this.getActiveWebsiteId();
    return websites.find(w => w.id === activeId) || websites[0];
  }

  // Websites
  public getWebsites(): Website[] {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    return list.filter(w => w.status !== 'deleted');
  }

  public saveWebsite(site: Website): void {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    const index = list.findIndex(w => w.id === site.id);
    if (index >= 0) {
      list[index] = site;
    } else {
      list.push(site);
    }
    this.set(STORAGE_KEYS.WEBSITES, list);
  }

  public deleteWebsite(siteId: string, permanent: boolean = true): void {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    let updated: Website[];
    if (permanent) {
      updated = list.filter(w => w.id !== siteId);
    } else {
      updated = list.map(w => (w.id === siteId ? { ...w, status: 'deleted' as const } : w));
    }
    this.set(STORAGE_KEYS.WEBSITES, updated);

    // If deleted site was the active website, automatically switch to another active site
    const remaining = updated.filter(w => w.status !== 'deleted');
    if (this.getActiveWebsiteId() === siteId) {
      if (remaining.length > 0) {
        this.setActiveWebsiteId(remaining[0].id);
      }
    }

    // Clean up all associated records for this website
    if (permanent) {
      // 1. Clean keywords
      const keywords = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
      this.set(STORAGE_KEYS.KEYWORDS, keywords.filter(k => k.websiteId !== siteId));

      // 2. Clean rank snapshots
      const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
      this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => s.websiteId !== siteId));

      // 3. Clean metrics
      const pageMetrics = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
      this.set(STORAGE_KEYS.PAGE_METRICS, pageMetrics.filter(m => m.websiteId !== siteId));

      const gscMetrics = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
      this.set(STORAGE_KEYS.GSC_METRICS, gscMetrics.filter(m => m.websiteId !== siteId));

      // 4. Clean insights, activities, reports, sync jobs
      const insights = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
      this.set(STORAGE_KEYS.INSIGHTS, insights.filter(i => i.websiteId !== siteId));

      const activities = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
      this.set(STORAGE_KEYS.ACTIVITIES, activities.filter(a => a.websiteId !== siteId));

      const reports = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
      this.set(STORAGE_KEYS.MONTHLY_REPORTS, reports.filter(r => r.websiteId !== siteId));

      // 5. Clean connections & category rules
      const ga = this.getGaConnections();
      delete ga[siteId];
      this.set(STORAGE_KEYS.GA_CONNECTIONS, ga);

      const gsc = this.getGscConnections();
      delete gsc[siteId];
      this.set(STORAGE_KEYS.GSC_CONNECTIONS, gsc);

      const rules = this.getCategoryRules();
      this.set(STORAGE_KEYS.CATEGORY_RULES, rules.filter(r => r.websiteId !== siteId));
    }
  }

  // GA Connections
  public getGaConnections(): Record<string, GaConnection> {
    return this.get<Record<string, GaConnection>>(STORAGE_KEYS.GA_CONNECTIONS, initialGaConnections);
  }

  public saveGaConnection(conn: GaConnection): void {
    const all = this.getGaConnections();
    all[conn.websiteId] = conn;
    this.set(STORAGE_KEYS.GA_CONNECTIONS, all);
  }

  // GSC Connections
  public getGscConnections(): Record<string, GscConnection> {
    return this.get<Record<string, GscConnection>>(STORAGE_KEYS.GSC_CONNECTIONS, initialGscConnections);
  }

  public saveGscConnection(conn: GscConnection): void {
    const all = this.getGscConnections();
    all[conn.websiteId] = conn;
    this.set(STORAGE_KEYS.GSC_CONNECTIONS, all);
  }

  // Category Rules
  public getCategoryRules(websiteId?: string): CategoryRule[] {
    const rules = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    if (websiteId) {
      return rules.filter(r => r.websiteId === websiteId);
    }
    return rules;
  }

  public saveCategoryRule(rule: CategoryRule): void {
    const list = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    const idx = list.findIndex(r => r.id === rule.id);
    if (idx >= 0) {
      list[idx] = rule;
    } else {
      list.push(rule);
    }
    this.set(STORAGE_KEYS.CATEGORY_RULES, list);
  }

  public deleteCategoryRule(ruleId: string): void {
    const list = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    this.set(STORAGE_KEYS.CATEGORY_RULES, list.filter(r => r.id !== ruleId));
  }

  // Keywords
  public getKeywords(websiteId?: string): Keyword[] {
    const keywords = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    if (websiteId) {
      return keywords.filter(k => k.websiteId === websiteId);
    }
    return keywords;
  }

  public saveKeyword(keyword: Keyword): void {
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    const idx = list.findIndex(k => k.id === keyword.id);
    if (idx >= 0) {
      list[idx] = keyword;
    } else {
      list.push(keyword);
    }
    this.set(STORAGE_KEYS.KEYWORDS, list);
  }

  public deleteKeyword(id: string): void {
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    this.set(STORAGE_KEYS.KEYWORDS, list.filter(k => k.id !== id));
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => s.keywordId !== id));
  }

  public bulkDeleteKeywords(websiteId: string, keywordIds: string[]): void {
    const idSet = new Set(keywordIds);
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    this.set(STORAGE_KEYS.KEYWORDS, list.filter(k => !(k.websiteId === websiteId && idSet.has(k.id))));
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => !(s.websiteId === websiteId && idSet.has(s.keywordId))));
  }

  // Rank Snapshots
  public getRankSnapshots(websiteId?: string): KeywordRankSnapshot[] {
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    if (websiteId) {
      return snapshots.filter(s => s.websiteId === websiteId);
    }
    return snapshots;
  }

  public getKeywordRankSnapshots(websiteId: string, keywordId: string): KeywordRankSnapshot[] {
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    return snapshots
      .filter(s => s.websiteId === websiteId && s.keywordId === keywordId)
      .sort((a, b) => (b.snapshotDate || '').localeCompare(a.snapshotDate || ''));
  }

  public saveRankSnapshot(snapshot: KeywordRankSnapshot): void {
    const list = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    list.push(snapshot);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, list);
  }

  // Page Metrics Daily
  public getPageMetrics(websiteId?: string): PageMetricDaily[] {
    const metrics = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
    if (websiteId) {
      return metrics.filter(m => m.websiteId === websiteId);
    }
    return metrics;
  }
  public savePageMetricsList(newMetrics: PageMetricDaily[]): void {
    const all = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
    all.push(...newMetrics);
    this.set(STORAGE_KEYS.PAGE_METRICS, all);
  }
  public savePageMetrics(websiteId: string, metrics: PageMetricDaily[]): void {
    const all = this.get<PageMetricDaily[]>(STORAGE_KEYS.PAGE_METRICS, []);
    const others = all.filter(m => m.websiteId !== websiteId);
    this.set(STORAGE_KEYS.PAGE_METRICS, [...others, ...metrics]);
  }

  // GSC Metrics Daily
  public getGscMetrics(websiteId?: string): GscQueryMetricDaily[] {
    const metrics = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
    if (websiteId) {
      return metrics.filter(m => m.websiteId === websiteId);
    }
    return metrics;
  }
  public getGscQueries(websiteId?: string): GscQueryMetricDaily[] {
    return this.getGscMetrics(websiteId);
  }
  public saveGscMetricsList(newMetrics: GscQueryMetricDaily[]): void {
    const all = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
    all.push(...newMetrics);
    this.set(STORAGE_KEYS.GSC_METRICS, all);
  }
  public saveGscQueries(websiteId: string, queries: GscQueryMetricDaily[]): void {
    const all = this.get<GscQueryMetricDaily[]>(STORAGE_KEYS.GSC_METRICS, []);
    const others = all.filter(m => m.websiteId !== websiteId);
    this.set(STORAGE_KEYS.GSC_METRICS, [...others, ...queries]);
  }


  // Stored / Synced Submitted Pages
  public saveSubmittedPages(websiteId: string, pages: SubmittedPageItem[]): void {
    const storedMap = this.get<Record<string, SubmittedPageItem[]>>(STORAGE_KEYS.SUBMITTED_PAGES, {});
    storedMap[websiteId] = pages;
    this.set(STORAGE_KEYS.SUBMITTED_PAGES, storedMap);
  }

  public deleteSubmittedPage(websiteId: string, pageIdOrUrl: string): void {
    const currentPages = this.getSubmittedPages(websiteId);
    const target = currentPages.find(p => p.id === pageIdOrUrl || p.pageUrl === pageIdOrUrl || p.cleanPath === pageIdOrUrl);
    const filtered = currentPages.filter(p => p.id !== pageIdOrUrl && p.pageUrl !== pageIdOrUrl && p.cleanPath !== pageIdOrUrl);
    this.saveSubmittedPages(websiteId, filtered);

    if (target) {
      const cleanPath = target.cleanPath;
      const pageMetrics = this.getPageMetrics(websiteId).filter(m => m.cleanPath !== cleanPath && m.pagePath !== cleanPath && m.fullUrl !== target.pageUrl);
      this.savePageMetrics(websiteId, pageMetrics);

      const gscMetrics = this.getGscMetrics(websiteId).filter(g => g.cleanPath !== cleanPath && g.pageUrl !== target.pageUrl);
      this.saveGscQueries(websiteId, gscMetrics);
    }
  }

  public bulkDeleteSubmittedPages(websiteId: string, pageIds: string[]): void {
    const idSet = new Set(pageIds);
    const currentPages = this.getSubmittedPages(websiteId);
    const toDelete = currentPages.filter(p => idSet.has(p.id) || idSet.has(p.pageUrl) || idSet.has(p.cleanPath));
    const kept = currentPages.filter(p => !idSet.has(p.id) && !idSet.has(p.pageUrl) && !idSet.has(p.cleanPath));
    this.saveSubmittedPages(websiteId, kept);

    const deletePaths = new Set(toDelete.map(p => p.cleanPath));
    const deleteUrls = new Set(toDelete.map(p => p.pageUrl));

    const pageMetrics = this.getPageMetrics(websiteId).filter(m => !deletePaths.has(m.cleanPath) && !deletePaths.has(m.pagePath) && !deleteUrls.has(m.fullUrl));
    this.savePageMetrics(websiteId, pageMetrics);

    const gscMetrics = this.getGscMetrics(websiteId).filter(g => !deletePaths.has(g.cleanPath) && !deleteUrls.has(g.pageUrl));
    this.saveGscQueries(websiteId, gscMetrics);
  }

  // All Submitted Pages from GSC / Sitemap & Performance Engine
  public getSubmittedPages(websiteId: string): SubmittedPageItem[] {
    // 1. If explicit pages were saved/synced for this website, return them directly
    const storedMap = this.get<Record<string, SubmittedPageItem[]>>(STORAGE_KEYS.SUBMITTED_PAGES, {});
    const explicitPages = storedMap[websiteId];
    if (explicitPages && explicitPages.length > 0) {
      return explicitPages;
    }

    const pageMetrics = this.getPageMetrics(websiteId);
    const gscMetrics = this.getGscMetrics(websiteId);
    const website = this.getWebsites().find(w => w.id === websiteId) || this.getWebsites()[0];
    const domain = website?.domain || 'acmesoftware.io';

    // Group known URLs
    const urlMap: Record<
      string,
      {
        pageUrl: string;
        cleanPath: string;
        category: string;
        sessions: number;
        clicks: number;
        impressions: number;
        positions: number[];
        queries: Record<string, { query: string; clicks: number; impressions: number; ctr: number; position: number; isBranded: boolean }>;
      }
    > = {};

    pageMetrics.forEach(m => {
      const url = m.fullUrl || `https://${domain}${m.pagePath}`;
      if (!urlMap[url]) {
        urlMap[url] = {
          pageUrl: url,
          cleanPath: m.cleanPath || m.pagePath,
          category: m.category || 'General',
          sessions: 0,
          clicks: 0,
          impressions: 0,
          positions: [],
          queries: {}
        };
      }
      urlMap[url].sessions += m.sessions;
    });

    gscMetrics.forEach(g => {
      const url = g.pageUrl || `https://${domain}${g.cleanPath}`;
      if (!urlMap[url]) {
        urlMap[url] = {
          pageUrl: url,
          cleanPath: g.cleanPath,
          category: g.category || 'General',
          sessions: 0,
          clicks: 0,
          impressions: 0,
          positions: [],
          queries: {}
        };
      }
      urlMap[url].clicks += g.clicks;
      urlMap[url].impressions += g.impressions;
      if (g.position > 0) urlMap[url].positions.push(g.position);

      if (!urlMap[url].queries[g.query]) {
        urlMap[url].queries[g.query] = {
          query: g.query,
          clicks: 0,
          impressions: 0,
          ctr: 0,
          position: g.position,
          isBranded: g.isBranded
        };
      }
      urlMap[url].queries[g.query].clicks += g.clicks;
      urlMap[url].queries[g.query].impressions += g.impressions;
    });

    // Check if website has an active GSC connection
    const gscConns = this.getGscConnections();
    const isGscConnected = gscConns[websiteId] && gscConns[websiteId].status === 'connected';

    // Only include sample sitemap catalog URLs if the site is 'site-acme' AND GSC is NOT connected
    const additionalSitemapUrls = (websiteId === 'site-acme' && !isGscConnected) ? [
      {
        path: '/docs/api-v2-authentication-reference',
        category: 'Docs',
        indexStatus: 'indexed' as PageIndexStatus,
        statusLabel: 'Indexed',
        sessions: 0,
        clicks: 0,
        impressions: 120,
        pos: 34.2,
        mobile: 'good' as const,
        cwv: 'good' as const
      },
      {
        path: '/changelog/release-2026-06-patch-4',
        category: 'Changelog',
        indexStatus: 'indexed' as PageIndexStatus,
        statusLabel: 'Indexed',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'good' as const,
        cwv: 'good' as const
      },
      {
        path: '/drafts/q3-customer-interview-draft',
        category: 'Blog',
        indexStatus: 'excluded_noindex' as PageIndexStatus,
        statusLabel: 'Excluded by "noindex" tag',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'good' as const,
        cwv: 'good' as const,
        note: 'Contains <meta name="robots" content="noindex">. Remove tag if this draft is meant to be indexed.'
      },
      {
        path: '/landing/temp-partner-deal-2025',
        indexStatus: 'discovered_not_indexed' as PageIndexStatus,
        category: 'Landing Pages',
        statusLabel: 'Discovered – currently not indexed',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'needs_improvement' as const,
        cwv: 'needs_improvement' as const,
        note: 'Googlebot discovered URL in sitemap but has not allocated crawl budget yet. Boost internal linking.'
      },
      {
        path: '/features/legacy-export-tool-deprecated',
        indexStatus: 'crawled_not_indexed' as PageIndexStatus,
        category: 'Features',
        statusLabel: 'Crawled – currently not indexed',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'good' as const,
        cwv: 'good' as const,
        note: 'Crawled by Googlebot but quality algorithm chose not to index. Needs content refresh or 301 redirect.'
      },
      {
        path: '/old-press/announcing-seed-funding-2023',
        indexStatus: 'not_found_404' as PageIndexStatus,
        category: 'General',
        statusLabel: 'Not found (404 Error)',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'poor' as const,
        cwv: 'poor' as const,
        note: 'Returns HTTP 404. Setup 301 redirect to /about or update sitemap XML.'
      },
      {
        path: '/blog/productivity-tips-duplicate-print-version',
        indexStatus: 'duplicate_no_canonical' as PageIndexStatus,
        category: 'Blog',
        statusLabel: 'Duplicate without user-selected canonical',
        sessions: 0,
        clicks: 0,
        impressions: 0,
        pos: 0,
        mobile: 'good' as const,
        cwv: 'good' as const,
        note: 'Duplicate content detected. Add rel="canonical" href targeting main article.'
      }
    ] : [];

    additionalSitemapUrls.forEach(extra => {
      const fullUrl = `https://${domain}${extra.path}`;
      if (!urlMap[fullUrl]) {
        urlMap[fullUrl] = {
          pageUrl: fullUrl,
          cleanPath: extra.path,
          category: extra.category,
          sessions: extra.sessions,
          clicks: extra.clicks,
          impressions: extra.impressions,
          positions: extra.pos > 0 ? [extra.pos] : [],
          queries: {}
        };
      }
    });

    const result: SubmittedPageItem[] = Object.values(urlMap).map((entry, idx) => {
      const avgPos = entry.positions.length > 0
        ? Number((entry.positions.reduce((a, b) => a + b, 0) / entry.positions.length).toFixed(1))
        : 0;
      const ctr = entry.impressions > 0 ? Number(((entry.clicks / entry.impressions) * 100).toFixed(2)) : 0;
      
      const extraInfo = additionalSitemapUrls.find(a => entry.cleanPath.includes(a.path));
      let indexStatus: PageIndexStatus = extraInfo ? extraInfo.indexStatus : 'indexed';
      let indexStatusLabel = extraInfo ? extraInfo.statusLabel : 'Indexed';

      if (!extraInfo) {
        if (entry.impressions > 0 || entry.sessions > 0) {
          indexStatus = 'indexed';
          indexStatusLabel = 'Indexed & Live';
        } else {
          indexStatus = 'indexed';
          indexStatusLabel = 'Indexed';
        }
      }

      const isZeroTraffic = entry.sessions === 0 && entry.clicks === 0;
      const isZeroImpressions = entry.impressions === 0;
      const isTopPerformer = entry.clicks > 150 || entry.sessions > 500;

      const topQueriesList = Object.values(entry.queries)
        .map(q => ({
          ...q,
          ctr: q.impressions > 0 ? Number(((q.clicks / q.impressions) * 100).toFixed(1)) : 0
        }))
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 10);

      // Clean Title Generator
      const pathSlug = entry.cleanPath.replace(/^\//, '').replace(/\//g, ' > ').replace(/-/g, ' ');
      const formattedTitle = pathSlug
        ? pathSlug.replace(/\b\w/g, l => l.toUpperCase())
        : 'Homepage • Main Portal';

      return {
        id: `page-sub-${idx}-${entry.cleanPath.replace(/[^a-zA-Z0-9]/g, '-')}`,
        websiteId,
        pageUrl: entry.pageUrl,
        cleanPath: entry.cleanPath,
        title: formattedTitle,
        category: entry.category,
        indexStatus,
        indexStatusLabel,
        lastCrawledAt: new Date(Date.now() - ((idx % 7) + 1) * 86400000).toISOString().slice(0, 10),
        sitemapSubmitted: true,
        totalSessions: entry.sessions,
        totalClicks: entry.clicks,
        totalImpressions: entry.impressions,
        avgPosition: avgPos,
        ctr,
        isZeroTraffic,
        isZeroImpressions,
        isTopPerformer,
        topQueries: topQueriesList,
        mobileUsability: extraInfo?.mobile || 'good',
        coreWebVitals: extraInfo?.cwv || 'good',
        diagnosisNote: extraInfo?.note
      };
    });

    return result.sort((a, b) => b.totalClicks - a.totalClicks);
  }

  // Automatic Midnight Daily Sync for GA4 & GSC (excludes keyword ranking per instructions)
  public autoSyncGa4GscDailyAtMidnight(websiteId?: string): void {
    try {
      const websites = this.getWebsites();
      const targetSites = websiteId ? websites.filter(w => w.id === websiteId) : websites;
      const todayStr = new Date().toISOString().slice(0, 10);
      const gaConnections = this.getGaConnections();
      const gscConnections = this.getGscConnections();

      let hasUpdated = false;
      targetSites.forEach(site => {
        const ga = gaConnections[site.id];
        const gsc = gscConnections[site.id];

        // Check if synced today
        const gaLastDate = ga?.lastSyncedAt ? ga.lastSyncedAt.slice(0, 10) : '';
        const gscLastDate = gsc?.lastSyncedAt ? gsc.lastSyncedAt.slice(0, 10) : '';

        if (gaLastDate !== todayStr) {
          if (ga) {
            gaConnections[site.id] = {
              ...ga,
              lastSyncedAt: new Date().toISOString(),
              lastSyncStatus: 'success',
              status: 'connected'
            };
            hasUpdated = true;
          }
        }

        if (gscLastDate !== todayStr) {
          if (gsc) {
            gscConnections[site.id] = {
              ...gsc,
              lastSyncedAt: new Date().toISOString(),
              lastSyncStatus: 'success',
              status: 'connected'
            };
            hasUpdated = true;
          }
        }
      });

      if (hasUpdated) {
        this.set(STORAGE_KEYS.GA_CONNECTIONS, gaConnections);
        this.set(STORAGE_KEYS.GSC_CONNECTIONS, gscConnections);
      }
    } catch (err) {
      console.warn('Auto midnight sync failed:', err);
    }
  }

  // Insights
  public getInsights(websiteId?: string): Insight[] {
    const list = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
    if (websiteId) {
      return list.filter(i => i.websiteId === websiteId);
    }
    return list;
  }

  public saveInsight(insight: Insight): void {
    const list = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
    const idx = list.findIndex(i => i.id === insight.id);
    if (idx >= 0) {
      list[idx] = insight;
    } else {
      list.push(insight);
    }
    this.set(STORAGE_KEYS.INSIGHTS, list);
  }

  // Activities
  public getActivities(websiteId?: string): Activity[] {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    if (websiteId) {
      return list.filter(a => a.websiteId === websiteId);
    }
    return list;
  }

  public saveActivity(activity: Activity): void {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    const idx = list.findIndex(a => a.id === activity.id);
    if (idx >= 0) {
      list[idx] = activity;
    } else {
      list.push(activity);
    }
    this.set(STORAGE_KEYS.ACTIVITIES, list);
  }

  public deleteActivity(id: string): void {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    this.set(STORAGE_KEYS.ACTIVITIES, list.filter(a => a.id !== id));
  }

  // Monthly Reports
  public getMonthlyReports(websiteId?: string): MonthlyReport[] {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    if (websiteId) {
      return list.filter(r => r.websiteId === websiteId);
    }
    return list;
  }

  public saveMonthlyReport(report: MonthlyReport): void {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    const idx = list.findIndex(r => r.id === report.id);
    if (idx >= 0) {
      list[idx] = report;
    } else {
      list.unshift(report);
    }
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, list);
  }

  public deleteMonthlyReport(id: string): void {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, list.filter(r => r.id !== id));
  }

  // Global Settings
  public getGlobalSettings(): GlobalSettings {
    const s = this.get<GlobalSettings>(STORAGE_KEYS.GLOBAL_SETTINGS, initialGlobalSettings);
    if (!s.googleConnectedAccount) {
      s.googleConnectedAccount = initialGlobalSettings.googleConnectedAccount;
    }
    if (!s.serpProvider) {
      s.serpProvider = s.brightDataApiToken ? 'brightdata' : 'built_in';
    }
    if (s.autoCronEnabled === undefined) {
      s.autoCronEnabled = true;
    }
    return s;
  }

  public saveGlobalSettings(settings: GlobalSettings): void {
    this.set(STORAGE_KEYS.GLOBAL_SETTINGS, settings);
  }

  // Sync Jobs
  public getSyncJobs(websiteId?: string): SyncJob[] {
    const list = this.get<SyncJob[]>(STORAGE_KEYS.SYNC_JOBS, initialSyncJobs);
    if (websiteId) {
      return list.filter(j => j.websiteId === websiteId);
    }
    return list;
  }

  public addSyncJob(job: SyncJob): void {
    const list = this.getSyncJobs();
    list.unshift(job);
    this.set(STORAGE_KEYS.SYNC_JOBS, list.slice(0, 100)); // keep last 100
  }

  // Installer State
  public getInstallerState(): InstallerState {
    return this.get<InstallerState>(STORAGE_KEYS.INSTALLER_STATE, initialInstallerState);
  }

  public saveInstallerState(state: InstallerState): void {
    this.set(STORAGE_KEYS.INSTALLER_STATE, state);
  }
  // Global Settings aliases
  public getSettings(): GlobalSettings {
    return this.getGlobalSettings();
  }

  public saveSettings(settings: GlobalSettings): void {
    this.saveGlobalSettings(settings);
  }

  public saveSyncJob(job: SyncJob): void {
    this.addSyncJob(job);
  }

  public saveAuthUser(user: AuthUser): void {
    this.setAuthUser(user);
  }

  public logout(): void {
    localStorage.removeItem(STORAGE_KEYS.AUTH_USER);
  }

  // User Management
  public getUsers(): UserAccount[] {
    const list = this.get<any[]>(STORAGE_KEYS.USERS, []);
    if (!list || list.length === 0) {
      this.set(STORAGE_KEYS.USERS, initialUsers);
      return initialUsers;
    }
    // Normalize role to 'admin' and status to 'active' | 'inactive'
    const normalized: UserAccount[] = list.map(u => ({
      ...u,
      role: 'admin' as const,
      status: (u.status === 'inactive' || u.status === 'suspended') ? 'inactive' : 'active',
      assignedWebsiteIds: Array.isArray(u.assignedWebsiteIds) && u.assignedWebsiteIds.length > 0 ? u.assignedWebsiteIds : ['all']
    }));
    return normalized;
  }

  public getUserById(id: string): UserAccount | undefined {
    return this.getUsers().find(u => u.id === id);
  }

  public saveUsers(users: UserAccount[]): void {
    this.set(STORAGE_KEYS.USERS, users);
  }

  public addUser(userData: Omit<UserAccount, 'id' | 'createdAt'>): UserAccount {
    const users = this.getUsers();
    const newUser: UserAccount = {
      ...userData,
      id: `usr-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`,
      createdAt: new Date().toISOString()
    };
    users.push(newUser);
    this.saveUsers(users);
    return newUser;
  }

  public updateUser(id: string, updates: Partial<UserAccount>): UserAccount | null {
    const users = this.getUsers();
    const idx = users.findIndex(u => u.id === id);
    if (idx === -1) return null;
    users[idx] = { ...users[idx], ...updates };
    this.saveUsers(users);
    return users[idx];
  }

  public deleteUser(id: string): boolean {
    const users = this.getUsers();
    const filtered = users.filter(u => u.id !== id);
    if (filtered.length === users.length) return false;
    this.saveUsers(filtered);
    return true;
  }

  // App Version & Safe Release Update Management
  public getVersionState(): AppVersionState {
    const defaultState: AppVersionState = {
      currentVersion: 'v1.2.0',
      currentCommit: '9df84a1',
      lastCheckedAt: new Date().toISOString(),
      githubRepo: 'narendersinghh/Sitelift',
      releaseChannel: 'stable',
      latestAvailableRelease: null,
      snapshots: [
        {
          id: 'snap-v1.2.0-current',
          version: 'v1.2.0',
          releaseTag: 'v1.2.0',
          commitHash: '9df84a1',
          createdAt: '2026-08-15T09:30:00Z',
          notes: 'Active Production Build: Multi-period activity planner with pop-up calendar & keyword tracking engine',
          type: 'release_archive',
          fileCount: 42,
          archiveSize: '3.8 MB',
          schemaVersion: '2026_01_01_000001',
          isCurrent: true,
          canRollback: false
        },
        {
          id: 'snap-v1.1.4-backup',
          version: 'v1.1.4',
          releaseTag: 'v1.1.4',
          commitHash: '5b2c7e0',
          createdAt: '2026-08-10T14:15:00Z',
          notes: 'Auto Pre-Update Backup: Prior to midnight automated GSC sync engine deployment',
          type: 'auto_backup',
          fileCount: 38,
          archiveSize: '3.6 MB',
          schemaVersion: '2026_01_01_000001',
          isCurrent: false,
          canRollback: true
        }
      ]
    };

    const state = this.get<AppVersionState>(STORAGE_KEYS.VERSION_STATE, defaultState);

    // Sanitize repository and ensure it points to the official repo
    if (state.githubRepo === 'nrsheoran/sitelift-seo-suite' || !state.githubRepo) {
      state.githubRepo = 'narendersinghh/Sitelift';
      this.saveVersionState(state);
    }

    return state;
  }

  public saveVersionState(state: AppVersionState): void {
    this.set(STORAGE_KEYS.VERSION_STATE, state);
  }

  public createBackupSnapshot(notes: string, type: 'auto_backup' | 'manual_snapshot' = 'manual_snapshot'): ReleaseSnapshot {
    const state = this.getVersionState();
    const newSnapshot: ReleaseSnapshot = {
      id: `snap-${state.currentVersion}-${Date.now().toString(36)}`,
      version: state.currentVersion,
      releaseTag: state.currentVersion,
      commitHash: state.currentCommit,
      createdAt: new Date().toISOString(),
      notes: notes || `Manual snapshot backup of ${state.currentVersion}`,
      type,
      fileCount: 42,
      archiveSize: '3.9 MB',
      schemaVersion: '2026_01_01_000001',
      isCurrent: false,
      canRollback: true
    };

    state.snapshots.unshift(newSnapshot);
    this.saveVersionState(state);
    return newSnapshot;
  }

  public rollbackToSnapshot(snapshotId: string): boolean {
    const state = this.getVersionState();
    const target = state.snapshots.find(s => s.id === snapshotId);
    if (!target) return false;

    // Create an automatic safety snapshot of the current state before rolling back
    const safetyBackup: ReleaseSnapshot = {
      id: `snap-pre-rollback-${Date.now().toString(36)}`,
      version: state.currentVersion,
      releaseTag: state.currentVersion,
      commitHash: state.currentCommit,
      createdAt: new Date().toISOString(),
      notes: `Auto safety snapshot before rollback to ${target.version}`,
      type: 'auto_backup',
      fileCount: 42,
      archiveSize: '3.9 MB',
      schemaVersion: target.schemaVersion,
      isCurrent: false,
      canRollback: true
    };

    // Update active version
    state.currentVersion = target.version;
    state.currentCommit = target.commitHash;
    state.snapshots = state.snapshots.map(s => ({
      ...s,
      isCurrent: s.id === target.id,
      canRollback: s.id !== target.id
    }));

    state.snapshots.unshift(safetyBackup);
    this.saveVersionState(state);
    return true;
  }

  public applyUpdateToRelease(release: GitHubReleaseInfo): void {
    const state = this.getVersionState();
    
    // Create automatic pre-update backup snapshot of current version
    const preUpdateBackup: ReleaseSnapshot = {
      id: `snap-${state.currentVersion}-pre-update-${Date.now().toString(36)}`,
      version: state.currentVersion,
      releaseTag: state.currentVersion,
      commitHash: state.currentCommit,
      createdAt: new Date().toISOString(),
      notes: `Pre-update backup before upgrading to ${release.tag_name}`,
      type: 'auto_backup',
      fileCount: 42,
      archiveSize: '3.9 MB',
      schemaVersion: '2026_01_01_000001',
      isCurrent: false,
      canRollback: true
    };

    const newCurrentSnapshot: ReleaseSnapshot = {
      id: `snap-${release.tag_name}-${Date.now().toString(36)}`,
      version: release.tag_name,
      releaseTag: release.tag_name,
      commitHash: 'e71b30c',
      createdAt: new Date().toISOString(),
      notes: release.name || `Upgraded to ${release.tag_name}`,
      type: 'release_archive',
      fileCount: 46,
      archiveSize: '4.2 MB',
      schemaVersion: '2026_01_01_000002',
      isCurrent: true,
      canRollback: false
    };

    state.currentVersion = release.tag_name;
    state.currentCommit = 'e71b30c';
    state.latestAvailableRelease = null; // update applied
    state.lastCheckedAt = new Date().toISOString();

    state.snapshots = state.snapshots.map(s => ({
      ...s,
      isCurrent: false,
      canRollback: true
    }));

    state.snapshots.unshift(newCurrentSnapshot);
    state.snapshots.splice(1, 0, preUpdateBackup);

    this.saveVersionState(state);
  }
}

export const storage = new StorageService();
storage.init();
