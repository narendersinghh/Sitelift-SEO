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
import {
  resolveDesign,
  resolveBranding,
  reportPalettes,
  fontLinkHref,
  REPORT_FONTS,
  ReportPalette,
  ReportPalettes,
  logoOnSurface,
  SurfaceLogo,
  SurfaceTone,
  legacyTheme,
  resolveLook,
  pageTone,
  HIGHLIGHT_SECTIONS,
  LOGO_SIZES,
  ResolvedLook,
  PageKind
} from './themes';
import { trendLineSvg } from './reportChart';
import { componentCss } from './reportStyles';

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
  /** light palette (kept for callers that need plain colours) */
  p: ReportPalette;
  pals: ReportPalettes;
  look: ResolvedLook;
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
          return `<div class="bar"><span class="bl">${E(`${key}.label`, `Category: ${ct.label}`, ct.label)}</span><span class="bt"><span class="${
            ct.score >= 90 ? 'b-good' : ct.score >= 70 ? 'b-mid' : 'b-bad'
          }" style="width:${Math.max(0, Math.min(100, ct.score)).toFixed(1)}%"></span></span><span class="bv">${E(`${key}.score`, `${ct.label} score`, fmt(ct.score), { num: true })}${counts ? `<small>${esc(counts)}</small>` : ''}</span></div>`;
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
          const known = !!a.previousRunDate && !!i.status; // a check the previous audit did not have is not "new"
          const was = !known ? '' : i.status === 'new' ? 'not found before' : k.hideBad(t) ? '' : `was ${fmt(i.previousCount)}${diff ? ` <b class="${toneCls(t)}">${signed(diff)}</b>` : ''}`;
          return [
            cell(E(`${key}.title`, `Issue: ${i.title}`, i.title), i.categoryLabel),
            `<span class="pill sev-${esc(i.severity)}">${sevLabel(i.severity)}</span>`,
            `${k.num(`${key}.count`, `Count for ${i.title}`, fmt(i.count))}${was ? `<div class="sub">${was}</div>` : ''}`,
            !known ? '<span class="pill">Found</span>' : `<span class="pill${i.status === 'new' ? ' loss' : ''}">${i.status === 'new' ? 'New' : 'Persisting'}</span>`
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
        ${s.aiSummary ? `<div class="callout"><div class="callout-h">Analyst summary</div><p class="prose">${E('analyst', 'Analyst summary', s.aiSummary, { multi: true })}</p></div>` : ''}`;
    }
    case 'traffic': {
      if (empty) return note(empty);
      const chart = (pick: 'sessions' | 'clicks', title: string, missing: string) => {
        const cur = trendTotals(s.trend.cur, pick);
        const prev = trendTotals(s.trend.prev, pick);
        if (cur === null) return `<div class="card chart"><h3>${title}</h3>${note(missing)}</div>`;
        return `<div class="card chart"><h3>${title}</h3>${trendLineSvg({ cur: s.trend.cur, prev: s.trend.prev, pick, ariaLabel: `${title} by day` })}
          <div class="legend"><span><i></i>${esc(s.period.label)}: <b>${E(`total.${pick}`, `${title}: total`, fmt(cur), { num: true })}</b></span><span><i class="dash"></i>${esc(
            s.period.prevLabel
          )}: <b>${prev === null ? 'no data' : fmt(prev)}</b></span></div></div>`;
      };
      return `<div class="charts">${chart('sessions', 'Organic sessions per day', n.ga)}${chart('clicks', 'Organic clicks per day', n.gsc)}</div>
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
          return `<div class="bar"><span class="bl">${esc(bk.label)}</span><span class="bt"><span${bk.key === 'none' ? ' class="b-none"' : ''} style="width:${((bk.count / maxB) * 100).toFixed(1)}%"></span></span><span class="bv">${E(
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
  /** classes for the section element after "sec": page frame and tone, e.g. "pg pg-light" */
  cls: string;
  /** section heading: the running page header (when switched on) and the title band */
  head: string;
  /** team commentary block ('' when none) */
  comment: string;
  body: string;
  /** running page footer ('' when switched off) */
  foot: string;
}
export interface ReportParts {
  design: ReportDesign;
  branding: ReportBranding;
  /** palette of the content pages (light, or dark with the Dark theme) */
  palette: ReportPalette;
  palettes: ReportPalettes;
  look: ResolvedLook;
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
  /** Texts and logos of the running header and footer (the print page margins repeat them on every page). */
  running: { title: string; agency: string; footLine: string; logo: Record<SurfaceTone, SurfaceLogo> };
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

/** Decorative rings (cover and closing page); colours from the page's CSS variables. */
const rings = (cls: string, view: number, list: { r: number; fill?: string; stroke?: string; op?: number; w?: number }[], cx = view / 2, cy = view / 2) =>
  `<svg class="cv-deco ${cls}" viewBox="0 0 ${view} ${view}" aria-hidden="true">${list
    .map(c => `<circle cx="${cx}" cy="${cy}" r="${c.r}" style="fill:${c.fill || 'none'};${c.stroke ? `stroke:${c.stroke};stroke-width:${c.w || 2}px;` : ''}opacity:${c.op ?? 1}"/>`)
    .join('')}</svg>`;

const coverHtml = (c: Ctx, meta: ReturnType<typeof resolveMeta>, company: CompanyProfile, tone: SurfaceTone) => {
  const { design, branding: b } = c;
  const s = c.r.snapshotData;
  const layout = design.coverLayout;
  const E = c.ed.at('cover', 'cover');
  // The logo always sits on the cover's own page colour (dark for the Mix and Dark themes).
  const logo = logoOnSurface(b, tone);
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
  const pg = `cover pg pg-${tone}`;
  switch (layout) {
    case 'band':
      return `<section class="${pg} cv-band-l">${rings('', 400, [
        { r: 196, stroke: 'var(--primary-fill)', op: 0.28 },
        { r: 140, stroke: 'var(--primary-fill)', op: 0.2 },
        { r: 70, fill: 'var(--accent)', op: 0.95 }
      ])}
        <div class="cv-top cv-row">${brand}${chip}</div>
        <div class="cv-head">${eyebrow}${title}${client}</div>
        ${glance}
        <div class="cv-band">${metaGrid}${contact}</div></section>`;
    case 'split':
      return `<section class="${pg} cv-split-l"><div class="cv-side">${rings('', 360, [
        { r: 170, stroke: 'var(--on-primary)', op: 0.16 },
        { r: 110, stroke: 'var(--on-primary)', op: 0.12 }
      ])}<div class="cv-side-l">Reporting period</div><div class="cv-big"><span>${esc(periodA)}</span>${periodB ? `<span class="y">${esc(periodB)}</span>` : ''}</div><div class="cv-accent"></div></div>
        <div class="cv-main"><div class="cv-row">${brand}</div><div class="cv-head">${eyebrow}${title}${client}</div>${glance}<div class="cv-spacer"></div>${metaGrid}${contact}</div></section>`;
    case 'full-bleed':
      return `<section class="${pg} cv-full-l">${rings('', 600, [
        { r: 220, fill: 'var(--accent)' },
        { r: 296, stroke: 'var(--heading)', op: 0.18 },
        { r: 372, stroke: 'var(--heading)', op: 0.1 }
      ])}
        <div class="cv-row">${brand}${chip}</div>
        <div class="cv-head">${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'minimal':
      return `<section class="${pg} cv-min-l"><div class="cv-row">${brand}<div class="cv-period">${esc(s.period.label)}</div></div>
        <div class="cv-head"><span class="cv-mark"></span>${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'centered':
    default:
      return `<section class="${pg} cv-center-l"><div class="cv-center">${brand}<div class="cv-orn"><span></span><i></i><span></span></div>${eyebrow}${title}${client}<div class="cv-period">${esc(
        s.period.label
      )}</div></div><div class="cv-foot">${metaGrid}${contact}</div></section>`;
  }
};

/** First line of the company footer text, short enough for a page footer (the full text is on the closing page). */
const footerLine = (t: string) => {
  const line = noDash((t || '').split(/\r?\n/).find(x => x.trim()) || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (line.length <= 140) return line;
  const cut = line.slice(0, 137);
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), 100)).trim() + '...';
};

/** Build every piece of a report (cover, contents, sections, end matter, CSS) from its design, branding and look. */
export const buildReportParts = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): ReportParts => {
  const { orig, report, hidden, flags, cleaned } = prepareReport(raw);
  const meta = resolveMeta(report, website, company);
  const requestedId = report.config.designId || company.defaultDesignId;
  const design = report.config.designId
    ? resolveDesign(report.config.designId, opts.designs, report.config.designSnapshot)
    : resolveDesign(company.defaultDesignId, opts.designs);
  const branding = resolveBranding(design, company, report.config.branding);
  const pals = reportPalettes(design, branding);
  const look = resolveLook(report.config.look, design, legacyTheme(requestedId, branding));
  const tone = (kind: PageKind): SurfaceTone => pageTone(look.theme, kind);
  const pal = (t: SurfaceTone) => (t === 'dark' ? pals.dark : pals.light);
  const p = pal(tone('section'));
  const pdf = resolvePdfOptions(report, opts.pdf);
  const fontH = REPORT_FONTS[branding.headingFont]?.css || REPORT_FONTS.inter.css;
  const fontB = REPORT_FONTS[branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const ed = createEditor(report.config.edits, !!opts.editable);
  const c: Ctx = { r: report, orig, pre: cleaned, flags, ed, p: pals.light, pals, look, design, branding, fontB };
  const s = report.snapshotData;
  const order = visibleSections(report);
  const title = (id: ReportSectionId) => ed.value(`${id}.title`, sectionLabel(id));
  const clientName = ed.value('cover.client', meta.clientName);
  const reportTitle = ed.value('cover.title', report.title);

  /* running header and footer */
  const agency = (company.name || '').trim();
  const runTitle = noDash(reportTitle.includes(s.period.label) ? reportTitle : `${reportTitle} · ${s.period.label}`);
  const footLine = footerLine(company.footerText || '');
  const headLogo = { light: logoOnSurface(branding, 'light', 'icon'), dark: logoOnSurface(branding, 'dark', 'icon') };
  const runHead = (t: SurfaceTone) =>
    look.showHeader
      ? `<div class="pg-hd"><span class="pg-hd-b">${headLogo[t].src ? logoImg(headLogo[t], 'sec-logo', '') : `<span class="pg-hd-name">${esc(agency || clientName)}</span>`}</span><span class="pg-hd-t">${esc(runTitle)}</span></div>`
      : '';
  const runFoot = (n: string) =>
    look.showFooter && (agency || footLine || n)
      ? `<div class="pg-ft">${agency ? `<span class="pg-ft-a">${esc(agency)}</span>` : ''}${footLine ? `<span class="pg-ft-c">${esc(footLine)}</span>` : ''}${n ? `<span class="pg-ft-n">${esc(n)}</span>` : ''}</div>`
      : '';

  const total = String(order.length).padStart(2, '0');
  const sections: ReportSectionPart[] = order.map((id, i) => {
    const num = String(i + 1).padStart(2, '0');
    const comment = report.config.notes[id]?.trim();
    const t = tone(HIGHLIGHT_SECTIONS.includes(id) ? 'highlight' : 'section');
    // Mix theme: light content pages open with a dark title band.
    const band = look.theme === 'mix' && t === 'light';
    return {
      id,
      cls: `pg pg-${t}`,
      head: `<header class="sec-h${band ? ' band pg-dark' : ''}">${runHead(band ? 'dark' : t)}<div class="sec-t"><span class="sec-n"><span class="sec-k">Section </span>${num}</span><h2>${ed.at(id, id)(
        'title',
        'Section title',
        sectionLabel(id)
      )}</h2></div></header>`,
      comment: comment ? `<div class="comment"><div class="comment-h">Commentary</div><p>${multiline(comment)}</p></div>` : '',
      body: sectionBody(id, c),
      foot: runFoot(`${num} / ${total}`)
    };
  });

  const ovTone = tone('overview');
  const toc = order.map((id, i) => `<li><a href="#sec-${id}"><span class="toc-n">${String(i + 1).padStart(2, '0')}</span><span class="toc-t">${esc(title(id))}</span></a></li>`).join('');
  const intro = ed.at('cover', 'intro');
  const by = [meta.preparedBy, company.name].filter(Boolean).join(', ');
  const facts = [
    ['Reporting period', `${s.period.label}${s.period.isPartial ? ' (partial)' : ''}`],
    ['Compared with', s.period.prevLabel],
    ['Prepared by', by || 'n/a'],
    ['Sections', String(order.length)]
  ]
    .map(([k, v]) => `<div><span class="k">${esc(k)}</span><span class="v">${esc(v)}</span></div>`)
    .join('');
  const overview = `<section class="overview pg pg-${ovTone}">${runHead(ovTone)}<div class="ov-grid"><div class="ov-intro"><div class="eyebrow">About this report</div><h2 class="ov-h">${ed.at('cover', 'cover')(
    'client',
    'Client name',
    meta.clientName
  )}<span>${esc(s.period.label)} compared with ${esc(s.period.prevLabel)}</span></h2><p class="prose">${intro('text', 'Introduction', meta.intro, { multi: true })}</p><div class="ov-facts">${facts}</div></div>${
    order.length ? `<nav class="toc"><div class="eyebrow">Contents</div><ol>${toc}</ol></nav>` : ''
  }</div>${runFoot('')}</section>`;

  const cover = coverHtml(c, meta, company, tone('cover'));

  /* closing page: next steps, contact, closing line */
  const endTone = tone('end');
  const footer = company.footerText.trim();
  const endLogo = logoOnSurface(branding, endTone);
  const E = ed.at('cover', 'end');
  const recIds = uniqueIds();
  const steps = reportRecommendations(report)
    .map(t => ed.value(`recommendations.rec.${recIds(textHash(t))}`, t))
    .slice(0, 3);
  const contactWho = meta.preparedBy || company.name;
  const endMeta = `Prepared ${meta.preparedBy ? `by ${meta.preparedBy} ` : ''}for ${clientName}\n${s.period.label} · generated ${meta.generated}`;
  const end = `<footer class="doc-end pg pg-${endTone}">${rings('', 520, [
    { r: 250, stroke: 'var(--primary-fill)', op: 0.25 },
    { r: 180, stroke: 'var(--primary-fill)', op: 0.18 },
    { r: 96, fill: 'var(--accent)', op: 0.9 }
  ])}<div class="end-main"><div class="eyebrow">Thank you</div><h2 class="end-h">${E('title', 'Closing title', steps.length ? 'Next steps' : 'Thank you for reading')}</h2><p class="end-lede">${E(
    'lede',
    'Closing text',
    `Questions about this report? ${contactWho ? `Contact ${contactWho}` : 'Get in touch'} any time; we are happy to walk you through the numbers.`,
    { multi: true }
  )}</p>${steps.length ? `<ol class="end-steps">${steps.map((t, i) => `<li><span class="rec-n">${i + 1}</span><span>${esc(t)}</span></li>`).join('')}</ol>` : ''}</div><div class="end-row"><div class="end-brand">${logoImg(
    endLogo,
    'end-logo',
    company.name || 'Logo'
  )}${company.name ? `<div class="end-name">${esc(company.name)}</div>` : ''}${
    meta.contactLines.length ? `<div class="end-contact">${meta.contactLines.map(esc).join('<br>')}</div>` : ''
  }</div><div class="end-meta">${E('meta', 'Closing line', endMeta, { multi: true })}</div></div>${footer ? `<div class="end-note">${E('note', 'Closing note', footer, { multi: true })}</div>` : ''}</footer>`;

  const rootClass = [
    'rpt',
    `d-${design.id.replace(/[^a-z0-9-]/gi, '')}`,
    `theme-${look.theme}`,
    `cv-${design.coverLayout}`,
    `card-${design.cardStyle}`,
    `tbl-${design.tableStyle}`,
    `h-${design.headingStyle}`,
    `dens-${design.density}`,
    look.showHeader ? 'hdr-on' : 'hdr-off',
    look.showFooter ? 'ftr-on' : 'ftr-off',
    `logo-${look.logoSize}`,
    `fs-${look.fontScale}`,
    look.theme === 'dark' ? 'is-dark' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return {
    design,
    branding,
    palette: p,
    palettes: pals,
    look,
    pdf,
    rootClass,
    fontHref: fontLinkHref(branding),
    css: (scope: string) => componentCss(scope, { design, pals, look, fontH, fontB }),
    cover,
    overview,
    sections,
    end,
    hidden,
    clientName,
    periodLabel: s.period.label,
    docTitle: `${clientName}: ${reportTitle}`,
    running: { title: runTitle, agency, footLine, logo: headLogo },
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
/* Print: page boxes, running header / footer in the page margins       */
/* ------------------------------------------------------------------ */
const PX_MM = 25.4 / 96;
/** CSS url() of a (safe) logo URL. */
const cssUrl = (u: string) => `url("${u.replace(/\\/g, '\\\\').replace(/"/g, '%22').replace(/[\r\n]/g, '')}")`;

/** Width / height of a data-URL image (PNG, GIF, SVG with size or viewBox), or null when it cannot be read. */
export const imageAspect = (src: string): number | null => {
  const m = /^data:image\/(png|gif|svg\+xml);base64,(.*)$/i.exec(src);
  if (!m) return null;
  try {
    const bin = atob(m[2].slice(0, m[1].toLowerCase() === 'svg+xml' ? 4000 : 40));
    const u32 = (i: number) => ((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) | (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0;
    const u16le = (i: number) => bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8);
    let w = 0;
    let h = 0;
    if (m[1].toLowerCase() === 'png') {
      w = u32(16);
      h = u32(20);
    } else if (m[1].toLowerCase() === 'gif') {
      w = u16le(6);
      h = u16le(8);
    } else {
      const tag = /<svg\b[^>]*>/i.exec(bin)?.[0] || '';
      const vb = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
      const wa = /\swidth\s*=\s*["']([\d.]+)(px)?["']/i.exec(tag);
      const ha = /\sheight\s*=\s*["']([\d.]+)(px)?["']/i.exec(tag);
      if (vb) [w, h] = [Number(vb[1]), Number(vb[2])];
      else if (wa && ha) [w, h] = [Number(wa[1]), Number(ha[1])];
    }
    return w > 0 && h > 0 ? w / h : null;
  } catch {
    return null;
  }
};

/** @page rules: A4 boxes with the running header / footer in the margins; dark pages on a named page. */
const pageCss = (parts: ReportParts) => {
  const { pdf, palettes, look, running } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const fontB = REPORT_FONTS[parts.branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const pageBg = look.theme === 'dark' ? palettes.dark.bg : palettes.light.bg;
  if (!pdf.pageBreaks) {
    // One continuous page: the height is replaced at print time (pdf.ts, or the script below in the standalone file).
    return `@page { size: ${sz.w}mm ${sz.h}mm; margin: 0; background: ${pageBg}; }`;
  }
  const { top, bottom } = pageMargins(look);
  const hpx = LOGO_SIZES[look.logoSize]?.header || 20;
  const hmm = +(hpx * PX_MM).toFixed(2);
  const box = (p: ReportPalette) => `font-family: ${fontB}; font-size: 8pt; color: ${p.muted};`;
  const logoBox = (t: SurfaceTone, p: ReportPalette) => {
    const l = running.logo[t];
    const pad = 'vertical-align: bottom; padding-bottom: 4.5mm;';
    if (!l.src) return `@top-left { content: ${cssStr(running.agency || parts.clientName)}; ${box(p)} font-weight: 700; color: ${p.heading}; ${pad} }`;
    const ar = Math.max(0.6, Math.min(10, imageAspect(l.src) ?? 4));
    if (!l.chip) {
      const w = Math.min(70, hmm * ar + 1).toFixed(1);
      return `@top-left { content: ""; width: ${w}mm; background: ${cssUrl(l.src)} no-repeat left bottom 4.5mm / auto ${hmm}mm; }`;
    }
    // light logo on a dark page: on a white chip sized from the logo's proportions
    const lh = Math.max(3, hmm - 1.4);
    const cw = Math.min(70, lh * ar + 4.4);
    const ch = lh + 2.8;
    const chipSvg = `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${(cw * 10).toFixed(0)} ${(ch * 10).toFixed(0)}'><rect width='100%' height='100%' rx='${(ch * 2.6).toFixed(0)}' fill='#ffffff'/></svg>`)}`;
    return `@top-left { content: ""; width: ${(cw + 1).toFixed(1)}mm; background: ${cssUrl(l.src)} no-repeat left 2.2mm bottom ${(4.5 - (ch - lh) / 2 + 1.4).toFixed(2)}mm / auto ${lh.toFixed(2)}mm, ${cssUrl(chipSvg)} no-repeat left bottom ${(4.5 - (ch - hmm) / 2).toFixed(2)}mm / ${cw.toFixed(2)}mm ${ch.toFixed(2)}mm; }`;
  };
  const header = (t: SurfaceTone, p: ReportPalette) =>
    look.showHeader ? `${logoBox(t, p)} @top-right { content: ${cssStr(running.title)}; ${box(p)} vertical-align: bottom; padding-bottom: 4.5mm; text-align: right; }` : '';
  const left = [running.agency, running.footLine].filter(Boolean).join('  ·  ');
  const footer = (p: ReportPalette) =>
    look.showFooter
      ? `${left ? `@bottom-left { content: ${cssStr(left)}; ${box(p)} vertical-align: top; padding-top: 4.5mm; }` : ''} @bottom-right { content: "Page " counter(page) " of " counter(pages); ${box(p)} vertical-align: top; padding-top: 4.5mm; text-align: right; white-space: nowrap; }`
      : '';
  const L = palettes.light;
  const D = palettes.dark;
  return `@page { size: A4 ${pdf.orientation}; margin: ${top}mm 14mm ${bottom}mm; background: ${L.bg}; ${header('light', L)} ${footer(L)} }
@page dark { background: ${D.bg}; ${header('dark', D)} ${footer(D)} }
@page cover { margin: 0; @top-left { content: none; background: none; } @top-right { content: none; } @bottom-left { content: none; } @bottom-right { content: none; } }`;
};
/** Page margins in mm (smaller where the header or footer is switched off). */
const pageMargins = (look: ResolvedLook) => ({ top: look.showHeader ? 18 : 13, bottom: look.showFooter ? 17 : 13 });

/** Page / print rules for the standalone document. `P` is the selector prefix for print-layout rules. */
const printRules = (P: string, parts: ReportParts) => {
  const { pdf, look, palettes } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const paged = pdf.pageBreaks;
  const { top, bottom } = pageMargins(look);
  const pageBg = look.theme === 'dark' ? palettes.dark.bg : palettes.light.bg;
  const common = `
${P}html, ${P}body { background: ${paged ? 'transparent' : pageBg} !important; }
${P}body { margin: 0; }
${P}.toolbar { display: none !important; }
${P}.rpt { max-width: none; margin: 0; padding: 0; }
${P}.rpt .pg { border: 0; border-radius: 0; box-shadow: none; margin: 0; }
${P}.rpt .tbl { overflow: visible; }
${P}.rpt .sec-h, ${P}.rpt .sec h3, ${P}.rpt .eyebrow, ${P}.rpt .toc .eyebrow, ${P}.rpt .chart h3 { break-after: avoid; page-break-after: avoid; }
${P}.rpt .card, ${P}.rpt .chart, ${P}.rpt tr, ${P}.rpt .fine, ${P}.rpt .comment, ${P}.rpt .callout, ${P}.rpt .note, ${P}.rpt .tasks li, ${P}.rpt .bar, ${P}.rpt .recs li, ${P}.rpt .split, ${P}.rpt .kpis, ${P}.rpt .charts, ${P}.rpt .mini, ${P}.rpt .legend, ${P}.rpt .end-steps li, ${P}.rpt .end-row, ${P}.rpt .cv-meta, ${P}.rpt .mk-card, ${P}.rpt .toc li { break-inside: avoid; page-break-inside: avoid; }
${P}.rpt p, ${P}.rpt li { orphans: 3; widows: 3; }
${P}.rpt thead { display: table-header-group; }
${P}.rpt .cover { min-height: 0; }`;
  if (!paged)
    return `${common}
${P}.rpt { width: ${sz.w}mm; }
${P}.rpt .overview, ${P}.rpt .sec { padding: 12mm 14mm 10mm; }
${P}.rpt .doc-end { padding: 14mm 14mm 12mm; }
${P}.rpt .sec-h.band { margin: -12mm -14mm 8mm; padding: 8mm 14mm; border-radius: 0; }
${P}.rpt .cover { min-height: ${Math.round(sz.h * 0.9)}mm; }`;
  return `${common}
${P}.rpt .overview, ${P}.rpt .sec, ${P}.rpt .doc-end { padding: 0; }
${P}.rpt .pg-hd, ${P}.rpt .pg-ft { display: none; }
${P}.rpt .cover { height: calc(${sz.h}mm - 1px); page: cover; break-after: page; page-break-after: always; }
${P}.rpt .overview { break-after: page; page-break-after: always; }
${P}.rpt .sec { break-before: page; page-break-before: always; }
${P}.rpt .doc-end { break-before: page; page-break-before: always; min-height: calc(${sz.h - top - bottom}mm - 2px); display: flex; flex-direction: column; justify-content: center; }
${P}.rpt .doc-end .end-row { margin-top: 18mm; }
${P}.rpt .overview.pg-dark, ${P}.rpt .sec.pg-dark, ${P}.rpt .doc-end.pg-dark { page: dark; }
${P}.rpt .sec-h.band { margin: 0 0 7mm; padding: 6mm 7mm 6.5mm; border-radius: var(--r); }
${P}.rpt .sec-h.band::after { right: -70px; top: -110px; }
${P}.rpt .cv-deco { print-color-adjust: exact; }
${P}.rpt .doc-end .cv-deco { display: none; }`;
};

/* ------------------------------------------------------------------ */
/* Full document                                                       */
/* ------------------------------------------------------------------ */
export const buildReportHtml = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): string => {
  const parts = buildReportParts(raw, website, company, opts);
  const { pdf, palettes, look } = parts;
  const back = look.theme === 'dark' ? palettes.dark : palettes.light;
  const sz = pageSizeMm(pdf.orientation);
  const sections = parts.sections.map(sec => `<section class="sec ${sec.cls}" id="sec-${sec.id}">${sec.head}${sec.comment}${sec.body}${sec.foot}</section>`).join('\n');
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
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: ${back.backdrop}; }
  body { margin: 0; background: ${back.backdrop}; }
  .rpt { max-width: 940px; margin: 0 auto; padding: 24px 16px 40px; }
  .toolbar { max-width: 940px; margin: 0 auto; padding: 16px 16px 0; display: flex; justify-content: flex-end; }
  .toolbar button { font: 700 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: ${back.primary}; color: ${back.onPrimary}; border: 0; border-radius: 10px; padding: 11px 18px; cursor: pointer; }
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
<main class="${parts.rootClass}" data-orientation="${pdf.orientation}" data-page-breaks="${pdf.pageBreaks ? 'on' : 'off'}" data-theme="${look.theme}">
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
 * CSV of the key tables of the sections shown in the report. Exclusions and the positive tone's row-level hiding apply (left-out rows and the
 * Declining pages block are not exported); manual text edits do not: the CSV keeps the measured data.
 */
export const buildReportCsv = (raw: MonthlyReport, website: Website): string => {
  const { report, sets } = prepareReport(raw);
  const s = report.snapshotData;
  const out: unknown[][] = [];
  const shown = new Set(visibleSections(report));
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
  if (shown.has('summary')) block('Key metrics', ['Metric', 'This period', 'Previous period'], metricRows.filter(([key]) => !sets.metrics.has(key)).map(([, label, cur, prev]) => [label, cur, prev]));
  if (shown.has('topPages')) block('Top pages', ['Page', 'Category', 'Clicks', 'Prev clicks', 'Sessions', 'Prev sessions', 'Impressions', 'Position', 'Prev position'],
    s.topPages.map(p => [p.path, p.category, p.clicks, p.prevClicks, p.sessions, p.prevSessions, p.impressions, p.position || null, p.prevPosition || null]));
  if (shown.has('topQueries')) block('Top queries', ['Query', 'Branded', 'Clicks', 'Prev clicks', 'Impressions', 'Prev impressions', 'CTR %', 'Position', 'Prev position'],
    [...s.topNonBrandedQueries, ...s.topBrandedQueries].map(q => [q.query, q.isBranded ? 'yes' : 'no', q.clicks, q.prevClicks, q.impressions, q.prevImpressions, q.ctr, q.position || null, q.prevPosition || null]));
  if (shown.has('keywords') || shown.has('appendix')) block('Keyword rankings', ['Keyword', 'Rank', 'Previous rank', 'Checked this month', 'Rank source', 'Market', 'Category', 'URL'],
    s.keywords.all.map(r => [r.keyword, r.rank, r.prevRank, r.checked ? 'yes' : 'no', r.checked && r.source ? (r.source === 'live' ? 'Live' : 'Estimate') : '', r.checked ? r.scope || '' : '', r.category, r.url]));
  if (shown.has('declining'))
    block('Declining pages', ['Page', 'Category', 'Sessions', 'Prev sessions', 'Loss', 'Drop %', 'Clicks', 'Prev clicks', 'Priority', 'Planned actions'],
      s.declining.map(d => [d.path, d.category, d.sessions, d.prevSessions, d.loss, d.dropPct, d.clicks, d.prevClicks, d.priority, d.actions.map(a => `${a.title} (${a.status})`).join('; ')]));
  if (shown.has('work')) block('Work', ['Status', 'Task', 'Type', 'Date', 'Page / keyword', 'Priority'], [
    ...s.work.completed.map(a => ['Completed', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.inProgress.map(a => ['In progress', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.nextMonth.map(a => ['Next month', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority])
  ]);
  if (shown.has('pipeline')) block('Optimization results', ['Page', 'Result', 'Sessions before', 'Sessions after', 'Clicks before', 'Clicks after', 'Position before', 'Position after'],
    s.pipelineWins.map(p => [p.path, p.outcomeLabel, p.before.sessions, p.after.sessions, p.before.clicks, p.after.clicks, p.before.position || null, p.after.position || null]));
  const a = s.aiVisibility;
  if (a && shown.has('aiVisibility')) {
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
  // Research sections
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
