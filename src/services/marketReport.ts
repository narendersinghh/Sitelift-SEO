// Market analysis section data for reports. Computed at generation time from the saved server data
// (or the browser's synced rows), so every user gets the same numbers.

import { storage } from './storage';
import { isModuleEnabled } from './modules';
import { competitorCoverage, getMarketState, loadMarketData } from './marketApi';
import { MONTHS, analyze, annotateIdeas, gscQuestions, type Topic } from './marketEngine';
import { demandRows, demandSummary } from './marketDemand';
import type { MarketReportData, MarketReportTopic, MarketServerState } from '../types/market';

const round = (n: number | null | undefined, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

const topicRow = (t: Topic): MarketReportTopic => ({
  label: t.label,
  intent: t.intent,
  impressions: t.cur.impressions,
  impressionsPrev: t.prev ? t.prev.impressions : null,
  changePct: round(t.changePct),
  clicks: t.cur.clicks,
  position: round(t.cur.position),
  opportunityClicks: Math.round(t.opportunity)
});

const METHOD =
  'Measured from Google Search Console. Brand queries contain a project brand term. Trend: least-squares slope of the 7-day average over the last 90 days vs the 90 before. Year over year compares the same weekdays 364 days earlier. Seasonality: daily values divided by a log-linear trend, averaged per calendar month (provisional under 24 months). Topics group queries by shared words. Opportunity (Estimated): impressions × (expected CTR at the target position − current CTR) with a CTR curve fitted to the site where data allows.';

const CAVEATS = [
  'Search Console keeps 16 months and leaves anonymised queries out of query rows.',
  'Impressions fell around 10-12 Sept 2025 when Google stopped num=100; this is a measurement change, not lost demand.',
  'AI Mode and AI Overviews are counted inside web search and cannot be separated.',
  'Opportunity clicks come from a CTR model; AI Overviews can cut top-position CTR by 35-58%.',
  'AI text is labelled AI estimate and only uses the data shown.'
];

/** Market section for a report, or null when the module is off or there is no data. */
export async function getMarketReportData(websiteId: string): Promise<MarketReportData | null> {
  if (!isModuleEnabled('market')) return null;
  const website = storage.getWebsites().find(w => w.id === websiteId);
  if (!website) return null;
  let state: MarketServerState | null = null;
  try {
    state = await getMarketState(websiteId);
  } catch {
    state = null;
  }
  const { data } = await loadMarketData(website);
  if (!data) return null;
  const target = state?.settings.targetPosition ?? 3;
  const competitorTerms = website.business?.competitors || [];
  const a = analyze(data, { targetPosition: target, competitorTerms, ai: state?.topicsAi?.items || null });
  const cur = a.data.windows.cur;
  const prev = a.data.windows.prev;
  const ti = a.trend.impressions;
  const topics = a.topics.filter(t => !t.isBrand && !t.isOther);
  const minImpr = Math.max(50, (ti?.last.total || 0) * 0.002);
  const growing = topics
    .filter(t => (t.trend === 'growing' || t.trend === 'new') && t.cur.impressions >= minImpr)
    .sort((x, y) => y.cur.impressions - (y.prev?.impressions || 0) - (x.cur.impressions - (x.prev?.impressions || 0)))
    .slice(0, 5)
    .map(topicRow);
  const declining = topics
    .filter(t => (t.trend === 'declining' || t.trend === 'lost') && (t.prev?.impressions || 0) >= minImpr)
    .sort((x, y) => x.cur.impressions - (x.prev?.impressions || 0) - (y.cur.impressions - (y.prev?.impressions || 0)))
    .slice(0, 5)
    .map(topicRow);
  const opportunities = [...topics]
    .filter(t => t.opportunity >= 1)
    .sort((x, y) => y.opportunity - x.opportunity)
    .slice(0, 8)
    .map(t => ({ ...topicRow(t), score: t.score, targetPosition: target }));
  const s = a.seasonality.impressions || a.seasonality.clicks;
  const competitor = await competitorCoverage(websiteId);
  const ideas = annotateIdeas(
    [...(state?.ideas?.ideas || []), ...gscQuestions(cur?.rows || [], data.brandTerms).map(r => ({ text: r.q, sources: ['gsc_question'], seeds: [] as string[] }))],
    { gsc: cur?.rows || [], tracked: storage.getKeywords(websiteId).map(k => k.keyword), competitor, topics: a.topics, brandTerms: data.brandTerms, competitorTerms }
  );
  const vol = state?.volumes?.items || {};
  const questions = ideas
    .filter(i => i.isQuestion)
    .sort((x, y) => (y.status === 'new' ? 1 : 0) - (x.status === 'new' ? 1 : 0) || (vol[y.text]?.volume || 0) - (vol[x.text]?.volume || 0) || (y.gsc?.impressions || 0) - (x.gsc?.impressions || 0))
    .slice(0, 10)
    .map(i => ({ text: i.text, status: i.status, position: round(i.gsc?.position ?? null), volume: vol[i.text]?.volume ?? null }));
  const brief = state?.brief
    ? {
        generatedAt: state.brief.generatedAt,
        summary: state.brief.brief.summary,
        opportunities: state.brief.brief.opportunities.map(o => o.title).filter(Boolean),
        risks: state.brief.brief.risks.map(o => o.title).filter(Boolean),
        sizing: state.brief.brief.sizing,
        label: 'AI estimate' as const
      }
    : null;
  // Search volumes from the integrations (Google Ads or Bing), when a demand run exists. Additive and optional.
  const dRows = demandRows(state?.demand || null, state?.kwvol || null);
  const dSum = dRows.length ? demandSummary(dRows) : null;
  const keywordDemand =
    dSum && dSum.withVolume > 0
      ? {
          sourceLabel: state?.kwvol?.label || state?.demand?.sourceLabel || 'n/a',
          keywords: dSum.top.map(r => ({ keyword: r.keyword, volume: r.vol?.volume ?? null, competition: r.vol?.competition ?? null })),
          seasonalityPeaks: (dSum.season?.peaks || []).slice(0, 3).map(p => ({ month: MONTHS[p.month - 1], index: round(p.index, 2)! }))
        }
      : null;
  const breakNote =
    ti?.crossesNum100 || a.yoy.impressions90?.crossesNum100 ? 'Comparisons that include days before 10-12 Sept 2025 overstate the earlier impressions (num=100 change).' : null;
  return {
    generatedAt: new Date().toISOString(),
    source: data.source,
    sourceLabel: data.source === 'gsc_api' ? 'Search Console API' : 'Synced Search Console rows',
    period: { start: cur?.start || data.startDate, end: cur?.end || data.endDate, prevStart: prev?.start || null, prevEnd: prev?.end || null, days: a.windowDays },
    historyDays: a.historyDays,
    demand: {
      nonBrandImpressions: ti ? ti.last.total : null,
      nonBrandImpressionsPrev: ti?.prev ? ti.prev.total : null,
      nonBrandChangePct: round(ti?.levelChangePct),
      nonBrandYoyPct: round(a.yoy.impressions90?.changePct),
      nonBrandClicks: a.trend.clicks ? a.trend.clicks.last.total : null,
      brandSharePct: round(a.brand?.brandShareClicks),
      slopePctPer30d: round(ti?.last.slopePctPer30d),
      slopePrevPctPer30d: round(ti?.prev?.slopePctPer30d),
      clicksChangeDemand: a.split ? Math.round(a.split.clicks.demand) : null,
      clicksChangePerformance: a.split ? Math.round(a.split.clicks.performance) : null,
      breakNote
    },
    growingTopics: growing,
    decliningTopics: declining,
    seasonality: s
      ? {
          provisional: s.provisional,
          monthsCovered: s.monthsCovered,
          peaks: s.months.filter(m => m.index !== null && m.index >= 1.1).sort((x, y) => y.index! - x.index!).slice(0, 3).map(m => ({ month: MONTHS[m.month - 1], index: round(m.index, 2)! })),
          lows: s.months.filter(m => m.index !== null && m.index <= 0.9).sort((x, y) => x.index! - y.index!).slice(0, 3).map(m => ({ month: MONTHS[m.month - 1], index: round(m.index, 2)! }))
        }
      : null,
    opportunities,
    questions,
    brief,
    keywordDemand,
    method: METHOD + (a.demandKey === 'total' ? ' No brand terms are set, so "non-brand" figures include brand searches.' : ''),
    caveats: CAVEATS
  };
}
