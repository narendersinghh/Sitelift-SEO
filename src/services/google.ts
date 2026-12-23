import { api } from './api';
import { today } from '../utils/dates';
import { storage } from './storage';
import { Website, GaConnection, GscConnection, PageMetricDaily, GscQueryMetricDaily, SubmittedPageItem, SyncJob, SearchExtras, AiReferralRow, SearchDaily, ExtraSearchType, RankSegmentRow, ChannelDailyRow, PageDailyRow } from '../types';

export interface GoogleStatus {
  mode: 'service_account' | 'oauth';
  serviceAccount: { email: string; projectId: string; savedAt: string | null } | null;
  oauth: { clientId: string; hasClientSecret: boolean; connected: boolean; email: string; connectedAt: string | null; redirectUri: string } & OAuthHealth;
  connected: boolean;
  identity: string;
  /** Projects that use their own Google account instead of the workspace connection. */
  projects?: Record<string, ProjectGoogleStatus>;
}

/** How long a Google sign-in lasts: Google reports an expiry only for limited sign-ins (apps in "Testing"). */
export interface OAuthHealth {
  /** When Google will end this sign-in, or null when it does not expire on a timer. */
  expiresAt?: string | null;
  /** False for sign-ins made before Sitelift recorded expiry (sign in again once to find out). */
  expiryChecked?: boolean;
  /** Set when Google refused the sign-in (expired or revoked). */
  needsReauth?: string | null;
}

export interface ProjectGoogleStatus {
  override: boolean;
  mode: 'service_account' | 'oauth' | null;
  identity: string;
  projectId?: string;
  connectedAt: string | null;
  oauthHealth?: OAuthHealth;
}

export interface GoogleApiError {
  message: string;
  actionUrl?: string | null;
  reason?: string | null;
  status?: number;
}

export interface GooglePropertiesResult {
  identity: string;
  gsc: { sites?: { siteUrl: string; permissionLevel: string }[]; error?: GoogleApiError };
  ga4: { properties?: { propertyId: string; displayName: string; account: string }[]; error?: GoogleApiError };
  suggested: { gscSiteUrl: string | null; ga4PropertyId: string | null };
}

let statusCache: GoogleStatus | null = null;

export const googleApi = {
  status: async (force = false) => {
    if (!statusCache || force) statusCache = await api<GoogleStatus>('google/status');
    return statusCache;
  },
  cachedStatus: () => statusCache,
  setMode: async (mode: GoogleStatus['mode']) => (statusCache = await api<GoogleStatus>('google/mode', { body: { mode } })),
  saveServiceAccount: async (json: string) => (statusCache = await api<GoogleStatus>('google/service-account', { body: { json } })),
  removeServiceAccount: async () => (statusCache = await api<GoogleStatus>('google/service-account', { method: 'DELETE', body: {} })),
  saveOAuthClient: async (clientId: string, clientSecret: string) => (statusCache = await api<GoogleStatus>('google/oauth/config', { body: { clientId, clientSecret } })),
  disconnectOAuth: async () => (statusCache = await api<GoogleStatus>('google/oauth', { method: 'DELETE', body: {} })),
  properties: (domain: string, websiteId?: string) =>
    api<GooglePropertiesResult>('google/properties?domain=' + encodeURIComponent(domain) + (websiteId ? '&websiteId=' + encodeURIComponent(websiteId) : '')),
  test: (type: 'gsc' | 'ga4', value: string, websiteId?: string) =>
    api<{ success: boolean; message: string; propertyId?: string } & GoogleApiError>('google/test', { body: type === 'gsc' ? { type, siteUrl: value, websiteId } : { type, propertyId: value, websiteId } }),
  /** Effective connection for one project: its own account if it has one, otherwise the workspace's. */
  forProject: (s: GoogleStatus | null, websiteId: string) => {
    const p = s?.projects?.[websiteId];
    if (p?.override) return { connected: true, own: true, mode: p.mode as GoogleStatus['mode'], identity: p.identity, health: p.oauthHealth };
    return { connected: !!s?.connected, own: false, mode: s?.mode || 'service_account', identity: s?.identity || '', health: s?.mode === 'oauth' ? (s.oauth as OAuthHealth) : undefined };
  },
  saveProjectKey: async (websiteId: string, json: string) => {
    await api<ProjectGoogleStatus>(`google/site/${encodeURIComponent(websiteId)}/service-account`, { body: { json } });
    return googleApi.status(true);
  },
  removeProjectConnection: async (websiteId: string) => {
    await api<ProjectGoogleStatus>(`google/site/${encodeURIComponent(websiteId)}`, { method: 'DELETE', body: {} });
    return googleApi.status(true);
  },
  projectOAuthUrl: (websiteId: string) => `api/google/site/${encodeURIComponent(websiteId)}/oauth-start`,
  /** One page's Search Console totals and query rows for two periods, read live. */
  pageQueries: (websiteId: string, siteUrl: string, page: string, cur: [string, string], prev: [string, string]) =>
    api<{ error?: GoogleApiError; cur?: PageQuerySide; prev?: PageQuerySide }>('google/page-queries', { body: { websiteId, siteUrl, page, cur, prev } })
};

export interface PageQuerySide { clicks: number; impressions: number; position: number | null; queries: [string, number, number, number][]; truncated: boolean }

/** Open the Google consent screen in a popup; resolves when the popup reports back. */
export function startGoogleOAuthPopup(url = 'api/google/oauth/start'): Promise<{ ok: boolean; message: string }> {
  return new Promise(resolve => {
    const w = 520;
    const h = 640;
    const left = window.screenX + (window.outerWidth - w) / 2;
    const top = window.screenY + (window.outerHeight - h) / 2;
    const popup = window.open(url, 'sitelift-google', `width=${w},height=${h},left=${left},top=${top}`);
    if (!popup) {
      window.location.href = url;
      return;
    }
    let done = false;
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || ev.data?.type !== 'SITELIFT_GOOGLE_OAUTH') return;
      done = true;
      cleanup();
      resolve({ ok: !!ev.data.ok, message: ev.data.message || '' });
    };
    const timer = setInterval(() => {
      if (popup.closed && !done) {
        cleanup();
        resolve({ ok: false, message: '' });
      }
    }, 700);
    const cleanup = () => {
      clearInterval(timer);
      window.removeEventListener('message', onMsg);
    };
    window.addEventListener('message', onMsg);
  });
}

/** Clean a GA4 property value: accepts 123, properties/123 or a GA4 URL. */
export function cleanPropertyId(v: string): string {
  const s = (v || '').trim();
  const m = s.match(/\/p(\d+)/i) || s.match(/properties\/(\d+)/i);
  if (m) return m[1];
  return s.replace(/^properties\//i, '').replace(/[#\s]/g, '');
}

const pathOf = (url: string) => {
  try {
    return new URL(url).pathname || '/';
  } catch {
    return url.replace(/^https?:\/\/[^/]+/, '') || '/';
  }
};

/**
 * Brand-term fallback when none are configured: the domain's root label
 * ("www.digitalnil.com" -> "digitalnil"), plus variants with hyphens removed / as spaces.
 * Labels shorter than 3 characters are ignored.
 */
export const brandTermsFromDomain = (domain: string): string[] => {
  const host = (domain || '')
    .trim()
    .toLowerCase()
    .replace(/^sc-domain:/, '')
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#:].*$/, '')
    .replace(/^www\./, '');
  const labels = host.split('.').filter(Boolean);
  if (!labels.length) return [];
  let root = labels[0];
  if (labels.length >= 2) {
    const sld = labels[labels.length - 2];
    const tld = labels[labels.length - 1];
    const multiPartSuffix = labels.length >= 3 && tld.length === 2 && ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu', 'ltd', 'plc', 'gen', 'firm', 'ind'].includes(sld);
    root = multiPartSuffix ? labels[labels.length - 3] : sld;
  }
  const variants = [root, root.replace(/[-_\s]+/g, ''), root.replace(/[-_]+/g, ' ')];
  return Array.from(new Set(variants.map(v => v.trim()).filter(v => v.replace(/\s/g, '').length >= 3)));
};

/** Search Console statuses we cannot know without URL Inspection. Not in the PageIndexStatus union yet. */
type UnknownableSubmittedPage = Omit<SubmittedPageItem, 'indexStatus' | 'sitemapSubmitted' | 'mobileUsability' | 'coreWebVitals'> & {
  indexStatus: SubmittedPageItem['indexStatus'] | 'unknown';
  sitemapSubmitted?: boolean;
  mobileUsability?: SubmittedPageItem['mobileUsability'];
  coreWebVitals?: SubmittedPageItem['coreWebVitals'];
};

const titleFromPath = (path: string) => {
  const slug = path.replace(/^\/|\/$/g, '').replace(/\//g, ' › ').replace(/[-_]/g, ' ');
  return slug ? slug.replace(/\b\w/g, l => l.toUpperCase()) : 'Homepage';
};

export interface SyncResult {
  ok: boolean;
  gscRows: number;
  ga4Rows: number;
  pages: number;
  errors: GoogleApiError[];
  summary: string;
}

/**
 * Fetch live GA4 + Search Console data for a website and store it.
 * Only sources with a saved property are synced.
 */
/** Sync GA4 + Search Console for a project (its stored data is downloaded first if it is not open). */
export function syncWebsiteGoogleData(website: Website, days?: number): Promise<SyncResult> {
  return storage.withSite(website.id, () => syncGoogleData(website, days));
}

/** History fetched the first time a property is synced, so "last 90 days vs previous 90 days" works at once (as CG_FIRST_DAYS on the server). */
const FIRST_DAYS = 180;
/** Most rows kept per project and collection: the oldest days go first. */
const MAX_SITE_ROWS = 160000;
const MAX_PAGE_DAILY = 200000;

/** Stored rows from before the fetched window (the newest days that fit), then the fetched ones. */
const keepOlder = <T extends { date: string }>(stored: T[], fresh: T[], from: string): T[] => {
  const perDay = new Map<string, number>();
  for (const r of stored) if (r.date < from) perDay.set(r.date, (perDay.get(r.date) || 0) + 1);
  let room = MAX_SITE_ROWS - fresh.length;
  let cut = '9';
  for (const [d, n] of Array.from(perDay).sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
    if ((room -= n) < 0) break;
    cut = d;
  }
  return cut === '9' ? fresh : [...stored.filter(r => r.date < from && r.date >= cut), ...fresh];
};
const firstDay = (rows: { date: string }[], from: string) => rows.reduce((d, r) => (r.date < d ? r.date : d), from);
const addDay = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** Clicks per page and day: older stored days are kept when they connect to the fetched ones. */
const keepOlderPageDaily = (stored: SearchExtras['pageDaily'], rows: PageDailyRow[], from: string, to: string): SearchExtras['pageDaily'] => {
  if (!stored?.rows || stored.from >= from || stored.to < addDay(from, -1)) return { from, to, rows };
  const perDay = new Map<string, number>();
  for (const r of stored.rows) if (r[0] < from) perDay.set(r[0], (perDay.get(r[0]) || 0) + 1);
  let room = MAX_PAGE_DAILY - rows.length;
  let cut = stored.from;
  for (const [d, n] of Array.from(perDay).sort((a, b) => (a[0] < b[0] ? 1 : -1))) {
    if ((room -= n) < 0) {
      cut = addDay(d, 1);
      break;
    }
  }
  return { from: cut < from ? cut : from, to, rows: [...rows, ...stored.rows.filter(r => r[0] < from && r[0] >= cut)] };
};
/** Row ids by day, so kept and fetched rows never share one. */
const dayIds = (prefix: string) => {
  const n = new Map<string, number>();
  return (date: string) => {
    const i = (n.get(date) ?? -1) + 1;
    n.set(date, i);
    return `${prefix}-${date}-${i}`;
  };
};

async function syncGoogleData(website: Website, asked?: number): Promise<SyncResult> {
  const gaConn = storage.getGaConnections()[website.id];
  const gscConn = storage.getGscConnections()[website.id];
  const siteUrl = gscConn?.siteUrl || website.gscSiteUrl || '';
  const propertyId = cleanPropertyId(gaConn?.propertyId || website.gaPropertyId || '');
  const result: SyncResult = { ok: false, gscRows: 0, ga4Rows: 0, pages: 0, errors: [], summary: '' };
  if (!siteUrl && !propertyId) {
    result.errors.push({ message: 'Choose a Search Console property and/or GA4 property for this website first.' });
    result.summary = result.errors[0].message;
    return result;
  }

  const startedAt = new Date().toISOString();
  const isNew = (source: string, c?: { dataSource?: string; dataFrom?: string }) => !!source && (!c?.dataFrom || c.dataSource !== source);
  let days = asked ?? (isNew(siteUrl, gscConn) || isNew(propertyId, gaConn) ? FIRST_DAYS : 90);
  let data: any;
  const load = () => api('google/fetch', { body: { siteUrl, propertyId, days, websiteId: website.id }, noReport: days > 90 });
  try {
    data = await load().catch(e => {
      if (days <= 90 || e?.status === 401) throw e;
      return null;
    });
    if (days > 90 && (!data || data.gsc?.error || data.ga4?.error)) {
      days = 90; // the long first import did not work: the usual period is better than nothing
      data = await load();
    }
  } catch (e: any) {
    result.errors.push({ message: e?.message || 'Could not reach Google.' });
    result.summary = result.errors[0].message;
    return result;
  }
  const configuredBrand = (website.brandTerms || []).map(b => b.trim().toLowerCase()).filter(Boolean);
  const brand = configuredBrand.length ? configuredBrand : brandTermsFromDomain(website.domain || siteUrl);
  const now = new Date().toISOString();

  // ---- Search Console ----
  if (siteUrl && data.gsc) {
    if (data.gsc.error) {
      result.errors.push({ ...data.gsc.error, message: 'Search Console: ' + data.gsc.error.message });
      storage.saveGscConnection({ ...(gscConn || { websiteId: website.id, siteUrl }), status: 'error', lastError: data.gsc.error.message, lastSyncStatus: 'failed' } as GscConnection);
    } else {
      const rows: any[] = data.gsc.rows || [];
      const from: string = data.gsc.from || data.startDate;
      const nextId = dayIds(`gsc-${website.id}`);
      const list: GscQueryMetricDaily[] = rows.map(r => {
        const [date, query, page, clicks, impressions, ctr, position] = r;
        const q = String(query);
        return {
          id: nextId(date),
          websiteId: website.id,
          date,
          query: q,
          pageUrl: page,
          cleanPath: pathOf(page),
          category: 'General',
          country: 'global',
          device: 'desktop',
          clicks,
          impressions,
          ctr: Number((ctr * 100).toFixed(2)),
          position,
          isBranded: brand.some(b => q.toLowerCase().includes(b))
        };
      });
      const all = gscConn?.dataSource && gscConn.dataSource !== siteUrl ? list : keepOlder(storage.getGscQueries(website.id), list, from);
      storage.saveGscQueries(website.id, all);
      result.gscRows = list.length;

      const byPage = new Map<string, GscQueryMetricDaily[]>();
      const pagesFrom: string = data.gsc.pagesFrom || from; // the page list describes its own period
      list.forEach(q => {
        if (q.date < pagesFrom) return;
        const arr = byPage.get(q.pageUrl);
        if (arr) arr.push(q);
        else byPage.set(q.pageUrl, [q]);
      });
      const pages: UnknownableSubmittedPage[] = (data.gsc.pages || []).map((p: any[], i: number): UnknownableSubmittedPage => {
        const [url, clicks, impressions, ctr, position] = p;
        const path = pathOf(url);
        // Position is impression-weighted across days.
        const qAgg = new Map<string, { query: string; clicks: number; impressions: number; posW: number; posI: number; isBranded: boolean }>();
        (byPage.get(url) || []).forEach(q => {
          const a = qAgg.get(q.query) || { query: q.query, clicks: 0, impressions: 0, posW: 0, posI: 0, isBranded: q.isBranded };
          a.clicks += q.clicks;
          a.impressions += q.impressions;
          if (q.position > 0) {
            const imp = Math.max(1, q.impressions);
            a.posW += q.position * imp;
            a.posI += imp;
          }
          qAgg.set(q.query, a);
        });
        const topQueries = Array.from(qAgg.values())
          .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
          .slice(0, 10)
          .map(a => ({ query: a.query, clicks: a.clicks, impressions: a.impressions, ctr: a.impressions ? Number(((a.clicks / a.impressions) * 100).toFixed(1)) : 0, position: a.posI ? Number((a.posW / a.posI).toFixed(1)) : 0, isBranded: a.isBranded }));
        return {
          id: `page-${website.id}-${i}`,
          websiteId: website.id,
          pageUrl: url,
          cleanPath: path,
          title: titleFromPath(path),
          category: 'General',
          // Having impressions proves the page was indexed in the period; otherwise we do not know.
          indexStatus: impressions > 0 ? 'indexed' : 'unknown',
          indexStatusLabel: impressions > 0 ? 'Seen in search (has impressions)' : 'Index status not checked',
          lastCrawledAt: '',
          sitemapSubmitted: undefined, // not checked
          totalSessions: 0,
          totalClicks: clicks,
          totalImpressions: impressions,
          avgPosition: position,
          ctr: Number((ctr * 100).toFixed(2)),
          isZeroTraffic: clicks === 0,
          isZeroImpressions: impressions === 0,
          isTopPerformer: clicks > 50,
          topQueries,
          mobileUsability: undefined, // not checked
          coreWebVitals: undefined // not checked
        };
      });
      // Cast: PageIndexStatus has no 'unknown' and the check fields are not optional in types.ts yet.
      // No page list: only that request failed, so the stored list stays.
      if (data.gsc.pages) storage.saveSubmittedPages(website.id, pages as unknown as SubmittedPageItem[]);
      else if (data.gsc.pagesError) result.errors.push({ ...data.gsc.pagesError, message: 'Search Console page list: ' + data.gsc.pagesError.message });
      result.pages = pages.length;
      storage.saveGscConnection({
        ...(gscConn || { websiteId: website.id, siteUrl, createdAt: now }),
        siteUrl,
        status: 'connected',
        lastError: undefined,
        lastSyncedAt: now,
        lastSyncAt: now,
        lastSyncStatus: 'success',
        autoSyncEnabled: true,
        dataSource: siteUrl,
        dataFrom: firstDay(all, from)
      } as GscConnection);
      addJob(website.id, 'gsc_daily_sync', startedAt, list.length);
    }
  }

  // ---- GA4 ----
  if (propertyId && data.ga4) {
    if (data.ga4.error) {
      result.errors.push({ ...data.ga4.error, message: 'GA4: ' + data.ga4.error.message });
      storage.saveGaConnection({ ...(gaConn || { websiteId: website.id, propertyId }), status: 'error', lastError: data.ga4.error.message, lastSyncStatus: 'failed' } as GaConnection);
    } else {
      const host = website.domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const rows: any[] = data.ga4.rows || [];
      const from: string = data.ga4.from || data.startDate;
      const nextId = dayIds(`ga4-${website.id}`);
      const list: PageMetricDaily[] = rows.map(r => {
        const [date, path, channel, sessions, users, engaged, engRate, keyEvents] = r;
        const ch = String(channel || 'Unassigned');
        return {
          id: nextId(date),
          websiteId: website.id,
          date,
          pagePath: path,
          fullUrl: `https://${host}${path}`,
          hostname: host,
          cleanPath: String(path).split('?')[0],
          category: 'General',
          source: ch === 'Organic Search' ? 'google' : ch.toLowerCase(),
          medium: ch === 'Organic Search' ? 'organic' : ch.toLowerCase(),
          channelGroup: ch,
          country: 'global',
          device: 'desktop',
          sessions,
          users,
          engagedSessions: engaged,
          engagementRate: engRate,
          conversions: keyEvents
        };
      });
      const all = gaConn?.dataSource && gaConn.dataSource !== propertyId ? list : keepOlder(storage.getPageMetrics(website.id), list, from);
      storage.savePageMetrics(website.id, all);
      result.ga4Rows = list.length;
      const sessionMap: Record<string, number> = {};
      const sumFrom: string = data.gsc?.pagesFrom || addDay(data.endDate, -89);
      list.forEach(m => m.date >= sumFrom && (sessionMap[m.cleanPath] = (sessionMap[m.cleanPath] || 0) + m.sessions));
      const current = storage.getSubmittedPages(website.id);
      if (current.length) {
        storage.saveSubmittedPages(
          website.id,
          current.map(p => {
            const s = sessionMap[p.cleanPath] ?? 0;
            return { ...p, totalSessions: s, isZeroTraffic: s === 0 && p.totalClicks === 0 };
          })
        );
      }
      storage.saveGaConnection({
        ...(gaConn || { websiteId: website.id, propertyId, createdAt: now }),
        propertyId,
        status: 'connected',
        lastError: undefined,
        lastSyncedAt: now,
        lastSyncAt: now,
        lastSyncStatus: 'success',
        autoSyncEnabled: true,
        dataSource: propertyId,
        dataFrom: firstDay(all, from)
      } as GaConnection);
      addJob(website.id, 'ga4_daily_sync', startedAt, list.length);
    }
  }

  result.errors.forEach(err => addJob(website.id, err.message.startsWith('GA4') ? 'ga4_daily_sync' : 'gsc_daily_sync', startedAt, 0, err.message));
  result.ok = result.errors.length === 0;

  // AI & search visibility extras: best effort, never fails the main sync.
  try {
    await syncSearchExtras(website, days);
  } catch {
    /* ignored: shown on the AI & search visibility view on its next sync */
  }
  const parts: string[] = [];
  if (siteUrl && !result.errors.some(e => e.message.startsWith('Search Console'))) parts.push(`${result.pages} pages and ${result.gscRows.toLocaleString()} Search Console rows`);
  if (propertyId && !result.errors.some(e => e.message.startsWith('GA4'))) parts.push(`${result.ga4Rows.toLocaleString()} GA4 rows`);
  result.summary = parts.length ? `Imported ${parts.join(' and ')} (last ${days} days).` : '';
  if (result.errors.length) result.summary = (result.summary ? result.summary + ' ' : '') + result.errors.map(e => e.message).join(' ');
  return result;
}

const EXTRA_TYPES: ExtraSearchType[] = ['discover', 'googleNews', 'news', 'image', 'video', 'webMultimodal'];
const MAX_AI_REFERRAL_ROWS = 20000;

/** Keep stored rows dated before the fetched window, replace everything inside it. */
const mergeByDate = <T extends { date: string }>(stored: T[] | undefined, fresh: T[], from: string, to: string): T[] =>
  [...(stored || []).filter(r => r.date < from || r.date > to), ...fresh].sort((a, b) => a.date.localeCompare(b.date));

const dailyRows = (rows: any[]): SearchDaily[] =>
  (rows || []).map(([date, clicks, impressions, position]) => {
    const d: SearchDaily = { date: String(date), clicks: Number(clicks) || 0, impressions: Number(impressions) || 0 };
    if (position !== null && position !== undefined && Number(position) > 0) d.position = Number(position);
    return d;
  });

/**
 * Fetch AI assistant referrals (GA4), extra Search Console search types and the branded split,
 * and merge them into the stored SearchExtras (older history is kept; the fetched window is replaced).
 * The user-imported aiOverview is never touched.
 */
export function syncSearchExtras(website: Website, days = 90): Promise<{ ok: boolean; errors: string[] }> {
  return storage.withSite(website.id, () => syncExtras(website, days));
}

async function syncExtras(website: Website, days: number): Promise<{ ok: boolean; errors: string[] }> {
  const gaConn = storage.getGaConnections()[website.id];
  const gscConn = storage.getGscConnections()[website.id];
  const siteUrl = gscConn?.siteUrl || website.gscSiteUrl || '';
  const propertyId = cleanPropertyId(gaConn?.propertyId || website.gaPropertyId || '');
  if (!siteUrl && !propertyId) return { ok: false, errors: ['Choose a Search Console property and/or GA4 property for this website first.'] };

  let data: any;
  try {
    // Tracked keywords: Search Console splits these by country, device and page so rank estimates match each keyword's market.
    const keywords = siteUrl ? Array.from(new Set(storage.getKeywords(website.id).filter(k => k.status === 'active').map(k => k.keyword.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean))).slice(0, 1000) : [];
    data = await api('google/extras', { body: { websiteId: website.id, siteUrl, propertyId, days, keywords } });
  } catch (e: any) {
    return { ok: false, errors: [e?.message || 'Could not reach Google.'] };
  }
  const from: string = data.startDate;
  const to: string = data.endDate;
  // History of another Search Console or GA4 property does not belong to this one.
  const stored = storage.getSearchExtras(website.id);
  const gone: Partial<SearchExtras> = {
    ...(stored?.gscSource !== undefined && stored.gscSource !== siteUrl ? { searchTypes: undefined, branded: undefined, rankSegments: undefined, webDaily: undefined, pageDaily: undefined, startDate: undefined } : {}),
    ...(stored?.gaSource !== undefined && stored.gaSource !== propertyId ? { aiReferrals: undefined, channelDaily: undefined, startDate: undefined } : {})
  };
  const prev = stored && { ...stored, ...gone };
  const errors: string[] = [];
  const patch: Partial<SearchExtras> = { ...gone, syncedAt: new Date().toISOString(), gscSource: siteUrl, gaSource: propertyId };

  // ---- GA4 AI assistant referrals ----
  if (propertyId && data.aiReferrals) {
    if (data.aiReferrals.error) {
      patch.aiReferralsError = data.aiReferrals.error.message || 'GA4 request failed.';
      errors.push('AI referrals (GA4): ' + patch.aiReferralsError);
    } else {
      const fresh: AiReferralRow[] = (data.aiReferrals.rows || []).map((r: any[]) => ({
        date: String(r[0]),
        source: String(r[1] || '(not set)'),
        landingPage: String(r[2] || '/'),
        sessions: Number(r[3]) || 0,
        engagedSessions: Number(r[4]) || 0,
        keyEvents: Number(r[5]) || 0
      }));
      const merged = mergeByDate(prev?.aiReferrals, fresh, from, to);
      patch.aiReferrals = merged.length > MAX_AI_REFERRAL_ROWS ? merged.slice(merged.length - MAX_AI_REFERRAL_ROWS) : merged;
      patch.aiReferralsError = undefined;
    }
  }

  // ---- Search Console: extra search types + branded split ----
  if (siteUrl && data.searchTypes) {
    const types: Partial<Record<ExtraSearchType, SearchDaily[]>> = { ...(prev?.searchTypes || {}) };
    EXTRA_TYPES.forEach(t => {
      const rows = data.searchTypes[t];
      if (Array.isArray(rows)) types[t] = mergeByDate(prev?.searchTypes?.[t], dailyRows(rows), from, to);
    });
    patch.searchTypes = types;
    const typeErrors: any[] = data.searchTypesErrors || [];
    if (typeErrors.length) {
      const msgs = Array.from(new Set(typeErrors.map(e => e.message || 'Search Console request failed.')));
      patch.searchTypesError = msgs.join(' ');
      errors.push('Search types (Search Console): ' + patch.searchTypesError);
    } else {
      patch.searchTypesError = undefined;
    }
  }
  if (siteUrl && data.branded) {
    if (data.branded.error) {
      patch.brandedError = data.branded.error.message || 'Search Console request failed.';
      errors.push('Branded split (Search Console): ' + patch.brandedError);
    } else {
      const rows: any[] = data.branded.rows || [];
      const pick = (cls: string) => dailyRows(rows.filter(r => r[1] === cls).map(r => [r[0], r[2], r[3], r[4]]));
      const eligible = !!data.branded.eligible;
      patch.branded = eligible
        ? {
            eligible: true,
            branded: mergeByDate(prev?.branded?.branded, pick('BRANDED'), from, to),
            nonBranded: mergeByDate(prev?.branded?.nonBranded, pick('NON_BRANDED'), from, to)
          }
        : { eligible: false, branded: prev?.branded?.branded || [], nonBranded: prev?.branded?.nonBranded || [] };
      patch.brandedError = undefined;
    }
  }

  if (siteUrl && data.rankSegments) {
    if (data.rankSegments.error) {
      patch.rankSegmentsError = data.rankSegments.error.message || 'Search Console request failed.';
      errors.push('Rank estimates by country and device (Search Console): ' + patch.rankSegmentsError);
    } else {
      const rows: RankSegmentRow[] = (data.rankSegments.rows || []).map((r: any[]) => [String(r[0]), String(r[1]), String(r[2]), String(r[3]), Number(r[4]) || 0, Number(r[5]) || 0, Number(r[6]) || 0]);
      patch.rankSegments = { startDate: data.rankSegments.startDate, endDate: data.rankSegments.endDate, fetchedAt: new Date().toISOString(), rows };
      patch.rankSegmentsError = undefined;
    }
  }

  // ---- Exact totals (used for headline numbers) ----
  if (siteUrl && data.webDaily) {
    if (data.webDaily.error) {
      patch.webDailyError = data.webDaily.error.message || 'Search Console request failed.';
      errors.push('Daily totals (Search Console): ' + patch.webDailyError);
    } else {
      patch.webDaily = mergeByDate(prev?.webDaily, dailyRows(data.webDaily.rows), from, to);
      patch.webDailyError = undefined;
    }
  }
  if (siteUrl && data.pageDaily) {
    if (data.pageDaily.error) {
      patch.pageDailyError = data.pageDaily.error.message || 'Search Console request failed.';
      errors.push('Clicks per page (Search Console): ' + patch.pageDailyError);
    } else {
      const rows: PageDailyRow[] = (data.pageDaily.rows || []).map((r: any[]) => [String(r[0]), String(r[1]), Number(r[2]) || 0, Number(r[3]) || 0, r[4] === null || r[4] === undefined ? null : Number(r[4])]);
      patch.pageDaily = keepOlderPageDaily(prev?.pageDaily, rows, data.pageDaily.from || from, to);
      patch.pageDailyError = undefined;
    }
  }
  if (propertyId && data.channelDaily) {
    if (data.channelDaily.error) {
      patch.channelDailyError = data.channelDaily.error.message || 'GA4 request failed.';
      errors.push('Daily totals (GA4): ' + patch.channelDailyError);
    } else {
      const fresh: ChannelDailyRow[] = (data.channelDaily.rows || []).map((r: any[]) => ({ date: String(r[0]), channel: String(r[1] || 'Unassigned'), sessions: Number(r[2]) || 0, users: Number(r[3]) || 0, engagedSessions: Number(r[4]) || 0, keyEvents: Number(r[5]) || 0 }));
      patch.channelDaily = mergeByDate(prev?.channelDaily, fresh, from, to);
      patch.channelDailyError = undefined;
    }
  }

  // Coverage: earliest kept row, latest fetched day.
  const firsts = [
    patch.aiReferrals ?? prev?.aiReferrals,
    ...Object.values(patch.searchTypes ?? prev?.searchTypes ?? {}),
    (patch.branded ?? prev?.branded)?.branded,
    (patch.branded ?? prev?.branded)?.nonBranded
  ]
    .map(list => list?.[0]?.date)
    .filter((d): d is string => !!d);
  const earliest = [from, prev?.startDate, ...firsts].filter((d): d is string => !!d).sort()[0];
  patch.startDate = earliest;
  patch.endDate = prev?.endDate && prev.endDate > to ? prev.endDate : to;

  storage.saveSearchExtras(website.id, patch);
  return { ok: errors.length === 0, errors };
}

function addJob(websiteId: string, jobType: SyncJob['jobType'], startedAt: string, records: number, error?: string) {
  storage.addSyncJob({
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    websiteId,
    jobType,
    status: error ? 'failed' : 'completed',
    startedAt,
    endedAt: new Date().toISOString(),
    lastSyncedDate: today(),
    attempts: 1,
    recordsProcessed: records,
    errorMessage: error
  });
}
