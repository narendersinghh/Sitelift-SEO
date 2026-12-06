import { competitorsApi } from './competitorsApi';
import { isModuleEnabled } from './modules';
import type { CompetitorsReportData } from '../types/competitors';

export const FEATURE_LABELS: Record<string, string> = {
  featured_snippet: 'Featured snippet',
  people_also_ask: 'People also ask',
  local_pack: 'Local pack',
  top_stories: 'Top stories',
  videos: 'Videos',
  images: 'Images',
  knowledge_graph: 'Knowledge panel',
  ai_overview: 'AI Overview',
  shopping: 'Shopping'
};

/** Method note shown with every share-of-voice figure (reports and screen). */
const weightPhrase = (w?: { mode?: string; label?: string } | null) =>
  !w || !w.mode || w.mode === 'gsc' ? 'weighted by Search Console impressions and a click-through curve'
    : w.mode === 'volume' ? `weighted by monthly search volume (${w.label || 'third party'}) and a click-through curve`
      : 'counted equally (no impressions or search volumes were available) and weighted by a click-through curve';

export const methodNote = (d: { sampleSize: number; keywordsCounted: number; provider: string; market: { country: string; device: string }; depth: number; ctrSource: string; aioFactor: number; weights?: { mode?: string; label?: string } | null }) =>
  `Share of voice is relative visibility in a sample of ${d.keywordsCounted} keywords (of ${d.sampleSize} sampled), not traffic. ` +
  `Each keyword's live Google top ${Math.min(d.depth, 20)} (${d.provider}, ${d.market.country.toUpperCase()}, ${d.market.device}) is ${weightPhrase(d.weights)} ` +
  `(${d.ctrSource === 'calibrated' ? 'calibrated from this site\'s Search Console data' : d.ctrSource === 'custom' ? 'custom curve' : 'default industry curve'}); ` +
  `results with an AI Overview count ${Math.round(d.aioFactor * 100)}%. Gaps and overlap cover the sampled keywords only. A SERP is one location and device at one moment.`;

/**
 * Data for the report builder's Competitors section. Returns null when the module is off, the server has no
 * completed run for the website, or the request fails (the section is then hidden).
 */
export async function getCompetitorsReportData(websiteId: string): Promise<CompetitorsReportData | null> {
  if (!websiteId || !isModuleEnabled('competitors')) return null;
  let r: any;
  try {
    r = await competitorsApi.report(websiteId);
  } catch {
    return null;
  }
  if (!r || !r.available) return null;
  const total = Math.max(1, r.keywordsCounted || 0);
  const counts: Record<string, number> = r.features?.counts || {};
  return {
    runDate: r.runDate,
    previousRunDate: r.previousRunDate ?? null,
    sampleSize: r.sampleSize,
    keywordsCounted: r.keywordsCounted,
    market: r.market,
    provider: r.provider,
    depth: r.depth,
    ctrSource: r.ctrSource,
    aioFactor: r.aioFactor,
    aioCount: r.aioCount,
    shareOfVoice: (r.domains || []).map((d: any) => ({ domain: d.domain, label: d.label || '', isSite: !!d.isSite, sov: d.sov, change: d.sovDelta, top3: d.top3, top10: d.top10, avgPosition: d.avgPos, dr: typeof d.dr === 'number' ? d.dr : null })),
    topGaps: (r.topGaps || []).map((g: any) => ({ keyword: g.keyword, competitor: g.competitor, competitorPosition: g.competitorPos, sitePosition: g.sitePos, competitorsInTop10: g.competitorsInTop10, weight: g.weight })),
    gapCount: r.gapCount || 0,
    topWins: (r.topWins || []).map((w: any) => ({ keyword: w.keyword, sitePosition: w.sitePos, competitor: w.competitor, competitorPosition: w.competitorPos, weight: w.weight })),
    featureOwnership: {
      features: Object.entries(counts).map(([feature, n]) => ({ feature, label: FEATURE_LABELS[feature] || feature, keywords: n, share: n / total })),
      snippetOwners: r.features?.snippetOwners || []
    },
    methodNote: methodNote({ sampleSize: r.sampleSize, keywordsCounted: r.keywordsCounted, provider: r.provider, market: r.market, depth: r.depth, ctrSource: r.ctrSource, aioFactor: r.aioFactor, weights: r.weights }),
    scope: r.scope === 'external' ? 'external' : 'project',
    ...(r.weights?.label ? { weightLabel: String(r.weights.label), weightMode: r.weights.mode } : {})
  };
}
