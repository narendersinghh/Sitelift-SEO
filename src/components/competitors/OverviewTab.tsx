import React, { useMemo } from 'react';
import { BarChart3, Info } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import { Card, DomainLabel, Empty, Kpi, Notice, SortTh, SourceBadge, btnPrimary, day, num, pct, pts, tdc, useSort } from './ui';
import { ShareBar, TrendChart } from './charts';
import { methodNote } from '../../services/competitorsReport';

/** Shown in analysis tabs before the first completed run. */
export const NeedsRun: React.FC<TabProps> = ({ data, goTo }: TabProps) => (
  <Card>
    <Empty icon={BarChart3} title="No completed run yet">
      {data.serp.live
        ? 'Pick the keyword sample and your competitors, check the credit estimate, then start the first run.'
        : 'This part needs live Google results from a SERP provider. Competitor websites can still be compared in Profiles.'}
      <div className="mt-3">
        <button type="button" className={btnPrimary} onClick={() => goTo(data.serp.live ? 'setup' : 'profiles')}>{data.serp.live ? 'Set up the first run' : 'Open profiles'}</button>
      </div>
    </Empty>
  </Card>
);

export const MethodNote: React.FC<{ data: TabProps['data'] }> = ({ data }: { data: TabProps['data'] }) => {
  const a = data.analysis;
  if (!a) return null;
  return (
    <div className="flex gap-2 text-xs text-slate-500 leading-relaxed">
      <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
      <p>
        {methodNote({ sampleSize: a.run.sampleSize, keywordsCounted: a.keywordsCounted, provider: a.run.providerLabel, market: a.run.market, depth: a.depth, ctrSource: a.ctrSource, aioFactor: a.aioFactor, weights: a.run.weights })}
        {!a.run.aioDetection && ' This provider does not report AI Overviews, so the AI Overview factor was not applied.'}
      </p>
    </div>
  );
};

export const OverviewTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, color, goTo } = props;
  const a = data.analysis;
  const rows = a?.domains || [];
  const { sorted, sort, toggle } = useSort(rows, (r, k) => (r as any)[k], { key: 'sov', dir: 'desc' });
  const hist = data.history;
  const trend = useMemo(() => {
    const doms = rows.map(r => r.domain);
    return {
      x: hist.map(h => (hist.filter(o => day(o.date) === day(h.date)).length > 1 ? `${day(h.date)} ${h.date.slice(11, 16)}` : day(h.date))),
      series: doms.map(d => ({ id: d, label: d, color: color(d), values: hist.map(h => h.sov[d] ?? null), bold: d === data.siteDomain })),
      notes: hist.map((h, i) => {
        if (i === 0) return null;
        const p = hist[i - 1];
        if (p.market.country !== h.market.country || p.market.device !== h.market.device) return 'Market or device changed: not comparable with the previous run.';
        if (h.sampleSimilarity !== null && h.sampleSimilarity < 0.8) return `The keyword sample changed (${Math.round(h.sampleSimilarity * 100)}% the same as the previous run).`;
        return null;
      })
    };
  }, [hist, rows, color, data.siteDomain]);
  if (!a) return <NeedsRun {...props} />;
  const site = rows.find(r => r.isSite)!;
  const max = Math.max(0.0001, ...rows.map(r => r.sov || 0));
  const prov = a.run.providerLabel;
  const prev = a.run.previous;
  const prevComparable = prev && prev.market.country === a.run.market.country && prev.market.device === a.run.market.device;
  const ownedSnippets = site.snippets;
  const fsTotal = a.features.counts.featured_snippet || 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-3">
        <Kpi label="Your share of voice" badge={<SourceBadge tag="estimated" />} value={pct(site.sov)} sub={prev ? `${pts(site.sovDelta)} since ${day(prev.date)}` : 'First run: no change yet'} />
        <Kpi label="Keywords in top 10" badge={<SourceBadge tag="third_party" detail={prov} />} value={`${site.top10} / ${a.keywordsCounted}`} sub={`${site.top3} in the top 3`} />
        <Kpi label="Keyword gaps" badge={<SourceBadge tag="third_party" detail={prov} />} value={num(a.gapCount)} sub="A competitor is top 10, you are not in the top 20" />
        <Kpi label="Featured snippets" badge={<SourceBadge tag="third_party" detail={prov} />} value={`${ownedSnippets} / ${fsTotal}`} sub="Owned by you, of those shown" />
      </div>

      {prev && !prevComparable && <Notice tone="warn">The previous run used a different market or device ({prev.market.country.toUpperCase()}, {prev.market.device}), so the change column compares different searches.</Notice>}
      {prev && prevComparable && prev.sampleSimilarity !== null && prev.sampleSimilarity < 0.8 && <Notice tone="warn">Only {Math.round(prev.sampleSimilarity * 100)}% of the keywords are the same as in the previous run, so part of the change comes from the sample, not from rankings.</Notice>}

      <Card title="Share of voice" badge={<SourceBadge tag="estimated" detail="CTR model" />} actions={<button type="button" className="text-xs font-semibold text-[#101ec5] underline" onClick={() => goTo('method')}>How it is calculated</button>}>
        <p className="text-xs text-slate-500 mb-3">How much of the estimated clicks in this keyword sample each domain gets from its Google positions. It is relative visibility in the sample, not traffic. Positions come from {prov}.</p>
        <div className="overflow-x-auto -mx-4 sm:-mx-5">
          <table className="w-full text-xs min-w-[720px]">
            <thead className="bg-slate-50 border-y border-slate-200">
              <tr>
                <SortTh k="domain" sort={sort} onSort={toggle} firstDir="asc">Domain</SortTh>
                <SortTh k="sov" sort={sort} onSort={toggle}>Share of voice</SortTh>
                <SortTh k="sovDelta" sort={sort} onSort={toggle} right>Change</SortTh>
                <SortTh k="top3" sort={sort} onSort={toggle} right>Top 3</SortTh>
                <SortTh k="top10" sort={sort} onSort={toggle} right>Top 10</SortTh>
                <SortTh k="top20" sort={sort} onSort={toggle} right>Top 20</SortTh>
                <SortTh k="avgPos" sort={sort} onSort={toggle} right firstDir="asc" title="Average of the best position on the keywords where the domain ranks">Avg. pos.</SortTh>
                <SortTh k="snippets" sort={sort} onSort={toggle} right>Snippets</SortTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sorted.map(r => (
                <tr key={r.domain} className={r.isSite ? 'bg-blue-50/40' : ''}>
                  <td className={`${tdc} max-w-[240px]`}><DomainLabel domain={r.domain} color={color(r.domain)} isSite={r.isSite} label={r.label} /></td>
                  <td className={tdc}>
                    <div className="flex items-center gap-2 min-w-[160px]">
                      <span className="font-mono font-bold text-slate-900 w-12 text-right shrink-0">{pct(r.sov)}</span>
                      <ShareBar value={r.sov} max={max} color={color(r.domain)} />
                    </div>
                  </td>
                  <td className={`${tdc} text-right font-mono ${r.sovDelta === null ? 'text-slate-400' : r.sovDelta > 0.0005 ? 'text-emerald-700' : r.sovDelta < -0.0005 ? 'text-rose-700' : 'text-slate-500'}`}>{pts(r.sovDelta)}</td>
                  <td className={`${tdc} text-right font-mono`}>{r.top3}</td>
                  <td className={`${tdc} text-right font-mono`}>{r.top10}</td>
                  <td className={`${tdc} text-right font-mono`}>{a.depth >= 20 ? r.top20 : 'n/a'}</td>
                  <td className={`${tdc} text-right font-mono`}>{num(r.avgPos, 1)}<span className="text-slate-400 text-xs"> ({r.ranked})</span></td>
                  <td className={`${tdc} text-right font-mono`}>{r.snippets}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 1 && <Notice tone="info" className="mt-3">No competitors confirmed yet. Pick them in <button type="button" className="underline font-semibold" onClick={() => goTo('setup')}>Setup and run</button>; the analysis updates without new searches.</Notice>}
        <div className="mt-3"><MethodNote data={data} /></div>
      </Card>

      <Card title="Share of voice over time" badge={<SourceBadge tag="estimated" />}>
        {hist.length < 2 ? (
          <p className="text-xs text-slate-500">The trend appears after the second run. {data.scope === 'external' ? 'Research websites have no scheduled refresh: run again from Setup and run.' : data.settings.monthly ? 'The monthly refresh is on.' : 'Turn on the monthly refresh in Method and settings to build it automatically.'}</p>
        ) : null}
        {hist.length >= 1 && <TrendChart ariaLabel="Share of voice by run" xLabels={trend.x} series={trend.series} notes={trend.notes} />}
        <p className="text-xs text-slate-500 mt-2">Every run is recalculated with the current curve, AI Overview factor and competitor set, so the points are comparable. A "!" marks a run whose sample or market changed.</p>
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="Biggest gaps" badge={<SourceBadge tag="third_party" detail={prov} />} actions={<button type="button" className="text-xs font-semibold text-[#101ec5] underline" onClick={() => goTo('gaps')}>All {a.gapCount} gaps</button>}>
          {a.gaps.length === 0 ? <p className="text-xs text-slate-500">No gaps: on every sampled keyword where a competitor is in the top 10, you are in the top 20.</p> : (
            <ul className="divide-y divide-slate-100 text-xs">
              {a.gaps.slice(0, 6).map(g => (
                <li key={g.key} className="py-2 flex items-center gap-2">
                  <span className="font-semibold text-slate-900 truncate min-w-0">{g.keyword}</span>
                  <span className="text-slate-500 whitespace-nowrap shrink-0">{g.competitors[0].domain} #{g.competitors[0].pos}</span>
                  {g.competitors.length > 1 && <span className="text-slate-400 whitespace-nowrap shrink-0">+{g.competitors.length - 1}</span>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Where competitors beat you" badge={<SourceBadge tag="third_party" detail={prov} />} actions={<button type="button" className="text-xs font-semibold text-[#101ec5] underline" onClick={() => goTo('h2h')}>Head to head</button>}>
          {a.headToHead.length === 0 ? <p className="text-xs text-slate-500">Add competitors to compare.</p> : (
            <ul className="divide-y divide-slate-100 text-xs">
              {a.headToHead.map(h => (
                <li key={h.domain} className="py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <DomainLabel domain={h.domain} color={color(h.domain)} />
                  <span className="text-emerald-700 font-semibold whitespace-nowrap">{h.wins} wins</span>
                  <span className="text-rose-700 font-semibold whitespace-nowrap">{h.losses} losses</span>
                  <span className="text-slate-400 whitespace-nowrap">{h.both} both rank</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
};
