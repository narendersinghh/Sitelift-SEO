// Market analysis: API client, data loading (server Search Console tables or the browser's synced rows)
// and the optional read of competitor data.

import { api } from './api';
import { storage } from './storage';
import { localDataset } from './marketEngine';
import type { Website } from '../types';
import type {
  BriefStore,
  DayPoint,
  DemandRun,
  KwVolStore,
  SeedDraft,
  ExpandJobPublic,
  IdeasStore,
  MarketGscData,
  MarketServerState,
  MarketSettings,
  MarketSnapshotMeta,
  MarketSnapshotSummary,
  QueryWindow,
  TopicAiItem,
  TopicsAiStore,
  VolumesStore
} from '../types/market';

const base = (siteId: string) => `market/${encodeURIComponent(siteId)}`;

export const getMarketState = (siteId: string) => api<MarketServerState>(`${base(siteId)}/state`);

type RawDay = [string, number, number, number | null];
type RawRow = [string, number, number, number | null];
interface RawWindow {
  start: string;
  end: string;
  truncated: boolean;
  rows: RawRow[];
}

/** Server JSON (compact arrays) → engine input. */
export function parseGsc(raw: any): MarketGscData | null {
  if (!raw || !raw.startDate || !Array.isArray(raw.daily?.total)) return null;
  const days = (l: RawDay[] | null | undefined): DayPoint[] | null =>
    Array.isArray(l) ? l.map(([date, clicks, impressions, position]) => ({ date, clicks: +clicks || 0, impressions: +impressions || 0, position: position === null || position === undefined ? null : +position })) : null;
  const win = (w: RawWindow | null | undefined): QueryWindow | null =>
    w && Array.isArray(w.rows) ? { start: w.start, end: w.end, truncated: !!w.truncated, rows: w.rows.map(([q, clicks, impressions, position]) => ({ q: String(q), clicks: +clicks || 0, impressions: +impressions || 0, position: position === null || position === undefined ? null : +position })) } : null;
  return {
    source: 'gsc_api',
    fetchedAt: raw.fetchedAt || null,
    siteUrl: raw.siteUrl,
    startDate: raw.startDate,
    endDate: raw.endDate,
    brandTerms: Array.isArray(raw.brandTerms) ? raw.brandTerms : [],
    daily: { total: days(raw.daily.total) || [], brand: days(raw.daily.brand), nonBrand: days(raw.daily.nonBrand) },
    totalIncludesAnonymised: raw.totalIncludesAnonymised !== false,
    windows: { cur: win(raw.windows?.cur), prev: win(raw.windows?.prev), yoy: win(raw.windows?.yoy) },
    topPages: raw.topPages && typeof raw.topPages === 'object' && !Array.isArray(raw.topPages) ? raw.topPages : {},
    errors: Array.isArray(raw.errors) ? raw.errors : []
  };
}

export async function getMarketGsc(siteId: string): Promise<MarketGscData | null> {
  const r = await api<{ data: any }>(`${base(siteId)}/gsc`);
  return parseGsc(r.data);
}

export async function refreshMarketGsc(siteId: string): Promise<MarketGscData | null> {
  const r = await api<{ data: any }>(`${base(siteId)}/gsc/refresh`, { method: 'POST', body: {} });
  return parseGsc(r.data);
}

/** The browser's synced Search Console rows (usually the last 90 days) as engine input. */
export function localMarketData(website: Website): MarketGscData | null {
  const rows = storage.getGscMetrics(website.id);
  if (!rows.length) return null;
  return localDataset(
    rows.map(r => ({ date: r.date, query: r.query, pageUrl: r.pageUrl, clicks: +r.clicks || 0, impressions: +r.impressions || 0, position: +r.position || 0 })),
    (website.brandTerms || []).filter(Boolean)
  );
}

/**
 * Best data set for a website: the server's Search Console tables (16 months) when they exist, else the
 * rows synced into the browser. When the server's brand terms differ from the project's, the caller is told.
 */
export async function loadMarketData(website: Website): Promise<{ data: MarketGscData | null; error: string | null; brandTermsChanged: boolean }> {
  let server: MarketGscData | null = null;
  let error: string | null = null;
  try {
    server = await getMarketGsc(website.id);
  } catch (e: any) {
    error = e?.message || 'Could not load the saved Search Console tables.';
  }
  if (server) {
    const want = (website.brandTerms || []).map(t => t.trim().toLowerCase()).filter(Boolean).sort().join('|');
    const have = server.brandTerms.map(t => t.trim().toLowerCase()).filter(Boolean).sort().join('|');
    return { data: server, error, brandTermsChanged: want !== have };
  }
  return { data: localMarketData(website), error, brandTermsChanged: false };
}

export const saveMarketSettings = (siteId: string, patch: Partial<Omit<MarketSettings, 'dataforseo'>> & { dataforseoLogin?: string; dataforseoPassword?: string; clearDataforseo?: boolean }) =>
  api<{ settings: MarketSettings }>(`${base(siteId)}/settings`, { method: 'POST', body: patch }).then(r => r.settings);

export const startExpansion = (siteId: string, body: { seeds: string[]; az: boolean; questions: boolean; serp: boolean; sources?: string[]; stackexchange?: boolean }) =>
  api<{ job: ExpandJobPublic }>(`${base(siteId)}/expand/start`, { method: 'POST', body }).then(r => r.job);

export const stepExpansion = (siteId: string) => api<{ job: ExpandJobPublic | null; ideas: IdeasStore | null }>(`${base(siteId)}/expand/step`, { method: 'POST', body: {} });

export const cancelExpansion = (siteId: string) => api<{ job: ExpandJobPublic | null; ideas: IdeasStore | null }>(`${base(siteId)}/expand/cancel`, { method: 'POST', body: {} });

export const clearIdeas = (siteId: string) => api(`${base(siteId)}/ideas`, { method: 'DELETE' });

/** Cost estimate for a volume run (no credits used). */
export const estimateVolumes = (siteId: string, keywords: string[]) =>
  api<{ estimate: number; keywords: number }>(`${base(siteId)}/volumes/run`, { method: 'POST', body: { keywords, estimateOnly: true } });

/** Without the confirmed estimate the server answers 409 CONFIRM_COST with { estimate, keywords }. */
export const runVolumes = (siteId: string, keywords: string[], confirmCost?: number) =>
  api<{ volumes: VolumesStore }>(`${base(siteId)}/volumes/run`, { method: 'POST', body: { keywords, confirmCost } }).then(r => r.volumes);

export const saveTopicsAi = (siteId: string, items: Record<string, TopicAiItem>) =>
  api<{ topicsAi: TopicsAiStore }>(`${base(siteId)}/topics-ai`, { method: 'POST', body: { items } }).then(r => r.topicsAi);

export const clearTopicsAi = (siteId: string) => api(`${base(siteId)}/topics-ai`, { method: 'DELETE' });

export const saveBrief = (siteId: string, body: Omit<BriefStore, 'generatedAt' | 'by'>) => api<{ brief: BriefStore }>(`${base(siteId)}/brief`, { method: 'POST', body }).then(r => r.brief);

export const clearBrief = (siteId: string) => api(`${base(siteId)}/brief`, { method: 'DELETE' });

export const saveSnapshot = (siteId: string, summary: MarketSnapshotSummary) =>
  api<{ snapshots: MarketSnapshotMeta[] }>(`${base(siteId)}/snapshot`, { method: 'POST', body: { summary } }).then(r => r.snapshots);

/* ------------------------- Keyword demand (integrations) ------------------------- */

/** Read the website's home page (public addresses only) and suggest seed keywords for review. */
export const deriveSeeds = (siteId: string) => api<{ seedDraft: SeedDraft }>(`${base(siteId)}/seeds/derive`, { method: 'POST', body: {} }).then(r => r.seedDraft);

/** Start a demand run. Without seeds, a research website uses its saved keywords. */
export const startDemand = (siteId: string, body: { seeds?: string[]; expand?: boolean; ideas?: boolean; wiki?: boolean }) =>
  api<{ demand: DemandRun }>(`${base(siteId)}/demand/start`, { method: 'POST', body }).then(r => r.demand);

export const stepDemand = (siteId: string) => api<{ demand: DemandRun | null; kwvol: KwVolStore | null }>(`${base(siteId)}/demand/step`, { method: 'POST', body: {} });

export const cancelDemand = (siteId: string) => api<{ demand: DemandRun | null }>(`${base(siteId)}/demand/cancel`, { method: 'POST', body: {} }).then(r => r.demand);

export interface VolumeLookupResult {
  kwvol: KwVolStore;
  pending: string[];
  error: string | null;
  hint: string | null;
  source: string;
  label: string;
  fallbackFrom: string | null;
  fallbackReason: string | null;
}

/** Google Ads (else Bing) volumes for up to 200 keywords, saved for the website. Repeats while Bing reports pending keywords. */
export async function lookupVolumes(siteId: string, keywords: string[], onProgress?: (r: VolumeLookupResult) => void): Promise<VolumeLookupResult> {
  let r = await api<VolumeLookupResult>(`${base(siteId)}/volumes/lookup`, { method: 'POST', body: { keywords: keywords.slice(0, 200) } });
  onProgress?.(r);
  for (let i = 0; i < 20 && r.pending.length && !r.error; i++) {
    const before = r.pending.length;
    r = await api<VolumeLookupResult>(`${base(siteId)}/volumes/lookup`, { method: 'POST', body: { keywords: r.pending, continue: true } });
    onProgress?.(r);
    if (r.pending.length >= before) break;
  }
  return r;
}

/* ------------------------- Competitor coverage (optional) ------------------------- */

type Loader = Record<string, () => Promise<any>>;
// Resolved at build time: empty objects when the competitor module files are not there.
const competitorsApiFile: Loader = (import.meta as unknown as { glob: (p: string) => Loader }).glob('./competitorsApi.ts');
const competitorsReportFile: Loader = (import.meta as unknown as { glob: (p: string) => Loader }).glob('./competitorsReport.ts');

/** Whether the competitor module exists in this build. */
export const competitorModuleAvailable = () => Object.keys(competitorsApiFile).length > 0;

/**
 * Keyword gaps from the competitor module's report data (keyword → competitor domains that rank where the site does not). Empty when the
 * module is not installed or has no run. Reads only fields named keyword / domain(s) / competitor(s).
 */
export async function competitorCoverage(websiteId: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!competitorModuleAvailable()) return out;
  try {
    const loaders = [...Object.values(competitorsReportFile), ...Object.values(competitorsApiFile)];
    let data: any = null;
    for (const load of loaders) {
      const mod = await load();
      if (typeof mod?.getCompetitorsReportData === 'function') {
        data = await mod.getCompetitorsReportData(websiteId);
        break;
      }
    }
    if (!data) return out;
    // Only keyword gaps (competitor ranks, the site does not); wins and other lists are ignored.
    const visit = (v: any, depth: number, inGap: boolean) => {
      if (depth > 4 || !v) return;
      if (Array.isArray(v)) {
        v.slice(0, 2000).forEach(x => visit(x, depth + 1, inGap));
        return;
      }
      if (typeof v !== 'object') return;
      if (inGap && typeof v.keyword === 'string') {
        const doms = [v.domain, v.competitor, ...(Array.isArray(v.domains) ? v.domains : []), ...(Array.isArray(v.competitors) ? v.competitors : [])]
          .map(d => (typeof d === 'string' ? d : typeof d?.domain === 'string' ? d.domain : ''))
          .filter(Boolean);
        if (doms.length) {
          const k = v.keyword.toLowerCase().replace(/\s+/g, ' ').trim();
          out.set(k, Array.from(new Set([...(out.get(k) || []), ...doms])).slice(0, 5));
        }
        return;
      }
      Object.entries(v).forEach(([key, x]) => visit(x, depth + 1, inGap || /gap/i.test(key)));
    };
    visit(data, 0, false);
  } catch {
    /* competitor data is optional */
  }
  return out;
}
