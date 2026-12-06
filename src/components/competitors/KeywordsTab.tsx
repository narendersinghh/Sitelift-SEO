import React, { useMemo, useState } from 'react';
import { Download, Search } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpKeywordRow } from '../../types/competitors';
import { NeedsRun, MethodNote } from './OverviewTab';
import { SerpModal } from './SerpModal';
import { Card, FEATURE_LABEL, FEATURE_SHORT, MoreButton, PosCell, SortTh, SourceBadge, btnGhost, downloadCsv, input, num, tdc, thc, usePaged, useSort } from './ui';

type Filter = 'all' | 'not_ranking' | 'top10' | 'behind' | 'ahead';

export const KeywordsTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, color, website } = props;
  const a = data.analysis;
  const [q, setQ] = useState('');
  const [feat, setFeat] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const site = data.siteDomain;
  const comps: string[] = useMemo(() => (a ? a.domains.filter(d => !d.isSite).map(d => d.domain) : []), [a]);
  const rows: CmpKeywordRow[] = useMemo(() => {
    if (!a) return [];
    const ql = q.trim().toLowerCase();
    return a.keywords.filter(k => {
      if (ql && !k.keyword.toLowerCase().includes(ql)) return false;
      if (feat && !k.features.includes(feat)) return false;
      const s = k.pos[site];
      const best = Math.min(...comps.map(c => k.pos[c] ?? 999));
      if (filter === 'not_ranking' && s !== null) return false;
      if (filter === 'top10' && !(s !== null && s <= 10)) return false;
      if (filter === 'behind' && !(best < (s ?? 999))) return false;
      if (filter === 'ahead' && !(s !== null && s < best)) return false;
      return true;
    });
  }, [a, q, feat, filter, site, comps]);
  const { sorted, sort, toggle } = useSort(rows, (r, k) => (k === 'keyword' ? r.keyword : k === 'weight' ? r.weight : k.startsWith('pos:') ? r.pos[k.slice(4)] : null), { key: 'weight', dir: 'desc' });
  const { shown, more, left } = usePaged(sorted, 60);
  if (!a) return <NeedsRun {...props} />;
  const featList = Object.keys(a.features.counts);
  const exportCsv = () =>
    downloadCsv(`competitor-keywords-${data.siteDomain}.csv`, ['Keyword', 'Weight', 'Weight source', 'Features', 'Snippet owner', site, ...comps], sorted.map(k => [k.keyword, Math.round(k.weight), k.weightSource, k.features.join(' '), k.snippet || '', k.pos[site] ?? '', ...comps.map(c => k.pos[c] ?? '')]));

  return (
    <Card
      title="Keyword positions"
      badge={<SourceBadge tag="third_party" detail={a.run.providerLabel} />}
      actions={<button type="button" className={btnGhost} onClick={exportCsv}><Download className="w-3.5 h-3.5" />CSV</button>}
    >
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" aria-hidden="true" />
          <input aria-label="Search keywords" className={`${input} pl-8`} placeholder="Search keywords" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <select aria-label="Filter by position" className={input} value={filter} onChange={e => setFilter(e.target.value as Filter)}>
          <option value="all">All keywords</option>
          <option value="not_ranking">You are not in the results</option>
          <option value="top10">You are in the top 10</option>
          <option value="behind">A competitor is ahead of you</option>
          <option value="ahead">You are ahead of every competitor</option>
        </select>
        <select aria-label="Filter by SERP feature" className={input} value={feat} onChange={e => setFeat(e.target.value)}>
          <option value="">Any SERP feature</option>
          {featList.map(f => <option key={f} value={f}>{FEATURE_LABEL[f] || f}</option>)}
        </select>
      </div>
      <div className="text-[11px] text-slate-500 mb-2">{rows.length} of {a.keywordsCounted} keywords. Positions are the best organic position of each domain in the top {a.depth} ({a.run.market.country.toUpperCase()}, {a.run.market.device}). Click a keyword to see the stored results.</div>
      <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <SortTh k="keyword" sort={sort} onSort={toggle} firstDir="asc" className="sticky left-0 bg-slate-50 z-[1]">Keyword</SortTh>
              <SortTh k="weight" sort={sort} onSort={toggle} right title="Search Console impressions in the sample window (imputed or equal when unknown)">Weight</SortTh>
              <th className={thc}>Features</th>
              <SortTh k={'pos:' + site} sort={sort} onSort={toggle} firstDir="asc" right title={site}><span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full" style={{ background: color(site) }} />You</span></SortTh>
              {comps.map(c => (
                <SortTh key={c} k={'pos:' + c} sort={sort} onSort={toggle} firstDir="asc" right title={c}>
                  <span className="inline-flex items-center gap-1 normal-case max-w-[90px]"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(c) }} /><span className="truncate">{c}</span></span>
                </SortTh>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map(k => (
              <tr key={k.key} className="hover:bg-blue-50/40">
                <td className={`${tdc} sticky left-0 bg-white max-w-[260px]`}>
                  <button type="button" className="text-left font-semibold text-slate-900 hover:text-[#101ec5] hover:underline truncate max-w-full block" onClick={() => setOpen(k.keyword)} title={k.keyword}>{k.keyword}</button>
                  {k.snippet && <div className="text-[10px] text-slate-500 truncate">Snippet: {k.snippet}</div>}
                </td>
                <td className={`${tdc} text-right font-mono whitespace-nowrap`} title={k.weightSource === 'gsc' ? 'Search Console impressions' : k.weightSource === 'imputed' ? 'No Search Console data: median weight of the sample' : 'Equal weights'}>
                  {num(k.weight)}{k.weightSource !== 'gsc' && <span className="text-slate-400">{k.weightSource === 'imputed' ? '*' : ''}</span>}
                </td>
                <td className={tdc}>
                  <div className="flex flex-wrap gap-1">
                    {k.features.filter(f => f !== 'people_also_ask').map(f => <span key={f} title={FEATURE_LABEL[f] || f} className={`text-[9px] font-bold px-1 rounded border ${f === 'ai_overview' ? 'bg-violet-50 border-violet-200 text-violet-800' : 'bg-slate-50 border-slate-200 text-slate-600'}`}>{FEATURE_SHORT[f] || f}</span>)}
                  </div>
                </td>
                <td className={`${tdc} text-right`}><PosCell p={k.pos[site]} checkedTo={k.pos[site] === null ? Math.min(k.returned, a.depth) : undefined} /></td>
                {comps.map(c => <td key={c} className={`${tdc} text-right`}><PosCell p={k.pos[c]} checkedTo={k.pos[c] === null || k.pos[c] === undefined ? Math.min(k.returned, a.depth) : undefined} /></td>)}
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={4 + comps.length} className="p-6 text-center text-slate-500">No keywords match these filters.</td></tr>}
          </tbody>
        </table>
      </div>
      <MoreButton onClick={more} left={left} />
      <div className="text-[11px] text-slate-500 mt-3">* No Search Console impressions for this keyword: it gets the median weight of the sample. {a.keywordsFailed > 0 && `${a.keywordsFailed} keyword(s) failed to search and are left out of every figure.`}</div>
      <div className="mt-2"><MethodNote data={data} /></div>
      {open && <SerpModal siteId={website.id} keyword={open} domains={[site, ...comps]} site={site} color={color} onClose={() => setOpen(null)} />}
    </Card>
  );
};
