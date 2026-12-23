import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown, Loader2 } from 'lucide-react';
import type { CmpSourceTag, CmpWeightSource, CmpWeights } from '../../types/competitors';
import { fmt, signed } from '../ui/metrics';

/* ------------------------------ Formatting ------------------------------ */

export const NA = 'n/a';
export const pct = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? NA : `${(v * 100).toFixed(d)}%`);
/** Change in percentage points: "+1.2 pt". */
export const pts = (v: number | null | undefined, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? NA : `${signed(v * 100, d)} pt`);
export const num = (v: number | null | undefined, d = 0) => (v === null || v === undefined || Number.isNaN(v) ? NA : fmt(v, d));
export const pos = (v: number | null | undefined) => (v === null || v === undefined ? NA : String(v));
export const day = (iso?: string | null) => (iso ? iso.slice(0, 10) : NA);
export const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : NA);

/** Stable colours: the site uses the brand blue, competitors a fixed palette. */
export const SITE_COLOR = '#101ec5';
/** Validated categorical order (CVD-checked, fixed order, never cycled); competitors past the seventh share a neutral grey. */
const PALETTE = ['#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const OTHER_COLOR = '#94a3b8';
export const colorFor = (domain: string, list: string[], site: string) => {
  if (domain === site) return SITE_COLOR;
  const i = list.filter(d => d !== site).indexOf(domain);
  return i >= 0 && i < PALETTE.length ? PALETTE[i] : OTHER_COLOR;
};

/* ------------------------------ Source badges ------------------------------ */

const TAGS: Record<CmpSourceTag, { label: string; cls: string; title: string }> = {
  measured: { label: 'Measured', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', title: 'Read directly: crawl of the page, Search Console or Chrome UX Report.' },
  third_party: { label: 'Third party', cls: 'bg-sky-50 text-sky-800 border-sky-200', title: 'From an outside provider (named next to the value).' },
  estimated: { label: 'Estimated', cls: 'bg-amber-50 text-amber-800 border-amber-200', title: 'Calculated with a model (click-through curve and keyword weights).' },
  ai: { label: 'AI summary', cls: 'bg-violet-50 text-violet-800 border-violet-200', title: 'Written by AI from the data on this screen only. Check before you use it.' }
};

export const SourceBadge: React.FC<{ tag: CmpSourceTag; detail?: string; className?: string }> = ({ tag, detail, className = '' }: { tag: CmpSourceTag; detail?: string; className?: string }) => {
  const t = TAGS[tag];
  return (
    <span title={detail ? `${t.title} ${detail}` : t.title} className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] leading-4 px-1.5 rounded-full font-bold uppercase tracking-wide border ${t.cls} ${className}`}>
      {t.label}
      {detail ? <span className="normal-case font-semibold tracking-normal ml-1 opacity-80">{detail}</span> : null}
    </span>
  );
};

/** How a keyword got its weight, for tooltips. */
export const weightTitle = (ws: CmpWeightSource, label?: string) =>
  ws === 'gsc' ? 'Search Console impressions'
    : ws === 'imputed' ? 'No Search Console impressions: median weight of the sample'
      : ws === 'volume' ? `Monthly search volume${label ? ` (${label})` : ''}`
        : ws === 'volume_imputed' ? 'No search volume for this keyword: the lowest known volume of the sample'
          : ws === 'volume_pending' ? 'Search volume not looked up yet'
            : 'Equal weights';
/** Marks weights that were filled in rather than read. */
export const weightMark = (ws: CmpWeightSource) => (ws === 'imputed' || ws === 'volume_imputed' ? '*' : '');
export const weightFootnote = (w?: CmpWeights | null) =>
  w?.pending ? 'Search volumes are looked up when the run starts.'
  : !w || w.mode === 'gsc' ? '* No Search Console impressions for this keyword: it gets the median weight of the sample.'
    : w.mode === 'volume' ? '* No search volume for this keyword: it gets the lowest known volume of the sample.'
      : 'Every keyword counts the same.';

/** Where the keyword weights come from: search volume (third party), Search Console (measured) or none. */
export const WeightsBadge: React.FC<{ w?: CmpWeights | null }> = ({ w }: { w?: CmpWeights | null }) => {
  if (!w) return null;
  if (w.mode === 'volume') return <SourceBadge tag="third_party" detail={`${w.label.replace(/^Third party:\s*/i, '')} volumes`} />;
  if (w.mode === 'gsc') return <SourceBadge tag="measured" detail="Search Console impressions" />;
  return <Pill title={w.reason || 'Every keyword counts the same.'}>Equal weights</Pill>;
};

/** Small neutral pill (counts, states). */
export const Pill: React.FC<{ children: React.ReactNode; tone?: 'slate' | 'blue' | 'green' | 'red' | 'amber' | 'yellow'; title?: string }> = ({ children, tone = 'slate', title }: { children: React.ReactNode; tone?: 'slate' | 'blue' | 'green' | 'red' | 'amber' | 'yellow'; title?: string }) => {
  const c = {
    slate: 'bg-slate-100 text-slate-700 border-slate-200',
    blue: 'bg-blue-50 text-[#101ec5] border-blue-200',
    green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    red: 'bg-rose-50 text-rose-800 border-rose-200',
    amber: 'bg-amber-50 text-amber-800 border-amber-200',
    yellow: 'bg-[#f5d708]/30 text-slate-900 border-[#f5d708]'
  }[tone];
  return <span title={title} className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] leading-4 px-1.5 rounded-full font-bold border ${c}`}>{children}</span>;
};

/* ------------------------------ Layout ------------------------------ */

export const Card: React.FC<{ title?: React.ReactNode; badge?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }> = ({ title, badge, actions, children, className = '', id }: { title?: React.ReactNode; badge?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) => (
  <section id={id} className={`bg-white border border-slate-200 rounded-2xl shadow-xs min-w-0 ${className}`}>
    {(title || actions) && (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-5 pt-4">
        {title && (
          <h3 className="font-heading font-bold text-slate-900 text-sm flex flex-wrap items-center gap-2 min-w-0">
            <span className="min-w-0">{title}</span>
            {badge}
          </h3>
        )}
        {actions && <div className="flex flex-wrap items-center gap-2 sm:ml-auto">{actions}</div>}
      </div>
    )}
    <div className="p-4 sm:p-5">{children}</div>
  </section>
);

export const Kpi: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; badge?: React.ReactNode }> = ({ label, value, sub, badge }: { label: string; value: React.ReactNode; sub?: React.ReactNode; badge?: React.ReactNode }) => (
  <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 min-w-0">
    <div className="flex flex-wrap items-center content-start gap-1.5 lg:max-2xl:min-h-11 text-xs font-bold text-slate-500 uppercase tracking-wide">
      <span>{label}</span>
      {badge}
    </div>
    <div className="font-heading text-2xl font-bold text-slate-900 mt-1 tabular-nums">{value}</div>
    {sub !== undefined && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
  </div>
);

export const Empty: React.FC<{ icon?: React.ElementType; title: string; children?: React.ReactNode }> = ({ icon: Icon, title, children }: { icon?: React.ElementType; title: string; children?: React.ReactNode }) => (
  <div className="py-10 px-4 text-center">
    {Icon && <Icon className="w-9 h-9 mx-auto text-slate-300 mb-3" aria-hidden="true" />}
    <div className="text-sm font-semibold text-slate-800">{title}</div>
    {children && <div className="text-xs text-slate-500 mt-1.5 max-w-lg mx-auto leading-relaxed">{children}</div>}
  </div>
);

export const Spinner: React.FC<{ label?: string }> = ({ label }: { label?: string }) => (
  <span className="inline-flex items-center gap-2 text-xs text-slate-500" role="status">
    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
    {label}
  </span>
);

export const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-1';
export const btnPrimary = `${btn} bg-[#101ec5] border-[#101ec5] text-white hover:bg-[#0c179c]`;
export const btnGhost = `${btn} bg-white border-slate-300 text-slate-700 hover:bg-slate-50`;
export const btnDark = `${btn} bg-slate-900 border-slate-900 text-white hover:bg-black`;
export const input = 'w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-[#101ec5] focus:ring-1 focus:ring-[#101ec5] disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed';
export const label = 'block text-xs font-bold text-slate-600 mb-1';

export const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: string }> = ({ checked, onChange, label: text, disabled, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; hint?: string }) => (
  <label className={`flex items-start gap-2.5 text-xs ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={text}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`mt-0.5 relative inline-flex h-4 w-7 shrink-0 rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] ${checked ? 'bg-[#101ec5]' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
    </button>
    <span>
      <span className="font-semibold text-slate-800">{text}</span>
      {hint && <span className="block text-slate-500 mt-0.5">{hint}</span>}
    </span>
  </label>
);

export const Notice: React.FC<{ tone?: 'info' | 'warn' | 'error' | 'ok'; children: React.ReactNode; className?: string }> = ({ tone = 'info', children, className = '' }: { tone?: 'info' | 'warn' | 'error' | 'ok'; children: React.ReactNode; className?: string }) => {
  const c = { info: 'bg-blue-50 border-blue-200 text-blue-900', warn: 'bg-amber-50 border-amber-200 text-amber-900', error: 'bg-rose-50 border-rose-200 text-rose-900', ok: 'bg-emerald-50 border-emerald-200 text-emerald-900' }[tone];
  return <div role={tone === 'error' ? 'alert' : undefined} className={`border rounded-xl px-3 py-2.5 text-xs leading-relaxed ${c} ${className}`}>{children}</div>;
};

/* ------------------------------ Sortable tables ------------------------------ */

export type SortDir = 'asc' | 'desc';
/** Sorting with nulls always last. `get` maps a row and a column key to a sortable value. */
export function useSort<T>(rows: T[], get: (row: T, key: string) => number | string | null | undefined, initial: { key: string; dir: SortDir }) {
  const [sort, setSort] = useState(initial) as [{ key: string; dir: SortDir }, React.Dispatch<React.SetStateAction<{ key: string; dir: SortDir }>>];
  const sorted: T[] = useMemo(() => {
    const out = rows.slice();
    out.sort((a, b) => {
      const x = get(a, sort.key);
      const y = get(b, sort.key);
      const xn = x === null || x === undefined || x === '';
      const yn = y === null || y === undefined || y === '';
      if (xn || yn) return xn === yn ? 0 : xn ? 1 : -1;
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.dir === 'asc' ? c : -c;
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sort]);
  const toggle = (key: string, firstDir: SortDir = 'desc') => setSort((s: { key: string; dir: SortDir }) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: firstDir }));
  return { sorted, sort, toggle };
}

export const thc = 'px-2.5 py-2 text-xs uppercase font-bold text-slate-500 tracking-wider whitespace-nowrap';
export const tdc = 'px-2.5 py-2 align-middle';

export const SortTh: React.FC<{ k: string; sort: { key: string; dir: SortDir }; onSort: (k: string, d?: SortDir) => void; children: React.ReactNode; right?: boolean; firstDir?: SortDir; title?: string; className?: string }> = ({ k, sort, onSort, children, right, firstDir = 'desc', title, className = '' }: { k: string; sort: { key: string; dir: SortDir }; onSort: (k: string, d?: SortDir) => void; children: React.ReactNode; right?: boolean; firstDir?: SortDir; title?: string; className?: string }) => {
  const active = sort.key === k;
  const Icon = active ? (sort.dir === 'asc' ? ArrowUp : ArrowDown) : ChevronsUpDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`${thc} ${right ? 'text-right' : 'text-left'} ${className}`} title={title}>
      <button type="button" onClick={() => onSort(k, firstDir)} className={`inline-flex items-center gap-1 uppercase hover:text-slate-900 ${active ? 'text-slate-900' : ''} ${right ? 'flex-row-reverse' : ''}`}>
        {children}
        <Icon className="w-3 h-3 shrink-0" aria-hidden="true" />
      </button>
    </th>
  );
};

/** Show N rows with a "Show more" button. */
export function usePaged<T>(rows: T[], size = 50) {
  const [n, setN] = useState(size) as [number, React.Dispatch<React.SetStateAction<number>>];
  return { shown: rows.slice(0, n), more: rows.length > n ? () => setN(x => x + size) : null, left: Math.max(0, rows.length - n) };
}

export const MoreButton: React.FC<{ onClick: (() => void) | null; left: number }> = ({ onClick, left }: { onClick: (() => void) | null; left: number }) =>
  onClick ? (
    <div className="p-3 text-center border-t border-slate-100">
      <button type="button" onClick={onClick} className={btnGhost}>Show more ({left} left)</button>
    </div>
  ) : null;

/* ------------------------------ CSV ------------------------------ */

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
};

export function downloadCsv(name: string, header: string[], rows: unknown[][]) {
  const text = '﻿' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Domain with a colour dot. */
export const DomainLabel: React.FC<{ domain: string; color: string; isSite?: boolean; label?: string }> = ({ domain, color, isSite, label: name }: { domain: string; color: string; isSite?: boolean; label?: string }) => (
  <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color }} aria-hidden="true" />
    <span className="font-semibold text-slate-900 truncate" title={domain}>{domain}</span>
    {name && <span className="text-slate-500 truncate hidden sm:inline">{name}</span>}
    {isSite && <Pill tone="blue">You</Pill>}
  </span>
);

/** Position cell: green top 3, blue top 10, grey beyond, n/a when not found. */
export const PosCell: React.FC<{ p: number | null | undefined; checkedTo?: number }> = ({ p, checkedTo }: { p: number | null | undefined; checkedTo?: number }) => {
  if (p === null || p === undefined) return <span className="text-slate-400 font-mono" title={checkedTo ? `Not in the top ${checkedTo} results returned` : 'Not found in the results'}>{checkedTo ? `>${checkedTo}` : NA}</span>;
  const c = p <= 3 ? 'bg-emerald-100 text-emerald-900' : p <= 10 ? 'bg-blue-100 text-blue-900' : 'bg-slate-100 text-slate-700';
  return <span className={`inline-flex min-w-[1.6rem] justify-center px-1 rounded font-mono font-bold text-[11px] ${c}`}>{p}</span>;
};

export const FEATURE_LABEL: Record<string, string> = {
  featured_snippet: 'Featured snippet',
  people_also_ask: 'People also ask',
  local_pack: 'Local pack',
  top_stories: 'Top stories',
  videos: 'Videos',
  images: 'Images',
  knowledge_graph: 'Knowledge panel',
  ai_overview: 'AI Overview',
  shopping: 'Shopping'
};
export const FEATURE_SHORT: Record<string, string> = {
  featured_snippet: 'FS', people_also_ask: 'PAA', local_pack: 'Local', top_stories: 'News', videos: 'Video', images: 'Img', knowledge_graph: 'KP', ai_overview: 'AIO', shopping: 'Shop'
};
