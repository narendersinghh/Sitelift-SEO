import { api } from './api';
import { storage } from './storage';
import { Keyword, KeywordRankSnapshot, RankSource, SearchExtras, Website } from '../types';
import { dayLabel } from './comparePeriod';
import { addDays, dataEndDate, today } from '../utils/dates';
import { ALL_MARKETS, countryIso3, marketLabel } from '../data/countryIso3';

export interface RankCheckResult {
  checked: number;
  ranked: number;
  errors: string[];
  provider: string;
}

/** Rank movement since the previous day: dropping out of the results is a decline, a first rank is "new". */
export const rankDroppedOut = (k: Pick<Keyword, 'currentRank' | 'previousRank' | 'lastTrackedAt'>) => !!k.previousRank && !k.currentRank && !!k.lastTrackedAt;
export const rankMove = (k: Pick<Keyword, 'currentRank' | 'previousRank' | 'lastTrackedAt'>): 'improved' | 'declined' | 'stable' | 'new' | 'unranked' =>
  rankDroppedOut(k) ? 'declined' : !k.currentRank ? 'unranked' : !k.previousRank ? 'new' : k.currentRank < k.previousRank ? 'improved' : k.currentRank > k.previousRank ? 'declined' : 'stable';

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

type Estimate = { rank: number | null; url?: string; scope: string; asOf: string };

/**
 * Market-specific estimate from the country/device split synced with the search extras: rows for this exact query in
 * the keyword's country and on its device. Used when that split was fetched after the keyword was added and is
 * not older than the main Search Console data; otherwise null, and the blended estimate is used instead.
 */
function estimateFromSegments(seg: SearchExtras['rankSegments'], k: Keyword, siteEnd: string): Estimate | null {
  if (!seg?.rows || !seg.endDate || seg.endDate < addDays(siteEnd, -3) || (k.createdAt && seg.fetchedAt < k.createdAt)) return null;
  const iso = countryIso3(k.country);
  if (!iso) return null;
  const q = k.keyword.trim().toLowerCase().replace(/\s+/g, ' ');
  const dev = k.device === 'desktop' ? 'DESKTOP' : 'MOBILE';
  let imp = 0, w = 0;
  const pages: Record<string, number> = {};
  for (const r of seg.rows) {
    if (r[0] !== q || r[1] !== iso || r[2] !== dev || !(r[6] > 0)) continue;
    const i = Math.max(1, r[5]);
    imp += i;
    w += r[6] * i;
    pages[r[3]] = (pages[r[3]] || 0) + i;
  }
  const scope = marketLabel(k.country, k.device);
  if (!imp) return { rank: null, scope, asOf: seg.endDate };
  return { rank: Math.max(1, Math.round(w / imp)), url: Object.entries(pages).sort((a, b) => b[1] - a[1])[0]?.[0], scope, asOf: seg.endDate };
}

/** Keep at most one snapshot per keyword per day: replace that day's snapshot. */
function saveDailySnapshot(snap: KeywordRankSnapshot) {
  storage.upsertRankSnapshot(snap);
}

/** Check positions. The project's data stays in memory until the check ends, also when another project is opened. */
export const checkKeywordRanks = (website: Website, keywords: Keyword[], onProgress?: (done: number, total: number) => void): Promise<RankCheckResult> =>
  storage.withSite(website.id, () => runRankCheck(website, keywords, onProgress));

async function runRankCheck(website: Website, keywords: Keyword[], onProgress?: (done: number, total: number) => void): Promise<RankCheckResult> {
  const settings = storage.getGlobalSettings();
  const provider = settings.serpProvider || 'built_in';
  const result: RankCheckResult = { checked: 0, ranked: 0, errors: [], provider };
  const todayStr = today();
  const startedAt = new Date().toISOString();
  const active = keywords.filter(k => k.status === 'active');

  /** `asOf` = the date the rank describes (today for live SERP checks, the GSC data end date for estimates). */
  const apply = (checked: Keyword, rank: number | null, url: string | undefined, asOf: string, source: RankSource, scope: string) => {
    // A check can take minutes: keep edits made meanwhile, and do not bring back a deleted keyword.
    const k = storage.getKeywords(website.id).find(x => x.id === checked.id);
    if (!k) return;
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
      rankSource: source,
      rankScope: scope,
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
      serpFeatures: k.serpFeatures,
      source,
      scope
    });
    result.checked++;
    if (rank !== null) result.ranked++;
  };

  // Built-in engine (always on): positions estimated from Search Console. It covers every keyword when no live
  // provider is set up, and fills in when the live provider fails or a keyword ranks deeper than the live results.
  const gscDates = storage.getGscMetrics(website.id).map(r => r.date);
  const siteEnd = gscDates.length ? dataEndDate(gscDates) : '';
  const seg = storage.getSearchExtras(website.id)?.rankSegments;
  const estimateFor = (k: Keyword): { rank: number | null; url?: string; asOf: string; scope: string } | null => {
    if (!siteEnd) return null;
    const m = estimateFromSegments(seg, k, siteEnd);
    if (m) return { rank: m.rank, url: m.url, asOf: m.asOf, scope: m.scope };
    const e = estimateFromGsc(website.id, k.keyword, siteEnd);
    return { rank: e.rank, url: e.url, asOf: siteEnd, scope: ALL_MARKETS };
  };
  const applyEstimate = (k: Keyword): boolean => {
    const e = estimateFor(k);
    if (!e) return false;
    apply(k, e.rank, e.url, e.asOf, 'estimate', e.scope);
    return true;
  };
  const live = provider !== 'built_in' && provider !== 'custom';
  let liveError = '';
  let i = 0;
  for (const k of active) {
    let done = false;
    if (live && !liveError) {
      try {
        const r = await api<{ success: boolean; rank: number | null; url: string | null; checked?: number; message?: string }>('serp/rank', {
          body: { keyword: k.keyword, domain: website.domain, country: k.country, language: k.language, device: k.device }
        });
        if (!r.success) liveError = r.message || 'Rank check failed.';
        else {
          const e = r.rank === null ? estimateFor(k) : null;
          // Not in the live results, but Search Console shows it deeper than the provider looked: keep the estimate.
          if (e && e.rank !== null && e.rank > (r.checked || 0)) apply(k, e.rank, e.url, e.asOf, 'estimate', e.scope);
          else apply(k, r.rank, r.url || undefined, todayStr, 'live', marketLabel(k.country, k.device));
          done = true;
        }
      } catch (e: any) {
        liveError = e?.message || 'Rank check failed.';
      }
    }
    if (!done) applyEstimate(k);
    onProgress?.(++i, active.length);
  }
  if (liveError) result.errors.push(`Live rank provider: ${liveError.replace(/[.\s]+$/, '')}. The built-in engine estimated the remaining keywords from Search Console.`);
  if (!siteEnd && (!live || liveError)) {
    result.errors.push('No Search Console data yet. Connect Search Console for this website so the built-in engine can estimate positions.');
  } else if (siteEnd && siteEnd < addDays(todayStr, -5) && result.checked && (!live || liveError)) {
    result.errors.push(`Search Console data ends on ${dayLabel(siteEnd)}, so estimated positions are as of that date. Sync Google data for current positions.`);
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
