import { storage } from './storage';
import { seoChannelSet } from './channels';
import { addDays } from '../utils/dates';

/**
 * Site totals for a date range.
 * The exact numbers come from the daily totals the sync stores (Search Console by date, GA4 by date and channel):
 * they match the Google UIs. Before the first sync that stores them, the totals are summed from the page rows
 * (Search Console rows lose anonymised queries, so clicks are lower there).
 * `has` = there is data in the range; `complete` = the data goes back to its first day, so it can be compared.
 */
export interface GscTotals { clicks: number; impressions: number; ctr: number | null; position: number | null; has: boolean; exact: boolean; complete: boolean }
export interface GaTotals { sessions: number; users: number; engagedSessions: number; keyEvents: number; has: boolean; exact: boolean; complete: boolean }

const inRange = (d: string, f: string, t: string) => d >= f && d <= t;
/** The stored totals cover the range: rows in it and nothing older missing. */
const covers = (dates: { date: string }[] | undefined, f: string, t: string, rawFirst: string) => {
  if (!dates || !dates.length) return false;
  if (!dates.some(r => inRange(r.date, f, t))) return false;
  const first = dates[0].date;
  return first <= f || (!!rawFirst && first <= rawFirst);
};
/** Data goes back to the start of the range (a quiet first day or two has no rows). */
const reaches = (first: string, f: string) => !!first && first <= addDays(f, 2);
const firstDate = (rows: { date: string }[]) => rows.reduce((m, r) => (!m || r.date < m ? r.date : m), '');

export function gscTotals(siteId: string, f: string, t: string): GscTotals {
  const web = storage.getSearchExtras(siteId)?.webDaily;
  const raw = storage.getGscMetrics(siteId);
  if (covers(web, f, t, firstDate(raw))) {
    let clicks = 0, impressions = 0, pw = 0, pi = 0;
    for (const r of web!) if (inRange(r.date, f, t)) {
      clicks += r.clicks;
      impressions += r.impressions;
      if (r.position) { pw += r.position * Math.max(1, r.impressions); pi += Math.max(1, r.impressions); }
    }
    return { clicks, impressions, ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : null, position: pi ? Number((pw / pi).toFixed(1)) : null, has: true, exact: true, complete: reaches(web![0].date, f) };
  }
  let clicks = 0, impressions = 0, pw = 0, has = false;
  for (const r of raw) if (inRange(r.date, f, t)) {
    has = true;
    clicks += r.clicks;
    impressions += r.impressions;
    pw += r.position * r.impressions;
  }
  return { clicks, impressions, ctr: impressions > 0 ? Number(((clicks / impressions) * 100).toFixed(2)) : null, position: impressions > 0 ? Number((pw / impressions).toFixed(1)) : null, has, exact: false, complete: has && reaches(firstDate(raw), f) };
}

/** GA4 totals; seoOnly keeps the channels counted as SEO traffic (Settings > Data). */
export function gaTotals(siteId: string, f: string, t: string, seoOnly = true): GaTotals {
  const ch = storage.getSearchExtras(siteId)?.channelDaily;
  const raw = storage.getPageMetrics(siteId);
  const seo = seoChannelSet(storage.getSettings().seoChannels);
  const keep = (c: string) => !seoOnly || seo.has(c || 'Unassigned');
  const out: GaTotals = { sessions: 0, users: 0, engagedSessions: 0, keyEvents: 0, has: false, exact: false, complete: false };
  if (covers(ch, f, t, firstDate(raw))) {
    out.exact = out.has = true;
    out.complete = reaches(ch![0].date, f);
    for (const r of ch!) if (inRange(r.date, f, t) && keep(r.channel)) {
      out.sessions += r.sessions;
      out.users += r.users;
      out.engagedSessions += r.engagedSessions;
      out.keyEvents += r.keyEvents;
    }
    return out;
  }
  for (const r of raw) if (inRange(r.date, f, t)) {
    out.has = true;
    if (!keep(r.channelGroup)) continue;
    out.sessions += r.sessions;
    out.users += r.users;
    out.engagedSessions += r.engagedSessions;
    out.keyEvents += r.conversions;
  }
  out.complete = out.has && reaches(firstDate(raw), f);
  return out;
}

/** Sessions per GA4 channel in the range (for channel tables). */
export function gaChannels(siteId: string, f: string, t: string): Record<string, number> | null {
  const ch = storage.getSearchExtras(siteId)?.channelDaily;
  if (!covers(ch, f, t, firstDate(storage.getPageMetrics(siteId)))) return null;
  const out: Record<string, number> = {};
  for (const r of ch!) if (inRange(r.date, f, t)) out[r.channel] = (out[r.channel] || 0) + r.sessions;
  return out;
}

/** Daily series (date -> value) from the exact totals, or null when they do not cover the range. */
export function dailySeries(siteId: string, f: string, t: string): { clicks: Record<string, number> | null; sessions: Record<string, number> | null } {
  const x = storage.getSearchExtras(siteId);
  const seo = seoChannelSet(storage.getSettings().seoChannels);
  let clicks: Record<string, number> | null = null;
  let sessions: Record<string, number> | null = null;
  if (covers(x?.webDaily, f, t, firstDate(storage.getGscMetrics(siteId)))) {
    clicks = {};
    for (const r of x!.webDaily!) if (inRange(r.date, f, t)) clicks[r.date] = (clicks[r.date] || 0) + r.clicks;
  }
  if (covers(x?.channelDaily, f, t, firstDate(storage.getPageMetrics(siteId)))) {
    sessions = {};
    for (const r of x!.channelDaily!) if (inRange(r.date, f, t) && seo.has(r.channel)) sessions[r.date] = (sessions[r.date] || 0) + r.sessions;
  }
  return { clicks, sessions };
}

/** Latest day with data from either source (Google lags 2 to 3 days). */
export function lastDataDate(siteId: string): { ga: string; gsc: string } {
  const x = storage.getSearchExtras(siteId);
  const max = (rows?: { date: string }[]) => (rows || []).reduce((m, r) => (r.date > m ? r.date : m), '');
  return { ga: max(x?.channelDaily) || max(storage.getPageMetrics(siteId)), gsc: max(x?.webDaily) || max(storage.getGscMetrics(siteId)) };
}
