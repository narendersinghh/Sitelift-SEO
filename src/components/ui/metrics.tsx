import React from 'react';

/** Shared number / change formatting so every table shows deltas the same way (no "--1" or "-0"). */
const MINUS = '−';
const round = (n: number, d = 0) => {
  const f = 10 ** d;
  return Math.round((n + Number.EPSILON) * f) / f;
};
export const fmt = (n: number | null | undefined, d = 0) =>
  n === null || n === undefined || Number.isNaN(n) ? 'n/a' : round(n, d).toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 });
export const compact = (n: number) => (Math.abs(n) >= 1e6 ? round(n / 1e6, 1) + 'M' : Math.abs(n) >= 1e4 ? round(n / 1e3, 1) + 'K' : fmt(n));
/** "+12", "−3", "0" with a real minus sign; `suffix` e.g. "%". */
export const signed = (n: number, d = 0, suffix = '') => {
  const r = round(n, d);
  if (r === 0) return '0' + suffix;
  return (r > 0 ? '+' : MINUS) + fmt(Math.abs(r), d) + suffix;
};
/** Percent change. Above +999% the exact number says little, so it reads "over 10x", "over 100x"... */
export const signedPct = (n: number) => {
  if (n <= 999) return signed(n, 1, '%');
  const x = 10 ** Math.floor(Math.log10(Math.max(10, n / 100 + 1)));
  return `over ${x.toLocaleString('en-US')}x`;
};
const tone = (n: number, higherIsBetter = true) => {
  if (round(n, 1) === 0) return 'text-slate-500';
  return n > 0 === higherIsBetter ? 'text-emerald-700' : 'text-rose-700';
};

/** Two-line cell: current value, then "from prev · ±delta" in the right colour. */
export const ChangeCell: React.FC<{
  cur: number;
  prev: number;
  d?: number;
  suffix?: string;
  higherIsBetter?: boolean;
  showPct?: boolean;
  prefix?: string;
}> = ({ cur, prev, d = 0, suffix = '', higherIsBetter = true, showPct = false, prefix = '' }) => {
  const diff = cur - prev;
  const pct = prev ? (diff / prev) * 100 : 0;
  return (
    <div className="text-right whitespace-nowrap leading-tight">
      <div className="font-mono font-bold text-slate-900">{prefix}{fmt(cur, d)}{suffix}</div>
      <div className="text-[11px] font-mono mt-0.5">
        <span className="text-slate-400">{prefix}{fmt(prev, d)}{suffix} → </span>
        <span className={`font-semibold ${tone(diff, higherIsBetter)}`}>{showPct && prev ? signedPct(pct) : signed(diff, d, suffix)}</span>
      </div>
    </div>
  );
};

/** Search position: lower is better. Shows "8.2" and "was 8.6 · ▲0.4". */
export const PositionCell: React.FC<{ cur: number; prev?: number | null }> = ({ cur, prev }) => {
  if (!cur) return <div className="text-right text-slate-400 font-mono">n/a</div>;
  const has = prev !== null && prev !== undefined && prev > 0;
  const gain = has ? round((prev as number) - cur, 1) : 0;
  return (
    <div className="text-right whitespace-nowrap leading-tight">
      <div className="font-mono font-bold text-slate-900">{fmt(cur, 1)}</div>
      {has && (
        <div className="text-[11px] font-mono mt-0.5">
          <span className="text-slate-400">was {fmt(prev as number, 1)} </span>
          <span className={`font-semibold ${gain === 0 ? 'text-slate-500' : gain > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {gain === 0 ? '=' : gain > 0 ? `▲${fmt(gain, 1)}` : `▼${fmt(Math.abs(gain), 1)}`}
          </span>
        </div>
      )}
    </div>
  );
};

/** Value with a muted sub-line, right aligned. */
export const StackCell: React.FC<{ main: React.ReactNode; sub?: React.ReactNode; className?: string }> = ({ main, sub, className = '' }) => (
  <div className={`text-right whitespace-nowrap leading-tight ${className}`}>
    <div className="font-mono font-bold text-slate-900">{main}</div>
    {sub !== undefined && sub !== null && sub !== '' && <div className="text-[11px] text-slate-500 font-mono mt-0.5">{sub}</div>}
  </div>
);

export const th = 'px-3 py-2.5 text-[11px] uppercase font-bold text-slate-500 tracking-wider whitespace-nowrap';
export const td = 'px-3 py-2.5 align-middle';
