import React from 'react';
import { COMPARE_PRESETS, CompareSetting, dayLabel, ResolvedPeriod } from '../../services/comparePeriod';

/** The app-wide comparison period: one setting shared by every screen (Dashboard, Declining pages, AI visibility...). */
export const PeriodBar: React.FC<{ cmp: CompareSetting; setCmp: (s: CompareSetting) => void; period: ResolvedPeriod; latest?: string; id?: string; children?: React.ReactNode }> = ({ cmp, setCmp, period, latest, id = 'dash-compare', children }) => {
  const partial = !!latest && latest < period.to;
  return (
    <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-xs flex items-center gap-x-3 gap-y-2 flex-wrap text-xs">
      <label htmlFor={id} className="font-bold text-slate-700">Compare</label>
      <select id={id} value={cmp.preset} onChange={e => setCmp({ ...cmp, preset: e.target.value as CompareSetting['preset'], from: cmp.from || period.from, to: cmp.to || period.to })} className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800 focus:outline-none focus:border-blue-500">
        {COMPARE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      {cmp.preset === 'custom' && (
        <div className="flex items-center gap-2 flex-wrap">
          <input type="date" aria-label="Period start" value={cmp.from || period.from} max={cmp.to || undefined} onChange={e => e.target.value && setCmp({ ...cmp, from: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
          <span className="text-slate-500">to</span>
          <input type="date" aria-label="Period end" value={cmp.to || period.to} min={cmp.from || undefined} onChange={e => e.target.value && setCmp({ ...cmp, to: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
          <span className="font-bold text-slate-700 pl-1">vs</span>
          <select aria-label="Compare with" value={cmp.cmp || 'previous'} onChange={e => setCmp({ ...cmp, cmp: e.target.value as CompareSetting['cmp'], cmpFrom: cmp.cmpFrom || period.prevFrom, cmpTo: cmp.cmpTo || period.prevTo })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800">
            <option value="previous">Previous period</option>
            <option value="yoy">Same period last year</option>
            <option value="custom">Custom dates</option>
          </select>
          {cmp.cmp === 'custom' && (
            <>
              <input type="date" aria-label="Comparison start" value={cmp.cmpFrom || period.prevFrom} onChange={e => e.target.value && setCmp({ ...cmp, cmpFrom: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
              <span className="text-slate-500">to</span>
              <input type="date" aria-label="Comparison end" value={cmp.cmpTo || period.prevTo} onChange={e => e.target.value && setCmp({ ...cmp, cmpTo: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
            </>
          )}
        </div>
      )}
      <span className="text-slate-600 font-semibold" data-testid="dash-period">
        <strong className="text-slate-900">{period.label}</strong> vs {period.prevLabel}
      </span>
      {partial && <span className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5 whitespace-nowrap shrink-0">Data until {dayLabel(latest)}</span>}
      <span className="text-[11px] text-slate-500" title="The same period is used on every screen and kept in this browser.">Applies to all screens</span>
      {children}
    </div>
  );
};
