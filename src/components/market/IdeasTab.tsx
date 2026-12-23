import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, ExternalLink, Lightbulb, Loader2, Play, Square, Trash2 } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { buildSeeds, normalizeQuery, toCsv, type IdeaRow } from '../../services/marketEngine';
import { cancelExpansion, clearIdeas, estimateVolumes, lookupVolumes, runVolumes, startExpansion, stepExpansion } from '../../services/marketApi';
import { errorMessage } from '../../services/api';
import type { ExpandJobPublic, IdeaMeta, KwVolRow, VolumeItem } from '../../types/market';
import { IndexBars, Sparkline } from './charts';
import { CsvButton, IntentBadge, Note, Pill, Section, Select, SortTh, SourceBadge, btnGhost, btnPrimary, downloadCsv, fmtDateTime, fmtN, inputCls, sortRows, type SortState } from './ui';
import { MONTHS } from '../../services/marketEngine';
import { fmtBidRange, fmtComp } from './VolumeTab';
import { TrackKeyword, useKeywordTracker } from '../integrations/TrackKeyword';

const SOURCE_LABEL: Record<string, string> = {
  autocomplete: 'Autocomplete',
  autocomplete_az: 'Autocomplete a-z',
  autocomplete_question: 'Autocomplete question',
  paa: 'People also ask',
  related: 'Related searches',
  gsc_question: 'Search Console',
  youtube: 'YouTube autocomplete',
  bing: 'Bing autocomplete',
  duckduckgo: 'DuckDuckGo autocomplete',
  amazon: 'Amazon autocomplete',
  stackexchange: 'Stack Exchange'
};
const SOURCE_SHORT: Record<string, string> = {
  autocomplete: 'Google',
  autocomplete_az: 'Google a-z',
  autocomplete_question: 'Google question',
  paa: 'People also ask',
  related: 'Related',
  gsc_question: 'Search Console',
  youtube: 'YouTube',
  bing: 'Bing',
  duckduckgo: 'DuckDuckGo',
  amazon: 'Amazon',
  stackexchange: 'Stack Exchange'
};
const EXTRA_SOURCES = ['youtube', 'bing', 'duckduckgo', 'amazon'] as const;
const EXTRA_NAME: Record<string, string> = { youtube: 'YouTube', bing: 'Bing', duckduckgo: 'DuckDuckGo', amazon: 'Amazon' };
const STATUS_LABEL: Record<string, string> = { ranking: 'Already ranking', new: 'New', competitor: 'Competitor covers' };
const STATUS_CLS: Record<string, string> = { ranking: 'bg-emerald-50 border-emerald-200 text-emerald-800', new: 'bg-[#101ec5]/10 border-[#101ec5]/30 text-[#101ec5]', competitor: 'bg-rose-50 border-rose-200 text-rose-800' };
const PAGE = 100;
type Key = 'text' | 'status' | 'impr' | 'pos' | 'volume' | 'topic' | 'comp';

export const IdeasTab: React.FC<{ m: MarketCtx; onOpenSettings: () => void }> = ({ m, onOpenSettings }) => {
  const set = m.settings!;
  const prov = m.server!.providers;
  const volumes = m.server?.volumes || null;
  const ext = m.external;
  const tracker = useKeywordTracker(m.website, { country: set.country, language: set.language, tag: 'market-idea', external: ext });
  const integ = m.integrations;
  const kwItems = m.kwvol?.items || {};
  const extSeeds = m.server?.target?.keywords || [];
  const suggested = useMemo(
    () => (ext ? extSeeds.slice(0, set.maxSeeds) : buildSeeds(m.website.business, m.analysis?.topics || [], set.maxSeeds)),
    [ext, extSeeds.join('|'), m.website.business, m.analysis?.topics, set.maxSeeds] // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Extra autocomplete sources switched on in Settings > Integrations, and Stack Exchange.
  const availSources = EXTRA_SOURCES.filter(x => integ?.autocomplete.enabled && integ.autocomplete.sources[x]);
  const [extra, setExtra] = useState<string[]>(() => availSources.filter(x => x !== 'amazon'));
  useEffect(() => setExtra(availSources.filter(x => x !== 'amazon')), [availSources.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [se, setSe] = useState(true);
  const seOn = se && !!integ?.stackexchange;
  const usedExtra = extra.filter(x => availSources.includes(x as (typeof EXTRA_SOURCES)[number]));
  const metaBy = useMemo(() => {
    const mp = new Map<string, IdeaMeta>();
    for (const i of m.server?.ideas?.ideas || []) if (i.meta) mp.set(normalizeQuery(i.text), i.meta);
    return mp;
  }, [m.server?.ideas]);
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
  const perSeed = 1 + (questions ? 15 : 0) + (az ? 26 : 0) + usedExtra.length * (1 + (questions ? 5 : 0));
  const acRequests = Math.min(set.maxSuggestRequests, seeds.length * perSeed);
  const seRequests = seOn ? Math.min(5, seeds.length) : 0;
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
      const j = await startExpansion(m.website.id, { seeds, az, questions, serp: serp && prov.serpReady, sources: usedExtra, stackexchange: seOn });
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
  const kv = (t: string): KwVolRow | null => kwItems[t] || null;
  const volOf = (t: string): number | null => kv(t)?.volume ?? vol(t)?.volume ?? null;
  const COMP: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 };
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = m.ideas.filter(i => (status === 'all' || i.status === status) && (source === 'all' || i.sources.includes(source)) && (!onlyQ || i.isQuestion) && (!needle || i.text.includes(needle)));
    const get = (i: IdeaRow) => (sort.key === 'text' ? i.text : sort.key === 'status' ? i.status : sort.key === 'impr' ? i.gsc?.impressions ?? null : sort.key === 'pos' ? i.gsc?.position ?? null : sort.key === 'topic' ? i.topicLabel : sort.key === 'comp' ? COMP[kv(i.text)?.competition || ''] ?? null : volOf(i.text));
    return sortRows(list, get, sort.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m.ideas, q, status, source, onlyQ, sort, volumes, m.kwvol]);
  const counts = useMemo(() => ({ ranking: m.ideas.filter(i => i.status === 'ranking').length, new: m.ideas.filter(i => i.status === 'new').length, competitor: m.ideas.filter(i => i.status === 'competitor').length }), [m.ideas]);

  const exportCsv = () =>
    downloadCsv(
      `${m.website.domain}-market-ideas.csv`,
      toCsv(
        ['idea', 'status', 'question', 'intent', 'sources', 'seeds', 'topic', 'gsc_impressions', 'gsc_clicks', 'gsc_position', 'tracked', 'competitor_domains', 'dataforseo_volume', 'dataforseo_cpc', 'dataforseo_competition', 'volume', 'competition', 'low_bid', 'high_bid', 'volume_source', 'link'],
        rows.map(i => {
          const v = vol(i.text);
          const k = kv(i.text);
          return [i.text, ext ? null : STATUS_LABEL[i.status], i.isQuestion ? 'yes' : 'no', i.intent.intent, i.sources.map(s => SOURCE_LABEL[s] || s).join('; '), i.seeds.join('; '), i.topicLabel, i.gsc?.impressions ?? null, i.gsc?.clicks ?? null, i.gsc?.position === null || i.gsc?.position === undefined ? null : +i.gsc.position.toFixed(1), tracker.has(i.text) ? 'yes' : 'no', i.competitorDomains.join('; '), v?.volume ?? null, v?.cpc ?? null, v?.competition ?? null, k?.volume ?? null, k?.competition ?? null, k?.lowBid ?? null, k?.highBid ?? null, k ? m.kwvol?.label || null : null, metaBy.get(i.text)?.link ?? null];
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

  const dfsOn = m.settings?.dataforseo.configured || !!m.server?.fake;
  // ---- Free volumes from Google Ads or Bing (Settings > Integrations) ----
  const intVol = !!integ && integ.volumeSource !== 'none';
  const maxPick = intVol ? 200 : set.dataforseoMaxKeywords;
  const [ivBusy, setIvBusy] = useState(false);
  const [ivMsg, setIvMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const lookup = async () => {
    const list = (sel.size ? Array.from(sel) : rows.map(r => r.text)).filter(t => !kv(t)).slice(0, 200);
    if (!list.length) {
      setIvMsg({ ok: true, text: 'All of these already have volumes.' });
      return;
    }
    setIvBusy(true);
    setIvMsg(null);
    try {
      const r = await lookupVolumes(m.website.id, list, p => m.patchServer({ kwvol: p.kwvol }));
      m.patchServer({ kwvol: r.kwvol });
      setIvMsg(r.error ? { ok: false, text: r.error + (r.hint ? ` ${r.hint}` : '') } : { ok: true, text: `Looked up ${list.length} keywords (${r.label}).${r.fallbackFrom ? ` Google Ads did not answer (${r.fallbackReason}), so Bing was used.` : ''}${r.pending.length ? ` ${r.pending.length} still pending: run again.` : ''}` });
      setSel(new Set());
    } catch (e) {
      setIvMsg({ ok: false, text: errorMessage(e, 'Could not look up volumes.') });
    } finally {
      setIvBusy(false);
    }
  };
  const pickable = (dfsOn || intVol) && m.canRun;

  const toggle = (t: string) => setSel(s => {
    const n = new Set(s);
    if (n.has(t)) n.delete(t);
    else if (n.size < maxPick) n.add(t);
    return n;
  });
  const selectVisible = () => setSel(new Set(rows.slice(0, set.dataforseoMaxKeywords).map(r => r.text)));
  const pct = job && job.total ? Math.round((job.done / job.total) * 100) : 0;

  return (
    <div className="space-y-5">
      <Section icon={Lightbulb} title="Question and keyword expansion" subtitle={`Seeds go through autocomplete (plain, question words and a-z), the extra autocomplete sources and Stack Exchange you tick and, with a SERP provider, People also ask and related searches. Results are cached and saved for everyone ${ext ? 'who can open this research website' : 'on this project'}.`}>
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="block text-xs font-bold text-slate-600" htmlFor="mk-seeds">
              Seed terms (one per line, up to {set.maxSeeds})
            </label>
            <textarea id="mk-seeds" value={seedText} onChange={e => setSeedText(e.target.value)} rows={6} placeholder={'e.g.\nball valves\nvalve repair'} className={`${inputCls} w-full font-mono`} disabled={!m.canRun} />
            <p className="text-xs text-slate-500">
              {ext
                ? suggested.length
                  ? 'The seed keywords saved for this research website (Seeds tab).'
                  : 'No seeds saved yet: add them in the Seeds tab, or type your own here.'
                : suggested.length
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
            <fieldset className="space-y-1.5">
              <legend className="text-xs font-bold text-slate-600">More free sources</legend>
              <div className="flex flex-wrap gap-1.5">
                {EXTRA_SOURCES.map(x => {
                  const avail = availSources.includes(x);
                  const on = avail && extra.includes(x);
                  return (
                    <button
                      key={x}
                      type="button"
                      disabled={!avail}
                      aria-pressed={on}
                      onClick={() => setExtra(l => (l.includes(x) ? l.filter(y => y !== x) : [...l, x]))}
                      title={avail ? `${EXTRA_NAME[x]} autocomplete: 1 request per seed${questions ? ' plus 5 question words' : ''}` : 'Switched off in Settings > Integrations'}
                      className={`px-2 py-1 rounded-xl border text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${on ? 'bg-[#101ec5] border-[#101ec5] text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                    >
                      {EXTRA_NAME[x]}
                    </button>
                  );
                })}
                <button
                  type="button"
                  disabled={!integ?.stackexchange}
                  aria-pressed={seOn}
                  onClick={() => setSe(v => !v)}
                  title={integ?.stackexchange ? `Questions from ${set.seSite || 'stackoverflow'} for the first 5 seeds` : 'Switched off in Settings > Integrations'}
                  className={`px-2 py-1 rounded-xl border text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed ${seOn ? 'bg-[#101ec5] border-[#101ec5] text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
                >
                  Stack Exchange{integ?.stackexchange ? ` (${set.seSite || 'stackoverflow'})` : ''}
                </button>
              </div>
              {!integ?.available && <p className="text-xs text-slate-500">The integrations library is not installed, so only Google autocomplete is used.</p>}
            </fieldset>
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1 text-xs text-slate-600">
              {!seeds.length ? (
                <div>
                  <strong className="text-slate-800">Before you run:</strong> add at least one seed term.
                </div>
              ) : (
              <div>
                <strong className="text-slate-800">Before you run:</strong> {fmtN(acRequests)} autocomplete requests{seeds.length * perSeed > acRequests ? ` (capped from ${fmtN(seeds.length * perSeed)})` : ''}
                {serpRequests ? ` and ${serpRequests} SERP requests` : ''}
                {seRequests ? ` and ${seRequests} Stack Exchange searches` : ''}. Cached answers cost nothing.
              </div>
              )}
              <div>
                Autocomplete: {prov.autocomplete === 'serper' ? `Serper (about 1 credit per request, up to ${fmtN(acRequests)} credits)` : `Google suggest (free, about 1 request per second${acRequests ? `, so up to ${Math.max(1, Math.ceil(seconds / 60))} min` : ''})`}
                {usedExtra.length ? `, plus ${usedExtra.map(x => EXTRA_NAME[x]).join(', ')} (free)` : ''}.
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
                <div className="text-xs text-slate-500 flex items-center gap-1.5">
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
        badge={
          <SourceBadge
            kind="third_party"
            text={`Third party: autocomplete${job?.seSite ? ', Stack Exchange' : ''}${prov.serpReady ? `, ${prov.serp}` : ''}`}
            title={`Autocomplete from ${[prov.autocomplete === 'serper' ? 'Serper' : 'Google', ...(job?.sources || []).filter(x => x !== 'google').map(x => EXTRA_NAME[x] || x)].join(', ')}${job?.seSite ? `; questions from Stack Exchange (${job.seSite})` : ''}. Each idea shows its sources.`}
          />
        }
        subtitle={
          m.server?.ideas
            ? ext
              ? `${fmtN(m.ideas.length)} ideas, ${fmtN(m.ideas.filter(i => i.isQuestion).length)} of them questions. Last run ${fmtDateTime(m.server.ideas.runAt)} (${fmtN(m.server.ideas.requests)} requests, ${fmtN(m.server.ideas.cached)} cached).`
              : `${fmtN(m.ideas.length)} ideas: ${fmtN(counts.ranking)} already ranking, ${fmtN(counts.new)} new${m.competitorData ? `, ${fmtN(counts.competitor)} covered by competitors` : ''}. Last run ${fmtDateTime(m.server.ideas.runAt)} (${fmtN(m.server.ideas.requests)} requests, ${fmtN(m.server.ideas.cached)} cached).`
            : ext
              ? 'No ideas yet. Run the expansion above to collect questions and keywords around the seeds.'
              : `${fmtN(m.ideas.length)} question queries from Search Console so far. Run the expansion to add autocomplete and People also ask ideas.`
        }
        right={<CsvButton onClick={exportCsv} disabled={!rows.length} />}
      >
        {!ext && !m.competitorData && <p className="text-xs text-slate-500">"Competitor covers" appears once the Competitor analysis module has data for this website.</p>}
        <div className="flex flex-wrap gap-2 items-center">
          <input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Filter ideas" className={`${inputCls} w-full sm:w-52`} aria-label="Filter ideas" />
          {!ext && <Select label="Status" value={status} onChange={setStatus} options={[{ id: 'all', label: 'All' }, { id: 'new', label: 'New' }, { id: 'ranking', label: 'Already ranking' }, ...(m.competitorData ? [{ id: 'competitor', label: 'Competitor covers' }] : [])]} />}
          <Select label="Source" value={source} onChange={setSource} options={[{ id: 'all', label: 'All' }, ...Object.entries(SOURCE_LABEL).map(([id, label]) => ({ id, label }))]} />
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={onlyQ} onChange={e => setOnlyQ(e.target.checked)} className="accent-[#101ec5]" /> Questions only
          </label>
          <span className="text-xs text-slate-500">{fmtN(rows.length)} shown</span>
        </div>
        {intVol && m.canRun && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={lookup} disabled={ivBusy || !rows.length} className={btnPrimary} title={`Free: ${integ?.volumeLabel}`}>
              {ivBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />}{' '}
              {sel.size ? `Get volumes for ${sel.size} selected` : `Get volumes for the first ${Math.min(200, rows.length)} shown`}
            </button>
            <SourceBadge kind="third_party" text={integ?.volumeLabel || 'n/a'} />
            {sel.size > 0 && (
              <button type="button" onClick={() => setSel(new Set())} className={btnGhost}>
                Clear selection
              </button>
            )}
          </div>
        )}
        {ivMsg && <Note tone={ivMsg.ok ? 'info' : 'warn'}>{ivMsg.text}</Note>}
        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="w-full text-xs min-w-[820px]">
            <thead className="bg-slate-50 border-y border-slate-200">
              <tr>
                {pickable && <th className="px-2 py-2 w-6" aria-label="Select" />}
                <SortTh k="text" sort={sort} onSort={setSort} align="left">
                  Idea
                </SortTh>
                {!ext && (
                  <SortTh k="status" sort={sort} onSort={setSort} align="left">
                    Status
                  </SortTh>
                )}
                {!ext && (
                  <SortTh k="topic" sort={sort} onSort={setSort} align="left">
                    Topic
                  </SortTh>
                )}
                {!ext && (
                  <SortTh k="impr" sort={sort} onSort={setSort} title="Search Console impressions in the current window (Measured)">
                    Impr.
                  </SortTh>
                )}
                {!ext && (
                  <SortTh k="pos" sort={sort} onSort={setSort} title="Search Console average position (Measured)">
                    Pos
                  </SortTh>
                )}
                <SortTh k="volume" sort={sort} onSort={setSort} title={`Monthly searches: ${m.kwvol?.label || integ?.volumeLabel || 'Google Ads or Bing'}${dfsOn ? ', else DataForSEO' : ''}`}>
                  Volume
                </SortTh>
                <th className="px-2.5 py-2 text-xs uppercase font-bold text-slate-500 tracking-wider text-right">12 months</th>
                <SortTh k="comp" sort={sort} onSort={setSort} title="Google Ads competition for search ads">
                  Competition
                </SortTh>
                <th className="px-2.5 py-2 text-xs uppercase font-bold text-slate-500 tracking-wider text-right" title="Google Ads top-of-page bid range">
                  Bid range
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, limit).map(i => {
                const v = vol(i.text);
                const k = kv(i.text);
                const meta = metaBy.get(i.text);
                const months: [string, number][] = k ? k.monthly.slice(-12).map(x => [x[0], x[1] ?? 0]) : v ? v.monthly : [];
                const volume = k?.volume ?? v?.volume ?? null;
                return (
                  <tr key={i.text} className="hover:bg-slate-50/70">
                    {pickable && (
                      <td className="px-2 py-1.5">
                        <input type="checkbox" checked={sel.has(i.text)} onChange={() => toggle(i.text)} aria-label={`Select ${i.text}`} className="accent-[#101ec5]" />
                      </td>
                    )}
                    <td className="px-2.5 py-1.5 min-w-[200px] sm:min-w-[240px] max-w-[340px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {meta?.link ? (
                          <a href={meta.link} target="_blank" rel="noopener noreferrer" className="font-medium text-slate-900 break-words hover:text-[#101ec5]">
                            {i.text} <ExternalLink className="w-3 h-3 inline-block align-[-1px]" />
                          </a>
                        ) : (
                          <span className="font-medium text-slate-900 break-words">{i.text}</span>
                        )}
                        <IntentBadge intent={i.intent.intent} title={`Rule: ${i.intent.rule}`} />
                        <TrackKeyword t={tracker} keyword={i.text} intent={i.intent.intent} />
                      </div>
                      <div className="flex flex-wrap items-center gap-1 mt-1">
                        {i.sources.map(s => (
                          <Pill key={s} className={s === 'stackexchange' ? 'bg-amber-50 border-amber-200 text-amber-900' : s === 'gsc_question' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-white border-slate-200 text-slate-600'} title={SOURCE_LABEL[s] || s}>
                            {SOURCE_SHORT[s] || s}
                          </Pill>
                        ))}
                        {meta && (
                          <span className="text-xs text-slate-500">
                            {meta.site}: score {fmtN(meta.score)}, {fmtN(meta.answers)} answers, {fmtN(meta.views)} views
                          </span>
                        )}
                        {i.seeds.length > 0 && <span className="text-xs text-slate-500">seed: {i.seeds.join(', ')}</span>}
                      </div>
                    </td>
                    {!ext && (
                      <td className="px-2.5 py-1.5">
                        <Pill className={STATUS_CLS[i.status]} title={i.status === 'competitor' ? i.competitorDomains.join(', ') : undefined}>
                          {STATUS_LABEL[i.status]}
                        </Pill>
                      </td>
                    )}
                    {!ext && <td className="px-2.5 py-1.5 text-slate-600">{i.topicLabel || 'n/a'}</td>}
                    {!ext && <td className="px-2.5 py-1.5 text-right font-mono">{i.gsc ? fmtN(i.gsc.impressions) : 'n/a'}</td>}
                    {!ext && <td className="px-2.5 py-1.5 text-right font-mono">{i.gsc ? fmtN(i.gsc.position, 1) : 'n/a'}</td>}
                    <td className="px-2.5 py-1.5 text-right font-mono" title={k ? m.kwvol?.label : v ? 'Third party: DataForSEO (Google Ads)' : undefined}>
                      {volume !== null ? fmtN(volume) : 'n/a'}
                    </td>
                    <td className="px-2.5 py-1.5 text-right">{months.length > 1 ? <Sparkline values={months.map(x => x[1])} title={`${i.text}: ${months.map(x => `${x[0]} ${x[1]}`).join(', ')}`} /> : <span className="text-slate-400">n/a</span>}</td>
                    <td className="px-2.5 py-1.5 text-right">{fmtComp(k ? k.competition : v?.competition)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono whitespace-nowrap">{fmtBidRange(k?.lowBid, k?.highBid)}</td>
                  </tr>
                );
              })}
              {!rows.length && (
                <tr>
                  <td colSpan={ext ? 6 : 10} className="px-3 py-6 text-center text-slate-500">
                    {m.ideas.length ? 'No ideas match these filters. Clear a filter to see more.' : 'No ideas yet. Run the expansion above to collect some.'}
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

      <Section icon={BarChart3} title={intVol ? 'Paid volumes (DataForSEO)' : 'Search volume and 12-month trend'} badge={<SourceBadge kind="third_party" text="Third party: DataForSEO (Google Ads)" />} subtitle="Optional and paid. Google Ads volumes are rounded monthly averages for the country in settings; they are kept apart from your measured Search Console data.">
        {!dfsOn && intVol ? (
          <p className="text-xs text-slate-500">Not needed while {integ?.volumeSource === 'google_ads' ? 'Google Ads' : 'Bing'} is connected: use "Get volumes" above (free). DataForSEO can be added in the Market settings.</p>
        ) : !dfsOn ? (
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
                <span className="text-xs text-slate-500">Up to {set.dataforseoMaxKeywords} per run.</span>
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
              <p className="text-xs text-slate-500">
                {fmtN(Object.keys(volumes.items).length)} keywords with volumes, last updated {fmtDateTime(volumes.updatedAt)}. Spent so far: ${volumes.runs.reduce((s, r) => s + (r.cost || 0), 0).toFixed(4)} over {volumes.runs.length} run{volumes.runs.length === 1 ? '' : 's'}.
              </p>
            )}
            {thirdPartySeason ? (
              <div className="space-y-1">
                <div className="text-xs font-bold text-slate-600">Seasonality from Google Ads volumes ({thirdPartySeason.n} keywords, last 12 months; 1.00 = average month)</div>
                <IndexBars items={thirdPartySeason.items} ariaLabel="Seasonality index from DataForSEO Google Ads monthly volumes" />
              </div>
            ) : (
              <p className="text-xs text-slate-500">Fetch volumes to see a 12-month seasonality from Google Ads data next to your own.</p>
            )}
          </>
        )}
      </Section>
    </div>
  );
};
