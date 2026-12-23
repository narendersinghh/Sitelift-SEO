import React from 'react';
import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, Download, Info } from 'lucide-react';
import { fmt, signed } from '../ui/metrics';

/** Where a number comes from. Every number on the Market screens carries one of these. */
export type SourceKind = 'measured' | 'third_party' | 'estimated' | 'ai';

const SOURCE: Record<SourceKind, { label: string; cls: string; title: string }> = {
  measured: { label: 'Measured', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', title: 'Measured by Google Search Console' },
  third_party: { label: 'Third party', cls: 'bg-violet-50 text-violet-800 border-violet-200', title: 'From a named third-party provider' },
  estimated: { label: 'Estimated', cls: 'bg-amber-50 text-amber-900 border-amber-200', title: 'Calculated with a model (CTR curve)' },
  ai: { label: 'AI estimate', cls: 'bg-[#f5d708]/30 text-slate-900 border-[#f5d708]', title: 'Written by AI from the data shown; check before use' }
};

export const SourceBadge: React.FC<{ kind: SourceKind; text?: string; title?: string }> = ({ kind, text, title }) => (
  <span title={title || SOURCE[kind].title} className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-full border px-1.5 py-px text-[11px] font-semibold ${SOURCE[kind].cls}`}>
    {text || SOURCE[kind].label}
  </span>
);

export const Pill: React.FC<{ className?: string; title?: string; children: React.ReactNode }> = ({ className = '', title, children }) => (
  <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${className}`}>
    {children}
  </span>
);

export const ChangePill: React.FC<{ pct: number | null | undefined; title?: string; invert?: boolean }> = ({ pct, title, invert }) => {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return <Pill className="bg-slate-50 border-slate-200 text-slate-500" title={title}>n/a</Pill>;
  const flat = Math.abs(pct) < 0.5;
  const good = invert ? pct < 0 : pct > 0;
  return (
    <Pill title={title} className={flat ? 'bg-slate-50 border-slate-200 text-slate-600' : good ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}>
      {signed(pct, Math.abs(pct) < 10 ? 1 : 0, '%')}
    </Pill>
  );
};

export const Note: React.FC<{ tone?: 'error' | 'warn' | 'info'; children: React.ReactNode }> = ({ tone = 'info', children }) => {
  const cls = tone === 'error' ? 'bg-rose-50 border-rose-200 text-rose-900' : tone === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-600';
  const Icon = tone === 'info' ? Info : AlertCircle;
  return (
    <div className={`flex items-start gap-2 p-3 rounded-xl border text-xs leading-relaxed ${cls}`}>
      <Icon className="w-4 h-4 shrink-0 mt-px" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
};

export const Section: React.FC<{ icon: React.FC<{ className?: string }>; title: string; badge?: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; id?: string }> = ({
  icon: Icon,
  title,
  badge,
  subtitle,
  right,
  children,
  id
}) => (
  <section id={id} className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
    <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0 flex-1 basis-64">
        <div className="p-2 rounded-xl bg-[#101ec5]/10 text-[#101ec5] shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-heading text-sm font-bold text-slate-900">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
      </div>
      {right && <div className="flex items-center gap-2 flex-wrap">{right}</div>}
    </div>
    <div className="p-4 sm:p-5 space-y-4">{children}</div>
  </section>
);

export const Kpi: React.FC<{ label: string; value: React.ReactNode; source: SourceKind; sub?: React.ReactNode; pill?: React.ReactNode; title?: string; className?: string }> = ({ label, value, source, sub, pill, title, className = '' }) => (
  <div className={`p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 min-w-0 ${className}`} title={title}>
    <div className="flex flex-wrap items-center content-start gap-x-1.5 gap-y-1 lg:max-2xl:min-h-11">
      <span className="text-xs uppercase font-bold text-slate-500 tracking-wider leading-tight pt-0.5 min-w-0">{label}</span>
      <SourceBadge kind={source} />
    </div>
    <div className="mt-1 flex items-center gap-2 flex-wrap">
      <span className="text-xl sm:text-2xl font-extrabold text-slate-900 font-mono leading-none">{value}</span>
      {pill}
    </div>
    {sub && <div className="text-xs text-slate-500 mt-1.5 leading-snug">{sub}</div>}
  </div>
);

export const btn = 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition disabled:opacity-50 disabled:cursor-not-allowed';
export const btnPrimary = `${btn} bg-[#101ec5] hover:bg-[#0d18a0] text-white shadow-xs`;
export const btnGhost = `${btn} bg-white border border-slate-300 hover:bg-slate-50 text-slate-800`;
export const inputCls = 'px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#101ec5]/40 focus:border-[#101ec5]';

export const fmtN = (n: number | null | undefined, d = 0) => fmt(n, d);
export const fmtPct = (n: number | null | undefined, d = 1) => (n === null || n === undefined || !Number.isFinite(n) ? 'n/a' : `${fmt(n, d)}%`);
export const fmtSigned = (n: number | null | undefined, d = 1, suffix = '%') => (n === null || n === undefined || !Number.isFinite(n) ? 'n/a' : signed(n, d, suffix));
export const fmtDateTime = (d: string | null | undefined) => {
  if (!d) return 'n/a';
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? 'n/a' : t.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};
export const fmtDate = (d: string | null | undefined) => {
  if (!d) return 'n/a';
  const t = new Date(d.length === 10 ? d + 'T00:00:00Z' : d);
  return Number.isNaN(t.getTime()) ? 'n/a' : t.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: d.length === 10 ? 'UTC' : undefined });
};
export const fmtRange = (a?: string | null, b?: string | null) => (a && b ? `${fmtDate(a)} to ${fmtDate(b)}` : 'n/a');

export function downloadCsv(name: string, csv: string) {
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const CsvButton: React.FC<{ onClick: () => void; disabled?: boolean; label?: string }> = ({ onClick, disabled, label = 'CSV' }) => (
  <button type="button" onClick={onClick} disabled={disabled} className={btnGhost} title="Download as CSV">
    <Download className="w-3.5 h-3.5" /> {label}
  </button>
);

export type SortDir = 'asc' | 'desc';
export interface SortState<K extends string> {
  key: K;
  dir: SortDir;
}

/** Sortable header cell. */
export function SortTh<K extends string>({ k, sort, onSort, children, align = 'right', title }: { k: K; sort: SortState<K>; onSort: (s: SortState<K>) => void; children: React.ReactNode; align?: 'left' | 'right'; title?: string }) {
  const active = sort.key === k;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`px-2.5 py-2 text-xs uppercase font-bold text-slate-500 tracking-wider whitespace-nowrap ${align === 'right' ? 'text-right' : 'text-left'}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} title={title}>
      <button type="button" onClick={() => onSort({ key: k, dir: active && sort.dir === 'desc' ? 'asc' : 'desc' })} className={`inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-800 ${active ? 'text-slate-800' : ''}`}>
        {children}
        <Icon className="w-3 h-3 shrink-0" />
      </button>
    </th>
  );
}

export function sortRows<T>(rows: T[], get: (r: T) => number | string | null | undefined, dir: SortDir): T[] {
  const m = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === y) return 0;
    if (x === null || x === undefined || (typeof x === 'number' && Number.isNaN(x))) return 1;
    if (y === null || y === undefined || (typeof y === 'number' && Number.isNaN(y))) return -1;
    return (x < y ? -1 : 1) * m;
  });
}

export const Empty: React.FC<{ icon: React.FC<{ className?: string }>; title: string; children?: React.ReactNode; actions?: React.ReactNode }> = ({ icon: Icon, title, children, actions }) => (
  <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 text-center space-y-3">
    <div className="w-12 h-12 rounded-2xl bg-[#f5d708]/25 text-slate-900 flex items-center justify-center mx-auto">
      <Icon className="w-6 h-6" />
    </div>
    <h2 className="font-heading text-base font-bold text-slate-900">{title}</h2>
    {children && <div className="text-xs text-slate-500 max-w-xl mx-auto leading-relaxed space-y-2">{children}</div>}
    {actions && <div className="flex justify-center gap-2 flex-wrap pt-1">{actions}</div>}
  </div>
);

export const INTENT_LABEL: Record<string, string> = { informational: 'Informational', commercial: 'Commercial', transactional: 'Transactional', navigational: 'Navigational', unclear: 'Unclear' };
const INTENT_CLS: Record<string, string> = {
  informational: 'bg-sky-50 border-sky-200 text-sky-800',
  commercial: 'bg-violet-50 border-violet-200 text-violet-800',
  transactional: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  navigational: 'bg-slate-100 border-slate-300 text-slate-700',
  unclear: 'bg-white border-slate-200 text-slate-500'
};
export const IntentBadge: React.FC<{ intent: string; ai?: boolean; title?: string }> = ({ intent, ai, title }) => (
  <Pill className={INTENT_CLS[intent] || INTENT_CLS.unclear} title={title}>
    {INTENT_LABEL[intent] || intent}
    {ai && <span className="text-[11px] font-bold opacity-70">AI</span>}
  </Pill>
);

export const TREND_LABEL: Record<string, string> = { growing: 'Growing', declining: 'Declining', stable: 'Stable', new: 'New', lost: 'Lost', 'n/a': 'n/a' };
const TREND_CLS: Record<string, string> = {
  growing: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  new: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  declining: 'bg-rose-50 border-rose-200 text-rose-800',
  lost: 'bg-rose-50 border-rose-200 text-rose-800',
  stable: 'bg-slate-50 border-slate-200 text-slate-600',
  'n/a': 'bg-white border-slate-200 text-slate-400'
};
export const TrendBadge: React.FC<{ trend: string; title?: string }> = ({ trend, title }) => (
  <Pill className={TREND_CLS[trend] || TREND_CLS['n/a']} title={title}>
    {TREND_LABEL[trend] || trend}
  </Pill>
);

export const Select: React.FC<{ value: string; onChange: (v: string) => void; options: { id: string; label: string }[]; label: string; className?: string }> = ({ value, onChange, options, label, className = '' }) => (
  <label className={`inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 ${className}`}>
    <span className="whitespace-nowrap">{label}</span>
    <select value={value} onChange={e => onChange(e.target.value)} className={inputCls}>
      {options.map(o => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </select>
  </label>
);
