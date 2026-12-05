import { api } from './api';
import { storage } from './storage';
import { Keyword, Website } from '../types';

export interface RankCheckResult {
  checked: number;
  ranked: number;
  errors: string[];
  provider: string;
}

/** Estimate a keyword's position from Search Console data (impression-weighted average, last 28 days). */
function estimateFromGsc(websiteId: string, keyword: string): { rank: number | null; url?: string } {
  const q = keyword.trim().toLowerCase();
  const rows = storage.getGscMetrics(websiteId).filter(r => r.query.toLowerCase() === q);
  if (!rows.length) return { rank: null };
  const maxDate = rows.reduce((m, r) => (r.date > m ? r.date : m), '');
  const since = new Date(new Date(maxDate).getTime() - 27 * 86400000).toISOString().slice(0, 10);
  const recent = rows.filter(r => r.date >= since);
  let imp = 0;
  let w = 0;
  const pages: Record<string, number> = {};
  recent.forEach(r => {
    const i = Math.max(1, r.impressions);
    imp += i;
    w += r.position * i;
    pages[r.pageUrl] = (pages[r.pageUrl] || 0) + i;
  });
  if (!imp) return { rank: null };
  const url = Object.entries(pages).sort((a, b) => b[1] - a[1])[0]?.[0];
  return { rank: Math.max(1, Math.round(w / imp)), url };
}

export async function checkKeywordRanks(website: Website, keywords: Keyword[], onProgress?: (done: number, total: number) => void): Promise<RankCheckResult> {
  const settings = storage.getGlobalSettings();
  const provider = settings.serpProvider || 'built_in';
  const result: RankCheckResult = { checked: 0, ranked: 0, errors: [], provider };
  const today = new Date().toISOString().slice(0, 10);
  const startedAt = new Date().toISOString();
  const active = keywords.filter(k => k.status === 'active');

  const apply = (k: Keyword, rank: number | null, url?: string) => {
    const old = k.currentRank;
    storage.saveKeyword({
      ...k,
      previousRank: old,
      currentRank: rank,
      bestRank: rank !== null ? (k.bestRank ? Math.min(k.bestRank, rank) : rank) : k.bestRank,
      rankedUrl: url || k.rankedUrl,
      lastTrackedAt: new Date().toISOString()
    });
    storage.saveRankSnapshot({
      id: `snap-${k.id}-${Date.now()}`,
      keywordId: k.id,
      websiteId: website.id,
      snapshotDate: today,
      keyword: k.keyword,
      rank,
      previousRank: old,
      rankChange: old !== null && rank !== null ? old - rank : 0,
      rankedUrl: url || k.targetUrl,
      country: k.country || 'IN',
      language: k.language || 'en',
      device: k.device || 'mobile',
      serpFeatures: k.serpFeatures
    });
    result.checked++;
    if (rank !== null) result.ranked++;
  };

  if (provider === 'built_in' || provider === 'custom') {
    active.forEach((k, i) => {
      const e = estimateFromGsc(website.id, k.keyword);
      apply(k, e.rank, e.url);
      onProgress?.(i + 1, active.length);
    });
    if (!storage.getGscMetrics(website.id).length) result.errors.push('No Search Console data yet — connect Search Console for this website (or add a SERP API key in Settings) to get positions.');
  } else {
    let i = 0;
    for (const k of active) {
      try {
        const r = await api<{ success: boolean; rank: number | null; url: string | null; message?: string }>('serp/rank', {
          body: { keyword: k.keyword, domain: website.domain, country: k.country, language: k.language, device: k.device }
        });
        if (!r.success) {
          result.errors.push(r.message || 'Rank check failed.');
          break;
        }
        apply(k, r.rank, r.url || undefined);
      } catch (e: any) {
        result.errors.push(e?.message || 'Rank check failed.');
        break;
      }
      onProgress?.(++i, active.length);
    }
  }

  storage.addSyncJob({
    id: `job-serp-${Date.now().toString(36)}`,
    websiteId: website.id,
    jobType: 'serp_rank_check',
    status: result.errors.length && !result.checked ? 'failed' : 'completed',
    startedAt,
    endedAt: new Date().toISOString(),
    lastSyncedDate: today,
    attempts: 1,
    recordsProcessed: result.checked,
    errorMessage: result.errors[0]
  });
  return result;
}
