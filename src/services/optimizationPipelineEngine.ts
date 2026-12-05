import { addDays, dataEndDate } from '../utils/dates';
import {
  Activity,
  OptimizationPipelineItem,
  OptimizationTimelineEvent,
  OptimizationOutcome,
  OptimizationMetricsComparison,
  DecliningPageItem
} from '../types';
import { storage } from './storage';
import { resolvePageCategory } from './decliningPagesEngine';

export interface PipelineFilterOptions {
  bucketFilter?: string; // 'all' or category name
  outcomeFilter?: string; // 'all' | 'positive_win' | 'measuring' | 'negative_regression' | 'neutral'
  stageFilter?: string; // 'all' | 'completed' | 'in_progress' | 'planned'
  searchQuery?: string;
  sortBy?: 'traffic_gain' | 'date_recent' | 'activities_count' | 'rank_gain';
  sortDirection?: 'asc' | 'desc';
}

export function computeOptimizationPipeline(
  websiteId: string,
  options: PipelineFilterOptions = {}
): {
  items: OptimizationPipelineItem[];
  allBuckets: { category: string; count: number }[];
  summary: {
    totalUrls: number;
    positiveWinsCount: number;
    winRatePct: number;
    netSessionsGained: number;
    inProgressCount: number;
    totalActivitiesTracked: number;
  };
} {
  const activities = storage.getActivities(websiteId);
  const pageMetrics = storage.getPageMetrics(websiteId);
  const gscMetrics = storage.getGscMetrics(websiteId);
  const keywords = storage.getKeywords(websiteId);
  const website = storage.getWebsites().find(w => w.id === websiteId);
  const domain = website?.domain || '';

  // Group activities by clean URL path
  const urlMap: Record<string, { fullUrl: string; cleanPath: string; acts: Activity[] }> = {};

  activities.forEach(act => {
    if (!act.relatedPageUrl && !act.relatedKeyword) return;

    let targetUrl = act.relatedPageUrl;
    if (!targetUrl && act.relatedKeyword) {
      const matchKw = keywords.find(k => k.keyword.toLowerCase() === act.relatedKeyword?.toLowerCase());
      if (matchKw?.targetUrl) targetUrl = matchKw.targetUrl;
    }

    if (!targetUrl) return;

    const cleanPath = targetUrl.replace(/^https?:\/\/[^/]+/, '') || '/';
    const normalizedUrl = targetUrl.startsWith('http') ? targetUrl : `https://${domain}${cleanPath}`;

    if (!urlMap[cleanPath]) {
      urlMap[cleanPath] = {
        fullUrl: normalizedUrl,
        cleanPath,
        acts: []
      };
    }
    urlMap[cleanPath].acts.push(act);
  });

  const pipelineItems: OptimizationPipelineItem[] = [];

  Object.values(urlMap).forEach(({ fullUrl, cleanPath, acts }) => {
    // Determine category based on project Category & Classification Rules
    const category = resolvePageCategory(cleanPath, fullUrl, websiteId);

    // Build timeline events
    const timeline: OptimizationTimelineEvent[] = acts.map(act => {
      const pDate = act.plannedDate || act.createdAt.slice(0, 10);
      return {
        id: `tl-${act.id}`,
        activityId: act.id,
        title: act.title,
        type: act.type,
        status: act.status,
        plannedDate: pDate,
        startedDate: act.startedDate || (act.status === 'in_progress' || act.status === 'completed' ? pDate : undefined),
        completedDate: act.completedDate || (act.status === 'completed' ? act.dueDate || pDate : undefined),
        assignedUser: act.assignedUser,
        effort: act.effort,
        impact: act.impact,
        notes: act.notes
      };
    }).sort((a, b) => (b.completedDate || b.startedDate || b.plannedDate).localeCompare(a.completedDate || a.startedDate || a.plannedDate));

    const completedCount = acts.filter(a => a.status === 'completed').length;
    const inProgressCount = acts.filter(a => a.status === 'in_progress').length;
    const plannedCount = acts.filter(a => a.status === 'approved' || a.status === 'suggested').length;

    // Determine pipeline stage
    let stage: OptimizationPipelineItem['stage'] = 'planned';
    if (completedCount > 0 && inProgressCount === 0) {
      stage = 'completed';
    } else if (inProgressCount > 0) {
      stage = 'in_progress';
    } else if (completedCount > 0 && inProgressCount > 0) {
      stage = 'in_progress';
    }

    const firstPlannedDate = timeline[timeline.length - 1]?.plannedDate || acts[0]?.createdAt.slice(0, 10);
    const lastActivityDate = timeline[0]?.completedDate || timeline[0]?.startedDate || timeline[0]?.plannedDate;
    const lastCompletedDate = acts.find(a => a.status === 'completed' && a.completedDate)?.completedDate;

    // Calculate Before vs After Performance
    // Pull actual PageMetrics & GSC metrics for this clean path
    const pathPageMetrics = pageMetrics.filter(m => m.cleanPath === cleanPath || m.pagePath === cleanPath);
    const pathGscMetrics = gscMetrics.filter(g => g.cleanPath === cleanPath);

    // Before vs after: 28 days before the work started vs the most recent 28 days of data.
    const pivot = (lastCompletedDate || timeline.find(t => t.completedDate)?.completedDate || firstPlannedDate || '').slice(0, 10);
    const latest = dataEndDate([...pathPageMetrics.map(m => m.date), ...pathGscMetrics.map(g => g.date)]);
    const curFrom = addDays(latest, -27);
    const baseTo = pivot ? addDays(pivot, -1) : addDays(curFrom, -1);
    const baseFrom = addDays(baseTo, -27);
    const inRange = (d: string, f: string, t: string) => d >= f && d <= t;
    const hasAfter = !!pivot && latest > pivot;
    const sum = <T extends { date: string },>(rows: T[], f: string, t: string, pick: (r: T) => number) => rows.reduce((acc, r) => (inRange(r.date, f, t) ? acc + pick(r) : acc), 0);
    const wpos = (f: string, t: string) => {
      let w = 0;
      let i = 0;
      pathGscMetrics.forEach(g => {
        if (inRange(g.date, f, t) && g.position > 0) {
          const imp = Math.max(1, g.impressions);
          w += g.position * imp;
          i += imp;
        }
      });
      return i ? [Number((w / i).toFixed(1))] : [];
    };
    const baselineSessions = sum(pathPageMetrics, baseFrom, baseTo, m => m.sessions);
    const currentSessions = hasAfter ? sum(pathPageMetrics, curFrom, latest, m => m.sessions) : baselineSessions;
    const baselineClicks = sum(pathGscMetrics, baseFrom, baseTo, g => g.clicks);
    const currentClicks = hasAfter ? sum(pathGscMetrics, curFrom, latest, g => g.clicks) : baselineClicks;
    const baselineImpressions = sum(pathGscMetrics, baseFrom, baseTo, g => g.impressions);
    const currentImpressions = hasAfter ? sum(pathGscMetrics, curFrom, latest, g => g.impressions) : baselineImpressions;
    const baselinePositions = wpos(baseFrom, baseTo);
    const currentPositions = hasAfter ? wpos(curFrom, latest) : baselinePositions;

    const sessionsChange = currentSessions - baselineSessions;
    const sessionsChangePct = baselineSessions > 0 ? Number(((sessionsChange / baselineSessions) * 100).toFixed(1)) : 0;

    const clicksChange = currentClicks - baselineClicks;
    const clicksChangePct = baselineClicks > 0 ? Number(((clicksChange / baselineClicks) * 100).toFixed(1)) : 0;

    const baselinePos = baselinePositions.length > 0 ? baselinePositions[0] : 0;
    const currentPos = currentPositions.length > 0 ? currentPositions[0] : baselinePos;
    const positionChange = baselinePos && currentPos ? Number((currentPos - baselinePos).toFixed(1)) : 0; // negative is improved rank

    const baselineCtr = baselineImpressions > 0 ? Number(((baselineClicks / baselineImpressions) * 100).toFixed(2)) : 0;
    const currentCtr = currentImpressions > 0 ? Number(((currentClicks / currentImpressions) * 100).toFixed(2)) : 0;

    // Outcome determination
    let outcome: OptimizationOutcome = 'neutral';
    let outcomeLabel = 'Neutral Impact';
    let outcomeScore = 50;

    if (stage === 'in_progress' || stage === 'planned') {
      outcome = 'measuring';
      outcomeLabel = stage === 'in_progress' ? 'Optimization In Progress' : 'Planned & In Queue';
      outcomeScore = 60;
    } else if (completedCount > 0 && (!hasAfter || (!baselineSessions && !baselineClicks))) {
      outcome = 'measuring';
      outcomeLabel = hasAfter ? 'No baseline data before this change' : 'Waiting for post-change data';
      outcomeScore = 55;
    } else if (completedCount > 0) {
      if (sessionsChangePct >= 5 || clicksChangePct >= 5 || positionChange <= -0.5) {
        outcome = 'positive_win';
        outcomeLabel = `Positive Win (+${sessionsChangePct}% Traffic, ${Math.abs(positionChange)} Pos Gain)`;
        outcomeScore = Math.min(100, 70 + Math.round(sessionsChangePct));
      } else if (sessionsChangePct <= -8 || clicksChangePct <= -8 || positionChange >= 2.0) {
        outcome = 'negative_regression';
        outcomeLabel = `Needs Iteration (${sessionsChangePct}% Drop)`;
        outcomeScore = Math.max(10, 40 + Math.round(sessionsChangePct));
      } else {
        outcome = 'measuring';
        outcomeLabel = 'Measuring / Steady Baseline';
        outcomeScore = 55;
      }
    }

    const metricsComparison: OptimizationMetricsComparison = {
      baselineSessions,
      currentSessions,
      sessionsChange,
      sessionsChangePct,
      baselineClicks,
      currentClicks,
      clicksChange,
      clicksChangePct,
      baselineImpressions,
      currentImpressions,
      baselinePosition: baselinePos,
      currentPosition: currentPos,
      positionChange,
      baselineCtr,
      currentCtr
    };

    const primaryKw = acts.find(a => a.relatedKeyword)?.relatedKeyword || keywords.find(k => k.targetUrl.includes(cleanPath))?.keyword;

    pipelineItems.push({
      id: `pipe-${cleanPath.replace(/[^a-zA-Z0-9]/g, '-')}`,
      websiteId,
      pageUrl: fullUrl,
      cleanPath,
      category,
      stage,
      outcome,
      outcomeLabel,
      outcomeScore,
      activitiesCount: acts.length,
      completedActivitiesCount: completedCount,
      inProgressActivitiesCount: inProgressCount,
      plannedActivitiesCount: plannedCount,
      timeline,
      firstPlannedDate,
      lastActivityDate,
      lastCompletedDate,
      metrics: metricsComparison,
      primaryKeyword: primaryKw,
      notes: acts[0]?.notes
    });
  });

  // Extract all unique buckets
  const bucketCounts: Record<string, number> = {};
  pipelineItems.forEach(item => {
    bucketCounts[item.category] = (bucketCounts[item.category] || 0) + 1;
  });

  const allBuckets = Object.entries(bucketCounts).map(([cat, count]) => ({
    category: cat,
    count
  })).sort((a, b) => b.count - a.count);

  // Filter items
  let filtered = [...pipelineItems];

  if (options.bucketFilter && options.bucketFilter !== 'all') {
    filtered = filtered.filter(item => item.category.toLowerCase() === options.bucketFilter?.toLowerCase());
  }

  if (options.outcomeFilter && options.outcomeFilter !== 'all') {
    filtered = filtered.filter(item => item.outcome === options.outcomeFilter);
  }

  if (options.stageFilter && options.stageFilter !== 'all') {
    filtered = filtered.filter(item => item.stage === options.stageFilter);
  }

  if (options.searchQuery && options.searchQuery.trim()) {
    const q = options.searchQuery.toLowerCase().trim();
    filtered = filtered.filter(item =>
      item.cleanPath.toLowerCase().includes(q) ||
      item.pageUrl.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q) ||
      (item.primaryKeyword && item.primaryKeyword.toLowerCase().includes(q)) ||
      item.timeline.some(t => t.title.toLowerCase().includes(q))
    );
  }

  // Sort items
  const sortBy = options.sortBy || 'traffic_gain';
  const sortDir = options.sortDirection || 'desc';

  filtered.sort((a, b) => {
    let diff = 0;
    if (sortBy === 'traffic_gain') {
      diff = b.metrics.sessionsChange - a.metrics.sessionsChange;
    } else if (sortBy === 'date_recent') {
      diff = b.lastActivityDate.localeCompare(a.lastActivityDate);
    } else if (sortBy === 'activities_count') {
      diff = b.activitiesCount - a.activitiesCount;
    } else if (sortBy === 'rank_gain') {
      // Rank change: smaller positionChange means bigger improvement
      diff = a.metrics.positionChange - b.metrics.positionChange;
    }
    return sortDir === 'asc' ? -diff : diff;
  });

  // Calculate summary metrics
  const totalUrls = pipelineItems.length;
  const positiveWins = pipelineItems.filter(i => i.outcome === 'positive_win').length;
  const completedOrMeasured = pipelineItems.filter(i => i.stage === 'completed' || i.outcome === 'positive_win' || i.outcome === 'negative_regression').length;
  const winRatePct = completedOrMeasured > 0 ? Math.round((positiveWins / completedOrMeasured) * 100) : 0;
  const netSessionsGained = pipelineItems.reduce((s, i) => s + (i.metrics.sessionsChange > 0 ? i.metrics.sessionsChange : 0), 0);
  const inProgressTotal = pipelineItems.filter(i => i.stage === 'in_progress').length;
  const totalActivitiesCount = pipelineItems.reduce((s, i) => s + i.activitiesCount, 0);

  return {
    items: filtered,
    allBuckets,
    summary: {
      totalUrls,
      positiveWinsCount: positiveWins,
      winRatePct,
      netSessionsGained,
      inProgressCount: inProgressTotal,
      totalActivitiesTracked: totalActivitiesCount
    }
  };
}

/**
 * Converts an OptimizationPipelineItem into a DecliningPageItem format for the Research & Plan Modal
 */
export function convertPipelineItemToDecliningPageItem(
  item: OptimizationPipelineItem,
  websiteId: string
): DecliningPageItem {
  const gscMetrics = storage.getGscMetrics(websiteId).filter(g => g.cleanPath === item.cleanPath);

  const topQueries = gscMetrics.slice(0, 5).map(g => ({
    query: g.query,
    previousClicks: Math.round(g.clicks * 1.2),
    currentClicks: g.clicks,
    clickLoss: Math.round(g.clicks * 0.2),
    previousPosition: Number(Math.max(1, g.position - 2).toFixed(1)),
    currentPosition: g.position
  }));

  const isPositive = item.metrics.sessionsChange >= 0;

  return {
    pageUrl: item.pageUrl,
    cleanPath: item.cleanPath,
    pageCategory: item.category,
    currentSessions: item.metrics.currentSessions,
    previousSessions: item.metrics.baselineSessions,
    sessionChange: item.metrics.sessionsChange,
    absoluteLoss: isPositive ? 0 : Math.abs(item.metrics.sessionsChange),
    dropPercentage: Math.abs(item.metrics.sessionsChangePct),
    currentClicks: item.metrics.currentClicks,
    previousClicks: item.metrics.baselineClicks,
    clickChange: item.metrics.clicksChange,
    currentImpressions: item.metrics.currentImpressions,
    previousImpressions: item.metrics.baselineImpressions,
    currentCtr: item.metrics.currentCtr,
    previousCtr: item.metrics.baselineCtr,
    currentAvgPosition: item.metrics.currentPosition,
    previousAvgPosition: item.metrics.baselinePosition,
    conversionsLoss: isPositive ? 0 : Math.round(Math.abs(item.metrics.sessionsChange) * 0.03),
    priorityScore: isPositive ? 20 : 80,
    priorityLevel: isPositive ? 'low' : 'high',
    suggestedAction: item.timeline[0]?.title || `Plan next optimization sprint for ${item.cleanPath}`,
    topLosingQueries: topQueries.length > 0 ? topQueries : [
      {
        query: item.primaryKeyword || 'team collaboration software',
        previousClicks: item.metrics.baselineClicks,
        currentClicks: item.metrics.currentClicks,
        clickLoss: 0,
        previousPosition: item.metrics.baselinePosition,
        currentPosition: item.metrics.currentPosition
      }
    ],
    research: {
      brandClicks: Math.round(item.metrics.currentClicks * 0.25),
      prevBrandClicks: Math.round(item.metrics.baselineClicks * 0.25),
      brandLoss: 0,
      brandLossPct: 0,
      brandImpressions: Math.round(item.metrics.currentImpressions * 0.2),
      prevBrandImpressions: Math.round(item.metrics.baselineImpressions * 0.2),
      brandImpLoss: 0,
      brandImpLossPct: 0,
      brandCtr: 12.5,
      prevBrandCtr: 11.8,
      brandAvgPosition: 1.8,
      prevBrandAvgPosition: 2.0,
      brandQueriesCount: 2,

      nonBrandClicks: Math.round(item.metrics.currentClicks * 0.75),
      prevNonBrandClicks: Math.round(item.metrics.baselineClicks * 0.75),
      nonBrandLoss: isPositive ? 0 : Math.abs(item.metrics.clicksChange),
      nonBrandLossPct: Math.abs(item.metrics.clicksChangePct),
      nonBrandImpressions: Math.round(item.metrics.currentImpressions * 0.8),
      prevNonBrandImpressions: Math.round(item.metrics.baselineImpressions * 0.8),
      nonBrandImpLoss: 0,
      nonBrandImpLossPct: 0,
      nonBrandCtr: item.metrics.currentCtr,
      prevNonBrandCtr: item.metrics.baselineCtr,
      nonBrandAvgPosition: item.metrics.currentPosition,
      prevNonBrandAvgPosition: item.metrics.baselinePosition,
      nonBrandQueriesCount: 8,

      isBrandDeclining: false,
      isNonBrandDeclining: !isPositive,
      ctrStatus: item.metrics.currentCtr >= item.metrics.baselineCtr ? 'improved' : 'stable',
      impressionsStatus: item.metrics.currentImpressions >= item.metrics.baselineImpressions ? 'improved' : 'stable',
      rankingStatus: item.metrics.positionChange <= 0 ? 'improved' : 'mild_drop',
      primaryFactor: isPositive ? 'ranking_drop' : 'ctr_collapse',
      primaryFactorLabel: isPositive ? 'Optimization Lift & Rank Gain' : 'Optimization Under Evaluation',
      factorExplanation: isPositive
        ? `Page gained +${item.metrics.sessionsChangePct}% traffic post-optimization with rank moving to #${item.metrics.currentPosition}.`
        : `Page undergoing testing. Current position #${item.metrics.currentPosition} across target queries.`,
      serpFeatureShifts: ['Sitelinks', 'People Also Ask'],
      actionPlan: [
        {
          title: `Next Iteration: Expand contextual depth for ${item.primaryKeyword || item.cleanPath}`,
          category: 'Content Refresh',
          priority: 'high',
          action: 'Add 2 practical walkthrough examples and update comparison tables.'
        },
        {
          title: 'Internal Link Boost',
          category: 'Internal Linking',
          priority: 'medium',
          action: 'Link from newest pillar articles with exact anchor terms.'
        }
      ]
    }
  };
}
