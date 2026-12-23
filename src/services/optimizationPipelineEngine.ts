import { addDays, dataEndDate, rollingWindow } from '../utils/dates';
import {
  Activity,
  OptimizationPipelineItem,
  OptimizationTimelineEvent,
  OptimizationOutcome,
  OptimizationMetricsComparison,
  DecliningPageItem
} from '../types';
import { storage } from './storage';
import { computePageItem, resolvePageCategory } from './decliningPagesEngine';

export interface PipelineFilterOptions {
  bucketFilter?: string; // 'all' or category name
  outcomeFilter?: string; // 'all' | 'positive_win' | 'measuring' | 'negative_regression' | 'neutral'
  stageFilter?: string; // 'all' | 'completed' | 'in_progress' | 'planned'
  searchQuery?: string;
  sortBy?: 'traffic_gain' | 'date_recent' | 'activities_count' | 'rank_gain';
  sortDirection?: 'asc' | 'desc';
}

/**
 * Before/after windows for a pipeline URL: the 28 days before the work (pivot)
 * vs the most recent 28 days of data. Shared with the page-detail conversion.
 */
function pipelineWindows(pivot: string, dates: string[]) {
  const latest = dataEndDate(dates);
  const curFrom = addDays(latest, -27);
  const baseTo = pivot ? addDays(pivot, -1) : addDays(curFrom, -1);
  const baseFrom = addDays(baseTo, -27);
  const hasAfter = !!pivot && latest > pivot;
  return { latest, curFrom, baseFrom, baseTo, hasAfter };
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
    /** Pages with finished work and data from before and after it. */
    measuredCount: number;
    winRatePct: number;
    netSessionsGained: number;
    inProgressCount: number;
    totalActivitiesTracked: number;
  };
} {
  const activities = storage.getActivities(websiteId);
  const pageMetrics = storage.getSeoPageMetrics(websiteId);
  const gscMetrics = storage.getGscMetrics(websiteId);
  const keywords = storage.getKeywords(websiteId);
  const website = storage.getWebsites().find(w => w.id === websiteId);
  const domain = website?.domain || '';

  // Group activities by clean URL path
  const urlMap: Record<string, { fullUrl: string; cleanPath: string; acts: Activity[] }> = {};

  activities.forEach(act => {
    if (act.status === 'ignored' || (!act.relatedPageUrl && !act.relatedKeyword)) return; // dismissed tasks are not work on a page

    let targetUrl = act.relatedPageUrl;
    if (!targetUrl && act.relatedKeyword) {
      const matchKw = keywords.find(k => k.keyword.toLowerCase() === act.relatedKeyword?.toLowerCase());
      const kwUrl = matchKw?.rankedUrl || matchKw?.targetUrl;
      if (kwUrl) targetUrl = kwUrl;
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
        assignedUserId: act.assignedUserId,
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
    const lastCompletedDate = acts.reduce((m, a) => (a.status === 'completed' && a.completedDate && a.completedDate > m ? a.completedDate : m), '') || undefined;

    // Calculate Before vs After Performance
    // Pull actual PageMetrics & GSC metrics for this clean path
    const pathPageMetrics = pageMetrics.filter(m => m.cleanPath === cleanPath || m.pagePath === cleanPath);
    const pathGscMetrics = gscMetrics.filter(g => g.cleanPath === cleanPath);

    // Before vs after: 28 days before the work started vs the most recent 28 days of data.
    const pivot = (lastCompletedDate || timeline.find(t => t.completedDate)?.completedDate || firstPlannedDate || '').slice(0, 10);
    const { latest, curFrom, baseFrom, baseTo, hasAfter } = pipelineWindows(pivot, [
      ...pathPageMetrics.map(m => m.date),
      ...pathGscMetrics.map(g => g.date)
    ]);
    const inRange = (d: string, f: string, t: string) => d >= f && d <= t;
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
    const currentPos = currentPositions.length > 0 ? currentPositions[0] : hasAfter ? 0 : baselinePos;
    const positionChange = baselinePos && currentPos ? Number((currentPos - baselinePos).toFixed(1)) : 0; // negative is improved rank

    const baselineCtr = baselineImpressions > 0 ? Number(((baselineClicks / baselineImpressions) * 100).toFixed(2)) : 0;
    const currentCtr = currentImpressions > 0 ? Number(((currentClicks / currentImpressions) * 100).toFixed(2)) : 0;

    // Finished work with data from before and after it
    const measured = stage === 'completed' && hasAfter && !!(baselineSessions || baselineClicks);
    const pct = (n: number) => `${n > 0 ? '+' : ''}${n}%`;
    const changes = () => [`sessions ${pct(sessionsChangePct)}`, `clicks ${pct(clicksChangePct)}`, positionChange ? `position ${baselinePos} to ${currentPos}` : ''].filter(Boolean).join(', ');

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
        outcomeLabel = `Win: ${changes()}`;
        outcomeScore = Math.min(100, 70 + Math.round(sessionsChangePct));
      } else if (sessionsChangePct <= -8 || clicksChangePct <= -8 || positionChange >= 2.0) {
        outcome = 'negative_regression';
        outcomeLabel = `Needs iteration: ${changes()}`;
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

    const primaryKw = acts.find(a => a.relatedKeyword)?.relatedKeyword || keywords.find(k => { const u = k.rankedUrl || k.targetUrl; return !!u && u.replace(/^https?:\/\/[^/]+/, '').replace(/\/+$/, '') === cleanPath.replace(/\/+$/, '') })?.keyword;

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
      measured,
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
  const measuredItems = pipelineItems.filter(i => i.measured);
  const winRatePct = measuredItems.length > 0 ? Math.round((positiveWins / measuredItems.length) * 100) : 0;
  const netSessionsGained = measuredItems.reduce((s, i) => s + (i.metrics.sessionsChange > 0 ? i.metrics.sessionsChange : 0), 0);
  const inProgressTotal = pipelineItems.filter(i => i.stage === 'in_progress').length;
  const totalActivitiesCount = pipelineItems.reduce((s, i) => s + i.activitiesCount, 0);

  return {
    items: filtered,
    allBuckets,
    summary: {
      totalUrls,
      positiveWinsCount: positiveWins,
      measuredCount: measuredItems.length,
      winRatePct,
      netSessionsGained,
      inProgressCount: inProgressTotal,
      totalActivitiesTracked: totalActivitiesCount
    }
  };
}

/**
 * Converts an OptimizationPipelineItem into a DecliningPageItem for the Research & Plan modal.
 * Rebuilt from the page's real stored GA4 + GSC metrics using the same engine as the
 * Declining Pages view. Fields with no data are 0 / empty and shown as "n/a".
 * Windows: after work has data, the 28 days before the work vs the latest 28 days
 * (same as the pipeline card); otherwise the latest 28 days vs the 28 days before.
 */
export function convertPipelineItemToDecliningPageItem(
  item: OptimizationPipelineItem,
  websiteId: string
): DecliningPageItem {
  const path = item.cleanPath;
  const dates = [
    ...storage.getPageMetrics(websiteId).filter(m => m.cleanPath === path || m.pagePath === path).map(m => m.date),
    ...storage.getGscMetrics(websiteId).filter(g => g.cleanPath === path).map(g => g.date)
  ];
  const pivot = (item.lastCompletedDate || item.timeline.find(t => t.completedDate)?.completedDate || item.firstPlannedDate || '').slice(0, 10);
  const { latest, curFrom, baseFrom, baseTo, hasAfter } = pipelineWindows(pivot, dates);

  let cur: [string, string];
  let prev: [string, string];
  if (hasAfter) {
    cur = [curFrom, latest];
    prev = [baseFrom, baseTo];
  } else {
    const [s, e, cs, ce] = rollingWindow(28, latest);
    cur = [s, e];
    prev = [cs, ce];
  }

  const built = computePageItem(websiteId, path, cur, prev, {
    fullUrl: item.pageUrl,
    category: item.category,
    queryMode: 'top'
  });

  const nextStep = item.timeline.find(t => t.status !== 'completed')?.title;
  return {
    ...built,
    suggestedAction: nextStep || built.suggestedAction
  };
}
