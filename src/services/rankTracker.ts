import { api } from './api';
import { storage } from './storage';
import { Keyword, KeywordRankSnapshot, Website } from '../types';
import { addDays, dataEndDate, today } from '../utils/dates';

export interface RankCheckResult {
  checked: number;
  ranked: number;
  errors: string[];
  provider: string;
}

/**
 * Estimate a keyword's position from Search Console data: impression-weighted average over the
 * 28 days ending at the SITE-WIDE latest data date. A keyword with no rows in that window is not
 * currently visible, so it gets no rank (older rows are never reused as "current").
 */
function estimateFromGsc(websiteId: string, keyword: string, siteEnd: string): { rank: number | null; url?: string } {
  const q = keyword.trim().toLowerCase();
  const since = addDays(siteEnd, -27);
  const recent = storage.getGscMetrics(websiteId).filter(r => r.date >= since && r.date <= siteEnd && r.query.trim().toLowerCase() === q);
  let imp = 0;
  let w = 0;
  const pages: Record<string, number> = {};
  recent.forEach(r => {
    if (!(r.position > 0)) return;
    const i = Math.max(1, r.impressions);
    imp += i;
    w += r.position * i;
    pages[r.pageUrl] = (pages[r.pageUrl] || 0) + i;
  });
  if (!imp) return { rank: null };
  const url = Object.entries(pages).sort((a, b) => b[1] - a[1])[0]?.[0];
  return { rank: Math.max(1, Math.round(w / imp)), url };
}

/** Keep at most one snapshot per keyword per day: replace that day's snapshot. */
function saveDailySnapshot(snap: KeywordRankSnapshot) {
  storage.upsertRankSnapshot(snap);
}

export async function checkKeywordRanks(website: Website, keywords: Keyword[], onProgress?: (done: number, total: number) => void): Promise<RankCheckResult> {
  const settings = storage.getGlobalSettings();
  const provider = settings.serpProvider || 'built_in';
  const result: RankCheckResult = { checked: 0, ranked: 0, errors: [], provider };
  const todayStr = today();
  const startedAt = new Date().toISOString();
  const active = keywords.filter(k => k.status === 'active');

  /** `asOf` = the date the rank describes (today for live SERP checks, the GSC data end date for estimates). */
  const apply = (k: Keyword, rank: number | null, url: string | undefined, asOf: string) => {
    // "Previous" = the rank of the latest earlier day. A re-check for the same day replaces that day's
    // snapshot and keeps its previous rank instead of comparing the day against itself.
    const snaps = storage.getKeywordRankSnapshots(website.id, k.id); // newest first
    const sameDate = snaps.find(sn => sn.snapshotDate === asOf);
    const prior = snaps.find(sn => sn.snapshotDate < asOf);
    const old = sameDate ? sameDate.previousRank : prior ? prior.rank : k.currentRank;
    const rankedUrl = rank !== null && url ? url : undefined;
    storage.saveKeyword({
      ...k,
      previousRank: old,
      currentRank: rank,
      bestRank: rank !== null ? (k.bestRank ? Math.min(k.bestRank, rank) : rank) : k.bestRank,
      rankedUrl, // empty when not ranking; never the target URL
      lastTrackedAt: new Date().toISOString()
    });
    saveDailySnapshot({
      id: `snap-${k.id}-${asOf}`,
      keywordId: k.id,
      websiteId: website.id,
      snapshotDate: asOf,
      keyword: k.keyword,
      rank,
      previousRank: old,
      rankChange: old !== null && rank !== null ? old - rank : 0,
      rankedUrl: rankedUrl || null,
      country: k.country || 'IN',
      language: k.language || 'en',
      device: k.device || 'mobile',
      serpFeatures: k.serpFeatures
    });
    result.checked++;
    if (rank !== null) result.ranked++;
  };

  if (provider === 'built_in' || provider === 'custom') {
    const gscDates = storage.getGscMetrics(website.id).map(r => r.date);
    if (!gscDates.length) {
      result.errors.push('No Search Console data yet — connect Search Console for this website (or add a SERP API key in Settings) to get positions.');
    } else {
      const siteEnd = dataEndDate(gscDates);
      active.forEach((k, i) => {
        const e = estimateFromGsc(website.id, k.keyword, siteEnd);
        apply(k, e.rank, e.url, siteEnd);
        onProgress?.(i + 1, active.length);
      });
      if (siteEnd < addDays(todayStr, -5)) {
        result.errors.push(`Search Console data ends on ${siteEnd}, so these positions are estimates as of that date. Sync Google data for current positions.`);
      }
    }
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
        apply(k, r.rank, r.url || undefined, todayStr);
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
    lastSyncedDate: todayStr,
    attempts: 1,
    recordsProcessed: result.checked,
    errorMessage: result.errors[0]
  });
  return result;
}
