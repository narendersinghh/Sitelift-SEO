import { Insight, InsightSeverity, InsightType } from '../types';
import { storage } from './storage';
import { currentPeriod, dayLabel } from './comparePeriod';
import { lastDataDate } from './siteTotals';
import { computeDecliningPages, defaultThresholds, projectDeclineOptions } from './decliningPagesEngine';
import { rankDroppedOut } from './rankTracker';
import { addDays, currentMonth, dataEndDate, ymd } from '../utils/dates';

/** Short deterministic hash for ids. */
export const stableHash = (s: string) => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};

const pathOf = (url?: string) => (url || '').replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '') || '/';

/**
 * Stable dedupe key: type + page (page-level insights) or query (query-level insights) + month.
 * Does not include changing numbers (percentages, ranks), so the same issue is only raised once a month.
 */
export const insightDedupeKey = (type: InsightType | string, pageUrl: string | undefined, query: string | undefined, month: string) =>
  type === 'traffic_decline' || type === 'content_decay'
    ? `${type}|${pathOf(pageUrl).toLowerCase()}|${month}`
    : `${type}|${(query || pathOf(pageUrl)).trim().toLowerCase()}|${month}`;

const keyOfExisting = (i: Insight) => {
  const stored = i.metricContext?.dedupeKey;
  if (typeof stored === 'string' && stored) return stored;
  const created = i.createdAt ? new Date(i.createdAt) : null;
  const month = created && !Number.isNaN(created.getTime()) ? ymd(created).slice(0, 7) : '';
  return insightDedupeKey(i.type, i.relatedPageUrl, i.relatedKeyword, month);
};

export function runInsightEngine(websiteId: string): Insight[] {
  const existingInsights = storage.getInsights(websiteId);
  const keywords = storage.getKeywords(websiteId);
  const ld = lastDataDate(websiteId);
  const per = currentPeriod([ld.ga, ld.gsc].filter(Boolean).sort().pop() || '');
  const { items: decliningPages } = computeDecliningPages(websiteId, projectDeclineOptions(websiteId, per, defaultThresholds(websiteId)));
  const gscMetrics = storage.getGscMetrics(websiteId);

  const month = currentMonth();
  const newInsights: Insight[] = [];
  const nowStr = new Date().toISOString();

  const make = (
    base: Omit<Insight, 'id' | 'websiteId' | 'status' | 'createdAt' | 'metricContext'> & { metricContext: Record<string, any> }
  ): Insight => {
    const dedupeKey = insightDedupeKey(base.type, base.relatedPageUrl, base.relatedKeyword, month);
    return {
      ...base,
      id: `ins-auto-${websiteId}-${month}-${base.type}-${stableHash(dedupeKey)}`,
      websiteId,
      metricContext: { ...base.metricContext, dedupeKey },
      status: 'active',
      createdAt: nowStr
    };
  };

  // 1. Traffic Decline Insights (from top declining pages)
  decliningPages.slice(0, 3).forEach(dp => {
    const mainLossQuery = dp.topLosingQueries[0]?.query;
    newInsights.push(
      make({
        type: 'traffic_decline',
        severity: (dp.priorityLevel === 'low' ? 'info' : dp.priorityLevel) as InsightSeverity,
        title: `${dp.dropPercentage}% organic ${dp.lossMetric === 'clicks' ? 'search click' : 'traffic'} decline on ${dp.cleanPath}`,
        description: `Page lost ${dp.absoluteLoss.toLocaleString()} ${dp.lossMetric === 'clicks' ? 'Search Console clicks' : 'organic sessions'} in ${per.label} compared with ${per.prevLabel}.${
          mainLossQuery ? ` In Search Console the biggest click loss is on "${mainLossQuery}".` : ''
        }`,
        relatedPageUrl: dp.pageUrl,
        relatedKeyword: mainLossQuery,
        metricContext: {
          currentSessions: dp.currentSessions,
          previousSessions: dp.previousSessions,
          absoluteLoss: dp.absoluteLoss,
          dropPercentage: dp.dropPercentage,
          priorityScore: dp.priorityScore
        }
      })
    );
  });

  // 2. Keyword Rank Drop Insights
  keywords.forEach(kw => {
    if (rankDroppedOut(kw)) {
      newInsights.push(
        make({
          type: 'ranking_drop',
          severity: kw.priority === 'critical' ? 'critical' : 'high',
          title: `Keyword "${kw.keyword}" no longer ranks (was #${kw.previousRank})`,
          description: `The last check on ${kw.device} in ${kw.country} found no position. Check that the page is still online and indexed. Priority level: ${kw.priority}.`,
          relatedPageUrl: kw.targetUrl || undefined,
          relatedKeyword: kw.keyword,
          metricContext: { previousRank: kw.previousRank, currentRank: null, intent: kw.intent }
        })
      );
      return;
    }
    if (kw.currentRank && kw.previousRank && kw.currentRank > kw.previousRank) {
      const drop = kw.currentRank - kw.previousRank;
      if (drop >= 3 || (kw.previousRank <= 10 && kw.currentRank > 10)) {
        newInsights.push(
          make({
            type: 'ranking_drop',
            severity: kw.priority === 'critical' ? 'critical' : 'high',
            title: `Keyword "${kw.keyword}" dropped ${drop} positions (from #${kw.previousRank} to #${kw.currentRank})`,
            description: `Tracked keyword fell on ${kw.device} in ${kw.country}. Page: ${kw.rankedUrl || kw.targetUrl || 'any page of the site'}. Priority level: ${kw.priority}.`,
            relatedPageUrl: kw.rankedUrl || kw.targetUrl || undefined,
            relatedKeyword: kw.keyword,
            metricContext: {
              previousRank: kw.previousRank,
              currentRank: kw.currentRank,
              rankChange: -drop,
              intent: kw.intent
            }
          })
        );
      }
    } else if (kw.currentRank && kw.previousRank && kw.currentRank < kw.previousRank && kw.currentRank <= 5) {
      // Keyword Win
      newInsights.push(
        make({
          type: 'keyword_win',
          severity: 'info',
          title: `Ranking gain: "${kw.keyword}" reached Top 5 position #${kw.currentRank}`,
          description: `Gained +${kw.previousRank - kw.currentRank} positions. Ranking page: ${kw.rankedUrl || kw.targetUrl || 'n/a'}.`,
          relatedPageUrl: kw.rankedUrl || kw.targetUrl || undefined,
          relatedKeyword: kw.keyword,
          metricContext: {
            currentRank: kw.currentRank,
            previousRank: kw.previousRank,
            gain: kw.previousRank - kw.currentRank
          }
        })
      );
    }
  });

  // 3. CTR Opportunity Insights: last 28 days of Search Console data, aggregated per query
  //    (high impressions, impression-weighted position <= 5, CTR < 4.5%).
  const end = dataEndDate(gscMetrics.map(g => g.date));
  const start = addDays(end, -27);
  const queryMap: Record<
    string,
    { query: string; impressions: number; clicks: number; posW: number; posI: number; pages: Record<string, number> }
  > = {};
  gscMetrics.forEach(g => {
    if (g.date < start || g.date > end) return;
    const q = (queryMap[g.query] ||= { query: g.query, impressions: 0, clicks: 0, posW: 0, posI: 0, pages: {} });
    q.impressions += g.impressions;
    q.clicks += g.clicks;
    if (g.position > 0) {
      const imp = Math.max(1, g.impressions);
      q.posW += g.position * imp;
      q.posI += imp;
    }
    q.pages[g.pageUrl] = (q.pages[g.pageUrl] || 0) + g.impressions;
  });

  Object.values(queryMap).forEach(q => {
    if (!q.posI) return;
    const avgPos = q.posW / q.posI;
    const ctr = q.impressions > 0 ? (q.clicks / q.impressions) * 100 : 0;
    if (q.impressions >= 1200 && avgPos <= 5.0 && ctr < 4.5) {
      const url = Object.entries(q.pages).sort((a, b) => b[1] - a[1])[0]?.[0];
      newInsights.push(
        make({
          type: 'ctr_opportunity',
          severity: 'medium',
          title: `CTR Opportunity for "${q.query}" (${q.impressions.toLocaleString()} impressions, ${ctr.toFixed(1)}% CTR)`,
          description: `In the last 28 days (${dayLabel(start)} to ${dayLabel(end)}) this query averaged position ${avgPos.toFixed(1)} with ${ctr.toFixed(1)}% CTR, which is low for that position. A stronger title tag and meta description may lift clicks.`,
          relatedPageUrl: url,
          relatedKeyword: q.query,
          metricContext: {
            impressions: q.impressions,
            clicks: q.clicks,
            ctr: Number(ctr.toFixed(2)),
            avgPosition: Number(avgPos.toFixed(1)),
            windowStart: start,
            windowEnd: end
          }
        })
      );
    }
  });

  // Deduplicate against existing insights by stable key (type + page/query + month), not by title.
  const existingKeys = new Set(existingInsights.map(keyOfExisting));
  const existingIds = new Set(existingInsights.map(i => i.id));
  const seen = new Set<string>();
  const uniqueNew = newInsights.filter(n => {
    const key = n.metricContext.dedupeKey as string;
    if (existingKeys.has(key) || existingIds.has(n.id) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  uniqueNew.forEach(n => storage.saveInsight(n));

  return storage.getInsights(websiteId);
}
