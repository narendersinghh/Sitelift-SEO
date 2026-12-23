import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Pause, Play, RefreshCw, Swords, Square } from 'lucide-react';
import { Website } from '../../types';
import type { CmpOverview, CmpRunState } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Card, Notice, Pill, Spinner, WeightsBadge, btnGhost, btnPrimary, colorFor, when } from './ui';
import { IdeasTab } from './IdeasTab';
import { OverviewTab } from './OverviewTab';
import { KeywordsTab } from './KeywordsTab';
import { GapsTab } from './GapsTab';
import { HeadToHeadTab } from './HeadToHeadTab';
import { FeaturesTab } from './FeaturesTab';
import { ProfilesTab } from './ProfilesTab';
import { SetupTab } from './SetupTab';
import { MethodTab } from './MethodTab';

export type TabId = 'overview' | 'keywords' | 'gaps' | 'h2h' | 'features' | 'ideas' | 'profiles' | 'setup' | 'method';

/** What every tab receives. */
export interface TabProps {
  website: Website;
  data: CmpOverview;
  setData: React.Dispatch<React.SetStateAction<CmpOverview | null>>;
  reload: () => Promise<void>;
  color: (domain: string) => string;
  goTo: (t: TabId) => void;
  onRunStarted: (s: CmpRunState) => void;
}

/** Drives a run while the screen is open: one ~40 s batch after another, with back-off on errors. */
function useRunDriver(siteId: string, state: CmpRunState | undefined, canRun: boolean, onState: (s: CmpRunState) => void, onDone: (s: CmpRunState) => void) {
  const [paused, setPaused] = useState(false);
  const [stepError, setStepError] = useState('');
  const alive = useRef(true);
  const running = state?.status === 'running';
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    if (!running || paused) return;
    let stop = false;
    let fails = 0;
    const loop = async () => {
      while (!stop && alive.current) {
        try {
          const s = canRun ? await competitorsApi.step(siteId) : await competitorsApi.runState(siteId);
          if (stop || !alive.current) return;
          fails = 0;
          setStepError('');
          onState(s);
          if (s.status !== 'running') { onDone(s); return; }
          if (s.busy || !canRun) await new Promise(r => setTimeout(r, canRun ? 4000 : 10000));
        } catch (e) {
          fails++;
          setStepError(errorMessage(e));
          if (fails >= 3) { setPaused(true); return; }
          await new Promise(r => setTimeout(r, 3000 * fails));
        }
      }
    };
    loop();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, paused, siteId, canRun]);
  return { paused, setPaused, stepError };
}

export const CompetitorsView: React.FC<{ website: Website }> = ({ website }: { website: Website }) => {
  const [data, setData] = useState<CmpOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabId>('overview');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const d = await competitorsApi.overview(website.id);
      setData(d);
      setError('');
    } catch (e) {
      setError(errorMessage(e, 'Could not load the competitor analysis.'));
    } finally {
      setLoading(false);
    }
  }, [website.id]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    setTab('overview');
    reload();
  }, [reload]);

  // First visit without a run: open the setup.
  const initialised = useRef('');
  useEffect(() => {
    if (data && initialised.current !== website.id) {
      initialised.current = website.id;
      if (!data.analysis && data.state.status !== 'running') setTab(data.serp.live ? 'setup' : 'profiles');
    }
  }, [data, website.id]);

  const onState = useCallback((s: CmpRunState) => setData(d => (d ? { ...d, state: s } : d)), []);
  const onDone = useCallback((s: CmpRunState) => {
    reload();
    // A failed or stopped run says so in the run card.
    setNotice(s.status === 'done' ? { tone: 'ok', text: `The run finished.${s.failed ? ` ${s.failed} of ${s.total} searches failed.` : ''} The analysis below is up to date.` } : null);
  }, [reload]);
  const driver = useRunDriver(website.id, data?.state, !!data?.canRun, onState, onDone);

  const domains: string[] = useMemo(() => (data ? [data.siteDomain, ...data.settings.competitors.map(c => c.domain)] : []), [data]);
  const color = useCallback((d: string) => colorFor(d, domains, data?.siteDomain || ''), [domains, data?.siteDomain]);

  if (loading) {
    return <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-xs"><Spinner label="Loading competitor analysis..." /></div>;
  }
  if (error || !data) {
    return (
      <Card title="Competitor analysis">
        <Notice tone="error">{error || 'Could not load the competitor analysis.'}</Notice>
        <button type="button" className={`${btnGhost} mt-3`} onClick={() => { setLoading(true); reload(); }}><RefreshCw className="w-3.5 h-3.5" />Try again</button>
      </Card>
    );
  }

  const st = data.state;
  const ext = data.scope === 'external';
  const a = data.analysis;
  const running = st.status === 'running';
  const pct = st.total ? Math.round(((st.pos || 0) / st.total) * 100) : 0;
  const props: TabProps = { website, data, setData, reload, color, goTo: setTab, onRunStarted: s => { onState(s); driver.setPaused(false); setTab('overview'); } };

  const act = async (fn: () => Promise<CmpRunState>) => {
    setBusy(true);
    setNotice(null);
    try {
      const s = await fn();
      onState(s);
      driver.setPaused(false);
    } catch (e) {
      setNotice({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const tabs = [
    { id: 'overview' as const, label: 'Overview' },
    { id: 'keywords' as const, label: 'Keywords', count: a ? a.keywordsCounted : undefined },
    { id: 'gaps' as const, label: 'Gaps', count: a ? a.gapCount : undefined },
    { id: 'h2h' as const, label: 'Head to head' },
    { id: 'features' as const, label: 'SERP features' },
    { id: 'ideas' as const, label: 'Ideas', title: 'Keyword ideas' },
    { id: 'profiles' as const, label: 'Profiles' },
    { id: 'setup' as const, label: 'Setup and run' },
    { id: 'method' as const, label: 'Method and settings' }
  ];

  return (
    <div className="space-y-4 min-w-0">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-xl sm:text-2xl font-bold text-slate-900 flex flex-wrap items-center gap-2">
            <Swords className="w-5 h-5 text-[#101ec5] shrink-0" aria-hidden="true" />
            <span>Competitor analysis</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {data.siteDomain}
            {a ? <> · last run {when(a.run.finishedAt || a.run.startedAt)} · {a.run.market.country.toUpperCase()}, {a.run.market.language}, {a.run.market.device} · {a.run.providerLabel}</> : ' · no run yet'}
          </p>
          <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs text-slate-500">
            {ext && <Pill tone="yellow" title="Any website: no Search Console, no tracked keywords, no schedule">Research website</Pill>}
            <span>Weights:</span>
            <WeightsBadge w={a?.run.weights || data.weights} />
          </div>
        </div>
      </div>

      {!data.serp.live && (
        <Notice tone="warn">
          <div className="flex gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-bold">No live SERP provider ({data.serp.label})</div>
              <div>{data.serp.message}</div>
              <div className="mt-1">You can still compare competitor websites in <button type="button" className="underline font-semibold" onClick={() => setTab('profiles')}>Profiles</button>: homepage, tech, sitemap size, Core Web Vitals and authority.{a ? ' The last completed run stays available below.' : ''}</div>
            </div>
          </div>
        </Notice>
      )}

      {(running || st.status === 'failed' || st.status === 'cancelled') && st.id && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-heading font-bold text-slate-900">{running ? 'Run in progress' : st.status === 'failed' ? 'Run stopped' : 'Run cancelled'}</span>
            <Pill tone={running ? 'blue' : st.status === 'failed' ? 'red' : 'slate'}>{st.pos || 0} of {st.total || 0} keywords</Pill>
            {st.trigger === 'cron' && <Pill>Scheduled</Pill>}
            {running && !driver.paused && <Spinner />}
            <div className="flex flex-wrap gap-2 sm:ml-auto">
              {data.canRun && running && (driver.paused
                ? <button type="button" className={btnPrimary} onClick={() => driver.setPaused(false)}><Play className="w-3.5 h-3.5" />Continue here</button>
                : <button type="button" className={btnGhost} onClick={() => driver.setPaused(true)}><Pause className="w-3.5 h-3.5" />Pause here</button>)}
              {data.canRun && running && <button type="button" disabled={busy} className={btnGhost} onClick={() => act(() => competitorsApi.cancel(website.id))}><Square className="w-3.5 h-3.5" />Stop</button>}
              {data.canRun && !running && (st.pos || 0) < (st.total || 0) && data.serp.live && <button type="button" disabled={busy} className={btnPrimary} onClick={() => act(() => competitorsApi.resume(website.id))}><Play className="w-3.5 h-3.5" />Resume</button>}
            </div>
          </div>
          <div className="mt-3 h-2 bg-slate-100 rounded-full overflow-hidden" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Run progress">
            <div className="h-full bg-[#101ec5] transition-all" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-xs text-slate-500 mt-2 flex flex-wrap gap-x-4 gap-y-1">
            <span>{st.fetched || 0} searched live</span>
            <span>{st.cached || 0} from the 7-day cache</span>
            <span>{st.failed || 0} failed</span>
            <span>{st.credits || 0} credits used{st.estimate ? ` of about ${st.estimate.credits}` : ''}</span>
          </div>
          {running && st.phase === 'volumes' && <div className="text-xs text-slate-600 mt-1">Looking up search volumes first ({st.volumesPending ?? 'n/a'} left). No SERP credits are used in this step.</div>}
          {running && <div className="text-xs text-slate-500 mt-1">{!data.canRun ? 'Another user started this run. Progress updates every few seconds.' : ext ? 'Work runs in batches of about 40 seconds while this screen is open. Research websites do not use the scheduler: if you leave, the run waits and continues when this page is opened again.' : 'Work runs in batches of about 40 seconds while this screen is open. If you leave, the hourly server scheduler continues it.'}</div>}
          {st.message && <Notice tone={st.status === 'failed' ? 'error' : 'info'} className="mt-2">{st.message}</Notice>}
          {driver.stepError && <Notice tone="error" className="mt-2">Last batch failed: {driver.stepError}{driver.paused ? ' Paused after 3 tries.' : ' Retrying.'}</Notice>}
        </div>
      )}

      {notice && (
        <Notice tone={notice.tone} className="flex items-center gap-2">
          <span>{notice.text}</span>
          <button type="button" className="ml-auto underline font-semibold" onClick={() => setNotice(null)}>Dismiss</button>
        </Notice>
      )}

      <CapsuleTabs ariaLabel="Competitor analysis sections" tabs={tabs} value={tab} onChange={setTab} idBase="cmp" />

      <div role="tabpanel" id={`cmp-panel-${tab}`} aria-labelledby={`cmp-tab-${tab}`} className="min-w-0">
        {tab === 'overview' && <OverviewTab {...props} />}
        {tab === 'keywords' && <KeywordsTab {...props} />}
        {tab === 'gaps' && <GapsTab {...props} />}
        {tab === 'h2h' && <HeadToHeadTab {...props} />}
        {tab === 'features' && <FeaturesTab {...props} />}
        {tab === 'ideas' && <IdeasTab {...props} />}
        {tab === 'profiles' && <ProfilesTab {...props} />}
        {tab === 'setup' && <SetupTab {...props} />}
        {tab === 'method' && <MethodTab {...props} />}
      </div>
    </div>
  );
};
