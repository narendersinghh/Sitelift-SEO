// Client for /api/integrations/* (Settings > Integrations and the shared keyword-data lookups).
// Server contract: docs/INTEGRATIONS.md. Keys stay on the server; values shown here are masked.
import { api } from './api';
import type { KeywordVolume } from '../types';

export type IntegrationState = 'off' | 'not_set_up' | 'error' | 'connected';
export type VolumeSource = 'google_ads' | 'bing' | 'none';

export interface IntegrationStatusFields {
  state: IntegrationState;
  message: string | null;
  at: string | null;
}

export interface IntegrationLabel {
  kind: 'measured' | 'third_party' | 'estimated' | 'none';
  short: string;
  label: string;
}

export interface IntegrationSettings {
  ads: IntegrationStatusFields & {
    customerId: string;
    loginCustomerId: string;
    apiVersion: string;
    auth: 'oauth' | 'service_account';
    historyMonths: number;
    network: string;
    clientId: string;
    clientSecret: string;
    usesWorkspaceClient: boolean;
    hasOAuthClient: boolean;
    signedIn: boolean;
    email: string;
    connectedAt: string | null;
    scopes: string[];
    serviceAccountEmail: string;
    redirectUri: string;
  };
  bing: IntegrationStatusFields & { apiKey: string };
  wikipedia: IntegrationStatusFields & { enabled: boolean; userAgent: string };
  autocomplete: IntegrationStatusFields & { enabled: boolean; youtube: boolean; bing: boolean; duckduckgo: boolean; amazon: boolean };
  trendsRss: IntegrationStatusFields & { enabled: boolean };
  trendsApi: IntegrationStatusFields & { enabled: boolean; endpoint: string; hasScope: boolean };
  webrisk: IntegrationStatusFields & { enabled: boolean; hasGoogleApiKey: boolean };
  stackexchange: IntegrationStatusFields & { enabled: boolean; key: string; authStyle: 'auto' | 'header' | 'query' };
}

export interface IntegrationsStatus {
  volumeSource: VolumeSource;
  volumeLabel: string;
  volumeShortLabel: string;
  ideas: boolean;
  autocomplete: { enabled: boolean; sources: Record<string, boolean> };
  wikipedia: boolean;
  trendsRss: boolean;
  trendsEmbed: boolean;
  trendsApi: boolean;
  webrisk: boolean;
  stackexchange: boolean;
  labels: Record<string, IntegrationLabel>;
}

export interface VolumeRow {
  keyword: string;
  volume: number | null;
  source: VolumeSource;
  label: string;
  shortLabel: string;
  kind: string;
  competition: string | null;
  competitionIndex: number | null;
  lowTopOfPageBid: number | null;
  highTopOfPageBid: number | null;
  averageCpc: number | null;
  monthly: { month: string; searches: number | null }[];
  history: { date: string; exact: number | null; broad: number | null }[];
  broadVolume: number | null;
  closeVariants: string[];
  noData: boolean;
  cached: boolean;
  fetchedAt: string | null;
}

export interface VolumeResult {
  ok: boolean;
  source: VolumeSource;
  label: string;
  shortLabel: string;
  kind: string;
  country: string;
  language: string;
  rows: VolumeRow[];
  /** Keywords not looked up yet (Bing time budget). Call again with these while error is null. */
  pending: string[];
  skipped: string[];
  error: string | null;
  hint?: string | null;
  fallbackFrom?: string;
  fallbackReason?: string;
}

export interface IdeasResult {
  ok: boolean;
  source: 'google_ads';
  label: string;
  rows: VolumeRow[];
  totalSize: number | null;
  error: string | null;
  cached: boolean;
}

export type AutocompleteSource = 'google' | 'youtube' | 'bing' | 'duckduckgo' | 'amazon';
export interface AutocompleteResult {
  seed: string;
  country: string;
  language: string;
  sources: Record<string, { ok: boolean; items: string[]; error: string | null; cached: boolean }>;
  merged: { text: string; sources: string[] }[];
}

export interface TrendingResult {
  ok: boolean;
  geo: string;
  label: string;
  items: { title: string; traffic: string; trafficMin: number | null; pubDate: string | null; picture: string | null; news: { title: string; url: string; source: string }[] }[];
  fetchedAt: string | null;
  cached: boolean;
  error: string | null;
}

export interface WikiResult {
  ok: boolean;
  label: string;
  topic: string;
  lang: string;
  article: string | null;
  url: string | null;
  daily: { date: string; views: number }[];
  monthly: { month: string; views: number }[];
  totalViews: number | null;
  avgDaily: number | null;
  yoyChangePct: number | null;
  seasonality: { month: number; index: number }[] | null;
  peakMonth: number | null;
  error: string | null;
}

export type IntegrationId = 'ads' | 'bing' | 'wikipedia' | 'autocomplete' | 'trendsRss' | 'trendsApi' | 'webrisk' | 'stackexchange';

let statusCache: { at: number; p: Promise<IntegrationsStatus> } | null = null;

export const integrationsApi = {
  /** Cached for 60 seconds; pass fresh=true after a settings change. */
  status(fresh = false): Promise<IntegrationsStatus> {
    if (!fresh && statusCache && Date.now() - statusCache.at < 60_000) return statusCache.p;
    const p = api<IntegrationsStatus>('integrations/status', { noReport: true });
    statusCache = { at: Date.now(), p };
    p.catch(() => { statusCache = null; });
    return p;
  },
  settings: () => api<{ settings: IntegrationSettings; status: IntegrationsStatus }>('integrations/settings'),
  saveSettings: (patch: Record<string, Record<string, unknown>>) => {
    statusCache = null;
    return api<{ success: boolean; settings: IntegrationSettings; status: IntegrationsStatus }>('integrations/settings', { body: patch });
  },
  test: (id: IntegrationId) => api<{ success: boolean; message: string; settings: IntegrationSettings }>('integrations/test', { body: { id }, noReport: true }),
  disconnectAds: () => {
    statusCache = null;
    return api<{ success: boolean; settings: IntegrationSettings }>('integrations/ads/oauth', { method: 'DELETE' });
  },
  /** Opened in a popup by startGoogleOAuthPopup(); the server redirects to Google. */
  adsOAuthStartUrl: 'api/integrations/ads/oauth-start',
  volumes: (keywords: string[], country: string, language: string) =>
    api<VolumeResult>('integrations/volumes', { body: { keywords, country: country.toLowerCase(), language } }),
  ideas: (seed: { keywords?: string[]; url?: string; site?: string; country: string; language: string; limit?: number }) =>
    api<IdeasResult>('integrations/ideas', { body: { ...seed, country: seed.country.toLowerCase() } }),
  autocomplete: (seed: string, sources: AutocompleteSource[], country: string, language: string) =>
    api<AutocompleteResult>('integrations/autocomplete', { body: { seed, sources, country: country.toLowerCase(), language } }),
  trending: (geo: string) => api<TrendingResult>('integrations/trending?geo=' + encodeURIComponent(geo.toUpperCase())),
  wiki: (topic: string, lang: string, from?: string, to?: string) =>
    api<WikiResult>('integrations/wiki', { body: { topic, lang, ...(from ? { from } : {}), ...(to ? { to } : {}) } }),
};

/**
 * Look up volumes for many keywords, repeating while the server reports pending keywords (Bing works
 * through a time budget per request). Stops on the first error. onProgress gets the rows so far.
 */
export async function lookupAllVolumes(keywords: string[], country: string, language: string, onProgress?: (rows: VolumeRow[]) => void): Promise<VolumeResult> {
  let todo = keywords.slice(0, 1000);
  const rows: VolumeRow[] = [];
  let last: VolumeResult | null = null;
  for (let round = 0; round < 60 && todo.length; round++) {
    const res = await integrationsApi.volumes(todo, country, language);
    last = res;
    rows.push(...res.rows.filter(r => !rows.some(x => x.keyword === r.keyword)));
    onProgress?.(rows.slice());
    if (res.error || !res.pending?.length || res.pending.length >= todo.length && res.rows.length === 0) break;
    todo = res.pending;
  }
  return { ...(last as VolumeResult), rows };
}

/** "12,000" / "n/a". */
export const fmtVolume = (v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : v.toLocaleString('en-US'));

/** "Low" / "Medium" / "High" / "n/a". */
export const fmtCompetition = (c: string | null | undefined) => {
  if (!c || c === 'UNSPECIFIED' || c === 'UNKNOWN') return 'n/a';
  return c.charAt(0) + c.slice(1).toLowerCase();
};

export const fmtBid = (v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : v.toFixed(2));

export const NOT_CONNECTED_HINT = 'Connect Google Ads or Bing in Settings > Integrations';

/** What is stored on a tracked keyword (Keyword.volume). Keeps the last 12 months only. */
export function toKeywordVolume(row: VolumeRow, res: Pick<VolumeResult, 'country' | 'language'>): KeywordVolume | null {
  if (row.source !== 'google_ads' && row.source !== 'bing') return null;
  return {
    value: row.volume,
    source: row.source,
    label: row.label,
    competition: row.competition,
    competitionIndex: row.competitionIndex,
    lowTopOfPageBid: row.lowTopOfPageBid,
    highTopOfPageBid: row.highTopOfPageBid,
    monthly: (row.monthly || []).slice(-12),
    country: (res.country || '').toUpperCase(),
    language: res.language || '',
    fetchedAt: row.fetchedAt || new Date().toISOString(),
  };
}
