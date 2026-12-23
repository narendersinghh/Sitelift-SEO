import { CompanyProfile, MonthlyReport, ReportConfig, ReportExclusions, ReportKeywordRow, ReportMetricPair, ReportSectionId, ReportSnapshotData, ReportTrendPoint, Website } from '../../types';
import { fmt, signed, compact } from '../ui/metrics';
import { defaultIntro, SECTION_MODULES, sectionModuleOff } from '../../services/reportGenerator';
import { moduleLabel } from '../../services/modules';

/** Reports never show em dashes: titles get a colon, other text a comma. */
export const cleanTitle = (t: string) => (t || '').replace(/\s*\u2014\s*/g, ': ');
/** Em dashes and spaced en dashes become a comma, a number range (1\u20133) becomes "1 to 3". */
export const noDash = (t: string) => t.replace(/(\d)\u2013(?=\d)/g, '$1 to ').replace(/\s*\u2014\s*|\s+\u2013\s+/g, ', ');
const deepClean = (v: unknown): unknown =>
  typeof v === 'string' ? noDash(v) : Array.isArray(v) ? v.map(deepClean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deepClean(x)])) : v;
/** A copy of a stored report with em dashes removed from every text (older reports were saved with them). */
export const cleanReport = (r: MonthlyReport): MonthlyReport => ({ ...(deepClean({ ...r, title: cleanTitle(r.title) }) as MonthlyReport) });

/** Escape text for HTML element content and attribute values. */
export const esc = (v: unknown) =>
  noDash(String(v ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** Only http(s) URLs and inline raster/SVG data URLs are allowed as logos. */
export const safeLogoUrl = (u?: string) => {
  const s = (u || '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);base64,[a-z0-9+/=\s]+$/i.test(s)) return s.replace(/\s+/g, '');
  return '';
};
export const safeColor = (c?: string) => (/^#[0-9a-f]{6}$/i.test((c || '').trim()) ? (c as string).trim() : '#101ec5');

/** Mix a hex colour with white (amount 0..1 of white) for light tints. */
export const tint = (hex: string, amount: number) => {
  const h = safeColor(hex).slice(1);
  const ch = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
  return '#' + ch.map(v => Math.round(v + (255 - v) * amount).toString(16).padStart(2, '0')).join('');
};

/** Everything a report renderer needs, with company-profile defaults and per-report overrides resolved. */
export interface ResolvedReportMeta {
  clientName: string;
  domain: string;
  intro: string;
  preparedBy: string;
  company: CompanyProfile;
  color: string;
  logo: string;
  generated: string;
  contactLines: string[];
}
export const resolveMeta = (report: MonthlyReport, website: Website, company: CompanyProfile): ResolvedReportMeta => ({
  clientName: report.config.clientName?.trim() || website.name,
  domain: website.domain,
  intro: report.config.customIntro?.trim() || defaultIntro(website, report),
  preparedBy: report.config.preparedBy?.trim() || company.preparedBy.trim(),
  company,
  color: safeColor(company.brandColor),
  logo: safeLogoUrl(company.logoUrl),
  generated: new Date(report.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }),
  contactLines: [company.website, company.email, company.phone, company.address].map(s => (s || '').trim()).filter(Boolean)
});

/* ------------------------------------------------------------------ */
/* KPI cards                                                           */
/* ------------------------------------------------------------------ */
export type Tone = 'good' | 'bad' | 'flat' | 'none';
export interface KpiCard {
  key: string;
  label: string;
  value: string;
  delta: string | null;
  tone: Tone;
  sub: string;
}
const toneOf = (diff: number, higherIsBetter = true): Tone => (Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 === higherIsBetter ? 'good' : 'bad');

export const kpiCards = (report: MonthlyReport): KpiCard[] => {
  const k = report.snapshotData.kpis;
  const ds = report.snapshotData.dataStatus;
  const prevName = report.snapshotData.period.prevLabel;
  const missing = (source: 'ga' | 'gsc' | 'rank') =>
    source === 'ga'
      ? ds.ga4Connected ? 'No GA4 data' : 'GA4 not connected'
      : source === 'gsc'
        ? ds.gscConnected ? 'No Search Console data' : 'Search Console not connected'
        : k.trackedKeywords ? 'No rank check this month' : 'No keywords tracked';
  const count = (key: string, label: string, p: ReportMetricPair, source: 'ga' | 'gsc' | 'rank', mode: 'pct' | 'abs', compactValue = false): KpiCard => {
    if (p.cur === null) return { key, label, value: 'n/a', delta: null, tone: 'none', sub: missing(source) };
    const value = compactValue ? compact(p.cur) : fmt(p.cur);
    if (p.prev === null) return { key, label, value, delta: null, tone: 'none', sub: `No data for ${prevName}` };
    const diff = p.cur - p.prev;
    const delta = mode === 'pct' ? (p.prev > 0 ? signed((diff / p.prev) * 100, 1, '%') : signed(diff)) : signed(diff);
    return { key, label, value, delta, tone: toneOf(diff), sub: `vs ${compactValue ? compact(p.prev) : fmt(p.prev)}` };
  };
  const ctr = (): KpiCard => {
    const p = k.ctr;
    if (p.cur === null) return { key: 'ctr', label: 'CTR', value: 'n/a', delta: null, tone: 'none', sub: missing('gsc') };
    if (p.prev === null) return { key: 'ctr', label: 'CTR', value: fmt(p.cur, 2) + '%', delta: null, tone: 'none', sub: `No data for ${prevName}` };
    const diff = p.cur - p.prev;
    return { key: 'ctr', label: 'CTR', value: fmt(p.cur, 2) + '%', delta: signed(diff, 2, ' pp'), tone: toneOf(Number(diff.toFixed(2))), sub: `vs ${fmt(p.prev, 2)}%` };
  };
  const pos = (): KpiCard => {
    const p = k.position;
    if (p.cur === null) return { key: 'position', label: 'Avg position', value: 'n/a', delta: null, tone: 'none', sub: missing('gsc') };
    if (p.prev === null) return { key: 'position', label: 'Avg position', value: fmt(p.cur, 1), delta: null, tone: 'none', sub: `No data for ${prevName}` };
    const gain = Number((p.prev - p.cur).toFixed(1)); // positive = moved up
    return {
      key: 'position',
      label: 'Avg position',
      value: fmt(p.cur, 1),
      delta: gain === 0 ? 'no change' : `${gain > 0 ? '▲' : '▼'} ${fmt(Math.abs(gain), 1)}`,
      tone: toneOf(gain),
      sub: `was ${fmt(p.prev, 1)}`
    };
  };
  return [
    count('sessions', 'Organic sessions', k.organicSessions || k.sessions, 'ga', 'pct'),
    count('clicks', 'Organic clicks', k.clicks, 'gsc', 'pct'),
    count('impressions', 'Impressions', k.impressions, 'gsc', 'pct', true),
    ctr(),
    pos(),
    count('top3', 'Keywords in top 3', k.top3, 'rank', 'abs'),
    count('top10', 'Keywords in top 10', k.top10, 'rank', 'abs'),
    { key: 'tasks', label: 'Tasks completed', value: fmt(k.completedTasks), delta: null, tone: 'none', sub: 'SEO work done this month' }
  ];
};

/* ------------------------------------------------------------------ */
/* Visible sections                                                    */
/* ------------------------------------------------------------------ */
export const AI_SECTION_MISSING = 'AI & search visibility is not available for this report: it was generated before this section existed. Regenerate the report to include it.';
/** Research section ids and the snapshot field holding their data. */
export const RESEARCH_DATA_KEY = { site_audit: 'siteAudit', competitors: 'competitors', market_analysis: 'marketAnalysis' } as const;
const RESEARCH_MISSING: Record<keyof typeof RESEARCH_DATA_KEY, string> = {
  site_audit: 'Hidden: no finished site audit was found when the data was built. Run an audit, then refresh the data.',
  competitors: 'Hidden: no competitor analysis run was found when the data was built. Run the analysis, then refresh the data.',
  market_analysis: 'Hidden: no market analysis data was found when the data was built. Sync Search Console for the project, then refresh the data.'
};
/** True when the report data holds data for a research section. */
export const hasResearchData = (id: ReportSectionId, snap: ReportSnapshotData | null | undefined): boolean =>
  id in RESEARCH_DATA_KEY ? !!snap?.[RESEARCH_DATA_KEY[id as keyof typeof RESEARCH_DATA_KEY]] : false;

/**
 * Why a section cannot be shown, or '' when it can: its module is switched off (Settings, Modules), or it is a
 * research section without data in the report snapshot. (Business context and tone rules are checked by visibleSections.)
 */
export const sectionUnavailable = (id: ReportSectionId, snap: ReportSnapshotData | null | undefined): string => {
  const m = SECTION_MODULES[id];
  if (m && sectionModuleOff(id)) return `Hidden: the ${moduleLabel(m)} module is switched off (Settings, Modules).`;
  if (id in RESEARCH_DATA_KEY && snap && !hasResearchData(id, snap)) return RESEARCH_MISSING[id as keyof typeof RESEARCH_DATA_KEY];
  return '';
};

/**
 * Sections that are switched on and have data in this report: older reports have no AI snapshot, so that section is
 * left out; positive tone leaves out Declining pages; sections of modules that are off and research sections
 * without data are left out.
 */
export const visibleSections = (report: MonthlyReport): ReportSectionId[] => {
  const hideDeclining = toneFlags(report.config).hideDeclines;
  return report.config.sectionOrder.filter(
    id =>
      report.config.sections[id] &&
      !sectionUnavailable(id, report.snapshotData) &&
      (id !== 'aiVisibility' || !!report.snapshotData.aiVisibility) &&
      (id !== 'declining' || !hideDeclining) &&
      (id !== 'market' || (!!report.snapshotData.business && report.config.useBusiness !== false))
  );
};

/** The recommendations as shown: the report's own, then the research next steps of research sections that are shown. */
export const reportRecommendations = (report: MonthlyReport): string[] => {
  const s = report.snapshotData;
  const extra = s.researchRecs || [];
  if (!extra.length) return s.recommendations;
  const shown = new Set(visibleSections(report));
  return [...s.recommendations, ...extra.filter(x => shown.has(x.section) && !s.recommendations.includes(x.text)).map(x => x.text)];
};

/* ------------------------------------------------------------------ */
/* AI & search visibility cards                                        */
/* ------------------------------------------------------------------ */
/** A metric card for a current / previous pair; `null` values show as "n/a". */
export const pairCard = (key: string, label: string, cur: number | null, prev: number | null, opts: { d?: number; suffix?: string; pp?: boolean; prevName?: string } = {}): KpiCard => {
  const d = opts.d ?? 0;
  const suffix = opts.suffix || '';
  if (cur === null) return { key, label, value: 'n/a', delta: null, tone: 'none', sub: 'No data' };
  const value = fmt(cur, d) + suffix;
  if (prev === null) return { key, label, value, delta: null, tone: 'none', sub: opts.prevName ? `No data for ${opts.prevName}` : 'No previous data' };
  const diff = cur - prev;
  const delta = opts.pp ? signed(diff, 2, ' pp') : prev > 0 ? signed((diff / prev) * 100, 1, '%') : signed(diff, d);
  return { key, label, value, delta, tone: toneOf(Number(diff.toFixed(4))), sub: `vs ${fmt(prev, d)}${suffix}` };
};

/** Cards for the AI Overviews import and the GA4 AI referrals (empty arrays when there is no data). */
export const aiVisibilityCards = (report: MonthlyReport) => {
  const a = report.snapshotData.aiVisibility;
  const prevName = report.snapshotData.period.prevLabel;
  if (!a) return { overview: [] as KpiCard[], referrals: [] as KpiCard[] };
  const o = a.aiOverview;
  const overview: KpiCard[] =
    o.status === 'none' || !o.cur
      ? []
      : [
          pairCard('aio-clicks', 'Clicks', o.cur.clicks, o.prev ? o.prev.clicks : null, { prevName }),
          pairCard('aio-impr', 'Impressions', o.cur.impressions, o.prev ? o.prev.impressions : null, { prevName }),
          pairCard('aio-ctr', 'CTR', o.cur.ctr, o.prev ? o.prev.ctr : null, { d: 2, suffix: '%', pp: true, prevName })
        ].map(c => (o.status === 'totals' ? { ...c, sub: 'Imported totals' } : c));
  const r = a.referrals;
  const referrals: KpiCard[] =
    r.status !== 'ok' || r.sessions.cur === null
      ? []
      : [
          pairCard('air-sessions', 'AI sessions', r.sessions.cur, r.sessions.prev, { prevName }),
          pairCard('air-engaged', 'Engaged sessions', r.engagedSessions.cur, r.engagedSessions.prev, { prevName }),
          pairCard('air-key', 'Key events', r.keyEvents.cur, r.keyEvents.prev, { prevName })
        ];
  return { overview, referrals };
};

/** Branded share of clicks (Google classification), with the change in percentage points. */
export const brandedShare = (report: MonthlyReport) => {
  const b = report.snapshotData.aiVisibility?.branded;
  if (!b || b.status !== 'ok') return null;
  const total = b.branded.clicks + b.nonBranded.clicks;
  const prevTotal = b.branded.prevClicks !== null && b.nonBranded.prevClicks !== null ? b.branded.prevClicks + b.nonBranded.prevClicks : null;
  const share = total > 0 ? (b.branded.clicks / total) * 100 : null;
  const prevShare = prevTotal ? ((b.branded.prevClicks as number) / prevTotal) * 100 : null;
  return { total, share, prevShare, nonShare: share === null ? null : 100 - share, prevNonShare: prevShare === null ? null : 100 - prevShare };
};

/** "+12.5%" / "+40" / "new" / "n/a" change text for a count with an optional previous value. */
export const countChange = (cur: number, prev: number | null): { text: string; tone: Tone } => {
  if (prev === null) return { text: 'n/a', tone: 'none' };
  const diff = cur - prev;
  if (prev === 0) return { text: cur > 0 ? 'new' : '0', tone: cur > 0 ? 'good' : 'flat' };
  return { text: signed((diff / prev) * 100, 1, '%'), tone: toneOf(diff) };
};

/* ------------------------------------------------------------------ */
/* "No data" notes per section                                         */
/* ------------------------------------------------------------------ */
export const dataNotes = (report: MonthlyReport) => {
  const s = report.snapshotData;
  const ds = s.dataStatus;
  const label = s.period.label;
  const ga = ds.ga4Rows
    ? ''
    : ds.ga4Connected
      ? `No Google Analytics data is stored for ${label}. Run a Google sync, then regenerate this report.`
      : 'Google Analytics 4 is not connected for this website, so sessions are not available.';
  const gsc = ds.gscRows
    ? ''
    : ds.gscConnected
      ? `No Search Console data is stored for ${label}. Run a Google sync, then regenerate this report.`
      : 'Search Console is not connected for this website, so clicks, impressions and queries are not available.';
  const ranks = !s.keywords.tracked
    ? 'No keywords are tracked for this website yet. Add keywords on the Keywords page to report rankings.'
    : ds.rankSource === 'none'
      ? `No rank checks were run in ${label}, so keyword positions for this month are not available.`
      : '';
  const rankInfo = ds.rankSource === 'latest' ? 'No dated rank history is stored, so the latest rank check is shown.' : '';
  const prevRanks = s.keywords.checked && s.keywords.buckets.every(b => b.prevCount === null) ? 'No rank check exists for the previous month, so movement cannot be shown yet.' : '';
  const srcs = new Set(s.keywords.all.filter(k => k.checked && k.source).map(k => k.source));
  const rankLegend = !srcs.size
    ? ''
    : srcs.has('estimate') && srcs.has('live')
      ? "Est. = average Google position from Search Console over 28 days for the keyword's country and device. Live = position checked directly in Google search results."
      : srcs.has('live')
        ? "Positions were checked directly in Google search results for each keyword's country and device."
        : "Est.: positions are the average Google position from Search Console over 28 days for each keyword's country and device, so they can differ from a single live search by a few places.";
  return { ga, gsc, ranks, rankInfo, prevRanks, rankLegend };
};

/** Short per-section "why it's empty" text. Returns '' when the section has content. */
export const sectionEmptyNote = (id: ReportSectionId, report: MonthlyReport): string => {
  const s = report.snapshotData;
  const n = dataNotes(report);
  switch (id) {
    case 'traffic':
      return n.ga && n.gsc ? [n.ga, n.gsc].join(' ') : '';
    case 'topPages':
      return s.topPages.length ? '' : n.ga && n.gsc ? [n.ga, n.gsc].join(' ') : 'No page received traffic in this period.';
    case 'topQueries':
      return s.topQueries.length ? '' : n.gsc || 'Search Console returned no queries for this period.';
    case 'keywords':
    case 'appendix':
      return n.ranks;
    case 'declining':
      return s.declining.length ? '' : n.ga || `No page lost meaningful traffic in ${s.period.label} compared with ${s.period.prevLabel}.`;
    case 'pipeline':
      return s.pipelineWins.length ? '' : 'No optimized pages with completed work yet. Wins appear here once pages in the Optimization Pipeline have completed tasks.';
    case 'aiVisibility':
      return s.aiVisibility ? '' : AI_SECTION_MISSING;
    default:
      return '';
  }
};

/* ------------------------------------------------------------------ */
/* Inline SVG line chart (used in-app and in the exported HTML)        */
/* ------------------------------------------------------------------ */
export const trendChartSvg = (opts: {
  cur: ReportTrendPoint[];
  prev: ReportTrendPoint[];
  pick: 'sessions' | 'clicks';
  color: string;
  ariaLabel: string;
  /** Theme colours (defaults suit a white page). */
  gridColor?: string;
  textColor?: string;
  prevColor?: string;
  fontFamily?: string;
}): string => {
  const gridC = safeColor(opts.gridColor || '#e2e8f0');
  const textC = safeColor(opts.textColor || '#64748b');
  const prevC = safeColor(opts.prevColor || '#94a3b8');
  const ff = opts.fontFamily ? ` font-family="${esc(opts.fontFamily)}"` : '';
  const W = 600;
  const H = 210;
  const L = 44;
  const R = 10;
  const T = 12;
  const B = 26;
  const cur = opts.cur.map(p => p[opts.pick]);
  const prev = opts.prev.map(p => p[opts.pick]);
  const n = Math.max(cur.length, prev.length, 2);
  const vals = [...cur, ...prev].filter((v): v is number => v !== null);
  const rawMax = Math.max(1, ...vals);
  const mag = 10 ** Math.floor(Math.log10(rawMax));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s * 4 >= rawMax) || mag * 10;
  const max = step * 4;
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = (series: (number | null)[]) => {
    let d = '';
    let pen = false;
    series.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const area = (() => {
    // fill under the first continuous run of the current series
    const idx = cur.map((v, i) => (v === null ? -1 : i)).filter(i => i >= 0);
    if (idx.length < 2) return '';
    const first = idx[0];
    let last = first;
    while (last + 1 < cur.length && cur[last + 1] !== null) last++;
    let d = `M${x(first).toFixed(1)},${y(0).toFixed(1)}`;
    for (let i = first; i <= last; i++) d += `L${x(i).toFixed(1)},${y(cur[i] as number).toFixed(1)}`;
    return d + `L${x(last).toFixed(1)},${y(0).toFixed(1)}Z`;
  })();
  const grid = [0, 1, 2, 3, 4]
    .map(g => {
      const v = step * g;
      return `<line x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}" stroke="${gridC}" stroke-width="1"/><text x="${L - 6}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="${textC}"${ff}>${esc(compact(v))}</text>`;
    })
    .join('');
  const ticks = [1, 8, 15, 22, 29]
    .filter(d => d <= n)
    .map(d => `<text x="${x(d - 1).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="${textC}"${ff}>${d}</text>`)
    .join('');
  const color = safeColor(opts.color);
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(opts.ariaLabel)}" xmlns="http://www.w3.org/2000/svg" style="display:block;max-width:100%;height:auto">${grid}${ticks}${
    area ? `<path d="${area}" fill="${color}" fill-opacity="0.08"/>` : ''
  }<path d="${path(prev)}" fill="none" stroke="${prevC}" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round"/><path d="${path(cur)}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
};

/** Totals for the chart legend. */
export const trendTotals = (pts: ReportTrendPoint[], pick: 'sessions' | 'clicks') => {
  const v = pts.map(p => p[pick]).filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};

export const positionChangeText = (cur: number, prev: number) => {
  if (!cur || !prev) return '';
  const g = Number((prev - cur).toFixed(1));
  return g === 0 ? '=' : g > 0 ? `▲${fmt(g, 1)}` : `▼${fmt(Math.abs(g), 1)}`;
};
/** Small "Est." / "Live" tag after a rank (HTML, already escaped). Empty for unchecked rows or older reports. */
export const rankSourceTag = (k: { checked: boolean; source?: 'estimate' | 'live'; scope?: string }) =>
  k.checked && k.source ? ` <span class="src src-${k.source}" title="${esc(k.scope || '')}">${k.source === 'live' ? 'Live' : 'Est.'}</span>` : '';
export const rankText = (r: number | null, checked = true) => (!checked ? 'not checked' : r === null ? 'not ranking' : `#${r}`);
export const rankMove = (rank: number | null, prev: number | null, checked = true, prevChecked = true) => {
  const R = (n: number | null) => (n === null ? 101 : n);
  if (!checked || !prevChecked || (rank === null && prev === null)) return { text: 'n/a', tone: 'flat' as Tone };
  if (prev === null) return { text: 'new', tone: 'good' as Tone };
  if (rank === null) return { text: 'lost', tone: 'bad' as Tone };
  const d = R(prev) - R(rank);
  return { text: d === 0 ? '=' : signed(d), tone: d === 0 ? ('flat' as Tone) : d > 0 ? ('good' as Tone) : ('bad' as Tone) };
};


/* ------------------------------------------------------------------ */
/* Exclusions (applied at render time; the snapshot keeps everything)  */
/* ------------------------------------------------------------------ */
/** Lower-cased, trimmed text used to match keywords and queries. */
export const exclusionText = (t: string) => (t || '').trim().toLowerCase().replace(/\s+/g, ' ');
/** Page path used to match pages: no origin, query or fragment, no trailing slash (except "/"), lower case. */
export const exclusionPath = (p: string) => {
  let s = (p || '').trim().replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
  if (!s.startsWith('/')) s = '/' + s;
  if (s.length > 1) s = s.replace(/\/+$/, '') || '/';
  return s.toLowerCase();
};

export interface ExclusionSets {
  metrics: Set<string>;
  keywords: Set<string>;
  pages: Set<string>;
  queries: Set<string>;
  any: boolean;
}
export const exclusionSets = (ex?: Partial<ReportExclusions> | null): ExclusionSets => {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);
  const metrics = new Set(list(ex?.metrics).map(x => x.trim()));
  const keywords = new Set(list(ex?.keywords).map(exclusionText));
  const pages = new Set(list(ex?.pages).map(exclusionPath));
  const queries = new Set(list(ex?.queries).map(exclusionText));
  return { metrics, keywords, pages, queries, any: metrics.size + keywords.size + pages.size + queries.size > 0 };
};

export interface HiddenCounts {
  metrics: number;
  keywords: number;
  pages: number;
  queries: number;
}

/**
 * A copy of the report with excluded keyword, page and query rows removed from every table
 * (top pages, queries, keyword gainers / losers / appendix, declining pages, optimization results, AI landing pages).
 * Totals, KPI values and distribution counts are left unchanged. `hidden` counts the distinct items left out.
 */
export const applyExclusions = (report: MonthlyReport): { report: MonthlyReport; hidden: HiddenCounts; sets: ExclusionSets } => {
  const ex = exclusionSets(report.config.exclusions);
  const hidden: HiddenCounts = { metrics: 0, keywords: 0, pages: 0, queries: 0 };
  if (!ex.any) return { report, hidden, sets: ex };
  const seen = { keywords: new Set<string>(), pages: new Set<string>(), queries: new Set<string>() };
  const keep = <T>(rows: T[] | undefined, kind: 'keywords' | 'pages' | 'queries', key: (r: T) => string): T[] =>
    (rows || []).filter(r => {
      const k = kind === 'pages' ? exclusionPath(key(r)) : exclusionText(key(r));
      if (!ex[kind].has(k)) return true;
      seen[kind].add(k);
      return false;
    });
  const s = report.snapshotData;
  const a = s.aiVisibility;
  const snapshotData = {
    ...s,
    topPages: keep(s.topPages, 'pages', r => r.path),
    topQueries: keep(s.topQueries, 'queries', r => r.query),
    topNonBrandedQueries: keep(s.topNonBrandedQueries, 'queries', r => r.query),
    topBrandedQueries: keep(s.topBrandedQueries, 'queries', r => r.query),
    keywords: s.keywords
      ? { ...s.keywords, gainers: keep(s.keywords.gainers, 'keywords', r => r.keyword), losers: keep(s.keywords.losers, 'keywords', r => r.keyword), all: keep(s.keywords.all, 'keywords', r => r.keyword) }
      : s.keywords,
    declining: keep(s.declining, 'pages', r => r.path),
    pipelineWins: keep(s.pipelineWins, 'pages', r => r.path),
    aiVisibility: a ? { ...a, referrals: { ...a.referrals, pages: keep(a.referrals.pages, 'pages', r => r.path) } } : a,
    competitors: s.competitors
      ? { ...s.competitors, topGaps: keep(s.competitors.topGaps, 'keywords', r => r.keyword), topWins: keep(s.competitors.topWins, 'keywords', r => r.keyword) }
      : s.competitors
  };
  if (!snapshotData.competitors) delete snapshotData.competitors;
  const cardKeys = new Set(kpiCards(report).map(k => k.key));
  hidden.metrics = [...ex.metrics].filter(k => cardKeys.has(k)).length;
  hidden.keywords = seen.keywords.size;
  hidden.pages = seen.pages.size;
  hidden.queries = seen.queries.size;
  return { report: { ...report, snapshotData }, hidden, sets: ex };
};

/** KPI cards as shown in the report: without the excluded metrics, and without negative changes in positive tone. */
export const reportKpiCards = (report: MonthlyReport): KpiCard[] => {
  const ex = exclusionSets(report.config.exclusions);
  const flags = toneFlags(report.config);
  // keyword and task cards follow their modules (Settings, Modules)
  const off = new Set<string>([...(sectionModuleOff('keywords') ? ['top3', 'top10'] : []), ...(sectionModuleOff('work') ? ['tasks'] : [])]);
  return kpiCards(report)
    .filter(k => !ex.metrics.has(k.key) && !off.has(k.key))
    .map(k => toneCard(k, flags, report.snapshotData.period.label));
};

/** "2 pages, 1 keyword" summary of what an exclusion list hides ('' when nothing). */
export const hiddenSummary = (h: HiddenCounts) =>
  (
    [
      [h.metrics, 'metric', 'metrics'],
      [h.pages, 'page', 'pages'],
      [h.queries, 'query', 'queries'],
      [h.keywords, 'keyword', 'keywords']
    ] as [number, string, string][]
  )
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
    .join(', ');


/* ------------------------------------------------------------------ */
/* Positive tone (applied at render time; never changes a number)      */
/* ------------------------------------------------------------------ */
export interface ToneFlags {
  positive: boolean;
  hideDeclines: boolean;
  hideNegativeChanges: boolean;
  hideNegativeHighlights: boolean;
}
/** What the report's tone leaves out. Standard tone: nothing. Positive tone: each option, missing = true. */
export const toneFlags = (config: Pick<ReportConfig, 'tone' | 'positive'>): ToneFlags => {
  const on = config.tone === 'positive';
  const o = config.positive;
  return {
    positive: on,
    hideDeclines: on && o?.hideDeclines !== false,
    hideNegativeChanges: on && o?.hideNegativeChanges !== false,
    hideNegativeHighlights: on && o?.hideNegativeHighlights !== false
  };
};

/** A KPI card without a negative change: the value stays, the red delta and the "vs previous" line go. */
export const toneCard = (k: KpiCard, flags: ToneFlags, periodLabel: string): KpiCard =>
  flags.hideNegativeChanges && k.tone === 'bad' ? { ...k, delta: null, tone: 'none', sub: periodLabel } : k;

/** Wording that reports a drop (fallback for narrative items without a tone tag, and for free text). */
const NEGATIVE_TEXT =
  /\b(fell|falls?|falling|drops?|dropped|dropping|declin(?:e|es|ed|ing)|decreas(?:e|es|ed|ing)|down|lost|loss|losses|los(?:e|es|ing)|lower|worse|worst|fewer|slipp(?:ed|ing)|slips?|dip(?:s|ped)?|shrank|shrunk|weaker|regressions?|negative)\b|(?:^|[\s(])[-\u2212]\d/i;
export const soundsNegative = (t: string) => NEGATIVE_TEXT.test(t || '');

/** Prose without the sentences that report a drop (paragraphs kept). */
const positiveProse = (t?: string) => {
  if (!t) return t;
  const out = t
    .split(/\n{2,}/)
    .map(par => (par.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g) || [par]).filter(x => x.trim() && !soundsNegative(x)).join('').trim())
    .filter(Boolean)
    .join('\n\n');
  return out || undefined;
};

/** A keyword that ranked last month and dropped out of the top 100 this month. */
export const isLostKeyword = (k: ReportKeywordRow) => k.checked && k.prevChecked && k.rank === null && k.prevRank !== null;

/**
 * A copy of the report with negative points left out when its tone is 'positive' (see ReportPositiveOptions):
 * - hideDeclines: keyword losers, lost keywords, declining pages and optimization regressions;
 * - hideNegativeHighlights: highlights tagged (or worded) as drops, drop sentences of the analyst summary,
 *   and recommendations that describe a drop.
 * Negative changes in cards and tables (hideNegativeChanges) are hidden by the renderer. No number is changed.
 */
export const applyTone = (report: MonthlyReport): { report: MonthlyReport; flags: ToneFlags } => {
  const flags = toneFlags(report.config);
  if (!flags.positive) return { report, flags };
  const s = report.snapshotData;
  let snapshotData = s;
  if (flags.hideDeclines) {
    const k = s.keywords;
    snapshotData = {
      ...snapshotData,
      keywords: k ? { ...k, losers: [], gainers: k.gainers.filter(r => rankMove(r.rank, r.prevRank, r.checked, r.prevChecked).tone !== 'bad'), all: k.all.filter(r => !isLostKeyword(r)) } : k,
      declining: [],
      pipelineWins: (s.pipelineWins || []).filter(p => p.outcome !== 'negative_regression'),
      ...(s.marketAnalysis
        ? { marketAnalysis: { ...s.marketAnalysis, decliningTopics: [], brief: s.marketAnalysis.brief ? { ...s.marketAnalysis.brief, risks: [] } : null } }
        : {})
    };
  }
  if (flags.hideNegativeHighlights) {
    const tags = s.narrativeTone && s.narrativeTone.length === s.narrative.length ? s.narrativeTone : null;
    const keep = s.narrative.map((t, i) => (tags ? tags[i] !== 'down' : !soundsNegative(t)));
    snapshotData = {
      ...snapshotData,
      narrative: s.narrative.filter((_, i) => keep[i]),
      narrativeTone: tags ? tags.filter((_, i) => keep[i]) : undefined,
      aiSummary: positiveProse(s.aiSummary),
      recommendations: s.recommendations.filter(t => !soundsNegative(t)),
      ...(s.researchRecs ? { researchRecs: s.researchRecs.filter(x => !soundsNegative(x.text)) } : {})
    };
    const m = snapshotData.marketAnalysis;
    if (m?.brief) snapshotData = { ...snapshotData, marketAnalysis: { ...m, brief: { ...m.brief, summary: positiveProse(m.brief.summary) || '' } } };
  }
  // The business context adds nothing negative (e.g. "declining demand") to a positive report.
  const b = s.business;
  if (b) {
    const lists = (['offerings', 'targetAudience', 'markets', 'competitors', 'usps', 'goals', 'marketInsights'] as const).map(k => [k, (b[k] || []).filter(t => !soundsNegative(t))]);
    snapshotData = { ...snapshotData, business: { ...b, summary: positiveProse(b.summary) || '', ...Object.fromEntries(lists) } };
  }
  return { report: { ...report, snapshotData }, flags };
};

/**
 * Everything the renderers start from: the cleaned report (`cleaned`), with the tone applied (`orig`), then with the
 * exclusions applied (`report`). Tables compare the two to tell "all rows excluded" apart from "no rows".
 */
export const prepareReport = (raw: MonthlyReport) => {
  const cleaned = cleanReport(raw);
  const toned = applyTone(cleaned);
  const ex = applyExclusions(toned.report);
  return { cleaned, orig: toned.report, report: ex.report, hidden: ex.hidden, sets: ex.sets, flags: toned.flags };
};
