import React, { useEffect, useMemo, useState } from 'react';
import { Download, Lightbulb, Plus, RefreshCw, Search } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpIdeaRow, CmpIdeas } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Card, Empty, MoreButton, Notice, Pill, PosCell, SortTh, SourceBadge, Spinner, btnGhost, btnPrimary, downloadCsv, input, num, tdc, thc, usePaged, useSort, when } from './ui';

const money = (v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : v.toFixed(2));
const COMPETITION: Record<string, string> = { LOW: 'Low', MEDIUM: 'Medium', HIGH: 'High', UNSPECIFIED: 'n/a', UNKNOWN: 'n/a' };

/** "Keyword ideas from <competitor>": Google Ads keyword ideas seeded with a competitor's domain. */
export const IdeasTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, setData, website, color } = props;
  const ads = !!data.integrations?.ads;
  const set = data.settings.competitors.map(c => c.domain);
  const found = (data.analysis?.discovered || []).filter(d => !d.isSite && !d.inSet && !d.ignored).slice(0, 5).map(d => d.domain);
  const choices = [...set, ...found.filter(d => !set.includes(d))];
  const [domain, setDomain] = useState(choices[0] || '');
  const [ideas, setIdeas] = useState<CmpIdeas | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [q, setQ] = useState('');
  const [hideListed, setHideListed] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!domain) return;
    let live = true;
    setIdeas(null);
    setErr('');
    setOk('');
    setPicked(new Set());
    setLoading(true);
    competitorsApi.ideas(website.id, domain)
      .then(r => { if (live) setIdeas(r.ideas); })
      .catch(e => { if (live) setErr(errorMessage(e)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [website.id, domain]);

  const fetchIdeas = async (refresh: boolean) => {
    setBusy(true);
    setErr('');
    setOk('');
    try {
      const r = await competitorsApi.fetchIdeas(website.id, domain, refresh);
      setIdeas(r.ideas);
      if (!r.ideas.ok) setErr(r.ideas.error || 'Google Ads returned no ideas.');
      setData(d => (d ? { ...d, ideasCached: { ...(d.ideasCached || {}), [domain]: r.ideas.fetchedAt } } : d));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const addToList = async (keywords: string[]) => {
    setBusy(true);
    setErr('');
    setOk('');
    try {
      const cur = data.settings.manualKeywords;
      const have = new Set(cur.map(k => k.toLowerCase()));
      const add = keywords.filter(k => !have.has(k.toLowerCase()));
      const r = await competitorsApi.saveSettings(website.id, { manualKeywords: [...cur, ...add] });
      setData(d => (d ? { ...d, settings: r.settings, curve: r.curve } : d));
      const kept = r.settings.manualKeywords.length - cur.length;
      setOk(kept < add.length ? `Added ${kept} keywords; the list is full (${r.settings.manualKeywords.length}).` : `Added ${add.length} keyword${add.length === 1 ? '' : 's'} to ${data.scope === 'external' ? 'the keyword list of this website' : 'your own keywords'}. They are searched in the next run.`);
      setPicked(new Set());
      const inList = new Set(r.settings.manualKeywords.map(k => k.toLowerCase()));
      setIdeas(x => (x ? { ...x, rows: x.rows.map(row => ({ ...row, inList: inList.has(row.keyword) })) } : x));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const rows: CmpIdeaRow[] = useMemo(() => (ideas?.rows || []).filter(r => (!q || r.keyword.includes(q.toLowerCase())) && (!hideListed || !r.inList)), [ideas, q, hideListed]);
  const { sorted, sort, toggle } = useSort(rows, (r, k) => (r as any)[k], { key: 'volume', dir: 'desc' });
  const { shown, more, left } = usePaged(sorted, 50);
  const pick = (k: string) => { const n = new Set(picked); n.has(k) ? n.delete(k) : n.add(k); setPicked(n); };

  if (!ads) {
    return (
      <Card title="Keyword ideas from competitors">
        <Empty icon={Lightbulb} title="Needs Google Ads">
          Google Ads Keyword Planner can list the keywords it associates with a competitor's website, with monthly search volumes. Connect Google Ads in <a className="underline font-semibold text-[#101ec5]" href="#/settings?section=integrations">Settings &gt; Integrations</a> to use it here. Nothing is spent on ads.
        </Empty>
      </Card>
    );
  }
  if (!choices.length) {
    return (
      <Card title="Keyword ideas from competitors">
        <Empty icon={Lightbulb} title="No competitors yet">Add competitors in Setup and run first. Ideas are read per competitor domain.</Empty>
      </Card>
    );
  }
  const site = data.siteDomain;
  const listed = ideas?.rows.filter(r => r.inList).length || 0;

  return (
    <div className="space-y-4">
      <Card
        title={<>Keyword ideas from {domain}</>}
        badge={<SourceBadge tag="third_party" detail="Google Ads (rounded)" />}
        actions={ideas?.rows.length ? <button type="button" className={btnGhost} onClick={() => downloadCsv(`keyword-ideas-${domain}.csv`, ['Keyword', 'Monthly searches', 'Competition', 'Low bid', 'High bid', `${domain} position`, `${site} position`, 'In keyword list'], sorted.map(r => [r.keyword, r.volume ?? '', r.competition ?? '', r.lowBid ?? '', r.highBid ?? '', r.compPos ?? '', r.sitePos ?? '', r.inList ? 'yes' : 'no']))}><Download className="w-3.5 h-3.5" />CSV</button> : undefined}
      >
        <CapsuleTabs ariaLabel="Competitor" value={domain} onChange={setDomain} tabs={choices.map(d => ({ id: d, label: d }))} className="mb-3" />
        <p className="text-xs text-slate-500">Keywords Google Ads associates with {domain}, for {data.settings.country.toUpperCase()} in {data.settings.language}. Volumes are Google's rounded monthly averages. Positions come from the latest run where the keyword was searched; ideas that were not searched show n/a. Add the ones that matter to the keyword list and run again to see who ranks.</p>
        {found.includes(domain) && <Notice tone="info" className="mt-2">{domain} is not in the competitor set; it was found in the search results.</Notice>}
        <div className="flex flex-wrap items-center gap-2 mt-3">
          {data.canRun && <button type="button" className={ideas ? btnGhost : btnPrimary} disabled={busy || loading} onClick={() => fetchIdeas(!!ideas)}>{ideas ? <><RefreshCw className="w-3.5 h-3.5" />Refresh ideas</> : <><Lightbulb className="w-3.5 h-3.5" />Get keyword ideas</>}</button>}
          {ideas && <span className="text-xs text-slate-500">{ideas.cached ? 'Stored' : 'Fetched'} {when(ideas.fetchedAt)}{ideas.totalSize ? `, ${num(ideas.totalSize)} ideas in total, top ${ideas.rows.length} by volume` : ''}</span>}
        </div>
        {(loading || busy) && <div className="mt-3"><Spinner label={loading ? 'Loading...' : 'Asking Google Ads...'} /></div>}
        {err && <Notice tone="error" className="mt-3">{err}</Notice>}
        {ok && <Notice tone="ok" className="mt-3">{ok}</Notice>}
        {!loading && !ideas && !busy && !err && <p className="text-xs text-slate-500 mt-3">No ideas stored for {domain} yet.{data.canRun ? ' Press Get keyword ideas to fetch them.' : ''}</p>}
        {ideas && ideas.rows.length > 0 && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-3">
              <div className="relative sm:max-w-xs w-full">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" aria-hidden="true" />
                <input aria-label="Search ideas" className={`${input} pl-8`} placeholder="Search ideas" value={q} onChange={e => setQ(e.target.value)} />
              </div>
              <label className="text-xs text-slate-600 inline-flex items-center gap-1.5"><input type="checkbox" className="w-4 h-4" checked={hideListed} onChange={e => setHideListed(e.target.checked)} />Hide keywords already in the list ({listed})</label>
              {data.canRun && <button type="button" className={`${btnPrimary} sm:ml-auto`} disabled={busy || picked.size === 0} onClick={() => addToList(Array.from(picked))}><Plus className="w-3.5 h-3.5" />Add {picked.size} to the keyword list</button>}
            </div>
            <div className="overflow-x-auto -mx-4 sm:-mx-5 mt-3 border-t border-slate-200">
              <table className="w-full text-xs min-w-[640px]">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className={`${thc} w-8`}><span className="sr-only">Pick</span></th>
                    <SortTh k="keyword" sort={sort} onSort={toggle} firstDir="asc">Keyword</SortTh>
                    <SortTh k="volume" sort={sort} onSort={toggle} right title="Average monthly searches (Google Ads, rounded)">Searches / mo</SortTh>
                    <SortTh k="competitionIndex" sort={sort} onSort={toggle} right title="Advertiser competition (Google Ads)">Ads comp.</SortTh>
                    <SortTh k="highBid" sort={sort} onSort={toggle} right title="Top of page bid range, account currency">Bid range</SortTh>
                    <SortTh k="compPos" sort={sort} onSort={toggle} right firstDir="asc" title={domain}><span className="inline-flex items-center gap-1 normal-case"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(domain) }} />Them</span></SortTh>
                    <SortTh k="sitePos" sort={sort} onSort={toggle} right firstDir="asc" title={site}><span className="inline-flex items-center gap-1 normal-case"><span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(site) }} />{data.scope === 'external' ? 'Site' : 'You'}</span></SortTh>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map(r => (
                    <tr key={r.keyword} className={picked.has(r.keyword) ? 'bg-blue-50/50' : ''}>
                      <td className={tdc}><input type="checkbox" className="w-4 h-4 accent-[#101ec5]" aria-label={`Pick ${r.keyword}`} disabled={!data.canRun || r.inList} checked={r.inList || picked.has(r.keyword)} onChange={() => pick(r.keyword)} /></td>
                      <td className={`${tdc} min-w-[180px] max-w-[280px]`}>
                        <span className="inline-flex items-center gap-1.5 max-w-full">
                          <span className="font-semibold text-slate-900 truncate" title={r.keyword}>{r.keyword}</span>
                          {r.inList && <Pill tone="green">In list</Pill>}
                        </span>
                      </td>
                      <td className={`${tdc} text-right font-mono`}>{num(r.volume)}</td>
                      <td className={`${tdc} text-right`}>{r.competition ? COMPETITION[r.competition] || r.competition : 'n/a'}</td>
                      <td className={`${tdc} text-right font-mono whitespace-nowrap`}>{r.lowBid === null && r.highBid === null ? 'n/a' : `${money(r.lowBid)} to ${money(r.highBid)}`}</td>
                      <td className={`${tdc} text-right`}>{r.inRun ? <PosCell p={r.compPos} checkedTo={r.compPos === null ? data.analysis?.depth : undefined} /> : <span className="text-slate-400">n/a</span>}</td>
                      <td className={`${tdc} text-right`}>{r.inRun ? <PosCell p={r.sitePos} checkedTo={r.sitePos === null ? data.analysis?.depth : undefined} /> : <span className="text-slate-400">n/a</span>}</td>
                    </tr>
                  ))}
                  {shown.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">No ideas match.</td></tr>}
                </tbody>
              </table>
            </div>
            <MoreButton onClick={more} left={left} />
          </>
        )}
        {ideas && ideas.ok && ideas.rows.length === 0 && <Notice tone="info" className="mt-3">Google Ads has no keyword ideas for {domain} in this market.</Notice>}
      </Card>
    </div>
  );
};
