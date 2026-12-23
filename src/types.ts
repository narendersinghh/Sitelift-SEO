import type { AuditReportData } from './types/audit';
import type { CompetitorsReportData } from './types/competitors';
import type { MarketReportData } from './types/market';
import type { ResearchTarget } from './types/targets';

export type WebsiteStatus = 'active' | 'paused' | 'archived' | 'deleted';

/** What the business is and who it serves. Filled by "Analyze with AI" on the project or by hand; reports use it. */
export interface BusinessProfile {
  summary: string;
  industry: string;
  businessModel: string;
  offerings: string[];
  targetAudience: string[];
  markets: string[];
  competitors: string[];
  usps: string[];
  goals: string[];
  marketInsights: string[];
  brandVoice: string;
  keyTopics: string[];
  source?: 'ai' | 'manual';
  analyzedAt?: string;
  updatedAt?: string;
}

export interface Website {
  id: string;
  name: string;
  domain: string;
  timezone: string;
  status: WebsiteStatus;
  brandTerms: string[];
  notes?: string;
  business?: BusinessProfile;
  createdAt: string;
  updatedAt: string;
  gaPropertyId?: string;
  gscSiteUrl?: string;
  // Overrides
  retentionDaysOverride?: number;
  trafficDeclineThreshold?: number; // % drop threshold, default 20
  /** URL scope for the analysis; defaults in services/pageScope.ts. */
  pageScope?: Partial<PageScopeSettings>;
  /** Main categories besides Page and Blog. */
  mainCategories?: string[];
  rankTrackingCadence?: 'monthly' | 'on_demand' | 'weekly';
  defaultCountry?: string;
  defaultLanguage?: string;
  defaultDevice?: 'desktop' | 'mobile';
  // Project Google Auth
  googleAuthSource?: 'global' | 'custom';
  customGoogleAccount?: {
    email: string;
    label?: string;
    connectedAt: string;
    status: 'connected' | 'disconnected';
    scopes?: string[];
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: string;
  };
  /** Set when this "website" is a research website ("Any website" scope, id ext-...), not a project. See docs/RESEARCH_TARGETS.md. */
  external?: ResearchTarget;
}

export interface GaConnection {
  id?: string;
  websiteId: string;
  status: 'connected' | 'paused' | 'error' | 'disconnected';
  propertyId: string;
  propertyName?: string;
  accountEmail?: string;
  connectedAccountEmail?: string;
  authSource?: 'global' | 'custom';
  accessTokenEncrypted?: string;
  refreshTokenEncrypted?: string;
  lastSyncAt?: string | null;
  lastSyncedAt?: string | null;
  lastSyncStatus?: 'success' | 'failed' | 'in_progress' | 'idle';
  lastError?: string;
  autoSyncEnabled?: boolean;
  syncFrequency?: 'daily' | 'hourly';
  /** Property the stored rows came from, and the first day they cover. */
  dataSource?: string;
  dataFrom?: string;
  createdAt?: string;
}

export interface GscConnection {
  id?: string;
  websiteId: string;
  status: 'connected' | 'paused' | 'error' | 'disconnected';
  siteUrl: string; // e.g., https://example.com/ or sc-domain:example.com
  propertyType?: 'url_prefix' | 'domain';
  accountEmail?: string;
  connectedAccountEmail?: string;
  authSource?: 'global' | 'custom';
  accessTokenEncrypted?: string;
  refreshTokenEncrypted?: string;
  lastSyncAt?: string | null;
  lastSyncedAt?: string | null;
  lastSyncStatus?: 'success' | 'failed' | 'in_progress' | 'idle';
  lastError?: string;
  autoSyncEnabled?: boolean;
  syncFrequency?: 'daily' | 'hourly';
  /** Property the stored rows came from, and the first day they cover. */
  dataSource?: string;
  dataFrom?: string;
  createdAt?: string;
}

export interface PageMetricDaily {
  id: string;
  websiteId: string;
  date: string; // YYYY-MM-DD
  pagePath: string; // /blog/seo-guide
  fullUrl: string;
  hostname: string;
  cleanPath: string;
  category: string;
  source: string; // google, direct, referral, etc.
  medium: string; // organic, cpc, referral, none
  channelGroup: string; // Organic Search, Direct, Referral, Social
  country: string;
  device: 'desktop' | 'mobile' | 'tablet';
  sessions: number;
  users: number;
  engagedSessions: number;
  engagementRate: number;
  conversions: number;
}

export interface GscQueryMetricDaily {
  id: string;
  websiteId: string;
  date: string;
  pageUrl: string;
  cleanPath: string;
  query: string;
  isBranded: boolean;
  category: string;
  country: string;
  device: 'desktop' | 'mobile' | 'tablet';
  clicks: number;
  impressions: number;
  ctr: number; // 0 to 1 or %
  position: number; // 1 to 100+
}

export type NavTab =
  | 'dashboard'
  | 'declining_pages'
  | 'optimization_pipeline'
  | 'all_pages'
  | 'keywords'
  | 'insights'
  | 'activities'
  | 'reports'
  | 'connections'
  | 'websites'
  | 'category_rules'
  | 'sync_logs'
  | 'deployment'
  | 'users'
  | 'settings'
  | 'code_package'
  | 'audit'
  | 'competitors'
  | 'market'
  | 'installer';

export type PageIndexStatus =
  | 'unknown'
  | 'indexed'
  | 'crawled_not_indexed'
  | 'discovered_not_indexed'
  | 'excluded_noindex'
  | 'duplicate_no_canonical'
  | 'not_found_404';

export interface SubmittedPageItem {
  id: string;
  websiteId: string;
  pageUrl: string;
  cleanPath: string;
  title: string;
  category: string;
  indexStatus: PageIndexStatus;
  indexStatusLabel: string;
  lastCrawledAt: string;
  sitemapSubmitted?: boolean;
  totalSessions: number;
  totalClicks: number;
  totalImpressions: number;
  avgPosition: number;
  ctr: number;
  isZeroTraffic: boolean;
  isZeroImpressions: boolean;
  isTopPerformer: boolean;
  topQueries: {
    query: string;
    clicks: number;
    impressions: number;
    ctr: number;
    position: number;
    isBranded?: boolean;
  }[];
  mobileUsability?: 'good' | 'needs_improvement' | 'poor';
  coreWebVitals?: 'good' | 'needs_improvement' | 'poor';
  diagnosisNote?: string;
}

export type KeywordPriority = 'low' | 'medium' | 'high' | 'critical';
export type KeywordIntent = 'informational' | 'commercial' | 'transactional' | 'navigational';
export type KeywordStatus = 'active' | 'paused' | 'archived';

export interface Keyword {
  id: string;
  websiteId: string;
  keyword: string;
  targetUrl: string;
  priority: KeywordPriority;
  category: string;
  intent: KeywordIntent;
  tags: string[];
  country: string;
  language: string;
  device: 'desktop' | 'mobile';
  status: KeywordStatus;
  isBranded: boolean;
  currentRank: number | null;
  previousRank: number | null;
  bestRank: number | null;
  rankedUrl?: string;
  serpFeatures?: string[];
  /** Where currentRank came from: a Search Console estimate or a live SERP check by a rank provider. */
  rankSource?: RankSource;
  /** What the rank covers, e.g. "India, Mobile" or "All countries and devices" (estimate fallback). */
  rankScope?: string;
  /** Monthly search volume from Settings > Integrations (Google Ads or Bing Webmaster). */
  volume?: KeywordVolume;
  lastTrackedAt: string | null;
  createdAt: string;
}

/** Stored search volume for a tracked keyword (see docs/INTEGRATIONS.md). */
export interface KeywordVolume {
  /** Average monthly searches; null when the source has no data. */
  value: number | null;
  source: 'google_ads' | 'bing';
  /** Full label, e.g. "Third party: Google Ads (rounded)". */
  label: string;
  competition?: string | null;
  competitionIndex?: number | null;
  lowTopOfPageBid?: number | null;
  highTopOfPageBid?: number | null;
  /** Last months, oldest first, "YYYY-MM". */
  monthly?: { month: string; searches: number | null }[];
  country: string;
  language: string;
  fetchedAt: string;
}

export type RankSource = 'estimate' | 'live';

export interface KeywordRankSnapshot {
  id: string;
  keywordId: string;
  websiteId: string;
  snapshotDate: string;
  keyword: string;
  rank: number | null; // null if > 100 or unranked
  previousRank: number | null;
  rankChange: number; // e.g. +3 (improved) or -5 (dropped)
  rankedUrl: string | null;
  country: string;
  language: string;
  device: 'desktop' | 'mobile';
  serpFeatures?: string[];
  source?: RankSource;
  scope?: string;
}

export type MatchType = 'contains' | 'starts_with' | 'ends_with' | 'regex' | 'exact' | 'glob' | 'query_param';

export interface CategoryRule {
  id: string;
  websiteId: string;
  name: string;
  targetType: 'url' | 'keyword' | 'query';
  matchType: MatchType;
  pattern: string;
  category: string;
  priority: number;
  isActive?: boolean;
  createdAt: string;
  /** URL rules: 'main' sets the main category (Page, Blog, ...), 'sub' the sub category. Older rules have none and count as 'sub'. */
  level?: 'main' | 'sub';
  /** Sub rules: only pages in this main category ('' or missing = any). */
  parent?: string;
  /** Include / exclude conditions. When set they replace matchType + pattern. */
  conditions?: RuleCondition[];
  /** Include conditions: true = all must match, otherwise any one. */
  matchAll?: boolean;
  /** Pages ticked by hand (normalised paths); they always belong to this category. */
  urls?: string[];
  /** Created from a quick-start preset. */
  preset?: string;
}

export interface RuleCondition {
  mode: 'include' | 'exclude';
  /** url = the page path (or full URL when the pattern starts with http), sitemap = the sitemap file that lists the page. */
  field: 'url' | 'sitemap';
  matchType: MatchType;
  pattern: string;
}

/** Which URLs count in the analysis (All Pages, Declining pages, reports). */
export interface PageScopeSettings {
  /** sitemap = only URLs listed in the sitemap (when it was read), all = every URL with data. */
  source: 'sitemap' | 'all';
  /** Skip checkout, cart, account, thank-you and donation / payment confirmation URLs. */
  conversion: boolean;
  /** Skip tag, category, author, date and paged archives, feeds and search results. */
  archives: boolean;
  /** Skip PDFs, images, documents and other files. */
  files: boolean;
  /** More URL patterns to skip (contains, or a regex between slashes). */
  exclude: string[];
  /** Detect Blog pages automatically (/blog/, /news/, post sitemaps) when no main rule matches. */
  autoBlog: boolean;
}

export type DecliningPriority = 'critical' | 'high' | 'medium' | 'low';
export type PriorityLevel = DecliningPriority;

export interface PageResearchBreakdown {
  brandClicks: number;
  prevBrandClicks: number;
  brandLoss: number;
  brandLossPct: number;
  brandImpressions: number;
  prevBrandImpressions: number;
  brandImpLoss: number;
  brandImpLossPct: number;
  brandCtr: number;
  prevBrandCtr: number;
  brandAvgPosition: number;
  prevBrandAvgPosition: number;
  brandQueriesCount: number;

  nonBrandClicks: number;
  prevNonBrandClicks: number;
  nonBrandLoss: number;
  nonBrandLossPct: number;
  nonBrandImpressions: number;
  prevNonBrandImpressions: number;
  nonBrandImpLoss: number;
  nonBrandImpLossPct: number;
  nonBrandCtr: number;
  prevNonBrandCtr: number;
  nonBrandAvgPosition: number;
  prevNonBrandAvgPosition: number;
  nonBrandQueriesCount: number;

  isBrandDeclining: boolean;
  isNonBrandDeclining: boolean;
  
  // CTR vs Impression vs Ranking Root Cause Diagnosis
  ctrStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved';
  impressionsStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved';
  rankingStatus: 'severe_drop' | 'mild_drop' | 'stable' | 'improved';
  primaryFactor: 'ctr_collapse' | 'impression_decay' | 'ranking_drop' | 'mixed_decay';
  primaryFactorLabel: string;
  factorExplanation: string;
  
  // SERP Features and Displacements
  serpFeatureShifts: string[];
  detectedCannibalization?: {
    conflictingUrl: string;
    sharedQuery: string;
    cannibalizedClicks: number;
  } | null;
  
  // Remediation Action Plan
  actionPlan: {
    title: string;
    category: string;
    priority: 'critical' | 'high' | 'medium';
    action: string;
  }[];
}

export interface KeywordResearchData {
  keyword: string;
  websiteId: string;
  currentRank: number | null;
  previousRank: number | null;
  rankChange: number;
  bestRank: number | null;
  isBranded: boolean;
  category: string;
  intent: string;
  targetUrl: string;
  
  // Traffic & SERP Metrics
  estimatedSearchVolume: number;
  estimatedClickLoss: number;
  currentEstimatedCtr: number;
  benchmarkExpectedCtr: number;
  isCtrDegraded: boolean;
  
  // Root Cause Diagnosis
  primaryDropReason: 'ai_overview_displacement' | 'competitor_leapfrog' | 'intent_drift' | 'content_staleness' | 'cannibalization' | 'technical_crawl' | 'brand_erosion';
  primaryDropReasonLabel: string;
  dropSeverity: 'critical' | 'high' | 'medium' | 'low';
  diagnosisNarrative: string;
  
  // SERP Layout & Competitors
  serpFeaturesPresent: string[];
  topCompetitorsDisplacing: {
    domain: string;
    url: string;
    rank: number;
    title: string;
    advantage: string;
  }[];
  
  // Cannibalization check
  cannibalizationDetected: boolean;
  cannibalizingUrl?: string;
  
  // 30-day Rank History
  rankHistory: { date: string; rank: number | null }[];
  
  // Recommended Fixes
  remediationSteps: {
    step: string;
    impact: string;
    effort: 'low' | 'medium' | 'high';
  }[];
}

export interface DecliningPageItem {
  pageUrl: string;
  cleanPath: string;
  pageCategory: string;
  mainCategory?: string;
  subCategory?: string;
  /** What fell: absoluteLoss / dropPercentage are in this metric (sessions when both fell). */
  lossMetric?: 'sessions' | 'clicks';
  /** Organic sessions and Search Console clicks both met the decline thresholds. */
  declinedBoth?: boolean;
  /** The compared windows: current from, current to, previous from, previous to (YYYY-MM-DD). */
  windows?: [string, string, string, string];
  currentSessions: number;
  previousSessions: number;
  sessionChange: number;
  absoluteLoss: number;
  dropPercentage: number;
  currentClicks: number;
  previousClicks: number;
  clickChange: number;
  currentImpressions: number;
  previousImpressions: number;
  currentCtr: number;
  previousCtr: number;
  currentAvgPosition: number;
  previousAvgPosition: number;
  conversionsLoss: number;
  priorityScore: number; // 0 - 100
  priorityLevel: DecliningPriority;
  suggestedAction: string;
  topLosingQueries: {
    query: string;
    previousClicks: number;
    currentClicks: number;
    clickLoss: number;
    previousPosition: number;
    currentPosition: number;
  }[];
  research?: PageResearchBreakdown;
  dateRangeLabel?: string;
  comparisonPeriodLabel?: string;
}

export type InsightType =
  | 'traffic_decline'
  | 'ranking_drop'
  | 'ctr_opportunity'
  | 'cannibalization'
  | 'content_decay'
  | 'rising_query'
  | 'keyword_win'
  | 'conversion_drop'
  | 'source_decline'
  | 'category_decline';

export type InsightSeverity = 'critical' | 'high' | 'medium' | 'info';

export interface Insight {
  id: string;
  websiteId: string;
  type: InsightType;
  severity: InsightSeverity;
  title: string;
  description: string;
  relatedPageUrl?: string;
  relatedKeyword?: string;
  metricContext: Record<string, any>;
  status: 'active' | 'resolved' | 'dismissed' | 'converted_to_activity';
  createdAt: string;
}

export type ActivityType =
  | 'content_refresh'
  | 'new_content'
  | 'title_meta_improvement'
  | 'internal_linking'
  | 'keyword_targeting'
  | 'cannibalization_fix'
  | 'ctr_optimization'
  | 'technical_review'
  | 'conversion_optimization'
  | 'link_building';

export type ActivityStatus =
  | 'suggested'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'ignored'
  | 'snoozed';

export type EffortLevel = 'low' | 'medium' | 'high';
export type ImpactLevel = 'low' | 'medium' | 'high' | 'critical';

export interface Activity {
  id: string;
  websiteId: string;
  title: string;
  description: string;
  type: ActivityType;
  priority: 'low' | 'medium' | 'high' | 'critical';
  effort: EffortLevel;
  impact: ImpactLevel;
  relatedPageUrl?: string;
  relatedKeyword?: string;
  month: string; // YYYY-MM
  status: ActivityStatus;
  assignedUser?: string;
  /** App user the task is assigned to; assignedUser keeps their name for display and exports. */
  assignedUserId?: string;
  dueDate?: string;
  notes?: string;
  plannedDate?: string;
  startedDate?: string;
  completedDate?: string;
  sourceInsightId?: string;
  createdAt: string;
}

export type OptimizationOutcome = 'positive_win' | 'measuring' | 'neutral' | 'negative_regression';

export interface OptimizationTimelineEvent {
  id: string;
  activityId: string;
  title: string;
  type: ActivityType;
  status: ActivityStatus;
  plannedDate: string;
  startedDate?: string;
  completedDate?: string;
  assignedUser?: string;
  assignedUserId?: string;
  effort?: EffortLevel;
  impact?: ImpactLevel;
  notes?: string;
}

export interface OptimizationMetricsComparison {
  baselineSessions: number;
  currentSessions: number;
  sessionsChange: number;
  sessionsChangePct: number;

  baselineClicks: number;
  currentClicks: number;
  clicksChange: number;
  clicksChangePct: number;

  baselineImpressions: number;
  currentImpressions: number;

  baselinePosition: number;
  currentPosition: number;
  positionChange: number; // e.g. -3.3 means rank improved from 7.4 to 4.1

  baselineCtr: number;
  currentCtr: number;
}

export interface OptimizationPipelineItem {
  id: string;
  websiteId: string;
  pageUrl: string;
  cleanPath: string;
  category: string; // Dynamically resolved by Category & Classification Rules
  stage: 'planned' | 'in_progress' | 'measuring' | 'completed';
  outcome: OptimizationOutcome;
  outcomeLabel: string;
  outcomeScore: number; // 0-100
  /** Finished work with data from before and after it (else before/after numbers mean nothing yet). */
  measured?: boolean;

  // Multi-activity tracking
  activitiesCount: number;
  completedActivitiesCount: number;
  inProgressActivitiesCount: number;
  plannedActivitiesCount: number;
  timeline: OptimizationTimelineEvent[];

  firstPlannedDate: string;
  lastActivityDate: string;
  lastCompletedDate?: string;

  // Before vs After Metrics
  metrics: OptimizationMetricsComparison;

  primaryKeyword?: string;
  notes?: string;
}

/* ------------------------------------------------------------------ */
/* Company / agency profile (Settings → Company). Used on every report. */
/* ------------------------------------------------------------------ */
/* ---------- Report branding and designs ---------- */

/** Fonts offered for reports (loaded from Google Fonts in exports; 'system' needs no download). */
export type ReportFont = 'inter' | 'inter-tight' | 'poppins' | 'montserrat' | 'roboto' | 'lato' | 'open-sans' | 'merriweather' | 'playfair' | 'source-serif' | 'system';

export interface ReportBranding {
  headingFont: ReportFont;
  bodyFont: ReportFont;
  primaryColor: string; // hex: headings, highlights, charts
  accentColor: string; // hex: secondary highlights, badges
  backgroundColor: string; // hex: page background
  surfaceColor: string; // hex: cards / table headers
  textColor: string; // hex: body text
  /** Logo for light backgrounds (http(s) URL or small data: URL). */
  logoUrl: string;
  /** Logo for dark backgrounds (cover bands, dark designs). Falls back to logoUrl. */
  logoDarkUrl?: string;
  /** Square icon / mark used in page headers and small spaces. Falls back to logoUrl. */
  logoIconUrl?: string;
}

/**
 * A report design (layout + styling tokens). Built-in designs live in src/components/reports/themes.ts;
 * the shape is plain data so more designs can be added later (for example generated by the built-in AI).
 */
export interface ReportDesign {
  id: string;
  name: string;
  description: string;
  /** Default branding colours/fonts for this design; a company profile or report can override them. */
  defaults: Omit<ReportBranding, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'>;
  coverLayout: 'band' | 'split' | 'full-bleed' | 'minimal' | 'centered';
  cardStyle: 'outline' | 'shadow' | 'filled' | 'flat';
  tableStyle: 'lines' | 'zebra' | 'boxed' | 'minimal';
  headingStyle: 'plain' | 'underline' | 'bar' | 'numbered' | 'caps';
  radius: number; // px
  density: 'compact' | 'comfortable' | 'spacious';
  dark?: boolean; // dark page background
  builtIn?: boolean;
  /** Custom designs: the built-in design it started from (used to draw reports if the custom design is deleted). */
  basedOn?: string;
  /** Custom designs: when it was created (ISO), to list them in a stable order. */
  createdAt?: string;
  /** Custom designs: theme, header / footer, logo size and text size saved with the design (applied when it is picked). */
  look?: ReportLook;
}

/** Page colour scheme of a report: 'mix' = cover, intro, highlight and closing pages dark, content pages light. */
export type ReportTheme = 'mix' | 'light' | 'dark';
/** Logo size on the cover, closing page and page header. */
export type ReportLogoSize = 's' | 'm' | 'l' | 'xl';
/**
 * Display settings of a report, separate from the design (see themes.resolveLook for defaults).
 * A missing theme draws the report as it looked before themes existed (light, or dark for a dark design).
 */
export interface ReportLook {
  theme?: ReportTheme;
  /** Running page header (logo, report title, period). Default true. */
  showHeader?: boolean;
  /** Page footer (agency, confidentiality line, page numbers in print). Default true. */
  showFooter?: boolean;
  /** Default 'm'. */
  logoSize?: ReportLogoSize;
  /** Base text size in percent (90 to 125, steps of 5). Default 100. */
  fontScale?: number;
}

export type ReportPdfOrientation = 'portrait' | 'landscape';

export interface ReportPdfOptions {
  orientation: ReportPdfOrientation;
  /** false = one continuous page without page breaks. */
  pageBreaks: boolean;
}

/** Items left out of a report at render time (the snapshot keeps everything). */
export interface ReportExclusions {
  /** KPI card keys from reportShared kpiCards, e.g. 'sessions', 'users', 'clicks', 'impressions', 'ctr', 'position', 'tasks'. */
  metrics: string[];
  /** Keyword texts (lower-case, trimmed). */
  keywords: string[];
  /** Page paths as shown in the report (e.g. '/blog/post/'). */
  pages: string[];
  /** Search query texts (lower-case, trimmed). */
  queries: string[];
}

export interface CompanyProfile {
  /** Stable id; profiles are kept in a list so several can be saved and picked per report. */
  id?: string;
  /** Short label shown in pickers, e.g. "Digital Nil (main)". Falls back to name. */
  label?: string;
  name: string;
  /** http(s) URL or a small data: URL (uploaded image, capped ~300 KB). */
  logoUrl: string;
  website: string;
  email: string;
  phone: string;
  address: string;
  /** Hex colour, default #101ec5. */
  brandColor: string;
  /** Footer / disclaimer printed at the bottom of every report. */
  footerText: string;
  /** Default "Prepared by" person. */
  preparedBy: string;
  /** Fonts, colours and logo variations used by reports prepared with this profile. */
  branding?: Partial<ReportBranding>;
  /** Default design for reports prepared with this profile. */
  defaultDesignId?: string;
}

/* ------------------------------------------------------------------ */
/* Monthly reports                                                     */
/* ------------------------------------------------------------------ */
export type ReportSectionId =
  | 'summary'
  | 'traffic'
  | 'topPages'
  | 'topQueries'
  | 'aiVisibility'
  | 'keywords'
  | 'declining'
  | 'work'
  | 'pipeline'
  | 'recommendations'
  | 'appendix'
  | 'market'
  /* research modules (data from the Site audit, Competitor analysis and Market analysis modules) */
  | 'site_audit'
  | 'competitors'
  | 'market_analysis';

export interface ReportConfig {
  /** Overrides the website name on the cover. */
  clientName?: string;
  /** Overrides the default introduction paragraph. */
  customIntro?: string;
  /** Overrides the company profile's default "Prepared by" name. */
  preparedBy?: string;
  sections: Record<ReportSectionId, boolean>;
  sectionOrder: ReportSectionId[];
  /** Team commentary written before exporting, per section. */
  notes: Partial<Record<ReportSectionId, string>>;
  /** Rows per table (top pages / queries / gainers…). */
  topLimit: number;
  /** Company profile used for the cover and branding (id from the saved profiles; default profile when missing). */
  companyProfileId?: string;
  /** Design id (see ReportDesign); 'classic' when missing. */
  designId?: string;
  /** Copy of a custom design kept with the report, so it still renders the same if that design is deleted. */
  designSnapshot?: ReportDesign;
  /** Use the project's business profile (AI rewrites, Business & market context section). Default true. */
  useBusiness?: boolean;
  /** Per-report branding overrides on top of the design defaults and the company profile. */
  branding?: Partial<ReportBranding>;
  /** Metrics, keywords, pages and queries left out of this report. */
  exclusions?: ReportExclusions;
  /** Default PDF layout for this report. */
  pdf?: ReportPdfOptions;
  /** Theme, header / footer, logo size and text size (see ReportLook). */
  look?: ReportLook;
  /** 'positive' leaves out negative points (see ReportPositiveOptions). Default 'standard'. */
  tone?: ReportTone;
  /** What 'positive' tone leaves out. Missing = all true. */
  positive?: ReportPositiveOptions;
  /**
   * Manual text and number edits made in the report builder, keyed by the renderer's edit keys
   * (the data-edit attribute on editable elements). The value replaces the rendered text.
   */
  edits?: Record<string, string>;
  /** Last instruction given to the built-in AI per section (shown again in the builder). */
  aiPrompts?: Partial<Record<ReportSectionId, string>>;
}

export type ReportTone = 'standard' | 'positive';

export interface ReportPositiveOptions {
  /** Leave out keyword losers, lost keywords and the declining pages section. */
  hideDeclines: boolean;
  /** Show no negative changes (red arrows / minus deltas) on KPI cards and tables. */
  hideNegativeChanges: boolean;
  /** Leave out summary highlights about drops. */
  hideNegativeHighlights: boolean;
}

/** One editable piece of text or number in a rendered report (for inline editing and the section AI). */
export interface ReportEditable {
  key: string;
  section: ReportSectionId | 'cover';
  /** Human label, e.g. "Sessions value" or "Highlight 2". */
  label: string;
  kind: 'text' | 'number';
  /** Text as rendered now (after edits). */
  text: string;
}

/** current / previous value; null = no data for that period. */
export interface ReportMetricPair {
  cur: number | null;
  prev: number | null;
}

export interface ReportTrendPoint {
  day: number; // day of month, 1-based
  date: string;
  sessions: number | null;
  clicks: number | null;
}

export interface ReportPageRow {
  path: string;
  category: string;
  sessions: number;
  prevSessions: number;
  clicks: number;
  prevClicks: number;
  impressions: number;
  position: number; // 0 = no data
  prevPosition: number;
}

export interface ReportQueryRow {
  query: string;
  isBranded: boolean;
  clicks: number;
  prevClicks: number;
  impressions: number;
  prevImpressions: number;
  ctr: number; // %
  position: number;
  prevPosition: number; // 0 = not seen last month
}

export interface ReportKeywordRow {
  keyword: string;
  rank: number | null; // null = not ranking (top 100) or not checked
  prevRank: number | null;
  checked: boolean; // a rank check exists for this month
  prevChecked: boolean; // a rank check exists for the previous month
  url?: string;
  category?: string;
  isBranded: boolean;
  /** Where the rank came from (Search Console estimate or live check) and the market it covers. */
  source?: RankSource;
  scope?: string;
}

export interface ReportActivityRow {
  title: string;
  type: string;
  typeLabel: string;
  status: string;
  priority: string;
  impact: string;
  date?: string;
  page?: string;
  keyword?: string;
  assignee?: string;
  carryOver?: boolean;
}

export interface ReportDecliningRow {
  path: string;
  category: string;
  sessions: number;
  prevSessions: number;
  loss: number;
  dropPct: number;
  clicks: number;
  prevClicks: number;
  priority: string;
  suggestedAction: string;
  actions: { title: string; status: string; date?: string }[];
}

export interface ReportPipelineRow {
  path: string;
  category: string;
  outcome: string;
  outcomeLabel: string;
  completedActivities: number;
  lastCompleted?: string;
  workDone: string[];
  before: { sessions: number; clicks: number; position: number; ctr: number };
  after: { sessions: number; clicks: number; position: number; ctr: number };
}

/** Clicks / impressions / CTR (%) of a search segment for one period. */
export interface ReportSearchTotals {
  clicks: number;
  impressions: number;
  ctr: number | null;
}

/** "AI & search visibility" section snapshot (from SearchExtras, frozen when the report is generated). */
export interface ReportAiVisibility {
  /** When the AI / extra search data was last synced (ISO), if known. */
  syncedAt?: string;
  /** Search Console Generative AI report (AI Overviews + AI Mode), imported by the user. */
  aiOverview: {
    /** none = nothing imported; date = daily rows limited to the report month; totals = import not split by date */
    status: 'none' | 'date' | 'totals';
    dimension?: string;
    fileName?: string;
    importedAt?: string;
    /** first / last date of a date import */
    coverFrom?: string;
    coverTo?: string;
    cur: ReportSearchTotals | null;
    prev: ReportSearchTotals | null;
    note: string;
  };
  /** GA4 sessions referred by AI assistants. */
  referrals: {
    status: 'ok' | 'none' | 'error';
    sessions: ReportMetricPair;
    engagedSessions: ReportMetricPair;
    keyEvents: ReportMetricPair;
    sources: { label: string; sessions: number; prevSessions: number; engagedSessions: number; keyEvents: number }[];
    pages: { path: string; sessions: number; prevSessions: number; keyEvents: number; topSource: string }[];
    note: string;
  };
  /** Search Console's own branded / non-branded classification. */
  branded: {
    status: 'ok' | 'ineligible' | 'none';
    branded: { clicks: number; prevClicks: number | null; impressions: number; prevImpressions: number | null };
    nonBranded: { clicks: number; prevClicks: number | null; impressions: number; prevImpressions: number | null };
    note: string;
  };
  /** Discover, News, Image, Video, Lens: only types with data. */
  searchTypes: { type: string; label: string; clicks: number; prevClicks: number | null; impressions: number; prevImpressions: number | null }[];
  searchTypesNote: string;
}

export interface ReportSnapshotData {
  period: {
    from: string;
    to: string;
    prevFrom: string;
    prevTo: string;
    label: string;
    prevLabel: string;
    isPartial: boolean;
  };
  dataStatus: {
    ga4Connected: boolean;
    gscConnected: boolean;
    ga4Rows: number;
    gscRows: number;
    prevGa4Rows: number;
    prevGscRows: number;
    /** where keyword ranks come from: month-dated rank checks, the latest check, or nothing */
    rankSource: 'snapshots' | 'latest' | 'none';
    brandTerms: string[];
  };
  kpis: {
    sessions: ReportMetricPair;
    organicSessions: ReportMetricPair;
    engagedSessions: ReportMetricPair;
    conversions: ReportMetricPair;
    clicks: ReportMetricPair;
    impressions: ReportMetricPair;
    ctr: ReportMetricPair; // %
    position: ReportMetricPair;
    top3: ReportMetricPair;
    top10: ReportMetricPair;
    trackedKeywords: number;
    completedTasks: number;
  };
  narrative: string[];
  /** Direction of each narrative item (same order); positive tone leaves out 'down' items. Missing in older reports. */
  narrativeTone?: ('up' | 'down' | 'neutral')[];
  aiSummary?: string;
  trend: { cur: ReportTrendPoint[]; prev: ReportTrendPoint[] };
  channels: { channel: string; sessions: number; prevSessions: number; sharePct: number }[];
  topPages: ReportPageRow[];
  topQueries: ReportQueryRow[];
  topNonBrandedQueries: ReportQueryRow[];
  topBrandedQueries: ReportQueryRow[];
  brandSplit: {
    branded: { clicks: number; prevClicks: number; impressions: number; prevImpressions: number };
    nonBranded: { clicks: number; prevClicks: number; impressions: number; prevImpressions: number };
  } | null;
  keywords: {
    tracked: number;
    checked: number;
    buckets: { key: string; label: string; count: number; prevCount: number | null }[];
    improved: number;
    declined: number;
    newlyRanking: number;
    lost: number;
    gainers: ReportKeywordRow[];
    losers: ReportKeywordRow[];
    all: ReportKeywordRow[];
  };
  declining: ReportDecliningRow[];
  work: {
    completed: ReportActivityRow[];
    inProgress: ReportActivityRow[];
    nextMonth: ReportActivityRow[];
  };
  pipelineWins: ReportPipelineRow[];
  recommendations: string[];
  /** Missing in reports generated before the section existed. */
  aiVisibility?: ReportAiVisibility;
  /** The project's business profile as it was when the data was built (Business & market context section); missing when none was set. */
  business?: ReportBusinessSnapshot;
  /**
   * Research module data as it was when the data was built (getAuditReportData, getCompetitorsReportData,
   * getMarketReportData). Missing when the module was off, had no data, or the report is older than these sections.
   */
  siteAudit?: AuditReportData;
  competitors?: ReportCompetitorsData;
  marketAnalysis?: MarketReportData;
  /** Next steps from the research data; the Recommendations section lists each one while its section is shown. */
  researchRecs?: { section: ReportSectionId; text: string }[];
}

/** Competitors report data; share-of-voice rows may carry an Ahrefs Domain Rating when the module provides one. */
export type ReportCompetitorsData = Omit<CompetitorsReportData, 'shareOfVoice'> & {
  shareOfVoice: (CompetitorsReportData['shareOfVoice'][number] & { dr?: number | null })[];
};

/** Snapshot of a project's business profile kept in a report, so later profile edits do not change old reports. */
export interface ReportBusinessSnapshot {
  summary: string;
  industry: string;
  businessModel: string;
  offerings: string[];
  targetAudience: string[];
  markets: string[];
  competitors: string[];
  usps: string[];
  goals: string[];
  marketInsights: string[];
  /** When the snapshot was taken (ISO). */
  takenAt: string;
}

export interface MonthlyReport {
  id: string;
  websiteId: string;
  month: string; // e.g. "2026-07"
  title: string;
  createdAt: string; // generated at (ISO)
  /** 2 = current format. Older stored reports have no version and must be regenerated. */
  version: 2;
  config: ReportConfig;
  snapshotData: ReportSnapshotData;
}

export interface AiSettings {
  enabled: boolean;
  provider: 'gemini' | 'openai' | 'anthropic' | 'openrouter' | 'custom';
  apiKey: string;
  model: string;
  customEndpoint?: string;
  temperature?: number;
}

export interface GlobalSettings {
  appName: string;
  timezone: string;
  dateFormat: string;
  defaultReportDay: number; // day of month (e.g. 1st)
  googleAuthMethod?: 'oauth_click' | 'oauth_manual' | 'service_account';
  googleClientId: string;
  googleClientSecret: string;
  googleConnectedAccount?: {
    email: string;
    connectedAt: string;
    status: 'connected' | 'disconnected';
    scopes?: string[];
    accessToken?: string;
    refreshToken?: string;
    tokenExpiresAt?: string;
  };
  googleServiceAccountJson?: string;
  googleServiceAccountEmail?: string;
  /** Google Cloud API key for PageSpeed Insights and the Chrome UX Report API. */
  googleApiKey?: string;
  serpProvider?: 'built_in' | 'brightdata' | 'serper' | 'serpapi' | 'dataforseo' | 'custom';
  serpApiKey?: string;
  serpApiEndpoint?: string;
  serpCustomHeaders?: string;
  brightDataApiToken: string;
  brightDataZone: string;
  brightDataDepthLimit: number; // default 100
  defaultRetentionDaysDailyMetrics: number; // e.g. 365
  defaultRetentionDaysGscQueries: number; // e.g. 180
  defaultRetentionDaysRankSnapshots: number; // e.g. 730
  defaultRetentionDaysSyncLogs: number; // e.g. 60
  storeRawApiResponses: boolean;
  cronSecretToken: string;
  autoCronEnabled?: boolean;
  lastAutomatedCronRun?: string;
  emailNotifications: boolean;
  notificationEmail: string;
  aiSettings?: AiSettings;
  /** GA4 default channel groups counted as SEO (organic) sessions. Missing = DEFAULT_SEO_CHANNELS. */
  seoChannels?: string[];
  /** Feature modules switched on or off in Settings > Modules (missing = on). */
  modules?: Partial<Record<string, boolean>>;
}

export type SerpProvider = 'built_in' | 'brightdata' | 'serper' | 'serpapi' | 'dataforseo' | 'custom';

export type AppSettings = GlobalSettings;

export interface SyncJob {
  id: string;
  websiteId: string;
  jobType: 'ga4_daily_sync' | 'gsc_daily_sync' | 'brightdata_rank_check' | 'serp_rank_check' | 'monthly_activity_gen' | 'monthly_report_gen' | 'data_cleanup';
  status: 'pending' | 'running' | 'completed' | 'failed' | 'skipped';
  startedAt: string;
  endedAt?: string;
  lastSyncedDate?: string;
  attempts: number;
  recordsProcessed: number;
  errorMessage?: string;
}

export interface InstallerState {
  isInstalled: boolean;
  installedAt?: string;
  phpVersion: string;
  requirements: {
    phpVersionOk: boolean;
    pdoMysql: boolean;
    curl: boolean;
    openssl: boolean;
    mbstring: boolean;
    json: boolean;
    writableFolders: boolean;
  };
  dbConfig: {
    host: string;
    port: string;
    database: string;
    username: string;
    password: string;
    tablePrefix: string;
  };
  adminUser: {
    email: string;
    name: string;
    password?: string;
  };
  appKey: string;
  cronToken: string;
}

export interface ReleaseSnapshot {
  id: string;
  version: string;
  releaseTag: string;
  commitHash: string;
  createdAt: string;
  notes: string;
  type: 'auto_backup' | 'manual_snapshot' | 'release_archive';
  fileCount: number;
  archiveSize: string;
  schemaVersion: string;
  isCurrent: boolean;
  canRollback: boolean;
}

export interface GitHubReleaseInfo {
  tag_name: string;
  name: string;
  published_at: string;
  body: string;
  html_url: string;
  prerelease: boolean;
  zipball_url: string;
  tarball_url: string;
  assets?: {
    name: string;
    browser_download_url: string;
    size: number;
  }[];
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  permissions?: string[];
  loggedInAt?: string;
  expiresAt?: string | null;
  keepLoggedIn?: boolean;
  csrfToken?: string;
  createdAt?: string;
}

export interface AppVersionState {
  currentVersion: string;
  currentCommit: string;
  lastCheckedAt: string;
  githubRepo: string;
  releaseChannel: 'stable' | 'beta';
  latestAvailableRelease: GitHubReleaseInfo | null;
  snapshots: ReleaseSnapshot[];
}

/** Access level (see services/permissions.ts). Accounts from older versions are 'admin'. */
export type UserRole = 'admin' | 'manager' | 'editor' | 'viewer' | 'custom';
export type UserStatus = 'active' | 'inactive';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  /** For role 'custom': what the user may change (projects, reports, settings, connections, keywords, sync, logs). */
  permissions?: string[];
  status: UserStatus;
  avatarUrl?: string;
  title?: string;
  phone?: string;
  assignedWebsiteIds: string[]; // ['all'] or array of specific website IDs
  lastLoginAt?: string | null;
  createdAt: string;
}


/* ---------- AI & search visibility (extra Google data) ---------- */

/** One GA4 row of traffic referred by an AI assistant (ChatGPT, Gemini, Perplexity, Copilot, Claude…). */
export interface AiReferralRow {
  date: string; // YYYY-MM-DD
  source: string; // sessionSource, e.g. chatgpt.com
  landingPage: string; // path
  sessions: number;
  engagedSessions: number;
  keyEvents: number;
}

/** Daily Search Console totals for one search type or segment. */
export interface SearchDaily {
  date: string;
  clicks: number;
  impressions: number;
  position?: number; // impression-weighted average when available
}

export type ExtraSearchType = 'discover' | 'googleNews' | 'news' | 'image' | 'video' | 'webMultimodal';

/** A row of Search Console's "Generative AI" (AI Overviews + AI Mode) report, imported from its CSV/XLSX export. */
export interface GscAiImportRow {
  key: string; // the value of the exported dimension (a date, page URL, country or device)
  clicks: number;
  impressions: number;
  ctr: number; // percent, 0-100
}

/** Breakdowns in Search Console's Generative AI export (one CSV per dimension: Dates, Pages, Queries, Countries, Devices, Search appearance). */
export type GscAiDimension = 'date' | 'page' | 'country' | 'device' | 'query' | 'appearance' | 'other';

/** One imported dimension of the Generative AI report (one CSV file of the export). */
export interface GscAiImport {
  importedAt: string;
  fileName: string;
  dimension: GscAiDimension;
  /** Rows, dates oldest first, other dimensions by clicks (capped at 5000). */
  rows: GscAiImportRow[];
  /** Data rows in the file before the cap, when more than were kept. */
  totalRows?: number;
}

/** The Filters file of the export: the filters and date range that were applied in Search Console. */
export interface GscAiImportFilters {
  fileName: string;
  /** Filter name and value as written in the file, e.g. { name: 'Date', value: 'Last 3 months' }. */
  items: { name: string; value: string }[];
  /** Date range when the file names exact dates (YYYY-MM-DD). */
  from?: string;
  to?: string;
  /** Date filter as written (e.g. "Last 3 months"). */
  dateLabel?: string;
}

export interface SearchExtras {
  websiteId: string;
  /** Properties the stored history came from. */
  gscSource?: string;
  gaSource?: string;
  syncedAt?: string;
  startDate?: string;
  endDate?: string;
  /** GA4: AI assistant referrals (built-in "AI Assistant" channel or known AI referrer domains). */
  aiReferrals?: AiReferralRow[];
  aiReferralsError?: string;
  /** Search Console: daily totals per extra search type (web is the main sync). */
  searchTypes?: Partial<Record<ExtraSearchType, SearchDaily[]>>;
  searchTypesError?: string;
  /** Search Console's own branded / non-branded classification (brandedClassification). */
  branded?: { eligible: boolean; branded: SearchDaily[]; nonBranded: SearchDaily[] };
  brandedError?: string;
  /** Search Console Generative AI report (AI Overviews + AI Mode), imported by the user from the Search Console UI. */
  aiOverview?: GscAiImport;
  /**
   * The other dimensions of the same import (aiOverview holds the date series when the upload had one,
   * otherwise the first dimension). Missing on data imported before multi-file imports existed.
   */
  aiOverviewDims?: Partial<Record<GscAiDimension, GscAiImport>>;
  /** Filters file of the same import (filters and date range applied in Search Console), when it was uploaded. */
  aiOverviewFilters?: GscAiImportFilters;
  /** Search Console rows for the tracked keywords split by country, device and page (28 days), for rank estimates. */
  rankSegments?: { startDate: string; endDate: string; fetchedAt: string; rows: RankSegmentRow[] };
  rankSegmentsError?: string;
  /** Search Console web totals per day (property level, includes anonymised queries): matches the Search Console UI. */
  webDaily?: SearchDaily[];
  webDailyError?: string;
  /** GA4 totals per day and default channel group (no page split): matches the GA4 UI. */
  channelDaily?: ChannelDailyRow[];
  channelDailyError?: string;
  /** Search Console clicks per page and day (the Pages report numbers), the last synced window only. */
  pageDaily?: { from: string; to: string; rows: PageDailyRow[] };
  pageDailyError?: string;
}

/** [date, path (no host / query / trailing slash), clicks, impressions, position | null] */
export type PageDailyRow = [string, string, number, number, number | null];

export interface ChannelDailyRow {
  date: string;
  channel: string;
  sessions: number;
  users: number;
  engagedSessions: number;
  keyEvents: number;
}

/** [query, country (ISO alpha-3, lower case), device (MOBILE | DESKTOP | TABLET), page, clicks, impressions, position] */
export type RankSegmentRow = [string, string, string, string, number, number, number];
