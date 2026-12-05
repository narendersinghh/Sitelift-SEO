import { AiReferralRow, ExtraSearchType, GscAiImportRow, SearchDaily, SearchExtras } from '../types';

/**
 * Shared helpers for AI & search visibility data (see SearchExtras in types.ts).
 * - AI assistant referrals come from GA4.
 * - Discover / News / Image / Video and the branded split come from the Search Console API.
 * - AI Overviews + AI Mode clicks are only in the Search Console UI (not in its API), so they are imported from its export.
 */

export const SEARCH_TYPE_LABELS: Record<ExtraSearchType, string> = {
  discover: 'Discover',
  googleNews: 'Google News',
  news: 'News tab',
  image: 'Image search',
  video: 'Video search',
  webMultimodal: 'Lens & multimodal'
};

const AI_SOURCES: [RegExp, string][] = [
  [/chatgpt|openai/i, 'ChatGPT'],
  [/perplexity/i, 'Perplexity'],
  [/gemini\.google|bard\.google/i, 'Gemini'],
  [/copilot/i, 'Microsoft Copilot'],
  [/claude\.ai|anthropic/i, 'Claude'],
  [/deepseek/i, 'DeepSeek'],
  [/grok|x\.ai/i, 'Grok'],
  [/meta\.ai/i, 'Meta AI'],
  [/mistral/i, 'Mistral'],
  [/you\.com/i, 'You.com'],
  [/phind/i, 'Phind'],
  [/poe\.com/i, 'Poe']
];

/** Friendly name for an AI referrer domain (falls back to the domain). */
export const aiSourceLabel = (source: string) => AI_SOURCES.find(([re]) => re.test(source))?.[1] || source || '(unknown)';

const inRange = (d: string, from?: string, to?: string) => (!from || d >= from) && (!to || d <= to);

export interface SearchTotals {
  clicks: number;
  impressions: number;
  ctr: number | null; // percent
  position: number | null; // impression-weighted
  days: number;
}

/** Sum daily Search Console rows within [from, to] (inclusive, YYYY-MM-DD). */
export function sumDaily(rows: SearchDaily[] | undefined, from?: string, to?: string): SearchTotals {
  let clicks = 0, impressions = 0, posW = 0, posI = 0, days = 0;
  (rows || []).forEach(r => {
    if (!inRange(r.date, from, to)) return;
    days++;
    clicks += r.clicks;
    impressions += r.impressions;
    if (r.position && r.impressions) {
      posW += r.position * r.impressions;
      posI += r.impressions;
    }
  });
  return { clicks, impressions, ctr: impressions ? (clicks / impressions) * 100 : null, position: posI ? posW / posI : null, days };
}

export interface AiReferralSummary {
  sessions: number;
  engagedSessions: number;
  keyEvents: number;
  bySource: { source: string; label: string; sessions: number; engagedSessions: number; keyEvents: number }[];
  byPage: { path: string; sessions: number; keyEvents: number; topSource: string }[];
  daily: { date: string; sessions: number }[];
}

/** Totals, per-assistant and per-landing-page breakdowns of AI assistant referrals within [from, to]. */
export function aiReferralSummary(rows: AiReferralRow[] | undefined, from?: string, to?: string): AiReferralSummary {
  const src = new Map<string, AiReferralSummary['bySource'][number]>();
  const pages = new Map<string, { path: string; sessions: number; keyEvents: number; src: Map<string, number> }>();
  const daily = new Map<string, number>();
  let sessions = 0, engagedSessions = 0, keyEvents = 0;
  (rows || []).forEach(r => {
    if (!inRange(r.date, from, to)) return;
    sessions += r.sessions;
    engagedSessions += r.engagedSessions;
    keyEvents += r.keyEvents;
    const label = aiSourceLabel(r.source);
    const s = src.get(label) || { source: r.source, label, sessions: 0, engagedSessions: 0, keyEvents: 0 };
    s.sessions += r.sessions;
    s.engagedSessions += r.engagedSessions;
    s.keyEvents += r.keyEvents;
    src.set(label, s);
    const path = r.landingPage || '/';
    const p = pages.get(path) || { path, sessions: 0, keyEvents: 0, src: new Map<string, number>() };
    p.sessions += r.sessions;
    p.keyEvents += r.keyEvents;
    p.src.set(label, (p.src.get(label) || 0) + r.sessions);
    pages.set(path, p);
    daily.set(r.date, (daily.get(r.date) || 0) + r.sessions);
  });
  return {
    sessions,
    engagedSessions,
    keyEvents,
    bySource: Array.from(src.values()).sort((a, b) => b.sessions - a.sessions),
    byPage: Array.from(pages.values())
      .map(p => ({ path: p.path, sessions: p.sessions, keyEvents: p.keyEvents, topSource: Array.from(p.src.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '' }))
      .sort((a, b) => b.sessions - a.sessions),
    daily: Array.from(daily.entries()).map(([date, s]) => ({ date, sessions: s })).sort((a, b) => a.date.localeCompare(b.date))
  };
}

/** Totals of the imported Search Console Generative AI report (date rows can be limited to [from, to]). */
export function aiOverviewTotals(ai: SearchExtras['aiOverview'] | undefined, from?: string, to?: string) {
  if (!ai) return null;
  const rows = ai.dimension === 'date' ? ai.rows.filter(r => inRange(r.key, from, to)) : ai.rows;
  const clicks = rows.reduce((a, r) => a + r.clicks, 0);
  const impressions = rows.reduce((a, r) => a + r.impressions, 0);
  return { clicks, impressions, ctr: impressions ? (clicks / impressions) * 100 : null, rows: rows.length, dimension: ai.dimension };
}

/* ---------- Search Console export parser ---------- */

const splitCsvLine = (line: string, sep: string) => {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map(s => s.trim());
};

/** "1,234" / "3.2%" / "~" / "-" -> number ("~" and "-" are Search Console's "too few to show" markers). */
const num = (v: string) => {
  const s = (v || '').replace(/[%\s]/g, '').replace(/,(?=\d{3}\b)/g, '');
  if (!s || s === '~' || s === '-' || s === '—') return 0;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/** Normalise dates like 2026-11-03, 11/3/2026, 3 Nov 2026 to YYYY-MM-DD (or return the input). */
const toIsoDate = (v: string) => {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Parse one CSV from Search Console's export of the Generative AI performance report
 * (Performance → Generative AI → Export → CSV; the zip holds Dates.csv, Pages.csv, Countries.csv, Devices.csv).
 * Returns null with a reason when the file doesn't look like that export.
 */
export function parseGscAiExport(text: string, fileName: string): { data: NonNullable<SearchExtras['aiOverview']> } | { error: string } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { error: 'The file is empty. Export the report from Search Console as CSV and choose one of the CSV files inside the zip (for example Dates.csv).' };
  const sep = (lines[0].match(/;/g) || []).length > (lines[0].match(/,/g) || []).length ? ';' : lines[0].includes('\t') ? '\t' : ',';
  const head = splitCsvLine(lines[0], sep).map(h => h.toLowerCase());
  const ci = head.findIndex(h => /click/.test(h));
  const ii = head.findIndex(h => /impression/.test(h));
  const ti = head.findIndex(h => /ctr/.test(h));
  if (ci < 0 && ii < 0) return { error: 'This file has no Clicks or Impressions column. Use a CSV from the Generative AI report export (Dates.csv, Pages.csv, Countries.csv or Devices.csv).' };
  const h0 = head[0] || '';
  const dimension: NonNullable<SearchExtras['aiOverview']>['dimension'] = /date/.test(h0) ? 'date' : /page|url/.test(h0) ? 'page' : /countr/.test(h0) ? 'country' : /device/.test(h0) ? 'device' : /quer/.test(h0) ? 'query' : 'other';
  const rows: GscAiImportRow[] = [];
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line, sep);
    if (!c[0]) continue;
    const clicks = ci >= 0 ? num(c[ci]) : 0;
    const impressions = ii >= 0 ? num(c[ii]) : 0;
    const ctr = ti >= 0 ? num(c[ti]) : impressions ? (clicks / impressions) * 100 : 0;
    rows.push({ key: dimension === 'date' ? toIsoDate(c[0]) : c[0], clicks, impressions, ctr });
  }
  if (!rows.length) return { error: 'No data rows were found in this file.' };
  if (dimension === 'date') rows.sort((a, b) => a.key.localeCompare(b.key));
  else rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  return { data: { importedAt: new Date().toISOString(), fileName: fileName.slice(0, 120), dimension, rows: rows.slice(0, 5000) } };
}
