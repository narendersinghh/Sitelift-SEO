import React, { useMemo, useState } from 'react';
import { Ban } from 'lucide-react';
import type { CmpSample, CmpSampleItem, CmpWeightMode } from '../../types/competitors';
import { MoreButton, Notice, Pill, SortTh, WeightsBadge, input, num, tdc, thc, usePaged, useSort, weightFootnote, weightMark, weightTitle } from './ui';

/** Weighting choices; research websites have no Search Console. */
export const WEIGHT_OPTIONS: { id: CmpWeightMode; label: string; ext: boolean }[] = [
  { id: 'auto', label: 'Automatic (search volume when connected, else Search Console)', ext: false },
  { id: 'volume', label: 'Monthly search volume (Settings > Integrations)', ext: true },
  { id: 'gsc', label: 'Search Console impressions', ext: false },
  { id: 'equal', label: 'Equal: every keyword counts the same', ext: true }
];

export const SamplePreview: React.FC<{ sample: CmpSample; onExclude?: (key: string) => void }> = ({ sample, onExclude }: { sample: CmpSample; onExclude?: (key: string) => void }) => {
  const [q, setQ] = useState('');
  const ext = !!sample.external;
  const w = sample.weights;
  const rows: CmpSampleItem[] = useMemo(() => sample.items.filter(i => !q || i.keyword.toLowerCase().includes(q.toLowerCase())), [sample, q]);
  const { sorted, sort, toggle } = useSort(rows, (r, k) => (r as any)[k], { key: 'weight', dir: 'desc' });
  const { shown, more, left } = usePaged(sorted, 40);
  const volLabel = w?.mode === 'volume' ? w.label.replace(/^Third party:\s*/i, '') : undefined;
  return (
    <div className="mt-4 border-t border-slate-200 pt-4">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold text-slate-900">{sample.items.length} keywords</span>
        {ext ? <Pill>from the keyword list</Pill> : <>
          <Pill>{sample.counts.manual} yours</Pill>
          <Pill>{sample.counts.tracked} tracked</Pill>
          <Pill>{sample.counts.gsc} Search Console</Pill>
        </>}
        {!ext && sample.gsc.rows > 0 && <span className="text-slate-500">Search Console {sample.gsc.from} to {sample.gsc.to}</span>}
        <span className="inline-flex items-center gap-1.5 text-slate-500">Weights: <WeightsBadge w={w} /></span>
      </div>
      {sample.items.length === 0 && <Notice tone="warn" className="mt-2">{ext ? 'The sample is empty. Add keywords to the list above, or use the suggestions.' : 'The sample is empty. Add your own keywords, track keywords, or connect Search Console for this project.'}</Notice>}
      {!ext && sample.gsc.rows === 0 && w?.mode !== 'volume' && <Notice tone="info" className="mt-2">No Search Console data is stored for this project, so keywords have equal weight.</Notice>}
      {w?.fallback && <Notice tone="warn" className="mt-2">{w.fallback} {w.mode === 'equal' ? 'Keywords have equal weight.' : 'Search Console impressions are used instead.'}</Notice>}
      {w?.error && <Notice tone="warn" className="mt-2">Search volumes: {w.error}</Notice>}
      {!!w?.pendingLookups && <p className="text-xs text-slate-500 mt-1">{w.pendingLookups} keywords have no volume in this preview yet. The run looks them up before it searches.</p>}
      {!ext && sample.brandTerms.length > 0 && <p className="text-xs text-slate-500 mt-1">Brand terms left out: {sample.brandTerms.join(', ')} (edit them in the project settings).</p>}
      {sample.items.length > 0 && (
        <>
          <input className={`${input} mt-3 max-w-xs`} placeholder="Search the sample" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the sample" />
          <div className="overflow-x-auto mt-2 border border-slate-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200"><tr>
                <SortTh k="keyword" sort={sort} onSort={toggle} firstDir="asc">Keyword</SortTh>
                {!ext && <th className={`${thc} text-left`}>Source</th>}
                <SortTh k="weight" sort={sort} onSort={toggle} right title={w?.label}>Weight</SortTh>
                {!ext && <SortTh k="gscPos" sort={sort} onSort={toggle} right firstDir="asc" title="Search Console average position">GSC pos.</SortTh>}
                <th />
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(i => (
                  <tr key={i.key}>
                    <td className={`${tdc} font-semibold text-slate-900 max-w-[260px] truncate`} title={i.keyword}>{i.keyword}</td>
                    {!ext && <td className={tdc}><span className="flex flex-wrap gap-1">{i.sources.map(x => <Pill key={x}>{x === 'gsc' ? 'GSC' : x}</Pill>)}</span></td>}
                    <td className={`${tdc} text-right font-mono whitespace-nowrap`} title={weightTitle(i.weightSource, volLabel)}>{i.weightSource === 'volume_pending' ? 'n/a' : num(i.weight)}{weightMark(i.weightSource)}</td>
                    {!ext && <td className={`${tdc} text-right font-mono`}>{num(i.gscPos, 1)}</td>}
                    <td className={`${tdc} text-right`}>{onExclude && <button type="button" className="text-slate-500 hover:text-rose-700 p-1" title="Never sample this keyword" aria-label={`Exclude ${i.keyword}`} onClick={() => onExclude(i.key)}><Ban className="w-3.5 h-3.5" /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <MoreButton onClick={more} left={left} />
          <p className="text-xs text-slate-500 mt-2">{weightFootnote(w)} Excluding a keyword adds it to "Never sample"; save to keep it.</p>
        </>
      )}
    </div>
  );
};
