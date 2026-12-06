import type { Keyword } from '../types';

/** The page to look at for a keyword: the page that ranks, else the optional target page, else '' (any page on the domain). */
export const keywordPageUrl = (k: Pick<Keyword, 'rankedUrl' | 'targetUrl'>): string => k.rankedUrl || k.targetUrl || '';
export const urlPath = (u: string): string => { try { return new URL(u).pathname || '/' } catch { return u.replace(/^https?:\/\/[^/]+/, '') || '/' } };
/** Short label for lists: ranking page path, target path, or "Any page". */
export const keywordPageLabel = (k: Pick<Keyword, 'rankedUrl' | 'targetUrl'>): string => { const u = keywordPageUrl(k); return u ? urlPath(u) : 'Any page' };
/** True when a target page is set and a different page of the site ranks. */
export const rankingOtherPage = (k: Pick<Keyword, 'rankedUrl' | 'targetUrl'>): boolean => !!(k.targetUrl && k.rankedUrl && urlPath(k.targetUrl).replace(/\/+$/, '') !== urlPath(k.rankedUrl).replace(/\/+$/, ''));
/**
 * Normalise an optional target URL typed by the user. Empty = any page. A path becomes https://domain/path.
 * Returns { url } or { error } when it points at another domain.
 */
export function normalizeKeywordTarget(input: string, domain: string): { url: string; error?: string } {
  const v = input.trim();
  if (!v) return { url: '' };
  const host = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^www\./, '').toLowerCase();
  if (v.startsWith('/')) return { url: `https://${host}${v}` };
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`) } catch { return { url: '', error: 'Enter a full page address or a path like /services/, or leave it empty.' } }
  const h = u.hostname.replace(/^www\./, '').toLowerCase();
  if (h !== host && !h.endsWith('.' + host)) return { url: '', error: `The target page must be on ${host}. Leave it empty to track any page of the site.` };
  return { url: u.toString() };
}
