import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Lightbulb, Loader2, Play, Square, Trash2 } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { buildSeeds, normalizeQuery, toCsv, type IdeaRow } from '../../services/marketEngine';
import { cancelExpansion, clearIdeas, estimateVolumes, runVolumes, startExpansion, stepExpansion } from '../../services/marketApi';
import { errorMessage } from '../../services/api';
import type { ExpandJobPublic, VolumeItem } from '../../types/market';
import { IndexBars, Sparkline } from './charts';
import { CsvButton, IntentBadge, Note, Pill, Section, Select, SortTh, SourceBadge, btnGhost, btnPrimary, downloadCsv, fmtDateTime, fmtN, inputCls, sortRows, type SortState } from './ui';
import { MONTHS } from '../../services/marketEngine';

const SOURCE_LABEL: Record<string, string> = {
  autocomplete: 'Autocomplete',
  autocomplete_az: 'Autocomplete a-z',
  autocomplete_question: 'Autocomplete question',
  paa: 'People also ask',
  related: 'Related searches',
  gsc_question: 'Search Console'
};
const STATUS_LABEL: Record<string, string> = { ranking: 'Already ranking', new: 'New', competitor: 'Competitor covers' };
const STATUS_CLS: Record<string, string> = { ranking: 'bg-emerald-50 border-emerald-200 text-emerald-800', new: 'bg-[#101ec5]/10 border-[#101ec5]/30 text-[#101ec5]', competitor: 'bg-rose-50 border-rose-200 text-rose-800' };
const PAGE = 100;
type Key = 'text' | 'status' | 'impr' | 'pos' | 'volume' | 'topic';

export const IdeasTab: React.FC<{ m: MarketCtx; onOpenSettings: () => void }> = ({ m, onOpenSettings }) => {
  const set = m.settings!;
  const prov = m.server!.providers;
  const volumes = m.server?.volumes || null;
  const suggested = useMemo(() => buildSeeds(m.website.business, m.analysis?.topics || [], set.maxSeeds), [m.website.business, m.analysis?.topics, set.maxSeeds]);
  const [seedText, setSeedText] = useState('');
  useEffect(() => setSeedText(suggested.join('\n')), [suggested.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [az, setAz] = useState(true);
  const [questions, setQuestions] = useState(true);
  const [serp, setSerp] = useState(prov.serpReady);
  const [job, setJob] = useState<ExpandJobPublic | null>(m.server?.job || null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stop = useRef(false);

  const allSeeds: string[] = Array.from(new Set<string>(seedText.split('\n').map(s => normalizeQuery(s)).filter(s => s.length >= 2)));
  const seeds = allSeeds.slice(0, set.maxSeeds);
  const perSeed = 1 + (questions ? 15 : 0) + (az ? 26 : 0);
  const acRequests = Math.min(set.maxSuggestRequests, seeds.length * perSeed);
  const serpRequests = serp && prov.serpReady ? Math.min(seeds.length, set.maxSerpRequests) : 0;
  const seconds = prov.autocomplete === 'google' ? acRequests * 1.05 : acRequests * 0.3;

  const loop = async () => {
    setRunning(true);
    stop.current = false;
    try {
      for (let i = 0; i < 200 && !stop.current; i++) {
        const r = await stepExpansion(m.website.id);
        setJob(r.job);
        if (!r.job || r.job.status !== 'running') {
          if (r.ideas) m.patchServer({ ideas: r.ideas, job: r.job });
          break;
        }
      }
    } catch (e) {
      setErr(errorMessage(e, 'The expansion stopped.'));
    } finally {
      setRunning(false);
    }
  };
  useEffect(() => () => void (stop.current = true), []);

  const start = async () => {
    setErr(null);
    try {
      const j = await startExpansion(m.website.id, { seeds, az, questions, serp: serp && prov.serpReady });
      setJob(j);
      await loop();
    } catch (e) {
      setErr(errorMessage(e, 'Could not start the expansion.'));
    }
  };
  const cancel = async () => {
    stop.current = true;
    try {
      const r = await cancelExpansion(m.website.id);
      setJob(r.job);
      m.patchServer({ ideas: r.ideas, job: r.job });
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  const clear = async () => {
    if (!window.confirm('Remove all saved ideas for this website?')) return;
    try {
      await clearIdeas(m.website.id);
      m.patchServer({ ideas: null });
    } catch (e) {
      setErr(errorMessage(e));
    }
  };

  // ---- results table ----
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('all');
  const [source, setSource] = useState('all');
  const [onlyQ, setOnlyQ] = useState(false);
  const [sort, setSort] = useState<SortState<Key>>({ key: 'impr', dir: 'desc' });
  const [limit, setLimit] = useState(PAGE);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const vol = (t: string): VolumeItem | null => volumes?.items[t] || null;
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = m.ideas.filter(i => (status === 'all' || i.status === status) && (source === 'all' || i.sources.includes(source)) && (!onlyQ || i.isQuestion) && (!needle || i.text.includes(needle)));
    const get = (i: IdeaRow) => (sort.key === 'text' ? i.text : sort.key === 'status' ? i.status : sort.key === 'impr' ? i.gsc?.impressions ?? null : sort.key === 'pos' ? i.gsc?.position ?? null : sort.key === 'topic' ? i.topicLabel : vol(i.text)?.volume ?? null);
    return sortRows(list, get, sort.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.ideas, q, status, source, onlyQ, sort, volumes]);
  const counts = useMemo(() => ({ ranking: m.ideas.filter(i => i.status === 'ranking').length, new: m.ideas.filter(i => i.status === 'new').length, competitor: m.ideas.filter(i => i.status === 'competitor').length }), [m.ideas]);

  const exportCsv = () =>
    downloadCsv(
      `${m.website.domain}-market-ideas.csv`,
      toCsv(
        ['idea', 'status', 'question', 'intent', 'sources', 'seeds', 'topic', 'gsc_impressions', 'gsc_clicks', 'gsc_position', 'tracked', 'competitor_domains', 'dataforseo_volume', 'dataforseo_cpc', 'dataforseo_competition'],
        rows.map(i => {
          const v = vol(i.text);
          return [i.text, STATUS_LABEL[i.status], i.isQuestion ? 'yes' : 'no', i.intent.intent, i.sources.map(s => SOURCE_LABEL[s] || s).join('; '), i.seeds.join('; '), i.topicLabel, i.gsc?.impressions ?? null, i.gsc?.clicks ?? null, i.gsc?.position === null || i.gsc?.position === undefined ? null : +i.gsc.position.toFixed(1), i.tracked ? 'yes' : 'no', i.competitorDomains.join('; '), v?.volume ?? null, v?.cpc ?? null, v?.competition ?? null];
        })
      )
    );

  // ---- DataForSEO ----
  const [confirm, setConfirm] = useState<{ estimate: number; keywords: number } | null>(null);
  const [volBusy, setVolBusy] = useState(false);
  const [volMsg, setVolMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const selected: string[] = Array.from<string>(sel).slice(0, set.dataforseoMaxKeywords);
  const askVolumes = async () => {
    setVolMsg(null);
    setVolBusy(true);
    try {
      setConfirm(await estimateVolumes(m.website.id, selected));
    } catch (e) {
      setVolMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setVolBusy(false);
    }
  };
  const confirmVolumes = async () => {
    if (!confirm) return;
    setVolBusy(true);
    try {
      const v = await runVolumes(m.website.id, selected, confirm.estimate);
      m.patchServer({ volumes: v });
      const run = v.runs[v.runs.length - 1];
      setVolMsg({ ok: true, text: `Fetched volumes for ${run?.keywords ?? selected.length} keywords${run?.cost !== null && run?.cost !== undefined ? `; DataForSEO charged $${run.cost.toFixed(4)}` : ''}.` });
      setSel(new Set());
    } catch (e) {
      setVolMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setConfirm(null);
      setVolBusy(false);
    }
  };
  const thirdPartySeason = useMemo(() => {
    const items = Object.values<VolumeItem>(volumes?.items || {}).filter(v => v.monthly.length >= 12);
    if (!items.length) return null;
    const byMonth = new Map<number, number>();
    for (const v of items) for (const [ym, n] of v.monthly) byMonth.set(+ym.slice(5, 7), (byMonth.get(+ym.slice(5, 7)) || 0) + n);
    const vals = Array.from(byMonth.values());
    const mean = vals.reduce((s, x) => s + x, 0) / vals.length;
    return { n: items.length, items: MONTHS.map((l, i) => ({ label: l, value: byMonth.has(i + 1) && mean > 0 ? byMonth.get(i + 1)! / mean : null })) };
  }, [volumes]);

  const toggle = (t: string) => setSel(s => {
    const n = new Set(s);
    if (n.has(t)) n.delete(t);
    else if (n.size < set.dataforseoMaxKeywords) n.add(t);
    return n;
  });
  const selectVisible = () => setSel(new Set(rows.slice(0, set.dataforseoMaxKeywords).map(r => r.text)));
  const pct = job && job.total ? Math.round((job.done / job.total) * 100) : 0;
  const dfsOn = m.settings?.dataforseo.configured || !!m.server?.fake;

  return (
    <div className="space-y-5">
      <Section icon={Lightbulb} title="Question and keyword expansion" subtitle="Seeds go through autocomplete (plain, question words and a-z) and, with a SERP provider, People also ask and related searches. Results are cached and saved for everyone on this project.">
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="block text-[11px] font-bold text-slate-600" htmlFor="mk-seeds">
              Seed terms (one per line, up to {set.maxSeeds})
            </label>
            <textarea id="mk-seeds" value={seedText} onChange={e => setSeedText(e.target.value)} rows={6} placeholder={'e.g.\nball valves\nvalve repair'} className={`${inputCls} w-full font-mono`} disabled={!m.canRun} />
            <p className="text-[11px] text-slate-500">
              {suggested.length
                ? 'Suggested from the business profile (offerings, key topics) and your largest non-brand topics.'
                : 'No suggestions yet: add offerings or key topics to the business profile, or type your own seeds.'}
              {allSeeds.length > set.maxSeeds ? ` Only the first ${set.maxSeeds} are used.` : ''}
            </p>
          </div>
          <div className="space-y-2 text-xs">
            <div className="flex flex-wrap gap-3">
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <input type="checkbox" checked={questions} onChange={e => setQuestions(e.target.checked)} className="accent-[#101ec5]" /> Question words (15)
              </label>
              <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                <input type="checkbox" checked={az} onChange={e => setAz(e.target.checked)} className="accent-[#101ec5]" /> a to z (26)
              </label>
              <label className={`inline-flex items-center gap-1.5 font-semibold ${prov.serpReady ? 'text-slate-700' : 'text-slate-400'}`} title={prov.serpReady ? '' : 'Needs a live SERP provider in Settings, Rank Tracking'}>
                <input type="checkbox" checked={serp && prov.serpReady} disabled={!prov.serpReady} onChange={e => setSerp(e.target.checked)} className="accent-[#101ec5]" /> People also ask + related
              </label>
            </div>
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1 text-[11px] text-slate-600">
              {!seeds.length ? (
                <div>
                  <strong className="text-slate-800">Before you run:</strong> add at least one seed term.
                </div>
              ) : (
              <div>
                <strong className="text-slate-800">Before you run:</strong> {fmtN(acRequests)} autocomplete requests{seeds.length * perSeed > acRequests ? ` (capped from ${fmtN(seeds.length * perSeed)})` : ''}
                {serpRequests ? ` and ${serpRequests} SERP requests` : ''}. Cached answers cost nothing.
              </div>
              )}
              <div>
                Autocomplete: {prov.autocomplete === 'serper' ? `Serper (about 1 credit per request, up to ${fmtN(acRequests)} credits)` : `Google suggest (free, about 1 request per second${acRequests ? `, so up to ${Math.max(1, Math.ceil(seconds / 60))} min` : ''})`}.
              </div>
              <div>{prov.serpReady ? `SERP: ${prov.serp} (about 1 credit per seed at 10 results, up to ${serpRequests}).` : 'People also ask needs a live SERP provider (Settings, Rank Tracking). Autocomplete works without it.'}</div>
            </div>
            {m.canRun ? (
              <div className="flex flex-wrap gap-2">
                {!running ? (
                  <button type="button" onClick={start} disabled={!seeds.length} className={btnPrimary}>
                    <Play className="w-3.5 h-3.5" /> Run expansion
                  </button>
                ) : (
                  <button type="button" onClick={cancel} className={btnGhost}>
                    <Square className="w-3.5 h-3.5" /> Stop
                  </button>
                )}
                {!running && job?.status === 'running' && (
                  <button type="button" onClick={loop} className={btnGhost}>
                    <Play className="w-3.5 h-3.5" /> Continue last run
                  </button>
                )}
                {m.server?.ideas && !running && (
                  <button type="button" onClick={clear} className={btnGhost}>
                    <Trash2 className="w-3.5 h-3.5" /> Clear ideas
                  </button>
                )}
              </div>
            ) : (
              <Note>Your access level can view ideas but not run lookups.</Note>
            )}
            {job && (job.status === 'running' || running) && (
              <div className="space-y-1" aria-live="polite">
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-[#101ec5] transition-all" style={{ width: `${pct}%` }} />
                </div>
                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  {running && <Loader2 className="w-3 h-3 animate-spin" />} {fmtN(job.done)} of {fmtN(job.total)} requests ({pct}%)
                </div>
              </div>
            )}
            {job && job.status !== 'running' && job.errors.length > 0 && <Note tone="warn">{job.errors.slice(-3).join(' ')}</Note>}
            {err && <Note tone="error">{err}</Note>}
          </div>
        </div>
      </Section>

      <Section
        icon={Lightbulb}
        title="Ideas"
        badge={<SourceBadge kind="third_party" text={`Third party: ${prov.autocomplete === 'serper' ? 'Serper' : 'Google'} autocomplete${prov.serpReady ? `, ${prov.serp}` : ''}`} />}
        subtitle={
          m.server?.ideas
            ? `${fmtN(m.ideas.length)} ideas: ${fmtN(counts.ranking)} already ranking, ${fmtN(counts.new)} new${m.competitorData ? `, ${fmtN(counts.competitor)} covered by competitors` : ''}. Last run ${fmtDateTime(m.server.ideas.runAt)} (${fmtN(m.server.ideas.requests)} requests, ${fmtN(m.server.ideas.cached)} cached).`
            : `${fmtN(m.ideas.length)} question queries from Search Console so far. Run the expansion to add autocomplete and People also ask ideas.`
        }
        right={<CsvButton onClick={exportCsv} disabled={!rows.length} />}
      >
        {!m.competitorData && <p className="text-[11px] text-slate-500">"Competitor covers" appears once the Competitor analysis module has data for this website.</p>}
        <div className="flex flex-wrap gap-2 items-center">
          <input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Filter ideas" className={`${inputCls} w-full sm:w-52`} aria-label="Filter ideas" />
          <Select label="Status" value={status} onChange={setStatus} options={[{ id: 'all', label: 'All' }, { id: 'new', label: 'New' }, { id: 'ranking', label: 'Already ranking' }, ...(m.competitorData ? [{ id: 'competitor', label: 'Competitor covers' }] : [])]} />
          <Select label="Source" value={source} onChange={setSource} options={[{ id: 'all', label: 'All' }, ...Object.entries(SOURCE_LABEL).map(([id, label]) => ({ id, label }))]} />
          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600">
            <input type="checkbox" checked={onlyQ} onChange={e => setOnlyQ(e.target.checked)} className="accent-[#101ec5]" /> Questions only
          </label>
          <span className="text-[11px] text-slate-500">{fmtN(rows.length)} shown</span>
        </div>
        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="w-full text-xs min-w-[820px]">
            <thead className="bg-slate-50 border-y border-slate-200">
              <tr>
                {dfsOn && m.canRun && <th className="px-2 py-2 w-6" aria-label="Select" />}
                <SortTh k="text" sort={sort} onSort={setSort} align="left">
                  Idea
                </SortTh>
                <SortTh k="status" sort={sort} onSort={setSort} align="left">
                  Status
                </SortTh>
                <SortTh k="topic" sort={sort} onSort={setSort} align="left">
                  Topic
                </SortTh>
                <SortTh k="impr" sort={sort} onSort={setSort} title="Search Console impressions in the current window (Measured)">
                  Impr.
                </SortTh>
                <SortTh k="pos" sort={sort} onSort={setSort} title="Search Console average position (Measured)">
                  Pos
                </SortTh>
                <SortTh k="volume" sort={sort} onSort={setSort} title="Google Ads monthly searches (Third party: DataForSEO)">
                  Volume
                </SortTh>
                <th className="px-2.5 py-2 text-[10px] uppercase font-bold text-slate-500 tracking-wider text-right">12 months</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, limit).map(i => {
                const v = vol(i.text);
                return (
                  <tr key={i.text} className="hover:bg-slate-50/70">
                    {dfsOn && m.canRun && (
                      <td className="px-2 py-1.5">
                        <input type="checkbox" checked={sel.has(i.text)} onChange={() => toggle(i.text)} aria-label={`Select ${i.text}`} className="accent-[#101ec5]" />
                      </td>
                    )}
                    <td className="px-2.5 py-1.5 max-w-[320px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium text-slate-900 break-words">{i.text}</span>
                        <IntentBadge intent={i.intent.intent} title={`Rule: ${i.intent.rule}`} />
                        {i.tracked && <Pill className="bg-slate-100 border-slate-300 text-slate-700">Tracked</Pill>}
                      </div>
                      <div className="text-[10px] text-slate-400 mt-0.5">{i.sources.map(s => SOURCE_LABEL[s] || s).join(', ')}{i.seeds.length ? ` · seed: ${i.seeds.join(', ')}` : ''}</div>
                    </td>
                    <td className="px-2.5 py-1.5">
                      <Pill className={STATUS_CLS[i.status]} title={i.status === 'competitor' ? i.competitorDomains.join(', ') : undefined}>
                        {STATUS_LABEL[i.status]}
                      </Pill>
                    </td>
                    <td className="px-2.5 py-1.5 text-slate-600">{i.topicLabel || 'n/a'}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{i.gsc ? fmtN(i.gsc.impressions) : 'n/a'}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{i.gsc ? fmtN(i.gsc.position, 1) : 'n/a'}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{v ? fmtN(v.volume) : 'n/a'}</td>
                    <td className="px-2.5 py-1.5 text-right">{v && v.monthly.length > 1 ? <Sparkline values={v.monthly.map(x => x[1])} title={`${i.text}: ${v.monthly.map(x => `${x[0]} ${x[1]}`).join(', ')}`} /> : <span className="text-slate-400">n/a</span>}</td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                    {m.ideas.length ? 'No ideas match these filters.' : 'No ideas yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > limit && (
          <button type="button" onClick={() => setLimit(l => l + PAGE)} className={btnGhost}>
            Show {Math.min(PAGE, rows.length - limit)} more
          </button>
        )}
      </Section>

      <Section icon={BarChart3} title="Search volume and 12-month trend" badge={<SourceBadge kind="third_party" text="Third party: DataForSEO (Google Ads)" />} subtitle="Optional and paid. Google Ads volumes are rounded monthly averages for the country in settings; they are kept apart from your measured Search Console data.">
        {!dfsOn ? (
          <Note>
            Add a DataForSEO login and API password in the{' '}
            <button type="button" onClick={onOpenSettings} className="font-bold underline underline-offset-2">
              Market settings
            </button>{' '}
            to fetch volumes. Without it, Search Console impressions are your demand measure (a lower bound for the queries you already appear for).
          </Note>
        ) : (
          <>
            {m.canRun && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={selectVisible} className={btnGhost} disabled={!rows.length}>
                  Select top {Math.min(rows.length, set.dataforseoMaxKeywords)} shown
                </button>
                <button type="button" onClick={askVolumes} disabled={!selected.length || volBusy} className={btnPrimary}>
                  {volBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />} Get volumes for {selected.length}
                </button>
                {sel.size > 0 && (
                  <button type="button" onClick={() => setSel(new Set())} className={btnGhost}>
                    Clear selection
                  </button>
                )}
                <span className="text-[11px] text-slate-500">Up to {set.dataforseoMaxKeywords} per run.</span>
              </div>
            )}
            {confirm && (
              <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-950 space-y-2" role="alertdialog" aria-label="Confirm cost">
                <div>
                  Send <strong>{fmtN(confirm.keywords)}</strong> keywords to DataForSEO? Estimated cost <strong>${confirm.estimate.toFixed(3)}</strong> ({Math.ceil(confirm.keywords / 1000)} request of up to 1,000 keywords at the list price for live Google Ads volumes; your plan may differ). The actual charge is shown afterwards.
                </div>
                <div className="flex gap-2">
                  <button type="button" onClick={confirmVolumes} disabled={volBusy} className={btnPrimary}>
                    {volBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Confirm and fetch
                  </button>
                  <button type="button" onClick={() => setConfirm(null)} className={btnGhost}>
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {volMsg && <Note tone={volMsg.ok ? 'info' : 'error'}>{volMsg.text}</Note>}
            {volumes && (
              <p className="text-[11px] text-slate-500">
                {fmtN(Object.keys(volumes.items).length)} keywords with volumes, last updated {fmtDateTime(volumes.updatedAt)}. Spent so far: ${volumes.runs.reduce((s, r) => s + (r.cost || 0), 0).toFixed(4)} over {volumes.runs.length} run{volumes.runs.length === 1 ? '' : 's'}.
              </p>
            )}
            {thirdPartySeason ? (
              <div className="space-y-1">
                <div className="text-[11px] font-bold text-slate-600">Seasonality from Google Ads volumes ({thirdPartySeason.n} keywords, last 12 months; 1.00 = average month)</div>
                <IndexBars items={thirdPartySeason.items} ariaLabel="Seasonality index from DataForSEO Google Ads monthly volumes" />
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">Fetch volumes to see a 12-month seasonality from Google Ads data next to your own.</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
};
