import { api } from './api';
import type {
  CmpOverview, CmpSettings, CmpRunState, CmpSample, CmpEstimate, CmpCalibration, CmpProfile, CmpPageCompare, CmpSerpDetail, CmpKeysPublic, CmpAiSummary
} from '../types/competitors';

/** Client for /api/competitors/<siteId>/... Reading needs project access; changes need the "sync" permission. */
const base = (siteId: string) => `competitors/${encodeURIComponent(siteId)}`;

export const competitorsApi = {
  overview: (siteId: string) => api<CmpOverview>(base(siteId)),
  runState: (siteId: string) => api<CmpRunState>(`${base(siteId)}/run`),
  sample: (siteId: string) => api<{ sample: CmpSample; estimate: CmpEstimate | null; live: boolean }>(`${base(siteId)}/sample`),
  serp: (siteId: string, keyword: string) => api<CmpSerpDetail>(`${base(siteId)}/serp?k=${encodeURIComponent(keyword)}`),
  saveSettings: (siteId: string, patch: Partial<CmpSettings>) => api<{ success: boolean; settings: CmpSettings; curve: number[] }>(`${base(siteId)}/settings`, { method: 'POST', body: patch }),
  start: (siteId: string, confirmCredits: number) => api<CmpRunState>(`${base(siteId)}/run/start`, { method: 'POST', body: { confirmCredits } }),
  /** One batch of about 40 seconds. Returns busy=true when another tab or the scheduler is already working. */
  step: (siteId: string) => api<CmpRunState>(`${base(siteId)}/run/step`, { method: 'POST', body: {} }),
  cancel: (siteId: string) => api<CmpRunState>(`${base(siteId)}/run/cancel`, { method: 'POST', body: {} }),
  resume: (siteId: string) => api<CmpRunState>(`${base(siteId)}/run/resume`, { method: 'POST', body: {} }),
  calibrate: (siteId: string, apply: boolean) => api<{ success: boolean; calibration: CmpCalibration; settings: CmpSettings; curve: number[] }>(`${base(siteId)}/calibrate`, { method: 'POST', body: { apply } }),
  refreshProfile: (siteId: string, domain: string) => api<CmpProfile>(`${base(siteId)}/profile/${encodeURIComponent(domain)}`, { method: 'POST', body: {} }),
  refreshAuthority: (siteId: string) => api<{ success: boolean; result: { openPageRank: { ok: boolean; error: string; count: number } | null; ahrefs: { ok: boolean; error: string; count: number } | null }; profiles: Record<string, CmpProfile> }>(`${base(siteId)}/authority`, { method: 'POST', body: {} }),
  pageCompare: (siteId: string, body: { keyword: string; competitor: string; competitorUrl?: string; siteUrl?: string }) => api<CmpPageCompare>(`${base(siteId)}/page-compare`, { method: 'POST', body }),
  saveAi: (siteId: string, body: { target: string; text: string; basis?: string[]; model?: string }) => api<{ success: boolean; ai: Record<string, CmpAiSummary> }>(`${base(siteId)}/ai`, { method: 'POST', body }),
  saveKeys: (siteId: string, keys: { openPageRank?: string; ahrefs?: string }) => api<{ success: boolean; keys: CmpKeysPublic }>(`${base(siteId)}/keys`, { method: 'POST', body: keys }),
  testKey: (siteId: string, service: 'openPageRank' | 'ahrefs') => api<{ success: boolean; message: string }>(`${base(siteId)}/keys/test`, { method: 'POST', body: { service } }),
  report: (siteId: string) => api<any>(`${base(siteId)}/report`, { noReport: true })
};
