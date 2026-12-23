import { NavTab } from '../types';

/** Every routable screen: the shared NavTab ids plus screens registered only in the router. */
export type AppTab = NavTab | 'ai_visibility';

export const TAB_TO_SLUG: Record<AppTab, string> = {
  dashboard: 'dashboard',
  ai_visibility: 'ai-visibility',
  declining_pages: 'declining-pages',
  optimization_pipeline: 'optimization-pipeline',
  all_pages: 'all-pages',
  keywords: 'keywords',
  insights: 'insights',
  activities: 'activities',
  reports: 'reports',
  connections: 'connections',
  websites: 'websites',
  category_rules: 'category-rules',
  sync_logs: 'logs',
  deployment: 'updates',
  users: 'users',
  settings: 'settings',
  code_package: 'code-package',
  installer: 'installer',
  audit: 'site-audit',
  competitors: 'competitors',
  market: 'market',
};

export const SLUG_TO_TAB: Record<string, AppTab> = {
  dashboard: 'dashboard',
  'ai-visibility': 'ai_visibility',
  'ai_visibility': 'ai_visibility',
  'declining-pages': 'declining_pages',
  'declining_pages': 'declining_pages',
  'optimization-pipeline': 'optimization_pipeline',
  'optimization_pipeline': 'optimization_pipeline',
  'all-pages': 'all_pages',
  'all_pages': 'all_pages',
  keywords: 'keywords',
  insights: 'insights',
  activities: 'activities',
  reports: 'reports',
  connections: 'connections',
  websites: 'websites',
  'category-rules': 'category_rules',
  'category_rules': 'category_rules',
  logs: 'sync_logs',
  'sync-logs': 'sync_logs',
  'sync_logs': 'sync_logs',
  deployment: 'deployment',
  updates: 'deployment',
  'deploy-updates': 'settings',
  users: 'users',
  'user-management': 'users',
  settings: 'settings',
  'code-package': 'settings',
  'code_package': 'settings',
  installer: 'settings',
  'site-audit': 'audit',
  audit: 'audit',
  competitors: 'competitors',
  market: 'market',
};

/**
 * Extracts the current active tab and optional site ID from browser URL
 * (supports hash routes like `#/declining-pages`, path routes like `/declining-pages`, or query params `?tab=declining-pages`).
 */
export function getCurrentRoute(): { tab: AppTab; siteId?: string } {
  if (typeof window === 'undefined') {
    return { tab: 'dashboard' };
  }

  // 1. Try URL Hash (e.g. `#/keywords?site=site-brew` or `#/keywords`)
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    const cleanHash = hash.replace(/^#\//, '');
    const [pathPart, queryPart] = cleanHash.split('?');
    const slug = pathPart.replace(/^\/+|\/+$/g, '').toLowerCase();

    let siteId: string | undefined;
    if (queryPart) {
      const searchParams = new URLSearchParams(queryPart);
      siteId = searchParams.get('site') || undefined;
    }

    if (slug && SLUG_TO_TAB[slug]) {
      return { tab: SLUG_TO_TAB[slug], siteId };
    }
    // Sub-routes such as `#/users/activity` open the parent screen; the screen reads the rest itself.
    const head = slug.split('/')[0];
    if (head && head !== slug && SLUG_TO_TAB[head]) {
      return { tab: SLUG_TO_TAB[head], siteId };
    }
  }

  // 2. Try URL Search Params (e.g. `?tab=declining-pages&site=site-acme`)
  const searchParams = new URLSearchParams(window.location.search);
  const tabParam = searchParams.get('tab');
  const siteParam = searchParams.get('site') || undefined;

  if (tabParam && SLUG_TO_TAB[tabParam.toLowerCase()]) {
    return { tab: SLUG_TO_TAB[tabParam.toLowerCase()], siteId: siteParam };
  }

  // 3. Try Pathname (e.g. `/declining-pages`)
  const pathname = window.location.pathname.replace(/^\/+|\/+$/g, '').toLowerCase();
  if (pathname && SLUG_TO_TAB[pathname]) {
    return { tab: SLUG_TO_TAB[pathname], siteId: siteParam };
  }

  return { tab: 'dashboard', siteId: siteParam };
}

/**
 * Updates the browser URL to reflect the currently viewed tab and active website.
 * Uses Hash routing to guarantee zero 404 errors on Apache, Nginx, cPanel, and shared hosting.
 */
export function navigateToRoute(tab: AppTab, siteId?: string, replace = false): void {
  if (typeof window === 'undefined') return;

  const slug = TAB_TO_SLUG[tab] || 'dashboard';
  const query = siteId ? `?site=${encodeURIComponent(siteId)}` : '';
  const targetHash = `#/${slug}${query}`;

  if (window.location.hash !== targetHash) {
    if (replace) {
      window.history.replaceState(null, '', targetHash);
    } else {
      window.location.hash = targetHash;
    }
  }
}

/* ---------------- Research scope ("This project" / "Any website") ---------------- */

/** Query parameters of the current hash route (`#/site-audit?site=...&scope=any&target=ext-...`). */
function hashQuery(): URLSearchParams {
  if (typeof window === 'undefined') return new URLSearchParams();
  const hash = window.location.hash || '';
  const q = hash.indexOf('?');
  return new URLSearchParams(q >= 0 ? hash.slice(q + 1) : '');
}

/**
 * Scope of a research module page from the hash: `scope=project|any` and `target=<research website id>`.
 * Missing values are undefined (the page then uses its remembered or default scope).
 */
export function getResearchScope(): { scope?: 'project' | 'any'; target?: string } {
  const q = hashQuery();
  const s = q.get('scope');
  const t = q.get('target');
  return { scope: s === 'any' || s === 'project' ? s : undefined, target: t && /^ext-[0-9a-f]{16}$/.test(t) ? t : undefined };
}

/** Write the research scope into the hash (keeps the path and other parameters such as `site`). scope null removes it; push adds a history entry, so Back returns to the page before. */
export function setResearchScope(scope: 'project' | 'any' | null, target?: string, push = false): void {
  if (typeof window === 'undefined') return;
  const hash = window.location.hash || '#/dashboard';
  const q = hash.indexOf('?');
  const path = q >= 0 ? hash.slice(0, q) : hash;
  const params = hashQuery();
  if (scope) params.set('scope', scope);
  else params.delete('scope');
  if (scope === 'any' && target) params.set('target', target);
  else params.delete('target');
  const query = params.toString();
  const next = query ? `${path}?${query}` : path;
  if (next !== window.location.hash) window.history[push ? 'pushState' : 'replaceState'](null, '', next);
}
