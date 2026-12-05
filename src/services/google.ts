import { api } from './api';
import { storage } from './storage';
import { Website, GaConnection, GscConnection, PageMetricDaily, GscQueryMetricDaily, SubmittedPageItem, SyncJob } from '../types';

export interface GoogleStatus {
  mode: 'service_account' | 'oauth';
  serviceAccount: { email: string; projectId: string; savedAt: string | null } | null;
  oauth: { clientId: string; hasClientSecret: boolean; connected: boolean; email: string; connectedAt: string | null; redirectUri: string };
  connected: boolean;
  identity: string;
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
  properties: (domain: string) => api<GooglePropertiesResult>('google/properties?domain=' + encodeURIComponent(domain)),
  test: (type: 'gsc' | 'ga4', value: string) =>
    api<{ success: boolean; message: string; propertyId?: string } & GoogleApiError>('google/test', { body: type === 'gsc' ? { type, siteUrl: value } : { type, propertyId: value } })
};

/** Open the Google consent screen in a popup; resolves when the popup reports back. */
export function startGoogleOAuthPopup(): Promise<{ ok: boolean; message: string }> {
  return new Promise(resolve => {
    const w = 520;
    const h = 640;
    const left = window.screenX + (window.outerWidth - w) / 2;
    const top = window.screenY + (window.outerHeight - h) / 2;
    const popup = window.open('api/google/oauth/start', 'sitelift-google', `width=${w},height=${h},left=${left},top=${top}`);
    if (!popup) {
      window.location.href = 'api/google/oauth/start';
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
export async function syncWebsiteGoogleData(website: Website, days = 90): Promise<SyncResult> {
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
  let data: any;
  try {
    data = await api('google/fetch', { body: { siteUrl, propertyId, days } });
  } catch (e: any) {
    result.errors.push({ message: e?.message || 'Could not reach Google.' });
    result.summary = result.errors[0].message;
    return result;
  }
  const brand = (website.brandTerms && website.brandTerms.length ? website.brandTerms : [website.name.split(' ')[0]]).map(b => b.toLowerCase()).filter(Boolean);
  const now = new Date().toISOString();

  // ---- Search Console ----
  if (siteUrl && data.gsc) {
    if (data.gsc.error) {
      result.errors.push({ ...data.gsc.error, message: 'Search Console: ' + data.gsc.error.message });
      storage.saveGscConnection({ ...(gscConn || { websiteId: website.id, siteUrl }), status: 'error', lastError: data.gsc.error.message, lastSyncStatus: 'failed' } as GscConnection);
    } else {
      const rows: any[] = data.gsc.rows || [];
      const list: GscQueryMetricDaily[] = rows.map((r, i) => {
        const [date, query, page, clicks, impressions, ctr, position] = r;
        const q = String(query);
        return {
          id: `gsc-${website.id}-${i}`,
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
      storage.saveGscQueries(website.id, list);
      result.gscRows = list.length;

      const byPage = new Map<string, GscQueryMetricDaily[]>();
      list.forEach(q => {
        const arr = byPage.get(q.pageUrl);
        if (arr) arr.push(q);
        else byPage.set(q.pageUrl, [q]);
      });
      const pages: SubmittedPageItem[] = (data.gsc.pages || []).map((p: any[], i: number) => {
        const [url, clicks, impressions, ctr, position] = p;
        const path = pathOf(url);
        const qAgg = new Map<string, { query: string; clicks: number; impressions: number; posSum: number; n: number; isBranded: boolean }>();
        (byPage.get(url) || []).forEach(q => {
          const a = qAgg.get(q.query) || { query: q.query, clicks: 0, impressions: 0, posSum: 0, n: 0, isBranded: q.isBranded };
          a.clicks += q.clicks;
          a.impressions += q.impressions;
          a.posSum += q.position;
          a.n++;
          qAgg.set(q.query, a);
        });
        const topQueries = Array.from(qAgg.values())
          .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
          .slice(0, 10)
          .map(a => ({ query: a.query, clicks: a.clicks, impressions: a.impressions, ctr: a.impressions ? Number(((a.clicks / a.impressions) * 100).toFixed(1)) : 0, position: Number((a.posSum / a.n).toFixed(1)), isBranded: a.isBranded }));
        return {
          id: `page-${website.id}-${i}`,
          websiteId: website.id,
          pageUrl: url,
          cleanPath: path,
          title: titleFromPath(path),
          category: 'General',
          indexStatus: 'indexed',
          indexStatusLabel: impressions > 0 ? 'Indexed (has impressions)' : 'Indexed',
          lastCrawledAt: '',
          sitemapSubmitted: true,
          totalSessions: 0,
          totalClicks: clicks,
          totalImpressions: impressions,
          avgPosition: position,
          ctr: Number((ctr * 100).toFixed(2)),
          isZeroTraffic: clicks === 0,
          isZeroImpressions: impressions === 0,
          isTopPerformer: clicks > 50,
          topQueries,
          mobileUsability: 'good',
          coreWebVitals: 'good'
        } as SubmittedPageItem;
      });
      storage.saveSubmittedPages(website.id, pages);
      result.pages = pages.length;
      storage.saveGscConnection({
        ...(gscConn || { websiteId: website.id, siteUrl, createdAt: now }),
        siteUrl,
        status: 'connected',
        lastError: undefined,
        lastSyncedAt: now,
        lastSyncAt: now,
        lastSyncStatus: 'success',
        autoSyncEnabled: true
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
      const list: PageMetricDaily[] = rows.map((r, i) => {
        const [date, path, channel, sessions, users, engaged, engRate, keyEvents] = r;
        const ch = String(channel || 'Unassigned');
        return {
          id: `ga4-${website.id}-${i}`,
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
      storage.savePageMetrics(website.id, list);
      result.ga4Rows = list.length;
      const sessionMap: Record<string, number> = {};
      list.forEach(m => (sessionMap[m.cleanPath] = (sessionMap[m.cleanPath] || 0) + m.sessions));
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
        autoSyncEnabled: true
      } as GaConnection);
      addJob(website.id, 'ga4_daily_sync', startedAt, list.length);
    }
  }

  result.errors.forEach(err => addJob(website.id, err.message.startsWith('GA4') ? 'ga4_daily_sync' : 'gsc_daily_sync', startedAt, 0, err.message));
  result.ok = result.errors.length === 0;
  const parts: string[] = [];
  if (siteUrl && !result.errors.some(e => e.message.startsWith('Search Console'))) parts.push(`${result.pages} pages and ${result.gscRows.toLocaleString()} Search Console rows`);
  if (propertyId && !result.errors.some(e => e.message.startsWith('GA4'))) parts.push(`${result.ga4Rows.toLocaleString()} GA4 rows`);
  result.summary = parts.length ? `Imported ${parts.join(' and ')} (last ${days} days).` : '';
  if (result.errors.length) result.summary = (result.summary ? result.summary + ' ' : '') + result.errors.map(e => e.message).join(' ');
  return result;
}

function addJob(websiteId: string, jobType: SyncJob['jobType'], startedAt: string, records: number, error?: string) {
  storage.addSyncJob({
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    websiteId,
    jobType,
    status: error ? 'failed' : 'completed',
    startedAt,
    endedAt: new Date().toISOString(),
    lastSyncedDate: new Date().toISOString().slice(0, 10),
    attempts: 1,
    recordsProcessed: records,
    errorMessage: error
  });
}
