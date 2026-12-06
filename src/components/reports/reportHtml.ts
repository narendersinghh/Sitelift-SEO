import { CompanyProfile, MonthlyReport, ReportBranding, ReportDesign, ReportEditable, ReportPdfOptions, ReportQueryRow, ReportSectionId, Website } from '../../types';
import { fmt, signed } from '../ui/metrics';
import { sectionLabel } from '../../services/reportGenerator';
import {
  esc,
  noDash,
  resolveMeta,
  reportKpiCards,
  dataNotes,
  sectionEmptyNote,
  trendChartSvg,
  trendTotals,
  positionChangeText,
  rankText,
  rankMove,
  visibleSections,
  aiVisibilityCards,
  brandedShare,
  countChange,
  exclusionSets,
  exclusionPath,
  exclusionText,
  prepareReport,
  toneCard,
  HiddenCounts,
  AI_SECTION_MISSING,
  KpiCard,
  Tone,
  ToneFlags,
  rankSourceTag,
  reportRecommendations
} from './reportShared';
import { reportPdfFileName } from './pdf';
import { resolveDesign, resolveBranding, reportPalette, fontLinkHref, REPORT_FONTS, ReportPalette, mixHex, coverDarkStart, coverLogoSurface, logoOnSurface, surfaceTone, SurfaceLogo } from './themes';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */
export interface ReportRenderOptions {
  /** Custom (e.g. AI-generated) designs, searched before the built-in ones. */
  designs?: ReportDesign[];
  /** PDF layout; defaults to report.config.pdf, then A4 portrait with page breaks. */
  pdf?: ReportPdfOptions;
  /** In-app edit mode: editable texts and numbers get a data-edit="<key>" attribute. Never set for exports. */
  editable?: boolean;
}
export const DEFAULT_PDF_OPTIONS: ReportPdfOptions = { orientation: 'portrait', pageBreaks: true };
export const resolvePdfOptions = (report: MonthlyReport, pdf?: ReportPdfOptions): ReportPdfOptions => {
  const p = pdf || report.config.pdf;
  return { orientation: p?.orientation === 'landscape' ? 'landscape' : 'portrait', pageBreaks: p?.pageBreaks !== false };
};
/** A4 page size in mm for an orientation. */
export const pageSizeMm = (o: ReportPdfOptions['orientation']) => (o === 'landscape' ? { w: 297, h: 210 } : { w: 210, h: 297 });

/* ------------------------------------------------------------------ */
/* Edit keys                                                           */
/* ------------------------------------------------------------------ */
/*
 * Every editable text or number has a stable key "<namespace>.<item>[.<field>]":
 * - namespace: the section id, or "cover" / "intro" / "end" for the cover, the introduction and the closing block;
 * - table rows are identified by what they show, never by position: page[<path>], query[<text>], kw[<keyword>],
 *   channel[<name>], source[<name>], surface[<type>], bucket[<key>], task lists done/doing/next[<title>];
 * - list items without an identity (highlights, recommendations) use a short hash of their generated text: hl.<hash>, rec.<hash>.
 * Ids are the normalised texts used by exclusions (lower case, single spaces; paths without origin or trailing slash).
 */
const idPart = (s: string) => s.replace(/[%[\]]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase());
const rowKey = (kind: string, id: string) => `${kind}[${idPart(id)}]`;
const pageKey = (path: string) => rowKey('page', exclusionPath(path));
const textKey = (kind: string, t: string) => rowKey(kind, exclusionText(t));
/** Short stable hash of a text (FNV-1a, base 36), for list items that have no other identity. */
export const textHash = (t: string) => {
  let h = 0x811c9dc5;
  for (const ch of exclusionText(t)) {
    h ^= ch.codePointAt(0) as number;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
};
/** Makes repeated ids unique within one list ("x", "x~2", ...). */
const uniqueIds = () => {
  const seen = new Map<string, number>();
  return (id: string) => {
    const n = (seen.get(id) || 0) + 1;
    seen.set(id, n);
    return n === 1 ? id : `${id}~${n}`;
  };
};

type EditSection = ReportEditable['section'];
type EditOpts = { num?: boolean; multi?: boolean };
/** Edited (or computed) text for `key` within a namespace, escaped; in edit mode wrapped in a data-edit span. */
type Ed = (key: string, label: string, text: string, o?: EditOpts) => string;

const createEditor = (edits: Record<string, string> | undefined, editable: boolean) => {
  const list: ReportEditable[] = [];
  const seen = new Set<string>();
  /** The edit for a full key, or null. */
  const edited = (key: string, multi = false): string | null => {
    const v = edits?.[key];
    if (typeof v !== 'string' || !v.trim()) return null;
    return multi ? v.trim() : v.replace(/\s+/g, ' ').trim();
  };
  const at =
    (section: EditSection, ns: string): Ed =>
    (key, label, text, o = {}) => {
      const full = `${ns}.${key}`;
      const ed = edited(full, o.multi);
      const shown = ed ?? text;
      if (!seen.has(full)) {
        seen.add(full);
        list.push({ key: full, section, label, kind: o.num ? 'number' : 'text', text: noDash(shown) });
      }
      const body = o.multi ? multiline(shown) : esc(shown);
      if (!editable) return body;
      const flags = `${o.num ? ' data-num' : ''}${o.multi ? ' data-multi' : ''}${ed !== null ? ` data-edited title="${esc(`Edited. Original: ${text}`)}"` : ''}`;
      return `<span data-edit="${esc(full)}"${flags}>${body}</span>`;
    };
  /** Plain (unescaped) edited text for a full key, for places that show it without an editor (contents, document title). */
  const value = (key: string, text: string) => edited(key) ?? text;
  return { list, at, value };
};
type Editor = ReturnType<typeof createEditor>;

/* ------------------------------------------------------------------ */
/* Small HTML helpers                                                  */
/* ------------------------------------------------------------------ */
const toneCls = (t: Tone) => (t === 'good' ? 'good' : t === 'bad' ? 'bad' : 'flat');
const toneOf = (diff: number, higherIsBetter = true): Tone => (Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 === higherIsBetter ? 'good' : 'bad');
const note = (text: string, kind: 'info' | 'warn' = 'warn') => (text ? `<div class="note ${kind}">${esc(text)}</div>` : '');
/** Table; columns from `numericFrom` are right aligned, columns in `opt` are hidden on narrow screens. Cells are HTML. */
const table = (head: string[], rows: string[][], o: { numericFrom?: number; opt?: number[]; cls?: string; rawHead?: boolean; rowCls?: (i: number) => string } = {}) => {
  const nf = o.numericFrom ?? 1;
  const cls = (i: number) => [i >= nf ? 'r' : '', o.opt?.includes(i) ? 'opt' : ''].filter(Boolean).join(' ');
  const attr = (i: number) => (cls(i) ? ` class="${cls(i)}"` : '');
  const trCls = (i: number) => {
    const c = o.rowCls?.(i);
    return c ? ` class="${esc(c)}"` : '';
  };
  return `<div class="tbl${o.cls ? ' ' + o.cls : ''}"><table><thead><tr>${head.map((h, i) => `<th${attr(i)}>${o.rawHead ? h : esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((r, ri) => `<tr${trCls(ri)}>${r.map((c, i) => `<td${attr(i)}>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
};
/** Row label cell: `main` is HTML (usually from the editor), `sub` plain text. */
const cell = (main: string, sub?: string) => `<div class="main">${main}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;
const multiline = (t: string) => esc(t).replace(/\r?\n/g, '<br>');
const ALL_EXCLUDED = 'Every row of this table is excluded from this report.';
/** Note shown instead of a table whose rows were all excluded. */
const excludedAll = (before: number, after: number) => (before > 0 && after === 0 ? note(ALL_EXCLUDED, 'info') : '');
/** CSS string literal (for @page margin boxes). */
const cssStr = (s: string) => `"${noDash(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/</g, '\\3c ')}"`;

/* ------------------------------------------------------------------ */
/* Render context                                                      */
/* ------------------------------------------------------------------ */
interface Ctx {
  /** report with tone and exclusions applied */
  r: MonthlyReport;
  /** report with the tone applied, before exclusions (still cleaned) */
  orig: MonthlyReport;
  /** cleaned report before tone and exclusions */
  pre: MonthlyReport;
  flags: ToneFlags;
  ed: Editor;
  p: ReportPalette;
  design: ReportDesign;
  branding: ReportBranding;
  fontB: string;
}

/** Cell helpers bound to a section's editor and the tone (negative changes hidden in positive tone). */
const cellKit = (E: Ed, flags: ToneFlags) => {
  const hideBad = (t: Tone) => t === 'bad' && flags.hideNegativeChanges;
  const num = (key: string, label: string, text: string) => `<div class="num">${E(key, label, text, { num: true })}</div>`;
  /** Value, then "previous → change" (left out when the change is negative in positive tone). */
  const change = (key: string, label: string, cur: number, prev: number, d = 0, o: { pct?: boolean; suffix?: string } = {}) => {
    const diff = cur - prev;
    const t = toneOf(diff);
    const sfx = o.suffix || '';
    const main = num(key, label, fmt(cur, d) + sfx);
    if (hideBad(t)) return main;
    const delta = o.pct && prev ? signed((diff / prev) * 100, 1, '%') : signed(diff, d, sfx);
    return `${main}<div class="sub">${fmt(prev, d)}${sfx} → <b class="${toneCls(t)}">${delta}</b></div>`;
  };
  const position = (key: string, label: string, cur: number, prev: number) => {
    if (!cur) return '<div class="num muted">n/a</div>';
    const main = num(key, label, fmt(cur, 1));
    if (!prev) return `${main}<div class="sub">new</div>`;
    const t = toneOf(prev - cur);
    return hideBad(t) ? main : `${main}<div class="sub">was ${fmt(prev, 1)} <b class="${toneCls(t)}">${positionChangeText(cur, prev)}</b></div>`;
  };
  const count = (key: string, label: string, cur: number, prev: number | null) => {
    const c = countChange(cur, prev);
    const main = num(key, label, fmt(cur));
    if (hideBad(c.tone)) return main;
    return `${main}<div class="sub">${prev === null ? 'prev n/a' : `${fmt(prev)} → <b class="${toneCls(c.tone)}">${esc(c.text)}</b>`}</div>`;
  };
  /** Rank change ("+3", "new", "lost"); empty when negative in positive tone. */
  const rankChange = (key: string, label: string, m: { text: string; tone: Tone }) => (hideBad(m.tone) ? '' : `<b class="${toneCls(m.tone)}">${E(key, label, m.text, { num: true })}</b>`);
  const kpiGrid = (cards: KpiCard[], cls = 'kpis') =>
    cards.length
      ? `<div class="${cls}">${cards
          .map(k => {
            const at = (f: string) => `kpi.${k.key}.${f}`;
            return `<div class="card kpi"><div class="kpi-l">${E(at('label'), `${k.label} label`, k.label)}</div><div class="kpi-v">${E(at('value'), `${k.label} value`, k.value, { num: true })}</div><div class="kpi-f">${
              k.delta ? `<span class="kpi-d ${toneCls(k.tone)}">${E(at('delta'), `${k.label} change`, k.delta, { num: true })}</span>` : ''
            }<span class="kpi-s">${E(at('sub'), `${k.label} note`, k.sub)}</span></div></div>`;
          })
          .join('')}</div>`
      : '';
  return { hideBad, num, change, position, count, rankChange, kpiGrid };
};

/* ------------------------------------------------------------------ */
/* Research sections (Site audit, Competitors, Market analysis)        */
/* ------------------------------------------------------------------ */
type SourceKind = 'measured' | 'third_party' | 'estimated' | 'ai';
const SOURCE_TAGS: Record<SourceKind, { label: string; title: string }> = {
  measured: { label: 'Measured', title: 'Read directly from the crawl, Search Console or the Chrome UX Report.' },
  third_party: { label: 'Third party', title: 'From an outside provider (named next to the label).' },
  estimated: { label: 'Estimated', title: 'Calculated with a model (click-through curve and keyword weights).' },
  ai: { label: 'AI estimate', title: 'Written by AI from the data shown only. Check before use.' }
};
/** Compact source label placed right after a heading or figure ("Measured", "Third party", "Estimated", "AI estimate"). */
const srcTag = (kind: SourceKind, detail?: string) => {
  const t = SOURCE_TAGS[kind];
  return ` <span class="stag st-${kind}" title="${esc(detail ? `${t.title} ${detail}` : t.title)}">${esc(t.label)}${detail ? `<i>${esc(detail)}</i>` : ''}</span>`;
};
/** Section sub-heading with a source label after the text. */
const h3s = (title: string, kind?: SourceKind, detail?: string, extra = '') => `<h3><span>${esc(title)}</span>${kind ? srcTag(kind, detail) : ''}${extra}</h3>`;
const pct01 = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : `${fmt(v * 100, d)}%`);
const pctVal = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : `${fmt(v, d)}%`);
const signedPct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : signed(v, d, '%'));
const posText = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : `#${fmt(v, 1)}`);
const dayText = (iso?: string | null) => {
  if (!iso) return 'n/a';
  const t = new Date(iso.length > 10 ? iso : iso + 'T12:00:00');
  return Number.isNaN(t.getTime()) ? iso.slice(0, 10) : t.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
};
const sevLabel = (s: string) => (s === 'error' ? 'Error' : s === 'warning' ? 'Warning' : 'Notice');
/** A metric card with a source label (value and change are editable numbers). */
const metricCard = (E: Ed, k: ReturnType<typeof cellKit>, o: { key: string; label: string; value: string; kind: SourceKind; detail?: string; delta?: { text: string; tone: Tone } | null; sub?: string }) => {
  const delta = o.delta && o.delta.text !== 'n/a' && !k.hideBad(o.delta.tone) ? `<span class="kpi-d ${toneCls(o.delta.tone)}">${E(`${o.key}.delta`, `${o.label} change`, o.delta.text, { num: true })}</span>` : '';
  return `<div class="card kpi rs-kpi"><div class="kpi-l"><span>${E(`${o.key}.label`, `${o.label} label`, o.label)}</span>${srcTag(o.kind, o.detail)}</div><div class="kpi-v">${E(`${o.key}.value`, `${o.label} value`, o.value, { num: true })}</div><div class="kpi-f">${delta}${
    o.sub ? `<span class="kpi-s">${E(`${o.key}.sub`, `${o.label} note`, o.sub)}</span>` : ''
  }</div></div>`;
};
const ratingPill = (r: string | null | undefined) =>
  r === 'good' ? '<span class="pill win">Good</span>' : r === 'ni' ? '<span class="pill warn" title="Needs improvement">Needs work</span>' : r === 'poor' ? '<span class="pill loss">Poor</span>' : '';

const siteAuditBody = (c: Ctx): string => {
  const a = c.r.snapshotData.siteAudit;
  if (!a) return note('No site audit data was kept with this report.', 'info');
  const E = c.ed.at('site_audit', 'site_audit');
  const k = cellKit(E, c.flags);
  const scoreDelta = a.previousScore !== null ? { text: signed(a.score - a.previousScore, 0), tone: toneOf(a.score - a.previousScore) } : null;
  const prevLine = a.previousScore !== null ? `was ${fmt(a.previousScore)}${a.previousRunDate ? ` on ${dayText(a.previousRunDate)}` : ''}` : 'First audit: no change yet';
  const cards = [
    metricCard(E, k, { key: 'score', label: 'Health score', value: `${fmt(a.score)} / 100`, kind: 'measured', delta: scoreDelta, sub: k.hideBad(scoreDelta?.tone || 'none') ? '' : prevLine }),
    metricCard(E, k, { key: 'errors', label: 'Errors', value: fmt(a.counts.error), kind: 'measured', sub: `${fmt(a.types.error)} issue ${a.types.error === 1 ? 'type' : 'types'}` }),
    metricCard(E, k, { key: 'warnings', label: 'Warnings', value: fmt(a.counts.warning), kind: 'measured', sub: `${fmt(a.types.warning)} issue ${a.types.warning === 1 ? 'type' : 'types'}` }),
    metricCard(E, k, { key: 'notices', label: 'Notices', value: fmt(a.counts.notice), kind: 'measured', sub: `${fmt(a.types.notice)} issue ${a.types.notice === 1 ? 'type' : 'types'}` })
  ].join('');
  const crawl = `<p class="caption">${esc(`Audit finished ${dayText(a.runDate)} · ${fmt(a.pagesCrawled)} pages crawled, ${fmt(a.indexablePages)} indexable`)}${a.home ? ` · ${esc(a.home.replace(/^https?:\/\//, '').replace(/\/$/, ''))}` : ''}.</p>${
    a.partial ? note('This audit was stopped before it finished, so it covers part of the site.', 'info') : ''
  }`;
  const cats = a.categories.length
    ? `${h3s('Category scores', 'measured')}<div class="bars rs-bars">${[...a.categories]
        .sort((x, y) => x.score - y.score)
        .map(ct => {
          const key = rowKey('cat', ct.id);
          const counts = [ct.error ? `${fmt(ct.error)} E` : '', ct.warning ? `${fmt(ct.warning)} W` : '', ct.notice ? `${fmt(ct.notice)} N` : ''].filter(Boolean).join(' · ');
          return `<div class="bar"><span class="bl">${E(`${key}.label`, `Category: ${ct.label}`, ct.label)}</span><span class="bt"><span style="width:${Math.max(0, Math.min(100, ct.score)).toFixed(1)}%;background:${
            ct.score >= 90 ? c.p.good : ct.score >= 70 ? c.p.primaryInk : c.p.bad
          }"></span></span><span class="bv">${E(`${key}.score`, `${ct.label} score`, fmt(ct.score), { num: true })}${counts ? `<small>${esc(counts)}</small>` : ''}</span></div>`;
        })
        .join('')}</div><p class="caption">Score per category out of 100 (lowest first). E = errors, W = warnings, N = notices.</p>`
    : '';
  const issues = a.topIssues.length
    ? `${h3s('Top issues', 'measured')}${table(
        ['Issue', 'Severity', 'Count', 'Status'],
        a.topIssues.map(i => {
          const key = rowKey('issue', i.id);
          const diff = i.count - i.previousCount;
          const t = toneOf(-diff);
          const was = !a.previousRunDate ? '' : i.status === 'new' ? 'not found before' : k.hideBad(t) ? '' : `was ${fmt(i.previousCount)}${diff ? ` <b class="${toneCls(t)}">${signed(diff)}</b>` : ''}`;
          return [
            cell(E(`${key}.title`, `Issue: ${i.title}`, i.title), i.categoryLabel),
            `<span class="pill sev-${esc(i.severity)}">${sevLabel(i.severity)}</span>`,
            `${k.num(`${key}.count`, `Count for ${i.title}`, fmt(i.count))}${was ? `<div class="sub">${was}</div>` : ''}`,
            !a.previousRunDate ? '<span class="pill">Found</span>' : `<span class="pill${i.status === 'new' ? ' loss' : ''}">${i.status === 'new' ? 'New' : 'Persisting'}</span>`
          ];
        }),
        { numericFrom: 2, opt: [1] }
      )}`
    : `${h3s('Top issues', 'measured')}${note('The audit found no issues.', 'info')}`;
  const cmp = a.compare;
  const fixedIds = uniqueIds();
  const fixed =
    a.previousRunDate || a.fixedIssues.length
      ? `${h3s('Fixed since the previous audit', 'measured')}${
          a.fixedIssues.length
            ? `<ul class="tasks rs-list">${a.fixedIssues
                .map(f => `<li><div class="main">${E(`${fixedIds(rowKey('fixed', f.id))}.title`, `Fixed: ${f.title}`, f.title)} <span class="pill win">Fixed</span></div><div class="sub">${esc(`${sevLabel(f.severity)} · ${fmt(f.previousCount)} before`)}</div></li>`)
                .join('')}</ul>`
            : note('No issue type was fixed since the previous audit.', 'info')
        }${
          cmp ? `<p class="caption">${esc(`Compared with the previous audit: ${fmt(cmp.fixedTypes)} issue types fixed (${fmt(cmp.fixedInstances)} instances), ${fmt(cmp.newTypes)} new (${fmt(cmp.newInstances)} instances), ${fmt(cmp.persistingTypes)} persisting.`)}</p>` : ''
        }`
      : '';
  const cwvRow = (label: string, v: NonNullable<typeof a.cwv.phone> | null) => {
    if (!v) return [cell(esc(label)), '<span class="muted">n/a</span>', '<span class="muted">n/a</span>', '<span class="muted">n/a</span>'];
    const m = (n: number | null, r: string | null, f: (x: number) => string) => (n === null ? '<span class="muted">n/a</span>' : `<div class="num">${esc(f(n))}</div><div>${ratingPill(r)}</div>`);
    return [
      `<div class="main">${esc(label)}</div><div>${v.passed ? '<span class="pill win">Passed</span>' : '<span class="pill loss">Not passed</span>'}</div>`,
      m(v.lcpMs, v.lcpRating, x => `${fmt(x / 1000, 1)} s`),
      m(v.inpMs, v.inpRating, x => `${fmt(x)} ms`),
      m(v.cls, v.clsRating, x => fmt(x, 2))
    ];
  };
  const cw = a.cwv;
  const psi = cw.psiMobile !== null || cw.psiDesktop !== null ? `<p class="caption">PageSpeed Insights lab score: mobile <b>${E('psi.mobile', 'PageSpeed mobile score', fmt(cw.psiMobile), { num: true })}</b>, desktop <b>${E('psi.desktop', 'PageSpeed desktop score', fmt(cw.psiDesktop), { num: true })}</b> (average of ${fmt(cw.psiUrls)} ${cw.psiUrls === 1 ? 'URL' : 'URLs'}).${srcTag('measured', 'PageSpeed Insights')}</p>` : '';
  const vitals = `${h3s('Core Web Vitals', 'measured', 'Chrome UX Report')}${
    cw.available
      ? `${cw.phone || cw.desktop ? table(['Device', 'LCP', 'INP', 'CLS'], [cwvRow('Phone', cw.phone), cwvRow('Desktop', cw.desktop)], { numericFrom: 1 }) : note(cw.note || 'No field data for this site.', 'info')}${psi}<p class="caption">Field data of real Chrome users over 28 days for the whole site. Good: LCP up to 2.5 s, INP up to 200 ms, CLS up to 0.1. Needs work: Google's “needs improvement” band.</p>`
      : note(cw.note || 'No speed data in this audit.', 'info')
  }`;
  const ix = a.indexing;
  const ixCards = (
    [
      ['inspected', 'URLs inspected', ix.inspected],
      ['indexed', 'Indexed', ix.indexed],
      ['notIndexed', 'Not indexed', ix.notIndexed],
      ['canonical', 'Canonical mismatch', ix.canonicalMismatch],
      ['rich', 'Rich result issues', ix.richIssues]
    ] as [string, string, number][]
  )
    .map(([key, label, v]) => `<div class="card"><b>${E(`ix.${key}`, label, fmt(v), { num: true })}</b> ${esc(label)}</div>`)
    .join('');
  const indexing = `${h3s('Indexing', 'measured', 'Search Console URL Inspection')}${
    ix.available
      ? `<div class="mini rs-mini">${ixCards}</div>${
          ix.coverage.length ? `<p class="caption">${esc('Coverage: ' + ix.coverage.slice(0, 6).map(x => `${x.state} (${fmt(x.count)})`).join(', '))}.</p>` : ''
        }`
      : note(ix.note || 'Indexing was not checked in this audit.', 'info')
  }`;
  return `<div class="kpis">${cards}</div>${crawl}${cats}${issues}${fixed}${vitals}${indexing}<p class="caption fine">${E('scoreNote', 'Score note', a.scoreNote, { multi: true })}</p>`;
};

const competitorsBody = (c: Ctx): string => {
  const d = c.r.snapshotData.competitors;
  if (!d) return note('No competitor analysis data was kept with this report.', 'info');
  const o = c.orig.snapshotData.competitors;
  const E = c.ed.at('competitors', 'competitors');
  const k = cellKit(E, c.flags);
  const prov = d.provider || 'SERP provider';
  const site = d.shareOfVoice.find(x => x.isSite);
  const sovTone = (v: number | null) => (v === null ? 'none' : toneOf(v));
  const cards = [
    metricCard(E, k, {
      key: 'sov',
      label: 'Share of voice',
      value: pct01(site?.sov ?? null),
      kind: 'estimated',
      delta: site && site.change !== null ? { text: `${signed(site.change * 100, 1)} pt`, tone: sovTone(site.change) } : null,
      sub: d.previousRunDate ? `since ${dayText(d.previousRunDate)}` : 'First run: no change yet'
    }),
    metricCard(E, k, { key: 'top10', label: 'Keywords in top 10', value: site ? `${fmt(site.top10)} / ${fmt(d.keywordsCounted)}` : 'n/a', kind: 'third_party', detail: prov, sub: site ? `${fmt(site.top3)} in the top 3` : '' }),
    metricCard(E, k, { key: 'gaps', label: 'Keyword gaps', value: fmt(d.gapCount), kind: 'third_party', detail: prov, sub: 'A competitor is top 10, this site is not in the top 20' }),
    metricCard(E, k, { key: 'aio', label: 'AI Overviews', value: `${fmt(d.aioCount)} / ${fmt(d.keywordsCounted)}`, kind: 'third_party', detail: prov, sub: 'Sampled keywords showing one' })
  ].join('');
  const hasDr = d.shareOfVoice.some(x => typeof x.dr === 'number' && Number.isFinite(x.dr));
  const sovRows = d.shareOfVoice.map(x => {
    const key = rowKey('domain', exclusionText(x.domain));
    const ch = x.change !== null && !k.hideBad(sovTone(x.change)) ? `<div class="sub"><b class="${toneCls(sovTone(x.change))}">${signed(x.change * 100, 1)} pt</b></div>` : '';
    return [
      `<div class="main">${E(`${key}.label`, `Domain: ${x.domain}`, x.domain)}${x.isSite ? ' <span class="pill site">This site</span>' : ''}</div>${x.label && x.label !== x.domain ? `<div class="sub">${esc(x.label)}</div>` : ''}`,
      `${k.num(`${key}.sov`, `Share of voice of ${x.domain}`, pct01(x.sov))}${ch}`,
      k.num(`${key}.top3`, `Top 3 keywords of ${x.domain}`, fmt(x.top3)),
      k.num(`${key}.top10`, `Top 10 keywords of ${x.domain}`, fmt(x.top10)),
      x.avgPosition === null ? '<span class="muted">n/a</span>' : k.num(`${key}.avg`, `Average position of ${x.domain}`, fmt(x.avgPosition, 1)),
      ...(hasDr ? [typeof x.dr === 'number' ? k.num(`${key}.dr`, `Domain Rating of ${x.domain}`, fmt(x.dr)) : '<span class="muted">n/a</span>'] : [])
    ];
  });
  const sovHead = ['Domain', `Share of voice${srcTag('estimated')}`, `Top 3${srcTag('third_party')}`, 'Top 10', 'Avg pos.', ...(hasDr ? [`DR${srcTag('third_party', 'Ahrefs')}`] : [])];
  const sov = `${h3s('Share of voice', 'estimated', 'CTR model')}${
    d.shareOfVoice.length
      ? table(sovHead, sovRows, { opt: hasDr ? [2, 4, 5] : [2], rawHead: true, rowCls: i => (d.shareOfVoice[i].isSite ? 'hl' : '') })
      : note('No domains were found in the sampled results.', 'info')
  }${hasDr ? '<p class="caption">DR: <a href="https://ahrefs.com/" rel="noopener">Domain Rating by Ahrefs</a>.</p>' : ''}`;
  const gapIds = uniqueIds();
  const gaps = `${h3s('Top keyword gaps', 'third_party', prov)}${
    d.topGaps.length
      ? table(
          ['Keyword', 'Competitor', 'Their pos.', 'This site'],
          d.topGaps.map(g => {
            const key = gapIds(textKey('gap', g.keyword));
            return [
              cell(E(`${key}.label`, `Gap keyword: ${g.keyword}`, g.keyword), `${fmt(g.competitorsInTop10)} ${g.competitorsInTop10 === 1 ? 'competitor' : 'competitors'} in the top 10`),
              `<div class="main">${esc(g.competitor)}</div>`,
              k.num(`${key}.them`, `Competitor position for ${g.keyword}`, `#${fmt(g.competitorPosition)}`),
              g.sitePosition ? k.num(`${key}.site`, `Site position for ${g.keyword}`, `#${fmt(g.sitePosition)}`) : '<span class="muted">not in top 20</span>'
            ];
          }),
          { numericFrom: 2, opt: [1] }
        )
      : excludedAll(o?.topGaps.length || 0, 0) || note('No keyword gaps in the sample.', 'info')
  }${d.gapCount > d.topGaps.length ? `<p class="caption">${esc(`Showing ${fmt(d.topGaps.length)} of ${fmt(d.gapCount)} gaps, the ones with the most search impressions first.`)}</p>` : ''}`;
  const winIds = uniqueIds();
  const wins = `${h3s('Top wins', 'third_party', prov)}${
    d.topWins.length
      ? table(
          ['Keyword', 'This site', 'Next competitor', 'Their pos.'],
          d.topWins.map(w => {
            const key = winIds(textKey('win', w.keyword));
            return [
              cell(E(`${key}.label`, `Win keyword: ${w.keyword}`, w.keyword)),
              w.sitePosition ? k.num(`${key}.site`, `Site position for ${w.keyword}`, `#${fmt(w.sitePosition)}`) : '<span class="muted">n/a</span>',
              `<div class="main">${esc(w.competitor || 'n/a')}</div>`,
              w.competitorPosition ? k.num(`${key}.them`, `Competitor position for ${w.keyword}`, `#${fmt(w.competitorPosition)}`) : '<span class="muted">not in top 20</span>'
            ];
          }),
          { numericFrom: 1, opt: [2] }
        )
      : excludedAll(o?.topWins.length || 0, 0) || note('No keyword where this site beats every competitor in the sample.', 'info')
  }`;
  const f = d.featureOwnership;
  const owners = f.snippetOwners.slice(0, 6);
  const features = `${h3s('SERP features', 'third_party', prov)}${
    f.features.length
      ? table(
          ['Feature', 'Keywords', 'Share'],
          [...f.features]
            .sort((x, y) => y.keywords - x.keywords)
            .map(x => {
              const key = rowKey('feature', x.feature);
              return [cell(E(`${key}.label`, `Feature: ${x.label}`, x.label)), k.num(`${key}.count`, `Keywords with ${x.label}`, fmt(x.keywords)), k.num(`${key}.share`, `Share with ${x.label}`, pct01(x.share, 0))];
            })
        )
      : note('No SERP features were recorded in the sample.', 'info')
  }${
    owners.length
      ? `<p class="caption">Featured snippet owners: ${owners.map(w => `${w.isSite ? '<b>' : ''}${esc(w.domain)} (${fmt(w.count)})${w.isSite ? '</b>' : ''}`).join(', ')}.</p>`
      : ''
  }`;
  const sample = `<p class="caption">${esc(
    `Run ${dayText(d.runDate)} · sample of ${fmt(d.sampleSize)} keywords, ${fmt(d.keywordsCounted)} counted · ${prov}, ${(d.market?.country || '').toUpperCase() || 'n/a'}, ${d.market?.device || 'n/a'}`
  )}.</p>`;
  return `<div class="kpis">${cards}</div>${sample}${sov}${gaps}${wins}${features}<p class="caption fine">${E('method', 'Method note', d.methodNote, { multi: true })}</p>`;
};

const INTENT_LABELS: Record<string, string> = { informational: 'Informational', commercial: 'Commercial', transactional: 'Transactional', navigational: 'Navigational', unclear: 'Mixed intent' };
const QUESTION_STATUS: Record<string, string> = { ranking: 'Ranking', new: 'Not covered yet', competitor: 'A competitor ranks' };

const marketAnalysisBody = (c: Ctx): string => {
  const m = c.r.snapshotData.marketAnalysis;
  if (!m) return note('No market analysis data was kept with this report.', 'info');
  const E = c.ed.at('market_analysis', 'market_analysis');
  const k = cellKit(E, c.flags);
  const dm = m.demand;
  const pctTone = (v: number | null): Tone => (v === null ? 'none' : toneOf(v));
  const cards = [
    metricCard(E, k, {
      key: 'demand',
      label: 'Non-brand impressions',
      value: fmt(dm.nonBrandImpressions),
      kind: 'measured',
      detail: 'Search Console',
      delta: dm.nonBrandChangePct !== null ? { text: signedPct(dm.nonBrandChangePct), tone: pctTone(dm.nonBrandChangePct) } : null,
      sub: dm.nonBrandImpressionsPrev !== null ? `vs ${fmt(dm.nonBrandImpressionsPrev)}` : 'No previous period'
    }),
    metricCard(E, k, { key: 'yoy', label: 'Year over year', value: signedPct(dm.nonBrandYoyPct), kind: 'measured', sub: 'Non-brand impressions, last 90 days' }),
    metricCard(E, k, {
      key: 'slope',
      label: 'Trend',
      value: signedPct(dm.slopePctPer30d),
      kind: 'measured',
      sub: `per 30 days${dm.slopePrevPctPer30d === null ? '' : `, was ${signed(dm.slopePrevPctPer30d, 1, '%')}`}`
    }),
    metricCard(E, k, { key: 'brand', label: 'Brand share of clicks', value: pctVal(dm.brandSharePct), kind: 'measured', sub: dm.nonBrandClicks !== null ? `${fmt(dm.nonBrandClicks)} non-brand clicks` : '' })
  ].join('');
  const split =
    dm.clicksChangeDemand !== null && dm.clicksChangePerformance !== null
      ? `<p class="caption">${esc(`Change in clicks explained by demand: ${signed(dm.clicksChangeDemand)}; by the site's own performance (rankings and CTR): ${signed(dm.clicksChangePerformance)}.`)}${srcTag('measured')}</p>`
      : '';
  const period = `<p class="caption">${esc(
    `${dayText(m.period.start)} to ${dayText(m.period.end)} (${fmt(m.period.days)} days)${m.period.prevStart && m.period.prevEnd ? ` compared with ${dayText(m.period.prevStart)} to ${dayText(m.period.prevEnd)}` : ''} · ${m.sourceLabel} · ${fmt(m.historyDays)} days of history`
  )}.</p>`;
  const topicTable = (rows: typeof m.growingTopics, kind: string) => {
    const ids = uniqueIds();
    return table(
      ['Topic', 'Impressions', 'Clicks'],
      rows.map(t => {
        const key = ids(textKey(kind, t.label));
        const ch = t.changePct !== null && !k.hideBad(pctTone(t.changePct)) ? `<div class="sub">${t.impressionsPrev !== null ? `${fmt(t.impressionsPrev)} → ` : ''}<b class="${toneCls(pctTone(t.changePct))}">${signedPct(t.changePct)}</b></div>` : '';
        return [cell(E(`${key}.label`, `Topic: ${t.label}`, t.label), INTENT_LABELS[t.intent] || t.intent), `${k.num(`${key}.impr`, `Impressions for ${t.label}`, fmt(t.impressions))}${ch}`, k.num(`${key}.clicks`, `Clicks for ${t.label}`, fmt(t.clicks))];
      }),
      { opt: [2] }
    );
  };
  const growing = `<div>${h3s('Growing topics', 'measured')}${m.growingTopics.length ? topicTable(m.growingTopics, 'up') : note('No topic grew clearly in this period.', 'info')}</div>`;
  const declining = c.flags.hideDeclines ? '' : `<div>${h3s('Declining topics', 'measured')}${m.decliningTopics.length ? topicTable(m.decliningTopics, 'down') : note('No topic declined clearly in this period.', 'info')}</div>`;
  const topics = declining ? `<div class="two even">${growing}${declining}</div>` : growing;
  const s = m.seasonality;
  const months = (list: { month: string; index: number }[]) => list.map(x => `${esc(x.month)} (${fmt(x.index, 2)})`).join(', ') || 'none';
  const season = `${h3s('Seasonality', 'measured', '', s?.provisional ? ' <span class="pill warn">Provisional</span>' : '')}${
    s
      ? `<div class="split"><div class="card"><div class="kpi-l">Peak months</div><div class="rs-months">${months(s.peaks)}</div></div><div class="card"><div class="kpi-l">Low months</div><div class="rs-months">${months(s.lows)}</div></div></div><p class="caption">${esc(
          `Index 1.00 = an average month (impressions after removing the long-term trend). Based on ${fmt(s.monthsCovered)} months of data.`
        )}${s.provisional ? ' Provisional: under 24 months of data, so one unusual year can shift a month.' : ''}</p>`
      : note('Not enough history to show seasonality yet.', 'info')
  }`;
  const oppIds = uniqueIds();
  const target = m.opportunities[0]?.targetPosition;
  const opps = `${h3s('Top opportunities', 'estimated', 'CTR model')}${
    m.opportunities.length
      ? `${table(
          ['Topic', 'Extra clicks', 'Impressions', 'Position'],
          m.opportunities.map(t => {
            const key = oppIds(textKey('opp', t.label));
            return [
              cell(E(`${key}.label`, `Opportunity: ${t.label}`, t.label), INTENT_LABELS[t.intent] || t.intent),
              `${k.num(`${key}.gain`, `Estimated extra clicks for ${t.label}`, `+${fmt(t.opportunityClicks)}`)}`,
              k.num(`${key}.impr`, `Impressions for ${t.label}`, fmt(t.impressions)),
              t.position === null ? '<span class="muted">n/a</span>' : k.num(`${key}.pos`, `Position for ${t.label}`, fmt(t.position, 1))
            ];
          }),
          { opt: [2] }
        )}<p class="caption">${esc(`Estimated extra clicks over ${fmt(m.period.days)} days if the topic reached position ${target ?? 'n/a'}, from a click-through model. Impressions and positions are measured.`)}</p>`
      : note('No topic has a sizeable click opportunity right now.', 'info')
  }`;
  const qIds = uniqueIds();
  const anyVolume = m.questions.some(q => q.volume !== null);
  const questions = `${h3s('Top questions', 'measured', '', anyVolume ? srcTag('third_party', 'search volume') : '')}${
    m.questions.length
      ? `<ul class="tasks rs-list">${m.questions
          .map(q => {
            const key = qIds(textKey('q', q.text));
            const meta = [QUESTION_STATUS[q.status] || q.status, q.position !== null ? `position ${fmt(q.position, 1)}` : '', q.volume !== null ? `${fmt(q.volume)} searches a month (third party)` : ''].filter(Boolean).join(' · ');
            return `<li><div class="main">${E(`${key}.text`, `Question: ${q.text}`, q.text)}</div><div class="sub">${esc(meta)}</div></li>`;
          })
          .join('')}</ul>`
      : note('No questions were found in the search data yet.', 'info')
  }`;
  const b = m.brief;
  const briefList = (title: string, items: string[], kind: string) => {
    if (!items.length) return '';
    const ids = uniqueIds();
    return `<div><div class="kpi-l">${esc(title)}</div><ul class="bullets">${items.map((t, i) => `<li>${E(`brief.${kind}.${ids(textHash(t))}`, `${title} ${i + 1}`, t)}</li>`).join('')}</ul></div>`;
  };
  const sizing = b?.sizing?.length
    ? `<ul class="bullets">${b.sizing
        .slice(0, 6)
        .map(x => {
          const range = x.low !== null && x.high !== null ? ` (range ${fmt(x.low)} to ${fmt(x.high)})` : '';
          return `<li>${esc(`${x.label}: ${x.value === null ? 'n/a' : fmt(x.value)}${x.unit ? ` ${x.unit}` : ''}${range}, ${x.confidence} confidence`)}</li>`;
        })
        .join('')}</ul>`
    : '';
  const brief = b
    ? `${h3s('AI brief', 'ai')}<div class="card rs-brief">${b.summary ? `<p class="prose">${E('brief.summary', 'AI brief summary', b.summary, { multi: true })}</p>` : ''}<div class="two even">${briefList('Opportunities', b.opportunities, 'opp')}${briefList(
        'Risks',
        b.risks,
        'risk'
      )}</div>${sizing ? `<div class="kpi-l">Sizing</div>${sizing}` : ''}<p class="caption">${esc(`AI estimate written ${dayText(b.generatedAt)} from the market data only. Check before use.`)}</p></div>`
    : '';
  const caveats = m.caveats.length ? `<ul class="fine-list">${m.caveats.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
  return `<div class="kpis">${cards}</div>${period}${split}${dm.breakNote ? note(dm.breakNote, 'info') : ''}${topics}${season}${opps}${questions}${brief}<div class="fine">${E('method', 'Method note', m.method, { multi: true })}${caveats}</div>`;
};

/* ------------------------------------------------------------------ */
/* Section bodies                                                      */
/* ------------------------------------------------------------------ */
const sectionBody = (id: ReportSectionId, c: Ctx): string => {
  const r = c.r;
  const s = r.snapshotData;
  const o = c.orig.snapshotData;
  const n = dataNotes(c.orig);
  const empty = sectionEmptyNote(id, c.orig);
  const p = c.p;
  const E = c.ed.at(id, id);
  const k = cellKit(E, c.flags);
  const label = (key: string, text: string, what: string) => E(`${key}.label`, `${what}: ${text}`, text);
  const queryTable = (rows: ReportQueryRow[]) =>
    table(
      ['Query', 'Clicks', 'Impressions', 'CTR', 'Position'],
      rows.map(q => {
        const key = textKey('query', q.query);
        return [
          `<div class="main">${label(key, q.query, 'Query')}${q.isBranded ? ' <span class="pill">brand</span>' : ''}</div>`,
          k.change(`${key}.clicks`, `Clicks for ${q.query}`, q.clicks, q.prevClicks),
          k.num(`${key}.impressions`, `Impressions for ${q.query}`, fmt(q.impressions)),
          k.num(`${key}.ctr`, `CTR for ${q.query}`, `${fmt(q.ctr, 1)}%`),
          k.position(`${key}.position`, `Position for ${q.query}`, q.position, q.prevPosition)
        ];
      }),
      { opt: [2, 3] }
    );
  switch (id) {
    case 'summary': {
      const hl = uniqueIds();
      return `${k.kpiGrid(reportKpiCards(r))}
        <p class="caption">${esc(s.period.label)} compared with ${esc(s.period.prevLabel)}. Clicks, impressions, CTR and position from Google Search Console; sessions from Google Analytics 4; positions of tracked keywords from rank checks. Avg position: ▲ = moved up.</p>
        ${s.narrative.length ? `<h3>Highlights</h3><ul class="bullets">${s.narrative.map((b, i) => `<li>${E(`hl.${hl(textHash(b))}`, `Highlight ${i + 1}`, b)}</li>`).join('')}</ul>` : ''}
        ${s.aiSummary ? `<h3>Analyst summary</h3><p class="prose">${E('analyst', 'Analyst summary', s.aiSummary, { multi: true })}</p>` : ''}`;
    }
    case 'traffic': {
      if (empty) return note(empty);
      const chart = (pick: 'sessions' | 'clicks', title: string, missing: string) => {
        const cur = trendTotals(s.trend.cur, pick);
        const prev = trendTotals(s.trend.prev, pick);
        if (cur === null) return `<div class="card chart"><h3>${title}</h3>${note(missing)}</div>`;
        return `<div class="card chart"><h3>${title}</h3>${trendChartSvg({
          cur: s.trend.cur,
          prev: s.trend.prev,
          pick,
          color: p.primaryInk,
          gridColor: p.hair,
          textColor: p.muted,
          prevColor: p.faint,
          fontFamily: c.fontB,
          ariaLabel: `${title} by day`
        })}
          <div class="legend"><span><i style="background:${p.primaryInk}"></i>${esc(s.period.label)}: <b>${E(`total.${pick}`, `${title}: total`, fmt(cur), { num: true })}</b></span><span><i class="dash"></i>${esc(
            s.period.prevLabel
          )}: <b>${prev === null ? 'no data' : fmt(prev)}</b></span></div></div>`;
      };
      return `<div class="charts">${chart('sessions', 'Sessions per day', n.ga)}${chart('clicks', 'Organic clicks per day', n.gsc)}</div>
        <p class="caption">Day of month on the horizontal axis. Solid line: this month; dashed: previous month.</p>
        ${
          s.channels.length
            ? `<h3>Sessions by channel</h3>${table(
                ['Channel', 'Sessions', 'Share'],
                s.channels.map(ch => {
                  const key = textKey('channel', ch.channel);
                  return [cell(label(key, ch.channel, 'Channel')), k.change(`${key}.sessions`, `Sessions from ${ch.channel}`, ch.sessions, ch.prevSessions, 0, { pct: true }), k.num(`${key}.share`, `Share of ${ch.channel}`, `${fmt(ch.sharePct, 1)}%`)];
                })
              )}`
            : ''
        }`;
    }
    case 'topPages':
      if (empty) return note(empty);
      return `${n.ga ? note(n.ga, 'info') : ''}${n.gsc ? note(n.gsc, 'info') : ''}${
        excludedAll(o.topPages.length, s.topPages.length) ||
        table(
          ['Page', 'Clicks', 'Sessions', 'Position'],
          s.topPages.map(pg => {
            const key = pageKey(pg.path);
            return [
              cell(label(key, pg.path, 'Page'), pg.category),
              k.change(`${key}.clicks`, `Clicks for ${pg.path}`, pg.clicks, pg.prevClicks),
              k.change(`${key}.sessions`, `Sessions for ${pg.path}`, pg.sessions, pg.prevSessions),
              k.position(`${key}.position`, `Position for ${pg.path}`, pg.position, pg.prevPosition)
            ];
          }),
          { opt: [3] }
        )
      }`;
    case 'topQueries': {
      if (empty) return note(empty);
      const b = s.brandSplit;
      const total = b ? b.branded.clicks + b.nonBranded.clicks : 0;
      const splitCard = (key: 'nonBranded' | 'branded', title: string) => {
        const v = b ? b[key] : null;
        if (!v) return '';
        const was = k.hideBad(toneOf(v.clicks - v.prevClicks)) ? '' : ` · was ${fmt(v.prevClicks)}`;
        return `<div class="card"><div class="kpi-l">${esc(title)}</div><div class="kpi-v">${E(`split.${key}`, title, fmt(v.clicks), { num: true })}</div><div class="kpi-s">${fmt((v.clicks / total) * 100, 0)}% of clicks${was}</div></div>`;
      };
      const split =
        b && total > 0
          ? `<div class="split">${splitCard('nonBranded', 'Non-branded clicks')}${splitCard('branded', 'Branded clicks')}</div>
             <p class="caption">Branded = the query contains ${(s.dataStatus.brandTerms || []).map(t => `“${esc(t)}”`).join(', ') || 'a brand term'}.</p>`
          : '';
      const hasBrand = o.topBrandedQueries.length > 0;
      return hasBrand
        ? `${split}<h3>Non-branded queries</h3>${
            s.topNonBrandedQueries.length ? queryTable(s.topNonBrandedQueries) : excludedAll(o.topNonBrandedQueries.length, 0) || note('No non-branded queries received impressions.', 'info')
          }<h3>Branded queries</h3>${s.topBrandedQueries.length ? queryTable(s.topBrandedQueries) : excludedAll(o.topBrandedQueries.length, 0)}`
        : `${split}${excludedAll(o.topQueries.length, s.topQueries.length) || queryTable(s.topQueries)}`;
    }
    case 'keywords': {
      if (empty) return note(empty);
      const kw = s.keywords;
      const maxB = Math.max(1, ...kw.buckets.map(bk => bk.count));
      const bars = kw.buckets
        .map(bk => {
          const t = bk.prevCount === null ? 'none' : toneOf(bk.count - bk.prevCount, bk.key !== 'none');
          const delta = bk.prevCount !== null && !k.hideBad(t) ? ` <small class="${toneCls(t)}">${signed(bk.count - bk.prevCount)}</small>` : '';
          return `<div class="bar"><span class="bl">${esc(bk.label)}</span><span class="bt"><span style="width:${((bk.count / maxB) * 100).toFixed(1)}%;background:${bk.key === 'none' ? p.faint : p.primaryInk}"></span></span><span class="bv">${E(
            `${rowKey('bucket', bk.key)}.count`,
            `Keywords ${bk.label}`,
            fmt(bk.count),
            { num: true }
          )}${delta}</span></div>`;
        })
        .join('');
      const kwTable = (rows: typeof kw.gainers) =>
        table(
          ['Keyword', 'Now', 'Before', 'Change'],
          rows.map(w => {
            const key = textKey('kw', w.keyword);
            return [
              cell(label(key, w.keyword, 'Keyword'), w.url ? w.url.replace(/^https?:\/\/[^/]+/, '') : ''),
              E(`${key}.now`, `Rank now for ${w.keyword}`, rankText(w.rank, w.checked), { num: true }) + rankSourceTag(w),
              E(`${key}.before`, `Rank before for ${w.keyword}`, rankText(w.prevRank, w.prevChecked), { num: true }),
              k.rankChange(`${key}.change`, `Rank change for ${w.keyword}`, rankMove(w.rank, w.prevRank, w.checked, w.prevChecked))
            ];
          }),
          { opt: [2] }
        );
      const list = (rows: typeof kw.gainers, before: number, none: string) => (rows.length ? kwTable(rows) : excludedAll(before, 0) || note(none, 'info'));
      const mini = (key: string, value: number, tone: 'good' | 'bad', text: string) =>
        `<div class="card"><b class="${k.hideBad(tone) ? 'flat' : tone}">${E(`move.${key}`, `Keywords ${text}`, fmt(value), { num: true })}</b> ${esc(text)}</div>`;
      const moves = [
        mini('improved', kw.improved, 'good', 'improved'),
        c.flags.hideDeclines ? '' : mini('declined', kw.declined, 'bad', 'declined'),
        mini('new', kw.newlyRanking, 'good', 'newly ranking'),
        c.flags.hideDeclines ? '' : mini('lost', kw.lost, 'bad', 'dropped out')
      ].join('');
      return `${note(n.rankInfo, 'info')}${note(n.prevRanks, 'info')}${n.rankLegend ? `<p class="caption">${esc(n.rankLegend)}</p>` : ''}
        <div class="two"><div><h3>Ranking distribution (${fmt(kw.checked)} of ${fmt(kw.tracked)} checked)</h3><div class="bars">${bars}</div></div>
        <div><h3>Movement</h3><div class="mini">${moves}</div></div></div>
        <h3>Biggest gainers</h3>${list(kw.gainers, o.keywords.gainers.length, 'No keyword moved up compared with the previous rank check.')}
        ${c.flags.hideDeclines ? '' : `<h3>Biggest losers</h3>${list(kw.losers, o.keywords.losers.length, 'No keyword moved down compared with the previous rank check.')}`}`;
    }
    case 'declining':
      if (empty) return note(empty, s.dataStatus.ga4Rows ? 'info' : 'warn');
      return (
        excludedAll(o.declining.length, s.declining.length) ||
        table(
          ['Page', 'Sessions', 'Clicks', 'Recovery plan'],
          s.declining.map(d => {
            const key = pageKey(d.path);
            return [
              cell(label(key, d.path, 'Page'), `${d.category} · ${d.priority} priority`),
              k.num(`${key}.sessions`, `Sessions for ${d.path}`, fmt(d.sessions)) +
                (k.hideBad('bad') ? '' : `<div class="sub">${fmt(d.prevSessions)} → <b class="bad">${signed(-Math.abs(d.loss))} (${signed(-Math.abs(d.dropPct), 1, '%')})</b></div>`),
              k.change(`${key}.clicks`, `Clicks for ${d.path}`, d.clicks, d.prevClicks),
              `<div class="plan">${
                d.actions.length ? `<ul>${d.actions.map(a => `<li>${esc(a.title)} <span class="pill">${esc(a.status)}</span></li>`).join('')}</ul>` : `<div class="sub">Suggested: ${esc(d.suggestedAction)}</div>`
              }</div>`
            ];
          }),
          { numericFrom: 1, opt: [2] }
        )
      );
    case 'work': {
      const w = s.work;
      const list = (rows: typeof w.completed, kind: string, none: string, dateLabel: string) => {
        const uid = uniqueIds();
        return rows.length
          ? `<ul class="tasks">${rows
              .map(
                a => `<li><div class="main">${E(`${uid(textKey(kind, a.title))}.title`, `Task: ${a.title}`, a.title)}${a.carryOver ? ' <span class="pill">carried over</span>' : ''}</div><div class="sub">${esc(
                  [a.typeLabel, a.page || a.keyword, a.date ? `${dateLabel} ${a.date}` : '', a.assignee].filter(Boolean).join(' · ')
                )}</div></li>`
              )
              .join('')}</ul>`
          : note(none, 'info');
      };
      return `<h3>Completed this month (${w.completed.length})</h3>${list(w.completed, 'done', 'No activities were marked completed in this month.', 'done')}
        <h3>In progress (${w.inProgress.length})</h3>${list(w.inProgress, 'doing', 'Nothing is in progress right now.', 'started')}
        <h3>Next month plan (${w.nextMonth.length})</h3>${list(w.nextMonth, 'next', 'No activities are planned for next month yet. Plan them in the Activity Planner.', 'planned')}`;
    }
    case 'pipeline':
      // positive tone left out every row (all were regressions): say so neutrally instead of "no optimized pages"
      if (!o.pipelineWins.length && c.pre.snapshotData.pipelineWins.length) return note('No optimization wins to show for this period.', 'info');
      if (empty) return note(empty, 'info');
      return `<p class="caption">Before = the 28 days before the work was completed; after = the latest 28 days of data.</p>${
        excludedAll(o.pipelineWins.length, s.pipelineWins.length) ||
        table(
          ['Page', 'Result', 'Sessions', 'Clicks', 'Position'],
          s.pipelineWins.map(pw => {
            const key = pageKey(pw.path);
            const pill = pw.outcome === 'positive_win' ? 'win' : pw.outcome === 'negative_regression' && !c.flags.hideNegativeChanges ? 'loss' : '';
            return [
              cell(label(key, pw.path, 'Page'), pw.workDone.join(' · ') || pw.category),
              `<span class="pill ${pill}">${E(`${key}.result`, `Result for ${pw.path}`, pw.outcomeLabel)}</span>`,
              k.change(`${key}.sessions`, `Sessions after for ${pw.path}`, pw.after.sessions, pw.before.sessions, 0, { pct: true }),
              k.change(`${key}.clicks`, `Clicks after for ${pw.path}`, pw.after.clicks, pw.before.clicks, 0, { pct: true }),
              k.position(`${key}.position`, `Position after for ${pw.path}`, pw.after.position, pw.before.position)
            ];
          }),
          { numericFrom: 2, opt: [3, 4] }
        )
      }`;
    case 'aiVisibility': {
      const a = s.aiVisibility;
      if (!a) return note(AI_SECTION_MISSING, 'info');
      const ex = exclusionSets(r.config.exclusions);
      const cardsAll = aiVisibilityCards(r);
      const shown = (cards: KpiCard[]) => cards.filter(x => !ex.metrics.has(x.key)).map(x => toneCard(x, c.flags, s.period.label));
      const cards = { overview: shown(cardsAll.overview), referrals: shown(cardsAll.referrals) };
      const share = brandedShare(r);
      const b = a.branded;
      const ref = a.referrals;
      const overview = `<h3>AI Overviews and AI Mode (Google Search)</h3>${k.kpiGrid(cards.overview, 'kpis k3')}${note(a.aiOverview.note, 'info')}`;
      const origPages = o.aiVisibility?.referrals.pages.length || 0;
      const refTables =
        ref.sources.length || origPages
          ? `<div class="two even"><div><h3>Top assistants</h3>${
              ref.sources.length
                ? table(
                    ['Assistant', 'Sessions', 'Key events'],
                    ref.sources.map(x => {
                      const key = textKey('source', x.label);
                      return [
                        cell(label(key, x.label, 'Assistant'), `${fmt(x.engagedSessions)} engaged`),
                        k.change(`${key}.sessions`, `Sessions from ${x.label}`, x.sessions, x.prevSessions, 0, { pct: true }),
                        k.num(`${key}.keyEvents`, `Key events from ${x.label}`, fmt(x.keyEvents))
                      ];
                    }),
                    { opt: [2] }
                  )
                : note('No assistant sessions in this period.', 'info')
            }</div><div><h3>Top landing pages from AI</h3>${
              excludedAll(origPages, ref.pages.length) ||
              (ref.pages.length
                ? table(
                    ['Page', 'Sessions', 'Key events'],
                    ref.pages.map(x => {
                      const key = pageKey(x.path);
                      return [
                        cell(label(key, x.path, 'Page'), x.topSource ? `mostly ${x.topSource}` : ''),
                        k.change(`${key}.sessions`, `AI sessions for ${x.path}`, x.sessions, x.prevSessions, 0, { pct: true }),
                        k.num(`${key}.keyEvents`, `Key events for ${x.path}`, fmt(x.keyEvents))
                      ];
                    }),
                    { opt: [2] }
                  )
                : note('No landing pages from AI assistants in this period.', 'info'))
            }</div></div>`
          : '';
      const referrals = `<h3>Visits from AI assistants (Google Analytics)</h3>${k.kpiGrid(cards.referrals, 'kpis k3')}${
        ref.status === 'ok' && ref.sessions.cur ? `<p class="caption">${esc(ref.note)}</p>` : note(ref.note, 'info')
      }${refTables}`;
      const brandBox = (key: 'nonBranded' | 'branded', title: string, sh: number | null, psh: number | null) => {
        const v = b[key];
        const pp = sh !== null && psh !== null && !k.hideBad(toneOf(sh - psh)) ? ` (${esc(signed(sh - psh, 1, ' pp'))})` : '';
        const t = v.prevClicks !== null ? toneOf(v.clicks - v.prevClicks) : 'none';
        const clicks = v.prevClicks !== null && !k.hideBad(t) ? `, <b class="${toneCls(t)}">${signed(v.clicks - v.prevClicks)}</b> clicks` : '';
        return `<div class="card"><div class="kpi-l">${esc(title)}</div><div class="kpi-v">${E(`brand.${key}`, title, fmt(v.clicks), { num: true })}</div><div class="kpi-s">${
          sh === null ? 'n/a' : `${fmt(sh, 0)}% of clicks`
        }${pp}${clicks}</div></div>`;
      };
      const brand = `<h3>Branded vs non-branded (Google classification)</h3>${
        b.status === 'ok' && share
          ? `<div class="split">${brandBox('nonBranded', 'Non-branded clicks', share.nonShare, share.prevNonShare)}${brandBox('branded', 'Branded clicks', share.share, share.prevShare)}</div><p class="caption">${esc(b.note)}</p>`
          : note(b.note, 'info')
      }`;
      const surfaces = `<h3>Other Google surfaces</h3>${
        a.searchTypes.length
          ? `${note(a.searchTypesNote, 'info')}${table(
              ['Surface', 'Clicks', 'Impressions'],
              a.searchTypes.map(t => {
                const key = textKey('surface', t.type);
                return [cell(label(key, t.label, 'Surface')), k.count(`${key}.clicks`, `${t.label} clicks`, t.clicks, t.prevClicks), k.count(`${key}.impressions`, `${t.label} impressions`, t.impressions, t.prevImpressions)];
              })
            )}`
          : note(a.searchTypesNote, 'info')
      }`;
      return overview + referrals + brand + surfaces;
    }
    case 'market': {
      const b = s.business;
      if (!b) return note('No business profile was set for this project when the data was built.', 'info');
      const facts = [
        b.industry ? `<div><span class="k">${E('industry.label', 'Industry heading', 'Industry')}</span><span class="v">${E('industry', 'Industry', b.industry)}</span></div>` : '',
        b.businessModel ? `<div><span class="k">${E('model.label', 'Business model heading', 'Business model')}</span><span class="v">${E('model', 'Business model', b.businessModel)}</span></div>` : ''
      ].join('');
      const group = (key: string, title: string, items: string[]) => {
        if (!items.length) return '';
        const ids = uniqueIds();
        return `<div class="card mk-card"><h3>${E(`${key}.title`, `${title} heading`, title)}</h3><ul class="bullets">${items
          .map((t, i) => `<li>${E(`${key}.${ids(textHash(t))}`, `${title} ${i + 1}`, t)}</li>`)
          .join('')}</ul></div>`;
      };
      const groups = [
        group('offer', 'Products and services', b.offerings),
        group('audience', 'Target audience', b.targetAudience),
        group('markets', 'Markets', b.markets),
        group('competitors', 'Competitors', b.competitors),
        group('goals', 'Goals from SEO', b.goals),
        group('insights', 'Market insights', b.marketInsights)
      ].join('');
      const taken = new Date(b.takenAt);
      return `${b.summary ? `<p class="prose mk-sum">${E('summary', 'What the business does', b.summary, { multi: true })}</p>` : ''}${facts ? `<div class="mk-facts">${facts}</div>` : ''}${
        groups ? `<div class="mk-grid">${groups}</div>` : ''
      }<p class="caption">From the project's business profile${
        Number.isNaN(taken.getTime()) ? '' : ` as of ${esc(taken.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }))}`
      }.</p>`;
    }
    case 'site_audit':
      return siteAuditBody(c);
    case 'competitors':
      return competitorsBody(c);
    case 'market_analysis':
      return marketAnalysisBody(c);
    case 'recommendations': {
      const rec = uniqueIds();
      const recs = reportRecommendations(r);
      return recs.length
        ? `<ol class="recs">${recs.map((t, i) => `<li class="card"><span class="rec-n">${i + 1}</span><span>${E(`rec.${rec(textHash(t))}`, `Recommendation ${i + 1}`, t)}</span></li>`).join('')}</ol>`
        : note('No recommendations for this period.', 'info');
    }
    case 'appendix': {
      if (empty) return note(empty);
      if (!o.keywords.all.length) return note('No keyword rankings to show for this period.', 'info');
      return `${note(n.rankInfo, 'info')}${n.rankLegend ? `<p class="caption">${esc(n.rankLegend)}</p>` : ''}${
        excludedAll(o.keywords.all.length, s.keywords.all.length) ||
        table(
          ['Keyword', 'Rank', 'Previous', 'Change'],
          s.keywords.all.map(kw => {
            const key = textKey('kw', kw.keyword);
            return [
              cell(label(key, kw.keyword, 'Keyword'), [kw.category, kw.isBranded ? 'brand' : ''].filter(Boolean).join(' · ')),
              E(`${key}.rank`, `Rank for ${kw.keyword}`, rankText(kw.rank, kw.checked), { num: true }) + rankSourceTag(kw),
              E(`${key}.prev`, `Previous rank for ${kw.keyword}`, rankText(kw.prevRank, kw.prevChecked), { num: true }),
              k.rankChange(`${key}.change`, `Rank change for ${kw.keyword}`, rankMove(kw.rank, kw.prevRank, kw.checked, kw.prevChecked))
            ];
          }),
          { opt: [2] }
        )
      }`;
    }
  }
  return '';
};

/* ------------------------------------------------------------------ */
/* Report parts (shared by the export and the on-screen viewer)        */
/* ------------------------------------------------------------------ */
export interface ReportSectionPart {
  id: ReportSectionId;
  /** section heading (number, title, small logo) */
  head: string;
  /** team commentary block ('' when none) */
  comment: string;
  body: string;
}
export interface ReportParts {
  design: ReportDesign;
  branding: ReportBranding;
  palette: ReportPalette;
  pdf: ReportPdfOptions;
  /** modifier classes for the `.rpt` root (design tokens that need selectors) */
  rootClass: string;
  fontHref: string | null;
  /** Component CSS scoped to `scope` (e.g. ".rpt"). Screen styles + responsive rules; no page / print rules. */
  css: (scope: string) => string;
  cover: string;
  overview: string;
  sections: ReportSectionPart[];
  end: string;
  hidden: HiddenCounts;
  clientName: string;
  periodLabel: string;
  docTitle: string;
  /** Every editable text and number in this rendering, in document order of first appearance (sections first, then cover, intro, end). */
  editables: ReportEditable[];
}

/**
 * A logo image for a surface. A light-background logo on a dark surface (no dark-background logo set)
 * sits on a small white rounded chip so it stays readable.
 */
const logoImg = (l: SurfaceLogo, cls: string, alt: string) => {
  if (!l.src) return '';
  const img = `<img class="${cls}" src="${esc(l.src)}" alt="${esc(alt)}">`;
  return l.chip ? `<span class="logo-chip">${img}</span>` : img;
};

const coverHtml = (c: Ctx, meta: ReturnType<typeof resolveMeta>, company: CompanyProfile) => {
  const { design, branding: b, p } = c;
  const s = c.r.snapshotData;
  const layout = design.coverLayout;
  const E = c.ed.at('cover', 'cover');
  // The logo variant follows the colour of the surface it sits on (themes.coverLogoSurface mirrors the cover CSS).
  const logo = logoOnSurface(b, surfaceTone(coverLogoSurface(layout, p)));
  const brand = `<div class="cv-brand">${
    logo.src ? logoImg(logo, 'cv-logo', company.name || 'Logo') : company.name ? `<span class="cv-coname">${esc(company.name)}</span>` : ''
  }</div>`;
  const chip = `<div class="cv-chip">${esc(s.period.label)}</div>`;
  const eyebrow = `<div class="cv-eyebrow">${E('eyebrow', 'Cover label', 'Monthly SEO report')}</div>`;
  const title = `<h1 class="cv-title">${E('title', 'Report title', c.r.title)}</h1>`;
  const client = `<div class="cv-client">${E('client', 'Client name', meta.clientName)}</div>${meta.domain ? `<div class="cv-domain">${esc(meta.domain)}</div>` : ''}`;
  const clientName = c.ed.value('cover.client', meta.clientName);
  const by = [meta.preparedBy, company.name].filter(Boolean).join(', ') || 'Not set';
  const metaGrid = `<div class="cv-meta">
    <div><span class="k">Prepared for</span><span class="v">${esc(clientName)}</span></div>
    <div><span class="k">Prepared by</span><span class="v">${esc(by)}</span></div>
    <div><span class="k">Reporting period</span><span class="v">${esc(s.period.label)}${s.period.isPartial ? ' (partial)' : ''}</span></div>
    <div><span class="k">Generated</span><span class="v">${esc(meta.generated)}</span></div>
  </div>`;
  const contact = meta.contactLines.length ? `<div class="cv-contact">${meta.contactLines.map(esc).join('<span class="dot">·</span>')}</div>` : '';
  const [periodA, periodB] = (() => {
    const m = /^(.*\S)\s+(\d{4})$/.exec(s.period.label);
    return m ? [m[1], m[2]] : [s.period.label, ''];
  })();
  const on = p.onPrimary;
  // At-a-glance values share the summary KPI keys, so an edited KPI shows the same on the cover.
  const G = c.ed.at('cover', 'summary');
  const glanceCards = reportKpiCards(c.r)
    .filter(k => k.value !== 'n/a' && k.key !== 'tasks')
    .slice(0, 3);
  const glance = glanceCards.length
    ? `<div class="cv-glance">${glanceCards
        .map(
          k =>
            `<div><span class="g-l">${G(`kpi.${k.key}.label`, `${k.label} label`, k.label)}</span><span class="g-v">${G(`kpi.${k.key}.value`, `${k.label} value`, k.value, { num: true })}</span>${
              k.delta ? `<span class="g-d ${toneCls(k.tone)}">${G(`kpi.${k.key}.delta`, `${k.label} change`, k.delta, { num: true })}</span>` : ''
            }</div>`
        )
        .join('')}</div>`
    : '';
  switch (layout) {
    case 'band':
      return `<section class="cover cv-band-l"><div class="cv-band">
        <svg class="cv-deco" viewBox="0 0 400 400" aria-hidden="true"><circle cx="300" cy="120" r="190" fill="none" stroke="${on}" stroke-opacity=".10" stroke-width="2"/><circle cx="300" cy="120" r="130" fill="none" stroke="${on}" stroke-opacity=".10" stroke-width="2"/><circle cx="300" cy="120" r="70" fill="${p.accent}" fill-opacity=".9"/></svg>
        <div class="cv-row">${brand}${chip}</div><div class="cv-head">${eyebrow}${title}</div></div>
        <div class="cv-rule"></div>
        <div class="cv-body">${client}${glance}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'split':
      return `<section class="cover cv-split-l"><div class="cv-side">${brand}
        <div class="cv-big"><span>${esc(periodA)}</span>${periodB ? `<span class="y">${esc(periodB)}</span>` : ''}</div><div class="cv-accent"></div></div>
        <div class="cv-main">${eyebrow}${title}${client}${glance}<div class="cv-spacer"></div>${metaGrid}${contact}</div></section>`;
    case 'full-bleed':
      return `<section class="cover cv-full-l">
        <svg class="cv-deco" viewBox="0 0 600 600" aria-hidden="true"><circle cx="470" cy="470" r="210" fill="${p.accent}"/><circle cx="470" cy="470" r="290" fill="none" stroke="${p.dark ? p.text : on}" stroke-opacity=".18" stroke-width="2"/><circle cx="470" cy="470" r="370" fill="none" stroke="${p.dark ? p.text : on}" stroke-opacity=".10" stroke-width="2"/></svg>
        <div class="cv-row">${brand}${chip}</div>
        <div class="cv-head">${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'minimal':
      return `<section class="cover cv-min-l"><div class="cv-row">${brand}<div class="cv-period">${esc(s.period.label)}</div></div>
        <div class="cv-head"><span class="cv-mark"></span>${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'centered':
    default:
      return `<section class="cover cv-center-l"><div class="cv-center">${brand}<div class="cv-orn"><span></span><i></i><span></span></div>${eyebrow}${title}${client}<div class="cv-period">${esc(
        s.period.label
      )}</div></div><div class="cv-foot">${metaGrid}${contact}</div></section>`;
  }
};

/** Build every piece of a report (cover, contents, sections, end matter, CSS) from its design and branding. */
export const buildReportParts = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): ReportParts => {
  const { orig, report, hidden, flags, cleaned } = prepareReport(raw);
  const meta = resolveMeta(report, website, company);
  const design = report.config.designId
    ? resolveDesign(report.config.designId, opts.designs, report.config.designSnapshot)
    : resolveDesign(company.defaultDesignId, opts.designs);
  const branding = resolveBranding(design, company, report.config.branding);
  const p = reportPalette(design, branding);
  const pdf = resolvePdfOptions(report, opts.pdf);
  const fontH = REPORT_FONTS[branding.headingFont]?.css || REPORT_FONTS.inter.css;
  const fontB = REPORT_FONTS[branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const ed = createEditor(report.config.edits, !!opts.editable);
  const c: Ctx = { r: report, orig, pre: cleaned, flags, ed, p, design, branding, fontB };
  const s = report.snapshotData;
  const order = visibleSections(report);
  const title = (id: ReportSectionId) => ed.value(`${id}.title`, sectionLabel(id));

  const iconLogo = logoOnSurface(branding, surfaceTone(p.bg), 'icon');
  const sections: ReportSectionPart[] = order.map((id, i) => {
    const num = String(i + 1).padStart(2, '0');
    const comment = report.config.notes[id]?.trim();
    return {
      id,
      head: `<header class="sec-h"><span class="sec-n"><span class="sec-k">Section </span>${num}</span><h2>${ed.at(id, id)('title', 'Section title', sectionLabel(id))}</h2>${
        logoImg(iconLogo, 'sec-logo', '')
      }</header>`,
      comment: comment ? `<div class="comment"><div class="comment-h">Commentary</div><p>${multiline(comment)}</p></div>` : '',
      body: sectionBody(id, c)
    };
  });

  const toc = order.map((id, i) => `<li><a href="#sec-${id}"><span class="toc-n">${String(i + 1).padStart(2, '0')}</span><span class="toc-t">${esc(title(id))}</span></a></li>`).join('');
  const intro = ed.at('cover', 'intro');
  const overview = `<section class="overview"><div class="ov-grid"><div class="ov-intro"><div class="eyebrow">About this report</div><h2 class="ov-h">${ed.at('cover', 'cover')(
    'client',
    'Client name',
    meta.clientName
  )}<span>${esc(s.period.label)} compared with ${esc(s.period.prevLabel)}</span></h2><p class="prose">${intro('text', 'Introduction', meta.intro, { multi: true })}</p></div>${
    order.length ? `<nav class="toc"><div class="eyebrow">Contents</div><ol>${toc}</ol></nav>` : ''
  }</div></section>`;

  const cover = coverHtml(c, meta, company);
  const clientName = ed.value('cover.client', meta.clientName);
  const footer = company.footerText.trim();
  const endLogo = logoOnSurface(branding, surfaceTone(p.bg));
  const E = ed.at('cover', 'end');
  const endMeta = `Prepared ${meta.preparedBy ? `by ${meta.preparedBy} ` : ''}for ${clientName}\n${s.period.label} · generated ${meta.generated}`;
  const end = `<footer class="doc-end"><div class="end-row"><div class="end-brand">${logoImg(endLogo, 'end-logo', company.name || 'Logo')}${
    company.name ? `<div class="end-name">${esc(company.name)}</div>` : ''
  }${meta.contactLines.length ? `<div class="end-contact">${meta.contactLines.map(esc).join('<br>')}</div>` : ''}</div><div class="end-meta">${E('meta', 'Closing line', endMeta, { multi: true })}</div></div>${
    footer ? `<div class="end-note">${E('note', 'Closing note', footer, { multi: true })}</div>` : ''
  }</footer>`;

  const rootClass = ['rpt', `d-${design.id.replace(/[^a-z0-9-]/gi, '')}`, `cv-${design.coverLayout}`, `card-${design.cardStyle}`, `tbl-${design.tableStyle}`, `h-${design.headingStyle}`, `dens-${design.density}`, p.dark ? 'is-dark' : '']
    .filter(Boolean)
    .join(' ');

  return {
    design,
    branding,
    palette: p,
    pdf,
    rootClass,
    fontHref: fontLinkHref(branding),
    css: (scope: string) => componentCss(scope, c, fontH, fontB),
    cover,
    overview,
    sections,
    end,
    hidden,
    clientName,
    periodLabel: s.period.label,
    docTitle: `${clientName}: ${ed.value('cover.title', report.title)}`,
    editables: ed.list
  };
};

/**
 * The editable texts and numbers of a report (keys as used in config.edits and data-edit attributes), with
 * their current text after edits. Only items that are rendered are listed (switched-off sections, excluded
 * rows and items left out by positive tone are not). `section` filters to one section; 'cover' covers the
 * cover, the introduction and the closing block.
 */
export const listEditables = (
  report: MonthlyReport,
  website: Website,
  company: CompanyProfile,
  opts: { section?: ReportEditable['section']; designs?: ReportDesign[] } = {}
): ReportEditable[] => {
  const all = buildReportParts(report, website, company, { designs: opts.designs }).editables;
  return opts.section ? all.filter(e => e.section === opts.section) : all;
};

/* ------------------------------------------------------------------ */
/* CSS                                                                 */
/* ------------------------------------------------------------------ */
const componentCss = (S: string, c: Ctx, fontH: string, fontB: string): string => {
  const { p, design } = c;
  const rad = Math.max(0, Math.min(28, Number(design.radius) || 0));
  const sp = design.density === 'compact' ? 0.8 : design.density === 'spacious' ? 1.22 : 1;
  const fs = design.density === 'compact' ? 12.5 : 13;
  const shadow = p.dark ? '0 1px 2px rgba(0,0,0,.4), 0 10px 24px -12px rgba(0,0,0,.6)' : '0 1px 2px rgba(16,24,40,.05), 0 10px 26px -12px rgba(16,24,40,.16)';
  const coverDarkGrad = `linear-gradient(155deg, ${coverDarkStart(p)} 0%, ${mixHex(p.primary, p.bg, 0.82)} 45%, ${p.bg} 100%)`;
  const primaryGrad = `linear-gradient(140deg, ${p.primary} 0%, ${mixHex(p.primary, '#000000', 0.38)} 100%)`;
  const v = (n: number) => `${Math.round(n * sp)}px`;
  return `
${S} {
  --bg: ${p.bg}; --surface: ${p.surface}; --text: ${p.text}; --heading: ${p.heading}; --muted: ${p.muted}; --faint: ${p.faint};
  --border: ${p.border}; --hair: ${p.hair}; --primary: ${p.primary}; --on-primary: ${p.onPrimary}; --primary-ink: ${p.primaryInk};
  --primary-soft: ${p.primarySoft}; --accent: ${p.accent}; --on-accent: ${p.onAccent}; --accent-ink: ${p.accentInk}; --accent-soft: ${p.accentSoft};
  --good: ${p.good}; --bad: ${p.bad}; --flat: ${p.flat}; --good-soft: ${p.goodSoft}; --bad-soft: ${p.badSoft};
  --warn-bg: ${p.warnBg}; --warn-bd: ${p.warnBorder}; --warn-tx: ${p.warnText};
  --r: ${rad}px; --r-sm: ${Math.round(rad * 0.6)}px; --r-lg: ${Math.min(Math.round(rad * 1.5), 24)}px;
  --font-h: ${fontH}; --font-b: ${fontB}; --shadow: ${shadow};
  container-type: inline-size;
  color: var(--text); font-family: var(--font-b); font-size: ${fs}px; line-height: 1.55;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; text-align: left;
}
${S} *, ${S} *::before, ${S} *::after { box-sizing: border-box; }
${S} h1, ${S} h2, ${S} h3 { font-family: var(--font-h); color: var(--heading); margin: 0; font-weight: 700; letter-spacing: -0.015em; line-height: 1.15; }
${S} p { margin: 0 0 ${v(10)}; }
${S} a { color: inherit; text-decoration: none; }
${S} img { max-width: 100%; }
${S} ul, ${S} ol { margin: 0; padding: 0; }
${S} b, ${S} strong { font-weight: 700; }
${S} .eyebrow { font-size: 10.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--primary-ink); margin-bottom: 10px; }

/* paper blocks (screen) */
${S} .cover, ${S} .overview, ${S} .sec, ${S} .doc-end { background: var(--bg); border-radius: var(--r-lg); margin: 0 0 18px; border: 1px solid var(--hair); box-shadow: var(--shadow); }
${S} .overview, ${S} .sec { padding: ${v(34)} ${v(38)}; }
${S} .doc-end { padding: ${v(24)} ${v(38)}; }

/* ---------------- cover ---------------- */
${S} .cover { position: relative; overflow: hidden; min-height: 680px; display: flex; flex-direction: column; color: var(--text); }
${S} .cv-logo { display: block; height: 40px; width: auto; max-width: 260px; object-fit: contain; object-position: left center; }
${S} .logo-chip { display: inline-flex; align-items: center; background: #ffffff; border-radius: 10px; padding: 8px 12px; line-height: 0; box-shadow: 0 1px 2px rgba(0,0,0,.25); }
${S} .logo-chip .cv-logo { height: 30px; max-width: 230px; }
${S} .cv-coname { font-family: var(--font-h); font-weight: 800; font-size: 18px; letter-spacing: -0.01em; }
${S} .cv-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; position: relative; z-index: 1; }
${S} .cv-chip { font-size: 12px; font-weight: 700; border-radius: 999px; padding: 6px 14px; white-space: nowrap; background: var(--accent); color: var(--on-accent); }
${S} .cv-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
${S} .cv-title { font-size: 44px; line-height: 1.05; letter-spacing: -0.025em; margin: 12px 0 14px; color: inherit; overflow-wrap: anywhere; }
${S} .cv-client { font-family: var(--font-h); font-size: 22px; font-weight: 700; }
${S} .cv-domain { font-size: 14px; opacity: .75; margin-top: 2px; }
${S} .cv-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; font-size: 12px; position: relative; z-index: 1; }
${S} .cv-meta .k { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; opacity: .7; margin-bottom: 3px; }
${S} .cv-meta .v { display: block; font-weight: 600; overflow-wrap: anywhere; }
${S} .cv-contact { font-size: 11px; opacity: .75; margin-top: 14px; position: relative; z-index: 1; }
${S} .cv-contact .dot { margin: 0 8px; }
${S} .cv-deco { position: absolute; pointer-events: none; }
${S} .cv-glance { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin-top: 34px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
${S} .cv-glance > div { padding: 16px 16px 16px 0; min-width: 0; }
${S} .cv-glance > div + div { border-left: 1px solid var(--border); padding-left: 18px; }
${S} .cv-glance .g-l { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); }
${S} .cv-glance .g-v { display: block; font-family: var(--font-h); font-size: 30px; font-weight: 700; color: var(--heading); letter-spacing: -0.02em; line-height: 1.15; margin: 4px 0 2px; font-variant-numeric: lining-nums tabular-nums; }
${S} .cv-glance .g-d { font-size: 12px; font-weight: 700; }

/* band */
${S} .cv-band-l .cv-band { background: var(--primary); color: var(--on-primary); padding: 40px 44px 48px; min-height: 52%; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; flex: 0 0 auto; }
${S} .cv-band-l .cv-band .cv-head { margin-top: 90px; position: relative; z-index: 1; max-width: 80%; }
${S} .cv-band-l .cv-deco { right: -90px; top: -60px; width: 420px; height: 420px; }
${S} .cv-band-l .cv-rule { height: 8px; background: var(--accent); }
${S} .cv-band-l .cv-body { padding: 36px 44px; flex: 1; }
${S} .cv-band-l .cv-foot { padding: 0 44px 40px; }
${S} .cv-band-l .cv-foot .cv-meta { border-top: 1px solid var(--border); padding-top: 18px; }
${S} .cv-band-l .cv-eyebrow { opacity: .85; }

/* split */
${S} .cv-split-l { flex-direction: row; }
${S} .cv-split-l .cv-side { flex: 0 0 38%; background: ${primaryGrad}; color: var(--on-primary); padding: 40px 34px; display: flex; flex-direction: column; justify-content: space-between; position: relative; }
${S} .cv-split-l .cv-big { font-family: var(--font-h); font-weight: 800; font-size: 40px; line-height: 1; letter-spacing: -0.03em; display: flex; flex-direction: column; gap: 6px; overflow-wrap: anywhere; }
${S} .cv-split-l .cv-big .y { opacity: .55; }
${S} .cv-split-l .cv-accent { width: 64px; height: 10px; background: var(--accent); border-radius: 99px; }
${S} .cv-split-l .cv-main { flex: 1; padding: 64px 44px 40px; display: flex; flex-direction: column; min-width: 0; }
${S} .cv-split-l .cv-eyebrow { color: var(--primary-ink); }
${S} .cv-split-l .cv-title { font-size: 46px; color: var(--heading); }
${S} .cv-split-l .cv-spacer { flex: 1; min-height: 40px; }
${S} .cv-split-l .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 24px; border-top: 1px solid var(--border); padding-top: 20px; }

/* full-bleed */
${S} .cv-full-l { background: ${p.dark ? coverDarkGrad : primaryGrad}; color: ${p.dark ? 'var(--text)' : 'var(--on-primary)'}; padding: 44px 48px 44px; justify-content: space-between; }
${S} .cv-full-l .cv-deco { right: -260px; bottom: -260px; width: 760px; height: 760px; }
${S} .cv-full-l .cv-head { position: relative; z-index: 1; margin: auto 0; padding: 60px 0; max-width: 78%; }
${S} .cv-full-l .cv-title { font-size: 58px; }
${S} .cv-full-l .cv-eyebrow { color: var(--accent); }
${S} .cv-full-l .cv-meta { border-top: 1px solid ${p.dark ? 'var(--border)' : 'rgba(255,255,255,.28)'}; padding-top: 18px; max-width: 72%; grid-template-columns: repeat(2, minmax(0, 1fr)); }

/* minimal */
${S} .cv-min-l { padding: 48px 56px; justify-content: space-between; border-top: 1px solid var(--border); }
${S} .cv-min-l .cv-row { border-bottom: 1px solid var(--border); padding-bottom: 18px; }
${S} .cv-min-l .cv-period { font-size: 12px; color: var(--muted); letter-spacing: .08em; text-transform: uppercase; }
${S} .cv-min-l .cv-head { margin: auto 0; padding: 60px 0; }
${S} .cv-min-l .cv-mark { display: block; width: 14px; height: 14px; background: var(--accent); margin-bottom: 28px; }
${S} .cv-min-l .cv-eyebrow { color: var(--muted); font-weight: 600; }
${S} .cv-min-l .cv-title { font-size: 52px; font-weight: 600; color: var(--heading); letter-spacing: -0.035em; }
${S} .cv-min-l .cv-client { font-weight: 500; }
${S} .cv-min-l .cv-meta { border-top: 1px solid var(--border); padding-top: 16px; }
${S} .cv-min-l .cv-meta .k { color: var(--muted); opacity: 1; }

/* centered */
${S} .cv-center-l { padding: 56px 48px 44px; text-align: center; justify-content: space-between; background: radial-gradient(120% 60% at 50% 0%, var(--primary-soft) 0%, var(--bg) 70%); }
${S} .cv-center-l .cv-center { margin: auto 0; display: flex; flex-direction: column; align-items: center; padding: 40px 0; }
${S} .cv-center-l .cv-logo { object-position: center; height: 48px; max-width: 280px; margin: 0 auto 36px; }
${S} .cv-center-l .logo-chip { margin-bottom: 36px; }
${S} .cv-center-l .logo-chip .cv-logo { height: 34px; margin-bottom: 0; }
${S} .cv-center-l .cv-coname { display: block; margin-bottom: 36px; font-size: 20px; }
${S} .cv-center-l .cv-orn { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
${S} .cv-center-l .cv-orn span { display: block; width: 70px; height: 1px; background: var(--primary-ink); }
${S} .cv-center-l .cv-orn i { display: block; width: 9px; height: 9px; background: var(--accent); transform: rotate(45deg); }
${S} .cv-center-l .cv-eyebrow { color: var(--primary-ink); }
${S} .cv-center-l .cv-title { font-size: 50px; max-width: 86%; color: var(--heading); }
${S} .cv-center-l .cv-period { margin-top: 22px; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
${S} .cv-center-l .cv-meta { border-top: 1px solid var(--border); padding-top: 16px; text-align: center; }
${S} .cv-center-l .cv-meta .k { color: var(--muted); opacity: 1; }

/* ---------------- overview / contents ---------------- */
${S} .ov-grid { display: grid; grid-template-columns: 1.25fr 1fr; gap: ${v(36)}; }
${S} .ov-h { font-size: 26px; margin-bottom: 12px; }
${S} .ov-h span { display: block; font-family: var(--font-b); font-size: 13px; font-weight: 500; color: var(--muted); letter-spacing: 0; margin-top: 6px; }
${S} .prose { font-size: 1.04em; line-height: 1.65; }
${S} .toc ol { list-style: none; }
${S} .toc li { border-bottom: 1px solid var(--hair); break-inside: avoid; }
${S} .toc li:first-child { border-top: 1px solid var(--hair); }
${S} .toc a { display: flex; gap: 12px; align-items: baseline; padding: 4px 0; font-size: 12.5px; }
${S} .toc-n { font-family: var(--font-h); font-weight: 700; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; min-width: 22px; }
${S} .toc-t { font-weight: 600; color: var(--heading); }

/* ---------------- section headings ---------------- */
${S} .sec-h { display: flex; align-items: center; gap: 14px; margin-bottom: ${v(20)}; }
${S} .sec-h h2 { font-size: 24px; flex: 1; min-width: 0; }
${S} .sec-n { font-family: var(--font-h); font-weight: 800; font-size: 13px; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; white-space: nowrap; }
${S} .sec-k { display: none; }
${S} .sec-logo { max-height: 22px; max-width: 90px; object-fit: contain; opacity: .9; margin-left: auto; }
${S} .sec-h .logo-chip { margin-left: auto; padding: 4px 7px; border-radius: 6px; flex: 0 0 auto; }
${S} .sec-h .logo-chip .sec-logo { max-height: 18px; margin-left: 0; opacity: 1; }
${S}.h-numbered .sec-n { background: var(--primary); color: var(--on-primary); min-width: 36px; height: 36px; padding: 0 6px; border-radius: var(--r-sm); display: inline-grid; place-items: center; font-size: 14px; }
${S}.h-underline .sec-h { border-bottom: 2px solid var(--primary-ink); padding-bottom: 12px; }
${S}.h-bar .sec-h { display: grid; grid-template-columns: 1fr auto; gap: 2px 14px; border-left: 6px solid var(--primary); padding: 2px 0 2px 16px; }
${S}.h-bar .sec-h .sec-n { grid-column: 1; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
${S}.h-bar .sec-h h2 { grid-column: 1; }
${S}.h-bar .sec-h > .sec-logo, ${S}.h-bar .sec-h > .logo-chip { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
${S}.h-bar .sec-k, ${S}.h-caps .sec-k { display: inline; }
${S}.h-caps .sec-h { display: grid; grid-template-columns: 1fr auto; gap: 6px 14px; border-bottom: 1px solid var(--border); padding-bottom: 14px; }
${S}.h-caps .sec-h .sec-n { grid-column: 1; font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
${S}.h-caps .sec-h h2 { grid-column: 1; font-size: 15px; text-transform: uppercase; letter-spacing: .14em; font-weight: 700; }
${S}.h-caps .sec-h > .sec-logo, ${S}.h-caps .sec-h > .logo-chip { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
${S}.h-plain .sec-n { color: var(--muted); }
${S} .sec h3 { font-family: var(--font-b); font-size: 11px; text-transform: uppercase; letter-spacing: .09em; color: var(--muted); margin: ${v(24)} 0 ${v(10)}; font-weight: 700; display: flex; align-items: center; gap: 8px; }
${S} .sec h3::before { content: ""; width: 8px; height: 8px; border-radius: 2px; background: var(--accent); flex: 0 0 auto; }
${S}.h-caps .sec h3::before { display: none; }
${S} .chart h3 { margin-top: 0; }

/* ---------------- cards ---------------- */
${S} .card { border-radius: var(--r); padding: ${v(14)} ${v(16)}; min-width: 0; background: var(--bg); }
${S}.card-outline .card { border: 1px solid var(--border); }
${S}.card-outline .kpi { border-top: 3px solid var(--primary-ink); }
${S}.card-shadow .card { box-shadow: var(--shadow); border: 1px solid var(--hair); }
${S}.card-flat .card { background: var(--surface); }
${S}.card-filled .card { background: var(--surface); }
${S}.card-filled .kpi { background: var(--primary); color: var(--on-primary); }
${S}.card-filled .kpi:first-child { background: var(--accent); color: var(--on-accent); }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-v, ${S}.card-filled .kpi .kpi-s { color: inherit; }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-s { opacity: .8; }
${S}.card-filled .kpi .kpi-d { background: #ffffff; border-radius: 999px; padding: 1px 8px; }
${S}.card-filled .kpi .kpi-d.good { color: #047857; } ${S}.card-filled .kpi .kpi-d.bad { color: #be123c; } ${S}.card-filled .kpi .kpi-d.flat { color: #475569; }
${S} .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: ${v(12)}; }
${S} .kpis.k3 { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom: 8px; }
${S} .kpi-l { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${S} .kpi-v { font-family: var(--font-h); font-size: 26px; font-weight: 700; color: var(--heading); margin: 4px 0 2px; font-variant-numeric: lining-nums tabular-nums; letter-spacing: -0.02em; line-height: 1.1; }
${S} .kpi-f { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; }
${S} .kpi-d { font-size: 12px; font-weight: 700; white-space: nowrap; }
${S} .kpi-s { font-size: 11px; color: var(--muted); }
${S} .split { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(12)}; margin-bottom: 6px; }
${S} .caption { font-size: 11px; color: var(--muted); margin-top: 10px; }
${S} .bullets { padding-left: 20px; list-style: disc; }
${S} .bullets li { margin-bottom: 7px; }
${S} .bullets li::marker { color: var(--primary-ink); }
${S} .good { color: var(--good); } ${S} .bad { color: var(--bad); } ${S} .flat { color: var(--flat); } ${S} .muted { color: var(--faint); }
${S} .src { display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px solid currentColor; border-radius: 999px; font-size: 9px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; line-height: 14px; vertical-align: 1px; white-space: nowrap; opacity: .7; }
${S} .note { border-radius: var(--r-sm); padding: 10px 13px; font-size: 12px; margin: 6px 0 10px; }
${S} .note.warn { background: var(--warn-bg); border: 1px solid var(--warn-bd); color: var(--warn-tx); }
${S} .note.info { background: var(--surface); border: 1px solid var(--hair); color: var(--muted); }
${S} .comment { background: var(--accent-soft); border-left: 4px solid var(--accent); border-radius: var(--r-sm); padding: 12px 16px; margin-bottom: ${v(18)}; }
${S} .comment-h { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; font-weight: 800; color: var(--heading); margin-bottom: 3px; }
${S} .comment p { margin: 0; }

/* ---------------- charts, bars ---------------- */
${S} .charts { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(14)}; }
${S} .chart svg { margin-top: 4px; }
${S} .legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 11px; color: var(--muted); margin-top: 6px; }
${S} .legend b { color: var(--heading); }
${S} .legend i { display: inline-block; width: 16px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
${S} .legend i.dash { background: repeating-linear-gradient(90deg, var(--faint) 0 4px, transparent 4px 7px); }
${S} .two { display: grid; grid-template-columns: 3fr 2fr; gap: ${v(22)}; }
${S} .two.even { grid-template-columns: 1fr 1fr; }
${S} .two > div { min-width: 0; }
${S} .bars { display: grid; gap: 7px; }
${S} .bar { display: grid; grid-template-columns: 86px 1fr 72px; gap: 10px; align-items: center; font-size: 12px; }
${S} .bl { color: var(--muted); font-weight: 600; }
${S} .bt { background: var(--surface); border-radius: var(--r-sm); height: 14px; overflow: hidden; display: block; }
${S} .bt span { display: block; height: 100%; border-radius: var(--r-sm); }
${S} .bv { text-align: right; font-weight: 700; font-variant-numeric: lining-nums tabular-nums; color: var(--heading); }
${S} .mini { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
${S} .mini .card { font-size: 12px; color: var(--muted); padding: ${v(10)} ${v(12)}; }
${S} .mini b { display: block; font-family: var(--font-h); font-size: 22px; line-height: 1.2; }

/* ---------------- tables ---------------- */
${S} .tbl { overflow-x: auto; }
${S} table { width: 100%; border-collapse: collapse; font-size: 12px; }
${S} thead { display: table-header-group; }
${S} th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); padding: ${v(9)} ${v(12)}; white-space: nowrap; font-weight: 700; }
${S} td { padding: ${v(9)} ${v(12)}; vertical-align: top; }
${S} .r { text-align: right; white-space: nowrap; }
${S} .main { font-weight: 600; color: var(--heading); overflow-wrap: anywhere; }
${S} .num { font-weight: 700; color: var(--heading); font-variant-numeric: lining-nums tabular-nums; }
${S} .sub { font-size: 10.5px; color: var(--muted); font-variant-numeric: lining-nums tabular-nums; }
${S} td.r .plan, ${S} .plan { text-align: left; white-space: normal; min-width: 160px; }
${S} .plan ul { padding-left: 14px; list-style: disc; }
${S}.tbl-lines th { border-bottom: 1.5px solid var(--heading); }
${S}.tbl-lines td { border-bottom: 1px solid var(--hair); }
${S}.tbl-zebra .tbl { border-radius: var(--r-sm); }
${S}.tbl-zebra th { background: var(--primary-soft); color: var(--primary-ink); }
${S}.tbl-zebra tbody tr:nth-child(even) td { background: var(--surface); }
${S}.tbl-boxed .tbl { border: 1px solid var(--border); border-radius: var(--r-sm); }
${S}.tbl-boxed th { background: var(--primary); color: var(--on-primary); }
${S}.tbl-boxed td { border-top: 1px solid var(--border); }
${S}.tbl-boxed td + td, ${S}.tbl-boxed th + th { border-left: 1px solid var(--hair); }
${S}.tbl-minimal th { border-bottom: 1px solid var(--border); font-weight: 600; }
${S}.tbl-minimal td { border-bottom: 1px solid var(--hair); }
${S}.tbl-minimal th:first-child, ${S}.tbl-minimal td:first-child { padding-left: 0; }
${S}.tbl-minimal th:last-child, ${S}.tbl-minimal td:last-child { padding-right: 0; }
${S} tbody tr:last-child td { border-bottom: 0; }
${S} .pill { display: inline-block; font-size: 10px; font-weight: 700; border-radius: 999px; padding: 1px 8px; background: var(--surface); color: var(--muted); border: 1px solid var(--hair); white-space: nowrap; }
${S} .pill.win { background: var(--good-soft); color: var(--good); border-color: transparent; }
${S} .pill.loss { background: var(--bad-soft); color: var(--bad); border-color: transparent; }
${S} .tasks { list-style: none; border: 1px solid var(--hair); border-radius: var(--r-sm); }
${S} .tasks li { padding: ${v(9)} ${v(13)}; border-bottom: 1px solid var(--hair); }
${S} .tasks li:last-child { border-bottom: 0; }
${S} .recs { list-style: none; display: grid; gap: 10px; }
${S} .mk-sum { font-size: 14px; color: var(--heading); max-width: 68ch; }
${S} .mk-facts { display: flex; flex-wrap: wrap; gap: 10px 32px; margin: 0 0 ${v(16)}; }
${S} .mk-facts .k { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); }
${S} .mk-facts .v { display: block; font-weight: 600; color: var(--heading); }
${S} .mk-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: ${v(10)}; }
${S} .mk-card { min-width: 0; }
${S} .mk-card h3 { margin-top: 0; }
${S} .mk-card .bullets li { margin-bottom: 4px; }
/* research sections: source labels, highlighted rows, small print */
${S} .stag { display: inline-flex; align-items: center; gap: 3px; flex: 0 0 auto; white-space: nowrap; padding: 0 6px; border: 1px solid currentColor; border-radius: 999px; font-family: var(--font-b); font-size: 8.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; line-height: 14px; vertical-align: 1px; }
${S} .stag i { font-style: normal; font-weight: 600; text-transform: none; letter-spacing: 0; opacity: .85; }
${S} .stag.st-measured { color: var(--good); }
${S} .stag.st-third_party { color: var(--primary-ink); }
${S} .stag.st-estimated { color: var(--warn-tx); background: var(--warn-bg); border-color: var(--warn-bd); }
${S} .stag.st-ai { color: var(--heading); background: var(--accent-soft); border-color: var(--accent); }
${S} .sec h3 .stag { text-transform: uppercase; letter-spacing: .05em; }
${S} th .stag { display: flex; width: max-content; margin: 3px 0 0 auto; }
${S} th:first-child .stag { margin-left: 0; }
${S} .rs-kpi .kpi-l { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; white-space: normal; overflow: visible; }
${S} .rs-kpi .kpi-l > span:first-child { min-width: 0; }
${S}.card-filled .rs-kpi .stag { color: inherit; background: transparent; border-color: currentColor; }
${S} .tbl tbody tr.hl td { background: var(--primary-soft); }
${S} .tbl tbody tr.hl .main { color: var(--primary-ink); }
${S} .pill.site { background: var(--primary); color: var(--on-primary); border-color: transparent; }
${S} .pill.warn { background: var(--warn-bg); color: var(--warn-tx); border-color: var(--warn-bd); }
${S} .pill.sev-error { background: var(--bad-soft); color: var(--bad); border-color: transparent; }
${S} .pill.sev-warning { background: var(--warn-bg); color: var(--warn-tx); border-color: var(--warn-bd); }
${S} .rs-bars .bar { grid-template-columns: minmax(0, 190px) 1fr 92px; }
${S} .rs-bars .bl { overflow-wrap: anywhere; line-height: 1.25; }
${S} .rs-bars .bv small { display: block; font-size: 9.5px; font-weight: 600; color: var(--muted); }
${S} .rs-mini { grid-template-columns: repeat(5, minmax(0, 1fr)); }
${S} .rs-mini b { color: var(--heading); }
${S} .rs-list .main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
${S} .rs-months { font-family: var(--font-h); font-weight: 700; color: var(--heading); font-size: 15px; margin-top: 4px; overflow-wrap: anywhere; }
${S} .rs-brief .two { margin-top: 6px; }
${S} .rs-brief .kpi-l { margin: 8px 0 4px; }
${S} .fine, ${S} .caption.fine { font-size: 10px; line-height: 1.5; color: var(--muted); margin-top: 14px; }
${S} .fine { border-top: 1px solid var(--hair); padding-top: 10px; }
${S} .fine-list { list-style: disc; padding-left: 16px; margin-top: 6px; }
${S} .fine-list li { margin-bottom: 2px; }
${S} .recs li { display: flex; gap: 14px; align-items: flex-start; }
${S} .rec-n { flex: 0 0 auto; width: 26px; height: 26px; border-radius: 999px; background: var(--primary); color: var(--on-primary); display: grid; place-items: center; font-weight: 800; font-size: 12px; font-family: var(--font-h); }
${S}.card-filled .recs li { background: var(--surface); }

/* ---------------- end matter ---------------- */
${S} .end-row { display: flex; justify-content: space-between; gap: 24px; align-items: flex-end; flex-wrap: wrap; }
${S} .end-logo { display: block; height: 34px; width: auto; max-width: 200px; object-fit: contain; object-position: left center; margin-bottom: 6px; }
${S} .end-brand .logo-chip { margin-bottom: 8px; }
${S} .end-brand .logo-chip .end-logo { height: 26px; margin-bottom: 0; }
${S} .end-name { font-family: var(--font-h); font-weight: 700; color: var(--heading); }
${S} .end-contact, ${S} .end-meta { font-size: 11px; color: var(--muted); }
${S} .end-meta { text-align: right; }
${S} .doc-end { border-top: 3px solid var(--primary); }
${S} .end-note { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--hair); font-size: 10.5px; color: var(--muted); }

/* ---------------- narrow containers (phones, side panels) ---------------- */
@container (max-width: 600px) {
  ${S} .kpis, ${S} .kpis.k3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .charts, ${S} .two, ${S} .two.even, ${S} .split, ${S} .ov-grid, ${S} .mk-grid { grid-template-columns: 1fr; }
  ${S} .rs-mini { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .rs-bars .bar { grid-template-columns: minmax(0, 130px) 1fr 80px; }
  ${S} .overview, ${S} .sec { padding: 22px 18px; }
  ${S} .doc-end { padding: 18px; }
  ${S} .cover { min-height: 0; }
  ${S} .cv-band-l .cv-band, ${S} .cv-full-l, ${S} .cv-min-l, ${S} .cv-center-l { padding-left: 22px; padding-right: 22px; }
  ${S} .cv-band-l .cv-body, ${S} .cv-band-l .cv-foot { padding-left: 22px; padding-right: 22px; }
  ${S} .cv-band-l .cv-band .cv-head { margin-top: 48px; max-width: none; }
  ${S} .cv-split-l { flex-direction: column; }
  ${S} .cv-split-l .cv-side { padding: 24px 22px; gap: 24px; }
  ${S} .cv-split-l .cv-big { font-size: 30px; flex-direction: row; gap: 10px; }
  ${S} .cv-split-l .cv-main { padding: 28px 22px; }
  ${S} .cv-title, ${S} .cv-split-l .cv-title, ${S} .cv-full-l .cv-title, ${S} .cv-min-l .cv-title, ${S} .cv-center-l .cv-title { font-size: 30px; max-width: none; }
  ${S} .cv-full-l .cv-head, ${S} .cv-min-l .cv-head { padding: 36px 0; max-width: none; }
  ${S} .cv-full-l .cv-meta { max-width: none; }
  ${S} .cv-full-l .cv-deco { width: 420px; height: 420px; right: -250px; bottom: -250px; opacity: .85; }
  ${S} .cv-logo, ${S} .cv-center-l .cv-logo { height: 32px; max-width: 200px; }
  ${S} .logo-chip .cv-logo, ${S} .cv-center-l .logo-chip .cv-logo { height: 26px; }
  ${S} .cv-full-l .cv-foot { padding-right: 70px; }
  ${S} .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .cv-glance .g-v { font-size: 22px; }
  ${S} .cv-glance > div + div { padding-left: 10px; }
  ${S} .cv-row { flex-wrap: wrap; }
  ${S} .sec-h h2 { font-size: 20px; }
  ${S} .end-meta { text-align: left; }
}
@container (max-width: 480px) {
  ${S} .opt { display: none; }
  ${S} .rs-bars .bar { grid-template-columns: 96px 1fr 64px; }
  ${S} .kpi-v { font-size: 21px; }
  ${S} th, ${S} td { padding-left: 8px; padding-right: 8px; }
  ${S} .bar { grid-template-columns: 70px 1fr 56px; gap: 6px; }
  ${S} .plan { min-width: 0; }
}
`;
};

/** Page / print rules for the standalone document. `P` is the selector prefix for print-layout rules. */
const printRules = (P: string, parts: ReportParts) => {
  const { pdf } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const paged = pdf.pageBreaks;
  return `
${P}html, ${P}body { background: ${parts.palette.bg} !important; }
${P}body { margin: 0; }
${P}.toolbar { display: none !important; }
${P}.rpt { max-width: none; margin: 0; padding: 0; }
${P}.rpt .cover, ${P}.rpt .overview, ${P}.rpt .sec, ${P}.rpt .doc-end { border: 0; border-radius: 0; box-shadow: none; margin: 0; }
${P}.rpt .overview, ${P}.rpt .sec { padding: 0 0 9mm; }
${P}.rpt .overview { padding-bottom: 6mm; }
${P}.rpt .doc-end { padding: 5mm 0 0; margin-top: 4mm; }
${P}.rpt .cover { height: calc(${sz.h}mm - 2px); min-height: 0; ${paged ? 'page: cover; break-after: page; page-break-after: always;' : ''} }
${P}.rpt .tbl { overflow: visible; }
${P}.rpt .sec-h, ${P}.rpt .sec h3, ${P}.rpt .eyebrow { break-after: avoid; page-break-after: avoid; }
${P}.rpt .card, ${P}.rpt .chart, ${P}.rpt tr, ${P}.rpt .fine, ${P}.rpt .comment, ${P}.rpt .note, ${P}.rpt .tasks li, ${P}.rpt .bar, ${P}.rpt .recs li, ${P}.rpt .split, ${P}.rpt .kpis, ${P}.rpt .doc-end { break-inside: avoid; page-break-inside: avoid; }
${paged ? `${P}.rpt .sec + .sec { break-before: page; page-break-before: always; }${pdf.orientation === 'landscape' ? ` ${P}.rpt .overview { break-after: page; page-break-after: always; }` : ''}` : `${P}.rpt { width: ${sz.w}mm; } ${P}.rpt .rpt-body { padding: 12mm 13mm 10mm; }`}
`;
};

const pageCss = (parts: ReportParts & { footerLine: string }) => {
  const { pdf, palette: p } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const fontB = REPORT_FONTS[parts.branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const box = `font-family: ${fontB}; font-size: 8px; color: ${p.muted};`;
  if (!pdf.pageBreaks) {
    // One continuous page: the height is replaced at print time (pdf.ts, or the script below in the standalone file).
    return `@page { size: ${sz.w}mm ${sz.h}mm; margin: 0; background: ${p.bg}; }`;
  }
  return `@page { size: A4 ${pdf.orientation}; margin: 15mm 14mm 17mm; background: ${p.bg};
  @top-left { content: ${cssStr(parts.clientName)}; ${box} vertical-align: bottom; padding-bottom: 3mm; }
  @top-right { content: ${cssStr(`Monthly SEO report · ${parts.periodLabel}`)}; ${box} vertical-align: bottom; padding-bottom: 3mm; }
  @bottom-left { content: ${cssStr(parts.footerLine)}; ${box} vertical-align: top; padding-top: 3mm; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); ${box} vertical-align: top; padding-top: 3mm; }
}
@page cover { margin: 0; @top-left { content: none; } @top-right { content: none; } @bottom-left { content: none; } @bottom-right { content: none; } }`;
};

/* ------------------------------------------------------------------ */
/* Full document                                                       */
/* ------------------------------------------------------------------ */
export const buildReportHtml = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): string => {
  const base = buildReportParts(raw, website, company, opts);
  const parts = { ...base, footerLine: [company.name, company.website].map(x => (x || '').trim()).filter(Boolean).join(' · ') || base.clientName };
  const { palette: p, pdf } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const sections = parts.sections.map(sec => `<section class="sec" id="sec-${sec.id}">${sec.head}${sec.comment}${sec.body}</section>`).join('\n');
  const fontLink = parts.fontHref
    ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(parts.fontHref)}">`
    : '';
  const continuousScript = pdf.pageBreaks
    ? ''
    : `<script>(function(){function fit(){var h=document.documentElement;h.classList.add('as-print');var mm=Math.ceil(h.scrollHeight*25.4/96)+2;var s=document.getElementById('page-fit')||document.head.appendChild(document.createElement('style'));s.id='page-fit';s.textContent='@page{size:${sz.w}mm '+mm+'mm;margin:0}';}window.addEventListener('beforeprint',fit);window.addEventListener('afterprint',function(){document.documentElement.classList.remove('as-print');});})();</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(parts.docTitle)}</title>
<meta name="sitelift-pdf-title" content="${esc(reportPdfFileName(raw, website, pdf).replace(/\.pdf$/, ''))}">
${fontLink}
<style>
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: ${p.backdrop}; }
  body { margin: 0; background: ${p.backdrop}; }
  .rpt { max-width: 920px; margin: 0 auto; padding: 24px 16px 40px; }
  .toolbar { max-width: 920px; margin: 0 auto; padding: 16px 16px 0; display: flex; justify-content: flex-end; }
  .toolbar button { font: 700 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: ${p.primary}; color: ${p.onPrimary}; border: 0; border-radius: 10px; padding: 11px 18px; cursor: pointer; }
  @media (max-width: 640px) { .rpt { padding: 12px 10px 28px; } }
${parts.css('.rpt')}
${pageCss(parts)}
@media print {
${printRules('', parts)}
}
${printRules('html.as-print ', parts)}
</style>
${continuousScript}
</head>
<body>
<div class="toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<main class="${parts.rootClass}" data-orientation="${pdf.orientation}" data-page-breaks="${pdf.pageBreaks ? 'on' : 'off'}">
${parts.cover}
<div class="rpt-body">
${parts.overview}
${sections}
${parts.end}
</div>
</main>
</body>
</html>`;
};

/* ------------------------------------------------------------------ */
/* CSV of the key tables                                               */
/* ------------------------------------------------------------------ */
const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
/**
 * CSV of the key tables. Exclusions and the positive tone's row-level hiding apply (left-out rows and the
 * Declining pages block are not exported); manual text edits do not: the CSV keeps the measured data.
 */
export const buildReportCsv = (raw: MonthlyReport, website: Website): string => {
  const { report, sets, flags } = prepareReport(raw);
  const s = report.snapshotData;
  const out: unknown[][] = [];
  const block = (title: string, head: string[], rows: unknown[][]) => {
    out.push([title], head, ...rows, []);
  };
  out.push(['Report', report.title], ['Website', website.domain], ['Period', s.period.label], ['Compared with', s.period.prevLabel], ['Generated', report.createdAt], []);
  const k = s.kpis;
  const metricRows: [string, string, number | null, number | null][] = [
    ['sessions', 'Sessions', k.sessions.cur, k.sessions.prev],
    ['organicSessions', 'Organic sessions', k.organicSessions.cur, k.organicSessions.prev],
    ['clicks', 'Organic clicks', k.clicks.cur, k.clicks.prev],
    ['impressions', 'Impressions', k.impressions.cur, k.impressions.prev],
    ['ctr', 'CTR %', k.ctr.cur, k.ctr.prev],
    ['position', 'Avg position', k.position.cur, k.position.prev],
    ['top3', 'Keywords in top 3', k.top3.cur, k.top3.prev],
    ['top10', 'Keywords in top 10', k.top10.cur, k.top10.prev],
    ['conversions', 'Conversions', k.conversions.cur, k.conversions.prev],
    ['tasks', 'Tasks completed', k.completedTasks, null]
  ];
  block('Key metrics', ['Metric', 'This period', 'Previous period'], metricRows.filter(([key]) => !sets.metrics.has(key)).map(([, label, cur, prev]) => [label, cur, prev]));
  block('Top pages', ['Page', 'Category', 'Clicks', 'Prev clicks', 'Sessions', 'Prev sessions', 'Impressions', 'Position', 'Prev position'],
    s.topPages.map(p => [p.path, p.category, p.clicks, p.prevClicks, p.sessions, p.prevSessions, p.impressions, p.position || null, p.prevPosition || null]));
  block('Top queries', ['Query', 'Branded', 'Clicks', 'Prev clicks', 'Impressions', 'Prev impressions', 'CTR %', 'Position', 'Prev position'],
    [...s.topNonBrandedQueries, ...s.topBrandedQueries].map(q => [q.query, q.isBranded ? 'yes' : 'no', q.clicks, q.prevClicks, q.impressions, q.prevImpressions, q.ctr, q.position || null, q.prevPosition || null]));
  block('Keyword rankings', ['Keyword', 'Rank', 'Previous rank', 'Checked this month', 'Rank source', 'Market', 'Category', 'URL'],
    s.keywords.all.map(r => [r.keyword, r.rank, r.prevRank, r.checked ? 'yes' : 'no', r.checked && r.source ? (r.source === 'live' ? 'Live' : 'Estimate') : '', r.checked ? r.scope || '' : '', r.category, r.url]));
  if (!flags.hideDeclines)
    block('Declining pages', ['Page', 'Category', 'Sessions', 'Prev sessions', 'Loss', 'Drop %', 'Clicks', 'Prev clicks', 'Priority', 'Planned actions'],
      s.declining.map(d => [d.path, d.category, d.sessions, d.prevSessions, d.loss, d.dropPct, d.clicks, d.prevClicks, d.priority, d.actions.map(a => `${a.title} (${a.status})`).join('; ')]));
  block('Work', ['Status', 'Task', 'Type', 'Date', 'Page / keyword', 'Priority'], [
    ...s.work.completed.map(a => ['Completed', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.inProgress.map(a => ['In progress', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.nextMonth.map(a => ['Next month', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority])
  ]);
  block('Optimization results', ['Page', 'Result', 'Sessions before', 'Sessions after', 'Clicks before', 'Clicks after', 'Position before', 'Position after'],
    s.pipelineWins.map(p => [p.path, p.outcomeLabel, p.before.sessions, p.after.sessions, p.before.clicks, p.after.clicks, p.before.position || null, p.after.position || null]));
  const a = s.aiVisibility;
  if (a) {
    const o = a.aiOverview;
    const ref = a.referrals;
    const b = a.branded;
    block('AI & search visibility', ['Metric', 'This period', 'Previous period', 'Note'], [
      ['AI Overviews & AI Mode clicks', o.cur?.clicks ?? 'n/a', o.prev?.clicks ?? 'n/a', o.note],
      ['AI Overviews & AI Mode impressions', o.cur?.impressions ?? 'n/a', o.prev?.impressions ?? 'n/a', ''],
      ['AI Overviews & AI Mode CTR %', o.cur?.ctr ?? 'n/a', o.prev?.ctr ?? 'n/a', ''],
      ['AI assistant sessions', ref.sessions.cur ?? 'n/a', ref.sessions.prev ?? 'n/a', ref.note],
      ['AI assistant engaged sessions', ref.engagedSessions.cur ?? 'n/a', ref.engagedSessions.prev ?? 'n/a', ''],
      ['AI assistant key events', ref.keyEvents.cur ?? 'n/a', ref.keyEvents.prev ?? 'n/a', ''],
      ...(b.status === 'ok'
        ? [
            ['Branded clicks (Google classification)', b.branded.clicks, b.branded.prevClicks ?? 'n/a', b.note],
            ['Non-branded clicks (Google classification)', b.nonBranded.clicks, b.nonBranded.prevClicks ?? 'n/a', '']
          ]
        : [['Branded vs non-branded (Google classification)', 'n/a', 'n/a', b.note]]),
      ...(a.searchTypes.length
        ? a.searchTypes.flatMap(t => [
            [`${t.label} clicks`, t.clicks, t.prevClicks ?? 'n/a', ''],
            [`${t.label} impressions`, t.impressions, t.prevImpressions ?? 'n/a', '']
          ])
        : [['Other Google surfaces', 'n/a', 'n/a', a.searchTypesNote]])
    ]);
    if (ref.sources.length)
      block('AI assistants', ['Assistant', 'Sessions', 'Prev sessions', 'Engaged sessions', 'Key events'], ref.sources.map(x => [x.label, x.sessions, x.prevSessions, x.engagedSessions, x.keyEvents]));
    if (ref.pages.length)
      block('Landing pages from AI assistants', ['Page', 'Sessions', 'Prev sessions', 'Key events', 'Main assistant'], ref.pages.map(x => [x.path, x.sessions, x.prevSessions, x.keyEvents, x.topSource]));
  }
  // Research sections, when they are shown in the report
  const shown = new Set(visibleSections(report));
  const sa = s.siteAudit;
  if (sa && shown.has('site_audit')) {
    block('Site audit (measured)', ['Metric', 'Value', 'Previous'], [
      ['Health score', sa.score, sa.previousScore ?? 'n/a'],
      ['Errors', sa.counts.error, ''],
      ['Warnings', sa.counts.warning, ''],
      ['Notices', sa.counts.notice, ''],
      ['Pages crawled', sa.pagesCrawled, ''],
      ['Audit finished', sa.runDate, sa.previousRunDate ?? 'n/a']
    ]);
    block('Site audit issues', ['Issue', 'Severity', 'Category', 'Count', 'Previous count', 'Status'], sa.topIssues.map(i => [i.title, i.severity, i.categoryLabel, i.count, i.previousCount, i.status]));
  }
  const cp = s.competitors;
  if (cp && shown.has('competitors'))
    block(`Share of voice (estimated; positions from ${cp.provider})`, ['Domain', 'This site', 'Share of voice %', 'Change (points)', 'Top 3', 'Top 10', 'Avg position'],
      cp.shareOfVoice.map(x => [x.domain, x.isSite ? 'yes' : 'no', x.sov === null ? 'n/a' : Number((x.sov * 100).toFixed(1)), x.change === null ? 'n/a' : Number((x.change * 100).toFixed(1)), x.top3, x.top10, x.avgPosition ?? 'n/a']));
  const mk = s.marketAnalysis;
  if (mk && shown.has('market_analysis')) {
    const d = mk.demand;
    block('Market demand (measured, Search Console)', ['Metric', 'Value'], [
      ['Non-brand impressions', d.nonBrandImpressions ?? 'n/a'],
      ['Previous period', d.nonBrandImpressionsPrev ?? 'n/a'],
      ['Change %', d.nonBrandChangePct ?? 'n/a'],
      ['Year over year %', d.nonBrandYoyPct ?? 'n/a'],
      ['Trend % per 30 days', d.slopePctPer30d ?? 'n/a'],
      ['Brand share of clicks %', d.brandSharePct ?? 'n/a']
    ]);
    block('Market opportunities (estimated)', ['Topic', 'Extra clicks', 'Impressions', 'Position', 'Target position'], mk.opportunities.map(o => [o.label, o.opportunityClicks, o.impressions, o.position ?? 'n/a', o.targetPosition]));
  }
  return '\ufeff' + out.map(r => r.map(csvCell).join(',')).join('\r\n');
};

export const reportFileBase = (report: MonthlyReport, website: Website) =>
  `seo-report-${website.domain.replace(/[^a-z0-9.-]+/gi, '-')}-${report.month}`.toLowerCase();
