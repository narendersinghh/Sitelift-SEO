import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpH2HRow, CmpHeadToHead } from '../../types/competitors';
import { NeedsRun } from './OverviewTab';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Card, Kpi, MoreButton, PosCell, SortTh, SourceBadge, btnGhost, downloadCsv, num, tdc, usePaged, useSort } from './ui';

const H2HTable: React.FC<{ rows: CmpH2HRow[]; kind: 'win' | 'loss'; competitor: string; depth: number }> = ({ rows, kind, competitor, depth }: { rows: CmpH2HRow[]; kind: 'win' | 'loss'; competitor: string; depth: number }) => {
  const { sorted, sort, toggle } = useSort(rows, (r, k) => (r as any)[k], { key: 'value', dir: 'desc' });
  const { shown, more, left } = usePaged(sorted, 15);
  if (!rows.length) return <p className="text-xs text-slate-500">{kind === 'win' ? 'No keyword where you rank above this competitor.' : 'No keyword where this competitor ranks above you.'}</p>;
  return (
    <>
      <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <SortTh k="keyword" sort={sort} onSort={toggle} firstDir="asc">Keyword</SortTh>
              <SortTh k="sitePos" sort={sort} onSort={toggle} right firstDir="asc">You</SortTh>
              <SortTh k="compPos" sort={sort} onSort={toggle} right firstDir="asc">Them</SortTh>
              <SortTh k="value" sort={sort} onSort={toggle} right title="Weight times the difference in click-through share between the two positions">Clicks at stake</SortTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map(r => (
              <tr key={r.key}>
                <td className={`${tdc} max-w-[220px] truncate font-semibold text-slate-900`} title={(kind === 'win' ? r.siteUrl : r.compUrl) || r.keyword}>{r.keyword}</td>
                <td className={`${tdc} text-right`}><PosCell p={r.sitePos} checkedTo={depth} /></td>
                <td className={`${tdc} text-right`}><PosCell p={r.compPos} checkedTo={depth} /></td>
                <td className={`${tdc} text-right font-mono`}>{num(r.value, r.value < 10 ? 1 : 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <MoreButton onClick={more} left={left} />
      <button type="button" className={`${btnGhost} mt-2`} onClick={() => downloadCsv(`${kind === 'win' ? 'wins' : 'losses'}-vs-${competitor}.csv`, ['Keyword', 'Your position', 'Their position', 'Clicks at stake', 'Your URL', 'Their URL'], sorted.map(r => [r.keyword, r.sitePos ?? '', r.compPos ?? '', r.value.toFixed(2), r.siteUrl || '', r.compUrl || '']))}><Download className="w-3.5 h-3.5" />CSV</button>
    </>
  );
};

export const HeadToHeadTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, color } = props;
  const a = data.analysis;
  const h2h = a?.headToHead || [];
  const [sel, setSel] = useState(h2h[0]?.domain || '');
  const cur: CmpHeadToHead | undefined = useMemo(() => h2h.find(h => h.domain === sel) || h2h[0], [h2h, sel]);
  if (!a) return <NeedsRun {...props} />;
  const prov = a.run.providerLabel;
  const ov = a.overlap;
  const heat = (j: number | null) => (j === null ? '#f8fafc' : `rgba(16,30,197,${0.06 + j * 0.8})`);
  return (
    <div className="space-y-4">
      {!cur ? (
        <Card><p className="text-xs text-slate-500">Confirm competitors in Setup and run to compare head to head.</p></Card>
      ) : (
        <>
          <CapsuleTabs ariaLabel="Competitor" value={cur.domain} onChange={setSel} tabs={h2h.map(h => ({ id: h.domain, label: h.domain, dotClassName: undefined }))} />
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi label="You rank higher" badge={<SourceBadge tag="third_party" detail={prov} />} value={cur.wins} sub="keywords" />
            <Kpi label="They rank higher" badge={<SourceBadge tag="third_party" detail={prov} />} value={cur.losses} sub="keywords" />
            <Kpi label="Both rank" value={cur.both} sub={`in the top ${a.depth}`} />
            <Kpi label="Net clicks at stake" badge={<SourceBadge tag="estimated" />} value={num(cur.winValue - cur.lossValue)} sub={`${num(cur.winValue)} won, ${num(cur.lossValue)} lost`} />
          </div>
          <div className="grid xl:grid-cols-2 gap-4">
            <Card title={<span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color(cur.domain) }} />Losses: {cur.domain} ranks higher</span>}>
              <H2HTable rows={cur.lossList} kind="loss" competitor={cur.domain} depth={a.depth} />
            </Card>
            <Card title="Wins: you rank higher">
              <H2HTable rows={cur.winList} kind="win" competitor={cur.domain} depth={a.depth} />
            </Card>
          </div>
          <p className="text-xs text-slate-500">A keyword counts when at least one of the two ranks in the top {a.depth}. "Clicks at stake" = keyword weight times the difference in click-through share of the two positions (0 beyond position 20). Ties cannot happen: two domains never share a position.</p>
        </>
      )}

      <Card title={`Keyword overlap (top ${a.overlapTop})`} badge={<SourceBadge tag="third_party" detail={prov} />}>
        <p className="text-xs text-slate-500 mb-3">Jaccard overlap: keywords both domains rank for in the top {a.overlapTop}, divided by the keywords either ranks for. 100% means the same keywords; low values mean different audiences or topics. Sampled keywords only.</p>
        <div className="overflow-x-auto">
          <table className="text-xs border-separate" style={{ borderSpacing: 2 }}>
            <thead>
              <tr>
                <th />
                {ov.domains.map(d => <th key={d} scope="col" className="font-semibold text-slate-600 px-1 max-w-[90px] truncate" title={d}><span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(d) }} /><span className="truncate max-w-[80px]">{d}</span></span></th>)}
              </tr>
            </thead>
            <tbody>
              {ov.domains.map((r, i) => (
                <tr key={r}>
                  <th scope="row" className="text-left font-semibold text-slate-700 pr-2 whitespace-nowrap max-w-[160px] truncate">{r}</th>
                  {ov.matrix[i].map((c, j) => (
                    <td key={j} className="w-16 h-10 text-center rounded-md font-mono" style={{ background: heat(c.j), color: c.j !== null && c.j > 0.55 ? '#fff' : '#0f172a' }} title={`${r} and ${ov.domains[j]}: ${c.inter} shared of ${c.union} keywords`}>
                      {c.j === null ? 'n/a' : `${Math.round(c.j * 100)}%`}
                      <div className="text-[11px] opacity-80">{c.inter}/{c.union}</div>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};
