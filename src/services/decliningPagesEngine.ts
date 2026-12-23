import { segmentTrend } from '../utils/trafficMove';
import { addDays, dataEndDate, rollingWindow } from '../utils/dates';
import { PageMetricDaily, GscQueryMetricDaily, DecliningPageItem, DecliningPriority, PageResearchBreakdown } from '../types';
import { storage } from './storage';
import { dayLabel, declineOptions, type ResolvedPeriod } from './comparePeriod';
import { categoryLabel, classifyPage, inScope, matchesCategory, pathKey, scopeVersion } from './pageClassify';

export interface DecliningPagesFilterOptions {
  period: '7d' | '14d' | '28d' | 'last_month' | 'yoy' | 'custom';
  customStartDate?: string;
  customEndDate?: string;
  comparisonMode?: 'previous_period' | 'previous_month' | 'yoy' | 'custom';
  comparisonStartDate?: string;
  comparisonEndDate?: string;
  pageCategory?: string;
  keywordCategory?: string;
  brandedFilter?: 'all' | 'branded' | 'non_branded';
  source?: string;
  medium?: string;
  channelGroup?: string;
  country?: string;
  device?: string;
  urlContains?: string;
  minPrevSessions?: number;
  minSessionLoss?: number;
  minDropPct?: number;
  /** Which fall counts: organic sessions, Search Console clicks, or either (default). */
  basis?: 'sessions' | 'clicks' | 'either';
  minPrevClicks?: number;
  minClickLoss?: number;
  /** Count every URL with data (skip the sitemap / exclusion scope). */
  ignoreScope?: boolean;
  sortBy?: 'priority_score' | 'absolute_loss' | 'drop_pct' | 'current_sessions' | 'previous_sessions';
  sortDirection?: 'asc' | 'desc';
}

/** When a page counts as declining. The defaults follow the project; a browser can keep its own per project. */
export interface DeclineThresholds { basis: NonNullable<DecliningPagesFilterOptions['basis']>; minPrev: number; minLoss: number; minPrevClicks: number; minClickLoss: number; minDrop: number }
const TKEY = 'sl-decline-thresholds';
export const defaultThresholds = (siteId: string): DeclineThresholds => ({ basis: 'either', minPrev: 10, minLoss: 5, minPrevClicks: 10, minClickLoss: 5, minDrop: storage.getWebsites().find(w => w.id === siteId)?.trafficDeclineThreshold || 10 });
export const loadThresholds = (siteId: string): DeclineThresholds => {
  try { return { ...defaultThresholds(siteId), ...(JSON.parse(localStorage.getItem(TKEY) || '{}')[siteId] || {}) }; } catch { return defaultThresholds(siteId); }
};
export const saveThresholds = (siteId: string, t: DeclineThresholds | null) => {
  try {
    const all = JSON.parse(localStorage.getItem(TKEY) || '{}');
    if (t) all[siteId] = t;
    else delete all[siteId];
    localStorage.setItem(TKEY, JSON.stringify(all));
  } catch { /* ignore */ }
};
/**
 * The decline options every screen starts from, so the Dashboard and Declining Pages count the same pages.
 * Insights and activities are shared by the team, so they pass `defaultThresholds` instead of this browser's own.
 */
export const projectDeclineOptions = (siteId: string, period: ResolvedPeriod, t: DeclineThresholds = loadThresholds(siteId)): DecliningPagesFilterOptions => ({
  ...declineOptions(period), basis: t.basis, minPrevSessions: t.minPrev, minSessionLoss: t.minLoss, minPrevClicks: t.minPrevClicks, minClickLoss: t.minClickLoss, minDropPct: t.minDrop
});

export { evaluateRuleMatch, resolvePageCategory, resolveKeywordCategory } from './pageClassify';

/* ------------------------------------------------------------------ */
/* Date helpers (string-based, timezone safe)                          */
/* ------------------------------------------------------------------ */
const dayNum = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
};
/** Same calendar date `years` years away; 29 Feb becomes 28 Feb in non-leap years. */
const shiftYears = (s: string, years: number) => {
  const y = Number(s.slice(0, 4)) + years;
  let md = s.slice(4);
  if (md === '-02-29' && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) md = '-02-28';
  return `${y}${md}`;
};
/** First / last day of the calendar month `offset` months away from the month containing `s`. */
const monthBounds = (s: string, offset: number): [string, string] => {
  let y = Number(s.slice(0, 4));
  let m = Number(s.slice(5, 7)) - 1 + offset;
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  const ym = `${y}-${String(m + 1).padStart(2, '0')}`;
  const nextStart = m === 11 ? `${y + 1}-01-01` : `${y}-${String(m + 2).padStart(2, '0')}-01`;
  return [`${ym}-01`, addDays(nextStart, -1)];
};

/* ------------------------------------------------------------------ */
/* Aggregation helpers                                                  */
/* ------------------------------------------------------------------ */

/** Impression-weighted position accumulator (rows without a position are ignored). */
interface PosAcc {
  w: number;
  i: number;
}
const posAcc = (): PosAcc => ({ w: 0, i: 0 });
const addPos = (a: PosAcc, position: number, impressions: number) => {
  if (!(position > 0)) return;
  const imp = Math.max(1, impressions || 0);
  a.w += position * imp;
  a.i += imp;
};
/** Weighted average position, or 0 when there is no data (UI shows "n/a"). */
const avgPos = (a: PosAcc) => (a.i ? Number((a.w / a.i).toFixed(1)) : 0);

interface PageAgg {
  pagePath: string;
  fullUrl: string;
  category: string;
  main: string;
  sub: string;
  /** Page-level Search Console totals (Pages report numbers) when synced, else null. */
  pt: PageTotals | null;
  curSessions: number;
  prevSessions: number;
  curConversions: number;
  prevConversions: number;
  curEngaged: number;
  prevEngaged: number;
}

interface QueryAgg {
  query: string;
  isBranded: boolean;
  curClicks: number;
  prevClicks: number;
  curImp: number;
  prevImp: number;
  curPos: PosAcc;
  prevPos: PosAcc;
}

interface GscAgg {
  curClicks: number;
  prevClicks: number;
  curImp: number;
  prevImp: number;
  curBrandClicks: number;
  prevBrandClicks: number;
  curNonBrandClicks: number;
  prevNonBrandClicks: number;
  curBrandImp: number;
  prevBrandImp: number;
  curNonBrandImp: number;
  prevNonBrandImp: number;
  curBrandPos: PosAcc;
  prevBrandPos: PosAcc;
  curNonBrandPos: PosAcc;
  prevNonBrandPos: PosAcc;
  curPos: PosAcc;
  prevPos: PosAcc;
  queries: Record<string, QueryAgg>;
}

const emptyGscAgg = (): GscAgg => ({
  curClicks: 0,
  prevClicks: 0,
  curImp: 0,
  prevImp: 0,
  curBrandClicks: 0,
  prevBrandClicks: 0,
  curNonBrandClicks: 0,
  prevNonBrandClicks: 0,
  curBrandImp: 0,
  prevBrandImp: 0,
  curNonBrandImp: 0,
  prevNonBrandImp: 0,
  curBrandPos: posAcc(),
  prevBrandPos: posAcc(),
  curNonBrandPos: posAcc(),
  prevNonBrandPos: posAcc(),
  curPos: posAcc(),
  prevPos: posAcc(),
  queries: {}
});

interface Windows {
  curStart: string;
  curEnd: string;
  prevStart: string;
  prevEnd: string;
}

interface PageTotals { curClicks: number; prevClicks: number; curImp: number; prevImp: number; curPos: PosAcc; prevPos: PosAcc }
const emptyTotals = (): PageTotals => ({ curClicks: 0, prevClicks: 0, curImp: 0, prevImp: 0, curPos: posAcc(), prevPos: posAcc() });

const emptyPageAgg = (pagePath: string, fullUrl: string, category: string, main = '', sub = ''): PageAgg => ({
  pagePath,
  fullUrl,
  category,
  main,
  sub,
  pt: null,
  curSessions: 0,
  prevSessions: 0,
  curConversions: 0,
  prevConversions: 0,
  curEngaged: 0,
  prevEngaged: 0
});

const addPageRow = (p: PageAgg, m: PageMetricDaily, w: Windows) => {
  if (m.date >= w.curStart && m.date <= w.curEnd) {
    p.curSessions += m.sessions;
    p.curConversions += m.conversions;
    p.curEngaged += m.engagedSessions;
  } else if (m.date >= w.prevStart && m.date <= w.prevEnd) {
    p.prevSessions += m.sessions;
    p.prevConversions += m.conversions;
    p.prevEngaged += m.engagedSessions;
  }
};

const addGscRow = (a: GscAgg, g: GscQueryMetricDaily, w: Windows) => {
  const isCur = g.date >= w.curStart && g.date <= w.curEnd;
  const isPrev = !isCur && g.date >= w.prevStart && g.date <= w.prevEnd;
  if (!isCur && !isPrev) return;
  if (!a.queries[g.query]) {
    a.queries[g.query] = {
      query: g.query,
      isBranded: g.isBranded,
      curClicks: 0,
      prevClicks: 0,
      curImp: 0,
      prevImp: 0,
      curPos: posAcc(),
      prevPos: posAcc()
    };
  }
  const q = a.queries[g.query];
  if (isCur) {
    a.curClicks += g.clicks;
    a.curImp += g.impressions;
    addPos(a.curPos, g.position, g.impressions);
    if (g.isBranded) {
      a.curBrandClicks += g.clicks;
      a.curBrandImp += g.impressions;
      addPos(a.curBrandPos, g.position, g.impressions);
    } else {
      a.curNonBrandClicks += g.clicks;
      a.curNonBrandImp += g.impressions;
      addPos(a.curNonBrandPos, g.position, g.impressions);
    }
    q.curClicks += g.clicks;
    q.curImp += g.impressions;
    addPos(q.curPos, g.position, g.impressions);
  } else {
    a.prevClicks += g.clicks;
    a.prevImp += g.impressions;
    addPos(a.prevPos, g.position, g.impressions);
    if (g.isBranded) {
      a.prevBrandClicks += g.clicks;
      a.prevBrandImp += g.impressions;
      addPos(a.prevBrandPos, g.position, g.impressions);
    } else {
      a.prevNonBrandClicks += g.clicks;
      a.prevNonBrandImp += g.impressions;
      addPos(a.prevNonBrandPos, g.position, g.impressions);
    }
    q.prevClicks += g.clicks;
    q.prevImp += g.impressions;
    addPos(q.prevPos, g.position, g.impressions);
  }
};

const pct = (num: number, den: number, d = 1) => (den > 0 ? Number(((num / den) * 100).toFixed(d)) : 0);

/**
 * Builds the full diagnosis item for one page from aggregated GA4 + GSC data.
 * Every number comes from stored metrics; fields without data are 0 (shown as "n/a").
 * `queryMode` 'losing' lists queries that lost clicks; 'top' lists the page's top queries.
 */
function buildPageItem(
  p: PageAgg,
  gscData: GscAgg,
  labels: { dateRangeLabel: string; comparisonPeriodLabel: string; windows?: [string, string, string, string] },
  queryMode: 'losing' | 'top' = 'losing'
): DecliningPageItem {
  // Page-level Search Console totals (the Pages report) replace the sums of the query rows, which leave out anonymised queries.
  if (p.pt) {
    gscData.curClicks = p.pt.curClicks;
    gscData.prevClicks = p.pt.prevClicks;
    gscData.curImp = p.pt.curImp;
    gscData.prevImp = p.pt.prevImp;
    gscData.curPos = p.pt.curPos;
    gscData.prevPos = p.pt.prevPos;
  }
  const sessionChange = p.curSessions - p.prevSessions;
  const sessionLoss = Math.max(0, -sessionChange);
  const sessionDrop = p.prevSessions > 0 ? Number(((sessionLoss / p.prevSessions) * 100).toFixed(1)) : 0;
  const clickLoss = Math.max(0, gscData.prevClicks - gscData.curClicks);
  const clickDrop = gscData.prevClicks > 0 ? Number(((clickLoss / gscData.prevClicks) * 100).toFixed(1)) : 0;
  // The loss is told in sessions when sessions fell, else in clicks.
  const lossMetric: 'sessions' | 'clicks' = sessionLoss > 0 || clickLoss === 0 ? 'sessions' : 'clicks';
  const absoluteLoss = lossMetric === 'sessions' ? sessionLoss : clickLoss;
  const dropPct = lossMetric === 'sessions' ? sessionDrop : clickDrop;

  const curCtr = pct(gscData.curClicks, gscData.curImp, 2);
  const prevCtr = pct(gscData.prevClicks, gscData.prevImp, 2);
  const curAvgPos = avgPos(gscData.curPos);
  const prevAvgPos = avgPos(gscData.prevPos);

  const convLoss = Math.max(0, p.prevConversions - p.curConversions);

  // Priority score (0 to 100): size of the loss (log scale, so small sites rank too), depth of the drop,
  // the page's previous volume and lost conversions. The larger of the session and click views counts.
  const logPart = (n: number) => Math.min(100, 25 * Math.log10(1 + Math.max(0, n)));
  const lossPart = Math.max(logPart(sessionLoss), logPart(clickLoss)) * 0.4;
  const dropPctPart = Math.min(100, Math.max(sessionDrop, clickDrop)) * 0.35;
  const baseVolumePart = Math.max(logPart(p.prevSessions), logPart(gscData.prevClicks)) * 0.15;
  const convPart = Math.min(100, convLoss * 15) * 0.1;

  const rawScore = Math.round(lossPart + dropPctPart + baseVolumePart + convPart);
  const priorityScore = Math.max(1, Math.min(99, rawScore));

  let priorityLevel: DecliningPriority = 'low';
  if (priorityScore >= 70) priorityLevel = 'critical';
  else if (priorityScore >= 50) priorityLevel = 'high';
  else if (priorityScore >= 30) priorityLevel = 'medium';

  // Queries (positions are impression-weighted; 0 = no data in that period)
  const allQueries = Object.values(gscData.queries).map(q => ({
    query: q.query,
    isBranded: q.isBranded,
    previousClicks: q.prevClicks,
    currentClicks: q.curClicks,
    clickLoss: q.prevClicks - q.curClicks,
    previousPosition: avgPos(q.prevPos),
    currentPosition: avgPos(q.curPos)
  }));
  const queryList =
    queryMode === 'losing'
      ? allQueries
          .filter(q => q.clickLoss > 0)
          .sort((a, b) => b.clickLoss - a.clickLoss)
          .slice(0, 8)
      : allQueries
          .filter(q => q.currentClicks > 0 || q.previousClicks > 0)
          .sort((a, b) => b.currentClicks + b.previousClicks - (a.currentClicks + a.previousClicks))
          .slice(0, 8);

  // Brand vs Non-Brand Detailed Metrics
  const brandLoss = Math.max(0, gscData.prevBrandClicks - gscData.curBrandClicks);
  const brandLossPct = pct(brandLoss, gscData.prevBrandClicks);
  const brandImpLoss = Math.max(0, gscData.prevBrandImp - gscData.curBrandImp);
  const brandImpLossPct = pct(brandImpLoss, gscData.prevBrandImp);
  const brandCtr = pct(gscData.curBrandClicks, gscData.curBrandImp, 2);
  const prevBrandCtr = pct(gscData.prevBrandClicks, gscData.prevBrandImp, 2);
  const brandAvgPosition = avgPos(gscData.curBrandPos);
  const prevBrandAvgPosition = avgPos(gscData.prevBrandPos);
  const brandQueriesCount = Object.values(gscData.queries).filter(q => q.isBranded).length;

  const nonBrandLoss = Math.max(0, gscData.prevNonBrandClicks - gscData.curNonBrandClicks);
  const nonBrandLossPct = pct(nonBrandLoss, gscData.prevNonBrandClicks);
  const nonBrandImpLoss = Math.max(0, gscData.prevNonBrandImp - gscData.curNonBrandImp);
  const nonBrandImpLossPct = pct(nonBrandImpLoss, gscData.prevNonBrandImp);
  const nonBrandCtr = pct(gscData.curNonBrandClicks, gscData.curNonBrandImp, 2);
  const prevNonBrandCtr = pct(gscData.prevNonBrandClicks, gscData.prevNonBrandImp, 2);
  const nonBrandAvgPosition = avgPos(gscData.curNonBrandPos);
  const prevNonBrandAvgPosition = avgPos(gscData.prevNonBrandPos);
  const nonBrandQueriesCount = Object.values(gscData.queries).filter(q => !q.isBranded).length;

  // CTR vs Impression vs Position matrix (rule-based)
  const ctrChangeRatio = prevCtr > 0 ? curCtr / prevCtr : 1;
  const impChangeRatio = gscData.prevImp > 0 ? gscData.curImp / gscData.prevImp : 1;
  const hasPositions = curAvgPos > 0 && prevAvgPos > 0;
  const posDropDelta = hasPositions ? curAvgPos - prevAvgPos : 0;

  let ctrStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved' = 'stable';
  if (ctrChangeRatio < 0.7) ctrStatus = 'severe_drop';
  else if (ctrChangeRatio < 0.9) ctrStatus = 'mild_drop';
  else if (ctrChangeRatio > 1.05) ctrStatus = 'improved';

  let impressionsStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved' = 'stable';
  if (impChangeRatio < 0.7) impressionsStatus = 'severe_drop';
  else if (impChangeRatio < 0.9) impressionsStatus = 'mild_drop';
  else if (impChangeRatio > 1.05) impressionsStatus = 'improved';

  let rankingStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved' = 'stable';
  if (posDropDelta > 3.0) rankingStatus = 'severe_drop';
  else if (posDropDelta > 1.0) rankingStatus = 'mild_drop';
  else if (posDropDelta < -0.5) rankingStatus = 'improved';

  const hasGsc = gscData.curImp > 0 || gscData.prevImp > 0;

  let primaryFactor: 'ctr_collapse' | 'impression_decay' | 'ranking_drop' | 'mixed_decay' = 'mixed_decay';
  let primaryFactorLabel = hasGsc ? 'Mixed signals' : 'No Search Console data for this page';
  let factorExplanation = hasGsc
    ? 'No single search metric explains the change; positions, impressions and CTR moved together or only slightly.'
    : 'Search Console has no rows for this page in these periods, so the search-side cause cannot be assessed.';

  if (ctrStatus === 'severe_drop' && (impressionsStatus === 'stable' || impressionsStatus === 'improved')) {
    primaryFactor = 'ctr_collapse';
    primaryFactorLabel = 'CTR drop with stable impressions';
    factorExplanation = `Impressions held steady but CTR fell from ${prevCtr}% to ${curCtr}%. Possible causes to check: a new AI Overview or other SERP feature above the result, a weaker title/meta snippet, or an outdated date in the snippet.`;
  } else if (rankingStatus === 'severe_drop' || (posDropDelta > 2 && impChangeRatio < 0.8)) {
    primaryFactor = 'ranking_drop';
    primaryFactorLabel = 'Average position fell';
    factorExplanation = `Average position moved from ${prevAvgPos} to ${curAvgPos} (impression-weighted). Possible causes to check: competitor content updates or a Google algorithm update.`;
  } else if (impressionsStatus === 'severe_drop' && ctrStatus !== 'severe_drop') {
    primaryFactor = 'impression_decay';
    primaryFactorLabel = 'Impressions fell';
    factorExplanation = `Impressions fell from ${gscData.prevImp.toLocaleString()} to ${gscData.curImp.toLocaleString()}. Possible causes to check: seasonality, lost long-tail visibility, or searchers moving to other queries.`;
  }

  // Hypotheses to check manually (not detected from SERP data).
  const serpFeatureShifts: string[] = [];
  if (primaryFactor === 'ctr_collapse') {
    serpFeatureShifts.push(
      'Check if an AI Overview now shows above the result',
      'Check if People Also Ask / other features were added',
      'Check if the snippet shows an old date'
    );
  } else if (primaryFactor === 'ranking_drop') {
    serpFeatureShifts.push(
      'Check for newer competitor pages on the lost queries',
      'Check if forum / UGC results (e.g. Reddit) now rank higher',
      'Check if a featured snippet was lost'
    );
  } else if (hasGsc) {
    serpFeatureShifts.push('Check for seasonal / demand changes (Google Trends)', 'Check if video or other SERP features were added');
  }

  // Remediation Roadmap
  const lostQuery = queryList[0]?.query;
  const queryNames = queryList.map(q => q.query).slice(0, 2);
  const actionPlan = [
    {
      title: 'Title Tag & Hook Optimization',
      category: 'CTR Optimization',
      priority: (primaryFactor === 'ctr_collapse' ? 'critical' : 'high') as 'critical' | 'high' | 'medium',
      action: `Update <title> and meta description for ${p.pagePath}. Include an updated value proposition${lostQuery ? ` and target the query "${lostQuery}"` : ''}.`
    },
    {
      title: 'Content Depth & Freshness Audit',
      category: 'Content Refresh',
      priority: (primaryFactor === 'ranking_drop' ? 'critical' : 'high') as 'critical' | 'high' | 'medium',
      action: queryNames.length
        ? `Expand core sections addressing search intent for "${queryNames.join('" & "')}". Add structured comparison tables and FAQ schema where relevant.`
        : 'Review the page against current search intent. Add structured comparison tables and FAQ schema where relevant.'
    },
    {
      title: 'Internal Linking Boost',
      category: 'Technical & Architecture',
      priority: 'medium' as 'critical' | 'high' | 'medium',
      action: `Add 3-5 contextual internal links from high-authority parent pages to ${p.pagePath} using exact/partial anchor variations.`
    }
  ];

  // Suggested action logic
  let suggestedAction = 'Review search intent and update main sections';
  if (primaryFactor === 'ctr_collapse') {
    suggestedAction = 'CTR dropped: revamp meta title, test a stronger hook & structured data';
  } else if (dropPct > 45 && lostQuery) {
    suggestedAction = `Pillar refresh: recover rankings on "${lostQuery}"`;
  } else if (hasPositions && curAvgPos > prevAvgPos + 3) {
    suggestedAction = 'Re-optimize Title tag, H1 & schema to regain ranking';
  } else if (p.category === 'Features' || p.category === 'Pricing') {
    suggestedAction = 'High-value commercial page: audit intent & internal links';
  }

  const research: PageResearchBreakdown = {
    brandClicks: gscData.curBrandClicks,
    prevBrandClicks: gscData.prevBrandClicks,
    brandLoss,
    brandLossPct,
    brandImpressions: gscData.curBrandImp,
    prevBrandImpressions: gscData.prevBrandImp,
    brandImpLoss,
    brandImpLossPct,
    brandCtr,
    prevBrandCtr,
    brandAvgPosition,
    prevBrandAvgPosition,
    brandQueriesCount,

    nonBrandClicks: gscData.curNonBrandClicks,
    prevNonBrandClicks: gscData.prevNonBrandClicks,
    nonBrandLoss,
    nonBrandLossPct,
    nonBrandImpressions: gscData.curNonBrandImp,
    prevNonBrandImpressions: gscData.prevNonBrandImp,
    nonBrandImpLoss,
    nonBrandImpLossPct,
    nonBrandCtr,
    prevNonBrandCtr,
    nonBrandAvgPosition,
    prevNonBrandAvgPosition,
    nonBrandQueriesCount,

    // Clicks and impressions together; small ups and downs do not count.
    isBrandDeclining: segmentTrend({ clicks: gscData.curBrandClicks, prevClicks: gscData.prevBrandClicks, imp: gscData.curBrandImp, prevImp: gscData.prevBrandImp }) === 'declining',
    isNonBrandDeclining: segmentTrend({ clicks: gscData.curNonBrandClicks, prevClicks: gscData.prevNonBrandClicks, imp: gscData.curNonBrandImp, prevImp: gscData.prevNonBrandImp }) === 'declining',
    ctrStatus,
    impressionsStatus,
    rankingStatus,
    primaryFactor,
    primaryFactorLabel,
    factorExplanation,
    serpFeatureShifts,
    actionPlan
  };

  return {
    pageUrl: p.fullUrl,
    cleanPath: p.pagePath,
    pageCategory: p.category,
    mainCategory: p.main || undefined,
    subCategory: p.sub || undefined,
    lossMetric,
    currentSessions: p.curSessions,
    previousSessions: p.prevSessions,
    sessionChange,
    absoluteLoss,
    dropPercentage: dropPct,
    currentClicks: gscData.curClicks,
    previousClicks: gscData.prevClicks,
    clickChange: gscData.curClicks - gscData.prevClicks,
    currentImpressions: gscData.curImp,
    previousImpressions: gscData.prevImp,
    currentCtr: curCtr,
    previousCtr: prevCtr,
    currentAvgPosition: curAvgPos,
    previousAvgPosition: prevAvgPos,
    conversionsLoss: convLoss,
    priorityScore,
    priorityLevel,
    suggestedAction,
    topLosingQueries: queryList,
    research,
    dateRangeLabel: labels.dateRangeLabel,
    comparisonPeriodLabel: labels.comparisonPeriodLabel,
    windows: labels.windows
  };
}

/**
 * Builds the diagnosis item for a single page over explicit windows, from stored
 * GA4 + GSC metrics, without the "is it declining" thresholds.
 */
export function computePageItem(
  websiteId: string,
  cleanPath: string,
  cur: [string, string],
  prev: [string, string],
  opts: { fullUrl?: string; category?: string; queryMode?: 'losing' | 'top' } = {}
): DecliningPageItem {
  const w: Windows = { curStart: cur[0], curEnd: cur[1], prevStart: prev[0], prevEnd: prev[1] };
  const key = pathKey(cleanPath);
  const pageRows = storage.getSeoPageMetrics(websiteId).filter(m => pathKey(m.pagePath || m.cleanPath) === key);
  const gscRows = storage.getGscMetrics(websiteId).filter(g => pathKey(g.cleanPath || g.pageUrl) === key);
  const fullUrl = opts.fullUrl || pageRows[0]?.fullUrl || gscRows[0]?.pageUrl || cleanPath;
  const cls = classifyPage(websiteId, key, fullUrl);
  const p = emptyPageAgg(cleanPath, fullUrl, opts.category || categoryLabel(cls), cls.main, cls.sub);
  pageRows.forEach(m => addPageRow(p, m, w));
  const g = emptyGscAgg();
  gscRows.forEach(r => addGscRow(g, r, w));
  const pd = storage.getSearchExtras(websiteId)?.pageDaily?.rows;
  if (pd?.length) {
    p.pt = emptyTotals();
    for (const r of pd) if (r[1] === key) addTotalsRow(p.pt, r, w);
  }
  return buildPageItem(p, g, { dateRangeLabel: `${w.curStart} to ${w.curEnd}`, comparisonPeriodLabel: `${w.prevStart} to ${w.prevEnd}`, windows: [w.curStart, w.curEnd, w.prevStart, w.prevEnd] }, opts.queryMode || 'top');
}

const addTotalsRow = (t: PageTotals, r: [string, string, number, number, number | null], w: Windows) => {
  const d = r[0];
  if (d >= w.curStart && d <= w.curEnd) {
    t.curClicks += r[2];
    t.curImp += r[3];
    if (r[4]) addPos(t.curPos, r[4], r[3]);
  } else if (d >= w.prevStart && d <= w.prevEnd) {
    t.prevClicks += r[2];
    t.prevImp += r[3];
    if (r[4]) addPos(t.prevPos, r[4], r[3]);
  }
};

/** Resolves the current / comparison windows for the declining-pages filters. */
function resolveWindows(options: DecliningPagesFilterOptions, maxDateStr: string): Windows {
  if (options.period === 'custom' && options.customStartDate && options.customEndDate) {
    const curStart = options.customStartDate;
    const curEnd = options.customEndDate;
    if (options.comparisonStartDate && options.comparisonEndDate) {
      return { curStart, curEnd, prevStart: options.comparisonStartDate, prevEnd: options.comparisonEndDate };
    }
    if (options.comparisonMode === 'yoy') {
      return { curStart, curEnd, prevStart: shiftYears(curStart, -1), prevEnd: shiftYears(curEnd, -1) };
    }
    // Previous period with matching day span
    const span = Math.max(1, dayNum(curEnd) - dayNum(curStart));
    const prevEnd = addDays(curStart, -1);
    return { curStart, curEnd, prevStart: addDays(prevEnd, -span), prevEnd };
  }

  if (options.period === 'last_month') {
    // Current period: the last full calendar month before the latest data date
    const [curStart, curEnd] = monthBounds(maxDateStr, -1);
    if (options.comparisonStartDate && options.comparisonEndDate) {
      return { curStart, curEnd, prevStart: options.comparisonStartDate, prevEnd: options.comparisonEndDate };
    }
    if (options.comparisonMode === 'yoy') {
      const [prevStart, prevEnd] = monthBounds(shiftYears(curStart, -1), 0);
      return { curStart, curEnd, prevStart, prevEnd };
    }
    const [prevStart, prevEnd] = monthBounds(maxDateStr, -2);
    return { curStart, curEnd, prevStart, prevEnd };
  }

  let periodDays = 28;
  if (options.period === '7d') periodDays = 7;
  else if (options.period === '14d') periodDays = 14;

  const [curStart, curEnd, compStart, compEnd] = rollingWindow(periodDays, maxDateStr);
  if (options.comparisonStartDate && options.comparisonEndDate) {
    return { curStart, curEnd, prevStart: options.comparisonStartDate, prevEnd: options.comparisonEndDate };
  }
  if (options.comparisonMode === 'yoy') {
    return { curStart, curEnd, prevStart: shiftYears(curStart, -1), prevEnd: shiftYears(curEnd, -1) };
  }
  return { curStart, curEnd, prevStart: compStart, prevEnd: compEnd };
}

export interface CategoryTotals { id: string; name: string; level: 'main' | 'sub'; parent: string; pages: number; declining: number; curSessions: number; prevSessions: number; curClicks: number; prevClicks: number }

type DecliningResult = ReturnType<typeof computeDecliningPagesNow>;
const declineCache = new Map<string, DecliningResult>();

/**
 * Declining pages for a project. The same answer is asked for by several screens (dashboard, declining pages,
 * insights, activities): results are kept until the GA4, Search Console or category data changes.
 * Callers must not modify the returned items.
 */
const declineKey = (websiteId: string, options: DecliningPagesFilterOptions) =>
  [websiteId, storage.siteDataVersion(websiteId), storage.dataVersion('sitelift_category_rules'), storage.dataVersion('sitelift_websites'), scopeVersion(), storage.dataVersion('sitelift_hidden_pages'), (storage.getSettings().seoChannels || []).join(','), JSON.stringify(options)].join('|');

/** The cached result when there is one (nothing is computed). */
export const peekDecliningPages = (websiteId: string, options: DecliningPagesFilterOptions): DecliningResult | undefined => declineCache.get(declineKey(websiteId, options));

export function computeDecliningPages(websiteId: string, options: DecliningPagesFilterOptions): DecliningResult {
  const key = declineKey(websiteId, options);
  const hit = declineCache.get(key);
  if (hit) {
    declineCache.delete(key);
    declineCache.set(key, hit); // most recently used last
    return hit;
  }
  const out = computeDecliningPagesNow(websiteId, options);
  declineCache.set(key, out);
  if (declineCache.size > 16) declineCache.delete(declineCache.keys().next().value as string);
  return out;
}

const starts = new Map<string, { v: string; ga: string; gsc: string }>();
/** First day with page-level data per source ('' = none). The site totals can go back further. */
export function pageDataStart(siteId: string): { ga: string; gsc: string } {
  const v = storage.siteDataVersion(siteId);
  const hit = starts.get(siteId);
  if (hit?.v === v) return hit;
  let ga = '', gsc = '';
  for (const m of storage.getSeoPageMetrics(siteId)) if (!ga || m.date < ga) ga = m.date;
  const pd = storage.getSearchExtras(siteId)?.pageDaily?.rows;
  if (pd?.length) { for (const r of pd) if (!gsc || r[0] < gsc) gsc = r[0]; }
  else for (const g of storage.getGscMetrics(siteId)) if (!gsc || g.date < gsc) gsc = g.date;
  const out = { v, ga, gsc };
  starts.set(siteId, out);
  return out;
}

/** False when no page-level data reaches the previous period, so a count of 0 would be wrong. */
export function canCompareDeclines(siteId: string, period: { prevTo: string }): boolean {
  const s = pageDataStart(siteId);
  return [s.ga, s.gsc].some(d => d && d <= period.prevTo);
}

/** Why page-level numbers cannot be compared for the period ('' when they can). */
export function historyNote(siteId: string, period: ResolvedPeriod): string {
  const s = pageDataStart(siteId);
  const late = ([['GA4', s.ga], ['Search Console', s.gsc]] as const).filter(([, d]) => d && d > addDays(period.prevFrom, 2));
  if (!late.length) return '';
  const from = late.length === 2 && late[0][1] === late[1][1] ? `page data starts on ${dayLabel(late[0][1])}` : late.map(([n, d]) => `${n} page data starts on ${dayLabel(d)}`).join(' and ');
  return `Not enough history: ${from}, and this comparison needs data from ${dayLabel(period.prevFrom)}. ${canCompareDeclines(siteId, period) ? 'Some declining pages can be missing.' : 'Declining pages cannot be found for this period.'}`;
}

function computeDecliningPagesNow(
  websiteId: string,
  options: DecliningPagesFilterOptions
): {
  items: DecliningPageItem[];
  summary: {
    totalDecliningPages: number;
    totalTrafficLoss: number;
    avgDropPercentage: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
    /** The windows the engine actually used (after presets, YoY and custom comparison are resolved). */
    dateRangeLabel: string;
    comparisonPeriodLabel: string;
    curStartStr: string;
    curEndStr: string;
    prevStartStr: string;
    prevEndStr: string;
    /** Clicks lost by the declining pages. */
    totalClickLoss: number;
    /** Pages in scope with data. */
    pagesChecked: number;
    /** Where the click numbers come from: page-level rows (Pages report) or query rows. */
    clicksFrom: 'queries' | 'pages';
  };
  /** Totals per main and sub category over every page in scope. */
  categories: CategoryTotals[];
} {
  const pageMetrics = storage.getSeoPageMetrics(websiteId);
  const gscMetrics = storage.getGscMetrics(websiteId);

  // Determine date ranges
  const maxDateStr = dataEndDate(pageMetrics.map(m => m.date));
  const w = resolveWindows(options, maxDateStr);
  const curStartStr = w.curStart;
  const curEndStr = w.curEnd;
  const prevStartStr = w.prevStart;
  const prevEndStr = w.prevEnd;

  const dateRangeLabel = `${curStartStr} to ${curEndStr}`;
  const comparisonPeriodLabel = `${prevStartStr} to ${prevEndStr}`;

  // Every page with data, keyed by its normalised path (no query, hash or trailing slash), so "/a" and "/a/"
  // and the GA4 and Search Console rows of one page are counted together.
  const pageMap = new Map<string, PageAgg>();
  const scopeMemo = new Map<string, boolean>();
  const hidden = new Set(storage.getHiddenPagePaths(websiteId).map(pathKey));
  const allowed = (raw: string, key: string): boolean => {
    let ok = scopeMemo.get(raw);
    if (ok === undefined) {
      ok = key.startsWith('/') && !hidden.has(key) && (options.ignoreScope || inScope(websiteId, raw).inScope);
      scopeMemo.set(raw, ok);
    }
    return ok;
  };
  const urlNeedle = (options.urlContains || '').toLowerCase();
  const pageFor = (key: string, fullUrl: string): PageAgg | null => {
    let p = pageMap.get(key);
    if (p) return p;
    if (urlNeedle && !key.toLowerCase().includes(urlNeedle)) return null;
    const cls = classifyPage(websiteId, key, fullUrl);
    p = emptyPageAgg(key, fullUrl, categoryLabel(cls), cls.main, cls.sub);
    // Pages of other categories still count in the per-category totals; they are only left out of the list.
    if (!matchesCategory(cls, options.pageCategory)) otherCategory.add(key);
    pageMap.set(key, p);
    return p;
  };
  const skipped = new Map<string, null>();
  const otherCategory = new Set<string>();

  // No rows at all in the current window (a month that just started): nothing can be called a decline yet.
  let gaNow = false, gscNow = false;
  pageMetrics.forEach(m => {
    if (!gaNow && m.date >= curStartStr && m.date <= curEndStr) gaNow = true;
    if (options.source && options.source !== 'all' && m.source !== options.source) return;
    if (options.medium && options.medium !== 'all' && m.medium !== options.medium) return;
    if (options.channelGroup && options.channelGroup !== 'all' && m.channelGroup !== options.channelGroup) return;
    if (options.country && options.country !== 'all' && m.country !== options.country) return;
    if (options.device && options.device !== 'all' && m.device !== options.device) return;
    const raw = m.pagePath || m.cleanPath || '';
    const key = pathKey(raw);
    if (skipped.has(key) || !allowed(raw, key)) return;
    const p = pageFor(key, m.fullUrl);
    if (!p) { skipped.set(key, null); return; }
    addPageRow(p, m, w);
  });

  // Search Console clicks per page: the page-level daily rows when synced (they match the Pages report),
  // else the query rows (which leave out anonymised queries).
  // Page-level rows have no query, so a brand filter uses the query rows.
  const byBrand = !!options.brandedFilter && options.brandedFilter !== 'all';
  const pageDaily = byBrand ? undefined : storage.getSearchExtras(websiteId)?.pageDaily?.rows;
  const queryTotals = !pageDaily?.length;
  if (pageDaily?.length) {
    for (const r of pageDaily) {
      if (!gscNow && r[0] >= curStartStr && r[0] <= curEndStr) gscNow = true;
      const key = r[1];
      if (skipped.has(key) || !allowed(key, key)) continue;
      const p = pageFor(key, '');
      if (!p) { skipped.set(key, null); continue; }
      addTotalsRow(p.pt || (p.pt = emptyTotals()), r, w);
    }
  }

  // Query rows: per-page query detail (and the click totals when there are no page-level rows).
  const gscByKey = new Map<string, GscQueryMetricDaily[]>();
  gscMetrics.forEach(g => {
    if (queryTotals && !gscNow && g.date >= curStartStr && g.date <= curEndStr) gscNow = true;
    if (options.brandedFilter === 'branded' && !g.isBranded) return;
    if (options.brandedFilter === 'non_branded' && g.isBranded) return;
    if (options.keywordCategory && options.keywordCategory !== 'all' && g.category !== options.keywordCategory) return;
    if (options.country && options.country !== 'all' && g.country !== options.country) return;
    if (options.device && options.device !== 'all' && g.device !== options.device) return;
    const raw = g.pageUrl || g.cleanPath || '';
    const key = pathKey(raw);
    if (skipped.has(key) || !allowed(raw, key)) return;
    const p = pageFor(key, g.pageUrl || '');
    if (!p) { skipped.set(key, null); return; }
    if (!p.fullUrl && g.pageUrl) p.fullUrl = g.pageUrl;
    const list = gscByKey.get(key);
    if (list) list.push(g);
    else gscByKey.set(key, [g]);
    if (queryTotals && g.date >= w.prevStart && g.date <= w.curEnd) {
      const t = p.pt || (p.pt = emptyTotals());
      addTotalsRow(t, [g.date, key, g.clicks, g.impressions, g.position || null], w);
    }
  });

  // Sessions cannot be split by query: with a brand filter only the clicks count.
  const basis = byBrand ? 'clicks' : options.basis || 'either';
  const minPrev = options.minPrevSessions ?? 10;
  const minLoss = options.minSessionLoss ?? 5;
  const minPrevClicks = options.minPrevClicks ?? 10;
  const minClickLoss = options.minClickLoss ?? 5;
  const minDropPct = options.minDropPct ?? 10;
  const fell = (prev: number, cur: number, minP: number, minL: number) => prev >= minP && prev - cur >= minL && ((prev - cur) / prev) * 100 >= minDropPct;

  const items: DecliningPageItem[] = [];
  const catTotals = new Map<string, CategoryTotals>();
  const addCat = (name: string, level: 'main' | 'sub', parent: string, p: PageAgg, declining: boolean) => {
    const id = level + ':' + name;
    let c = catTotals.get(id);
    if (!c) catTotals.set(id, (c = { id, name, level, parent, pages: 0, declining: 0, curSessions: 0, prevSessions: 0, curClicks: 0, prevClicks: 0 }));
    c.pages++;
    if (declining) c.declining++;
    c.curSessions += p.curSessions;
    c.prevSessions += p.prevSessions;
    c.curClicks += p.pt?.curClicks || 0;
    c.prevClicks += p.pt?.prevClicks || 0;
  };

  pageMap.forEach(p => {
    const bySessions = gaNow && fell(p.prevSessions, p.curSessions, minPrev, minLoss);
    const byClicks = gscNow && !!p.pt && fell(p.pt.prevClicks, p.pt.curClicks, minPrevClicks, minClickLoss);
    const declining = basis === 'sessions' ? bySessions : basis === 'clicks' ? byClicks : bySessions || byClicks;
    const hasData = p.curSessions || p.prevSessions || p.pt?.curClicks || p.pt?.prevClicks || p.pt?.curImp || p.pt?.prevImp;
    if (hasData) {
      addCat(p.main, 'main', '', p, declining);
      if (p.sub) addCat(p.sub, 'sub', p.main, p, declining);
    }
    if (!declining || otherCategory.has(p.pagePath)) return;
    const g = emptyGscAgg();
    (gscByKey.get(p.pagePath) || []).forEach(r => addGscRow(g, r, w));
    const item = buildPageItem(p, g, { dateRangeLabel, comparisonPeriodLabel, windows: [curStartStr, curEndStr, prevStartStr, prevEndStr] }, 'losing');
    item.declinedBoth = bySessions && byClicks;
    if (basis === 'clicks' || (!bySessions && byClicks)) {
      item.lossMetric = 'clicks';
      item.absoluteLoss = Math.max(0, item.previousClicks - item.currentClicks);
      item.dropPercentage = item.previousClicks > 0 ? Number(((item.absoluteLoss / item.previousClicks) * 100).toFixed(1)) : 0;
    } else {
      item.lossMetric = 'sessions';
      item.absoluteLoss = Math.max(0, p.prevSessions - p.curSessions);
      item.dropPercentage = p.prevSessions > 0 ? Number(((item.absoluteLoss / p.prevSessions) * 100).toFixed(1)) : 0;
    }
    items.push(item);
  });

  // Sort items
  const sortBy = options.sortBy || 'priority_score';
  const sortDir = options.sortDirection || 'desc';

  items.sort((a, b) => {
    let valA = 0;
    let valB = 0;
    if (sortBy === 'priority_score') {
      valA = a.priorityScore;
      valB = b.priorityScore;
    } else if (sortBy === 'absolute_loss') {
      valA = a.absoluteLoss;
      valB = b.absoluteLoss;
    } else if (sortBy === 'drop_pct') {
      valA = a.dropPercentage;
      valB = b.dropPercentage;
    } else if (sortBy === 'current_sessions') {
      valA = a.currentSessions;
      valB = b.currentSessions;
    } else if (sortBy === 'previous_sessions') {
      valA = a.previousSessions;
      valB = b.previousSessions;
    }

    return sortDir === 'asc' ? valA - valB : valB - valA;
  });

  const totalTrafficLoss = byBrand || !gaNow ? 0 : items.reduce((acc, curr) => acc + Math.max(0, curr.previousSessions - curr.currentSessions), 0);
  const totalClickLoss = !gscNow ? 0 : items.reduce((acc, curr) => acc + Math.max(0, curr.previousClicks - curr.currentClicks), 0);
  const avgDropPercentage =
    items.length > 0 ? Number((items.reduce((acc, curr) => acc + curr.dropPercentage, 0) / items.length).toFixed(1)) : 0;

  const summary = {
    totalDecliningPages: items.length,
    totalTrafficLoss,
    avgDropPercentage,
    criticalCount: items.filter(i => i.priorityLevel === 'critical').length,
    highCount: items.filter(i => i.priorityLevel === 'high').length,
    mediumCount: items.filter(i => i.priorityLevel === 'medium').length,
    lowCount: items.filter(i => i.priorityLevel === 'low').length,
    dateRangeLabel,
    comparisonPeriodLabel,
    curStartStr,
    curEndStr,
    prevStartStr,
    prevEndStr,
    totalClickLoss,
    pagesChecked: pageMap.size,
    clicksFrom: (queryTotals ? 'queries' : 'pages') as 'queries' | 'pages'
  };

  const categories = Array.from(catTotals.values()).sort((a, b) => (a.level === b.level ? b.prevSessions + b.prevClicks - (a.prevSessions + a.prevClicks) : a.level === 'main' ? -1 : 1));
  return { items, summary, categories };
}
