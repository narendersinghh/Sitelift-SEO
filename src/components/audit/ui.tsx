import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Info } from 'lucide-react';
import type { AuditSeverity, CwvRating } from '../../types/audit';

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#101ec5] text-white px-3.5 py-2 text-xs font-semibold shadow-xs hover:bg-[#0c179c] disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2';
export const btnGhost =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 hover:border-slate-300 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2';
export const btnDanger =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-white text-rose-700 px-3 py-2 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-2';
export const inputCls =
  'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#101ec5]/30 focus:border-[#101ec5]';
export const selectCls =
  'rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#101ec5]/30 focus:border-[#101ec5]';
export const card = 'bg-white border border-slate-200 rounded-2xl shadow-xs';
export const thCls = 'px-3 py-2 text-[11px] uppercase font-bold text-slate-500 tracking-wider whitespace-nowrap text-left';
export const tdCls = 'px-3 py-2 align-top';

/* --------------------------------- Format --------------------------------- */

export const NA = 'n/a';
/** Pages per click depth. Audits stored before Dec 2026 hold an object when no page has depth 0. */
export const depthList = (d: number[] | Record<string, number> | null | undefined): number[] => {
  if (!d) return [];
  if (Array.isArray(d)) return d;
  const k = Object.keys(d).map(Number);
  return Array.from({ length: k.length ? Math.max(...k) + 1 : 0 }, (_, i) => d[i] || 0);
};
export const fmtN = (n: number | null | undefined, d = 0) =>
  n === null || n === undefined || !Number.isFinite(n) ? NA : n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const fmtDate = (iso: string | null | undefined, withTime = true) => {
  if (!iso) return NA;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return NA;
  return d.toLocaleString(undefined, withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
};
export const fmtMs = (ms: number | null | undefined) => {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return NA;
  return ms >= 1000 ? (ms / 1000).toFixed(ms >= 10000 ? 0 : 1) + ' s' : Math.round(ms) + ' ms';
};
export const fmtBytes = (b: number | null | undefined) => {
  if (b === null || b === undefined || !Number.isFinite(b)) return NA;
  if (b >= 1048576) return (b / 1048576).toFixed(1) + ' MB';
  if (b >= 1024) return Math.round(b / 1024) + ' KB';
  return b + ' B';
};
export const plural = (n: number | null | undefined, one: string, many?: string) => `${fmtN(n)} ${n === 1 ? one : many || one + 's'}`;
export const fmtCls = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? NA : v.toFixed(2));
export const shortUrl = (u: string, home?: string | null) => {
  try {
    const x = new URL(u);
    const h = home ? new URL(home) : null;
    if (h && h.host === x.host && h.protocol === x.protocol) return x.pathname + x.search || '/';
    return x.host + x.pathname + x.search;
  } catch {
    return u;
  }
};
export const ago = (iso: string | null | undefined) => {
  if (!iso) return NA;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return NA;
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' days ago';
};

/* --------------------------------- Badges --------------------------------- */

const SEV: Record<AuditSeverity, { label: string; cls: string; dot: string }> = {
  error: { label: 'Error', cls: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-500' },
  warning: { label: 'Warning', cls: 'bg-amber-50 text-amber-900 border-amber-200', dot: 'bg-amber-500' },
  notice: { label: 'Notice', cls: 'bg-sky-50 text-sky-800 border-sky-200', dot: 'bg-sky-500' }
};
export const sevDot = (s: AuditSeverity) => SEV[s].dot;
export const sevLabel = (s: AuditSeverity) => SEV[s].label;

export const Badge: React.FC<{ className?: string; title?: string; children: React.ReactNode }> = ({ className = '', title, children }) => (
  <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 rounded-full border px-1.5 py-px text-[11px] font-semibold ${className}`}>
    {children}
  </span>
);

export const SevBadge: React.FC<{ sev: AuditSeverity; info?: boolean }> = ({ sev, info }) =>
  info ? (
    <Badge className="bg-slate-50 text-slate-600 border-slate-200" title="Information only: not counted in the score">
      Info
    </Badge>
  ) : (
    <Badge className={SEV[sev].cls}>{SEV[sev].label}</Badge>
  );

export const ChangeBadge: React.FC<{ status: 'new' | 'persisting' | 'fixed'; title?: string }> = ({ status, title }) =>
  status === 'new' ? (
    <Badge className="bg-[#f5d708]/30 text-slate-900 border-[#f5d708]" title={title || 'Not found in the previous audit'}>
      New
    </Badge>
  ) : status === 'fixed' ? (
    <Badge className="bg-emerald-50 text-emerald-800 border-emerald-200" title={title || 'Found in the previous audit, gone now'}>
      Fixed
    </Badge>
  ) : (
    <Badge className="bg-slate-50 text-slate-600 border-slate-200" title={title || 'Also found in the previous audit'}>
      Persisting
    </Badge>
  );

export const statusCls = (st: number | null | undefined, cls?: string) => {
  if (cls === 'blocked') return 'bg-slate-100 text-slate-700 border-slate-200';
  if (!st) return 'bg-rose-50 text-rose-800 border-rose-200';
  if (st < 300) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (st < 400) return 'bg-sky-50 text-sky-800 border-sky-200';
  if (st < 500) return 'bg-amber-50 text-amber-900 border-amber-200';
  return 'bg-rose-50 text-rose-800 border-rose-200';
};
export const HttpBadge: React.FC<{ status: number | null | undefined; cls?: string }> = ({ status, cls }) => (
  <Badge className={statusCls(status, cls)}>{cls === 'blocked' ? 'Blocked' : status ? status : 'Failed'}</Badge>
);

export const ratingCls = (r: CwvRating | string | null | undefined) =>
  r === 'good' || r === 'FAST'
    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
    : r === 'ni' || r === 'AVERAGE'
      ? 'bg-amber-50 text-amber-900 border-amber-200'
      : r === 'poor' || r === 'SLOW'
        ? 'bg-rose-50 text-rose-800 border-rose-200'
        : 'bg-slate-50 text-slate-500 border-slate-200';
export const ratingLabel = (r: CwvRating | string | null | undefined) =>
  r === 'good' || r === 'FAST' ? 'Good' : r === 'ni' || r === 'AVERAGE' ? 'Needs work' : r === 'poor' || r === 'SLOW' ? 'Poor' : NA;
export const RatingBadge: React.FC<{ r: CwvRating | string | null | undefined }> = ({ r }) => <Badge className={ratingCls(r)}>{ratingLabel(r)}</Badge>;

export const scoreTone = (s: number | null | undefined) =>
  s === null || s === undefined ? 'text-slate-400' : s >= 90 ? 'text-emerald-600' : s >= 70 ? 'text-[#101ec5]' : s >= 50 ? 'text-amber-600' : 'text-rose-600';
export const scoreStroke = (s: number | null | undefined) =>
  s === null || s === undefined ? '#cbd5e1' : s >= 90 ? '#059669' : s >= 70 ? '#101ec5' : s >= 50 ? '#d97706' : '#e11d48';
export const scoreBar = (s: number) => (s >= 90 ? 'bg-emerald-500' : s >= 70 ? 'bg-[#101ec5]' : s >= 50 ? 'bg-amber-500' : 'bg-rose-500');
export const psiTone = (s: number | null | undefined) =>
  s === null || s === undefined ? 'bg-slate-50 text-slate-500 border-slate-200' : s >= 90 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : s >= 50 ? 'bg-amber-50 text-amber-900 border-amber-200' : 'bg-rose-50 text-rose-800 border-rose-200';

/* --------------------------------- Layout --------------------------------- */

export const Note: React.FC<{ tone?: 'error' | 'warn' | 'info' | 'ok'; children: React.ReactNode; className?: string }> = ({ tone = 'info', children, className = '' }) => {
  const cls =
    tone === 'error'
      ? 'bg-rose-50 border-rose-200 text-rose-900'
      : tone === 'warn'
        ? 'bg-amber-50 border-amber-200 text-amber-900'
        : tone === 'ok'
          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
          : 'bg-slate-50 border-slate-200 text-slate-600';
  const Icon = tone === 'info' || tone === 'ok' ? Info : AlertCircle;
  return (
    <div className={`flex items-start gap-2 p-3 rounded-xl border text-xs leading-relaxed ${cls} ${className}`} role={tone === 'error' ? 'alert' : undefined}>
      <Icon className="w-4 h-4 shrink-0 mt-px" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
};

export const Section: React.FC<{
  icon?: React.FC<{ className?: string }>;
  title: React.ReactNode;
  badge?: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  bodyClassName?: string;
}> = ({ icon: Icon, title, badge, subtitle, right, children, bodyClassName = 'p-4 sm:p-5 space-y-4' }) => (
  <section className={`${card} overflow-hidden`}>
    <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0 flex-1 basis-60">
        {Icon && (
          <div className="p-2 rounded-xl bg-[#101ec5]/10 text-[#101ec5] shrink-0">
            <Icon className="w-4 h-4" />
          </div>
        )}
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
    <div className={bodyClassName}>{children}</div>
  </section>
);

export const Empty: React.FC<{ icon: React.FC<{ className?: string }>; title: string; children?: React.ReactNode; actions?: React.ReactNode }> = ({ icon: Icon, title, children, actions }) => (
  <div className={`${card} p-6 sm:p-10 text-center`}>
    <div className="mx-auto w-11 h-11 rounded-2xl bg-[#101ec5]/10 text-[#101ec5] flex items-center justify-center">
      <Icon className="w-5 h-5" />
    </div>
    <h3 className="font-heading text-base font-bold text-slate-900 mt-3">{title}</h3>
    {children && <div className="text-xs text-slate-500 mt-2 max-w-lg mx-auto leading-relaxed space-y-1.5">{children}</div>}
    {actions && <div className="mt-4 flex items-center justify-center gap-2 flex-wrap">{actions}</div>}
  </div>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; title?: string; tone?: string }> = ({ label, value, sub, title, tone = 'text-slate-900' }) => (
  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 min-w-0" title={title}>
    <div className="text-[11px] uppercase font-bold tracking-wider text-slate-500 truncate">{label}</div>
    <div className={`font-heading text-xl font-bold mt-0.5 ${tone}`}>{value}</div>
    {sub && <div className="text-[12px] text-slate-500 mt-0.5 leading-snug">{sub}</div>}
  </div>
);

/** Sortable table header cell. */
export function SortTh<K extends string>({ k, label, sort, dir, onSort, className = '', title }: { k: K; label: string; sort: K; dir: 'asc' | 'desc'; onSort: (k: K) => void; className?: string; title?: string }) {
  const active = sort === k;
  const Icon = !active ? ArrowUpDown : dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th className={`${thCls} ${className}`} aria-sort={active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'} title={title}>
      <button type="button" onClick={() => onSort(k)} className={`inline-flex items-center gap-1 uppercase hover:text-slate-800 ${active ? 'text-slate-800' : ''}`}>
        {label}
        <Icon className="w-3 h-3" />
      </button>
    </th>
  );
}

export const Pager: React.FC<{ offset: number; limit: number; total: number; onChange: (offset: number) => void }> = ({ offset, limit, total, onChange }) => {
  if (total <= limit) return null;
  const from = offset + 1;
  const to = Math.min(total, offset + limit);
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-slate-100 text-[12px] text-slate-500">
      <span>
        {fmtN(from)} to {fmtN(to)} of {fmtN(total)}
      </span>
      <div className="flex items-center gap-1">
        <button type="button" className={btnGhost + ' !px-2 !py-1'} disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))} aria-label="Previous page">
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <button type="button" className={btnGhost + ' !px-2 !py-1'} disabled={to >= total} onClick={() => onChange(offset + limit)} aria-label="Next page">
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};

/** Small bar showing a value against a limit (pixel widths). */
export const LimitBar: React.FC<{ value: number | null; limit: number; min?: number; label: string }> = ({ value, limit, min = 0, label }) => {
  if (value === null || value === undefined) return <span className="text-slate-400">{NA}</span>;
  const pct = Math.min(100, (value / limit) * 100);
  const over = value > limit;
  const short = value < min;
  return (
    <div className="flex items-center gap-2 min-w-0" title={`${label}: ${value} px of ${limit} px`}>
      <div className="h-1.5 w-24 rounded-full bg-slate-100 overflow-hidden shrink-0">
        <div className={`h-full ${over ? 'bg-rose-500' : short ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: pct + '%' }} />
      </div>
      <span className={`text-[12px] whitespace-nowrap ${over ? 'text-rose-700' : short ? 'text-amber-700' : 'text-slate-500'}`}>
        {value} / {limit} px
      </span>
    </div>
  );
};

/** Score ring (0 to 100). */
export const ScoreRing: React.FC<{ score: number | null; size?: number; label?: string; compact?: boolean; dark?: boolean }> = ({ score, size = 112, label = 'Health score', compact, dark }) => {
  const r = 42;
  const c = 2 * Math.PI * r;
  const v = score === null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${score === null ? NA : score} of 100`}>
      <svg viewBox="0 0 100 100" width={size} height={size} className="-rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke={dark ? 'rgba(255,255,255,.16)' : '#e2e8f0'} strokeWidth="9" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={dark ? '#f5d708' : scoreStroke(score)} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${(v / 100) * c} ${c}`} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className={`font-heading font-bold leading-none ${compact ? 'text-xl' : dark ? 'text-4xl' : 'text-3xl'} ${dark ? 'text-white' : scoreTone(score)}`}>{score === null ? NA : score}</span>
        {!compact && <span className={`text-[12px] mt-1 ${dark ? 'text-slate-300' : 'text-slate-500'}`}>of 100</span>}
      </div>
    </div>
  );
};

/** Simple line chart (SVG) for a series of numbers; nulls break the line. */
export const LineChart: React.FC<{
  values: (number | null)[];
  labels?: string[];
  height?: number;
  min?: number;
  max?: number;
  color?: string;
  bands?: { from: number; to: number; cls: string }[];
  format?: (v: number) => string;
  ariaLabel: string;
}> = ({ values, labels = [], height = 120, min, max, color = '#101ec5', bands = [], format = v => String(v), ariaLabel }) => {
  // Draw at the real pixel width so text and strokes are not stretched.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setW(Math.max(160, Math.round(el.clientWidth)));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 46, r: 8, t: 8, b: 18 };
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (nums.length === 0)
    return (
      <div ref={box} className="text-xs text-slate-400 py-6 text-center">
        No data
      </div>
    );
  const lo = min ?? Math.min(...nums);
  let hi = max ?? Math.max(...nums);
  if (hi === lo) hi = lo + 1;
  const x = (i: number) => pad.l + (values.length <= 1 ? (W - pad.l - pad.r) / 2 : (i / (values.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (Math.min(hi, Math.max(lo, v)) - lo) / (hi - lo)) * (H - pad.t - pad.b);
  const segs: string[] = [];
  let cur = '';
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      if (cur) segs.push(cur);
      cur = '';
      return;
    }
    cur += (cur ? ' L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
  });
  if (cur) segs.push(cur);
  const ticks = [lo, (lo + hi) / 2, hi];
  const last = nums[nums.length - 1];
  return (
    <div ref={box} className="w-full min-w-0">
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={ariaLabel}>
      {bands.map((b, i) => (
        <rect key={i} x={pad.l} width={W - pad.l - pad.r} y={y(Math.min(hi, b.to))} height={Math.max(0, y(Math.max(lo, b.from)) - y(Math.min(hi, b.to)))} className={b.cls} />
      ))}
      {ticks.map((t, i) => (
        <g key={i}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth="1" />
          <text x={pad.l - 4} y={y(t) + 3} textAnchor="end" fontSize="11" fill="#64748b">
            {format(t)}
          </text>
        </g>
      ))}
      {segs.map((d, i) => (
        <path key={i} d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      ))}
      {values.map((v, i) =>
        v !== null && Number.isFinite(v) && (values.length <= 12 || i === values.length - 1) ? (
          <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={color}>
            <title>{(labels[i] ? labels[i] + ': ' : '') + format(v)}</title>
          </circle>
        ) : null
      )}
      {labels.length > 0 && (
        <>
          <text x={pad.l} y={H - 4} fontSize="11" fill="#64748b">
            {labels[0]}
          </text>
          <text x={W - pad.r} y={H - 4} fontSize="11" fill="#64748b" textAnchor="end">
            {labels[labels.length - 1]}
          </text>
        </>
      )}
      <title>{`${ariaLabel}. Latest: ${format(last)}`}</title>
    </svg>
    </div>
  );
};

/** Collapsible "how to fix" block. */
export const WhyFix: React.FC<{ why: string; fix: string }> = ({ why, fix }) => (
  <div className="grid sm:grid-cols-2 gap-2 text-xs leading-relaxed">
    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
      <div className="text-[11px] uppercase font-bold tracking-wider text-slate-500 mb-1">Why it matters</div>
      <p className="text-slate-700">{why}</p>
    </div>
    <div className="p-3 rounded-xl bg-[#101ec5]/5 border border-[#101ec5]/20">
      <div className="text-[11px] uppercase font-bold tracking-wider text-[#101ec5] mb-1">How to fix</div>
      <p className="text-slate-800">{fix}</p>
    </div>
  </div>
);

export const ExtLink: React.FC<{ href: string; children?: React.ReactNode; className?: string }> = ({ href, children, className = '' }) => {
  const safe = /^https?:\/\//i.test(href);
  if (!safe) return <span className={`break-all ${className}`}>{children ?? href}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={`text-[#101ec5] hover:underline break-all ${className}`}>
      {children ?? href}
    </a>
  );
};
