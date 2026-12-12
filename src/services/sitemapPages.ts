import { api } from './api';
import type { PageMetricDaily, SubmittedPageItem } from '../types';

/* ----------------------------- API: /api/pages/sitemap ----------------------------- */

export interface SitemapFile {
  url: string;
  /** robots = robots.txt "Sitemap:" line, gsc = listed in Search Console, default = common location, index = child of a sitemap index. */
  source: 'robots' | 'gsc' | 'default' | 'index';
  status: number;
  kind: 'urlset' | 'index' | 'text' | 'not_sitemap' | 'error';
  /** <loc> entries in a urlset (before the host filter). */
  urls: number;
  /** Child sitemaps of an index. */
  sitemaps?: number;
  parent?: string;
  error?: string;
}

export interface SitemapCheckedLocation {
  url: string;
  source: SitemapFile['source'];
  status: number;
  result: string;
}

export interface SitemapUrl {
  url: string;
  lastmod?: string;
  /** The sitemap file that listed it. */
  sitemap: string;
}

export interface SitemapResult {
  /** ISO time of the last read; null when the sitemaps were never read for this project. */
  fetchedAt: string | null;
  host: string;
  origin?: string;
  sitemaps: SitemapFile[];
  checked: SitemapCheckedLocation[];
  urls: SitemapUrl[];
  truncated: boolean;
  errors: string[];
  gsc: { checked: boolean; property?: string; count?: number; error?: string };
  /** True when another refresh was already running; the cached copy is returned. */
  busy?: boolean;
}

const cache = new Map<string, SitemapResult>();
const sitemapListeners = new Set<(siteId: string) => void>();
/** Called whenever a project's sitemap copy arrives from the server. */
export const onSitemap = (l: (siteId: string) => void) => { sitemapListeners.add(l); return () => { sitemapListeners.delete(l); }; };
const keep = (siteId: string, r: SitemapResult) => { cache.set(siteId, r); sitemapListeners.forEach(l => l(siteId)); };

export const sitemapApi = {
  /** Cached copy for this browser session, if any. */
  peek: (siteId: string): SitemapResult | undefined => cache.get(siteId),
  /** The copy stored on the server (no fetching of the website). */
  async get(siteId: string): Promise<SitemapResult> {
    const r = await api<SitemapResult>(`pages/sitemap?site=${encodeURIComponent(siteId)}`);
    keep(siteId, r);
    return r;
  },
  /** Read the website's sitemaps again (takes up to about 30 seconds). */
  async refresh(siteId: string): Promise<SitemapResult> {
    const r = await api<SitemapResult>('pages/sitemap', { method: 'POST', body: { websiteId: siteId } });
    keep(siteId, r);
    return r;
  }
};

/** A stored copy older than this is read again when the screen opens. */
export const SITEMAP_MAX_AGE_MS = 24 * 3600 * 1000;

export const sitemapIsStale = (r: SitemapResult | undefined | null): boolean =>
  !r || !r.fetchedAt || Date.now() - new Date(r.fetchedAt).getTime() > SITEMAP_MAX_AGE_MS;

/* ----------------------------- URL normalising ----------------------------- */

const safeDecode = (s: string) => {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
};

/** "example.com" from "https://www.Example.com/path" or "example.com:8080" (port kept, www removed). */
export const hostKeyOf = (domainOrHost: string): string =>
  (domainOrHost || '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/^www\./, '');

/** Path without query and hash, decoded, without a trailing slash (except the root). */
export const normPath = (path: string): string => {
  let p = safeDecode((path || '').split(/[?#]/)[0] || '/');
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p;
};

/**
 * Join key for one page: "host/path" with the host lower case and without "www.", the path from normPath.
 * Paths without a host (GA4) use `fallbackHost`.
 */
export const pageKey = (urlOrPath: string, fallbackHost: string): string => {
  const m = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(urlOrPath || '');
  if (m) return hostKeyOf(m[1]) + normPath(m[2] || '/');
  return fallbackHost + normPath(urlOrPath);
};

/* ----------------------------- Joined page rows ----------------------------- */

export interface PageRow {
  key: string;
  /** URL opened by the link icon. */
  url: string;
  /** Path shown in the table. */
  path: string;
  inSitemap: boolean;
  inSearch: boolean;
  inGa4: boolean;
  lastmod?: string;
  sitemap?: string;
  /** Search Console pages merged into this row (several when they differ only by slash, www or query). */
  pages: SubmittedPageItem[];
  /** The Search Console page with the most clicks (used for the details dialog), else null. */
  page: SubmittedPageItem | null;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
  sessions: number;
  category: string;
  /** Lower-case text the search box matches against. */
  haystack: string;
}

export interface JoinInput {
  websiteId: string;
  domain: string;
  searchPages: SubmittedPageItem[];
  /** All stored GA4 rows (any project); filtered by websiteId here. */
  ga4Rows: PageMetricDaily[];
  sitemapUrls: SitemapUrl[];
  /** Paths removed from All Pages (storage hidden list). */
  hiddenPaths: string[];
}

export interface JoinedPages {
  /** Every page in any source, sitemap pages first. */
  all: PageRow[];
  /** Pages listed in the sitemap. */
  sitemap: PageRow[];
  byKey: Map<string, PageRow>;
}

/** Union of sitemap, Search Console and GA4 pages, joined by pageKey. Run once per data change (useMemo). */
export function joinPages(input: JoinInput): JoinedPages {
  const host = hostKeyOf(input.domain);
  const hidden = new Set(input.hiddenPaths.map(normPath));
  const byKey = new Map<string, PageRow>();
  const order: PageRow[] = [];
  const pathOf = (u: string) => {
    const m = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(u);
    return (m ? m[1] : u.split(/[?#]/)[0]) || '/';
  };
  const row = (key: string, url: string, path: string): PageRow => {
    let r = byKey.get(key);
    if (!r) {
      r = { key, url, path, inSitemap: false, inSearch: false, inGa4: false, pages: [], page: null, clicks: 0, impressions: 0, ctr: 0, position: 0, sessions: 0, category: 'General', haystack: '' };
      byKey.set(key, r);
      order.push(r);
    }
    return r;
  };

  for (const s of input.sitemapUrls) {
    const path = pathOf(s.url);
    if (hidden.has(normPath(path))) continue;
    const r = row(pageKey(s.url, host), s.url, path);
    if (!r.inSitemap) {
      r.inSitemap = true;
      r.lastmod = s.lastmod;
      r.sitemap = s.sitemap;
    }
  }

  const posAcc = new Map<PageRow, { w: number; i: number }>();
  for (const p of input.searchPages) {
    if (hidden.has(normPath(p.cleanPath || pathOf(p.pageUrl)))) continue;
    const r = row(pageKey(p.pageUrl || p.cleanPath, host), p.pageUrl, p.cleanPath || pathOf(p.pageUrl));
    r.inSearch = true;
    r.pages.push(p);
    if (!r.page || p.totalClicks > r.page.totalClicks) r.page = p;
    if (p.category && p.category !== 'General') r.category = p.category;
    r.clicks += p.totalClicks || 0;
    r.impressions += p.totalImpressions || 0;
    if (p.avgPosition > 0) {
      const a = posAcc.get(r) || { w: 0, i: 0 };
      const w = Math.max(1, p.totalImpressions || 0);
      a.w += p.avgPosition * w;
      a.i += w;
      posAcc.set(r, a);
    }
  }
  posAcc.forEach((a, r) => (r.position = Number((a.w / a.i).toFixed(1))));

  // GA4 organic sessions by landing page over the stored GA4 rows (the caller passes the SEO channel rows).
  let hasGa = false;
  for (const m of input.ga4Rows) {
    if (m.websiteId !== input.websiteId) continue;
    const raw = m.pagePath || m.cleanPath || '';
    if (!raw.startsWith('/')) continue; // "(not set)" and similar
    hasGa = true;
    const path = raw.split(/[?#]/)[0] || '/';
    if (hidden.has(normPath(path))) continue;
    const key = pageKey(path, host);
    const r = byKey.get(key) || row(key, m.fullUrl || `https://${host}${path}`, path);
    r.inGa4 = true;
    r.sessions += m.sessions || 0;
    if (r.category === 'General' && m.category && m.category !== 'General') r.category = m.category;
  }
  // Without stored GA4 rows keep the sessions the sync wrote onto the Search Console pages.
  if (!hasGa) {
    for (const r of order) if (r.pages.length) r.sessions = r.pages.reduce((s, p) => s + (p.totalSessions || 0), 0);
  }

  for (const r of order) {
    r.ctr = r.impressions > 0 ? Number(((r.clicks / r.impressions) * 100).toFixed(2)) : 0;
    r.haystack = (r.path + ' ' + r.url + ' ' + (r.page?.title || '') + ' ' + r.pages.flatMap(p => (p.topQueries || []).map(t => t.query)).join(' ')).toLowerCase();
  }

  // Sitemap pages first (in sitemap order), then search and GA4 pages.
  const sitemap = order.filter(r => r.inSitemap);
  const rest = order.filter(r => !r.inSitemap);
  return { all: sitemap.concat(rest), sitemap, byKey };
}

/** A SubmittedPageItem for rows that have no Search Console page (for the details dialog). */
export function rowAsPage(r: PageRow, websiteId: string): SubmittedPageItem {
  if (r.page) return { ...r.page, totalSessions: r.sessions };
  return {
    id: 'row:' + r.key,
    websiteId,
    pageUrl: r.url,
    cleanPath: r.path,
    title: r.path,
    category: r.category,
    indexStatus: 'unknown' as SubmittedPageItem['indexStatus'],
    indexStatusLabel: 'Not seen in search',
    lastCrawledAt: '',
    sitemapSubmitted: r.inSitemap,
    totalSessions: r.sessions,
    totalClicks: 0,
    totalImpressions: 0,
    avgPosition: 0,
    ctr: 0,
    isZeroTraffic: r.sessions === 0,
    isZeroImpressions: true,
    isTopPerformer: false,
    topQueries: []
  };
}

/* ----------------------------- Tab in the URL hash ----------------------------- */

export type PagesTab = 'sitemap' | 'all';

/** `#/all-pages?site=...&tab=all`: "all" or the default "sitemap". */
export const readPagesTab = (): PagesTab => {
  const h = window.location.hash || '';
  const q = h.indexOf('?');
  return new URLSearchParams(q >= 0 ? h.slice(q + 1) : '').get('tab') === 'all' ? 'all' : 'sitemap';
};

/** Write the tab into the hash without a history entry (keeps `site` and other parameters). */
export const writePagesTab = (tab: PagesTab): void => {
  const h = window.location.hash || '#/all-pages';
  const q = h.indexOf('?');
  const path = q >= 0 ? h.slice(0, q) : h;
  const params = new URLSearchParams(q >= 0 ? h.slice(q + 1) : '');
  if (tab === 'all') params.set('tab', 'all');
  else params.delete('tab');
  const s = params.toString();
  const next = s ? `${path}?${s}` : path;
  if (next !== h) window.history.replaceState(null, '', next);
};
