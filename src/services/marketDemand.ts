// Market analysis: keyword demand from the shared integrations (Google Ads, Bing, Wikipedia, Google Trends).
// Pure functions used by the screens, the AI brief facts and the report; no network calls here.

import { MONTHS, clusterQueries, contentTokens, normalizeQuery, OTHER_KEY } from './marketEngine';
import type { BriefFact, DemandRun, DemandSource, KwVolRow, KwVolStore, MarketIntegrations, WikiTopicInterest } from '../types/market';
import type { Website } from '../types';

/** Where demand comes from, in fallback order, with the label shown next to every figure. */
export const DEMAND_CHAIN: { id: DemandSource; name: string; label: string; kind: 'third_party' | 'measured'; what: string }[] = [
  { id: 'google_ads', name: 'Google Ads', label: 'Third party: Google Ads (rounded)', kind: 'third_party', what: 'monthly searches, up to 48 months, competition and bids' },
  { id: 'bing', name: 'Bing', label: 'Third party: Bing (Bing searches only)', kind: 'third_party', what: 'Bing impressions with weekly history' },
  { id: 'wikipedia', name: 'Wikipedia', label: 'Measured: Wikipedia pageviews (proxy for interest)', kind: 'measured', what: 'pageviews of the matching articles, an interest proxy' },
  { id: 'trends', name: 'Google Trends', label: 'Third party: Google Trends (relative 0-100)', kind: 'third_party', what: 'relative interest charts in the browser, no search counts' }
];

export const demandLabel = (src: DemandSource | string | null | undefined) => DEMAND_CHAIN.find(d => d.id === src)?.label || 'n/a';

/** The demand source the integrations offer now (Google Ads, else Bing, else Wikipedia, else Trends). */
export function activeDemandSource(i: MarketIntegrations | null | undefined): DemandSource {
  if (!i) return 'trends';
  if (i.volumeSource === 'google_ads' || i.volumeSource === 'bing') return i.volumeSource;
  return i.wikipedia ? 'wikipedia' : 'trends';
}

/* ------------------------------ Monthly series ------------------------------ */

export type MonthPoint = [string, number];

/**
 * Sum of monthly searches over keywords, for months that at least 80% of the keywords with history cover
 * (so a keyword with a shorter history does not make a month look low). Oldest first.
 */
export function sumMonthly(rows: Pick<KwVolRow, 'monthly'>[]): MonthPoint[] {
  const withHist = rows.filter(r => r.monthly && r.monthly.some(m => m[1] !== null));
  if (!withHist.length) return [];
  const sum = new Map<string, number>();
  const cnt = new Map<string, number>();
  for (const r of withHist)
    for (const [m, v] of r.monthly) {
      if (v === null || v === undefined) continue;
      sum.set(m, (sum.get(m) || 0) + v);
      cnt.set(m, (cnt.get(m) || 0) + 1);
    }
  const need = Math.ceil(withHist.length * 0.8);
  return Array.from(sum.keys())
    .filter(m => (cnt.get(m) || 0) >= need)
    .sort()
    .map(m => [m, sum.get(m)!] as MonthPoint);
}

export interface MonthlySeasonality {
  months: { month: number; index: number | null; n: number }[];
  monthsCovered: number;
  /** Under 24 months: every calendar month is seen once. */
  provisional: boolean;
  method: string;
  peaks: { month: number; index: number }[];
  lows: { month: number; index: number }[];
}

/**
 * Seasonality index per calendar month (1.00 = an average month). With 24 months or more each value is divided
 * by the centred 12-month average around it (removes the trend); with 12 to 23 months by the series mean.
 */
export function seasonalityFromMonthly(series: MonthPoint[]): MonthlySeasonality | null {
  const s = series.filter(p => Number.isFinite(p[1]));
  if (s.length < 12) return null;
  const ratios: { month: number; r: number }[] = [];
  let method: string;
  if (s.length >= 24) {
    method = 'Each month divided by the centred 12-month average around it (removes the trend), averaged per calendar month, then scaled so the average month is 1.00.';
    for (let i = 6; i < s.length - 5; i++) {
      // centred 2x12 moving average
      let a = 0;
      for (let k = i - 6; k <= i + 5; k++) a += s[k][1];
      let b = 0;
      for (let k = i - 5; k <= i + 6 && k < s.length; k++) b += s[k][1];
      const ma = i + 6 < s.length ? (a + b) / 24 : a / 12;
      if (ma > 0) ratios.push({ month: +s[i][0].slice(5, 7), r: s[i][1] / ma });
    }
  } else {
    method = 'Each month divided by the average month of the period, scaled so the average month is 1.00 (under 24 months, so trend is not removed).';
    const mean = s.reduce((t, p) => t + p[1], 0) / s.length;
    if (mean <= 0) return null;
    for (const p of s) ratios.push({ month: +p[0].slice(5, 7), r: p[1] / mean });
  }
  const by = new Map<number, number[]>();
  for (const x of ratios) by.set(x.month, [...(by.get(x.month) || []), x.r]);
  const raw = Array.from({ length: 12 }, (_, i) => {
    const l = by.get(i + 1) || [];
    return { month: i + 1, index: l.length ? l.reduce((a, b) => a + b, 0) / l.length : null, n: l.length };
  });
  const avail = raw.filter(m => m.index !== null);
  if (avail.length < 6) return null;
  const mean = avail.reduce((t, m) => t + (m.index as number), 0) / avail.length;
  const months = raw.map(m => ({ ...m, index: m.index === null || mean <= 0 ? null : Math.round((m.index / mean) * 1000) / 1000 }));
  const idx = months.filter(m => m.index !== null) as { month: number; index: number; n: number }[];
  return {
    months,
    monthsCovered: avail.length,
    provisional: s.length < 24,
    method,
    peaks: idx.filter(m => m.index >= 1.1).sort((a, b) => b.index - a.index).map(m => ({ month: m.month, index: m.index })),
    lows: idx.filter(m => m.index <= 0.9).sort((a, b) => a.index - b.index).map(m => ({ month: m.month, index: m.index }))
  };
}

/** Last 12 months vs the 12 before (needs 24), and the last 3 months vs the same 3 a year earlier (needs 15). */
export function yoyFromMonthly(series: MonthPoint[]): { yoyPct: number | null; last12: number | null; prev12: number | null; recentPct: number | null; recentFrom: string | null; recentTo: string | null } {
  const v = series.map(p => p[1]);
  const sum = (a: number[]) => a.reduce((t, x) => t + x, 0);
  const out = { yoyPct: null as number | null, last12: null as number | null, prev12: null as number | null, recentPct: null as number | null, recentFrom: null as string | null, recentTo: null as string | null };
  if (v.length >= 24) {
    out.last12 = sum(v.slice(-12));
    out.prev12 = sum(v.slice(-24, -12));
    out.yoyPct = out.prev12 > 0 ? ((out.last12 - out.prev12) / out.prev12) * 100 : null;
  }
  if (v.length >= 15) {
    const cur = sum(v.slice(-3));
    const prev = sum(v.slice(-15, -12));
    out.recentPct = prev > 0 ? ((cur - prev) / prev) * 100 : null;
    out.recentFrom = series[series.length - 3][0];
    out.recentTo = series[series.length - 1][0];
  }
  return out;
}

/** Calendar-month seasonality averaged over Wikipedia topics (100 = average month in the source; scaled to 1.00 here). */
export function wikiSeasonality(items: WikiTopicInterest[]): MonthlySeasonality | null {
  const series = new Map<string, number>();
  const ok = items.filter(i => i.ok && i.monthly.length >= 12);
  if (!ok.length) return null;
  // Normalise each topic to its own mean first, so one big article does not dominate.
  for (const i of ok) {
    const mean = i.monthly.reduce((t, p) => t + p[1], 0) / i.monthly.length;
    if (mean <= 0) continue;
    for (const [m, v] of i.monthly) series.set(m, (series.get(m) || 0) + v / mean);
  }
  return seasonalityFromMonthly(Array.from(series.entries()).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

/* ------------------------------ Keyword table ------------------------------ */

export interface DemandKeywordRow {
  keyword: string;
  from: string[];
  seed: string;
  vol: KwVolRow | null;
  /** Last 12 months of searches (oldest first) for the sparkline. */
  last12: number[];
}

export function demandRows(demand: DemandRun | null | undefined, kwvol: KwVolStore | null | undefined): DemandKeywordRow[] {
  if (!demand) return [];
  const items = kwvol?.items || {};
  return demand.keywords.map(k => {
    const v = items[k.keyword] || null;
    return { keyword: k.keyword, from: k.from, seed: k.seed, vol: v, last12: (v?.monthly || []).slice(-12).map(m => m[1] ?? 0) };
  });
}

export interface DemandSummary {
  keywords: number;
  withVolume: number;
  /** Sum of the average monthly volumes of distinct keywords (overlapping searches are counted more than once). */
  totalVolume: number | null;
  monthly: MonthPoint[];
  season: MonthlySeasonality | null;
  yoy: ReturnType<typeof yoyFromMonthly>;
  top: DemandKeywordRow[];
}

export function demandSummary(rows: DemandKeywordRow[]): DemandSummary {
  const withVol = rows.filter(r => r.vol && r.vol.volume !== null);
  const monthly = sumMonthly(withVol.map(r => r.vol!));
  return {
    keywords: rows.length,
    withVolume: withVol.length,
    totalVolume: withVol.length ? withVol.reduce((t, r) => t + (r.vol!.volume || 0), 0) : null,
    monthly,
    season: seasonalityFromMonthly(monthly),
    yoy: yoyFromMonthly(monthly),
    top: [...withVol].sort((a, b) => (b.vol!.volume || 0) - (a.vol!.volume || 0)).slice(0, 10)
  };
}

/* ------------------------------ Topics from keywords ------------------------------ */

export interface KeywordTopic {
  key: string;
  label: string;
  keywords: DemandKeywordRow[];
  volume: number | null;
  monthly: MonthPoint[];
  yoyPct: number | null;
  recentPct: number | null;
  competition: { low: number; medium: number; high: number };
  bidLow: number | null;
  bidHigh: number | null;
}

/** Group keywords by shared words (the same rule clustering as Search Console topics), weighted by volume. */
export function keywordTopics(rows: DemandKeywordRow[], brandTerms: string[] = []): KeywordTopic[] {
  if (!rows.length) return [];
  const c = clusterQueries(
    rows.map(r => ({ q: r.keyword, weight: r.vol?.volume ?? 0 })),
    { brandTerms, minSupport: 2 }
  );
  const groups = new Map<string, DemandKeywordRow[]>();
  for (const r of rows) {
    const k = c.assign.get(r.keyword) || OTHER_KEY;
    groups.set(k, [...(groups.get(k) || []), r]);
  }
  const out: KeywordTopic[] = [];
  for (const [key, list] of groups) {
    const vols = list.filter(r => r.vol && r.vol.volume !== null);
    const monthly = sumMonthly(vols.map(r => r.vol!));
    const y = yoyFromMonthly(monthly);
    const comp = { low: 0, medium: 0, high: 0 };
    for (const r of vols) {
      const cmp = (r.vol!.competition || '').toLowerCase();
      if (cmp === 'low' || cmp === 'medium' || cmp === 'high') comp[cmp]++;
    }
    const lows = vols.map(r => r.vol!.lowBid).filter((x): x is number => x !== null && x !== undefined);
    const highs = vols.map(r => r.vol!.highBid).filter((x): x is number => x !== null && x !== undefined);
    out.push({
      key,
      label: c.labels.get(key) || key,
      keywords: [...list].sort((a, b) => (b.vol?.volume ?? -1) - (a.vol?.volume ?? -1)),
      volume: vols.length ? vols.reduce((t, r) => t + (r.vol!.volume || 0), 0) : null,
      monthly,
      yoyPct: y.yoyPct,
      recentPct: y.recentPct,
      competition: comp,
      bidLow: lows.length ? Math.min(...lows) : null,
      bidHigh: highs.length ? Math.max(...highs) : null
    });
  }
  return out.sort((a, b) => (a.key === OTHER_KEY ? 1 : 0) - (b.key === OTHER_KEY ? 1 : 0) || (b.volume ?? -1) - (a.volume ?? -1) || b.keywords.length - a.keywords.length);
}

/* ------------------------------ Trending now ------------------------------ */

/** Mark trending searches that share a content word (by stem) with the business terms. */
export function relatedTrending<T extends { title: string; news?: { title: string }[] }>(items: T[], terms: string[]): (T & { related: boolean; matched: string[] })[] {
  const vocab = new Map<string, string>();
  for (const t of terms) {
    const ti = contentTokens(normalizeQuery(t));
    ti.tokens.forEach((tok, i) => {
      if (tok.length > 2 && !vocab.has(tok)) vocab.set(tok, ti.surface[i] || tok);
    });
  }
  return items.map(it => {
    const text = [it.title, ...(it.news || []).map(n => n.title)].join(' ');
    const toks = new Set(contentTokens(normalizeQuery(text)).tokens);
    const matched = Array.from(vocab.keys()).filter(k => toks.has(k)).map(k => vocab.get(k)!);
    return { ...it, related: matched.length > 0, matched };
  });
}

/* ------------------------------ Trends terms ------------------------------ */

/** Default Google Trends terms: up to 5 seeds (shortest first, they compare best), else the largest topics. */
export function defaultTrendTerms(seeds: string[], topics: string[]): string[] {
  const list = Array.from(new Set([...seeds, ...topics].map(s => normalizeQuery(s)).filter(s => s.length >= 2 && s.split(' ').length <= 4)));
  return list.slice(0, 5);
}

/* ------------------------------ AI brief facts ------------------------------ */

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Facts table for the AI brief of a research website (no Search Console): keyword demand and Wikipedia interest. */
export function buildDemandFacts(website: Website, demand: DemandRun | null, kwvol: KwVolStore | null, questions: string[]): BriefFact[] {
  const f: BriefFact[] = [];
  const add = (label: string, value: number | string | null | undefined, unit: string, kind: BriefFact['kind'], source: string) => {
    if (value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return;
    f.push({ id: `F${f.length + 1}`, label, value: typeof value === 'number' ? r1(value) : value, unit, kind, source });
  };
  add('Website', website.domain, '', 'profile', 'Research website');
  if (demand) {
    add('Seed keywords', demand.seeds.join('; '), '', 'profile', 'Seeds reviewed by the user');
    add('Keywords looked up', demand.keywords.length, 'keywords', 'measured', 'Demand run');
    const rows = demandRows(demand, kwvol);
    const s = demandSummary(rows);
    const src = kwvol?.label || demandLabel(demand.source);
    if (s.totalVolume !== null) add('Sum of average monthly searches of the keywords', s.totalVolume, 'searches per month', 'third_party', src);
    if (s.yoy.yoyPct !== null) add('Searches, last 12 months vs the 12 before', s.yoy.yoyPct, '%', 'third_party', src);
    if (s.yoy.recentPct !== null) add('Searches, last 3 months vs a year earlier', s.yoy.recentPct, '%', 'third_party', src);
    s.season?.months.forEach(m => m.index !== null && add(`Search seasonality index ${MONTHS[m.month - 1]}`, m.index, 'index (1 = average)', 'third_party', src));
    s.top.forEach(r => add(`Monthly searches "${r.keyword}"`, r.vol!.volume, 'searches per month', 'third_party', src));
    keywordTopics(rows)
      .filter(t => t.key !== OTHER_KEY)
      .slice(0, 10)
      .forEach(t => add(`Topic "${t.label}" monthly searches`, t.volume, 'searches per month', 'third_party', src));
    demand.wiki.items
      .filter(w => w.ok)
      .forEach(w => {
        add(`Wikipedia "${w.article}" average daily views`, w.avgDaily, 'views per day', 'measured', 'Wikipedia pageviews (proxy for interest)');
        add(`Wikipedia "${w.article}" views year over year`, w.yoyChangePct, '%', 'measured', 'Wikipedia pageviews (proxy for interest)');
      });
  }
  questions.slice(0, 10).forEach(q => add('Question people search', q, '', 'third_party', 'Autocomplete'));
  const b = website.business;
  if (b) {
    if (b.offerings?.length) add('Offerings', b.offerings.join('; '), '', 'profile', 'Business profile');
    if (b.targetAudience?.length) add('Target audience', b.targetAudience.join('; '), '', 'profile', 'Business profile');
  }
  return f;
}
