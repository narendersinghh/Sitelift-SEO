import React from 'react';

/** Small bar chart of monthly values (oldest first). Missing months are drawn as gaps. */
export const MiniTrend: React.FC<{ values: (number | null)[]; width?: number; height?: number; label: string }> = ({ values, width = 96, height = 24, label }) => {
  const v = values.slice(-24);
  const max = Math.max(1, ...v.map(x => x ?? 0));
  if (!v.length || v.every(x => x === null)) return null;
  const bw = width / v.length;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="shrink-0">
      {v.map((x, i) => x === null ? null : (
        <rect key={i} x={i * bw + 0.5} width={Math.max(1, bw - 1)} y={height - Math.max(1, (x / max) * height)} height={Math.max(1, (x / max) * height)} rx={0.5} fill="#101ec5" opacity={i === v.length - 1 ? 1 : 0.55} />
      ))}
    </svg>
  );
};

/** "Third party: Google Ads (rounded)" pill with whitespace-nowrap, placed right after the number. */
export const SourcePill: React.FC<{ label: string }> = ({ label }) => (
  <span title={label} className="whitespace-nowrap shrink-0 px-1.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-slate-600 text-[11px] font-semibold">{label}</span>
);
