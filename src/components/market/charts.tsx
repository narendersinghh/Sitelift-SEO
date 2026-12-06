import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fmt } from '../ui/metrics';
import { compact } from '../ui/metrics';

/** Series colours (validated for colour-blind separation on white; lines also differ by width and dash). */
export const C = { primary: '#3b47e0', second: '#d97706', third: '#0f9d8a', bars: '#cbd5e1', grid: '#e2e8f0', axis: '#94a3b8', annotate: '#f5d708' };

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T | null>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(e => setW(Math.round(e[0].contentRect.width)));
    ro.observe(el);
    setW(Math.round(el.getBoundingClientRect().width));
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const niceMax = (v: number) => {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
};
const fmtDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
const fmtMonth = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString(undefined, { month: 'short', year: '2-digit', timeZone: 'UTC' });

export interface LineSeries {
  id: string;
  label: string;
  color: string;
  values: (number | null)[];
  width?: number;
  dash?: string;
  /** 'bars' draws thin daily bars behind the lines. */
  kind?: 'line' | 'bars';
}

export interface Annotation {
  date: string;
  label: string;
  detail: string;
}

/**
 * Daily time series with a hover crosshair that lists every series at the hovered day, plus vertical
 * annotation lines for measurement breaks. Lines only, one y-axis.
 */
export const TrendChart: React.FC<{ dates: string[]; series: LineSeries[]; annotations?: Annotation[]; height?: number; unit: string; ariaLabel: string }> = ({ dates, series, annotations = [], height = 240, unit, ariaLabel }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const pad = { l: 44, r: 10, t: 22, b: 24 };
  const W = Math.max(280, width);
  const H = height;
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const n = dates.length;
  const max = useMemo(() => niceMax(Math.max(0, ...series.flatMap(s => s.values.filter((v): v is number => v !== null)))), [series]);
  const x = (i: number) => pad.l + (n <= 1 ? iw / 2 : (i / (n - 1)) * iw);
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => f * max);
  // Month ticks: first day of months, thinned to fit.
  const monthIdx = dates.map((d, i) => (d.endsWith('-01') ? i : -1)).filter(i => i >= 0);
  const every = Math.max(1, Math.ceil((monthIdx.length * 52) / Math.max(1, iw)));
  const shownMonths = monthIdx.filter((_, k) => k % every === 0);
  const ann = annotations.map(a => ({ ...a, i: dates.indexOf(a.date) })).filter(a => a.i >= 0);
  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const r = (e.currentTarget as SVGRectElement).getBoundingClientRect();
    const px = e.clientX - r.left;
    const i = Math.round((px / r.width) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };
  const path = (vals: (number | null)[]) => {
    let d = '';
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const bw = Math.max(0.6, iw / Math.max(1, n) - 0.6);
  const tipLeft = hover !== null && x(hover) > W / 2;
  return (
    <div ref={ref} className="relative w-full select-none">
      {n === 0 ? (
        <div className="h-24 flex items-center justify-center text-xs text-slate-400">n/a</div>
      ) : (
        <svg width={W} height={H} role="img" aria-label={ariaLabel} className="block">
          {ticks.map((t, k) => (
            <g key={k}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
              <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize={12} fill="#64748b" fontFamily="ui-monospace, monospace">
                {compact(t)}
              </text>
            </g>
          ))}
          {shownMonths.map(i => (
            <text key={i} x={x(i)} y={H - 6} textAnchor="middle" fontSize={12} fill="#64748b">
              {fmtMonth(dates[i])}
            </text>
          ))}
          {ann.map(a => (
            <g key={a.date}>
              <line x1={x(a.i)} x2={x(a.i)} y1={pad.t - 4} y2={pad.t + ih} stroke="#a16207" strokeWidth={1.5} strokeDasharray="3 3" />
              <rect x={Math.min(W - pad.r - 118, Math.max(pad.l, x(a.i) - 59))} y={2} width={118} height={16} rx={4} fill={C.annotate} />
              <text x={Math.min(W - pad.r - 59, Math.max(pad.l + 59, x(a.i)))} y={13} textAnchor="middle" fontSize={12} fontWeight={700} fill="#0f172a">
                {a.label}
              </text>
              <title>{a.detail}</title>
            </g>
          ))}
          {series
            .filter(s => s.kind === 'bars')
            .map(s => (
              <g key={s.id} fill={s.color}>
                {s.values.map((v, i) => (v !== null && v > 0 ? <rect key={i} x={x(i) - bw / 2} y={y(v)} width={bw} height={pad.t + ih - y(v)} /> : null))}
              </g>
            ))}
          {series
            .filter(s => s.kind !== 'bars')
            .map(s => (
              <path key={s.id} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={s.width ?? 2} strokeDasharray={s.dash} strokeLinejoin="round" strokeLinecap="round" />
            ))}
          {hover !== null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="#0f172a" strokeWidth={1} opacity={0.4} />
              {series
                .filter(s => s.kind !== 'bars' && s.values[hover] !== null)
                .map(s => (
                  <circle key={s.id} cx={x(hover)} cy={y(s.values[hover] as number)} r={4} fill={s.color} stroke="#fff" strokeWidth={2} />
                ))}
            </g>
          )}
          <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onPointerMove={onMove} onPointerLeave={() => setHover(null)} onPointerDown={onMove} style={{ touchAction: 'pan-y' }} />
        </svg>
      )}
      {hover !== null && n > 0 && (
        <div className="absolute pointer-events-none z-10 bg-white border border-slate-200 rounded-lg shadow-md px-2.5 py-2 text-xs min-w-[150px]" style={{ top: 24, left: tipLeft ? undefined : x(hover) + 10, right: tipLeft ? W - x(hover) + 10 : undefined }}>
          <div className="text-slate-500 font-semibold mb-1">{fmtDay(dates[hover])}</div>
          {series.map(s => (
            <div key={s.id} className="flex items-center gap-2 justify-between">
              <span className="inline-flex items-center gap-1.5 text-slate-500">
                <span className="inline-block w-3 h-0.5 rounded" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="font-mono font-bold text-slate-900">{s.values[hover] === null ? 'n/a' : fmt(s.values[hover] as number, (s.values[hover] as number) < 10 ? 1 : 0)}</span>
            </div>
          ))}
          {ann.filter(a => Math.abs(a.i - hover) <= 2).map(a => (
            <div key={a.date} className="mt-1 text-xs text-amber-800 max-w-[220px] whitespace-normal">{a.detail}</div>
          ))}
          <div className="text-xs text-slate-400 mt-1">{unit}</div>
        </div>
      )}
    </div>
  );
};

/** Legend with line keys (identity never by colour alone: the label sits next to the key). */
export const Legend: React.FC<{ items: { label: string; color: string; dash?: boolean; bar?: boolean }[] }> = ({ items }) => (
  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
    {items.map(i => (
      <span key={i.label} className="inline-flex items-center gap-1.5">
        {i.bar ? (
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: i.color }} />
        ) : (
          <svg width="18" height="6" aria-hidden="true">
            <line x1="0" y1="3" x2="18" y2="3" stroke={i.color} strokeWidth="2" strokeDasharray={i.dash ? '4 3' : undefined} />
          </svg>
        )}
        {i.label}
      </span>
    ))}
  </div>
);

/** Monthly index bars around 1.0 (above: primary, below: amber); hover shows the value. */
export const IndexBars: React.FC<{ items: { label: string; value: number | null; sub?: string }[]; height?: number; ariaLabel: string }> = ({ items, height = 170, ariaLabel }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(280, width);
  const pad = { l: 34, r: 6, t: 8, b: 22 };
  const ih = height - pad.t - pad.b;
  const vals = items.map(i => i.value).filter((v): v is number => v !== null);
  const span = Math.max(0.25, ...vals.map(v => Math.abs(v - 1))) * 1.15;
  const lo = 1 - span;
  const hi = 1 + span;
  const y = (v: number) => pad.t + ((hi - v) / (hi - lo)) * ih;
  const slot = (W - pad.l - pad.r) / items.length;
  const bw = Math.max(6, slot - 6);
  return (
    <div ref={ref} className="relative w-full">
      <svg width={W} height={height} role="img" aria-label={ariaLabel} className="block">
        {[lo, 1, hi].map((t, k) => (
          <g key={k}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 1 ? C.axis : C.grid} strokeWidth={1} />
            <text x={pad.l - 4} y={y(t) + 3} textAnchor="end" fontSize={12} fill="#64748b" fontFamily="ui-monospace, monospace">
              {t.toFixed(2)}
            </text>
          </g>
        ))}
        {items.map((it, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const v = it.value;
          return (
            <g key={i} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
              <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
              {v !== null ? (
                <rect x={cx - bw / 2} y={Math.min(y(v), y(1))} width={bw} height={Math.max(1, Math.abs(y(v) - y(1)))} rx={3} fill={v >= 1 ? C.primary : C.second} opacity={hover === null || hover === i ? 1 : 0.6} />
              ) : (
                <text x={cx} y={y(1) - 4} textAnchor="middle" fontSize={11} fill="#94a3b8">
                  n/a
                </text>
              )}
              <text x={cx} y={height - 6} textAnchor="middle" fontSize={12} fill="#64748b">
                {slot < 30 ? it.label.slice(0, 1) : it.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hover !== null && (
        <div className="absolute pointer-events-none z-10 bg-white border border-slate-200 rounded-lg shadow-md px-2.5 py-1.5 text-xs" style={{ top: 0, left: Math.min(W - 160, Math.max(0, pad.l + slot * hover)) }}>
          <div className="font-mono font-bold text-slate-900">{items[hover].value === null ? 'n/a' : items[hover].value!.toFixed(2)}</div>
          <div className="text-slate-500">{items[hover].label}</div>
          {items[hover].sub && <div className="text-xs text-slate-400">{items[hover].sub}</div>}
        </div>
      )}
    </div>
  );
};

/** Tiny line for 12-month trends in tables. */
export const Sparkline: React.FC<{ values: number[]; title: string; w?: number; h?: number }> = ({ values, title, w = 72, h = 20 }) => {
  if (values.length < 2) return <span className="text-slate-400">n/a</span>;
  const max = Math.max(...values);
  const min = Math.min(...values);
  const r = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (w - 2) + 1).toFixed(1)},${(h - 1 - ((v - min) / r) * (h - 2)).toFixed(1)}`).join(' ');
  return (
    <svg width={w} height={h} role="img" aria-label={title} className="inline-block align-middle">
      <title>{title}</title>
      <polyline points={pts} fill="none" stroke={C.primary} strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
};

/** Horizontal split bar (e.g. brand vs non-brand), with a 2px gap between parts. */
export const SplitBar: React.FC<{ parts: { label: string; value: number; color: string }[]; ariaLabel: string }> = ({ parts, ariaLabel }) => {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  if (!total) return <div className="text-xs text-slate-400">n/a</div>;
  return (
    <div role="img" aria-label={ariaLabel} className="flex w-full h-3 gap-[2px] rounded-full overflow-hidden bg-slate-100">
      {parts
        .filter(p => p.value > 0)
        .map(p => (
          <div key={p.label} title={`${p.label}: ${fmt(p.value)} (${fmt((p.value / total) * 100, 1)}%)`} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} />
        ))}
    </div>
  );
};

/** Bars per calendar month (e.g. total monthly searches), oldest first, with a hover value. */
export const MonthBars: React.FC<{ points: [string, number][]; unit: string; ariaLabel: string; height?: number; color?: string }> = ({ points, unit, ariaLabel, height = 180, color = C.primary }) => {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const W = Math.max(280, width);
  const pad = { l: 44, r: 6, t: 8, b: 22 };
  const ih = height - pad.t - pad.b;
  const max = niceMax(Math.max(1, ...points.map(p => p[1])));
  const slot = (W - pad.l - pad.r) / Math.max(1, points.length);
  const bw = Math.max(2, slot - (slot > 10 ? 3 : 1));
  const y = (v: number) => pad.t + ih - (v / max) * ih;
  // Label every n-th month so labels never overlap (about 44 px per label).
  const every = Math.max(1, Math.ceil(64 / Math.max(1, slot)));
  // The last label is right-aligned so it is never cut at the edge.
  const labelX = (i: number) => {
    const cx = pad.l + slot * i + slot / 2;
    return i === points.length - 1 ? Math.min(cx, W - pad.r) : cx;
  };
  return (
    <div ref={ref} className="relative w-full">
      <svg width={W} height={height} role="img" aria-label={ariaLabel} className="block">
        {[0, max / 2, max].map((t, k) => (
          <g key={k}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={C.grid} strokeWidth={1} />
            <text x={pad.l - 4} y={y(t) + 4} textAnchor="end" fontSize={12} fill="#64748b" fontFamily="ui-monospace, monospace">
              {compact(t)}
            </text>
          </g>
        ))}
        {points.map(([m, v], i) => (
          <g key={m} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)}>
            <rect x={pad.l + slot * i} y={pad.t} width={slot} height={ih} fill="transparent" />
            <rect x={pad.l + slot * i + (slot - bw) / 2} y={y(v)} width={bw} height={Math.max(1, ih - (y(v) - pad.t))} rx={bw > 6 ? 2 : 0} fill={color} opacity={hover === null || hover === i ? 1 : 0.55} />
            {(points.length - 1 - i) % every === 0 && (
              <text x={labelX(i)} y={height - 6} textAnchor={i === points.length - 1 && slot < 44 ? 'end' : 'middle'} fontSize={12} fill="#64748b">
                {fmtMonth(m + '-01')}
              </text>
            )}
          </g>
        ))}
      </svg>
      {hover !== null && points[hover] && (
        <div className="absolute pointer-events-none z-10 bg-white border border-slate-200 rounded-lg shadow-md px-2.5 py-1.5 text-xs" style={{ top: 0, left: Math.min(W - 170, Math.max(0, pad.l + slot * hover - 40)) }}>
          <div className="font-mono font-bold text-slate-900">{fmt(points[hover][1])}</div>
          <div className="text-slate-500">
            {unit}, {fmtMonth(points[hover][0] + '-01')}
          </div>
        </div>
      )}
    </div>
  );
};
