import React, { useMemo, useState } from 'react';
import { Columns2, Download, Search } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpGap, CmpGapCluster } from '../../types/competitors';
import { NeedsRun, MethodNote } from './OverviewTab';
import { PageCompareModal } from './PageCompareModal';
import { SerpModal } from './SerpModal';
import { TrackKeyword, useKeywordTracker } from '../integrations/TrackKeyword';
import { AiSummaryBox } from './AiSummaryBox';
import { summariseGaps } from './ai';
import { Card, FEATURE_LABEL, FEATURE_SHORT, MoreButton, PosCell, SortTh, SourceBadge, btnGhost, downloadCsv, input, num, tdc, thc, usePaged, useSort, WeightsBadge, weightMark, weightTitle } from './ui';

export const GapsTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, color, website } = props;
  const a = data.analysis;
  const [q, setQ] = useState('');
  const [comp, setComp] = useState('');
  const [minComps, setMinComps] = useState(1);
  const [compare, setCompare] = useState<{ keyword: string; competitor: string; url: string } | null>(null);
  const [serp, setSerp] = useState<string | null>(null);
  const tracker = useKeywordTracker(website, { ...a?.run.market, tag: 'keyword-gap', external: data.scope === 'external' });
  const rows: CmpGap[] = useMemo(() => {
    if (!a) return [];
    const ql = q.trim().toLowerCase();
    return a.gaps.filter(g => (!ql || g.keyword.toLowerCase().includes(ql)) && (!comp || g.competitors.some(c => c.domain === comp)) && g.competitors.length >= minComps);
  }, [a, q, comp, minComps]);
  const { sorted, sort, toggle } = useSort(rows, (g, k) => (k === 'keyword' ? g.keyword : k === 'best' ? g.competitors[0].pos : k === 'count' ? g.competitors.length : (g as any)[k]), { key: 'score', dir: 'desc' });
  const { shown, more, left } = usePaged(sorted, 50);
  const clusters: CmpGapCluster[] = useMemo(() => (a ? a.gapClusters.filter(c => !comp || c.domain === comp) : []), [a, comp]);
  if (!a) return <NeedsRun {...props} />;
  const comps = a.domains.filter(d => !d.isSite).map(d => d.domain);
  const maxScore = Math.max(1e-9, ...a.gaps.map(g => g.score));
  const exportCsv = () =>
    downloadCsv(
      `keyword-gaps-${data.siteDomain}.csv`,
      ['Keyword', 'Opportunity (weight x CTR)', 'Weight', 'Weight source', 'Your position', 'Checked to', 'Best competitor', 'Best competitor position', 'Best competitor URL', 'Competitors in top 10', 'SERP features', 'Tracked'],
      sorted.map(g => [g.keyword, g.score.toFixed(2), Math.round(g.weight), g.weightSource, g.sitePos ?? `not in top ${g.checkedTo}`, g.checkedTo, g.competitors[0].domain, g.competitors[0].pos, g.competitors[0].url, g.competitors.map(c => `${c.domain} #${c.pos}`).join('; '), g.features.join(' '), tracker.has(g.keyword) ? 'yes' : 'no'])
    );

  return (
    <div className="space-y-4">
      <Card
        title="Keyword gaps"
        badge={<SourceBadge tag="third_party" detail={a.run.providerLabel} />}
        actions={<button type="button" className={btnGhost} onClick={exportCsv} disabled={!sorted.length}><Download className="w-3.5 h-3.5" />CSV</button>}
      >
        <p className="text-xs text-slate-500 mb-3">Keywords where a competitor ranks in the top 10 and you are not in the top 20. "Opportunity" is the keyword weight times the click-through share of the best competitor position <SourceBadge tag="estimated" />, so it ranks gaps by the clicks at stake in this sample. Weights: <WeightsBadge w={a.run.weights} /></p>
        {comps.length === 0 ? <p className="text-xs text-slate-500">Confirm competitors in Setup and run to see gaps.</p> : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" aria-hidden="true" />
                <input aria-label="Search gaps" className={`${input} pl-8`} placeholder="Search keywords" value={q} onChange={e => setQ(e.target.value)} />
              </div>
              <select aria-label="Competitor" className={input} value={comp} onChange={e => setComp(e.target.value)}>
                <option value="">All competitors</option>
                {comps.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
              <select aria-label="Competitors in the top 10" className={input} value={minComps} onChange={e => setMinComps(Number(e.target.value))}>
                <option value={1}>1+ competitors in the top 10</option>
                <option value={2}>2+ competitors in the top 10</option>
                <option value={3}>3+ competitors in the top 10</option>
              </select>
            </div>
            <div className="text-xs text-slate-500 mb-2">{rows.length} of {a.gapCount} gaps{a.gapCount > a.gaps.length ? ` (the ${a.gaps.length} largest are listed)` : ''}.</div>
            <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
              <table className="w-full text-xs min-w-[760px]">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <SortTh k="keyword" sort={sort} onSort={toggle} firstDir="asc">Keyword</SortTh>
                    <SortTh k="score" sort={sort} onSort={toggle}>Opportunity</SortTh>
                    <SortTh k="weight" sort={sort} onSort={toggle} right title={a.run.weights?.label}>Weight</SortTh>
                    <SortTh k="best" sort={sort} onSort={toggle} firstDir="asc">Competitors in top 10</SortTh>
                    <th className={`${thc} text-right`}>You</th>
                    <th className={thc}>Features</th>
                    <th className={thc}><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map(g => (
                    <tr key={g.key} className="hover:bg-blue-50/40">
                      <td className={`${tdc} max-w-[240px]`}><button type="button" className="text-left font-semibold text-slate-900 hover:text-[#101ec5] hover:underline truncate block max-w-full" title={g.keyword} onClick={() => setSerp(g.keyword)}>{g.keyword}</button><div className="mt-1 empty:hidden"><TrackKeyword t={tracker} keyword={g.keyword} /></div></td>
                      <td className={tdc}>
                        <div className="flex items-center gap-2 min-w-[110px]">
                          <span className="font-mono w-10 text-right shrink-0">{num(g.score, g.score < 10 ? 1 : 0)}</span>
                          <div className="h-1.5 flex-1 bg-slate-100 rounded-full overflow-hidden"><div className="h-full bg-[#101ec5] rounded-full" style={{ width: `${Math.max(2, (g.score / maxScore) * 100)}%` }} /></div>
                        </div>
                      </td>
                      <td className={`${tdc} text-right font-mono`} title={weightTitle(g.weightSource, a.run.weights?.label)}>{num(g.weight)}<span className="text-slate-400">{weightMark(g.weightSource)}</span></td>
                      <td className={tdc}>
                        <div className="flex flex-wrap gap-x-2 gap-y-1">
                          {g.competitors.map(c => (
                            <span key={c.domain} className="inline-flex items-center gap-1 whitespace-nowrap" title={c.url}>
                              <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(c.domain) }} aria-hidden="true" />
                              <span className="text-slate-700">{c.domain}</span>
                              <PosCell p={c.pos} />
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className={`${tdc} text-right`}><PosCell p={g.sitePos} checkedTo={g.sitePos === null ? g.checkedTo : undefined} /></td>
                      <td className={tdc}><div className="flex flex-wrap gap-1">{g.features.filter(f => f !== 'people_also_ask').map(f => <span key={f} title={FEATURE_LABEL[f] || f} className="text-[11px] font-bold px-1 rounded border bg-slate-50 border-slate-200 text-slate-600">{FEATURE_SHORT[f] || f}</span>)}</div></td>
                      <td className={`${tdc} text-right`}>
                        {data.canRun && <button type="button" className={`${btnGhost} !px-2 !py-1 whitespace-nowrap`} onClick={() => setCompare({ keyword: g.keyword, competitor: g.competitors[0].domain, url: g.competitors[0].url })} title="Compare the competitor page with yours"><Columns2 className="w-3.5 h-3.5" /><span className="hidden lg:inline">Compare pages</span></button>}
                      </td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">{a.gapCount === 0 ? 'No gaps in this sample. Add more keywords or competitors in Setup and run to look further.' : 'No gaps match these filters. Clear a filter to see more.'}</td></tr>}
                </tbody>
              </table>
            </div>
            <MoreButton onClick={more} left={left} />
          </>
        )}
        <div className="mt-3"><MethodNote data={data} /></div>
      </Card>

      <Card title="Competitor pages behind several gaps" badge={<SourceBadge tag="third_party" detail={a.run.providerLabel} />}>
        <p className="text-xs text-slate-500 mb-3">One page that ranks for several of your gap keywords usually marks a topic you do not cover yet. Sorted by the number of gap keywords.</p>
        {clusters.length === 0 ? <p className="text-xs text-slate-500">No competitor page ranks for two or more gap keywords.</p> : (
          <ul className="divide-y divide-slate-100 text-xs">
            {clusters.slice(0, 25).map(c => (
              <li key={c.url} className="py-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(c.domain) }} aria-hidden="true" />
                  <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold text-[#101ec5] break-all">{c.url}</a>
                  <span className="text-slate-500 whitespace-nowrap">{c.keywords.length} keywords, best #{c.bestPos}</span>
                </div>
                <div className="text-slate-600 mt-1">{c.keywords.slice(0, 12).join(', ')}{c.keywords.length > 12 ? ` and ${c.keywords.length - 12} more` : ''}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Content gap summary">
        <AiSummaryBox {...props} target="_gaps" title="Topics behind your gaps" generate={() => summariseGaps(website, data)} disabledReason={a.gaps.length === 0 ? 'There are no gaps to summarise.' : undefined} />
      </Card>

      {compare && <PageCompareModal siteId={website.id} keyword={compare.keyword} competitor={compare.competitor} competitorUrl={compare.url} siteDomain={data.siteDomain} onClose={() => setCompare(null)} />}
      {serp && <SerpModal siteId={website.id} keyword={serp} domains={a.domains.map(d => d.domain)} site={data.siteDomain} color={color} onClose={() => setSerp(null)} />}
    </div>
  );
};
