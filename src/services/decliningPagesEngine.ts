import { addDays, dataEndDate, rollingWindow } from '../utils/dates';
import { PageMetricDaily, GscQueryMetricDaily, DecliningPageItem, DecliningPriority, PageResearchBreakdown, CategoryRule } from '../types';
import { storage } from './storage';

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
  sortBy?: 'priority_score' | 'absolute_loss' | 'drop_pct' | 'current_sessions' | 'previous_sessions';
  sortDirection?: 'asc' | 'desc';
}

/**
 * Matches a string against pattern with given MatchType
 */
export function evaluateRuleMatch(
  value: string,
  pattern: string,
  matchType: 'contains' | 'starts_with' | 'ends_with' | 'regex' | 'exact' | 'glob' | 'query_param'
): boolean {
  if (!value || !pattern) return false;
  const v = value.trim().toLowerCase();
  const p = pattern.trim().toLowerCase();

  switch (matchType) {
    case 'contains':
      return v.includes(p);
    case 'starts_with':
      return v.startsWith(p);
    case 'ends_with':
      return v.endsWith(p);
    case 'exact':
      return v === p;
    case 'glob': {
      try {
        // Convert glob wildcard * to .* and ? to .
        const escaped = p.replace(/[-/\\^$+?.()|[\]{}]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.');
        return new RegExp(`^${escaped}$`, 'i').test(v);
      } catch {
        return v.includes(p.replace(/\*/g, ''));
      }
    }
    case 'query_param': {
      // Check query parameter match e.g. "category=seo" or "utm_source"
      try {
        if (p.includes('=')) {
          const [key, expectedVal] = p.split('=');
          return v.includes(`${key.trim()}=${expectedVal?.trim()}`);
        }
        return v.includes(`?${p}`) || v.includes(`&${p}`);
      } catch {
        return v.includes(p);
      }
    }
    case 'regex': {
      try {
        return new RegExp(pattern.trim(), 'i').test(value);
      } catch {
        return false;
      }
    }
    default:
      return v.includes(p);
  }
}

/**
 * Evaluates the website's per-property Category Rules to classify any URL path
 */
/**
 * The project's active rules in priority order, worked out once per rules list (the stored list keeps its identity
 * until it is saved), plus a cache of answers: screens classify the same pages thousands of times per render.
 */
let ruleSets: { version: string; src: object; bySite: Map<string, { active: CategoryRule[]; answers: Map<string, string> }> } | null = null;
function activeRulesFor(websiteId: string): { active: CategoryRule[]; answers: Map<string, string> } {
  const all = storage.getCategoryRules();
  const version = storage.dataVersion('sitelift_category_rules');
  if (!ruleSets || ruleSets.version !== version || ruleSets.src !== all) ruleSets = { version, src: all, bySite: new Map() };
  const bySite = ruleSets.bySite;
  let set = bySite.get(websiteId);
  if (!set) {
    const active = all.filter(r => r.websiteId === websiteId && r.isActive !== false).sort((a, b) => a.priority - b.priority);
    bySite.set(websiteId, (set = { active, answers: new Map() }));
  }
  return set;
}

export function resolvePageCategory(
  cleanPath: string,
  fullUrl: string,
  websiteId: string,
  fallbackCategory: string = 'General'
): string {
  const { active: activeRules, answers } = activeRulesFor(websiteId);
  const memoKey = 'u\u0000' + cleanPath + '\u0000' + fullUrl + '\u0000' + fallbackCategory;
  const known = answers.get(memoKey);
  if (known !== undefined) return known;
  const answer = matchPageCategory(activeRules, cleanPath, fullUrl, fallbackCategory);
  if (answers.size < 200000) answers.set(memoKey, answer);
  return answer;
}

function matchPageCategory(activeRules: CategoryRule[], cleanPath: string, fullUrl: string, fallbackCategory: string): string {
  for (const r of activeRules) {
    if (r.targetType !== 'url') continue;
    const targetVal = r.pattern.startsWith('http') || r.matchType === 'query_param' ? fullUrl : cleanPath;
    if (evaluateRuleMatch(targetVal, r.pattern, r.matchType)) {
      return r.category || fallbackCategory;
    }
  }

  return fallbackCategory;
}

/**
 * Evaluates the website's per-property Category Rules to classify keywords/queries
 */
export function resolveKeywordCategory(
  keywordOrQuery: string,
  websiteId: string,
  fallbackCategory: string = 'General'
): string {
  const { active: activeRules, answers } = activeRulesFor(websiteId);
  const memoKey = 'k\u0000' + keywordOrQuery + '\u0000' + fallbackCategory;
  const known = answers.get(memoKey);
  if (known !== undefined) return known;
  let answer = fallbackCategory;
  for (const r of activeRules) {
    if (r.targetType !== 'keyword' && r.targetType !== 'query') continue;
    if (evaluateRuleMatch(keywordOrQuery, r.pattern, r.matchType)) {
      answer = r.category || fallbackCategory;
      break;
    }
  }
  if (answers.size < 200000) answers.set(memoKey, answer);
  return answer;
}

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
/** Weighted average position, or 0 when there is no data (UI shows "—"). */
const avgPos = (a: PosAcc) => (a.i ? Number((a.w / a.i).toFixed(1)) : 0);

interface PageAgg {
  pagePath: string;
  fullUrl: string;
  category: string;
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

const emptyPageAgg = (pagePath: string, fullUrl: string, category: string): PageAgg => ({
  pagePath,
  fullUrl,
  category,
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
 * Every number comes from stored metrics; fields without data are 0 (shown as "—").
 * `queryMode` 'losing' lists queries that lost clicks; 'top' lists the page's top queries.
 */
function buildPageItem(
  p: PageAgg,
  gscData: GscAgg,
  labels: { dateRangeLabel: string; comparisonPeriodLabel: string },
  queryMode: 'losing' | 'top' = 'losing'
): DecliningPageItem {
  const sessionChange = p.curSessions - p.prevSessions;
  const absoluteLoss = Math.max(0, -sessionChange);
  const dropPct = p.prevSessions > 0 ? Number(((absoluteLoss / p.prevSessions) * 100).toFixed(1)) : 0;

  const curCtr = pct(gscData.curClicks, gscData.curImp, 2);
  const prevCtr = pct(gscData.prevClicks, gscData.prevImp, 2);
  const curAvgPos = avgPos(gscData.curPos);
  const prevAvgPos = avgPos(gscData.prevPos);

  const convLoss = Math.max(0, p.prevConversions - p.curConversions);

  // Calculate priority score (0 to 100)
  const lossPart = Math.min(100, absoluteLoss / 50) * 0.4;
  const dropPctPart = Math.min(100, dropPct) * 0.35;
  const baseVolumePart = Math.min(100, p.prevSessions / 100) * 0.15;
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

    isBrandDeclining: brandLossPct > 15,
    isNonBrandDeclining: nonBrandLossPct > 10,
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
    comparisonPeriodLabel: labels.comparisonPeriodLabel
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
  const pageRows = storage.getSeoPageMetrics(websiteId).filter(m => (m.cleanPath || m.pagePath) === cleanPath || m.pagePath === cleanPath);
  const gscRows = storage.getGscMetrics(websiteId).filter(g => g.cleanPath === cleanPath);
  const fullUrl = opts.fullUrl || pageRows[0]?.fullUrl || gscRows[0]?.pageUrl || cleanPath;
  const category = opts.category || resolvePageCategory(cleanPath, fullUrl, websiteId, pageRows[0]?.category || 'General');

  const p = emptyPageAgg(cleanPath, fullUrl, category);
  pageRows.forEach(m => addPageRow(p, m, w));
  const g = emptyGscAgg();
  gscRows.forEach(r => addGscRow(g, r, w));

  return buildPageItem(
    p,
    g,
    { dateRangeLabel: `${w.curStart} to ${w.curEnd}`, comparisonPeriodLabel: `${w.prevStart} to ${w.prevEnd}` },
    opts.queryMode || 'top'
  );
}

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

type DecliningResult = ReturnType<typeof computeDecliningPagesNow>;
const declineCache = new Map<string, DecliningResult>();

/**
 * Declining pages for a project. The same answer is asked for by several screens (dashboard, declining pages,
 * insights, activities): results are kept until the GA4, Search Console or category data changes.
 * Callers must not modify the returned items.
 */
const declineKey = (websiteId: string, options: DecliningPagesFilterOptions) =>
  [websiteId, storage.dataVersion('sitelift_page_metrics'), storage.dataVersion('sitelift_gsc_metrics'), storage.dataVersion('sitelift_category_rules'), (storage.getSettings().seoChannels || []).join(','), JSON.stringify(options)].join('|');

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
  };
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

  // Filter GA4 metrics
  const pageMap: Record<string, PageAgg> = {};

  pageMetrics.forEach(m => {
    // Dynamic category resolution using website's specific category rules
    const dynamicCategory = resolvePageCategory(m.cleanPath || m.pagePath, m.fullUrl, websiteId, m.category || 'General');

    // apply dimension filters
    if (options.pageCategory && options.pageCategory !== 'all' && dynamicCategory !== options.pageCategory) return;
    if (options.source && options.source !== 'all' && m.source !== options.source) return;
    if (options.medium && options.medium !== 'all' && m.medium !== options.medium) return;
    if (options.channelGroup && options.channelGroup !== 'all' && m.channelGroup !== options.channelGroup) return;
    if (options.country && options.country !== 'all' && m.country !== options.country) return;
    if (options.device && options.device !== 'all' && m.device !== options.device) return;
    if (options.urlContains && !m.pagePath.toLowerCase().includes(options.urlContains.toLowerCase())) return;

    if (!pageMap[m.pagePath]) pageMap[m.pagePath] = emptyPageAgg(m.pagePath, m.fullUrl, dynamicCategory);
    addPageRow(pageMap[m.pagePath], m, w);
  });

  const minPrev = options.minPrevSessions ?? 50;
  const minLoss = options.minSessionLoss ?? 20;
  const minDropPct = options.minDropPct ?? 10;

  const items: DecliningPageItem[] = [];

  // Pages that lost enough GA4 sessions; only these need their Search Console rows aggregated (most pages
  // are not declining, so this skips most of the work).
  const declining = Object.values(pageMap).filter(p => {
    if (p.prevSessions < minPrev) return false;
    const sessionChange = p.curSessions - p.prevSessions;
    if (sessionChange >= 0) return false; // not declining
    const absoluteLoss = Math.abs(sessionChange);
    const dropPct = Number(((absoluteLoss / p.prevSessions) * 100).toFixed(1));
    return !(absoluteLoss < minLoss || dropPct < minDropPct);
  });
  const wanted = new Set(declining.map(p => p.pagePath));

  // Aggregate GSC query metrics by page and query with brand/non-brand tracking
  const gscPageMap: Record<string, GscAgg> = {};

  gscMetrics.forEach(g => {
    if (options.brandedFilter === 'branded' && !g.isBranded) return;
    if (options.brandedFilter === 'non_branded' && g.isBranded) return;
    if (options.keywordCategory && options.keywordCategory !== 'all' && g.category !== options.keywordCategory) return;
    if (options.country && options.country !== 'all' && g.country !== options.country) return;
    if (options.device && options.device !== 'all' && g.device !== options.device) return;

    const path = g.cleanPath;
    if (!wanted.has(path)) return;
    if (!gscPageMap[path]) gscPageMap[path] = emptyGscAgg();
    addGscRow(gscPageMap[path], g, w);
  });

  declining.forEach(p => {
    items.push(buildPageItem(p, gscPageMap[p.pagePath] || emptyGscAgg(), { dateRangeLabel, comparisonPeriodLabel }, 'losing'));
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

  const totalTrafficLoss = items.reduce((acc, curr) => acc + curr.absoluteLoss, 0);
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
    prevEndStr
  };

  return { items, summary };
}
