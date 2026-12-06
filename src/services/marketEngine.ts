// Market analysis engine: pure functions over measured Search Console data (no storage, no network),
// so it runs the same in the browser, in the report generator and in unit tests.

import type { DayPoint, Intent, MarketGscData, QueryRow, QueryWindow } from '../types/market';

/* --------------------------------- Dates --------------------------------- */

const DAY = 86400000;
export const toMs = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));
export const fromMs = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fromMs(toMs(d) + n * DAY);
export const daysBetween = (a: string, b: string) => Math.round((toMs(b) - toMs(a)) / DAY);
const daysInMonth = (ym: string) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).getUTCDate();
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const monthLabel = (ym: string) => `${MONTHS[+ym.slice(5, 7) - 1]} ${ym.slice(0, 4)}`;

/* ------------------------- Measurement breaks ------------------------- */

export interface MeasurementBreak {
  id: string;
  date: string;
  label: string;
  detail: string;
  /** Which metrics the break distorts. */
  affects: ('impressions' | 'clicks' | 'position')[];
}

/** Known changes in how Search Console counts, shown on every trend chart. */
export const MEASUREMENT_BREAKS: MeasurementBreak[] = [
  {
    id: 'ai_mode',
    date: '2025-06-17',
    label: 'AI Mode blended in',
    detail: 'From about June 2025 Search Console counts AI Mode (and AI Overviews) inside web search totals, so these clicks and impressions are not separable.',
    affects: ['impressions', 'clicks', 'position']
  },
  {
    id: 'num100',
    date: '2025-09-10',
    label: 'num=100 break',
    detail: 'Around 10-12 Sept 2025 Google stopped honouring num=100. Impressions fell (fewer bot and deep-page impressions) and average position improved. This is a measurement change, not lost demand.',
    affects: ['impressions', 'position']
  }
];
export const NUM100_DATE = '2025-09-10';
const NUM100_END = '2025-09-12';

/** The breaks that fall inside [from, to]. */
export const breaksIn = (from: string, to: string) => MEASUREMENT_BREAKS.filter(b => b.date >= from && b.date <= to);
/** True when the two windows sit on different sides of the num=100 break (impressions not like for like). */
export const straddlesNum100 = (aFrom: string, aTo: string, bFrom: string, bTo: string) => {
  const before = (to: string) => to < NUM100_DATE;
  const after = (from: string) => from > NUM100_END;
  const inside = (f: string, t: string) => !before(t) && !after(f);
  return inside(aFrom, aTo) || inside(bFrom, bTo) || before(aTo) !== before(bTo);
};

/* ------------------------------ Series basics ------------------------------ */

export type Metric = 'impressions' | 'clicks';

/** Dense daily series from start to end; days Search Console omits are real zeros. */
export function fillDays(points: DayPoint[], start: string, end: string): DayPoint[] {
  const by = new Map(points.map(p => [p.date, p]));
  const out: DayPoint[] = [];
  if (!start || !end || start > end) return out;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    out.push(by.get(d) || { date: d, clicks: 0, impressions: 0, position: null });
  }
  return out;
}

/** Trailing k-day mean; null until k days are available. */
export function trailingMA(values: number[], k: number): (number | null)[] {
  const out: (number | null)[] = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= k) sum -= values[i - k];
    out.push(i >= k - 1 ? sum / k : null);
  }
  return out;
}

export const sumRange = (series: DayPoint[], from: string, to: string, m: Metric) =>
  series.reduce((s, p) => (p.date >= from && p.date <= to ? s + p[m] : s), 0);

const countRange = (series: DayPoint[], from: string, to: string) => series.reduce((s, p) => (p.date >= from && p.date <= to ? s + 1 : s), 0);

export const pct = (cur: number, prev: number): number | null => (prev > 0 ? ((cur - prev) / prev) * 100 : null);

/** Ordinary least squares slope of y over x = 0..n-1. */
export function olsSlope(y: number[]): number | null {
  const n = y.length;
  if (n < 3) return null;
  const mx = (n - 1) / 2;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - mx) * (y[i] - my);
    den += (i - mx) ** 2;
  }
  return den ? num / den : null;
}

/* --------------------------------- Chart data --------------------------------- */

export interface ChartPoint {
  date: string;
  value: number;
  ma7: number | null;
  ma28: number | null;
  /** Same weekday 364 days earlier, 7-day average (null without overlap). */
  lastYear7: number | null;
}

export function chartSeries(series: DayPoint[], m: Metric): ChartPoint[] {
  const v = series.map(p => p[m]);
  const ma7 = trailingMA(v, 7);
  const ma28 = trailingMA(v, 28);
  const idx = new Map(series.map((p, i) => [p.date, i]));
  return series.map((p, i) => {
    const j = idx.get(addDays(p.date, -364));
    return { date: p.date, value: v[i], ma7: ma7[i], ma28: ma28[i], lastYear7: j !== undefined ? ma7[j] : null };
  });
}

/* --------------------------------- Year over year --------------------------------- */

export interface YoyResult {
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  cur: number;
  prev: number;
  changePct: number | null;
  /** Share of the window that has data one year earlier (0-1). */
  coverage: number;
  crossesNum100: boolean;
}

/** Last `days` days vs the same weekdays 364 days earlier. null when there is no overlap. */
export function yoyWindow(series: DayPoint[], days: number, m: Metric): YoyResult | null {
  if (!series.length) return null;
  const start = series[0].date;
  const to = series[series.length - 1].date;
  const from = addDays(to, -(days - 1));
  const prevFrom = addDays(from, -364);
  const prevTo = addDays(to, -364);
  if (prevTo < start) return null;
  const effFrom = prevFrom < start ? addDays(start, 364) : from;
  const covered = daysBetween(effFrom, to) + 1;
  const cur = sumRange(series, effFrom, to, m);
  const prev = sumRange(series, addDays(effFrom, -364), prevTo, m);
  return { from: effFrom, to, prevFrom: addDays(effFrom, -364), prevTo, cur, prev, changePct: pct(cur, prev), coverage: covered / days, crossesNum100: straddlesNum100(effFrom, to, addDays(effFrom, -364), prevTo) };
}

export interface MonthTotal {
  month: string;
  clicks: number;
  impressions: number;
  days: number;
  complete: boolean;
}

export function monthlyTotals(series: DayPoint[]): MonthTotal[] {
  const by = new Map<string, MonthTotal>();
  for (const p of series) {
    const ym = p.date.slice(0, 7);
    const t = by.get(ym) || { month: ym, clicks: 0, impressions: 0, days: 0, complete: false };
    t.clicks += p.clicks;
    t.impressions += p.impressions;
    t.days++;
    by.set(ym, t);
  }
  const out = Array.from(by.values()).sort((a, b) => (a.month < b.month ? -1 : 1));
  out.forEach(t => (t.complete = t.days === daysInMonth(t.month)));
  return out;
}

export interface MonthYoy {
  month: string;
  cur: number;
  prev: number;
  changePct: number | null;
  crossesNum100: boolean;
}

/** Calendar months whose same month a year earlier is also complete (at most 4 with 16 months of data). */
export function monthlyYoy(series: DayPoint[], m: Metric): MonthYoy[] {
  const months = monthlyTotals(series);
  const by = new Map(months.map(t => [t.month, t]));
  const out: MonthYoy[] = [];
  for (const t of months) {
    if (!t.complete) continue;
    const prevYm = `${+t.month.slice(0, 4) - 1}${t.month.slice(4)}`;
    const p = by.get(prevYm);
    if (!p || !p.complete) continue;
    const end = (ym: string) => `${ym}-${String(daysInMonth(ym)).padStart(2, '0')}`;
    out.push({ month: t.month, cur: t[m], prev: p[m], changePct: pct(t[m], p[m]), crossesNum100: straddlesNum100(`${t.month}-01`, end(t.month), `${prevYm}-01`, end(prevYm)) });
  }
  return out;
}

/* --------------------------------- 90 vs 90 trend --------------------------------- */

export interface TrendCompare {
  days: number;
  last: { from: string; to: string; total: number; mean: number; slopePerDay: number | null; slopePctPer30d: number | null };
  prev: { from: string; to: string; total: number; mean: number; slopePerDay: number | null; slopePctPer30d: number | null } | null;
  levelChangePct: number | null;
  /** Direction of the latest window's slope: rising, falling or flat (|slope| under 2% of the mean per 30 days). */
  direction: 'rising' | 'falling' | 'flat' | 'n/a';
  crossesNum100: boolean;
}

/** OLS slope of the last `days` days vs the `days` before (on the 7-day average, which removes weekday swings). */
export function trendCompare(series: DayPoint[], m: Metric, days = 90): TrendCompare | null {
  if (series.length < Math.min(28, days)) return null;
  const v = series.map(p => p[m]);
  const ma7 = trailingMA(v, 7);
  const n = series.length;
  const win = (endIdx: number) => {
    const startIdx = endIdx - days + 1;
    if (startIdx < 0) return null;
    const vals = v.slice(startIdx, endIdx + 1);
    const smooth = ma7.slice(startIdx, endIdx + 1).filter((x): x is number => x !== null);
    const total = vals.reduce((a, b) => a + b, 0);
    const mean = total / vals.length;
    const slope = smooth.length >= 14 ? olsSlope(smooth) : null;
    return { from: series[startIdx].date, to: series[endIdx].date, total, mean, slopePerDay: slope, slopePctPer30d: slope !== null && mean > 0 ? ((slope * 30) / mean) * 100 : null };
  };
  const effDays = Math.min(days, n);
  const last = (() => {
    const startIdx = n - effDays;
    const vals = v.slice(startIdx);
    const smooth = ma7.slice(startIdx).filter((x): x is number => x !== null);
    const total = vals.reduce((a, b) => a + b, 0);
    const mean = total / vals.length;
    const slope = smooth.length >= 14 ? olsSlope(smooth) : null;
    return { from: series[startIdx].date, to: series[n - 1].date, total, mean, slopePerDay: slope, slopePctPer30d: slope !== null && mean > 0 ? ((slope * 30) / mean) * 100 : null };
  })();
  const prev = effDays === days ? win(n - days - 1) : null;
  const s = last.slopePctPer30d;
  return {
    days: effDays,
    last,
    prev,
    levelChangePct: prev ? pct(last.total, prev.total) : null,
    direction: s === null ? 'n/a' : Math.abs(s) < 2 ? 'flat' : s > 0 ? 'rising' : 'falling',
    crossesNum100: !!prev && straddlesNum100(last.from, last.to, prev.from, prev.to)
  };
}

/* --------------------------------- Seasonality --------------------------------- */

export interface SeasonMonth {
  month: number; // 1-12
  index: number | null;
  /** Number of calendar months (years) the index is based on. */
  n: number;
  years: string[];
}

export interface Seasonality {
  months: SeasonMonth[];
  provisional: boolean;
  spanDays: number;
  monthsCovered: number;
  adjustedForNum100: boolean;
  /** Impressions after ÷ before the break, per click (e.g. 0.7 = 30% fewer impressions counted). */
  num100Factor: number | null;
  /** The data spans the break but there were too few clicks to measure it. */
  num100Unadjusted: boolean;
  method: string;
}

/**
 * Size of the Sept 2025 num=100 step in impressions, from the impressions-per-click ratio in the 28 days
 * before vs after the break (transition days skipped). Demand and seasonality move clicks and impressions
 * together, so the ratio isolates the counting change. null when the data does not span the break or has
 * under 200 clicks on either side.
 */
export function estimateNum100Factor(series: DayPoint[]): { factor: number; before: { clicks: number; impressions: number; days: number }; after: { clicks: number; impressions: number; days: number } } | null {
  const bFrom = addDays(NUM100_DATE, -28);
  const aTo = addDays(NUM100_END, 28);
  const sum = (from: string, to: string) => {
    let c = 0;
    let i = 0;
    let d = 0;
    for (const p of series) {
      if (p.date < from || p.date > to) continue;
      c += p.clicks;
      i += p.impressions;
      d++;
    }
    return { clicks: c, impressions: i, days: d };
  };
  const before = sum(bFrom, addDays(NUM100_DATE, -1));
  const after = sum(addDays(NUM100_END, 1), aTo);
  if (before.days < 14 || after.days < 14 || before.clicks < 200 || after.clicks < 200 || !before.impressions || !after.impressions) return null;
  const factor = after.impressions / after.clicks / (before.impressions / before.clicks);
  return factor > 0 && factor < 1.5 ? { factor, before, after } : null;
}

/**
 * Seasonality index per calendar month.
 * 1. For impressions spanning Sept 2025, scale the days before the num=100 break by the measured step (estimateNum100Factor).
 * 2. Fit a log-linear trend to the daily series: log(1 + y) = a + b·t.
 * 3. Ratio of each day to its trend value; average the ratios per month (months with at least 20 days of data).
 * 4. Average the same calendar month over the years available, then scale so the months average 1.
 * Index 1.2 = that month runs 20% above the trend. Provisional under 24 months.
 */
export function seasonalityIndex(series: DayPoint[], m: Metric): Seasonality | null {
  if (series.length < 120) return null;
  const n = series.length;
  const spansBreak = m === 'impressions' && series[0].date < NUM100_DATE && series[n - 1].date > NUM100_END;
  const step = spansBreak ? estimateNum100Factor(series) : null;
  const val = series.map(p => (step && p.date < NUM100_DATE ? p[m] * step.factor : p[m]));
  const skip = (d: string) => spansBreak && d >= NUM100_DATE && d <= NUM100_END;
  const y: number[] = [];
  const x: number[] = [];
  for (let i = 0; i < n; i++) {
    if (skip(series[i].date)) continue;
    y.push(Math.log1p(val[i]));
    x.push(i);
  }
  const mx = x.reduce((a, b) => a + b, 0) / x.length;
  const my = y.reduce((a, b) => a + b, 0) / y.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < x.length; i++) {
    num += (x[i] - mx) * (y[i] - my);
    den += (x[i] - mx) ** 2;
  }
  if (!den) return null;
  const b = num / den;
  const a = my - b * mx;
  const ratioByMonth = new Map<string, { sum: number; days: number }>();
  for (let i = 0; i < n; i++) {
    if (skip(series[i].date)) continue;
    const trend = Math.expm1(a + b * i);
    if (!(trend > 0)) continue;
    const ym = series[i].date.slice(0, 7);
    const r = ratioByMonth.get(ym) || { sum: 0, days: 0 };
    r.sum += val[i] / trend;
    r.days++;
    ratioByMonth.set(ym, r);
  }
  const perCal = new Map<number, { vals: number[]; years: string[] }>();
  for (const [ym, r] of ratioByMonth) {
    if (r.days < 20) continue;
    const mo = +ym.slice(5, 7);
    const e = perCal.get(mo) || { vals: [], years: [] };
    e.vals.push(r.sum / r.days);
    e.years.push(ym.slice(0, 4));
    perCal.set(mo, e);
  }
  const raw = Array.from({ length: 12 }, (_, i) => {
    const e = perCal.get(i + 1);
    return e ? e.vals.reduce((s, v) => s + v, 0) / e.vals.length : null;
  });
  const avail = raw.filter((v): v is number => v !== null);
  if (avail.length < 3) return null;
  const mean = avail.reduce((s, v) => s + v, 0) / avail.length;
  const spanDays = daysBetween(series[0].date, series[n - 1].date) + 1;
  return {
    months: raw.map((v, i) => ({ month: i + 1, index: v === null ? null : v / mean, n: perCal.get(i + 1)?.vals.length || 0, years: perCal.get(i + 1)?.years || [] })),
    provisional: spanDays < 730,
    spanDays,
    monthsCovered: avail.length,
    adjustedForNum100: !!step,
    num100Factor: step ? step.factor : null,
    num100Unadjusted: spansBreak && !step,
    method: `Daily ${m}${step ? ` (days before the Sept 2025 num=100 break scaled by ${step.factor.toFixed(2)}, the measured change in impressions per click)` : ''} divided by a log-linear trend, averaged per calendar month and scaled so the months average 1.`
  };
}

/* ------------------------- Demand vs performance ------------------------- */

export interface DemandSplit {
  /** Queries in both windows whose average position moved less than 1 place. */
  stable: { queries: number; impressionsCur: number; impressionsPrev: number; changePct: number | null };
  /** Queries in both windows whose position moved 1 place or more. */
  moved: { queries: number; impressionsCur: number; impressionsPrev: number; changePct: number | null };
  newQueries: { queries: number; impressions: number; clicks: number };
  lostQueries: { queries: number; impressions: number; clicks: number };
  /** Exact split of the click change over queries in both windows: ΔI·CTR_prev (demand) + I_cur·ΔCTR (performance). */
  clicks: { change: number; demand: number; performance: number; newLost: number };
}

export function demandSplit(cur: QueryRow[], prev: QueryRow[]): DemandSplit {
  const pm = new Map(prev.map(r => [r.q, r]));
  const seen = new Set<string>();
  const out: DemandSplit = {
    stable: { queries: 0, impressionsCur: 0, impressionsPrev: 0, changePct: null },
    moved: { queries: 0, impressionsCur: 0, impressionsPrev: 0, changePct: null },
    newQueries: { queries: 0, impressions: 0, clicks: 0 },
    lostQueries: { queries: 0, impressions: 0, clicks: 0 },
    clicks: { change: 0, demand: 0, performance: 0, newLost: 0 }
  };
  for (const c of cur) {
    const p = pm.get(c.q);
    seen.add(c.q);
    if (!p || p.impressions <= 0) {
      out.newQueries.queries++;
      out.newQueries.impressions += c.impressions;
      out.newQueries.clicks += c.clicks;
      out.clicks.newLost += c.clicks - (p?.clicks || 0);
      continue;
    }
    const stable = c.position !== null && p.position !== null && Math.abs(c.position - p.position) < 1;
    const b = stable ? out.stable : out.moved;
    b.queries++;
    b.impressionsCur += c.impressions;
    b.impressionsPrev += p.impressions;
    const ctr0 = p.clicks / p.impressions;
    const ctr1 = c.impressions > 0 ? c.clicks / c.impressions : 0;
    out.clicks.demand += (c.impressions - p.impressions) * ctr0;
    out.clicks.performance += c.impressions * (ctr1 - ctr0);
  }
  for (const p of prev) {
    if (seen.has(p.q)) continue;
    out.lostQueries.queries++;
    out.lostQueries.impressions += p.impressions;
    out.lostQueries.clicks += p.clicks;
    out.clicks.newLost -= p.clicks;
  }
  out.stable.changePct = pct(out.stable.impressionsCur, out.stable.impressionsPrev);
  out.moved.changePct = pct(out.moved.impressionsCur, out.moved.impressionsPrev);
  out.clicks.change = out.clicks.demand + out.clicks.performance + out.clicks.newLost;
  return out;
}

/* --------------------------------- Text --------------------------------- */

export const normalizeQuery = (q: string) =>
  q
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}\s'-]/gu, ' ')
    .replace(/['-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const STOP_WORDS = new Set(
  'a an the and or of for to in on at by with from into onto about over under near me my our your their his her its is are was were be been being do does did can could should would will shall may might must i you we they he she it this that these those there here as if than then so not no yes vs versus via per up out off new use using used get make one two all any some more most very just also how what why when where who whom whose which'.split(' ')
);

/** Intent words: used for intent, never as topic keys. */
export const MODIFIERS = new Set(
  'best top cheap cheapest cheaper affordable price prices pricing cost costs buy order purchase shop store sale sell selling deal deals discount coupon quote quotes online free review reviews compare comparison alternative alternatives guide tutorial tips ideas examples example meaning definition define list types type kind kinds near nearby local service services company companies supplier suppliers manufacturer manufacturers dealer dealers distributor distributors hire book booking rent rental login sign website official app download pdf 2023 2024 2025 2026 2027 uk usa india'.split(' ')
);

/** Light English stemmer: plurals, -ing, -ed. */
export function stem(t: string): string {
  if (t.length <= 3 || /\d/.test(t)) return t;
  if (t.endsWith('ies') && t.length > 4) return t.slice(0, -3) + 'y';
  if (/(ss|us|is|os)$/.test(t)) return t;
  if (/(xes|zes|ches|shes|sses)$/.test(t)) return t.slice(0, -2);
  if (t.endsWith('s')) return t.slice(0, -1);
  if (t.endsWith('ing') && t.length > 5) {
    const b = t.slice(0, -3);
    return /([^aeiouls])\1$/.test(b) ? b.slice(0, -1) : b;
  }
  if (t.endsWith('ed') && t.length > 4) {
    const b = t.slice(0, -2);
    return /([^aeiouls])\1$/.test(b) ? b.slice(0, -1) : b;
  }
  return t;
}

export interface TokenInfo {
  tokens: string[];
  surface: string[];
}

/** Content tokens (stemmed) in query order: stop words, intent modifiers and brand words removed. */
export function contentTokens(q: string, exclude: Set<string> = new Set()): TokenInfo {
  const tokens: string[] = [];
  const surface: string[] = [];
  for (const w of normalizeQuery(q).split(' ')) {
    if (!w || STOP_WORDS.has(w) || MODIFIERS.has(w) || exclude.has(w)) continue;
    if (w.length < 2 && !/\d/.test(w)) continue;
    if (/^\d{1,2}$/.test(w)) continue;
    const s = stem(w);
    if (exclude.has(s) || MODIFIERS.has(s)) continue;
    tokens.push(s);
    surface.push(w);
  }
  return { tokens, surface };
}

export const isBrandQuery = (q: string, brandTerms: string[]) => {
  const n = normalizeQuery(q);
  return brandTerms.some(b => {
    const t = normalizeQuery(b);
    return !!t && (` ${n} `.includes(` ${t} `) || n.replace(/\s/g, '').includes(t.replace(/\s/g, '')));
  });
};

/* --------------------------------- Intent --------------------------------- */

const RX = (words: string[]) => new RegExp(`(^|\\s)(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(\\s|$)`);
const NAV_RX = RX(['login', 'log in', 'sign in', 'signin', 'my account', 'official site', 'official website', 'customer care', 'contact number', 'phone number', 'careers', 'jobs at']);
const TRANS_RX = RX(['buy', 'order', 'purchase', 'price', 'prices', 'pricing', 'cost', 'costs', 'cheap', 'cheapest', 'deal', 'deals', 'discount', 'coupon', 'quote', 'quotation', 'for sale', 'shop', 'hire', 'book', 'booking', 'rent', 'rental', 'near me', 'nearby', 'supplier', 'suppliers', 'dealer', 'dealers', 'distributor', 'distributors', 'manufacturer', 'manufacturers', 'wholesale', 'download', 'subscribe', 'free trial', 'rfq']);
const COMM_RX = RX(['best', 'top', 'vs', 'versus', 'review', 'reviews', 'compare', 'comparison', 'alternative', 'alternatives', 'or', 'brands', 'rated', 'recommended', 'affordable']);
const INFO_RX = RX(['how', 'what', 'why', 'when', 'where', 'who', 'which', 'can', 'does', 'do', 'is', 'are', 'should', 'guide', 'tutorial', 'meaning', 'definition', 'define', 'examples', 'example', 'types', 'ideas', 'tips', 'learn', 'diagram', 'working', 'principle', 'symbol', 'difference', 'pdf', 'history']);
export const QUESTION_RX = /^(how|what|why|when|where|who|whom|which|can|could|does|do|did|is|are|was|were|should|will|would)\s/;

export interface IntentResult {
  intent: Intent;
  /** The word or rule that decided it. */
  rule: string;
}

/** Rule-based intent: navigational > transactional > commercial > informational, else unclear. */
export function classifyIntent(q: string, ctx: { brandTerms?: string[]; competitorTerms?: string[] } = {}): IntentResult {
  const n = normalizeQuery(q);
  if (!n) return { intent: 'unclear', rule: 'empty' };
  if (ctx.brandTerms?.length && isBrandQuery(n, ctx.brandTerms)) return { intent: 'navigational', rule: 'brand term' };
  const comp = (ctx.competitorTerms || []).map(normalizeQuery).filter(c => c.length > 2);
  const hitComp = comp.find(c => ` ${n} `.includes(` ${c} `));
  const m = (rx: RegExp) => n.match(rx)?.[2];
  const nav = m(NAV_RX);
  if (nav) return { intent: 'navigational', rule: `"${nav}"` };
  if (/\.(com|net|org|in|co|io)(\s|$)/.test(n) || /\bwww\b/.test(n)) return { intent: 'navigational', rule: 'domain name' };
  const tr = m(TRANS_RX);
  if (tr) return { intent: 'transactional', rule: `"${tr}"` };
  const co = m(COMM_RX);
  if (co && !(co === 'or' && !hitComp && n.split(' ').length > 6)) return { intent: 'commercial', rule: `"${co}"` };
  if (hitComp) return { intent: n === hitComp ? 'navigational' : 'commercial', rule: `competitor "${hitComp}"` };
  if (QUESTION_RX.test(n)) return { intent: 'informational', rule: 'question word' };
  const inf = m(INFO_RX);
  if (inf) return { intent: 'informational', rule: `"${inf}"` };
  return { intent: 'unclear', rule: 'no rule matched' };
}

/* --------------------------------- CTR curve --------------------------------- */

/** Default CTR by position 1-10 (AWR-style shape, research section B). */
export const DEFAULT_CTR = [0.2, 0.1, 0.065, 0.045, 0.032, 0.024, 0.018, 0.014, 0.011, 0.006];
const CTR_11_20 = 0.004;
const CTR_21_PLUS = 0.001;

export interface CtrCurve {
  /** CTR for positions 1-10. */
  values: number[];
  calibrated: boolean;
  /** Positions whose value comes from the site's own data. */
  calibratedPositions: number[];
  note: string;
}

/**
 * Fit the curve from the site's own non-brand rows: clicks ÷ impressions by rounded position (buckets with
 * at least `minImpr` impressions), made non-increasing with weighted pool-adjacent-violators. Positions
 * without enough data keep the default curve.
 */
export function calibrateCtr(rows: QueryRow[], minImpr = 300): CtrCurve {
  const b = Array.from({ length: 10 }, () => ({ c: 0, i: 0 }));
  for (const r of rows) {
    if (r.position === null || r.position < 0.5 || r.position >= 10.5 || r.impressions <= 0) continue;
    const k = Math.min(9, Math.max(0, Math.round(r.position) - 1));
    b[k].c += r.clicks;
    b[k].i += r.impressions;
  }
  const own = b.map(x => x.i >= minImpr);
  const pts = b.map((x, k) => ({ v: own[k] ? x.c / x.i : DEFAULT_CTR[k], w: own[k] ? x.i : 1 }));
  // PAVA for a non-increasing sequence.
  const blocks: { v: number; w: number; n: number }[] = [];
  for (const p of pts) {
    blocks.push({ v: p.v, w: p.w, n: 1 });
    while (blocks.length > 1 && blocks[blocks.length - 2].v < blocks[blocks.length - 1].v) {
      const b2 = blocks.pop()!;
      const b1 = blocks.pop()!;
      const w = b1.w + b2.w;
      blocks.push({ v: (b1.v * b1.w + b2.v * b2.w) / w, w, n: b1.n + b2.n });
    }
  }
  const values: number[] = [];
  blocks.forEach(bl => {
    for (let i = 0; i < bl.n; i++) values.push(Math.min(0.6, bl.v));
  });
  const calibratedPositions = own.map((o, k) => (o ? k + 1 : 0)).filter(Boolean);
  const calibrated = calibratedPositions.length >= 3;
  return calibrated
    ? { values, calibrated, calibratedPositions, note: `Fitted from your non-brand Search Console clicks ÷ impressions at positions ${calibratedPositions.join(', ')}; other positions use the default curve.` }
    : { values: [...DEFAULT_CTR], calibrated: false, calibratedPositions: [], note: 'Default CTR curve (not enough of your own data at positions 1-10 to fit one).' };
}

/** Expected CTR at a (fractional) average position. */
export function expectedCtr(curve: number[], pos: number): number {
  if (!(pos > 0)) return 0;
  if (pos <= 1) return curve[0];
  if (pos >= 20.5) return CTR_21_PLUS;
  if (pos > 10) return pos <= 11 ? curve[9] + (CTR_11_20 - curve[9]) * (pos - 10) : CTR_11_20;
  const lo = Math.floor(pos);
  const f = pos - lo;
  return curve[lo - 1] + (curve[Math.min(9, lo)] - curve[lo - 1]) * f;
}

/** Extra clicks if the query reached `target`: impressions × (expected CTR at target − current CTR), never negative. */
export function queryOpportunity(r: QueryRow, curve: number[], target: number): number {
  if (r.position === null || r.impressions <= 0 || r.position <= target) return 0;
  return Math.max(0, r.impressions * (expectedCtr(curve, target) - r.clicks / r.impressions));
}

/* --------------------------------- Clustering --------------------------------- */

export interface ClusterResult {
  /** query → topic key */
  assign: Map<string, string>;
  /** topic key → label (surface words in their usual order) */
  labels: Map<string, string>;
  genericTerms: string[];
}

export const BRAND_KEY = '__brand';
export const OTHER_KEY = '__other';

/**
 * Deterministic topic clustering.
 * - Brand queries form one topic; queries with no content words go to "Other".
 * - Unigrams and bigrams (adjacent content tokens, order-free) are counted over the `core` largest queries.
 * - Unigrams in over 30% of the core queries are "site-wide terms" (e.g. the product category) and are not topic keys on their own.
 * - Each query takes its supported bigram with the most impressions, else its supported unigram, else a site-wide term.
 * - Topics smaller than the minimum support move to the largest topic whose key words the query contains, else "Other".
 */
/**
 * Brand words to drop from topic keys: words of a brand term seen in at least as many brand queries as other queries ("acme" in "acme valves").
 * Words that are common in non-brand queries too ("valves") stay, because they describe the market, not the brand.
 * Compared by stem, counted over distinct queries.
 */
export function distinctiveBrandWords(queries: string[], brandTerms: string[]): Set<string> {
  const words = new Set(brandTerms.flatMap(b => normalizeQuery(b).split(' ')).filter(w => w.length > 2).map(stem));
  const out = new Set<string>();
  if (!words.size) return out;
  const inBrand = new Map<string, number>();
  const inOther = new Map<string, number>();
  for (const q of new Set(queries.map(normalizeQuery))) {
    if (!q) continue;
    const brand = isBrandQuery(q, brandTerms);
    const seen = new Set(q.split(' ').map(stem));
    for (const w of words) if (seen.has(w)) (brand ? inBrand : inOther).set(w, ((brand ? inBrand : inOther).get(w) || 0) + 1);
  }
  for (const w of words) if ((inBrand.get(w) || 0) > 0 && (inBrand.get(w) || 0) >= (inOther.get(w) || 0)) out.add(w);
  return out;
}

export function clusterQueries(
  input: { q: string; weight: number }[],
  opts: { brandTerms?: string[]; core?: number; minSupport?: number } = {}
): ClusterResult {
  const brandTerms = opts.brandTerms || [];
  const brandWords = distinctiveBrandWords(input.map(r => r.q), brandTerms);
  const sorted = [...input].sort((a, b) => b.weight - a.weight || (a.q < b.q ? -1 : 1));
  const assign = new Map<string, string>();
  const toks = new Map<string, TokenInfo>();
  const nonBrand: { q: string; weight: number }[] = [];
  for (const r of sorted) {
    if (brandTerms.length && isBrandQuery(r.q, brandTerms)) {
      assign.set(r.q, BRAND_KEY);
      continue;
    }
    const t = contentTokens(r.q, brandWords);
    toks.set(r.q, t);
    if (!t.tokens.length) assign.set(r.q, OTHER_KEY);
    else nonBrand.push(r);
  }
  const coreN = Math.min(nonBrand.length, opts.core ?? 4000);
  const minSupport = opts.minSupport ?? (coreN < 60 ? 2 : 3);
  const grams = (t: string[]) => {
    const uni = Array.from(new Set(t));
    const bi = new Set<string>();
    for (let i = 0; i + 1 < t.length; i++) if (t[i] !== t[i + 1]) bi.add([t[i], t[i + 1]].sort().join('|'));
    return { uni, bi: Array.from(bi) };
  };
  const df = new Map<string, number>();
  const w = new Map<string, number>();
  for (let i = 0; i < coreN; i++) {
    const r = nonBrand[i];
    const g = grams(toks.get(r.q)!.tokens);
    for (const k of [...g.uni, ...g.bi]) {
      df.set(k, (df.get(k) || 0) + 1);
      w.set(k, (w.get(k) || 0) + r.weight + 1);
    }
  }
  const generic = new Set<string>();
  if (coreN >= 30) for (const [k, n] of df) if (!k.includes('|') && n / coreN > 0.3) generic.add(k);
  const best = (keys: string[]) => {
    let top: string | null = null;
    let tw = -1;
    for (const k of keys) {
      if ((df.get(k) || 0) < minSupport) continue;
      const kw = w.get(k) || 0;
      if (kw > tw || (kw === tw && top !== null && k < top)) {
        top = k;
        tw = kw;
      }
    }
    return top;
  };
  for (const r of nonBrand) {
    const g = grams(toks.get(r.q)!.tokens);
    const key = best(g.bi) || best(g.uni.filter(u => !generic.has(u))) || best(g.uni) || OTHER_KEY;
    assign.set(r.q, key);
  }
  // Fold topics below the minimum support into a containing topic.
  const size = new Map<string, number>();
  const tw = new Map<string, number>();
  for (const r of nonBrand) {
    const k = assign.get(r.q)!;
    size.set(k, (size.get(k) || 0) + 1);
    tw.set(k, (tw.get(k) || 0) + r.weight);
  }
  const big = Array.from(size.entries())
    .filter(([k, n]) => k !== OTHER_KEY && n >= minSupport)
    .map(([k]) => k)
    .sort((a, b) => (tw.get(b) || 0) - (tw.get(a) || 0) || (a < b ? -1 : 1));
  const bigSet = new Set(big);
  for (const r of nonBrand) {
    const k = assign.get(r.q)!;
    if (bigSet.has(k) || k === OTHER_KEY) continue;
    const ts = new Set(toks.get(r.q)!.tokens);
    const home = big.find(b => b.split('|').every(x => ts.has(x)));
    assign.set(r.q, home || OTHER_KEY);
  }
  // Labels: most common surface word per stem, in the order the words usually appear.
  const surfaceCount = new Map<string, Map<string, number>>();
  const before = new Map<string, number>();
  for (const r of nonBrand) {
    const k = assign.get(r.q)!;
    if (k === OTHER_KEY) continue;
    const parts = k.split('|');
    const t = toks.get(r.q)!;
    const pos: number[] = [];
    parts.forEach(p => {
      const i = t.tokens.indexOf(p);
      pos.push(i);
      if (i >= 0) {
        const m = surfaceCount.get(`${k}#${p}`) || new Map<string, number>();
        m.set(t.surface[i], (m.get(t.surface[i]) || 0) + r.weight + 1);
        surfaceCount.set(`${k}#${p}`, m);
      }
    });
    if (parts.length === 2 && pos[0] >= 0 && pos[1] >= 0) before.set(k, (before.get(k) || 0) + (pos[0] < pos[1] ? 1 : -1) * (r.weight + 1));
  }
  const labels = new Map<string, string>([
    [BRAND_KEY, 'Brand searches'],
    [OTHER_KEY, 'Other (no shared topic)']
  ]);
  for (const k of new Set(assign.values())) {
    if (labels.has(k)) continue;
    const parts = k.split('|');
    const words = parts.map(p => {
      const m = surfaceCount.get(`${k}#${p}`);
      return m ? Array.from(m.entries()).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] : p;
    });
    if (parts.length === 2 && (before.get(k) || 0) < 0) words.reverse();
    labels.set(k, words.join(' '));
  }
  return { assign, labels, genericTerms: Array.from(generic) };
}

/* --------------------------------- Topics --------------------------------- */

export interface WindowAgg {
  queries: number;
  clicks: number;
  impressions: number;
  ctr: number | null;
  position: number | null;
}

export interface TopicQuery {
  q: string;
  cur: QueryRow | null;
  prev: QueryRow | null;
  yoy: QueryRow | null;
  intent: IntentResult;
  opportunity: number;
  expectedCtr: number | null;
  page: string | null;
}

export interface Topic {
  key: string;
  label: string;
  intent: Intent;
  intentShare: number;
  intentSource: 'rules' | 'ai';
  /** The label from the words themselves (used as a search seed; AI labels are descriptive, not search terms). */
  ruleLabel: string;
  labelSource: 'rules' | 'ai';
  isBrand: boolean;
  isOther: boolean;
  cur: WindowAgg;
  prev: WindowAgg | null;
  yoy: WindowAgg | null;
  changePct: number | null;
  clicksChangePct: number | null;
  yoyPct: number | null;
  trend: 'growing' | 'declining' | 'stable' | 'new' | 'lost' | 'n/a';
  /** Impressions change on queries whose position moved under 1 place (demand), and on the rest (rankings). */
  demandChange: number | null;
  rankingChange: number | null;
  opportunity: number;
  score: number;
  queries: TopicQuery[];
}

const agg = (rows: (QueryRow | null)[]): WindowAgg => {
  let clicks = 0;
  let impr = 0;
  let pw = 0;
  let pi = 0;
  let n = 0;
  for (const r of rows) {
    if (!r) continue;
    n++;
    clicks += r.clicks;
    impr += r.impressions;
    if (r.position !== null && r.impressions > 0) {
      pw += r.position * r.impressions;
      pi += r.impressions;
    }
  }
  return { queries: n, clicks, impressions: impr, ctr: impr > 0 ? clicks / impr : null, position: pi > 0 ? pw / pi : null };
};

export interface TopicOptions {
  brandTerms: string[];
  competitorTerms?: string[];
  targetPosition: number;
  curve: number[];
  ai?: Record<string, { label?: string; intent?: Intent; mergeInto?: string | null }> | null;
  core?: number;
}

/** Cluster every query of the three windows and compute per-topic metrics, trend and opportunity. */
export function buildTopics(win: { cur: QueryWindow | null; prev: QueryWindow | null; yoy: QueryWindow | null }, topPages: Record<string, string>, o: TopicOptions): { topics: Topic[]; genericTerms: string[] } {
  const cur = new Map((win.cur?.rows || []).map(r => [r.q, r]));
  const prev = win.prev ? new Map(win.prev.rows.map(r => [r.q, r])) : null;
  const yoy = win.yoy ? new Map(win.yoy.rows.map(r => [r.q, r])) : null;
  const weight = new Map<string, number>();
  for (const m of [cur, prev, yoy]) if (m) for (const r of m.values()) weight.set(r.q, (weight.get(r.q) || 0) + r.impressions);
  const cl = clusterQueries(
    Array.from(weight.entries()).map(([q, w]) => ({ q, weight: w })),
    { brandTerms: o.brandTerms, core: o.core }
  );
  // AI merges (validated: target must exist and not itself be merged away).
  const ai = o.ai || {};
  const keys = new Set(cl.assign.values());
  const mergeOf = (k: string) => {
    const t = ai[k]?.mergeInto;
    return t && t !== k && keys.has(t) && !ai[t]?.mergeInto ? t : k;
  };
  const groups = new Map<string, string[]>();
  for (const [q, k0] of cl.assign) {
    const k = mergeOf(k0);
    const g = groups.get(k);
    if (g) g.push(q);
    else groups.set(k, [q]);
  }
  const topics: Topic[] = [];
  for (const [key, qs] of groups) {
    const queries: TopicQuery[] = qs.map(q => {
      const c = cur.get(q) || null;
      const opp = c ? queryOpportunity(c, o.curve, o.targetPosition) : 0;
      return {
        q,
        cur: c,
        prev: prev ? prev.get(q) || null : null,
        yoy: yoy ? yoy.get(q) || null : null,
        intent: classifyIntent(q, { brandTerms: o.brandTerms, competitorTerms: o.competitorTerms }),
        opportunity: key === BRAND_KEY ? 0 : opp,
        expectedCtr: c && c.position !== null ? expectedCtr(o.curve, Math.min(c.position, o.targetPosition)) : null,
        page: topPages[q] || null
      };
    });
    queries.sort((a, b) => (b.cur?.impressions || 0) - (a.cur?.impressions || 0) || (b.prev?.impressions || 0) - (a.prev?.impressions || 0) || (a.q < b.q ? -1 : 1));
    const ca = agg(queries.map(x => x.cur));
    const pa = prev ? agg(queries.map(x => x.prev)) : null;
    const ya = yoy ? agg(queries.map(x => x.yoy)) : null;
    // Intent: impression-weighted vote; "unclear" only wins when nothing else reaches 30%.
    const votes = new Map<Intent, number>();
    let tot = 0;
    for (const x of queries) {
      const wgt = (x.cur?.impressions || 0) + (x.prev?.impressions || 0) + 1;
      votes.set(x.intent.intent, (votes.get(x.intent.intent) || 0) + wgt);
      tot += wgt;
    }
    const ranked = Array.from(votes.entries()).sort((a, b) => b[1] - a[1]);
    const clear = ranked.filter(([i]) => i !== 'unclear');
    let intent: Intent = ranked[0][0];
    let share = ranked[0][1] / tot;
    if (intent === 'unclear' && clear.length && clear[0][1] / tot >= 0.3) {
      intent = clear[0][0];
      share = clear[0][1] / tot;
    }
    let demand: number | null = null;
    let ranking: number | null = null;
    if (pa) {
      demand = 0;
      ranking = 0;
      for (const x of queries) {
        if (!x.cur || !x.prev) continue;
        const d = x.cur.impressions - x.prev.impressions;
        if (x.cur.position !== null && x.prev.position !== null && Math.abs(x.cur.position - x.prev.position) < 1) demand += d;
        else ranking += d;
      }
    }
    const changePct = pa ? pct(ca.impressions, pa.impressions) : null;
    const delta = pa ? ca.impressions - pa.impressions : 0;
    const minAbs = Math.max(30, (pa?.impressions || 0) * 0.02);
    const trend: Topic['trend'] = !pa
      ? 'n/a'
      : pa.impressions === 0 && ca.impressions > 0
        ? 'new'
        : ca.impressions === 0 && pa.impressions > 0
          ? 'lost'
          : changePct !== null && changePct >= 15 && delta >= minAbs
            ? 'growing'
            : changePct !== null && changePct <= -15 && -delta >= minAbs
              ? 'declining'
              : 'stable';
    const a = ai[key];
    topics.push({
      key,
      label: a?.label || cl.labels.get(key) || key,
      ruleLabel: cl.labels.get(key) || key,
      labelSource: a?.label ? 'ai' : 'rules',
      intent: key === BRAND_KEY ? 'navigational' : a?.intent || intent,
      intentSource: a?.intent && key !== BRAND_KEY ? 'ai' : 'rules',
      intentShare: share,
      isBrand: key === BRAND_KEY,
      isOther: key === OTHER_KEY,
      cur: ca,
      prev: pa,
      yoy: ya,
      changePct,
      clicksChangePct: pa ? pct(ca.clicks, pa.clicks) : null,
      yoyPct: ya ? pct(ca.impressions, ya.impressions) : null,
      trend,
      demandChange: demand,
      rankingChange: ranking,
      opportunity: queries.reduce((s, x) => s + x.opportunity, 0),
      score: 0,
      queries
    });
  }
  const maxOpp = Math.max(0, ...topics.filter(t => !t.isBrand).map(t => t.opportunity));
  topics.forEach(t => (t.score = maxOpp > 0 && !t.isBrand ? Math.round((t.opportunity / maxOpp) * 100) : 0));
  topics.sort((a, b) => b.cur.impressions - a.cur.impressions || (b.prev?.impressions || 0) - (a.prev?.impressions || 0) || (a.key < b.key ? -1 : 1));
  return { topics, genericTerms: cl.genericTerms };
}

/* --------------------------------- Ideas --------------------------------- */

export const QUESTION_MODIFIERS = ['how', 'what', 'why', 'when', 'where', 'which', 'who', 'can', 'is', 'does', 'best', 'vs', 'for', 'near me', 'cost'];

/** Seeds: offerings, key topics, then the largest non-brand topics; deduped, at most `max`. */
export function buildSeeds(business: { offerings?: string[]; keyTopics?: string[] } | undefined | null, topics: { label: string; ruleLabel?: string; isBrand: boolean; isOther: boolean }[], max: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (s: string) => {
    const n = normalizeQuery(s).split(' ').slice(0, 6).join(' ');
    if (n.length < 3 || seen.has(n)) return;
    seen.add(n);
    out.push(n);
  };
  (business?.offerings || []).forEach(add);
  (business?.keyTopics || []).forEach(add);
  topics.filter(t => !t.isBrand && !t.isOther).forEach(t => add(t.ruleLabel || t.label));
  return out.slice(0, max);
}

/** The autocomplete requests one seed expands to (seed, seed + a-z, question modifiers). */
export function expansionQueries(seed: string, opts: { az: boolean; questions: boolean }): { q: string; kind: 'autocomplete' | 'autocomplete_az' | 'autocomplete_question' }[] {
  const out: { q: string; kind: 'autocomplete' | 'autocomplete_az' | 'autocomplete_question' }[] = [{ q: seed, kind: 'autocomplete' }];
  if (opts.questions) for (const m of QUESTION_MODIFIERS) out.push(['for', 'vs', 'near me', 'cost'].includes(m) ? { q: `${seed} ${m}`, kind: 'autocomplete_question' } : { q: `${m} ${seed}`, kind: 'autocomplete_question' });
  if (opts.az) for (let c = 97; c <= 122; c++) out.push({ q: `${seed} ${String.fromCharCode(c)}`, kind: 'autocomplete_az' });
  return out;
}

export type IdeaStatus = 'ranking' | 'new' | 'competitor';

export interface IdeaRow {
  text: string;
  sources: string[];
  seeds: string[];
  isQuestion: boolean;
  intent: IntentResult;
  status: IdeaStatus;
  /** Search Console data of the same query (current window). */
  gsc: QueryRow | null;
  tracked: boolean;
  competitorDomains: string[];
  topicKey: string | null;
  topicLabel: string | null;
}

/**
 * Mark each idea: "ranking" when the same query (normalised) has Search Console impressions, "competitor" when
 * competitor data lists it and the site does not rank, else "new". Ideas join the topic whose key words they contain.
 */
export function annotateIdeas(
  ideas: { text: string; sources: string[]; seeds: string[] }[],
  ctx: { gsc: QueryRow[]; tracked: string[]; competitor: Map<string, string[]>; topics: Topic[]; brandTerms: string[]; competitorTerms?: string[] }
): IdeaRow[] {
  const gscBy = new Map<string, QueryRow>();
  for (const r of ctx.gsc) {
    const k = normalizeQuery(r.q);
    const e = gscBy.get(k);
    if (!e || r.impressions > e.impressions) gscBy.set(k, r);
  }
  const tracked = new Set(ctx.tracked.map(normalizeQuery));
  const topicKeys = ctx.topics.filter(t => !t.isBrand && !t.isOther).map(t => ({ t, parts: t.key.split('|') }));
  const brandWords = distinctiveBrandWords([...ctx.gsc.map(r => r.q), ...ideas.map(i => i.text)], ctx.brandTerms);
  const seen = new Set<string>();
  const out: IdeaRow[] = [];
  for (const i of ideas) {
    const n = normalizeQuery(i.text);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    const g = gscBy.get(n) || null;
    const comp = ctx.competitor.get(n) || [];
    const ts = new Set(contentTokens(n, brandWords).tokens);
    const home = topicKeys.filter(x => x.parts.every(p => ts.has(p))).sort((a, b) => b.parts.length - a.parts.length || b.t.cur.impressions - a.t.cur.impressions)[0]?.t || null;
    out.push({
      text: n,
      sources: i.sources,
      seeds: i.seeds,
      isQuestion: QUESTION_RX.test(n) || i.sources.includes('paa'),
      intent: classifyIntent(n, { brandTerms: ctx.brandTerms, competitorTerms: ctx.competitorTerms }),
      status: g && g.impressions > 0 ? 'ranking' : comp.length ? 'competitor' : 'new',
      gsc: g,
      tracked: tracked.has(n),
      competitorDomains: comp,
      topicKey: home?.key || null,
      topicLabel: home?.label || null
    });
  }
  return out;
}

/** Search Console queries phrased as questions (step 3 of the question pipeline). */
export const gscQuestions = (rows: QueryRow[], brandTerms: string[], max = 200) =>
  rows
    .filter(r => QUESTION_RX.test(normalizeQuery(r.q)) && !isBrandQuery(r.q, brandTerms))
    .sort((a, b) => b.impressions - a.impressions)
    .slice(0, max);

/* ------------------------- Local (browser) data set ------------------------- */

export interface LocalRow {
  date: string;
  query: string;
  pageUrl?: string;
  clicks: number;
  impressions: number;
  position: number;
}

/**
 * Build the engine input from the Search Console rows synced into the browser (date × query × page).
 * Daily totals are sums of query rows (anonymised queries are not in them). Windows: 90 vs 90 days when
 * the rows cover 180 days, else two equal halves of whole weeks.
 */
export function localDataset(rows: LocalRow[], brandTerms: string[]): MarketGscData | null {
  if (!rows.length) return null;
  let start = rows[0].date;
  let end = rows[0].date;
  const tot = new Map<string, { c: number; i: number; pw: number; pi: number }>();
  const br = new Map<string, { c: number; i: number; pw: number; pi: number }>();
  const nb = new Map<string, { c: number; i: number; pw: number; pi: number }>();
  const brandCache = new Map<string, boolean>();
  const add = (m: Map<string, { c: number; i: number; pw: number; pi: number }>, r: LocalRow) => {
    const e = m.get(r.date) || { c: 0, i: 0, pw: 0, pi: 0 };
    e.c += r.clicks || 0;
    e.i += r.impressions || 0;
    if (r.position > 0 && r.impressions > 0) {
      e.pw += r.position * r.impressions;
      e.pi += r.impressions;
    }
    m.set(r.date, e);
  };
  for (const r of rows) {
    if (!r.date) continue;
    if (r.date < start) start = r.date;
    if (r.date > end) end = r.date;
    add(tot, r);
    if (brandTerms.length) {
      let b = brandCache.get(r.query);
      if (b === undefined) {
        b = isBrandQuery(r.query || '', brandTerms);
        brandCache.set(r.query, b);
      }
      add(b ? br : nb, r);
    }
  }
  const toPoints = (m: Map<string, { c: number; i: number; pw: number; pi: number }>) =>
    Array.from(m.entries())
      .map(([date, e]) => ({ date, clicks: e.c, impressions: e.i, position: e.pi ? e.pw / e.pi : null }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  const span = daysBetween(start, end) + 1;
  const len = span >= 180 ? 90 : Math.max(7, Math.floor(span / 2 / 7) * 7 || Math.floor(span / 2));
  const curFrom = addDays(end, -(len - 1));
  const prevTo = addDays(curFrom, -1);
  const prevFrom = addDays(prevTo, -(len - 1));
  const yoyFrom = addDays(curFrom, -364);
  const yoyTo = addDays(end, -364);
  const windowRows = (from: string, to: string): QueryWindow | null => {
    if (from < start) return null;
    const m = new Map<string, { c: number; i: number; pw: number; pi: number }>();
    for (const r of rows) {
      if (r.date < from || r.date > to || !r.query) continue;
      const e = m.get(r.query) || { c: 0, i: 0, pw: 0, pi: 0 };
      e.c += r.clicks || 0;
      e.i += r.impressions || 0;
      if (r.position > 0 && r.impressions > 0) {
        e.pw += r.position * r.impressions;
        e.pi += r.impressions;
      }
      m.set(r.query, e);
    }
    return { start: from, end: to, truncated: false, rows: Array.from(m.entries()).map(([q, e]) => ({ q, clicks: e.c, impressions: e.i, position: e.pi ? e.pw / e.pi : null })) };
  };
  const pages = new Map<string, { p: string; i: number }>();
  for (const r of rows) {
    if (r.date < curFrom || !r.pageUrl || !r.query) continue;
    const k = r.query + '\u0000' + r.pageUrl;
    const e = pages.get(k) || { p: r.pageUrl, i: 0 };
    e.i += r.impressions || 0;
    pages.set(k, e);
  }
  const topPages: Record<string, string> = {};
  const topImp: Record<string, number> = {};
  for (const [k, e] of pages) {
    const q = k.slice(0, k.indexOf('\u0000'));
    if (!(q in topImp) || e.i > topImp[q]) {
      topImp[q] = e.i;
      topPages[q] = e.p;
    }
  }
  return {
    source: 'local',
    fetchedAt: null,
    startDate: start,
    endDate: end,
    brandTerms,
    daily: { total: toPoints(tot), brand: brandTerms.length ? toPoints(br) : null, nonBrand: brandTerms.length ? toPoints(nb) : null },
    totalIncludesAnonymised: false,
    windows: { cur: windowRows(curFrom, end), prev: windowRows(prevFrom, prevTo), yoy: yoyFrom >= start ? windowRows(yoyFrom, yoyTo) : null },
    topPages
  };
}

/* --------------------------------- Whole analysis --------------------------------- */

export interface BrandSplit {
  brandImpressions: number;
  nonBrandImpressions: number;
  brandClicks: number;
  nonBrandClicks: number;
  /** Impressions in the totals that no query row carries (anonymised queries); null without date totals. */
  anonymisedImpressions: number | null;
  brandShareImpr: number | null;
  brandShareClicks: number | null;
  prevBrandShareClicks: number | null;
}

export interface MarketAnalysis {
  data: MarketGscData;
  historyDays: number;
  series: { total: DayPoint[]; brand: DayPoint[] | null; nonBrand: DayPoint[] | null };
  /** The series demand is measured on: non-brand when brand terms exist, else total. */
  demandKey: 'nonBrand' | 'total';
  windowDays: number;
  trend: { impressions: TrendCompare | null; clicks: TrendCompare | null };
  yoy: { impressions28: YoyResult | null; impressions90: YoyResult | null; clicks28: YoyResult | null; clicks90: YoyResult | null };
  monthlyYoy: { impressions: MonthYoy[]; clicks: MonthYoy[] };
  seasonality: { impressions: Seasonality | null; clicks: Seasonality | null };
  brand: BrandSplit | null;
  split: DemandSplit | null;
  curve: CtrCurve;
  topics: Topic[];
  genericTerms: string[];
  warnings: string[];
}

export function analyze(data: MarketGscData, o: { targetPosition: number; competitorTerms?: string[]; ai?: TopicOptions['ai']; core?: number }): MarketAnalysis {
  const start = data.startDate;
  const end = data.endDate;
  const fill = (p: DayPoint[] | null) => (p ? fillDays(p, start, end) : null);
  const series = { total: fill(data.daily.total) || [], brand: fill(data.daily.brand), nonBrand: fill(data.daily.nonBrand) };
  const demandKey: 'nonBrand' | 'total' = series.nonBrand && data.brandTerms.length ? 'nonBrand' : 'total';
  const ds = (demandKey === 'nonBrand' ? series.nonBrand : series.total) || [];
  const historyDays = start && end ? daysBetween(start, end) + 1 : 0;
  const cur = data.windows.cur;
  const prev = data.windows.prev;
  const windowDays = cur ? daysBetween(cur.start, cur.end) + 1 : 0;
  const warnings: string[] = [];
  if (historyDays < 120) warnings.push(`Only ${historyDays} days of history: seasonality needs at least 4 months and year over year needs 13.`);
  if (cur?.truncated) warnings.push('Search Console returned its row limit for the current window, so the smallest queries are missing from topics.');
  const nonBrandRows = (cur?.rows || []).filter(r => !isBrandQuery(r.q, data.brandTerms));
  const curve = calibrateCtr(nonBrandRows);
  let brand: BrandSplit | null = null;
  if (series.brand && series.nonBrand && cur) {
    const bi = sumRange(series.brand, cur.start, cur.end, 'impressions');
    const ni = sumRange(series.nonBrand, cur.start, cur.end, 'impressions');
    const bc = sumRange(series.brand, cur.start, cur.end, 'clicks');
    const nc = sumRange(series.nonBrand, cur.start, cur.end, 'clicks');
    const ti = sumRange(series.total, cur.start, cur.end, 'impressions');
    const pbc = prev ? sumRange(series.brand, prev.start, prev.end, 'clicks') : 0;
    const pnc = prev ? sumRange(series.nonBrand, prev.start, prev.end, 'clicks') : 0;
    brand = {
      brandImpressions: bi,
      nonBrandImpressions: ni,
      brandClicks: bc,
      nonBrandClicks: nc,
      anonymisedImpressions: data.totalIncludesAnonymised ? Math.max(0, ti - bi - ni) : null,
      brandShareImpr: bi + ni > 0 ? (bi / (bi + ni)) * 100 : null,
      brandShareClicks: bc + nc > 0 ? (bc / (bc + nc)) * 100 : null,
      prevBrandShareClicks: pbc + pnc > 0 ? (pbc / (pbc + pnc)) * 100 : null
    };
  }
  const { topics, genericTerms } = buildTopics(data.windows, data.topPages, { brandTerms: data.brandTerms, competitorTerms: o.competitorTerms, targetPosition: o.targetPosition, curve: curve.values, ai: o.ai, core: o.core });
  return {
    data,
    historyDays,
    series,
    demandKey,
    windowDays,
    trend: { impressions: trendCompare(ds, 'impressions', 90), clicks: trendCompare(ds, 'clicks', 90) },
    yoy: { impressions28: yoyWindow(ds, 28, 'impressions'), impressions90: yoyWindow(ds, 90, 'impressions'), clicks28: yoyWindow(ds, 28, 'clicks'), clicks90: yoyWindow(ds, 90, 'clicks') },
    monthlyYoy: { impressions: monthlyYoy(ds, 'impressions'), clicks: monthlyYoy(ds, 'clicks') },
    seasonality: { impressions: seasonalityIndex(ds, 'impressions'), clicks: seasonalityIndex(ds, 'clicks') },
    brand,
    split: cur && prev ? demandSplit(cur.rows.filter(r => demandKey === 'total' || !isBrandQuery(r.q, data.brandTerms)), prev.rows.filter(r => demandKey === 'total' || !isBrandQuery(r.q, data.brandTerms))) : null,
    curve,
    topics,
    genericTerms,
    warnings
  };
}

/* --------------------------------- CSV --------------------------------- */

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  const cell = (v: string | number | null | undefined) => {
    if (v === null || v === undefined) return 'n/a';
    const s = String(v);
    // Neutralise spreadsheet formulas in text cells.
    const safe = typeof v === 'string' && /^[=+\-@]/.test(s) ? `'${s}` : s;
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [header, ...rows].map(r => r.map(cell).join(',')).join('\n');
}
