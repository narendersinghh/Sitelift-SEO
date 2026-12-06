import { AiReferralRow, ExtraSearchType, GscAiDimension, GscAiImport, GscAiImportFilters, GscAiImportRow, SearchDaily, SearchExtras } from '../types';
import { DEFAULT_ZIP_LIMITS, looksLikeZip, readZip } from './zipReader';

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

/**
 * "1,234" / "3.2%" / "~" / "-" -> number ("~" and "-" are Search Console's "too few to show" markers).
 * `euro`: semicolon separated files use "1.234" for thousands and "6,17" for decimals.
 */
const num = (v: string, euro = false) => {
  const t = (v || '').replace(/[%\s\u00a0\u202f]/g, '');
  const s = euro ? t.replace(/\.(?=\d{3}(?:\D|$))/g, '') : t.replace(/,(?=\d{3}\b)/g, '');
  if (!s || s === '~' || s === '-' || s === '—') return 0;
  const n = Number(s.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Normalise dates like 2026-11-03, 11/3/2026, 3 Nov 2026 to YYYY-MM-DD (or return the input). */
const toIsoDate = (v: string) => {
  if (ISO_DATE.test(v)) return v;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Largest number of rows kept per dimension. */
export const AI_IMPORT_MAX_ROWS = 5000;

/** Display order of the dimensions; the first one present becomes `aiOverview` when there is no date series. */
export const AI_DIMENSION_ORDER: GscAiDimension[] = ['date', 'page', 'query', 'country', 'device', 'appearance', 'other'];

export const AI_DIMENSION_NAMES: Record<GscAiDimension, string> = {
  date: 'Dates',
  page: 'Pages',
  query: 'Queries',
  country: 'Countries',
  device: 'Devices',
  appearance: 'Search appearance',
  other: 'Other'
};

/** Dimension from a column header (English and a few common export languages), or null. */
const dimensionOf = (h: string): GscAiDimension | null =>
  /^(date|datum|fecha|data|jour|日付)/.test(h)
    ? 'date'
    : /page|url|seite|p[aá]gina/.test(h)
      ? 'page'
      : /quer|suchanfrage|consulta|requ[eê]te|zoekopdracht/.test(h)
        ? 'query'
        : /countr|^land|pa[ií]s|pays|paese/.test(h)
          ? 'country'
          : /device|ger[aä]t|dispositi|apparaat|appareil/.test(h)
            ? 'device'
            : /appearance|darstellung|aspecto|apparence|aspetto/.test(h)
              ? 'appearance'
              : null;

/** Dimension from a file name such as "Pages.csv" or "export/Queries.csv", or null. */
const dimensionOfFile = (name: string) => dimensionOf((name.split(/[\\/]/).pop() || '').toLowerCase().replace(/\.[a-z]+$/, ''));

const csvLines = (text: string) => text.replace(/^﻿/, '').split(/\r?\n/).filter(l => l.trim());

/** The separator used by the header line: the most frequent of comma, semicolon and tab. */
const detectSep = (header: string) => {
  const count = (c: string) => header.split(c).length - 1;
  const comma = count(','), semi = count(';'), tab = count('\t');
  return tab > comma && tab >= semi ? '\t' : semi > comma ? ';' : ',';
};

export type GscAiFileParse = { kind: 'dimension'; data: GscAiImport } | { kind: 'filters'; filters: GscAiImportFilters } | { kind: 'error'; error: string };

/** Parse "2026-09-01 - 2026-11-30", "Sep 1, 2026 to Nov 30, 2026" etc. into ISO dates, when the value names two dates. */
const dateRangeOf = (value: string): { from: string; to: string } | null => {
  const iso = value.match(/\d{4}-\d{2}-\d{2}/g);
  if (iso && iso.length >= 2) return { from: iso[0] < iso[1] ? iso[0] : iso[1], to: iso[0] < iso[1] ? iso[1] : iso[0] };
  const parts = value.split(/\s+(?:-|–|—|to|bis|al|au)\s+/i);
  if (parts.length === 2) {
    const a = toIsoDate(parts[0].trim()), b = toIsoDate(parts[1].trim());
    if (ISO_DATE.test(a) && ISO_DATE.test(b)) return a <= b ? { from: a, to: b } : { from: b, to: a };
  }
  return null;
};

/**
 * Parse one CSV file of Search Console's Generative AI report export
 * (Performance > Generative AI > Export > Download CSV; the zip holds Dates.csv, Pages.csv, Queries.csv, Countries.csv, Devices.csv and Filters.csv).
 */
export function parseGscAiFile(text: string, fileName: string, importedAt = new Date().toISOString()): GscAiFileParse {
  const lines = csvLines(text);
  const short = fileName.split(/[\\/]/).pop() || fileName;
  if (!lines.length) return { kind: 'error', error: 'The file is empty.' };
  const sep = detectSep(lines[0]);
  const head = splitCsvLine(lines[0], sep).map(h => h.toLowerCase());

  // Filters.csv: "Filter,Value" rows describing what was applied in Search Console.
  if ((/^filt/.test(head[0] || '') && head.length >= 2) || /^filters?\.csv$/i.test(short)) {
    const items: GscAiImportFilters['items'] = [];
    let from: string | undefined, to: string | undefined, dateLabel: string | undefined;
    for (const line of lines.slice(1, 60)) {
      const [name = '', value = ''] = splitCsvLine(line, sep);
      if (!name) continue;
      items.push({ name: name.slice(0, 80), value: value.slice(0, 200) });
      if (/date|datum|fecha|data|période|periode/i.test(name)) {
        dateLabel = value.slice(0, 120);
        const r = dateRangeOf(value);
        if (r) ({ from, to } = r);
      }
    }
    return { kind: 'filters', filters: { fileName: short.slice(0, 120), items, ...(from && to ? { from, to } : {}), ...(dateLabel ? { dateLabel } : {}) } };
  }

  if (lines.length < 2) return { kind: 'error', error: 'The file has a header but no data rows.' };
  const ci = head.findIndex(h => /click|klick|clic/.test(h));
  const ii = head.findIndex(h => /impres|impressie|impression/.test(h));
  const ti = head.findIndex(h => /ctr/.test(h));
  if (ci < 0 && ii < 0) return { kind: 'error', error: 'It has no Clicks or Impressions column, so it is not part of the Generative AI report export.' };
  const dimension: GscAiDimension = dimensionOf(head[0] || '') || dimensionOfFile(short) || 'other';
  const euro = sep === ';';
  const rows: GscAiImportRow[] = [];
  for (const line of lines.slice(1)) {
    const c = splitCsvLine(line, sep);
    if (!c[0]) continue;
    const clicks = ci >= 0 ? num(c[ci], euro) : 0;
    const impressions = ii >= 0 ? num(c[ii], euro) : 0;
    const ctr = ti >= 0 ? num(c[ti], euro) : impressions ? (clicks / impressions) * 100 : 0;
    rows.push({ key: dimension === 'date' ? toIsoDate(c[0]) : c[0].slice(0, 500), clicks, impressions, ctr });
  }
  if (!rows.length) return { kind: 'error', error: 'No data rows were found in this file.' };
  if (dimension === 'date') rows.sort((a, b) => a.key.localeCompare(b.key));
  else rows.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  const data: GscAiImport = { importedAt, fileName: short.slice(0, 120), dimension, rows: rows.slice(0, AI_IMPORT_MAX_ROWS) };
  if (rows.length > AI_IMPORT_MAX_ROWS) data.totalRows = rows.length;
  return { kind: 'dimension', data };
}

/**
 * Parse one CSV from the export into the single-dimension shape used by `aiOverview`.
 * Kept for callers that import a single file.
 */
export function parseGscAiExport(text: string, fileName: string): { data: GscAiImport } | { error: string } {
  const r = parseGscAiFile(text, fileName);
  if (r.kind === 'dimension') return { data: r.data };
  if (r.kind === 'filters') return { error: 'This is the Filters file of the export. Upload it together with the data files (or upload the whole zip).' };
  return { error: r.error };
}

/* ---------- multi-file / zip import ---------- */

/** Every imported dimension of a website's Generative AI import (old saved data only has `aiOverview`). */
export function aiOverviewDimensions(x?: Pick<SearchExtras, 'aiOverview' | 'aiOverviewDims'> | null): Partial<Record<GscAiDimension, GscAiImport>> {
  const all: Partial<Record<GscAiDimension, GscAiImport>> = { ...(x?.aiOverviewDims || {}) };
  if (x?.aiOverview?.rows) all[x.aiOverview.dimension] = x.aiOverview;
  const out: Partial<Record<GscAiDimension, GscAiImport>> = {};
  AI_DIMENSION_ORDER.forEach(d => {
    if (all[d]?.rows) out[d] = all[d];
  });
  return out;
}

/** Date range covered by an import: the Filters file's dates, else the first and last day of the Dates file. */
export function aiImportRange(dims: Partial<Record<GscAiDimension, GscAiImport>>, filters?: GscAiImportFilters): { from?: string; to?: string; label?: string } {
  if (filters?.from && filters.to) return { from: filters.from, to: filters.to, label: filters.dateLabel };
  const keys = (dims.date?.rows || []).map(r => r.key).filter(k => ISO_DATE.test(k));
  if (keys.length) return { from: keys[0], to: keys[keys.length - 1], label: filters?.dateLabel };
  return { label: filters?.dateLabel };
}

export const AI_IMPORT_LIMITS = { ...DEFAULT_ZIP_LIMITS, maxFiles: 20, maxCsvBytes: 25 * 1024 * 1024 };

/** What the import did with each file it was given (or found inside a zip). */
export interface AiImportFileReport {
  name: string;
  /** Zip the file came from. */
  zip?: string;
  ok: boolean;
  dimension?: GscAiDimension | 'filters';
  rows?: number;
  /** Data rows in the file when more than AI_IMPORT_MAX_ROWS (only the top rows are kept). */
  totalRows?: number;
  note?: string;
  reason?: string;
}

export interface AiImportParsed {
  dims: Partial<Record<GscAiDimension, GscAiImport>>;
  filters?: GscAiImportFilters;
  files: AiImportFileReport[];
}

/** The parts of a File the import needs (a browser File or Blob with a name). */
export interface AiImportFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Decode CSV bytes: UTF-8 (with or without BOM) or UTF-16 with a BOM (Excel's "Unicode text"). */
export const decodeCsvBytes = (b: Uint8Array) => {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  return new TextDecoder('utf-8').decode(b).replace(/^﻿/, '');
};

const CSV_NAME = /\.(csv|tsv)$/i;
const yieldToUi = () => new Promise<void>(r => setTimeout(r, 0));

/**
 * Read the files the user picked or dropped: the Search Console zip and / or any number of its CSV files.
 * Never throws: every file gets a line in `files` saying what was read or why it was skipped.
 */
export async function readGscAiFiles(files: AiImportFile[], importedAt = new Date().toISOString(), limits = AI_IMPORT_LIMITS): Promise<AiImportParsed> {
  const out: AiImportParsed = { dims: {}, files: [] };
  let budget = limits.maxTotalBytes;

  const addText = (name: string, text: string, zip?: string) => {
    const r = parseGscAiFile(text, name, importedAt);
    const base = { name: r.kind === 'error' ? name.split(/[\\/]/).pop() || name : r.kind === 'filters' ? r.filters.fileName : r.data.fileName, ...(zip ? { zip } : {}) };
    if (r.kind === 'error') {
      out.files.push({ ...base, ok: false, reason: r.error });
      return;
    }
    if (r.kind === 'filters') {
      if (out.filters) {
        out.files.push({ ...base, ok: false, dimension: 'filters', reason: `a Filters file was already read (${out.filters.fileName})` });
        return;
      }
      out.filters = r.filters;
      out.files.push({ ...base, ok: true, dimension: 'filters', rows: r.filters.items.length });
      return;
    }
    const d = r.data;
    const prev = out.dims[d.dimension];
    if (prev && d.dimension === 'date') {
      // Two date files (e.g. two exports of different months): combine them, the later file wins for a day in both.
      const byDay = new Map(prev.rows.map(x => [x.key, x] as const));
      d.rows.forEach(x => byDay.set(x.key, x));
      const rows = Array.from(byDay.values()).sort((a, b) => a.key.localeCompare(b.key));
      out.dims.date = { ...prev, fileName: `${prev.fileName} + ${d.fileName}`.slice(0, 120), rows: rows.slice(-AI_IMPORT_MAX_ROWS) };
      out.files.push({ ...base, ok: true, dimension: 'date', rows: d.rows.length, note: `combined with ${prev.fileName}` });
      return;
    }
    if (prev) {
      out.files.push({ ...base, ok: false, dimension: d.dimension, reason: `${AI_DIMENSION_NAMES[d.dimension]} were already read from ${prev.fileName}` });
      return;
    }
    out.dims[d.dimension] = d;
    out.files.push({ ...base, ok: true, dimension: d.dimension, rows: d.rows.length, ...(d.totalRows ? { totalRows: d.totalRows } : {}) });
  };

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const name = (f.name || 'file').slice(0, 200);
    if (i >= limits.maxFiles) {
      out.files.push({ name, ok: false, reason: `only ${limits.maxFiles} files can be uploaded at once` });
      continue;
    }
    if (/\.xlsx?$/i.test(name)) {
      out.files.push({ name, ok: false, reason: 'Excel files are not supported; in Search Console choose Export > Download CSV' });
      continue;
    }
    const isZip = /\.zip$/i.test(name);
    if (!isZip && !CSV_NAME.test(name)) {
      out.files.push({ name, ok: false, reason: 'not a CSV or zip file' });
      continue;
    }
    const max = isZip ? limits.maxZipBytes : Math.min(limits.maxCsvBytes, budget);
    if (f.size > max) {
      out.files.push({ name, ok: false, reason: `larger than ${Math.round(max / (1024 * 1024))} MB` });
      continue;
    }
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (isZip || looksLikeZip(bytes)) {
        if (!looksLikeZip(bytes)) {
          out.files.push({ name, ok: false, reason: 'this file is not a valid zip archive' });
          continue;
        }
        const entries = await readZip(
          bytes,
          (entry, path) => (/(^|\/)__MACOSX\//.test(path) || entry.startsWith('._') ? 'macOS metadata file' : CSV_NAME.test(entry) ? true : 'not a CSV file'),
          { ...limits, maxTotalBytes: budget }
        );
        const csv = entries.filter(e => e.data);
        if (!entries.length) out.files.push({ name, ok: false, reason: 'the zip is empty' });
        for (const e of entries) {
          if (e.skipped) {
            if (e.skipped !== 'macOS metadata file') out.files.push({ name: e.path.slice(0, 200), zip: name, ok: false, reason: e.skipped });
            continue;
          }
          budget -= e.data!.length;
          addText(e.name, decodeCsvBytes(e.data!), name);
          await yieldToUi();
        }
        if (entries.length && !csv.length && !out.files.some(r => r.zip === name)) out.files.push({ name, ok: false, reason: 'no CSV files in the zip' });
      } else {
        budget -= bytes.length;
        addText(name, decodeCsvBytes(bytes));
      }
    } catch (e) {
      out.files.push({ name, ok: false, reason: e instanceof Error ? e.message.replace(/\.$/, '') : 'could not be read' });
    }
    await yieldToUi();
  }
  return out;
}

/**
 * Combine a new upload with what is saved. Dimensions in the upload replace the saved ones;
 * the other saved dimensions are kept only when both imports cover the same dates, otherwise everything is replaced.
 * Returns null when the upload holds no data file.
 */
export function mergeAiImport(
  existing: Pick<SearchExtras, 'aiOverview' | 'aiOverviewDims' | 'aiOverviewFilters'> | null | undefined,
  parsed: Pick<AiImportParsed, 'dims' | 'filters'>
): { patch: Pick<SearchExtras, 'aiOverview' | 'aiOverviewDims' | 'aiOverviewFilters'>; kept: GscAiDimension[]; replaced: GscAiDimension[]; replacedAll: boolean } | null {
  const fresh = AI_DIMENSION_ORDER.filter(d => parsed.dims[d]);
  if (!fresh.length) return null;
  const old = aiOverviewDimensions(existing);
  const oldKeys = AI_DIMENSION_ORDER.filter(d => old[d]);
  const a = aiImportRange(old, existing?.aiOverviewFilters);
  const b = aiImportRange(parsed.dims, parsed.filters);
  const sameDates = !!(a.from && a.to && a.from === b.from && a.to === b.to);
  const kept = sameDates ? oldKeys.filter(d => !parsed.dims[d]) : [];
  const merged: Partial<Record<GscAiDimension, GscAiImport>> = {};
  AI_DIMENSION_ORDER.forEach(d => {
    const v = parsed.dims[d] || (kept.includes(d) ? old[d] : undefined);
    if (v) merged[d] = v;
  });
  const order = AI_DIMENSION_ORDER.filter(d => merged[d]);
  const primary = order[0];
  const rest: Partial<Record<GscAiDimension, GscAiImport>> = {};
  order.slice(1).forEach(d => (rest[d] = merged[d]));
  return {
    patch: {
      aiOverview: merged[primary],
      aiOverviewDims: order.length > 1 ? rest : undefined,
      aiOverviewFilters: parsed.filters || (sameDates ? existing?.aiOverviewFilters : undefined)
    },
    kept,
    replaced: oldKeys.filter(d => !kept.includes(d)),
    replacedAll: oldKeys.length > 0 && kept.length === 0
  };
}
