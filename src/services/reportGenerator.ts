import { MonthlyReport, Website, PageMetricDaily, GscQueryMetricDaily } from '../types';
import { storage } from './storage';
import { computeDecliningPages } from './decliningPagesEngine';
import { aiService } from './aiService';

const monthBounds = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`];
};
const prevYm = (ym: string) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const pct = (cur: number, prev: number) => (prev > 0 ? Number((((cur - prev) / prev) * 100).toFixed(1)) : 0);
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + f(r), 0);

/**
 * Builds a monthly report snapshot from the real GA4 / Search Console data stored for the website.
 * Re-generating a month replaces the earlier snapshot for that month.
 */
export async function generateReportSnapshot(
  website: Website,
  monthStr: string,
  customConfig?: Partial<MonthlyReport['config']>
): Promise<MonthlyReport> {
  const [from, to] = monthBounds(monthStr);
  const [pFrom, pTo] = monthBounds(prevYm(monthStr));
  const inM = (d: string) => d >= from && d <= to;
  const inP = (d: string) => d >= pFrom && d <= pTo;
  const allPm = storage.getPageMetrics(website.id);
  const allGsc = storage.getGscMetrics(website.id);
  const pm: PageMetricDaily[] = allPm.filter(m => inM(m.date));
  const ppm = allPm.filter(m => inP(m.date));
  const gsc: GscQueryMetricDaily[] = allGsc.filter(g => inM(g.date));
  const pgsc = allGsc.filter(g => inP(g.date));
  const keywords = storage.getKeywords(website.id);
  const activities = storage.getActivities(website.id);
  const { items: decliningList } = computeDecliningPages(website.id, { period: 'last_month' });
  const limit = customConfig?.topLimit || 5;

  const totalSessions = sum(pm, m => m.sessions);
  const previousSessions = sum(ppm, m => m.sessions);
  const organicSessions = sum(pm.filter(m => m.channelGroup === 'Organic Search'), m => m.sessions);
  const engagedSessions = sum(pm, m => m.engagedSessions);
  const totalConversions = sum(pm, m => m.conversions);
  const totalClicks = sum(gsc, g => g.clicks);
  const previousClicks = sum(pgsc, g => g.clicks);
  const totalImpressions = sum(gsc, g => g.impressions);
  const previousImpressions = sum(pgsc, g => g.impressions);
  const avgCtr = totalImpressions > 0 ? Number(((totalClicks / totalImpressions) * 100).toFixed(2)) : 0;
  const avgPos = totalImpressions > 0 ? Number((sum(gsc, g => g.position * g.impressions) / totalImpressions).toFixed(1)) : 0;

  // Daily trend (one point per day with data)
  const days: Record<string, { sessions: number; clicks: number }> = {};
  pm.forEach(m => ((days[m.date] ||= { sessions: 0, clicks: 0 }).sessions += m.sessions));
  gsc.forEach(g => ((days[g.date] ||= { sessions: 0, clicks: 0 }).clicks += g.clicks));
  const dailyTrends = Object.entries(days).sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v }));

  // Clicks per clean path (Search Console)
  const clicksBy = (rows: GscQueryMetricDaily[]) => rows.reduce<Record<string, number>>((acc, g) => ((acc[g.cleanPath] = (acc[g.cleanPath] || 0) + g.clicks), acc), {});
  const curClicks = clicksBy(gsc);

  // Pages
  const agg = (rows: PageMetricDaily[]) => rows.reduce<Record<string, { path: string; category: string; sessions: number }>>((acc, m) => {
    const k = m.cleanPath || m.pagePath;
    (acc[k] ||= { path: k, category: m.category || 'General', sessions: 0 }).sessions += m.sessions;
    return acc;
  }, {});
  const cur = agg(pm);
  const prev = agg(ppm);
  const topPages = Object.values(cur)
    .sort((a, b) => b.sessions - a.sessions)
    .slice(0, limit)
    .map(p => ({ path: p.path, category: p.category, sessions: p.sessions, clicks: curClicks[p.path] || 0, changePct: pct(p.sessions, prev[p.path]?.sessions || 0) }));
  const growingPages = Object.values(cur)
    .map(p => ({ path: p.path, category: p.category, sessionGain: p.sessions - (prev[p.path]?.sessions || 0), currentSessions: p.sessions }))
    .filter(p => p.sessionGain > 0 && prev[p.path])
    .sort((a, b) => b.sessionGain - a.sessionGain)
    .slice(0, limit);
  const decliningPages = decliningList.slice(0, limit).map(dp => ({ path: dp.cleanPath, category: dp.pageCategory, sessionLoss: dp.absoluteLoss, currentSessions: dp.currentSessions }));

  // Categories
  const catMap: Record<string, { sessions: number; clicks: number }> = {};
  Object.values(cur).forEach(p => {
    const c = (catMap[p.category] ||= { sessions: 0, clicks: 0 });
    c.sessions += p.sessions;
    c.clicks += curClicks[p.path] || 0;
  });
  const categoryPerformance = Object.entries(catMap)
    .map(([category, v]) => ({ category, ...v, sharePct: totalSessions > 0 ? Number(((v.sessions / totalSessions) * 100).toFixed(1)) : 0 }))
    .sort((a, b) => b.sessions - a.sessions);

  // Brand vs non-brand
  const branded = gsc.filter(g => g.isBranded);
  const nonBranded = gsc.filter(g => !g.isBranded);

  // Channels (GA4 default channel group)
  const chMap: Record<string, number> = {};
  pm.forEach(m => (chMap[m.channelGroup || 'Unassigned'] = (chMap[m.channelGroup || 'Unassigned'] || 0) + m.sessions));
  const sourceBreakdown = Object.entries(chMap)
    .map(([channel, sessions]) => ({ source: channel, channel, sessions, sharePct: totalSessions > 0 ? Number(((sessions / totalSessions) * 100).toFixed(1)) : 0 }))
    .sort((a, b) => b.sessions - a.sessions);

  // Keywords
  const top3 = keywords.filter(k => k.currentRank && k.currentRank <= 3).length;
  const top10 = keywords.filter(k => k.currentRank && k.currentRank <= 10).length;
  const improved = keywords.filter(k => k.currentRank && k.previousRank && k.currentRank < k.previousRank).length;
  const dropped = keywords.filter(k => k.currentRank && k.previousRank && k.currentRank > k.previousRank).length;
  const newRankings = keywords.filter(k => k.currentRank && !k.previousRank).length;
  const lostRankings = keywords.filter(k => !k.currentRank && k.previousRank).length;
  const topMovements = keywords
    .filter(k => k.currentRank && k.previousRank && k.currentRank !== k.previousRank)
    .map(k => ({ keyword: k.keyword, oldRank: k.previousRank!, newRank: k.currentRank!, change: k.previousRank! - k.currentRank! }))
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
    .slice(0, 8);

  // Activities
  const completedActivities = activities
    .filter(a => a.status === 'completed' && ((a.completedDate && inM(a.completedDate.slice(0, 10))) || (!a.completedDate && a.month === monthStr)))
    .map(a => ({ title: a.title, type: a.type, impact: a.impact, completedDate: (a.completedDate || to).slice(0, 10) }));
  const nextMonthPlan = activities
    .filter(a => ['suggested', 'approved', 'in_progress'].includes(a.status) && (!a.month || a.month >= monthStr))
    .slice(0, 10)
    .map(a => ({ title: a.title, type: a.type, priority: a.priority, impact: a.impact }));

  const sessionsGrowth = pct(totalSessions, previousSessions);
  const clicksGrowth = pct(totalClicks, previousClicks);
  const hasData = totalSessions > 0 || totalClicks > 0;
  let keyHighlight = !hasData
    ? 'No GA4 or Search Console data was available for this month. Connect Google on the API Connection page and sync, then regenerate the report.'
    : `Organic clicks ${clicksGrowth >= 0 ? 'grew' : 'fell'} ${Math.abs(clicksGrowth)}% and sessions ${sessionsGrowth >= 0 ? 'grew' : 'fell'} ${Math.abs(sessionsGrowth)}% vs the previous month${keywords.length ? `, with ${top3} tracked keyword${top3 === 1 ? '' : 's'} in the top 3` : ''}.`;

  let recommendations: string[] = [];
  if (decliningPages[0]) recommendations.push(`Refresh ${decliningPages[0].path} — it lost ${decliningPages[0].sessionLoss.toLocaleString()} sessions compared with the previous period.`);
  const lowCtr = Object.entries(gsc.reduce<Record<string, { c: number; i: number }>>((acc, g) => {
    const r = (acc[g.cleanPath] ||= { c: 0, i: 0 });
    r.c += g.clicks;
    r.i += g.impressions;
    return acc;
  }, {})).filter(([, v]) => v.i >= 500 && v.c / v.i < 0.02).sort((a, b) => b[1].i - a[1].i)[0];
  if (lowCtr) recommendations.push(`Rewrite the title and meta description of ${lowCtr[0]} — ${lowCtr[1].i.toLocaleString()} impressions but only ${((lowCtr[1].c / lowCtr[1].i) * 100).toFixed(1)}% CTR.`);
  const striking = keywords.filter(k => k.currentRank && k.currentRank > 3 && k.currentRank <= 15).sort((a, b) => (a.currentRank || 0) - (b.currentRank || 0))[0];
  if (striking) recommendations.push(`Push “${striking.keyword}” (position ${striking.currentRank}) into the top 3 with internal links and a content upgrade.`);
  if (!recommendations.length) recommendations.push(hasData ? 'Performance is stable. Keep publishing and track new keywords to find growth opportunities.' : 'Connect GA4 and Search Console to get data-driven recommendations.');

  if (hasData) {
    try {
      const ai = await aiService.generateReportNarrative({
        website,
        monthStr,
        metrics: {
          totalSessions,
          organicSessions,
          totalClicks,
          totalImpressions,
          avgCtr,
          topDecliningPages: decliningPages.map(p => ({ path: p.path, loss: p.sessionLoss })),
          topLosingKeywords: topMovements.filter(m => m.change < 0).map(m => ({ keyword: m.keyword, oldRank: m.oldRank, newRank: m.newRank })),
          completedTasksCount: completedActivities.length
        }
      });
      if (ai?.executiveSummary) keyHighlight = ai.executiveSummary;
      if (ai?.recommendations?.length) recommendations = ai.recommendations;
    } catch (err) {
      console.warn('AI report narrative skipped:', err);
    }
  }

  const settings = storage.getGlobalSettings();
  const existing = storage.getMonthlyReports(website.id).find(r => r.month === monthStr);
  const report: MonthlyReport = {
    id: existing?.id || `rep-${monthStr}-${website.id}`,
    websiteId: website.id,
    month: monthStr,
    title: `SEO Performance Report — ${new Date(from + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}`,
    createdAt: new Date().toISOString(),
    config: {
      agencyName: customConfig?.agencyName ?? existing?.config.agencyName ?? settings.appName ?? 'Sitelift',
      clientName: customConfig?.clientName ?? existing?.config.clientName ?? website.name,
      logoUrl: customConfig?.logoUrl ?? '',
      brandColor: customConfig?.brandColor ?? '#101ec5',
      footerText: customConfig?.footerText ?? `Monthly SEO report • ${website.domain}`,
      customIntro: customConfig?.customIntro ?? `Search visibility, traffic, rankings and SEO work for ${website.domain} in ${new Date(from + 'T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}.`,
      manualNotes: customConfig?.manualNotes ?? 'Data from Google Search Console and Google Analytics 4.',
      sections: {
        executiveSummary: customConfig?.sections?.executiveSummary ?? true,
        trafficOverview: customConfig?.sections?.trafficOverview ?? true,
        organicSearch: customConfig?.sections?.organicSearch ?? true,
        topPages: customConfig?.sections?.topPages ?? true,
        growingPages: customConfig?.sections?.growingPages ?? true,
        decliningPages: customConfig?.sections?.decliningPages ?? true,
        categoryPerformance: customConfig?.sections?.categoryPerformance ?? true,
        brandVsNonBrand: customConfig?.sections?.brandVsNonBrand ?? true,
        sourceBreakdown: customConfig?.sections?.sourceBreakdown ?? true,
        keywordMovement: customConfig?.sections?.keywordMovement ?? true,
        completedActivities: customConfig?.sections?.completedActivities ?? true,
        nextMonthPlan: customConfig?.sections?.nextMonthPlan ?? true,
        recommendations: customConfig?.sections?.recommendations ?? true
      },
      topLimit: limit
    },
    snapshotData: {
      executiveSummary: { totalSessions, sessionsGrowthMoM: sessionsGrowth, organicClicks: totalClicks, clicksGrowthMoM: clicksGrowth, topKeywordCount: top3, completedTasksCount: completedActivities.length, keyHighlight },
      trafficOverview: { totalSessions, previousSessions, organicSessions, engagedSessions, avgEngagementRate: totalSessions > 0 ? Number((engagedSessions / totalSessions).toFixed(2)) : 0, totalConversions, dailyTrends },
      organicSearch: { totalClicks, previousClicks, totalImpressions, previousImpressions, avgCtr, avgPosition: avgPos },
      topPages,
      growingPages,
      decliningPages,
      categoryPerformance,
      brandVsNonBrand: {
        brandedClicks: sum(branded, g => g.clicks),
        nonBrandedClicks: sum(nonBranded, g => g.clicks),
        brandedImpressions: sum(branded, g => g.impressions),
        nonBrandedImpressions: sum(nonBranded, g => g.impressions)
      },
      sourceBreakdown,
      keywordSummary: { trackedTotal: keywords.length, top3Count: top3, top10Count: top10, improvedCount: improved, declinedCount: dropped, newRankings, lostRankings, topMovements },
      completedActivities,
      nextMonthPlan,
      recommendations
    }
  };

  storage.saveMonthlyReport(report);
  return report;
}
