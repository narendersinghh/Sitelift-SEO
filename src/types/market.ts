// Market analysis module: data shapes shared by the API client, the engine, the screens and the report.

/** Where the Search Console numbers came from. */
export type MarketSource = 'gsc_api' | 'local';

/** One day of Search Console totals. position is the impression-weighted average (null when unknown). */
export interface DayPoint {
  date: string;
  clicks: number;
  impressions: number;
  position: number | null;
}

/** One query aggregated over a date window. */
export interface QueryRow {
  q: string;
  clicks: number;
  impressions: number;
  position: number | null;
}

export interface QueryWindow {
  start: string;
  end: string;
  rows: QueryRow[];
  /** The API row limit was reached, so the smallest queries are missing. */
  truncated: boolean;
}

/** Measured Search Console data the engine works from. */
export interface MarketGscData {
  source: MarketSource;
  fetchedAt: string | null;
  siteUrl?: string;
  startDate: string;
  endDate: string;
  brandTerms: string[];
  daily: {
    /** All web search clicks and impressions (from the API this includes anonymised queries). */
    total: DayPoint[];
    /** Queries that contain a brand term (null when the project has no brand terms). */
    brand: DayPoint[] | null;
    /** Queries without a brand term (from the API: anonymised queries excluded). */
    nonBrand: DayPoint[] | null;
  };
  /** true when daily.total comes from date-only totals, so it includes anonymised queries. */
  totalIncludesAnonymised: boolean;
  windows: { cur: QueryWindow | null; prev: QueryWindow | null; yoy: QueryWindow | null };
  /** query → the page with most impressions for it in the current window. */
  topPages: Record<string, string>;
  errors?: string[];
}

/* ------------------------------ Server records ------------------------------ */

export interface MarketSettings {
  country: string;
  language: string;
  schedule: 'off' | 'monthly';
  /** Position used by the opportunity model (1-10). */
  targetPosition: number;
  maxSeeds: number;
  maxSuggestRequests: number;
  maxSerpRequests: number;
  dataforseo: { configured: boolean; login: string; passwordMasked: string };
  dataforseoMaxKeywords: number;
  /** Stack Exchange site for question ideas (e.g. stackoverflow, diy). */
  seSite?: string;
  /** Most keywords one demand run looks up (20-300). */
  demandMaxKeywords?: number;
  updatedAt?: string;
}

export type IdeaSource = 'autocomplete' | 'autocomplete_az' | 'autocomplete_question' | 'paa' | 'related' | 'gsc_question' | 'youtube' | 'bing' | 'duckduckgo' | 'amazon' | 'stackexchange';

/** Extra facts for a Stack Exchange question. */
export interface IdeaMeta {
  link: string | null;
  score: number | null;
  answers: number | null;
  views: number | null;
  site: string;
}

export interface IdeaRaw {
  text: string;
  sources: IdeaSource[];
  seeds: string[];
  meta?: IdeaMeta;
}

export interface IdeasStore {
  runAt: string;
  autocomplete: 'serper' | 'google' | null;
  serpProvider: string | null;
  seeds: string[];
  ideas: IdeaRaw[];
  requests: number;
  cached: number;
  serpCredits: number;
  errors: string[];
}

export interface ExpandJobPublic {
  id: string;
  startedAt: string;
  status: 'running' | 'done' | 'cancelled' | 'error';
  done: number;
  total: number;
  seeds: string[];
  errors: string[];
  /** Autocomplete sources asked: google plus the extra ones. */
  sources?: string[];
  seSite?: string | null;
}

export interface VolumeItem {
  keyword: string;
  volume: number | null;
  cpc: number | null;
  competition: string | null;
  competitionIndex: number | null;
  /** [YYYY-MM, searches] oldest first */
  monthly: [string, number][];
}

export interface VolumesStore {
  updatedAt: string;
  locationCode: number;
  languageCode: string;
  items: Record<string, VolumeItem>;
  runs: { at: string; keywords: number; cost: number | null; by: string }[];
}

export type Intent = 'informational' | 'commercial' | 'transactional' | 'navigational' | 'unclear';

export interface TopicAiItem {
  label?: string;
  intent?: Intent;
  mergeInto?: string | null;
}

export interface TopicsAiStore {
  at: string;
  by: string;
  items: Record<string, TopicAiItem>;
}

/** A number in the AI brief. type tells where it came from; measured numbers must cite a fact id. */
export interface BriefNumber {
  label: string;
  value: number | null;
  unit: string;
  low: number | null;
  high: number | null;
  basis: string[];
  source_ids: string[];
  confidence: 'low' | 'medium' | 'high';
  type: 'measured' | 'third_party' | 'estimated' | 'ai_estimate';
  /** Set by validation: the value does not match the cited fact, or no fact was cited. */
  unverified?: boolean;
}

export interface BriefItem {
  title: string;
  text: string;
  source_ids: string[];
  numbers?: BriefNumber[];
  unverified?: boolean;
}

export interface MarketBrief {
  summary: string;
  audienceSegments: BriefItem[];
  positioning: BriefItem[];
  opportunities: BriefItem[];
  risks: BriefItem[];
  sizing: BriefNumber[];
}

/** One row of the facts table the AI was given (and must cite). */
export interface BriefFact {
  id: string;
  label: string;
  value: number | string;
  unit: string;
  kind: 'measured' | 'third_party' | 'estimated' | 'profile';
  source: string;
}

export interface BriefStore {
  generatedAt: string;
  by: string;
  model: string;
  facts: BriefFact[];
  brief: MarketBrief;
  warnings: string[];
}

export interface MarketSnapshotMeta {
  at: string;
  by: string;
  summary: MarketSnapshotSummary;
}

export interface MarketSnapshotSummary {
  source: MarketSource;
  windowDays: number;
  nonBrandImpressions: number | null;
  nonBrandImpressionsPrev: number | null;
  nonBrandClicks: number | null;
  topics: number;
  opportunityClicks: number | null;
}

/* ------------------------------ Keyword demand (integrations) ------------------------------ */

/** Where demand size and seasonality come from, in fallback order. */
export type DemandSource = 'google_ads' | 'bing' | 'wikipedia' | 'trends';

/** What Settings > Integrations offers to Market (no secrets). */
export interface MarketIntegrations {
  available: boolean;
  volumeSource: 'google_ads' | 'bing' | 'none';
  volumeLabel: string;
  demandSource: DemandSource;
  demandLabel: string;
  /** Google Ads keyword ideas available. */
  ideas: boolean;
  autocomplete: { enabled: boolean; sources: Record<string, boolean> };
  wikipedia: boolean;
  trendsRss: boolean;
  stackexchange: boolean;
}

/** Search volume for one keyword from Google Ads or Bing. monthly: [YYYY-MM, searches] oldest first (up to 48). */
export interface KwVolRow {
  keyword: string;
  volume: number | null;
  source: string;
  competition: string | null;
  competitionIndex: number | null;
  lowBid: number | null;
  highBid: number | null;
  cpc: number | null;
  broadVolume: number | null;
  monthly: [string, number | null][];
  noData: boolean;
  fetchedAt: string;
}

export interface KwVolStore {
  source: 'google_ads' | 'bing';
  label: string;
  country: string;
  language: string;
  updatedAt: string;
  items: Record<string, KwVolRow>;
}

export interface DemandKeyword {
  keyword: string;
  from: ('seed' | 'autocomplete' | 'ideas')[];
  seed: string;
}

/** Wikipedia pageviews for a topic: monthly [YYYY-MM, views]; seasonality [month 1-12, index 100 = average]. */
export interface WikiTopicInterest {
  topic: string;
  ok: boolean;
  article: string | null;
  url: string | null;
  avgDaily: number | null;
  monthly: [string, number][];
  yoyChangePct: number | null;
  seasonality: [number, number | null][] | null;
  peakMonth: number | null;
  error: string | null;
}

/** A keyword demand run (seeds, expansion, volume lookups, Wikipedia interest). */
export interface DemandRun {
  id: string;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string;
  by: string;
  status: 'running' | 'done' | 'cancelled' | 'error';
  phase: 'expand' | 'volumes' | 'wiki' | 'done';
  external: boolean;
  country: string;
  language: string;
  homeUrl: string;
  seeds: string[];
  maxKeywords: number;
  options: { expand: boolean; ideas: boolean; wiki: boolean };
  source: DemandSource;
  sourceLabel: string;
  sourceKind: 'third_party' | 'measured';
  volumeSource: 'google_ads' | 'bing' | 'none';
  keywords: DemandKeyword[];
  ideas: { ok: boolean; error: string | null; count: number; added: number; label: string } | null;
  volume: { label: string; error: string | null; hint: string | null; fallbackFrom: string | null; fallbackReason: string | null; lookedUp: number };
  wiki: { topics: string[]; pos: number; items: WikiTopicInterest[] };
  errors: string[];
  requests: number;
  pendingCount: number;
}

export interface SeedSuggestion {
  text: string;
  from: ('saved' | 'title' | 'h1' | 'h2' | 'nav')[];
  score: number;
}

/** Seeds read from the website's home page, for review before saving. */
export interface SeedDraft {
  at: string;
  url: string;
  finalUrl: string;
  status: number;
  title: string;
  h1: string[];
  lang: string;
  seeds: SeedSuggestion[];
  error: string | null;
}

/** The research website behind an "Any website" Market page. */
export interface MarketTargetInfo {
  id: string;
  domain: string;
  url: string;
  country: string;
  language: string;
  keywords: string[];
  competitors: string[];
  canEdit: boolean;
}

/** Everything GET /market/<site>/state returns. */
export interface MarketServerState {
  settings: MarketSettings;
  canRun: boolean;
  providers: {
    serp: string;
    serpReady: boolean;
    autocomplete: 'serper' | 'google';
  };
  gscMeta: { fetchedAt: string; startDate: string; endDate: string; days: number; queries: number; errors: string[] } | null;
  gscSiteUrl: string | null;
  ideas: IdeasStore | null;
  job: ExpandJobPublic | null;
  volumes: VolumesStore | null;
  topicsAi: TopicsAiStore | null;
  brief: BriefStore | null;
  snapshots: MarketSnapshotMeta[];
  fake?: boolean;
  /** A research website ("Any website"): no Search Console. */
  external?: boolean;
  integrations?: MarketIntegrations;
  demand?: DemandRun | null;
  kwvol?: KwVolStore | null;
  seedDraft?: SeedDraft | null;
  target?: MarketTargetInfo;
}

/* ------------------------------ Report data ------------------------------ */

export interface MarketReportTopic {
  label: string;
  intent: Intent;
  impressions: number;
  impressionsPrev: number | null;
  changePct: number | null;
  clicks: number;
  position: number | null;
  opportunityClicks: number;
}

export interface MarketReportData {
  generatedAt: string;
  source: MarketSource;
  sourceLabel: string;
  period: { start: string; end: string; prevStart: string | null; prevEnd: string | null; days: number };
  historyDays: number;
  demand: {
    nonBrandImpressions: number | null;
    nonBrandImpressionsPrev: number | null;
    nonBrandChangePct: number | null;
    nonBrandYoyPct: number | null;
    nonBrandClicks: number | null;
    brandSharePct: number | null;
    slopePctPer30d: number | null;
    slopePrevPctPer30d: number | null;
    /** Demand vs performance split of the click change (CTR model free, from query rows). */
    clicksChangeDemand: number | null;
    clicksChangePerformance: number | null;
    breakNote: string | null;
  };
  growingTopics: MarketReportTopic[];
  decliningTopics: MarketReportTopic[];
  seasonality: { provisional: boolean; monthsCovered: number; peaks: { month: string; index: number }[]; lows: { month: string; index: number }[] } | null;
  opportunities: (MarketReportTopic & { score: number; targetPosition: number })[];
  questions: { text: string; status: 'ranking' | 'new' | 'competitor'; position: number | null; volume: number | null }[];
  brief: { generatedAt: string; summary: string; opportunities: string[]; risks: string[]; sizing: BriefNumber[]; label: 'AI estimate' } | null;
  method: string;
  caveats: string[];
  /** Search volumes from Settings > Integrations (Google Ads or Bing), when looked up. Optional. */
  keywordDemand?: {
    sourceLabel: string;
    keywords: { keyword: string; volume: number | null; competition: string | null }[];
    seasonalityPeaks: { month: string; index: number }[];
  } | null;
}
