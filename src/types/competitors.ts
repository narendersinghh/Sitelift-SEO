/** Competitor analysis module: shapes returned by /api/competitors/<siteId>/... (see public/api/lib/competitors.php). */

export type CmpDevice = 'mobile' | 'desktop';
export type CmpCtrSource = 'default' | 'calibrated' | 'custom';
export type CmpRunStatus = 'idle' | 'running' | 'done' | 'failed' | 'cancelled';
/** gsc / imputed: Search Console impressions (imputed = sample median); volume / volume_imputed: monthly search volume
 * (imputed = lowest known volume of the sample); volume_pending: volumes not looked up yet; equal: no weighting. */
export type CmpWeightSource = 'gsc' | 'imputed' | 'equal' | 'volume' | 'volume_imputed' | 'volume_pending' | '';
export type CmpWeightMode = 'auto' | 'volume' | 'gsc' | 'equal';
export type CmpScope = 'project' | 'external';

/** How keywords are weighted (GET overview `weights`, sample `weights`, run `weights`). */
export interface CmpWeights {
  mode: 'volume' | 'gsc' | 'equal';
  source: 'google_ads' | 'bing' | 'gsc' | null;
  label: string;
  reason?: string;
  requested?: CmpWeightMode;
  known?: number;
  imputed?: number;
  fallback?: string | null;
  pending?: boolean;
  pendingLookups?: number;
  error?: string | null;
}

/** A search volume source (Settings > Integrations). */
export interface CmpVolumeSource { source: 'google_ads' | 'bing' | 'none'; label: string; shortLabel: string }
/** How a number was obtained. Every metric on screen carries one of these. */
export type CmpSourceTag = 'measured' | 'third_party' | 'estimated' | 'ai';

export interface CmpMarket { country: string; language: string; device: CmpDevice }

export interface CmpCompetitor { domain: string; name: string; source: 'serp' | 'business' | 'manual'; addedAt: string }

export interface CmpCalibrationPosition {
  position: number;
  impressions: number;
  clicks: number;
  queries: number;
  raw: number | null;
  default: number;
  fitted: number;
}

export interface CmpCalibration {
  status: 'ok' | 'fallback';
  reason: string;
  scale: number | null;
  priorStrength: number;
  impressions: number;
  clicks: number;
  solidPositions: number;
  curve: number[];
  positions: CmpCalibrationPosition[];
  fittedAt: string;
  from: string | null;
  to: string | null;
  days: number;
  brandTerms: string[];
}

export interface CmpSettings extends CmpMarket {
  sampleSize: number;
  depth: number;
  useTracked: boolean;
  useGsc: boolean;
  includeBrand: boolean;
  gscDays: number;
  weightMode: CmpWeightMode;
  manualKeywords: string[];
  excludedKeywords: string[];
  competitors: CmpCompetitor[];
  dismissed: string[];
  ignore: string[];
  ctrSource: CmpCtrSource;
  ctrCustom: number[];
  calibration: CmpCalibration | null;
  aioFactor: number;
  overlapTop: number;
  monthly: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Research websites: how many competitor domains the website record holds (the first 10 are used). */
  savedCompetitors?: number;
}

export interface CmpSerpStatus {
  provider: string;
  label: string;
  live: boolean;
  message: string;
  aioDetection: boolean;
}

export interface CmpEstimate {
  keywords: number;
  cached: number;
  requests: number;
  perKeyword: number;
  credits: number;
  provider: string;
  providerLabel: string;
  depth: number;
}

export interface CmpRunState {
  id?: string;
  status: CmpRunStatus;
  trigger?: 'browser' | 'cron';
  startedAt?: string;
  finishedAt?: string | null;
  lastStepAt?: string | null;
  total?: number;
  pos?: number;
  fetched?: number;
  cached?: number;
  failed?: number;
  credits?: number;
  estimate?: CmpEstimate;
  provider?: string;
  providerLabel?: string;
  market?: CmpMarket;
  depth?: number;
  errors?: { keyword: string; message: string }[];
  message?: string;
  busy?: boolean;
  /** 'volumes' while search volumes are being looked up, then 'serp'. */
  phase?: 'volumes' | 'serp';
  weights?: CmpWeights;
  volumesPending?: number;
}

export interface CmpRunIndexEntry {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  trigger: 'browser' | 'cron';
  provider: string;
  market: CmpMarket;
  depth: number;
  keywords: number;
  ok: number;
  failed: number;
  credits: number;
}

export interface CmpSampleItem {
  key: string;
  keyword: string;
  sources: ('manual' | 'tracked' | 'gsc')[];
  impressions: number | null;
  clicks: number | null;
  gscPos: number | null;
  page: string | null;
  trackedRank?: number | null;
  targetUrl?: string;
  weight: number;
  weightSource: CmpWeightSource;
  volume?: number | null;
}

export interface CmpSample {
  items: CmpSampleItem[];
  counts: { manual: number; tracked: number; gsc: number };
  available: { manual: number; tracked: number; gsc: number };
  gsc: { rows: number; from: string | null; to: string | null; days: number };
  brandTerms: string[];
  median: number | null;
  weights?: CmpWeights;
  external?: boolean;
}

export interface CmpDomainStats {
  domain: string;
  isSite: boolean;
  label: string;
  sov: number | null;
  sovPrev: number | null;
  sovDelta: number | null;
  ranked: number;
  top3: number;
  top10: number;
  top20: number;
  avgPos: number | null;
  bestPos: number | null;
  snippets: number;
}

export interface CmpGapCompetitor { domain: string; pos: number; url: string }

export interface CmpGap {
  key: string;
  keyword: string;
  weight: number;
  weightSource: CmpWeightSource;
  score: number;
  sitePos: number | null;
  checkedTo: number;
  competitors: CmpGapCompetitor[];
  features: string[];
}

export interface CmpGapCluster { url: string; domain: string; keywords: string[]; score: number; bestPos: number }

export interface CmpH2HRow {
  key: string;
  keyword: string;
  weight: number;
  sitePos: number | null;
  compPos: number | null;
  siteUrl: string | null;
  compUrl: string | null;
  value: number;
}

export interface CmpHeadToHead {
  domain: string;
  both: number;
  wins: number;
  losses: number;
  winValue: number;
  lossValue: number;
  winList: CmpH2HRow[];
  lossList: CmpH2HRow[];
}

export interface CmpKeywordRow {
  key: string;
  keyword: string;
  weight: number;
  weightSource: CmpWeightSource;
  features: string[];
  aio: boolean;
  snippet: string | null;
  returned: number;
  pos: Record<string, number | null>;
  urls: Record<string, string | null>;
  top: string[];
}

export interface CmpDiscovered {
  domain: string;
  keywords: number;
  top3: number;
  top10: number;
  avgPos: number;
  sov: number | null;
  ignored: boolean;
  inSet: 'site' | 'competitor' | null;
  isSite: boolean;
  dismissed?: boolean;
}

export interface CmpRunInfo {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  trigger: 'browser' | 'cron';
  provider: string;
  providerLabel: string;
  market: CmpMarket;
  depth: number;
  aioDetection: boolean;
  sampleSize: number;
  sampleCounts: { manual: number; tracked: number; gsc: number } | null;
  weightMode: CmpWeightMode;
  credits: number;
  weights?: CmpWeights;
  previous: { id: string; date: string; market: CmpMarket; depth: number; sampleSimilarity: number | null } | null;
}

export interface CmpAnalysis {
  keywordsCounted: number;
  keywordsFailed: number;
  depth: number;
  sovPositions: number;
  overlapTop: number;
  curve: number[];
  aioFactor: number;
  aioCount: number;
  totalWeight: number;
  domains: CmpDomainStats[];
  overlap: { domains: string[]; matrix: { j: number | null; inter: number; union: number }[][] };
  gaps: CmpGap[];
  gapCount: number;
  gapClusters: CmpGapCluster[];
  headToHead: CmpHeadToHead[];
  features: {
    counts: Record<string, number>;
    snippetOwners: { domain: string; count: number; isSite: boolean; isCompetitor: boolean }[];
    snippetOpportunities: { keyword: string; sitePos: number; owner: string | null; weight: number }[];
  };
  keywords: CmpKeywordRow[];
  discovered: CmpDiscovered[];
  run: CmpRunInfo;
  ctrSource: CmpCtrSource;
}

export interface CmpHistoryEntry {
  id: string;
  date: string;
  keywords: number;
  market: CmpMarket;
  depth: number;
  sov: Record<string, number | null>;
  sampleSimilarity: number | null;
}

export interface CmpTech { name: string; category: string; evidence: string; version: string | null }

export interface CmpSitemapCount {
  pages: number;
  unique: number;
  filesRead: number;
  filesKnown: number;
  complete: boolean;
  found: 'robots.txt' | 'common location' | 'guess' | 'none';
  sitemaps: string[];
  notes: string[];
}

export interface CmpCruxMetrics {
  largest_contentful_paint?: number | null;
  interaction_to_next_paint?: number | null;
  cumulative_layout_shift?: number | null;
  first_contentful_paint?: number | null;
  experimental_time_to_first_byte?: number | null;
}

export interface CmpAuthorityValue { value: number | null; rank?: number | null; fetchedAt: string; target: string }

export interface CmpProfile {
  domain: string;
  fetchedAt?: string;
  origin?: string;
  home?: {
    url: string;
    status: number;
    https: boolean;
    redirects: string[];
    ms: number;
    bytes: number;
    title: string;
    description: string;
    lang: string;
    headings: string[];
    nav: string[];
    schemaTypes: string[];
    h1: string[];
    wordCount: number;
    internalLinks: number;
    externalLinks: number;
    hreflang: number;
    canonical: string;
    noindex: boolean;
    openGraph: boolean;
    images: number;
    imagesNoAlt: number;
  } | null;
  tech?: CmpTech[];
  sitemap?: CmpSitemapCount | null;
  crux?: { ok: boolean; formFactor: string; origin: string; metrics: CmpCruxMetrics | null; period: any; error: string } | null;
  authority?: { openPageRank?: CmpAuthorityValue; ahrefs?: CmpAuthorityValue };
  errors?: string[];
  facts?: CmpFacts;
}

/** Domain facts of a profile (POST facts/<domain>). Every part says whether it worked and where it came from. */
export interface CmpFacts {
  fetchedAt: string;
  host: string;
  domain: {
    fetchedAt: string;
    apex: string | null;
    registration: { ok: boolean; source: string; error: string | null; registeredAt: string | null; expiresAt: string | null; ageYears: number | null; daysToExpiry: number | null; registrar: string | null };
    archive: { ok: boolean; source: string; error: string | null; firstCapture: string | null };
    tls: { ok: boolean; source: string; error: string | null; valid: boolean | null; issuer: string | null; validTo: string | null; daysLeft: number | null };
    dns: { ok: boolean; source: string; error: string | null; ipv6: boolean | null; dnssec: boolean | null };
  };
  tranco: { ok: boolean; rank: number | null; date: string | null; best: number | null; change: number | null; days: number; error: string | null; source: string };
  wikidata: { ok: boolean; entity: { id: string; label?: string; description?: string; url?: string; officialWebsite?: string; sitelinksCount?: number; wikipedias?: string[]; matchedBy?: string } | null; error: string | null };
  /** null when Web Risk is not switched on in Settings > Integrations. */
  webrisk: { ok: boolean; safe: boolean | null; threats: string[]; error: string | null; source?: string } | null;
}

export interface CmpKeysPublic {
  openPageRank: { set: boolean; masked: string };
  ahrefs: { set: boolean; masked: string };
  updatedAt: string | null;
}

export interface CmpAiSummary { text: string; basis: string[]; model: string; generatedAt: string; by: string }

export interface CmpOverview {
  siteDomain: string;
  settings: CmpSettings;
  defaults: { ctr: number[]; ignore: string[]; aioFactor: number };
  curve: number[];
  serp: CmpSerpStatus;
  keys: CmpKeysPublic;
  googleKey: boolean;
  state: CmpRunState;
  runs: CmpRunIndexEntry[];
  analysis: CmpAnalysis | null;
  history: CmpHistoryEntry[];
  profiles: Record<string, CmpProfile>;
  ai: Record<string, CmpAiSummary>;
  canRun: boolean;
  canKeys: boolean;
  monthlyEstimate: { keywords: number; credits: number; basis: string };
  /** Added for research websites ("Any website"); older servers leave these out. */
  scope?: CmpScope;
  target?: CmpTargetInfo | null;
  integrations?: { volume: CmpVolumeSource; ads: boolean; webrisk: boolean };
  weights?: CmpWeights;
  limits?: CmpExtLimits | null;
  suggest?: { generatedAt: string | null; method: 'google_ads' | 'crawl' | null; count: number } | null;
  /** Competitor domain => when its keyword ideas were stored. */
  ideasCached?: Record<string, string>;
}

export interface CmpTargetInfo {
  id: string;
  url: string;
  domain: string;
  name: string;
  country: string;
  language: string;
  keywords: number;
  competitors: number;
  canEdit: boolean;
}

export interface CmpExtLimits { maxSample: number; maxRunning: number; dailyPerUser: number; usedToday: number; running: number }

export type CmpSuggestSource = 'saved' | 'ads' | 'title' | 'h1' | 'h2' | 'nav' | 'autocomplete';

export interface CmpSuggestCandidate {
  key: string;
  keyword: string;
  sources: CmpSuggestSource[];
  volume: number | null;
  from: string;
  recommended: boolean;
}

/** Keyword suggestions for a research website (GET/POST suggest). */
export interface CmpSuggest {
  generatedAt: string;
  method: 'google_ads' | 'crawl';
  methodLabel: string;
  volume: CmpVolumeSource;
  adsConnected: boolean;
  adsError: string | null;
  pages: { url: string; status: number; error: string; title: string }[];
  candidates: CmpSuggestCandidate[];
  notes: string[];
  sampleSize: number;
  cached?: boolean;
}

export interface CmpIdeaRow {
  keyword: string;
  volume: number | null;
  competition: string | null;
  competitionIndex: number | null;
  lowBid: number | null;
  highBid: number | null;
  inList: boolean;
  inRun: boolean;
  sitePos: number | null;
  compPos: number | null;
}

/** Google Ads keyword ideas for a competitor's domain (GET/POST ideas/<domain>). */
export interface CmpIdeas {
  domain: string;
  fetchedAt: string;
  ok: boolean;
  error: string | null;
  label: string;
  totalSize: number | null;
  rows: CmpIdeaRow[];
  market: { country: string; language: string };
  cached?: boolean;
}

export interface CmpPageFacts {
  url: string;
  requestedUrl?: string;
  error?: string;
  title: string;
  titleLength: number;
  description: string;
  descriptionLength: number;
  h1: string[];
  h2: string[];
  h3Count: number;
  wordCount: number;
  schemaTypes: string[];
  canonical: string;
  robots: string;
  noindex: boolean;
  lang: string;
  hreflang: number;
  internalLinks: number;
  externalLinks: number;
  images: number;
  imagesNoAlt: number;
  lists: number;
  tables: number;
  videos: number;
  questionHeadings: number;
  openGraph: boolean;
  modified: string | null;
  status?: number;
  ms?: number;
  bytes?: number;
  fetchedAt?: string;
  keyword: {
    inTitle: boolean;
    titleTokens: number | null;
    inH1: boolean;
    inH2: number;
    inDescription: boolean;
    inUrl: boolean;
    inFirst100: boolean;
    mentions: number;
  } | null;
}

export interface CmpPageCompare {
  keyword: string;
  sitePos: number | null;
  competitorPos: number | null;
  siteSource: 'chosen' | 'serp' | 'search_console' | 'target_url';
  site: CmpPageFacts | { error: string; url?: string };
  competitor: CmpPageFacts | { error: string; url?: string };
  serpDate: string | null;
}

export interface CmpSerpDetail {
  keyword: string;
  organic: [number, string, string][];
  features: string[];
  snippetUrl: string | null;
  paa: string[];
  related: string[];
  fetchedAt: string | null;
  error: string | null;
  market: CmpMarket;
  depth: number;
}

/** Data for the report builder's "Competitors" section (src/services/competitorsReport.ts). */
export interface CompetitorsReportData {
  runDate: string;
  previousRunDate: string | null;
  sampleSize: number;
  keywordsCounted: number;
  market: CmpMarket;
  provider: string;
  depth: number;
  ctrSource: CmpCtrSource;
  aioFactor: number;
  aioCount: number;
  /** Share of voice for the site and each competitor, 0..1, with the change in points (0..1) since the previous run. */
  shareOfVoice: { domain: string; label: string; isSite: boolean; sov: number | null; change: number | null; top3: number; top10: number; avgPosition: number | null; dr?: number | null }[];
  topGaps: { keyword: string; competitor: string; competitorPosition: number; sitePosition: number | null; competitorsInTop10: number; weight: number }[];
  gapCount: number;
  topWins: { keyword: string; sitePosition: number | null; competitor: string; competitorPosition: number | null; weight: number }[];
  featureOwnership: { features: { feature: string; label: string; keywords: number; share: number }[]; snippetOwners: { domain: string; count: number; isSite: boolean; isCompetitor: boolean }[] };
  /** Plain-language method note to print under the section. */
  methodNote: string;
  /** Added later: 'external' for a research website ("Any website"). */
  scope?: CmpScope;
  /** How keywords were weighted, e.g. "Third party: Google Ads (rounded)". */
  weightLabel?: string;
  weightMode?: 'volume' | 'gsc' | 'equal';
}
