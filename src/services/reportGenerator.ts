import {
  MonthlyReport,
  Website,
  PageMetricDaily,
  GscQueryMetricDaily,
  Activity,
  ReportConfig,
  ReportSectionId,
  ReportSnapshotData,
  ReportMetricPair,
  ReportTrendPoint,
  ReportPageRow,
  ReportQueryRow,
  ReportKeywordRow,
  ReportActivityRow,
  ReportDecliningRow,
  ReportPipelineRow,
  ReportAiVisibility,
  ReportSearchTotals,
  ExtraSearchType,
  KeywordRankSnapshot,
  ReportExclusions,
  ReportPdfOptions,
  ReportDesign,
  ReportLook,
  BusinessProfile,
  ReportBusinessSnapshot
} from '../types';
import { storage, cleanBranding } from './storage';
import { logActivity } from './activityLog';
import { computeDecliningPages, resolvePageCategory } from './decliningPagesEngine';
import { inScope, pathKey } from './pageClassify';
import { computeOptimizationPipeline } from './optimizationPipelineEngine';
import { aiService } from './aiService';
import { hasBusiness } from './businessAi';
import { aiReferralSummary, aiOverviewTotals, sumDaily, SEARCH_TYPE_LABELS } from './searchExtras';
import { today, addDays, monthLabel } from '../utils/dates';
import { fmt, signed } from '../components/ui/metrics';
import { isModuleEnabled, type ModuleId } from './modules';
import type { AuditReportData } from '../types/audit';
import type { CompetitorsReportData } from '../types/competitors';
import type { MarketReportData } from '../types/market';
import { assigneeName } from './assignees';
import { gaChannels, gaTotals, gscTotals, dailySeries } from './siteTotals';
import { seoChannelSet } from './channels';

/* ------------------------------------------------------------------ */
/* Section metadata (shared by the generator, viewer and exports)      */
/* ------------------------------------------------------------------ */
export const REPORT_SECTIONS: { id: ReportSectionId; label: string; description: string }[] = [
  { id: 'summary', label: 'Executive summary', description: 'KPI cards and the month in a few bullets' },
  { id: 'market', label: 'Business & market context', description: 'What the business does, audience, markets, competitors and goals (from the business profile)' },
  { id: 'traffic', label: 'Traffic trend', description: 'Daily sessions and clicks vs the previous month, channels' },
  { id: 'topPages', label: 'Top pages', description: 'Pages with the most clicks / sessions' },
  { id: 'topQueries', label: 'Top search queries', description: 'Queries by clicks, branded vs non-branded' },
  { id: 'aiVisibility', label: 'AI & search visibility', description: 'AI Overviews, AI assistant referrals, branded split, Discover / News / Image / Video' },
  { id: 'keywords', label: 'Keyword rankings', description: 'Ranking distribution, gainers and losers' },
  { id: 'declining', label: 'Declining pages', description: 'Pages that lost traffic and the recovery plan' },
  { id: 'work', label: 'Work & next month', description: 'Completed, in progress and planned work' },
  { id: 'pipeline', label: 'Optimization wins', description: 'Before / after results of optimized pages' },
  { id: 'site_audit', label: 'Site audit', description: 'Health score, issues found and fixed, Core Web Vitals and indexing (from the Site audit module)' },
  { id: 'competitors', label: 'Competitors', description: 'Share of voice, keyword gaps and wins, SERP features (from the Competitor analysis module)' },
  { id: 'market_analysis', label: 'Market analysis', description: 'Search demand, growing and declining topics, seasonality and opportunities (from the Market analysis module)' },
  { id: 'recommendations', label: 'Recommendations', description: 'Data-driven next steps' },
  { id: 'appendix', label: 'Appendix: all keywords', description: 'Full tracked keyword list' }
];
export const DEFAULT_SECTION_ORDER: ReportSectionId[] = REPORT_SECTIONS.map(s => s.id);
/** Optional sections that are off unless switched on (the research sections too, so existing monthly setups do not change). */
export const SECTIONS_OFF_BY_DEFAULT: ReportSectionId[] = ['market', 'site_audit', 'competitors', 'market_analysis'];
export const sectionLabel = (id: ReportSectionId) => REPORT_SECTIONS.find(s => s.id === id)?.label || id;

/** The feature module a section's data comes from (Settings, Modules). A section is hidden while its module is off. */
export const SECTION_MODULES: Partial<Record<ReportSectionId, ModuleId>> = {
  topPages: 'seo',
  declining: 'seo',
  aiVisibility: 'ai_visibility',
  keywords: 'keywords',
  appendix: 'keywords',
  work: 'activities',
  pipeline: 'pipeline',
  site_audit: 'audit',
  competitors: 'competitors',
  market_analysis: 'market'
};
/** True when the section's module is switched off. Sections without a module are never off. */
export const sectionModuleOff = (id: ReportSectionId): boolean => {
  const m = SECTION_MODULES[id];
  return !!m && !isModuleEnabled(m);
};
/** The research sections (each built from one module's report data). */
export const RESEARCH_SECTIONS: ReportSectionId[] = ['site_audit', 'competitors', 'market_analysis'];
/** Sections the "Research report" preset turns on (everything else goes off). */
export const RESEARCH_PRESET_SECTIONS: ReportSectionId[] = [...RESEARCH_SECTIONS, 'recommendations'];
/** Sections switched on by the "Research report" preset, all others off. */
export const researchPresetSections = (): Record<ReportSectionId, boolean> =>
  Object.fromEntries(DEFAULT_SECTION_ORDER.map(id => [id, RESEARCH_PRESET_SECTIONS.includes(id)])) as Record<ReportSectionId, boolean>;

/**
 * Where the research data comes from (the modules' get*ReportData, loaded on demand). Replaceable in tests.
 * Each returns null when its module is off or has no data.
 */
export const researchSources: {
  audit: (siteId: string) => Promise<AuditReportData | null>;
  competitors: (siteId: string) => Promise<CompetitorsReportData | null>;
  market: (siteId: string) => Promise<MarketReportData | null>;
} = {
  audit: siteId => import('./auditReport').then(m => m.getAuditReportData(siteId)),
  competitors: siteId => import('./competitorsReport').then(m => m.getCompetitorsReportData(siteId)),
  market: siteId => import('./marketReport').then(m => m.getMarketReportData(siteId))
};
const RESEARCH_TIMEOUT_MS = 25000;
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> =>
  new Promise(resolve => {
    const t = setTimeout(() => resolve(null), ms);
    p.then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      () => {
        clearTimeout(t);
        resolve(null);
      }
    );
  });
/** A plain JSON copy (drops functions and undefined values), or undefined for null / failed copies. */
const plainCopy = <T,>(v: T | null | undefined): T | undefined => {
  if (!v || typeof v !== 'object') return undefined;
  try {
    return JSON.parse(JSON.stringify(v)) as T;
  } catch {
    return undefined;
  }
};

/**
 * Snapshot of the three research modules' report data (taken when the report data is built, so saved reports
 * keep the figures they were made with). A module that is off, has no data, fails or takes too long is left out.
 */
export async function buildResearchSnapshot(siteId: string): Promise<Pick<ReportSnapshotData, 'siteAudit' | 'competitors' | 'marketAnalysis'>> {
  const run = <T,>(on: boolean, f: (id: string) => Promise<T | null>): Promise<T | null> => {
    if (!on) return Promise.resolve(null);
    try {
      return withTimeout(f(siteId), RESEARCH_TIMEOUT_MS);
    } catch {
      return Promise.resolve(null);
    }
  };
  const [audit, competitors, market] = await Promise.all([
    run(isModuleEnabled('audit'), researchSources.audit),
    run(isModuleEnabled('competitors'), researchSources.competitors),
    run(isModuleEnabled('market'), researchSources.market)
  ]);
  const out: Pick<ReportSnapshotData, 'siteAudit' | 'competitors' | 'marketAnalysis'> = {};
  const a = plainCopy(audit);
  if (a && typeof a.score === 'number') out.siteAudit = a;
  const c = plainCopy(competitors);
  if (c && Array.isArray(c.shareOfVoice)) out.competitors = c;
  const m = plainCopy(market);
  if (m && m.demand) out.marketAnalysis = m;
  return out;
}

/** Data-driven next steps from the research data (one per module at most). Rendered only while that section is shown. */
export function researchRecommendations(d: Pick<ReportSnapshotData, 'siteAudit' | 'competitors' | 'marketAnalysis'>): { section: ReportSectionId; text: string }[] {
  const out: { section: ReportSectionId; text: string }[] = [];
  const a = d.siteAudit;
  const err = a?.topIssues.find(i => i.severity === 'error') || a?.topIssues.find(i => i.severity === 'warning');
  if (a && err && err.count > 0)
    out.push({
      section: 'site_audit',
      text: `Fix “${err.title}” (${err.severity === 'error' ? 'error' : 'warning'}, ${fmt(err.count)} ${err.count === 1 ? 'instance' : 'instances'} in the site audit of ${fmt(a.pagesCrawled)} pages)${err.status === 'new' ? ': it is new since the previous audit' : ''}.`
    });
  const g = d.competitors?.topGaps[0];
  if (g)
    out.push({
      section: 'competitors',
      text: `Close the keyword gap for “${g.keyword}”: ${g.competitor} ranks #${g.competitorPosition}, while this site is ${g.sitePosition ? `at #${g.sitePosition}` : 'not in the top 20'}. Build or improve a page that answers this search.`
    });
  const m = d.marketAnalysis;
  const o = m?.opportunities[0];
  if (m && o && o.opportunityClicks >= 1)
    out.push({
      section: 'market_analysis',
      text: `Grow the “${o.label}” topic: reaching position ${o.targetPosition} could bring about ${fmt(o.opportunityClicks)} more clicks over ${fmt(m.period.days)} days (estimated with a click-through model).`
    });
  return out;
}

export const ACTIVITY_TYPE_LABELS: Record<string, string> = {
  content_refresh: 'Content refresh',
  new_content: 'New content',
  title_meta_improvement: 'Title & meta',
  internal_linking: 'Internal linking',
  keyword_targeting: 'Keyword targeting',
  cannibalization_fix: 'Cannibalization fix',
  ctr_optimization: 'CTR optimization',
  technical_review: 'Technical review',
  conversion_optimization: 'Conversion optimization',
  link_building: 'Link building'
};
export const ACTIVITY_STATUS_LABELS: Record<string, string> = {
  suggested: 'Suggested',
  approved: 'Planned',
  in_progress: 'In progress',
  completed: 'Completed',
  ignored: 'Ignored',
  snoozed: 'Snoozed'
};

export const DEFAULT_REPORT_PDF: ReportPdfOptions = { orientation: 'portrait', pageBreaks: true };
export const DEFAULT_REPORT_DESIGN_ID = 'classic';
export const emptyExclusions = (): ReportExclusions => ({ metrics: [], keywords: [], pages: [], queries: [] });

/**
 * Normalised exclusion keys (the same matching the renderers use in reportShared): keywords and queries
 * lower-case with single spaces; pages as a lower-case path without origin, query, fragment or trailing slash.
 */
export const exclusionKey = (kind: keyof ReportExclusions, v: string): string => {
  const t = String(v || '').trim();
  if (kind === 'keywords' || kind === 'queries') return t.toLowerCase().replace(/\s+/g, ' ');
  if (kind === 'pages') {
    if (!t) return '';
    let s = t.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0];
    if (!s.startsWith('/')) s = '/' + s;
    if (s.length > 1) s = s.replace(/\/+$/, '') || '/';
    return s.toLowerCase();
  }
  return t;
};

const cleanList = (kind: keyof ReportExclusions, v: unknown): string[] =>
  Array.isArray(v) ? Array.from(new Set(v.filter(x => typeof x === 'string').map(x => exclusionKey(kind, x)).filter(Boolean))) : [];

export const normalizeExclusions = (e: unknown): ReportExclusions => {
  const src = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
  return { metrics: cleanList('metrics', src.metrics), keywords: cleanList('keywords', src.keywords), pages: cleanList('pages', src.pages), queries: cleanList('queries', src.queries) };
};

/** Theme given to reports created from now on (reports saved before themes keep their old look; see themes.resolveLook). */
export const NEW_REPORT_THEME = 'mix' as const;
const LOGO_SIZES = ['s', 'm', 'l', 'xl'];
/** A report look with only valid fields (unknown values dropped, text size rounded to 5 % steps within 90 to 125). */
export const normalizeReportLook = (v: unknown): ReportLook => {
  const src = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const out: ReportLook = {};
  if (src.theme === 'mix' || src.theme === 'light' || src.theme === 'dark') out.theme = src.theme;
  if (typeof src.showHeader === 'boolean') out.showHeader = src.showHeader;
  if (typeof src.showFooter === 'boolean') out.showFooter = src.showFooter;
  if (typeof src.logoSize === 'string' && LOGO_SIZES.includes(src.logoSize)) out.logoSize = src.logoSize as ReportLook['logoSize'];
  const f = Number(src.fontScale);
  if (src.fontScale !== undefined && src.fontScale !== null && Number.isFinite(f)) out.fontScale = Math.max(90, Math.min(125, Math.round(f / 5) * 5));
  return out;
};

export const normalizePdfOptions = (p: unknown): ReportPdfOptions => {
  const src = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  return { orientation: src.orientation === 'landscape' ? 'landscape' : 'portrait', pageBreaks: src.pageBreaks !== false };
};

/**
 * Fill in defaults so every report config has all sections, a full order, a notes map, exclusions and
 * PDF options. `companyProfileId` / `designId` stay empty when missing (the default profile and the
 * profile's default design are used at render time).
 */
export function normalizeReportConfig(c?: Partial<ReportConfig> | null): ReportConfig {
  const src: any = c && typeof c === 'object' ? c : {};
  const valid = new Set<string>(DEFAULT_SECTION_ORDER);
  const sections = {} as Record<ReportSectionId, boolean>;
  DEFAULT_SECTION_ORDER.forEach(id => (sections[id] = SECTIONS_OFF_BY_DEFAULT.includes(id) ? src.sections?.[id] === true : src.sections?.[id] !== false));
  const order: ReportSectionId[] = [];
  (Array.isArray(src.sectionOrder) ? src.sectionOrder : []).forEach((id: any) => {
    if (valid.has(id) && !order.includes(id)) order.push(id);
  });
  // Sections added in later versions go to their default place (after the section that precedes them by default).
  DEFAULT_SECTION_ORDER.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = DEFAULT_SECTION_ORDER.slice(0, i).reverse().find(x => order.includes(x));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id);
  });
  const notes: Partial<Record<ReportSectionId, string>> = {};
  if (src.notes && typeof src.notes === 'object') {
    Object.entries(src.notes).forEach(([k, v]) => {
      if (valid.has(k) && typeof v === 'string' && v.trim()) notes[k as ReportSectionId] = v;
    });
  }
  const limit = Number(src.topLimit);
  return {
    clientName: typeof src.clientName === 'string' ? src.clientName : '',
    customIntro: typeof src.customIntro === 'string' ? src.customIntro : '',
    preparedBy: typeof src.preparedBy === 'string' ? src.preparedBy : '',
    sections,
    sectionOrder: order,
    notes,
    topLimit: Number.isFinite(limit) && limit >= 3 ? Math.min(50, Math.round(limit)) : 10,
    ...(typeof src.companyProfileId === 'string' && src.companyProfileId ? { companyProfileId: src.companyProfileId } : {}),
    ...(typeof src.designId === 'string' && src.designId ? { designId: src.designId } : {}),
    // A copy of the custom design is kept only for that design (checked and completed again when drawn).
    ...(src.designSnapshot && typeof src.designSnapshot === 'object' && src.designSnapshot.id === src.designId && src.designSnapshot.defaults && typeof src.designSnapshot.defaults === 'object'
      ? { designSnapshot: src.designSnapshot }
      : {}),
    branding: cleanBranding(src.branding),
    exclusions: normalizeExclusions(src.exclusions),
    pdf: normalizePdfOptions(src.pdf),
    ...(src.look && typeof src.look === 'object' ? { look: normalizeReportLook(src.look) } : {}),
    tone: src.tone === 'positive' ? 'positive' : 'standard',
    ...(src.positive && typeof src.positive === 'object'
      ? { positive: { hideDeclines: src.positive.hideDeclines !== false, hideNegativeChanges: src.positive.hideNegativeChanges !== false, hideNegativeHighlights: src.positive.hideNegativeHighlights !== false } }
      : {}),
    useBusiness: src.useBusiness !== false,
    edits: normalizeEdits(src.edits),
    aiPrompts: textMap(src.aiPrompts, k => valid.has(k), 1000) as Partial<Record<ReportSectionId, string>>
  };
}

/** String map with non-empty values only (keys accepted by `ok`, values capped at `max` characters). */
const textMap = (v: unknown, ok: (k: string) => boolean, max: number): Record<string, string> => {
  const out: Record<string, string> = {};
  if (v && typeof v === 'object')
    Object.entries(v as Record<string, unknown>).forEach(([k, x]) => {
      if (ok(k) && typeof x === 'string' && x.trim()) out[k] = x.slice(0, max);
    });
  return out;
};
/** Manual text / number edits keyed by the renderer's edit keys (empty values dropped). */
export const normalizeEdits = (v: unknown): Record<string, string> => textMap(v, k => k.length > 0 && k.length <= 300, 4000);

/** A stored report with its config completed (older reports have no design, branding, exclusions or PDF settings). */
export const withReportDefaults = (r: MonthlyReport): MonthlyReport => (isCurrentReport(r) ? { ...r, config: normalizeReportConfig(r.config) } : r);

/** Company profile and design a report should use: the report's own choice, else the default profile and its default design. */
export const reportProfileAndDesign = (config: Partial<ReportConfig>): { companyProfileId: string; designId: string; look?: ReportLook } => {
  const profile = storage.getCompanyProfile(config.companyProfileId);
  // A new report (the report builder passes an empty config, or the settings carried over from last month)
  // gets the default theme when it has none of its own.
  return { companyProfileId: profile.id, designId: config.designId || profile.defaultDesignId || DEFAULT_REPORT_DESIGN_ID, ...(config.look?.theme ? {} : { look: { ...(config.look || {}), theme: NEW_REPORT_THEME } }) };
};

/**
 * Keep a copy of the report's custom design in its config (so the report still renders the same if the
 * design is deleted later). Built-in designs need no copy; the copy of a design that no longer exists is kept.
 */
export const withDesignSnapshot = (config: ReportConfig, designs: ReportDesign[] = storage.getReportDesigns()): ReportConfig => {
  const { designSnapshot: old, ...rest } = config;
  const own = config.designId ? designs.find(d => d && d.id === config.designId) : undefined;
  if (own) return { ...rest, designSnapshot: { ...own, builtIn: false } };
  return old && config.designId && old.id === config.designId ? { ...rest, designSnapshot: old } : rest;
};

/**
 * The project's business profile as kept in a report (taken when the data is built, so later edits of the
 * profile do not change old reports). Undefined when the project has no profile.
 */
export const businessSnapshot = (b?: BusinessProfile | null): ReportBusinessSnapshot | undefined => {
  if (!hasBusiness(b)) return undefined;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 1200) : '');
  const list = (v: unknown) => (Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()).map(x => (x as string).trim().slice(0, 300)).slice(0, 12) : []);
  const p = b as BusinessProfile;
  return {
    summary: str(p.summary),
    industry: str(p.industry),
    businessModel: str(p.businessModel),
    offerings: list(p.offerings),
    targetAudience: list(p.targetAudience),
    markets: list(p.markets),
    competitors: list(p.competitors),
    usps: list(p.usps),
    goals: list(p.goals),
    marketInsights: list(p.marketInsights),
    takenAt: new Date().toISOString()
  };
};

/** Whether Google Analytics 4 and Search Console are connected for a website (as recorded in a report's data status). */
export const googleConnectionStatus = (website: Website): { ga4Connected: boolean; gscConnected: boolean } => {
  const gaConn = storage.getGaConnections()[website.id];
  const gscConn = storage.getGscConnections()[website.id];
  return {
    ga4Connected: !!(gaConn?.propertyId || website.gaPropertyId) && gaConn?.status !== 'disconnected',
    gscConnected: !!(gscConn?.siteUrl || website.gscSiteUrl) && gscConn?.status !== 'disconnected'
  };
};

/** Reports saved by older versions have a different snapshot shape and must be regenerated. */
export const isCurrentReport = (r: any): r is MonthlyReport =>
  !!r && r.version === 2 && !!r.snapshotData && !!r.snapshotData.kpis && !!r.snapshotData.period;

export const reportIdFor = (month: string, websiteId: string) => `rep-${month}-${websiteId}`;
export const defaultReportTitle = (month: string) => `SEO Performance Report: ${monthLabel(month)}`;
export const defaultIntro = (website: Website, report: MonthlyReport) =>
  `This report covers search visibility, website traffic, keyword rankings and the SEO work completed for ${website.domain} in ${report.snapshotData.period.label}.`;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const monthBounds = (ym: string): [string, string] => {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(y, m, 0).getDate();
  return [`${ym}-01`, `${ym}-${String(last).padStart(2, '0')}`];
};
const shiftYm = (ym: string, n: number) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const dayOf = (d: string) => Number(d.slice(8, 10));
const shortDate = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((s, r) => s + (Number(f(r)) || 0), 0);
const pathOf = (u?: string) => {
  if (!u) return '';
  const p = u.replace(/^https?:\/\/[^/]+/i, '').split('#')[0] || '/';
  return p.startsWith('/') ? p : '/' + p;
};
type NarrativeTone = NonNullable<ReportSnapshotData['narrativeTone']>[number];
const PRIORITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };

const activityRow = (a: Activity, date?: string, carryOver = false): ReportActivityRow => ({
  title: a.title,
  type: a.type,
  typeLabel: ACTIVITY_TYPE_LABELS[a.type] || a.type,
  status: ACTIVITY_STATUS_LABELS[a.status] || a.status,
  priority: a.priority,
  impact: a.impact,
  date: date ? date.slice(0, 10) : undefined,
  page: a.relatedPageUrl ? pathOf(a.relatedPageUrl) : undefined,
  keyword: a.relatedKeyword || undefined,
  assignee: assigneeName(a) || undefined,
  carryOver: carryOver || undefined
});

/* ------------------------------------------------------------------ */
/* AI & search visibility (from SearchExtras)                          */
/* ------------------------------------------------------------------ */
const longDate = (d: string) => {
  const t = new Date(d.length > 10 ? d : d + 'T12:00:00');
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};
const totals = (clicks: number, impressions: number): ReportSearchTotals => ({
  clicks,
  impressions,
  ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : null
});
const shortErr = (e: string) => (e.length > 160 ? e.slice(0, 157) + '...' : e);
const AI_DIMENSION_LABELS: Record<string, string> = { page: 'by page', country: 'by country', device: 'by device', query: 'by query', appearance: 'by search appearance', other: 'totals', date: 'by date' };

/** Snapshot of the AI & search visibility data for [from, to] vs [prevFrom, prevTo]. Never invents figures: missing data gets a note. */
export function buildAiVisibility(siteId: string, from: string, to: string, prevFrom: string, prevTo: string): ReportAiVisibility {
  const x = storage.getSearchExtras(siteId);
  // Was the extra sync run over (part of) a period? Without dates we trust the synced rows.
  const covered = (f: string, t: string) => (!x?.startDate || x.startDate <= t) && (!x?.endDate || x.endDate >= f);

  /* AI Overviews + AI Mode (imported from Search Console) */
  const ai = x?.aiOverview;
  // Filters applied in Search Console before exporting (other than the date range), e.g. a country or a search appearance.
  const aiFilters = (x?.aiOverviewFilters?.items || []).filter(f => f.name && f.value && !/date|datum|fecha|data|p[ée]riode/i.test(f.name));
  const aiFilterNote = aiFilters.length ? ` Filtered in Search Console by ${aiFilters.map(f => `${f.name}: ${f.value}`).join('; ')}.` : '';
  let aiOverview: ReportAiVisibility['aiOverview'];
  if (!ai || !ai.rows?.length) {
    aiOverview = {
      status: 'none',
      cur: null,
      prev: null,
      note: "Clicks from Google's AI Overviews and AI Mode are only shown in Search Console's Generative AI report, not in its API. Import that report on the AI & Search Visibility page to include it here."
    };
  } else if (ai.dimension === 'date') {
    const keys = ai.rows.map(r => r.key).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
    const coverFrom = keys[0];
    const coverTo = keys[keys.length - 1];
    const c = aiOverviewTotals(ai, from, to);
    const p = aiOverviewTotals(ai, prevFrom, prevTo);
    const src = `Imported from Search Console's Generative AI report (${ai.fileName}, imported ${longDate(ai.importedAt)}).`;
    const range = coverFrom && coverTo ? `${longDate(coverFrom)} to ${longDate(coverTo)}` : 'other dates';
    const partial = c && c.rows > 0 && coverFrom && coverTo && (coverFrom > from || coverTo < to) ? ` The file covers ${range}, so this period is only partly included.` : '';
    aiOverview = {
      status: 'date',
      dimension: 'date',
      fileName: ai.fileName,
      importedAt: ai.importedAt,
      coverFrom,
      coverTo,
      cur: c && c.rows > 0 ? totals(c.clicks, c.impressions) : null,
      prev: p && p.rows > 0 ? totals(p.clicks, p.impressions) : null,
      note: c && c.rows > 0 ? src + partial + aiFilterNote : `The imported Generative AI report covers ${range}, which does not include this period. Import a newer export on the AI & Search Visibility page.`
    };
  } else {
    const c = aiOverviewTotals(ai);
    aiOverview = {
      status: 'totals',
      dimension: ai.dimension,
      fileName: ai.fileName,
      importedAt: ai.importedAt,
      cur: c ? totals(c.clicks, c.impressions) : null,
      prev: null,
      note: `Totals of the imported Search Console export (${ai.fileName}, ${AI_DIMENSION_LABELS[ai.dimension] || ai.dimension}, ${ai.rows.length} rows, imported ${longDate(ai.importedAt)}). The file is not split by date, so it covers the date range chosen in Search Console when exporting, not necessarily this month. Import the Dates file to compare months.${aiFilterNote}`
    };
  }

  /* AI assistant referrals (GA4) */
  const nullPair = { cur: null, prev: null };
  let referrals: ReportAiVisibility['referrals'];
  if (!x?.aiReferrals) {
    referrals = {
      status: x?.aiReferralsError ? 'error' : 'none',
      sessions: nullPair,
      engagedSessions: nullPair,
      keyEvents: nullPair,
      sources: [],
      pages: [],
      note: x?.aiReferralsError
        ? `AI assistant referrals could not be loaded from Google Analytics: ${shortErr(x.aiReferralsError)}`
        : 'AI assistant referrals have not been synced from Google Analytics yet. Run a sync on the AI & Search Visibility page, then regenerate this report.'
    };
  } else {
    const hasCur = covered(from, to);
    const hasPrev = covered(prevFrom, prevTo);
    const c = aiReferralSummary(x.aiReferrals, from, to);
    const p = aiReferralSummary(x.aiReferrals, prevFrom, prevTo);
    const pr = (cur: number, prev: number) => ({ cur: hasCur ? cur : null, prev: hasPrev ? prev : null });
    const prevBySource = new Map(p.bySource.map(r => [r.label, r.sessions]));
    const prevByPage = new Map(p.byPage.map(r => [r.path, r.sessions]));
    referrals = {
      status: 'ok',
      sessions: pr(c.sessions, p.sessions),
      engagedSessions: pr(c.engagedSessions, p.engagedSessions),
      keyEvents: pr(c.keyEvents, p.keyEvents),
      sources: c.bySource
        .filter(r => r.sessions > 0)
        .slice(0, 5)
        .map(r => ({ label: r.label, sessions: r.sessions, prevSessions: prevBySource.get(r.label) || 0, engagedSessions: r.engagedSessions, keyEvents: r.keyEvents })),
      pages: c.byPage
        .filter(r => r.sessions > 0)
        .slice(0, 5)
        .map(r => ({ path: r.path, sessions: r.sessions, prevSessions: prevByPage.get(r.path) || 0, keyEvents: r.keyEvents, topSource: r.topSource })),
      note: !hasCur
        ? 'The last Google Analytics sync of AI referrals does not cover this period. Run a sync on the AI & Search Visibility page, then regenerate this report.'
        : c.sessions === 0
          ? 'Google Analytics recorded no sessions from AI assistants in this period.'
          : `Sessions that Google Analytics attributes to AI assistants (ChatGPT, Gemini, Perplexity, Copilot, Claude and others).${x.aiReferralsError ? ' The latest sync reported an error, so recent days may be missing.' : ''}`
    };
  }

  /* Branded vs non-branded (Google's own classification) */
  const zeroSplit = { clicks: 0, prevClicks: null, impressions: 0, prevImpressions: null };
  let branded: ReportAiVisibility['branded'];
  if (!x?.branded) {
    branded = {
      status: 'none',
      branded: zeroSplit,
      nonBranded: zeroSplit,
      note: x?.brandedError
        ? `Search Console's branded query classification could not be loaded: ${shortErr(x.brandedError)}`
        : "Search Console's branded query classification has not been synced yet."
    };
  } else if (!x.branded.eligible) {
    branded = {
      status: 'ineligible',
      branded: zeroSplit,
      nonBranded: zeroSplit,
      note: "Search Console does not offer its branded / non-branded classification for this property (Google limits it to eligible sites), so this split is left out. The Top search queries section uses your own brand terms instead."
    };
  } else {
    const part = (rows: typeof x.branded.branded) => {
      const c = sumDaily(rows, from, to);
      const p = sumDaily(rows, prevFrom, prevTo);
      const known = p.days > 0 || covered(prevFrom, prevTo);
      return { clicks: c.clicks, prevClicks: known ? p.clicks : null, impressions: c.impressions, prevImpressions: known ? p.impressions : null, days: c.days };
    };
    const b = part(x.branded.branded);
    const nb = part(x.branded.nonBranded);
    const any = b.clicks + nb.clicks + b.impressions + nb.impressions > 0;
    branded = {
      status: any ? 'ok' : 'none',
      branded: { clicks: b.clicks, prevClicks: b.prevClicks, impressions: b.impressions, prevImpressions: b.prevImpressions },
      nonBranded: { clicks: nb.clicks, prevClicks: nb.prevClicks, impressions: nb.impressions, prevImpressions: nb.prevImpressions },
      note: any ? "Google's own classification of branded queries (Search Console), web search only." : 'Search Console reported no branded or non-branded data for this period.'
    };
  }

  /* Other Google surfaces */
  const st = x?.searchTypes || {};
  const searchTypes: ReportAiVisibility['searchTypes'] = (Object.keys(SEARCH_TYPE_LABELS) as ExtraSearchType[])
    .map(type => {
      const rows = st[type];
      const c = sumDaily(rows, from, to);
      const p = sumDaily(rows, prevFrom, prevTo);
      const known = p.days > 0 || (!!rows?.length && covered(prevFrom, prevTo));
      return { type, label: SEARCH_TYPE_LABELS[type], clicks: c.clicks, prevClicks: known ? p.clicks : null, impressions: c.impressions, prevImpressions: known ? p.impressions : null };
    })
    .filter(r => r.clicks + r.impressions + (r.prevClicks || 0) + (r.prevImpressions || 0) > 0)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  const searchTypesNote = searchTypes.length
    ? x?.searchTypesError
      ? 'The latest Search Console sync of these surfaces reported an error, so recent days may be missing.'
      : ''
    : x?.searchTypesError
      ? `Discover, News, Image and Video data could not be loaded from Search Console: ${shortErr(x.searchTypesError)}`
      : !x?.searchTypes
        ? 'Discover, News, Image and Video data has not been synced from Search Console yet.'
        : 'Google reported no clicks or impressions from Discover, News, Image, Video or Lens in this period.';

  return { syncedAt: x?.syncedAt, aiOverview, referrals, branded, searchTypes, searchTypesNote };
}

/* ------------------------------------------------------------------ */
/* Generator                                                           */
/* ------------------------------------------------------------------ */
/**
 * Builds a monthly report snapshot from the real GA4 / Search Console / rank / activity data stored
 * for the website. Every figure is scoped to the selected month (vs the previous month). The report id
 * is `rep-${month}-${siteId}`, so regenerating a month replaces the earlier snapshot (keeping its
 * config, section order and notes). Pass `opts.reportId` to regenerate a duplicated report in place, and
 * `opts.fresh` to replace the stored report with a new one (its title, notes and customizations are dropped).
 */
export async function generateReportSnapshot(
  website: Website,
  monthStr: string,
  customConfig?: Partial<ReportConfig>,
  opts: { reportId?: string; title?: string; fresh?: boolean } = {}
): Promise<MonthlyReport> {
  const siteId = website.id;
  const reportId = opts.reportId || reportIdFor(monthStr, siteId);
  const existing = opts.fresh ? undefined : storage.getMonthlyReports(siteId).find(r => r.id === reportId);
  const existingCfg: Partial<ReportConfig> = existing
    ? isCurrentReport(existing)
      ? existing.config
      : { clientName: (existing as any).config?.clientName, customIntro: '' }
    : // carry section order / toggles from the most recent report of this site
      (() => {
          const last = storage.getMonthlyReports(siteId).filter(r => r.id !== reportId && isCurrentReport(r)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
          return last ? { sections: last.config.sections, sectionOrder: last.config.sectionOrder, topLimit: last.config.topLimit } : {};
        })();
  const config = normalizeReportConfig({
    ...existingCfg,
    ...(customConfig || {}),
    sections: { ...(existingCfg.sections || {}), ...(customConfig?.sections || {}) } as any,
    notes: { ...(existingCfg.notes || {}), ...(customConfig?.notes || {}) }
  });
  // New reports (and older ones being regenerated) get the default company profile and its default design.
  if (!config.companyProfileId || !config.designId) {
    const pd = reportProfileAndDesign(config);
    config.companyProfileId = pd.companyProfileId;
    config.designId = pd.designId;
  }
  // New reports get the default theme; existing ones keep theirs (none = their look from before themes).
  if (!existing && !config.look?.theme) config.look = { ...(config.look || {}), theme: NEW_REPORT_THEME };
  const snap = withDesignSnapshot(config).designSnapshot;
  if (snap) config.designSnapshot = snap;
  else delete config.designSnapshot;
  const limit = config.topLimit;

  /* ---------- Period ---------- */
  const [mFrom, mTo] = monthBounds(monthStr);
  const prevYm = shiftYm(monthStr, -1);
  const [pmFrom, pmTo] = monthBounds(prevYm);
  const tday = today();
  const isPartial = mTo >= tday;
  const from = mFrom;
  const allPm = storage.getPageMetrics(siteId);
  const allGsc = storage.getGscMetrics(siteId);
  // Month to date: end at the latest day with data (Google lags ~2 days) so both windows have the same length.
  const lastDataThisMonth = [...allPm, ...allGsc].reduce((m, r) => (r.date >= mFrom && r.date <= tday && r.date > m ? r.date : m), '');
  const to = isPartial ? lastDataThisMonth || (tday < mFrom ? mFrom : tday) : mTo;
  const span = dayOf(to);
  const prevFrom = pmFrom;
  const prevTo = isPartial ? (addDays(pmFrom, span - 1) > pmTo ? pmTo : addDays(pmFrom, span - 1)) : pmTo;
  const range = (f: string, t: string) => `${shortDate(f)} to ${dayOf(t)}, ${f.slice(0, 4)}`;
  const label = isPartial ? `${range(from, to)} (month to date)` : monthLabel(monthStr);
  const prevLabel = isPartial ? range(prevFrom, prevTo) : monthLabel(prevYm);
  const inCur = (d: string) => d >= from && d <= to;
  const inPrev = (d: string) => d >= prevFrom && d <= prevTo;

  /* ---------- Raw data ---------- */
  const pm: PageMetricDaily[] = allPm.filter(m => inCur(m.date));
  const ppm = allPm.filter(m => inPrev(m.date));
  const gsc: GscQueryMetricDaily[] = allGsc.filter(g => inCur(g.date));
  const pgsc = allGsc.filter(g => inPrev(g.date));
  const hasGa = pm.length > 0;
  const hasPrevGa = ppm.length > 0;
  const hasGsc = gsc.length > 0;
  const hasPrevGsc = pgsc.length > 0;
  const { ga4Connected, gscConnected } = googleConnectionStatus(website);
  const brandTerms = (website.brandTerms && website.brandTerms.length ? website.brandTerms : [website.name.split(' ')[0]]).filter(Boolean);

  /* ---------- KPIs ---------- */
  const pair = (hasC: boolean, c: number, hasP: boolean, p: number): ReportMetricPair => ({ cur: hasC ? c : null, prev: hasP ? p : null });
  // Organic = the GA4 channels counted as SEO traffic (Settings, Google). Totals come from the exact daily
  // totals Google reports once a sync has stored them, else from the page rows.
  const seoSet = seoChannelSet(storage.getSettings().seoChannels);
  const isOrganic = (m: PageMetricDaily) => seoSet.has(m.channelGroup || 'Unassigned');
  const scCur = gscTotals(siteId, from, to);
  const scPrev = gscTotals(siteId, prevFrom, prevTo);
  const gaAll = gaTotals(siteId, from, to, false);
  const gaAllPrev = gaTotals(siteId, prevFrom, prevTo, false);
  const gaOrg = gaTotals(siteId, from, to, true);
  const gaOrgPrev = gaTotals(siteId, prevFrom, prevTo, true);
  const clicks = scCur.clicks;
  const prevClicks = scPrev.clicks;
  const impressions = scCur.impressions;
  const prevImpressions = scPrev.impressions;

  /* ---------- Trend (daily, aligned by day of month) ---------- */
  const lastGaDate = allPm.reduce((m, r) => (r.date > m ? r.date : m), '');
  const lastGscDate = allGsc.reduce((m, r) => (r.date > m ? r.date : m), '');
  const buildTrend = (f: string, t: string, gaRows: PageMetricDaily[], gscRows: GscQueryMetricDaily[], ga: boolean, sc: boolean): ReportTrendPoint[] => {
    const exact = dailySeries(siteId, f, t);
    let s: Record<string, number> = {};
    let c: Record<string, number> = {};
    if (exact.sessions) s = exact.sessions;
    else gaRows.forEach(r => isOrganic(r) && (s[r.date] = (s[r.date] || 0) + r.sessions));
    if (exact.clicks) c = exact.clicks;
    else gscRows.forEach(r => (c[r.date] = (c[r.date] || 0) + r.clicks));
    const out: ReportTrendPoint[] = [];
    for (let d = f; d <= t; d = addDays(d, 1)) {
      out.push({
        day: dayOf(d),
        date: d,
        sessions: ga && d <= lastGaDate ? s[d] || 0 : null,
        clicks: sc && d <= lastGscDate ? c[d] || 0 : null
      });
    }
    return out;
  };
  // The chart always spans whole months (a month-to-date report shows the rest of the month as empty).
  const within = <T extends { date: string },>(rows: T[], f: string, t: string) => rows.filter(r => r.date >= f && r.date <= t);
  const trend = {
    cur: buildTrend(mFrom, mTo, within(allPm, mFrom, mTo), within(allGsc, mFrom, mTo), hasGa, hasGsc),
    prev: buildTrend(pmFrom, pmTo, within(allPm, pmFrom, pmTo), within(allGsc, pmFrom, pmTo), hasPrevGa, hasPrevGsc)
  };

  /* ---------- Channels ---------- */
  let chCur: Record<string, number> = {};
  let chPrev: Record<string, number> = {};
  const exactCh = gaChannels(siteId, from, to);
  const exactChPrev = gaChannels(siteId, prevFrom, prevTo);
  if (exactCh) chCur = exactCh;
  else pm.forEach(m => (chCur[m.channelGroup || 'Unassigned'] = (chCur[m.channelGroup || 'Unassigned'] || 0) + m.sessions));
  if (exactChPrev) chPrev = exactChPrev;
  else ppm.forEach(m => (chPrev[m.channelGroup || 'Unassigned'] = (chPrev[m.channelGroup || 'Unassigned'] || 0) + m.sessions));
  const totalSessions = gaAll.sessions;
  const channels = Object.keys({ ...chCur, ...chPrev })
    .map(channel => ({
      channel,
      sessions: chCur[channel] || 0,
      prevSessions: chPrev[channel] || 0,
      sharePct: totalSessions > 0 ? Number((((chCur[channel] || 0) / totalSessions) * 100).toFixed(1)) : 0
    }))
    .filter(c => c.sessions > 0 || c.prevSessions > 0)
    .sort((a, b) => b.sessions - a.sessions || b.prevSessions - a.prevSessions);

  /* ---------- Top pages ---------- */
  type PageAcc = ReportPageRow & { posW: number; impW: number; pPosW: number; pImpW: number; fallbackCat: string };
  const pages = new Map<string, PageAcc>();
  const outOfScope: PageAcc = { path: '', category: '', sessions: 0, prevSessions: 0, clicks: 0, prevClicks: 0, impressions: 0, position: 0, prevPosition: 0, posW: 0, impW: 0, pPosW: 0, pImpW: 0, fallbackCat: '' };
  const page = (raw: string, cat = 'General') => {
    // One row per page (no trailing-slash or query variants); checkout, archive, file and non-sitemap URLs are left out.
    const path = pathKey(raw);
    if (!inScope(siteId, raw).inScope) return outOfScope;
    let p = pages.get(path);
    if (!p) {
      p = { path, category: '', sessions: 0, prevSessions: 0, clicks: 0, prevClicks: 0, impressions: 0, position: 0, prevPosition: 0, posW: 0, impW: 0, pPosW: 0, pImpW: 0, fallbackCat: cat };
      pages.set(path, p);
    }
    return p;
  };
  pm.forEach(m => (page(m.cleanPath || m.pagePath, m.category).sessions += m.sessions));
  ppm.forEach(m => (page(m.cleanPath || m.pagePath, m.category).prevSessions += m.sessions));
  gsc.forEach(g => {
    const p = page(g.cleanPath || pathOf(g.pageUrl));
    p.clicks += g.clicks;
    p.impressions += g.impressions;
    p.posW += g.position * g.impressions;
    p.impW += g.impressions;
  });
  pgsc.forEach(g => {
    const p = page(g.cleanPath || pathOf(g.pageUrl));
    p.prevClicks += g.clicks;
    p.pPosW += g.position * g.impressions;
    p.pImpW += g.impressions;
  });
  const topPages: ReportPageRow[] = Array.from(pages.values())
    .filter(p => p.sessions > 0 || p.clicks > 0)
    .sort((a, b) => (hasGsc ? b.clicks - a.clicks || b.sessions - a.sessions : b.sessions - a.sessions || b.clicks - a.clicks))
    .slice(0, limit)
    .map(({ posW, impW, pPosW, pImpW, fallbackCat, ...p }) => ({
      ...p,
      category: resolvePageCategory(p.path, '', siteId, fallbackCat || 'General'),
      position: impW > 0 ? Number((posW / impW).toFixed(1)) : 0,
      prevPosition: pImpW > 0 ? Number((pPosW / pImpW).toFixed(1)) : 0
    }));

  /* ---------- Queries ---------- */
  type QAcc = { query: string; isBranded: boolean; clicks: number; prevClicks: number; impressions: number; prevImpressions: number; posW: number; pPosW: number };
  const qmap = new Map<string, QAcc>();
  const q = (g: GscQueryMetricDaily) => {
    const key = g.query.trim().toLowerCase();
    let r = qmap.get(key);
    if (!r) {
      r = { query: g.query, isBranded: !!g.isBranded, clicks: 0, prevClicks: 0, impressions: 0, prevImpressions: 0, posW: 0, pPosW: 0 };
      qmap.set(key, r);
    }
    return r;
  };
  gsc.forEach(g => {
    const r = q(g);
    r.clicks += g.clicks;
    r.impressions += g.impressions;
    r.posW += g.position * g.impressions;
  });
  pgsc.forEach(g => {
    const r = q(g);
    r.prevClicks += g.clicks;
    r.prevImpressions += g.impressions;
    r.pPosW += g.position * g.impressions;
  });
  const queryRows: ReportQueryRow[] = Array.from(qmap.values())
    .filter(r => r.clicks > 0 || r.impressions > 0)
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
    .map(r => ({
      query: r.query,
      isBranded: r.isBranded,
      clicks: r.clicks,
      prevClicks: r.prevClicks,
      impressions: r.impressions,
      prevImpressions: r.prevImpressions,
      ctr: r.impressions > 0 ? Number(((r.clicks / r.impressions) * 100).toFixed(2)) : 0,
      position: r.impressions > 0 ? Number((r.posW / r.impressions).toFixed(1)) : 0,
      prevPosition: r.prevImpressions > 0 ? Number((r.pPosW / r.prevImpressions).toFixed(1)) : 0
    }));
  const branded = gsc.filter(g => g.isBranded);
  const nonBranded = gsc.filter(g => !g.isBranded);
  const pBranded = pgsc.filter(g => g.isBranded);
  const pNonBranded = pgsc.filter(g => !g.isBranded);
  const brandSplit = hasGsc
    ? {
        branded: { clicks: sum(branded, g => g.clicks), prevClicks: sum(pBranded, g => g.clicks), impressions: sum(branded, g => g.impressions), prevImpressions: sum(pBranded, g => g.impressions) },
        nonBranded: { clicks: sum(nonBranded, g => g.clicks), prevClicks: sum(pNonBranded, g => g.clicks), impressions: sum(nonBranded, g => g.impressions), prevImpressions: sum(pNonBranded, g => g.impressions) }
      }
    : null;

  /* ---------- Keyword ranks (month scoped) ---------- */
  const keywords = storage.getKeywords(siteId).filter(k => k.status !== 'archived');
  const snaps = storage.getRankSnapshots(siteId);
  const latestIn = (list: KeywordRankSnapshot[], f: string, t: string) =>
    list.filter(s => s.snapshotDate >= f && s.snapshotDate <= t).sort((a, b) => (a.snapshotDate + a.id).localeCompare(b.snapshotDate + b.id)).pop();
  const byKw = new Map<string, KeywordRankSnapshot[]>();
  snaps.forEach(s => {
    const arr = byKw.get(s.keywordId);
    if (arr) arr.push(s);
    else byKw.set(s.keywordId, [s]);
  });
  const monthHasChecks = snaps.some(s => s.snapshotDate >= mFrom && s.snapshotDate <= mTo);
  const recentMonth = isPartial || monthStr === shiftYm(tday.slice(0, 7), -1);
  const rankSource: 'snapshots' | 'latest' | 'none' = monthHasChecks
    ? 'snapshots'
    : !snaps.length && recentMonth && keywords.some(k => k.lastTrackedAt)
      ? 'latest'
      : 'none';
  const kwRows: ReportKeywordRow[] = keywords.map(k => {
    let rank: number | null = null;
    let prevRank: number | null = null;
    let checked = false;
    let prevChecked = false;
    let src: Pick<ReportKeywordRow, 'source' | 'scope'> = {};
    if (rankSource === 'snapshots') {
      const list = byKw.get(k.id) || [];
      const c = latestIn(list, mFrom, mTo);
      const p = latestIn(list, pmFrom, pmTo);
      checked = !!c;
      prevChecked = !!p;
      rank = c?.rank ?? null;
      prevRank = p?.rank ?? null;
      if (c?.source) src = { source: c.source, scope: c.scope };
    } else if (rankSource === 'latest') {
      checked = !!k.lastTrackedAt;
      rank = k.currentRank;
      prevRank = k.previousRank;
      prevChecked = k.previousRank !== null && k.previousRank !== undefined;
      if (k.rankSource) src = { source: k.rankSource, scope: k.rankScope };
    }
    if (rank !== null && rank > 100) rank = null;
    if (prevRank !== null && prevRank > 100) prevRank = null;
    return { keyword: k.keyword, rank, prevRank, checked, prevChecked, url: k.rankedUrl || k.targetUrl || undefined, category: k.category || undefined, isBranded: !!k.isBranded, ...src };
  });
  const checkedRows = kwRows.filter(r => r.checked);
  const prevCheckedRows = kwRows.filter(r => r.prevChecked);
  const hasPrevRanks = prevCheckedRows.length > 0;
  const bucketDefs: { key: string; label: string; test: (r: number | null) => boolean }[] = [
    { key: '1-3', label: '1 to 3', test: r => r !== null && r <= 3 },
    { key: '4-10', label: '4 to 10', test: r => r !== null && r >= 4 && r <= 10 },
    { key: '11-20', label: '11 to 20', test: r => r !== null && r >= 11 && r <= 20 },
    { key: '21-50', label: '21 to 50', test: r => r !== null && r >= 21 && r <= 50 },
    { key: '51-100', label: '51 to 100', test: r => r !== null && r >= 51 && r <= 100 },
    { key: 'none', label: 'Not ranking', test: r => r === null }
  ];
  const buckets = bucketDefs.map(b => ({
    key: b.key,
    label: b.label,
    count: checkedRows.filter(r => b.test(r.rank)).length,
    prevCount: hasPrevRanks ? prevCheckedRows.filter(r => b.test(r.prevRank)).length : null
  }));
  const R = (n: number | null) => (n === null ? 101 : n);
  const comparable = kwRows.filter(r => r.checked && r.prevChecked);
  const gainersAll = comparable.filter(r => R(r.rank) < R(r.prevRank));
  const losersAll = comparable.filter(r => R(r.rank) > R(r.prevRank));
  const gainers = [...gainersAll].sort((a, b) => R(b.prevRank) - R(b.rank) - (R(a.prevRank) - R(a.rank))).slice(0, limit);
  const losers = [...losersAll].sort((a, b) => R(b.rank) - R(b.prevRank) - (R(a.rank) - R(a.prevRank))).slice(0, limit);
  const allKw = [...kwRows].sort((a, b) => (a.checked === b.checked ? 0 : a.checked ? -1 : 1) || R(a.rank) - R(b.rank) || a.keyword.localeCompare(b.keyword));
  const top3 = checkedRows.filter(r => r.rank !== null && r.rank <= 3).length;
  const top10 = checkedRows.filter(r => r.rank !== null && r.rank <= 10).length;
  const prevTop3 = prevCheckedRows.filter(r => r.prevRank !== null && r.prevRank <= 3).length;
  const prevTop10 = prevCheckedRows.filter(r => r.prevRank !== null && r.prevRank <= 10).length;

  /* ---------- Activities ---------- */
  const activities = storage.getActivities(siteId);
  const nextYm = shiftYm(monthStr, 1);
  const inMonth = (d: string | undefined, ym: string) => !!d && d.slice(0, 7) === ym;
  const byPriority = (a: ReportActivityRow, b: ReportActivityRow) => (PRIORITY_RANK[a.priority] ?? 9) - (PRIORITY_RANK[b.priority] ?? 9);
  const completedActs = activities.filter(
    a => a.status === 'completed' && (a.completedDate ? inMonth(a.completedDate, monthStr) : a.month === monthStr)
  );
  const completed = completedActs
    .map(a => activityRow(a, a.completedDate || mTo))
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  const inProgress = activities
    .filter(a => a.status === 'in_progress' && (a.startedDate ? a.startedDate.slice(0, 10) <= mTo : (a.month || monthStr) <= monthStr))
    .map(a => activityRow(a, a.startedDate || a.plannedDate))
    .sort(byPriority);
  const planned = activities.filter(a => a.status === 'approved' || a.status === 'suggested');
  const nextMonth = [
    ...planned
      .filter(a => a.month === nextYm || inMonth(a.plannedDate, nextYm) || inMonth(a.dueDate, nextYm))
      .map(a => activityRow(a, a.plannedDate || a.dueDate)),
    ...planned
      .filter(a => a.month === monthStr && !inMonth(a.plannedDate, nextYm) && !inMonth(a.dueDate, nextYm))
      .map(a => activityRow(a, a.plannedDate || a.dueDate, true))
  ]
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'Planned' ? -1 : 1) || byPriority(a, b))
    .slice(0, 15);

  /* ---------- Declining pages (this month vs previous) ---------- */
  const declining: ReportDecliningRow[] = hasGa || hasGsc
    ? computeDecliningPages(siteId, {
        period: 'custom',
        customStartDate: from,
        customEndDate: to,
        comparisonStartDate: prevFrom,
        comparisonEndDate: prevTo,
        sortBy: 'priority_score'
      })
        .items.slice(0, limit)
        .map(d => {
          const path = d.cleanPath || pathOf(d.pageUrl);
          const acts = activities
            .filter(a => a.relatedPageUrl && pathOf(a.relatedPageUrl) === path && a.status !== 'ignored')
            .map(a => ({
              title: a.title,
              status: ACTIVITY_STATUS_LABELS[a.status] || a.status,
              date: (a.completedDate || a.plannedDate || a.dueDate || '').slice(0, 10) || undefined
            }));
          return {
            path,
            category: d.pageCategory,
            sessions: d.currentSessions,
            prevSessions: d.previousSessions,
            loss: d.absoluteLoss,
            dropPct: d.dropPercentage,
            clicks: d.currentClicks,
            prevClicks: d.previousClicks,
            priority: d.priorityLevel,
            suggestedAction: d.suggestedAction,
            actions: acts
          };
        })
    : [];

  /* ---------- Optimization pipeline (before / after) ---------- */
  const pipelineWins: ReportPipelineRow[] = computeOptimizationPipeline(siteId, { sortBy: 'traffic_gain' })
    .items.filter(i => i.completedActivitiesCount > 0 && i.timeline.some(t => t.status === 'completed' && t.completedDate && t.completedDate.slice(0, 10) <= mTo))
    .sort((a, b) => (a.outcome === 'positive_win' ? 0 : 1) - (b.outcome === 'positive_win' ? 0 : 1) || b.metrics.sessionsChange - a.metrics.sessionsChange)
    .slice(0, limit)
    .map(i => ({
      path: i.cleanPath,
      category: i.category,
      outcome: i.outcome,
      outcomeLabel: i.outcome === 'positive_win' ? 'Win' : i.outcome === 'negative_regression' ? 'Needs iteration' : i.outcome === 'neutral' ? 'Neutral' : 'Measuring',
      completedActivities: i.completedActivitiesCount,
      lastCompleted: i.lastCompletedDate?.slice(0, 10),
      workDone: i.timeline.filter(t => t.status === 'completed' && (t.completedDate || '').slice(0, 10) <= mTo).map(t => t.title).slice(0, 4),
      before: { sessions: i.metrics.baselineSessions, clicks: i.metrics.baselineClicks, position: i.metrics.baselinePosition, ctr: i.metrics.baselineCtr },
      after: { sessions: i.metrics.currentSessions, clicks: i.metrics.currentClicks, position: i.metrics.currentPosition, ctr: i.metrics.currentCtr }
    }));

  /* ---------- KPIs ---------- */
  const kpis: ReportSnapshotData['kpis'] = {
    sessions: pair(hasGa, totalSessions, hasPrevGa, gaAllPrev.sessions),
    organicSessions: pair(hasGa, gaOrg.sessions, hasPrevGa, gaOrgPrev.sessions),
    engagedSessions: pair(hasGa, gaAll.engagedSessions, hasPrevGa, gaAllPrev.engagedSessions),
    conversions: pair(hasGa, gaAll.keyEvents, hasPrevGa, gaAllPrev.keyEvents),
    clicks: pair(hasGsc, clicks, hasPrevGsc, prevClicks),
    impressions: pair(hasGsc, impressions, hasPrevGsc, prevImpressions),
    ctr: {
      cur: hasGsc && impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : null,
      prev: hasPrevGsc && prevImpressions > 0 ? Number(((prevClicks / prevImpressions) * 100).toFixed(2)) : null
    },
    position: { cur: hasGsc ? scCur.position : null, prev: hasPrevGsc ? scPrev.position : null },
    top3: { cur: checkedRows.length ? top3 : null, prev: hasPrevRanks ? prevTop3 : null },
    top10: { cur: checkedRows.length ? top10 : null, prev: hasPrevRanks ? prevTop10 : null },
    trackedKeywords: keywords.length,
    completedTasks: completed.length
  };

  /* ---------- Narrative (3–6 bullets, all from the numbers above) ---------- */
  const narrative: string[] = [];
  const narrativeTone: NarrativeTone[] = [];
  const say = (text: string, tone: NarrativeTone) => {
    narrative.push(text);
    narrativeTone.push(tone);
  };
  const dir = (c: number, p: number): NarrativeTone => (c > p ? 'up' : c < p ? 'down' : 'neutral');
  const pctOf = (c: number, p: number) => (p > 0 ? ((c - p) / p) * 100 : null);
  const moveWord = (c: number, p: number, up = 'rose', down = 'fell') => (c > p ? up : c < p ? down : 'held steady');
  if (!hasGa && !hasGsc) {
    say(
      `No Google Analytics or Search Console data is stored for ${label}. ${!ga4Connected && !gscConnected ? 'Connect Google for this website and sync' : 'Run a Google sync'}, then regenerate this report.`,
      'neutral'
    );
  }
  if (hasGsc) {
    const p = hasPrevGsc ? pctOf(clicks, prevClicks) : null;
    say(
      p !== null
        ? `Organic search clicks ${moveWord(clicks, prevClicks)}${clicks !== prevClicks ? ` ${fmt(Math.abs(p), 1)}%` : ''} to ${fmt(clicks)} (from ${fmt(prevClicks)}), from ${fmt(impressions)} impressions at an average position of ${fmt(kpis.position.cur, 1)}.`
        : `Google Search sent ${fmt(clicks)} clicks from ${fmt(impressions)} impressions; there is no Search Console data for the previous month to compare against.`,
      p !== null ? dir(clicks, prevClicks) : 'neutral'
    );
  }
  if (hasGa) {
    const org = kpis.organicSessions.cur || 0;
    const prevO = kpis.organicSessions.prev;
    const p = prevO !== null ? pctOf(org, prevO) : null;
    say(
      (p !== null && prevO !== null
        ? `Organic sessions ${moveWord(org, prevO)}${org !== prevO ? ` ${fmt(Math.abs(p), 1)}%` : ''} to ${fmt(org)}`
        : `The website recorded ${fmt(org)} organic sessions`) +
        (totalSessions > 0 ? `, ${fmt((org / totalSessions) * 100, 0)}% of all ${fmt(totalSessions)} website sessions.` : '.'),
      p !== null && prevO !== null ? dir(org, prevO) : 'neutral'
    );
  }
  /* ---------- AI & search visibility ---------- */
  const aiVisibility = buildAiVisibility(siteId, from, to, prevFrom, prevTo);
  // Highlights and next steps leave out modules that are switched off (Settings, Modules).
  const on = { seo: isModuleEnabled('seo'), keywords: isModuleEnabled('keywords'), activities: isModuleEnabled('activities') };
  const aiOn = config.sections.aiVisibility && isModuleEnabled('ai_visibility');
  {
    const r = aiVisibility.referrals;
    const o = aiVisibility.aiOverview;
    const parts: string[] = [];
    const moves: NarrativeTone[] = [];
    if (r.sessions.cur) {
      const p = r.sessions.prev ? pctOf(r.sessions.cur, r.sessions.prev) : null;
      const top = r.sources[0];
      if (p !== null) moves.push(p > 0 ? 'up' : p < 0 ? 'down' : 'neutral');
      parts.push(
        `AI assistants sent ${fmt(r.sessions.cur)} session${r.sessions.cur === 1 ? '' : 's'}${p !== null ? ` (${signed(p, 1, '%')} vs last month)` : ''}` +
          (top && r.sources.length > 1 ? `, mostly from ${top.label} (${fmt(top.sessions)})` : top ? `, all from ${top.label}` : '') +
          (r.keyEvents.cur ? `, leading to ${fmt(r.keyEvents.cur)} key event${r.keyEvents.cur === 1 ? '' : 's'}` : '') +
          '.'
      );
    }
    if (o.status === 'date' && o.cur && o.cur.clicks > 0) {
      const p = o.prev && o.prev.clicks > 0 ? pctOf(o.cur.clicks, o.prev.clicks) : null;
      if (p !== null) moves.push(p > 0 ? 'up' : p < 0 ? 'down' : 'neutral');
      parts.push(`Google's AI Overviews and AI Mode brought ${fmt(o.cur.clicks)} click${o.cur.clicks === 1 ? '' : 's'} from ${fmt(o.cur.impressions)} impressions${p !== null ? ` (${signed(p, 1, '%')})` : ''}.`);
    }
    if (aiOn && parts.length) say(parts.join(' '), moves.includes('down') ? 'down' : moves.includes('up') ? 'up' : 'neutral');
  }
  if (checkedRows.length && on.keywords) {
    const best = gainers[0];
    say(
      `${top10} of the ${checkedRows.length} keyword${checkedRows.length === 1 ? '' : 's'} checked this month rank${top10 === 1 ? 's' : ''} in the top 10${hasPrevRanks ? ` (${signed(top10 - prevTop10)} vs last month)` : ''}` +
        (best ? `; the biggest gain was “${best.keyword}”, now #${best.rank ?? 'n/a'}${best.prevRank ? ` (was #${best.prevRank})` : ' (newly ranking)'}.` : '.'),
      hasPrevRanks && top10 < prevTop10 ? 'down' : (hasPrevRanks && top10 > prevTop10) || best ? 'up' : 'neutral'
    );
  }
  const worstPage = on.seo ? declining[0] : undefined;
  const worstKw = on.keywords ? losers[0] : undefined;
  if (worstPage) {
    say(
      `Main loss: ${worstPage.path} dropped ${fmt(worstPage.loss)} sessions (${signed(-Math.abs(worstPage.dropPct), 1, '%')}); ${worstPage.actions.length ? `${worstPage.actions.length} recovery task${worstPage.actions.length === 1 ? ' is' : 's are'} in the plan.` : 'a recovery plan is recommended below.'}`,
      'down'
    );
  } else if (worstKw) {
    say(`Biggest ranking drop: “${worstKw.keyword}” moved from ${worstKw.prevRank ? '#' + worstKw.prevRank : 'not ranking'} to ${worstKw.rank ? '#' + worstKw.rank : 'outside the top 100'}.`, 'down');
  }
  if (!on.activities) {
    // no task highlights while the Activity planner is off
  } else if (completed.length) {
    const names = completed.slice(0, 2).map(a => `“${a.title}”`).join(' and ');
    say(`The team completed ${completed.length} SEO task${completed.length === 1 ? '' : 's'} this month, including ${names}${inProgress.length ? `; ${inProgress.length} more ${inProgress.length === 1 ? 'is' : 'are'} in progress` : ''}.`, 'up');
  } else if (inProgress.length) {
    say(`${inProgress.length} SEO task${inProgress.length === 1 ? ' is' : 's are'} in progress; no tasks were marked completed in this month.`, 'neutral');
  }

  /* ---------- Recommendations ---------- */
  let recommendations: string[] = [];
  if (worstPage) recommendations.push(`Refresh ${worstPage.path}: it lost ${fmt(worstPage.loss)} sessions compared with the previous month. ${worstPage.suggestedAction.replace(/\.\s*$/, '')}.`);
  const ctrMap = gsc.reduce<Record<string, { c: number; i: number }>>((acc, g) => {
    const r = (acc[g.cleanPath] ||= { c: 0, i: 0 });
    r.c += g.clicks;
    r.i += g.impressions;
    return acc;
  }, {});
  const lowCtr = Object.entries(ctrMap)
    .filter(([path, v]) => on.seo && v.i >= 500 && v.c / v.i < 0.02 && path !== worstPage?.path)
    .sort((a, b) => b[1].i - a[1].i)[0];
  if (lowCtr) recommendations.push(`Rewrite the title and meta description of ${lowCtr[0]}: ${fmt(lowCtr[1].i)} impressions but only ${fmt((lowCtr[1].c / lowCtr[1].i) * 100, 1)}% CTR.`);
  const striking = on.keywords ? checkedRows.filter(r => r.rank !== null && r.rank > 3 && r.rank <= 15).sort((a, b) => R(a.rank) - R(b.rank))[0] : undefined;
  if (striking) recommendations.push(`Push “${striking.keyword}” (position ${striking.rank}) into the top 3 with internal links and a content upgrade.`);
  if (worstKw && worstKw.keyword !== striking?.keyword) recommendations.push(`Investigate the drop for “${worstKw.keyword}” (from ${worstKw.prevRank ? '#' + worstKw.prevRank : 'not ranking'} to ${worstKw.rank ? '#' + worstKw.rank : 'not ranking'}) and check the ranking URL and competitors.`);
  if (!keywords.length && on.keywords) recommendations.push('Add the target keywords for this site so rankings can be tracked month over month.');
  const aiPages = aiVisibility.referrals.pages.filter(p => p.sessions >= 2).slice(0, 3);
  const aiRec =
    aiOn && aiPages.length
      ? `Keep the pages AI assistants send visitors to up to date: ${aiPages.map(p => `${p.path} (${fmt(p.sessions)} sessions)`).join(', ')}. Add clear question-and-answer sections (FAQ) and structured data so assistants and AI Overviews can quote them accurately.`
      : '';
  if (aiRec) recommendations.push(aiRec);
  if (!recommendations.length) recommendations.push(hasGa || hasGsc ? 'Performance is stable. Keep publishing and track new keywords to find growth opportunities.' : 'Connect GA4 and Search Console to get data-driven recommendations.');

  let aiSummary: string | undefined;
  if (hasGa || hasGsc) {
    try {
      const ai = await aiService.generateReportNarrative({
        website,
        monthStr,
        metrics: {
          totalSessions,
          organicSessions: kpis.organicSessions.cur || 0,
          totalClicks: clicks,
          totalImpressions: impressions,
          avgCtr: kpis.ctr.cur || 0,
          topDecliningPages: on.seo ? declining.map(p => ({ path: p.path, loss: p.loss })) : [],
          topLosingKeywords: on.keywords ? losers.map(m => ({ keyword: m.keyword, oldRank: m.prevRank || 0, newRank: m.rank || 0 })) : [],
          completedTasksCount: on.activities ? completed.length : 0
        }
      });
      if (ai?.executiveSummary) aiSummary = ai.executiveSummary;
      if (ai?.recommendations?.length) recommendations = ai.recommendations;
    } catch (err) {
      console.warn('AI report narrative skipped:', err);
    }
  }
  // Data-driven AI visibility advice is kept even when an AI-written list replaces the others.
  if (aiRec && !recommendations.includes(aiRec)) recommendations.push(aiRec);

  /* ---------- Research modules (site audit, competitors, market) ---------- */
  const research = await buildResearchSnapshot(siteId);
  const researchRecs = researchRecommendations(research);

  const report: MonthlyReport = {
    id: reportId,
    websiteId: siteId,
    month: monthStr,
    title: opts.title || (existing && isCurrentReport(existing) ? existing.title : '') || defaultReportTitle(monthStr),
    createdAt: new Date().toISOString(),
    version: 2,
    config,
    snapshotData: {
      period: { from, to, prevFrom, prevTo, label, prevLabel, isPartial },
      dataStatus: {
        ga4Connected,
        gscConnected,
        ga4Rows: pm.length,
        gscRows: gsc.length,
        prevGa4Rows: ppm.length,
        prevGscRows: pgsc.length,
        rankSource,
        brandTerms
      },
      kpis,
      narrative: narrative.slice(0, 6),
      narrativeTone: narrativeTone.slice(0, 6),
      aiSummary,
      trend,
      channels,
      topPages,
      topQueries: queryRows.slice(0, limit),
      topNonBrandedQueries: queryRows.filter(r => !r.isBranded).slice(0, limit),
      topBrandedQueries: queryRows.filter(r => r.isBranded).slice(0, limit),
      brandSplit,
      keywords: {
        tracked: keywords.length,
        checked: checkedRows.length,
        buckets,
        improved: gainersAll.filter(r => r.prevRank !== null).length,
        declined: losersAll.filter(r => r.rank !== null).length,
        newlyRanking: gainersAll.filter(r => r.prevRank === null).length,
        lost: losersAll.filter(r => r.rank === null).length,
        gainers,
        losers,
        all: allKw
      },
      declining,
      work: { completed, inProgress, nextMonth },
      pipelineWins,
      recommendations,
      aiVisibility,
      // the latest saved profile (it may have been analysed since the screen loaded the website)
      business: businessSnapshot((storage.getWebsites().find(w => w.id === siteId) || website).business || website.business),
      ...research,
      ...(researchRecs.length ? { researchRecs } : {})
    }
  };
  if (!report.snapshotData.business) delete report.snapshotData.business;

  storage.saveMonthlyReport(report);
  logActivity('report_generated', `${report.title} (${label})`, siteId);
  return report;
}

/** Copy a report under a new id (e.g. a variant with different notes or sections). */
export function duplicateReport(report: MonthlyReport): MonthlyReport {
  const copy: MonthlyReport = {
    ...structuredClone(report),
    id: `${reportIdFor(report.month, report.websiteId)}-copy-${Date.now().toString(36)}`,
    title: `${report.title} (copy)`,
    createdAt: new Date().toISOString()
  };
  storage.saveMonthlyReport(copy);
  return copy;
}
