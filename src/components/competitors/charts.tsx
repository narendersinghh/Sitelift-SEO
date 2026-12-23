import React, { useEffect, useMemo, useRef, useState } from 'react';
import { fmt } from '../ui/metrics';

/** Multi-series line chart with a crosshair tooltip. Values are 0..1 shares shown as percent. */
export interface LineSeries { id: string; label: string; color: string; values: (number | null)[]; bold?: boolean }

/** Width of an element in CSS pixels, so the SVG is drawn 1:1 and its text stays readable on phones. */
function useWidth(fallback: number): [React.RefObject<HTMLDivElement>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => { const cw = Math.round(el.getBoundingClientRect().width); if (cw > 0) setW(Math.max(280, cw)); };
    set();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Round gridline values from 0 to max (max is already rounded up to a step). */
const niceTicks = (max: number) => {
  const step = [0.005, 0.01, 0.02, 0.025, 0.05, 0.1, 0.2, 0.25, 0.5].find(st => max / st <= 5.0001) || max / 4;
  const out: number[] = [];
  for (let v = 0; out.length < 12; v += step) { out.push(+v.toFixed(4)); if (v >= max - 1e-9) break; }
  return out;
};

export const TrendChart: React.FC<{ xLabels: string[]; series: LineSeries[]; height?: number; notes?: (string | null)[]; ariaLabel: string }> = ({ xLabels, series, height = 220, notes = [], ariaLabel }: { xLabels: string[]; series: LineSeries[]; height?: number; notes?: (string | null)[]; ariaLabel: string }) => {
  const [ref, W] = useWidth(900);
  const [hover, setHover] = useState<number | null>(null);
  const H = height;
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  const rawMax = useMemo(() => {
    let m = 0;
    series.forEach(s => s.values.forEach(v => { if (v !== null && v > m) m = v; }));
    if (m <= 0) return 0.05;
    const step = m > 0.2 ? 0.1 : m > 0.1 ? 0.05 : m > 0.04 ? 0.02 : 0.01;
    return Math.ceil((m * 1.1) / step) * step;
  }, [series]);
  const n = xLabels.length;
  const x = (i: number) => pad.l + (n <= 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
  const y = (v: number) => pad.t + (1 - v / max) * (H - pad.t - pad.b);
  const maxLabels = Math.max(2, Math.floor(W / (Math.max(...xLabels.map(l => l.length), 5) * 6.5 + 16)));
  const shownLabels = new Set(n <= maxLabels ? xLabels.map((_, i) => i) : Array.from({ length: maxLabels }, (_, j) => Math.round((j * (n - 1)) / (maxLabels - 1))));
  const ticks = niceTicks(rawMax);
  const max = ticks[ticks.length - 1];
  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      const d = Math.abs(x(i) - px);
      if (d < bd) { bd = d; best = i; }
    }
    setHover(best);
  };
  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" strokeWidth={1} />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="12" fill="#64748b">{fmt(t * 100, ticks[1] < 0.01 ? 1 : 0)}%</text>
          </g>
        ))}
        {xLabels.map((l, i) => shownLabels.has(i) && (
          <text key={i} x={x(i)} y={H - 8} textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'} fontSize="12" fill="#64748b">{l}</text>
        ))}
        {notes.map((note, i) => note && (
          <g key={'n' + i}>
            <line x1={x(i)} x2={x(i)} y1={pad.t} y2={H - pad.b} stroke="#94a3b8" strokeDasharray="3 3" />
            <text x={x(i) + 3} y={pad.t + 9} fontSize="11" fill="#64748b">!</text>
          </g>
        ))}
        {series.map(s => {
          const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)] as [number, number]));
          const d = pts.reduce((acc, p, i) => (p ? acc + (acc && pts[i - 1] ? ' L' : ' M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1) : acc), '');
          return (
            <g key={s.id}>
              <path d={d} fill="none" stroke={s.color} strokeWidth={s.bold ? 2.5 : 2} strokeLinejoin="round" strokeLinecap="round" />
              {pts.map((p, i) => p && <circle key={i} cx={p[0]} cy={p[1]} r={n === 1 ? 5 : hover === i ? 4.5 : 3} fill={s.color} stroke="#fff" strokeWidth={2} />)}
            </g>
          );
        })}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#0f172a" strokeOpacity={0.25} />}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-2 z-10 bg-white border border-slate-200 shadow-lg rounded-xl p-2.5 text-xs min-w-[170px]" style={{ left: Math.max(0, Math.min(x(hover) + 10, W - 180)) }}>
          <div className="font-bold text-slate-900 mb-1">{xLabels[hover]}</div>
          {series
            .map(s => ({ s, v: s.values[hover] }))
            .sort((a, b) => (b.v ?? -1) - (a.v ?? -1))
            .map(({ s, v }) => (
              <div key={s.id} className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: s.color }} />
                <span className="truncate text-slate-700">{s.label}</span>
                <span className="ml-auto font-mono font-bold text-slate-900 pl-2">{v === null ? 'n/a' : fmt(v * 100, 1) + '%'}</span>
              </div>
            ))}
          {notes[hover] && <div className="text-amber-700 mt-1 max-w-[220px]">{notes[hover]}</div>}
        </div>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs text-slate-700" aria-label="Legend">
        {series.map(s => (
          <li key={s.id} className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 rounded" style={{ background: s.color, height: 3 }} />
            {s.label}
          </li>
        ))}
      </ul>
    </div>
  );
};

/** CTR curves by position 1-20, plus optional measured points (dots). */
export const CurveChart: React.FC<{ curves: { id: string; label: string; color: string; values: number[]; dashed?: boolean }[]; points?: { label: string; color: string; values: (number | null)[] }; ariaLabel: string }> = ({ curves, points, ariaLabel }: { curves: { id: string; label: string; color: string; values: number[]; dashed?: boolean }[]; points?: { label: string; color: string; values: (number | null)[] }; ariaLabel: string }) => {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth(900);
  const H = 240;
  const pad = { l: 44, r: 12, t: 12, b: 28 };
  let m = 0;
  curves.forEach(c => c.values.forEach(v => { if (v > m) m = v; }));
  points?.values.forEach(v => { if (v !== null && v > m) m = v; });
  const ticks = niceTicks(Math.max(0.05, m * 1.1));
  const max = ticks[ticks.length - 1];
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / 19;
  const y = (v: number) => pad.t + (1 - Math.min(v, max) / max) * (H - pad.t - pad.b);
  return (
    <div ref={ref} className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={ariaLabel}
        onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const px = ((e.clientX - r.left) / r.width) * W; setHover(Math.max(0, Math.min(19, Math.round(((px - pad.l) / (W - pad.l - pad.r)) * 19)))); }}
        onMouseLeave={() => setHover(null)}>
        {ticks.map((t, i, all) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#e2e8f0" />
            <text x={pad.l - 6} y={y(t) + 3} textAnchor="end" fontSize="12" fill="#64748b">{fmt(t * 100, all[1] < 0.01 ? 1 : 0)}%</text>
          </g>
        ))}
        {Array.from({ length: 20 }, (_, i) => ((i % 2 === 0 && i !== 18) || i === 19) && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="12" fill="#64748b">{i + 1}</text>)}
        {curves.map(c => (
          <path key={c.id} d={c.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(' ')} fill="none" stroke={c.color} strokeWidth={2} strokeDasharray={c.dashed ? '5 4' : undefined} />
        ))}
        {points?.values.map((v, i) => v !== null && <circle key={i} cx={x(i)} cy={y(v)} r={4} fill={points.color} stroke="#fff" strokeWidth={2} />)}
        {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#0f172a" strokeOpacity={0.25} />}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-2 z-10 bg-white border border-slate-200 shadow-lg rounded-xl p-2.5 text-xs min-w-[160px]" style={{ left: Math.max(0, Math.min(x(hover) + 10, W - 170)) }}>
          <div className="font-bold text-slate-900 mb-1">Position {hover + 1}</div>
          {curves.map(c => (
            <div key={c.id} className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: c.color }} /><span className="text-slate-700">{c.label}</span><span className="ml-auto pl-2 font-mono font-bold">{fmt(c.values[hover] * 100, 2)}%</span></div>
          ))}
          {points && <div className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: points.color }} /><span className="text-slate-700">{points.label}</span><span className="ml-auto pl-2 font-mono font-bold">{points.values[hover] === null ? 'n/a' : fmt((points.values[hover] as number) * 100, 2) + '%'}</span></div>}
        </div>
      )}
      <ul className="flex flex-wrap gap-x-3 gap-y-1 mt-2 text-xs text-slate-700" aria-label="Legend">
        {curves.map(c => <li key={c.id} className="inline-flex items-center gap-1.5"><span className="w-3 rounded" style={{ background: c.color, height: 3 }} />{c.label}</li>)}
        {points && <li className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: points.color }} />{points.label}</li>}
      </ul>
    </div>
  );
};

/** Inline horizontal bar for a share (0..1) relative to `max`. */
export const ShareBar: React.FC<{ value: number | null; max: number; color: string }> = ({ value, max, color }: { value: number | null; max: number; color: string }) => (
  <div className="h-2 w-full min-w-[60px] bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
    {value !== null && max > 0 && <div className="h-full rounded-full" style={{ width: `${Math.max(1.5, (value / max) * 100)}%`, background: color }} />}
  </div>
);
