import type { CategoryRule, MatchType, PageScopeSettings, RuleCondition, Website } from '../types';
import { storage } from './storage';
import { normPath, onSitemap, sitemapApi, type SitemapResult } from './sitemapPages';

/*
 * Which URLs count in the analysis (scope) and how each one is classified (main category + sub category).
 *
 * Scope: the sitemap URLs when the sitemap was read (Settings: "Only URLs in the sitemap"), else every URL with data;
 * built-in exclusions for conversion URLs (checkout, thank-you, donation success...), archives (tag, category,
 * author, date, paged, feeds, search) and files (PDF, images, documents); plus the project's own exclude patterns.
 *
 * Main category: the first active main rule that matches, else Blog when the URL looks like a blog post (/blog/,
 * /news/..., or listed in a post sitemap) and automatic detection is on, else Page.
 * Sub category: the first active sub rule (for any main category, or for this one) that matches, else none.
 * A rule matches when the page was ticked by hand, or when its include conditions match (any, or all) and none of
 * its exclude conditions does.
 */

export const DEFAULT_SCOPE: PageScopeSettings = { source: 'sitemap', conversion: true, archives: true, files: true, exclude: [], autoBlog: true };
export const BASE_MAINS = ['Page', 'Blog'];

export const scopeOf = (w?: Website | null): PageScopeSettings => ({ ...DEFAULT_SCOPE, ...(w?.pageScope || {}), exclude: (w?.pageScope?.exclude || []).filter(Boolean) });

/* ----------------------------- rule matching ----------------------------- */

/** Matches a string against a pattern with the given match type (case-insensitive). */
export function evaluateRuleMatch(value: string, pattern: string, matchType: MatchType): boolean {
  if (!value || !pattern) return false;
  const v = value.trim().toLowerCase();
  const p = pattern.trim().toLowerCase();
  switch (matchType) {
    case 'contains': return v.includes(p);
    case 'starts_with': return v.startsWith(p);
    case 'ends_with': return v.endsWith(p);
    case 'exact': return v === p;
    case 'glob': {
      try {
        const escaped = p.replace(/[-/\\^$+?.()|[\]{}]/g, '\\$&').replace(/\\\*/g, '.*').replace(/\\\?/g, '.');
        return new RegExp(`^${escaped}$`, 'i').test(v);
      } catch { return v.includes(p.replace(/\*/g, '')); }
    }
    case 'query_param': {
      if (p.includes('=')) { const [key, val] = p.split('='); return v.includes(`${key.trim()}=${val?.trim()}`); }
      return v.includes(`?${p}`) || v.includes(`&${p}`);
    }
    case 'regex': {
      try { return new RegExp(pattern.trim(), 'i').test(value); } catch { return false; }
    }
    default: return v.includes(p);
  }
}

/** The rule's conditions (older rules: one include condition from matchType + pattern). */
export const ruleConditions = (r: CategoryRule): RuleCondition[] =>
  r.conditions?.length ? r.conditions : r.pattern ? [{ mode: 'include', field: 'url', matchType: r.matchType, pattern: r.pattern }] : [];

const urlSets = new WeakMap<CategoryRule, Set<string>>();
const manualSet = (r: CategoryRule): Set<string> => {
  let s = urlSets.get(r);
  if (!s) urlSets.set(r, (s = new Set((r.urls || []).map(normPath))));
  return s;
};

/** Values a URL condition is tested on: the path with and without a trailing slash (and the full URL for http / query patterns). */
const pathVariants = (path: string): string[] => (path === '/' || /\.[a-z0-9]{2,5}$/i.test(path) ? [path] : [path, path + '/']);

const condMatches = (c: RuleCondition, path: string, fullUrl: string, sitemap: string): boolean => {
  if (c.field === 'sitemap') return evaluateRuleMatch(sitemap, c.pattern, c.matchType);
  if (c.pattern.trim().toLowerCase().startsWith('http') || c.matchType === 'query_param') return evaluateRuleMatch(fullUrl, c.pattern, c.matchType);
  return pathVariants(path).some(v => evaluateRuleMatch(v, c.pattern, c.matchType));
};

/** Does this URL rule match the page? path = normalised path, sitemap = the sitemap file that lists the page ('' if none). */
export function ruleMatchesPage(r: CategoryRule, path: string, fullUrl: string, sitemap: string): boolean {
  if (r.urls?.length && manualSet(r).has(path)) return true;
  const conds = ruleConditions(r);
  const inc = conds.filter(c => c.mode !== 'exclude');
  if (!inc.length) return false;
  const test = (c: RuleCondition) => condMatches(c, path, fullUrl, sitemap);
  if (!(r.matchAll ? inc.every(test) : inc.some(test))) return false;
  return !conds.some(c => c.mode === 'exclude' && test(c));
}

/* ----------------------------- scope patterns ----------------------------- */

const CONVERSION_SEG = /^(checkout|cart|basket|bag|my-account|account|myaccount|login|log-in|signin|sign-in|register|signup|sign-up|logout|wp-login\.php|wp-admin|order-received|order-pay|order-confirmation|order-complete|order-success|thank-you|thankyou|thanks|thank_you|success|successful|payment|payment-success|payment-complete|payment-failed|confirmation|receipt|unsubscribe|donate-success|donation-success|donation-successful|donation-complete|donation-confirmation|donation-thank-you|donation-thankyou)$/;
const CONVERSION_PART = /(thank-?you|thankyou|order-received|order-confirm|payment-(success|complete|confirm|failed)|donation-(success|complete|confirm|thank|receipt)|checkout|-success(ful)?$|^success-)/;
const ARCHIVE_SEG = /^(tag|tags|category|categories|author|authors|feed|rss|search|attachment|comments|trackback|wp-json|wp-content|wp-includes|amp)$/;
const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|csv|zip|rar|7z|gz|jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|mp4|mov|avi|webm|mp3|wav|txt|xml|json|rss|js|css|woff2?|ttf|eot)$/i;

/** Why a path is outside the built-in scope ('' = inside). */
export function builtinExclusion(path: string, query: string, s: PageScopeSettings): string {
  if (!path.startsWith('/')) return 'Not a page';
  const segs = path.toLowerCase().split('/').filter(Boolean);
  if (s.files && FILE_EXT.test(path)) return 'File (PDF, image or document)';
  if (s.conversion && (segs.some(x => CONVERSION_SEG.test(x) || CONVERSION_PART.test(x)) || /(^|[?&])(add-to-cart|wc-ajax|order|key=wc_order)/.test(query))) return 'Checkout or conversion page';
  if (s.archives) {
    if (segs.some(x => ARCHIVE_SEG.test(x))) return 'Archive (tag, category, author, feed or search)';
    if (segs.length >= 2 && segs[segs.length - 2] === 'page' && /^\d+$/.test(segs[segs.length - 1])) return 'Archive (paged list)';
    if (segs.length && segs.length <= 3 && /^\d{4}$/.test(segs[0]) && segs.every(x => /^\d{1,4}$/.test(x))) return 'Archive (date)';
    if (/(^|[?&])(s|p|page_id|paged|replytocom)=/.test(query)) return 'Archive (search or paged list)';
  }
  return '';
}

const patternTest = (pat: string): ((v: string) => boolean) => {
  const t = pat.trim();
  if (t.length > 2 && t.startsWith('/') && t.endsWith('/') && /[\\^$*+?()[\]{}|]/.test(t)) {
    try { const rx = new RegExp(t.slice(1, -1), 'i'); return v => rx.test(v); } catch { /* plain text */ }
  }
  const low = t.toLowerCase();
  if (low.includes('*')) return v => evaluateRuleMatch(v, low.startsWith('/') || low.startsWith('*') ? low : '*' + low + '*', 'glob');
  return v => v.toLowerCase().includes(low);
};

/* ----------------------------- per-project index ----------------------------- */

export interface PageClass { main: string; sub: string }
export interface ScopeAnswer { inScope: boolean; reason: string }

interface SiteIndex {
  key: string;
  scope: PageScopeSettings;
  /** Sitemap path -> sitemap file URL (null when the sitemap was never read or listed no URL). */
  sitemap: Map<string, string> | null;
  sitemapTruncated: boolean;
  mains: CategoryRule[];
  subs: CategoryRule[];
  extraMains: string[];
  user: ((v: string) => boolean)[];
  cls: Map<string, PageClass>;
  scoped: Map<string, ScopeAnswer>;
}

let version = 0;
const listeners = new Set<() => void>();
const bump = () => { version++; listeners.forEach(l => l()); };
/** Changes whenever a sitemap arrives (rules and settings have their own data versions). */
export const scopeVersion = () => version;
export const subscribeScope = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
onSitemap(() => bump());

const requested = new Set<string>();
/** Load the project's stored sitemap once per session (no website request). */
export function ensureSitemap(siteId: string) {
  if (!siteId || requested.has(siteId) || sitemapApi.peek(siteId)) return;
  requested.add(siteId);
  sitemapApi.get(siteId).catch(() => { /* no sitemap: scope falls back to every URL */ });
}

const sitemapMap = (r: SitemapResult | undefined): Map<string, string> | null => {
  if (!r?.urls?.length) return null;
  const m = new Map<string, string>();
  for (const u of r.urls) {
    const x = /^https?:\/\/[^/?#]+([^?#]*)/i.exec(u.url);
    const p = normPath(x ? x[1] : u.url);
    if (!m.has(p)) m.set(p, u.sitemap || '');
  }
  return m;
};

const indexes = new Map<string, SiteIndex>();
function indexFor(siteId: string): SiteIndex {
  const sm = sitemapApi.peek(siteId);
  const key = [storage.dataVersion('sitelift_category_rules'), storage.dataVersion('sitelift_websites'), version, sm?.fetchedAt || ''].join('|');
  let ix = indexes.get(siteId);
  if (ix && ix.key === key) return ix;
  const site = storage.getWebsites().find(w => w.id === siteId);
  const scope = scopeOf(site);
  const rules = storage.getCategoryRules(siteId).filter(r => r.isActive !== false && (r.targetType === 'url' || !r.targetType)).sort((a, b) => (a.urls?.length ? -1 : 0) - (b.urls?.length ? -1 : 0) || a.priority - b.priority);
  ix = {
    key, scope, sitemap: sitemapMap(sm), sitemapTruncated: !!sm?.truncated,
    mains: rules.filter(r => r.level === 'main'),
    subs: rules.filter(r => r.level !== 'main'),
    extraMains: site?.mainCategories || [],
    user: scope.exclude.map(patternTest),
    cls: new Map(), scoped: new Map()
  };
  indexes.set(siteId, ix);
  return ix;
}

const splitUrl = (urlOrPath: string): { path: string; query: string } => {
  const s = (urlOrPath || '').trim();
  const m = /^https?:\/\/[^/?#]+([^?#]*)(\?[^#]*)?/i.exec(s);
  if (m) return { path: normPath(m[1] || '/'), query: (m[2] || '').toLowerCase() };
  if (!s.startsWith('/')) return { path: s, query: '' };
  const q = s.indexOf('?');
  return { path: normPath(s), query: q >= 0 ? s.slice(q).split('#')[0].toLowerCase() : '' };
};

/** Normalised path of a URL or path ("/a/b", no query, hash or trailing slash). */
export const pathKey = (urlOrPath: string) => splitUrl(urlOrPath).path;

/** The sitemap file that lists the page ('' when none). */
export const sitemapOf = (siteId: string, path: string) => indexFor(siteId).sitemap?.get(path) || '';

/** Is the URL part of the analysis? reason says why not. */
export function inScope(siteId: string, urlOrPath: string): ScopeAnswer {
  const ix = indexFor(siteId);
  const memo = ix.scoped.get(urlOrPath);
  if (memo) return memo;
  const { path, query } = splitUrl(urlOrPath);
  let reason = builtinExclusion(path, query, ix.scope);
  if (!reason && ix.user.length && ix.user.some(t => t(path) || (query && t(path + query)))) reason = 'Matches an exclude pattern';
  if (!reason && ix.scope.source === 'sitemap' && ix.sitemap && !ix.sitemap.has(path)) reason = 'Not in the sitemap';
  const a = { inScope: !reason, reason };
  if (ix.scoped.size < 200000) ix.scoped.set(urlOrPath, a);
  return a;
}

/** Scope facts for the screens: is the sitemap used, how many URLs it lists. */
export function scopeInfo(siteId: string): { scope: PageScopeSettings; sitemapUrls: number; usesSitemap: boolean; truncated: boolean } {
  const ix = indexFor(siteId);
  return { scope: ix.scope, sitemapUrls: ix.sitemap?.size || 0, usesSitemap: ix.scope.source === 'sitemap' && !!ix.sitemap, truncated: ix.sitemapTruncated };
}

const BLOG_SEG = /^(blog|blogs|news|article|articles|post|posts|stories|journal)$/;
const BLOG_SITEMAP = /(post|blog|article|news)[-_]?sitemap|sitemap[-_]?(post|posts|blog|article|news)|wp-sitemap-posts-post/i;

/** Main and sub category of a page. */
export function classifyPage(siteId: string, urlOrPath: string, fullUrl = ''): PageClass {
  const ix = indexFor(siteId);
  const { path } = splitUrl(urlOrPath);
  const memoKey = path + '\u0000' + fullUrl;
  const memo = ix.cls.get(memoKey);
  if (memo) return memo;
  const sm = ix.sitemap?.get(path) || '';
  const full = fullUrl || path;
  let main = '';
  for (const r of ix.mains) if (ruleMatchesPage(r, path, full, sm)) { main = r.category; break; }
  if (!main) main = ix.scope.autoBlog && (BLOG_SEG.test(path.split('/')[1] || '') || BLOG_SITEMAP.test(sm)) ? 'Blog' : 'Page';
  let sub = '';
  for (const r of ix.subs) if ((!r.parent || r.parent === main) && ruleMatchesPage(r, path, full, sm)) { sub = r.category; break; }
  const c = { main, sub };
  if (ix.cls.size < 200000) ix.cls.set(memoKey, c);
  return c;
}

/** One label for a page: "Blog / Services" style is avoided, the sub category wins when there is one. */
export const categoryLabel = (c: PageClass) => c.sub || c.main;

/** Main categories (Page, Blog, the project's own and those used by main rules) and sub categories (with their main). */
export function categoryOptions(siteId: string): { mains: string[]; subs: { name: string; parent: string }[] } {
  const ix = indexFor(siteId);
  const mains = Array.from(new Set([...BASE_MAINS, ...ix.extraMains, ...ix.mains.map(r => r.category)].filter(Boolean)));
  const seen = new Set<string>();
  const subs: { name: string; parent: string }[] = [];
  for (const r of ix.subs) if (r.category && !seen.has(r.category)) { seen.add(r.category); subs.push({ name: r.category, parent: r.parent || '' }); }
  return { mains, subs };
}

/** Category filter values: 'all', 'main:<name>', 'sub:<name>' (a bare name matches either). */
export function matchesCategory(c: PageClass, filter: string | undefined): boolean {
  if (!filter || filter === 'all') return true;
  if (filter.startsWith('main:')) return c.main === filter.slice(5);
  if (filter.startsWith('sub:')) return filter === 'sub:' ? !c.sub : c.sub === filter.slice(4);
  return c.main === filter || c.sub === filter;
}

/** Legacy single category: the sub category, else the main category. */
export function resolvePageCategory(cleanPath: string, fullUrl: string, websiteId: string, _fallback = 'General'): string {
  return categoryLabel(classifyPage(websiteId, cleanPath || fullUrl, fullUrl));
}

/** Keyword / query rules (one level, as before). */
const kwMemo = new Map<string, { key: string; answers: Map<string, string> }>();
export function resolveKeywordCategory(keywordOrQuery: string, websiteId: string, fallbackCategory = 'General'): string {
  const key = storage.dataVersion('sitelift_category_rules');
  let m = kwMemo.get(websiteId);
  if (!m || m.key !== key) kwMemo.set(websiteId, (m = { key, answers: new Map() }));
  const memoKey = keywordOrQuery + '\u0000' + fallbackCategory;
  const known = m.answers.get(memoKey);
  if (known !== undefined) return known;
  let answer = fallbackCategory;
  const rules = storage.getCategoryRules(websiteId).filter(r => r.isActive !== false && (r.targetType === 'keyword' || r.targetType === 'query')).sort((a, b) => a.priority - b.priority);
  for (const r of rules) {
    const conds = ruleConditions(r);
    const inc = conds.filter(c => c.mode !== 'exclude');
    const t = (c: RuleCondition) => evaluateRuleMatch(keywordOrQuery, c.pattern, c.matchType);
    if (inc.length && (r.matchAll ? inc.every(t) : inc.some(t)) && !conds.some(c => c.mode === 'exclude' && t(c))) { answer = r.category || fallbackCategory; break; }
  }
  if (m.answers.size < 200000) m.answers.set(memoKey, answer);
  return answer;
}
