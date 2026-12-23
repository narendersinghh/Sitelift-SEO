// Site audit module: shapes returned by /api/audit/<siteId>/...

export type AuditSeverity = 'error' | 'warning' | 'notice';
export type AuditCategoryId =
  | 'crawl' | 'redirects' | 'indexing' | 'sitemaps' | 'onpage' | 'content' | 'links'
  | 'international' | 'structured' | 'security' | 'performance' | 'images' | 'mobile';
export type AuditIssueStatus = 'new' | 'persisting';
export type AuditSchedule = 'off' | 'weekly' | 'monthly';
export type CwvRating = 'good' | 'ni' | 'poor' | null;

export interface AuditSettings {
  maxPages: number;
  maxDepth: number;
  include: string[];
  exclude: string[];
  crawlDelay: number;
  respectRobots: boolean;
  concurrency: number;
  psiLimit: number;
  inspectLimit: number;
  schedule: AuditSchedule;
  /** Check historic URLs from the Wayback Machine (Lost URLs). Default true. */
  lostUrls?: boolean;
  /** Links to other websites checked per audit (0 = off, max 1000). */
  extLimit: number;
  /** Values to read from every page (CSS selector or XPath). */
  extract: AuditExtractRule[];
  /** Issues left out of the results. */
  hidden: AuditHiddenRule[];
}

export interface AuditExtractRule {
  name: string;
  sel: string;
  get: 'text' | 'attr' | 'html';
  attr: string;
}
/** issue '' = every issue; url '' = everywhere, else a full URL or a pattern such as /tag/*. */
export interface AuditHiddenRule {
  issue: string;
  url: string;
}
/** 'site' = the whole website, 'sitemap' = only the pages in its sitemap(s), 'list' = only a pasted list of URLs. */
export type AuditMode = 'site' | 'sitemap' | 'list';

export interface AuditRunListItem {
  id: string;
  status: 'running' | 'done' | 'failed' | 'cancelled';
  trigger: 'manual' | 'schedule' | string;
  startedAt: string;
  finishedAt?: string | null;
  score?: number | null;
  pages?: number;
  errors?: number;
  warnings?: number;
  notices?: number;
  partial?: boolean;
  error?: string | null;
  label?: string;
  mode?: AuditMode;
  listKey?: string;
  startedBy?: string;
}

export interface AuditRunProgress {
  mode?: AuditMode;
  label?: string;
  id: string;
  status: 'running' | 'failed' | 'cancelled' | string;
  phase: string;
  phaseLabel: string;
  progress: number;
  startedAt: string;
  updatedAt: string | null;
  finishedAt: string | null;
  trigger: string;
  startedBy: string;
  pausedUntil: number | null;
  note: string | null;
  error: string | null;
  partial: boolean;
  stopping: boolean;
  counts: {
    fetched: number; queued: number; known: number; sitemapUrls: number; sitemapFiles: number; maxPages: number;
    extDone?: number; extTotal?: number; psiDone: number; psiTotal: number; inspectDone: number; inspectLeft: number;
  };
  home: string | null;
}

export interface AuditCategorySummary {
  id: AuditCategoryId;
  label: string;
  error: number;
  warning: number;
  notice: number;
  issues: number;
  score: number;
}

export interface AuditTopIssue {
  id: string;
  title: string;
  sev: AuditSeverity;
  cat: AuditCategoryId;
  count: number;
  /** null: nothing to compare with (first audit, or a check the previous audit did not have). */
  status: AuditIssueStatus | null;
  prevCount: number;
}

export interface AuditFixedIssue {
  id: string;
  sev: AuditSeverity;
  cat: AuditCategoryId;
  title: string;
  prevCount: number;
}

export interface AuditCompare {
  newTypes: number;
  fixedTypes: number;
  persistingTypes: number;
  newInstances: number;
  fixedInstances: number;
}

export interface AuditOriginCwv {
  lcpMs: number | null;
  inpMs: number | null;
  cls: number | null;
  fcpMs: number | null;
  ttfbMs: number | null;
  lcpRating: CwvRating;
  inpRating: CwvRating;
  clsRating: CwvRating;
  /** LCP and CLS good, INP good or not measured. */
  passed: boolean;
}

export interface AuditCwvSummary {
  origin: { phone: AuditOriginCwv | null; desktop: AuditOriginCwv | null; phoneError?: string | null; desktopError?: string | null };
  psiMobile: number | null;
  psiDesktop: number | null;
  psiUrls: number;
}

export interface AuditIndexingSummary {
  inspected: number;
  indexed?: number;
  notIndexed?: number;
  errors?: number;
  canonicalMismatch?: number;
  richIssues?: number;
  coverage?: { state: string; count: number }[];
  skipped: 'not_connected' | 'off' | null | string;
  error: string | null;
}

export interface AuditRobotsInfo {
  origin: string;
  status: number;
  mode: 'rules' | 'allow_all' | 'disallow_all';
  group: string | null;
  googleGroup: string | null;
  rules: number;
  delay: number | null;
  sitemaps: string[];
  error: string;
}

export interface AuditSitemapInfo {
  url: string;
  source: string;
  kind: 'index' | 'urlset' | string;
  status: number;
  urls: number;
  sitemaps: number;
  gz: boolean;
  errors: string[];
  /** Problems that do not stop the sitemap from being read (a declared sitemap URL that redirects). */
  warnings?: string[];
  /** Final URL after redirects. */
  final?: string | null;
  bytes: number;
}

export interface AuditVariantInfo {
  url: string;
  status: number;
  final: string;
  hops: number;
  codes: number[];
  temp: boolean;
  error: string;
  hsts: boolean;
}

export interface AuditSummary {
  runId: string;
  siteId: string;
  startedAt: string;
  finishedAt: string;
  trigger: string;
  partial: boolean;
  home: string;
  https: boolean;
  score: number;
  scoreDetail: { score: number; avgPenalty: number; sitePoints: number; pagesWithPenalty: number };
  prevScore: number | null;
  prevRunId: string | null;
  prevFinishedAt: string | null;
  pages: number;
  counts: Record<AuditSeverity, number>;
  types: Record<AuditSeverity, number>;
  categories: AuditCategorySummary[];
  top: AuditTopIssue[];
  compare: AuditCompare | null;
  fixed: AuditFixedIssue[];
  stats: {
    records: number;
    known: number;
    status: Record<'2xx' | '3xx' | '4xx' | '5xx' | 'blocked' | 'failed', number>;
    indexable: number;
    depth: number[];
    sitemapUrls: number;
    sitemapNotChecked: number;
    sitemapFiles: number;
    hreflangPages: number;
    hreflangUnchecked: number;
    images: { checked: number; broken: number; large: number };
    gscPages: number;
    avgTtfb: number | null;
  };
  crawl: { fetched: number; limitHit: boolean; notCrawled: number; abort: string | null; delay: number; slow: boolean };
  robots: AuditRobotsInfo[];
  sitemaps: AuditSitemapInfo[];
  variants: AuditVariantInfo[];
  probe404: { url: string; status: number; final: string } | null;
  gsc: { connected: boolean; property?: string; pages?: number; error?: string };
  cwv: AuditCwvSummary | null;
  speed: { sample: number; done: number; skipped: 'no_key' | 'off' | null | string; error: string | null } | null;
  indexing: AuditIndexingSummary | null;
  notes: string[];
  settings: AuditSettings;
  /** The audit was of a research website ("Any website"), not a project. */
  external?: boolean;
  label?: string;
  mode?: AuditMode;
  listCount?: number | null;
  listKey?: string;
  /** Sitemap audit: the one sitemap that was named, '' when the website's sitemaps were found by the audit. */
  sitemapUrl?: string;
  /** Version of the checks; missing in audits made before links and content were stored. */
  checks?: number;
  js?: AuditJsInfo | null;
  links?: AuditLinksSummary | null;
  /** Homepage screenshots there are for this audit. */
  shots?: ('mobile' | 'desktop')[];
  /** A copy of the homepage is kept, to show in the device frames where a screenshot is missing. */
  page?: boolean;
  /** Findings left out by the "hidden issues" rules. */
  hidden?: number;
  /** Lost URLs check (Wayback Machine). Missing in audits made before the check existed. */
  lost?: AuditLostSummary;
  /** Compact domain health facts; full data at GET /api/audit/<id>/domain. */
  domainHealth?: AuditDomainHealthSummary | null;
}

/** Pages whose content is added by JavaScript, so the crawler could not read it. */
export interface AuditJsInfo {
  pages: number;
  of: number;
  fw: string | null;
  home: boolean;
  samples: string[];
}

export interface AuditLinksSummary {
  internal: number;
  external: number;
  extUrls: number;
  extTotal: number;
  extChecked: number;
  extBroken: number;
  extUnverified: number;
  intBroken: number;
  intRedirect: number;
  nofollow: number;
  cut: boolean;
}

export type AuditLinkState = 'ok' | 'redirect' | 'broken' | 'blocked' | 'unchecked' | 'unverified';
export interface AuditLinkRow {
  url: string;
  text: string;
  /** 0 content, 1 menu or header, 2 footer, 3 sidebar. */
  pos: 0 | 1 | 2 | 3;
  nofollow: boolean;
  image: boolean;
  empty: boolean;
  pages: number;
  from: { id: number; url: string }[];
  status: number | null;
  state: AuditLinkState;
  internal: boolean;
}
export interface AuditLinksQuery {
  type?: 'internal' | 'external' | '';
  q?: string;
  pos?: string;
  state?: AuditLinkState | 'nofollow' | 'empty' | 'image' | '';
  host?: string;
  sort?: 'pages' | 'url' | 'text' | 'status';
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
  run?: string;
}
export interface AuditLinksResponse {
  total: number;
  rows: AuditLinkRow[];
  /** true: this audit has no link data (older audit). */
  missing?: boolean;
  summary: AuditLinksSummary | null;
  domains: { host: string; pages: number; urls: number; follow: boolean }[];
}

export interface AuditTrustItem {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
  url: string | null;
  tip: string;
}
/** [phrase, uses, pages, in titles, in H1s, in link texts] */
export type AuditPhrase = [string, number, number, number, number, number];
export interface AuditContentResponse {
  ready: boolean;
  js: AuditJsInfo | null;
  trackers: { name: string; pages: number }[];
  trust: AuditTrustItem[];
  phrases: { pages: number; n: Record<string, AuditPhrase[]> } | null;
  extract: { rules: { name: string; sel: string }[]; total: number; rows: [number, string, string[][]][] } | null;
}

export interface AuditFolderRow {
  path: string;
  depth: number;
  pages: number;
  indexable: number;
  e: number;
  w: number;
  ls: number;
  clicks: number | null;
  kids: number;
}

export type AuditChangeKind = 'added' | 'removed' | 'status' | 'indexable' | 'title' | 'desc' | 'h1' | 'canonical' | 'words' | 'new_issue' | 'fixed_issue';
export interface AuditCompareSide {
  id: string;
  finishedAt: string;
  label: string;
  mode: AuditMode;
  score: number;
  pages: number;
  indexable: number | null;
  errors: number;
  warnings: number;
  notices: number;
  avgTtfb: number | null;
  psiMobile: number | null;
  extBroken: number | null;
}
export interface AuditCompareIssue {
  id: string;
  title: string;
  sev: AuditSeverity;
  cat: AuditCategoryId;
  info: boolean;
  /** null: the older audit did not have this check. */
  a: number | null;
  b: number | null;
  new: number;
  fixed: number;
  state: 'new' | 'fixed' | 'worse' | 'better' | 'moved' | 'same' | 'unknown';
}
export interface AuditCompareResponse {
  a: AuditCompareSide;
  b: AuditCompareSide;
  counts: Record<AuditChangeKind, number>;
  issues: AuditCompareIssue[];
  categories: { id: AuditCategoryId; label: string; a: number | null; b: number }[];
  notes: string[];
  total: number;
  rows: { kind: AuditChangeKind; url: string; from: string | number | null; to: string | number | null; pageId: number | null; issue?: string }[];
}

export interface AuditExportOptions {
  issues: { id: string; title: string; sev: AuditSeverity; cat: AuditCategoryId; info: boolean; count: number }[];
  tables: { id: string; label: string }[];
  /** false: the server cannot make ZIP and Excel files (PHP zip extension missing). */
  zip: boolean;
}

export interface AuditExtractTest {
  url: string;
  rules: AuditExtractRule[];
  values: string[][];
  js: { why: string; fw: string | null } | null;
}

export interface AuditLostSummary {
  /** Historic URLs read from the archive. */
  archived: number;
  /** Of those, not crawled in this audit (could be lost). */
  candidates: number;
  /** Checked live (at most 200). */
  checked: number;
  /** Lost: 404/410 or unreachable without a redirect. */
  found: number;
  /** URLs left out because the website kept asking the crawler to slow down. */
  cut?: number;
  skipped: 'off' | 'unavailable' | 'stopped' | 'list' | 'sitemap' | null;
  error: string | null;
  source: string | null;
  fetchedAt: string | null;
  /** The Wayback Machine did not answer: the check can be retried on its own (POST lost/retry). */
  retryable?: boolean;
  /** The check was retried on its own after the audit. */
  retried?: boolean;
}

export interface AuditLostRetryResponse {
  /** Another step of this website (an audit or a retry) is working right now: try again shortly. */
  busy: boolean;
  /** false while archived URLs are still being checked: call again. */
  done: boolean;
  /** The website asked for a pause: call again after this time (Unix seconds). */
  waitUntil?: number | null;
  note?: string | null;
  lost?: AuditLostSummary;
}

export interface AuditDomainHealthSummary {
  tlsDaysLeft: number | null;
  tlsIssuer: string | null;
  domainExpiresAt: string | null;
  registeredAt: string | null;
  dnssec: boolean | null;
  ipv6: boolean | null;
  spf: boolean | null;
  dmarc: boolean | null;
}

/** One part of the domain facts (public/api/lib/domaininfo.php domain_facts). ok = false: show "n/a" with the error. */
export interface DomainFactPart {
  ok: boolean;
  source: string;
  fetchedAt: string;
  error: string;
}

export interface DomainFacts {
  host: string;
  apex: string;
  fetchedAt: string;
  cached?: boolean;
  registration?: DomainFactPart & {
    registeredAt?: string | null;
    expiresAt?: string | null;
    updatedAt?: string | null;
    ageYears?: number | null;
    daysToExpiry?: number | null;
    registrar?: string | null;
    status?: string[];
    nameservers?: string[];
  };
  dns?: DomainFactPart & {
    a?: string[];
    aaaa?: string[] | null;
    ipv6?: boolean | null;
    caa?: string[] | null;
    mx?: string[] | null;
    spf?: { found: boolean; record: string | null; count: number; lookups: number | null; all: string | null } | null;
    dmarc?: { found: boolean; record: string | null; policy: string | null } | null;
    dnssec?: boolean;
    partialErrors?: string[];
  };
  tls?: DomainFactPart & {
    valid?: boolean;
    verifyError?: string;
    issuer?: string | null;
    subject?: string | null;
    names?: string[];
    hostMatch?: boolean;
    validFrom?: string | null;
    validTo?: string | null;
    daysLeft?: number | null;
    expired?: boolean;
  };
  headers?: DomainFactPart & {
    url?: string;
    status?: number;
    https?: boolean;
    server?: string | null;
    checks?: { id: string; label: string; ok: boolean | null; present: boolean; value: string | null; note: string; optional?: boolean }[];
  };
  archive?: DomainFactPart & { firstCapture?: string | null };
}

export interface AuditDomainResponse {
  data: DomainFacts | null;
  lost: AuditLostSummary | null;
  external: boolean;
}

export interface AuditLostRow {
  url: string;
  status: number;
  error: string;
  final: string | null;
  archived: string | null;
  suggest: string | null;
}

/** One website in the list of audit reports. */
export interface AuditReportSite {
  id: string;
  /** A research website, not a project. */
  external: boolean;
  name: string;
  domain: string;
  /** Finished audits, newest first. */
  runs: AuditRunListItem[];
  latestId: string | null;
  /** The running audit, if any. */
  run: AuditRunProgress | null;
}
export interface AuditReportList {
  sites: AuditReportSite[];
  canRun: boolean;
}

export interface AuditStatus {
  /** A research website ("Any website"): no schedule, no URL Inspection, start limits apply. */
  external?: boolean;
  externalLimits?: { maxRunning: number; dailyPerUser: number; usedToday: number } | null;
  settings: AuditSettings;
  canRun: boolean;
  hasApiKey: boolean;
  gsc: { connected: boolean; property: string | null };
  run: AuditRunProgress | null;
  latest: AuditSummary | null;
  runs: AuditRunListItem[];
  nextDue: string | null;
  domain: string;
  busy?: boolean;
  /** How many audits are kept, and how many of them with all details. */
  keep?: { runs: number; detail: number };
  listMax?: number;
  /** Homepage screenshots are missing and may be asked for now. */
  shotsDue?: boolean;
}

/** [pageId (null for site-wide), url, detail] */
export type AuditIssueSample = [number | null, string, string];

export interface AuditIssueItem {
  id: string;
  sev: AuditSeverity;
  cat: AuditCategoryId;
  title: string;
  why: string;
  fix: string;
  /** Information only: not counted in the score. */
  info: boolean;
  count: number;
  /** Site-wide issue (not tied to pages). */
  site: boolean;
  /** null: nothing to compare with. */
  status: AuditIssueStatus | null;
  prevCount: number;
  newCount: number | null;
  fixedCount: number | null;
  samples?: AuditIssueSample[];
}

export interface AuditIssuesResponse {
  runId: string;
  items: AuditIssueItem[];
  fixed: AuditFixedIssue[];
  categories: AuditCategorySummary[];
  compare: AuditCompare | null;
  prevFinishedAt: string | null;
  hidden?: AuditHiddenRule[];
  hiddenCount?: number;
  /** Hiding issues changes this audit right away (its working data is still stored). */
  canRebuild?: boolean;
}

export interface AuditIssueRow {
  pageId: number | null;
  url: string;
  detail: string;
  /** null when there is no previous run to compare with. */
  isNew: boolean | null;
}

export interface AuditIssueDetailResponse {
  issue: AuditIssueItem;
  total: number;
  rows: AuditIssueRow[];
}

export type AuditPageState = 'ok' | 'redirect' | 'error' | 'noindex' | 'noncanonical' | 'blocked';
export type AuditStatusClass = '2xx' | '3xx' | '4xx' | '5xx' | 'blocked' | 'failed';

export interface AuditPageRow {
  id: number;
  url: string;
  status: number | null;
  cls: AuditStatusClass;
  state: AuditPageState;
  indexable: boolean;
  title: string | null;
  titlePx: number | null;
  words: number | null;
  depth: number | null;
  inlinks: number;
  ttfb: number | null;
  bytes: number | null;
  ct: string | null;
  sitemap: boolean;
  canonical: string | null;
  final: string | null;
  clicks: number | null;
  impr: number | null;
  issues: string[];
  e: number;
  w: number;
  n: number;
  /** Link score 1 to 100; missing in older audits. */
  ls?: number | null;
  desc?: string | null;
  h1?: string | null;
  js?: boolean;
}

export type AuditPageSort = 'ls' | 'issues' | 'url' | 'status' | 'title' | 'words' | 'depth' | 'inlinks' | 'ttfb' | 'bytes' | 'clicks';

export interface AuditPagesQuery {
  q?: string;
  cls?: AuditStatusClass | '';
  indexable?: 'yes' | 'no' | '';
  issue?: string;
  sev?: AuditSeverity | 'clean' | '';
  sitemap?: 'yes' | 'no' | '';
  /** Only pages under this path, e.g. /blog/. */
  folder?: string;
  sort?: AuditPageSort;
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
  run?: string;
}

export interface AuditPagesResponse {
  total: number;
  rows: AuditPageRow[];
  facets: Record<AuditStatusClass, number>;
}

export interface AuditHtmlFacts {
  charset?: string;
  title: string | null;
  titleCount: number;
  titlePx: number | null;
  desc: string | null;
  descCount: number;
  descPx: number | null;
  metaRobots: string | null;
  canon: { href: string; abs: string | null; where: 'head' | 'body'; relative: boolean }[];
  hreflang: [string, string | null, string, boolean][];
  lang: string | null;
  viewport: string | null;
  metaRefresh: string | null;
  amp: string | null;
  h1Count: number;
  h1Empty: number;
  h1: string[];
  h2Count: number;
  sd: { types: string[]; items: { type: string; feature: string; missing: string[]; recommended: string[] }[]; errors: string[]; retired: string[] } | null;
  mixed: { active: number; passive: number; forms: number; samples: string[] } | null;
  imgs: number;
  imgNoAlt: number;
  imgNoDim: number;
  words: number;
  wordsAll: number;
  /* From audits with the version 2 checks: */
  og?: Record<string, string> | [];
  trk?: string[];
  author?: string | null;
  date?: string | null;
  js?: { why: string; fw: string | null } | null;
  phrases?: [string, number][];
  xt?: string[][];
}

/** Stored crawl record (raw facts). Keys are short to keep files small. */
export interface AuditPageRecord {
  id: number;
  u: string;
  d: number;
  st?: number;
  /** Redirect chain: [url, status] per hop; status null when the chain ends off-site, blocked or in a loop. */
  ch?: [string, number | null][];
  fid?: number;
  via?: number;
  /** Blocked by robots.txt for SiteliftSEO (rule in rbs) or for Googlebot (rule in rbg). */
  rb?: boolean;
  rbs?: string | null;
  rbg?: string | null;
  bt?: boolean;
  ext?: number;
  nf?: number;
  ea?: number;
  httpl?: number;
  trk?: number;
  olx?: number;
  fu?: string;
  fst?: number | null;
  loop?: boolean;
  off?: boolean;
  blocked?: boolean;
  err?: string;
  ct?: string;
  b?: number;
  ttfb?: number;
  tt?: number;
  xr?: string[];
  lc?: string[];
  lh?: [string, string | null, string, boolean][];
  html?: AuditHtmlFacts;
  [key: string]: unknown;
}

export interface AuditPageIssue {
  id: string;
  sev: AuditSeverity;
  cat: AuditCategoryId;
  title: string;
  why: string;
  fix: string;
  detail: string;
  info: boolean;
}

export interface AuditPsiResult {
  ok: boolean;
  error?: string;
  strategy?: 'mobile' | 'desktop';
  finalUrl?: string;
  fetchedAt?: string;
  scores?: { performance: number | null; accessibility: number | null; 'best-practices': number | null; seo: number | null };
  lab?: { lcpMs: number | null; cls: number | null; tbtMs: number | null; fcpMs: number | null; speedIndexMs: number | null; ttfbMs: number | null; bytes: number | null };
  field?: {
    scope: 'url' | 'origin';
    overall: string | null;
    lcpMs: number | null; lcpCategory: string | null;
    inpMs: number | null; inpCategory: string | null;
    cls: number | null; clsCategory: string | null;
    fcpMs: number | null; ttfbMs: number | null;
  } | null;
  opportunities?: { id: string; title: string; display: string; score: number; savingsMs: number | null; savingsBytes: number | null }[];
  seoFailed?: string[];
}

export interface AuditInspection {
  why?: string;
  error?: string;
  status?: number;
  verdict?: string;
  coverageState?: string;
  robotsTxtState?: string;
  indexingState?: string;
  pageFetchState?: string;
  lastCrawlTime?: string | null;
  crawledAs?: string | null;
  googleCanonical?: string | null;
  userCanonical?: string | null;
  sitemaps?: string[];
  referring?: string[];
  rich?: { verdict: string; items: { type: string; issues: { message: string; severity: string }[] }[] } | null;
  link?: string | null;
}

export interface AuditPageDetail {
  page: AuditPageRow;
  record: AuditPageRecord | null;
  issues: AuditPageIssue[];
  inlinks: string[];
  outlinks: string[];
  inspection: AuditInspection | null;
  psi: { mobile: AuditPsiResult; desktop: AuditPsiResult } | null;
  detailRemoved: boolean;
  /** Names of the extraction rules of this audit, in the order of html.xt. */
  extractNames?: string[];
  /** Links with their text: [url, text, position, nofollow, pageId]; external ones add [status, state]. */
  links?: {
    in: [string, string, number, boolean, number | null][];
    inTotal: number;
    out: [string, string, number, boolean, number | null][];
    ext: [string, string, number, boolean, null, number | null, AuditLinkState][];
  } | null;
}

export interface AuditCruxRecord {
  ok: boolean;
  status?: number;
  error?: string;
  scope?: 'origin' | 'url';
  /** p75 per metric; arrays of weekly p75 values for history records. */
  metrics?: Record<string, number | null | (number | null)[]>;
  periods?: { firstDate: { year: number; month: number; day: number }; lastDate: { year: number; month: number; day: number } }[];
}

export interface AuditSpeedResponse {
  data: {
    origin: { phone: AuditCruxRecord; desktop: AuditCruxRecord; history: AuditCruxRecord } | null;
    psi: Record<string, { mobile: AuditPsiResult; desktop: AuditPsiResult }>;
    crux: Record<string, AuditCruxRecord>;
  } | null;
  summary: AuditCwvSummary | null;
  status: AuditSummary['speed'];
  sample: string[];
  templates: Record<string, number>;
  hasApiKey: boolean;
  avgTtfb: number | null;
}

export interface AuditIndexingRow extends AuditInspection {
  url: string;
}

export interface AuditIndexingResponse {
  rows: AuditIndexingRow[];
  summary: AuditIndexingSummary | null;
  gsc: AuditSummary['gsc'] | null;
  connectedNow: boolean;
  external?: boolean;
}

/** Data for the report builder's Site audit section. */
export interface AuditReportData {
  runId: string;
  /** ISO time the audit finished. */
  runDate: string;
  previousRunDate: string | null;
  partial: boolean;
  home: string;
  pagesCrawled: number;
  indexablePages: number;
  score: number;
  previousScore: number | null;
  /** How the score is computed, ready to print under the figure. */
  scoreNote: string;
  counts: Record<AuditSeverity, number>;
  /** Issue types (not instances) per severity. */
  types: Record<AuditSeverity, number>;
  categories: { id: AuditCategoryId; label: string; score: number; error: number; warning: number; notice: number }[];
  topIssues: { id: string; title: string; severity: AuditSeverity; category: AuditCategoryId; categoryLabel: string; count: number; previousCount: number; status: AuditIssueStatus | null }[];
  compare: { newTypes: number; fixedTypes: number; persistingTypes: number; newInstances: number; fixedInstances: number } | null;
  fixedIssues: { id: string; title: string; severity: AuditSeverity; previousCount: number }[];
  cwv: {
    available: boolean;
    /** Reason when not available. */
    note: string | null;
    phone: AuditOriginCwv | null;
    desktop: AuditOriginCwv | null;
    psiMobile: number | null;
    psiDesktop: number | null;
    psiUrls: number;
  };
  indexing: {
    available: boolean;
    note: string | null;
    inspected: number;
    indexed: number;
    notIndexed: number;
    canonicalMismatch: number;
    richIssues: number;
    coverage: { state: string; count: number }[];
  };
  history: { runDate: string; score: number | null }[];
}
