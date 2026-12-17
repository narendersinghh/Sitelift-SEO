import { useEffect, useState } from 'react';
import { storage } from './storage';
import { googleApi, brandTermsFromDomain, PageQuerySide } from './google';
import { pathKey } from './pageClassify';
import { DecliningPageItem, Website } from '../types';
import { trafficMove, segmentTrend, Move } from '../utils/trafficMove';

/** Clicks, impressions and position of one slice of a page's search traffic, this period and the previous one. */
export interface SplitSeg { clicks: number; prevClicks: number; imp: number; prevImp: number; pos: number; prevPos: number; queries: number; prevQueries: number }
export interface SplitQuery { query: string; isBranded: boolean; clicks: number; prevClicks: number; imp: number; prevImp: number; pos: number; prevPos: number }
/**
 * A page's Search Console traffic split into branded and non-branded queries, plus the part Google reports for the
 * page but not for any query ("hidden": anonymised and very rare queries). total = brand + non + hidden.
 */
export interface BrandSplit {
  source: 'live' | 'stored';
  total: SplitSeg;
  brand: SplitSeg;
  non: SplitSeg;
  hidden: { clicks: number; prevClicks: number; imp: number; prevImp: number };
  queries: SplitQuery[];
  truncated: boolean;
}

const seg = (): SplitSeg => ({ clicks: 0, prevClicks: 0, imp: 0, prevImp: 0, pos: 0, prevPos: 0, queries: 0, prevQueries: 0 });
const r1 = (n: number) => Math.round(n * 10) / 10;

export function brandTermsOf(website: Website): string[] {
  const t = (website.brandTerms || []).map(b => b.trim().toLowerCase()).filter(Boolean);
  return t.length ? t : brandTermsFromDomain(website.domain || website.gscSiteUrl || '');
}

export const siteUrlOf = (website: Website) => storage.getGscConnections()[website.id]?.siteUrl || website.gscSiteUrl || '';

/** The item's two windows: from item.windows, else parsed from "YYYY-MM-DD to YYYY-MM-DD" labels. */
export function itemWindows(item: DecliningPageItem): { cur: [string, string]; prev: [string, string] } | null {
  if (item.windows) return { cur: [item.windows[0], item.windows[1]], prev: [item.windows[2], item.windows[3]] };
  const re = /^(\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})$/;
  const a = re.exec(item.dateRangeLabel || '');
  const b = re.exec(item.comparisonPeriodLabel || '');
  return a && b ? { cur: [a[1], a[2]], prev: [b[1], b[2]] } : null;
}

type QAcc = SplitQuery & { pw: number; pi: number; ppw: number; ppi: number };

/** Adds up brand / non-brand / total and the hidden remainder from query rows and page totals. */
function finish(source: BrandSplit['source'], total: SplitSeg, qs: Map<string, QAcc>, truncated: boolean): BrandSplit {
  const brand = seg();
  const non = seg();
  const bw = { b: [0, 0, 0, 0], n: [0, 0, 0, 0] };
  const queries: SplitQuery[] = [];
  qs.forEach(q => {
    const s = q.isBranded ? brand : non;
    const w = q.isBranded ? bw.b : bw.n;
    s.clicks += q.clicks;
    s.prevClicks += q.prevClicks;
    s.imp += q.imp;
    s.prevImp += q.prevImp;
    if (q.imp > 0 || q.clicks > 0) s.queries++;
    if (q.prevImp > 0 || q.prevClicks > 0) s.prevQueries++;
    w[0] += q.pw;
    w[1] += q.pi;
    w[2] += q.ppw;
    w[3] += q.ppi;
    queries.push({ query: q.query, isBranded: q.isBranded, clicks: q.clicks, prevClicks: q.prevClicks, imp: q.imp, prevImp: q.prevImp, pos: q.pi ? r1(q.pw / q.pi) : 0, prevPos: q.ppi ? r1(q.ppw / q.ppi) : 0 });
  });
  brand.pos = bw.b[1] ? r1(bw.b[0] / bw.b[1]) : 0;
  brand.prevPos = bw.b[3] ? r1(bw.b[2] / bw.b[3]) : 0;
  non.pos = bw.n[1] ? r1(bw.n[0] / bw.n[1]) : 0;
  non.prevPos = bw.n[3] ? r1(bw.n[2] / bw.n[3]) : 0;
  total.queries = brand.queries + non.queries;
  total.prevQueries = brand.prevQueries + non.prevQueries;
  const gap = (t: number, a: number, b: number) => Math.max(0, t - a - b);
  return {
    source,
    total,
    brand,
    non,
    hidden: { clicks: gap(total.clicks, brand.clicks, non.clicks), prevClicks: gap(total.prevClicks, brand.prevClicks, non.prevClicks), imp: gap(total.imp, brand.imp, non.imp), prevImp: gap(total.prevImp, brand.prevImp, non.prevImp) },
    queries: queries.sort((a, b) => b.imp + b.prevImp - (a.imp + a.prevImp) || b.clicks + b.prevClicks - (a.clicks + a.prevClicks)),
    truncated
  };
}

const newQ = (query: string, isBranded: boolean): QAcc => ({ query, isBranded, clicks: 0, prevClicks: 0, imp: 0, prevImp: 0, pos: 0, prevPos: 0, pw: 0, pi: 0, ppw: 0, ppi: 0 });

/** The split from the synced data: page totals from the item, query rows from the stored Search Console rows. */
export function storedSplit(website: Website, item: DecliningPageItem): BrandSplit {
  const total: SplitSeg = { ...seg(), clicks: item.currentClicks, prevClicks: item.previousClicks, imp: item.currentImpressions, prevImp: item.previousImpressions, pos: item.currentAvgPosition, prevPos: item.previousAvgPosition };
  const qs = new Map<string, QAcc>();
  const w = itemWindows(item);
  if (w) {
    const key = pathKey(item.cleanPath);
    for (const g of storage.getGscMetrics(website.id)) {
      const cur = g.date >= w.cur[0] && g.date <= w.cur[1];
      if (!cur && !(g.date >= w.prev[0] && g.date <= w.prev[1])) continue;
      if (pathKey(g.cleanPath || g.pageUrl) !== key) continue;
      const qk = g.query.trim().toLowerCase();
      let q = qs.get(qk);
      if (!q) qs.set(qk, (q = newQ(g.query.trim(), !!g.isBranded)));
      const wt = Math.max(1, g.impressions);
      if (cur) {
        q.clicks += g.clicks;
        q.imp += g.impressions;
        if (g.position > 0) { q.pw += g.position * wt; q.pi += wt; }
      } else {
        q.prevClicks += g.clicks;
        q.prevImp += g.impressions;
        if (g.position > 0) { q.ppw += g.position * wt; q.ppi += wt; }
      }
    }
  }
  return finish('stored', total, qs, false);
}

/** The split from a live Search Console read of this page (every query Google reports for it). */
export function liveSplit(website: Website, cur: PageQuerySide, prev: PageQuerySide): BrandSplit {
  const terms = brandTermsOf(website);
  const isB = (q: string) => terms.some(t => q.toLowerCase().includes(t));
  const total: SplitSeg = { ...seg(), clicks: cur.clicks, prevClicks: prev.clicks, imp: cur.impressions, prevImp: prev.impressions, pos: cur.position || 0, prevPos: prev.position || 0 };
  const qs = new Map<string, QAcc>();
  const add = (rows: PageQuerySide['queries'], isCur: boolean) => {
    for (const [query, c, i, p] of rows) {
      const qk = query.trim().toLowerCase();
      let q = qs.get(qk);
      if (!q) qs.set(qk, (q = newQ(query.trim(), isB(query))));
      const wt = Math.max(1, i);
      if (isCur) { q.clicks += c; q.imp += i; if (p > 0) { q.pw += p * wt; q.pi += wt; } }
      else { q.prevClicks += c; q.prevImp += i; if (p > 0) { q.ppw += p * wt; q.ppi += wt; } }
    }
  };
  add(cur.queries, true);
  add(prev.queries, false);
  return finish('live', total, qs, cur.truncated || prev.truncated);
}

const liveCache = new Map<string, { at: number; split: BrandSplit }>();

/**
 * The page's split: the stored one at once, then the live Search Console read when the project has a property.
 * `error` is set when the live read failed (the stored split stays on screen).
 */
export function usePageSplit(website: Website, item: DecliningPageItem | null): { split: BrandSplit | null; loading: boolean; error: string } {
  const w = item ? itemWindows(item) : null;
  const siteUrl = siteUrlOf(website);
  const key = item && w ? [website.id, siteUrl, pathKey(item.cleanPath), w.cur.join(','), w.prev.join(','), brandTermsOf(website).join(',')].join('|') : '';
  const [state, setState] = useState<{ key: string; split: BrandSplit | null; loading: boolean; error: string }>({ key: '', split: null, loading: false, error: '' });
  useEffect(() => {
    if (!item) return;
    const hit = key ? liveCache.get(key) : undefined;
    if (hit && Date.now() - hit.at < 30 * 60 * 1000) {
      setState({ key, split: hit.split, loading: false, error: '' });
      return;
    }
    const stored = storedSplit(website, item);
    if (!w || !siteUrl) {
      setState({ key, split: stored, loading: false, error: '' });
      return;
    }
    let live = true;
    setState({ key, split: stored, loading: true, error: '' });
    googleApi
      .pageQueries(website.id, siteUrl, item.pageUrl || item.cleanPath, w.cur, w.prev)
      .then(r => {
        if (!live) return;
        if (r.error || !r.cur || !r.prev) {
          setState({ key, split: stored, loading: false, error: r.error?.message || 'Search Console did not answer.' });
          return;
        }
        const split = liveSplit(website, r.cur, r.prev);
        liveCache.set(key, { at: Date.now(), split });
        setState({ key, split, loading: false, error: '' });
      })
      .catch((e: any) => live && setState({ key, split: stored, loading: false, error: e?.message || 'Could not reach Search Console.' }));
    return () => {
      live = false;
    };
  }, [key]);
  return state.key === key ? state : { split: null, loading: !!item, error: '' };
}

export interface SplitLine { tone: 'down' | 'up' | 'flat' | 'info'; text: string }

const n = (v: number) => Math.round(v).toLocaleString();
const sg = (v: number) => (v > 0 ? '+' : v < 0 ? '−' : '') + n(Math.abs(v));
const pctChange = (prev: number, cur: number) => (prev > 0 && cur !== prev ? ` (${cur > prev ? '+' : '−'}${Math.abs(Math.round(((cur - prev) / prev) * 1000) / 10).toLocaleString()}%)` : '');
const ctr = (c: number, i: number) => (i > 0 ? `${(Math.round((c / i) * 1000) / 10).toLocaleString()}%` : 'n/a');

/** Plain-language reading of the split, on clicks and impressions together. Small ups and downs count as steady. */
export function analyseSplit(s: BrandSplit): { lines: SplitLine[]; brand: ReturnType<typeof segmentTrend>; non: ReturnType<typeof segmentTrend> } {
  const t = s.total;
  const mc: Move = trafficMove(t.prevClicks, t.clicks, 'clicks');
  const mi: Move = trafficMove(t.prevImp, t.imp, 'impressions');
  const lines: SplitLine[] = [];
  const clicksTxt = `clicks ${n(t.prevClicks)} → ${n(t.clicks)}`;
  const impTxt = `impressions ${n(t.prevImp)} → ${n(t.imp)}${pctChange(t.prevImp, t.imp)}`;
  if (!t.imp && !t.prevImp && !t.clicks && !t.prevClicks) {
    lines.push({ tone: 'info', text: 'Search Console has no clicks or impressions for this page in these periods.' });
  } else if (mc === 'down' && mi === 'down') {
    lines.push({ tone: 'down', text: `Clicks and impressions both fell: ${clicksTxt}, ${impTxt}. Google shows the page less often. Check positions, lost queries and search demand.` });
  } else if (mc === 'down') {
    lines.push({ tone: 'down', text: `Clicks fell while impressions ${mi === 'up' ? 'grew' : 'held'}: ${clicksTxt}, ${impTxt}. The page is seen but clicked less, CTR ${ctr(t.prevClicks, t.prevImp)} → ${ctr(t.clicks, t.imp)}. Check the title and snippet, new SERP features and positions.` });
  } else if (mc === 'up') {
    lines.push({ tone: 'up', text: `Clicks grew and impressions ${mi === 'up' ? 'grew' : mi === 'down' ? 'fell' : 'held'}: ${clicksTxt}, ${impTxt}.` });
  } else if (mi === 'up') {
    lines.push({ tone: 'up', text: `Impressions grew while clicks stayed about the same: ${impTxt}, ${clicksTxt}. The page shows for more searches, mostly at positions that get few clicks. Improving it for those queries can turn the extra impressions into clicks.` });
  } else if (mi === 'down') {
    lines.push({ tone: 'down', text: `Impressions fell while clicks held: ${impTxt}, ${clicksTxt}. The page lost visibility that was not bringing clicks yet. Watch it before it reaches clicks.` });
  } else {
    lines.push({ tone: 'flat', text: `Steady: ${clicksTxt}, ${impTxt}. Changes this small are normal ups and downs.` });
  }
  // Where the change sits: branded, non-branded or queries Google does not report.
  const parts = (metric: 'clicks' | 'imp') => {
    const p = metric === 'clicks' ? 'prevClicks' : 'prevImp';
    return [
      ['branded', s.brand[metric] - s.brand[p]],
      ['non-branded', s.non[metric] - s.non[p]],
      ['not attributed to a query', s.hidden[metric] - s.hidden[p]]
    ] as [string, number][];
  };
  const where = (metric: 'clicks' | 'imp', label: string, total: number) => {
    const ps = parts(metric);
    const main = ps.filter(x => Math.sign(x[1]) === Math.sign(total)).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    return `${label} ${sg(total)}: ${ps.map(([k, v]) => `${k} ${sg(v)}`).join(', ')}${main && Math.abs(main[1]) >= Math.abs(total) / 2 ? `. Mostly ${main[0]}.` : '.'}`;
  };
  if (mi !== 'flat') lines.push({ tone: 'info', text: where('imp', 'Impressions', t.imp - t.prevImp) });
  if (mc !== 'flat') lines.push({ tone: 'info', text: where('clicks', 'Clicks', t.clicks - t.prevClicks) });
  const brand = segmentTrend(s.brand);
  const non = segmentTrend(s.non);
  const segTxt = (name: string, x: SplitSeg, tr: string) => `${name} ${tr === 'stable' ? 'steady' : tr} (clicks ${n(x.prevClicks)} → ${n(x.clicks)}, impressions ${n(x.prevImp)} → ${n(x.imp)})`;
  lines.push({ tone: brand === 'declining' || non === 'declining' ? 'down' : 'info', text: `${segTxt('Branded', s.brand, brand)}; ${segTxt('non-branded', s.non, non)}.` });
  const hidShare = (h: number, tot: number) => (tot > 0 ? Math.round((h / tot) * 100) : 0);
  const hi = hidShare(s.hidden.imp, t.imp);
  const hpi = hidShare(s.hidden.prevImp, t.prevImp);
  const hc = hidShare(s.hidden.clicks, t.clicks);
  const hpc = hidShare(s.hidden.prevClicks, t.prevClicks);
  if (Math.max(hi, hpi, hc, hpc) >= 20) {
    lines.push({ tone: 'info', text: `Google does not tie ${hi}% of this period's impressions (${hpi}% before) and ${hc}% of clicks (${hpc}% before) to any query: anonymised and very rare searches. That part cannot be split into branded or non-branded, so the page totals above are the reliable numbers.` });
  }
  return { lines, brand, non };
}
