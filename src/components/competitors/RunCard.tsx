import React, { useCallback, useEffect, useState } from 'react';
import { Calculator, Play } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpEstimate, CmpWeights } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { Modal } from '../ui/Modal';
import { Card, Notice, Pill, SourceBadge, Spinner, WeightsBadge, btnGhost, btnPrimary, num } from './ui';

/**
 * Step "Run" of the setup, for projects and research websites. Shows how many SERP calls the next run makes before
 * anything starts, then asks for confirmation with the credit estimate.
 */
export const RunCard: React.FC<TabProps & { step: number; beforeRun?: () => Promise<boolean>; blocked?: string }> = (props) => {
  const { data, website, onRunStarted, step, beforeRun, blocked } = props;
  const s = data.settings;
  const ext = data.scope === 'external';
  const can = data.canRun;
  const [est, setEst] = useState<{ estimate: CmpEstimate | null; weights?: CmpWeights; size: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [confirm, setConfirm] = useState<CmpEstimate | null>(null);
  const [weights, setWeights] = useState<CmpWeights | undefined>(undefined);
  const [starting, setStarting] = useState(false);
  const running = data.state.status === 'running';

  const loadEstimate = useCallback(async () => {
    if (!data.serp.live) return null;
    setLoading(true);
    setErr('');
    try {
      const r = await competitorsApi.sample(website.id);
      const v = { estimate: r.estimate, weights: r.sample.weights, size: r.sample.items.length };
      setEst(v);
      return v;
    } catch (e) {
      setErr(errorMessage(e));
      return null;
    } finally {
      setLoading(false);
    }
  }, [website.id, data.serp.live]);

  // The estimate follows the saved settings (keywords, sample size, depth, market).
  useEffect(() => { loadEstimate(); }, [loadEstimate, s.updatedAt, s.manualKeywords.length, s.sampleSize, s.depth]);

  const prepare = async () => {
    if (beforeRun && !(await beforeRun())) return;
    const v = await loadEstimate();
    if (v?.estimate) {
      setWeights(v.weights);
      setConfirm(v.estimate);
    }
  };
  const start = async () => {
    if (!confirm) return;
    setStarting(true);
    setErr('');
    try {
      const st = await competitorsApi.start(website.id, confirm.credits);
      setConfirm(null);
      onRunStarted(st);
    } catch (e: any) {
      if (e?.data?.estimate) setConfirm(e.data.estimate);
      else setConfirm(null);
      setErr(errorMessage(e));
    } finally {
      setStarting(false);
    }
  };
  const lim = data.limits;
  const limitReached = ext && !!lim && lim.usedToday >= lim.dailyPerUser;
  const e = est?.estimate;

  return (
    <Card title={`${step}. Run`} badge={data.serp.live ? <SourceBadge tag="third_party" detail={data.serp.label} /> : <Pill tone="amber">No live provider</Pill>}>
      {!data.serp.live ? (
        <Notice tone="warn">{data.serp.message}</Notice>
      ) : (
        <>
          <p className="text-xs text-slate-500">Each keyword is searched once on Google through {data.serp.label} for the market above. Results are cached for 7 days, so a repeat run in that window is free. You see the cost and confirm before anything is spent.</p>
          <div className="mt-3 border border-slate-200 rounded-xl p-3 bg-slate-50/60" aria-live="polite">
            {loading && !e ? <Spinner label="Counting the SERP calls..." /> : e ? (
              <div className="text-xs text-slate-700 leading-relaxed">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-heading font-bold text-sm text-slate-900">{num(e.requests)} SERP call{e.requests === 1 ? '' : 's'}</span>
                  <Pill tone="blue">about {num(e.credits)} credit{e.credits === 1 ? '' : 's'}</Pill>
                  <Pill>{num(e.keywords)} keywords</Pill>
                </div>
                <div className="mt-1">{num(e.cached)} of the {num(e.keywords)} keywords have results from the last 7 days and cost nothing. Top {e.depth} per keyword, {e.perKeyword} credit{e.perKeyword > 1 ? 's' : ''} per search.</div>
                {est?.weights && <div className="mt-1 flex flex-wrap items-center gap-1.5"><span>Keyword weights:</span><WeightsBadge w={est.weights} /></div>}
              </div>
            ) : <span className="text-xs text-slate-500">{err ? 'The estimate could not be loaded.' : 'n/a'}</span>}
          </div>
          {ext && lim && (
            <p className="text-xs text-slate-500 mt-2">
              Research websites: up to {lim.maxRunning} runs at the same time in this workspace ({lim.running} running now) and {lim.dailyPerUser} starts per user per day (you have used {lim.usedToday}). They never run on the scheduler: a run moves forward only while this page is open.
            </p>
          )}
          {s.competitors.length === 0 && <Notice tone="info" className="mt-3">You can run without competitors: the run lists the domains that rank for these keywords, and you pick competitors from them.</Notice>}
          {err && <Notice tone="error" className="mt-3">{err}</Notice>}
          {blocked && <Notice tone="warn" className="mt-3">{blocked}</Notice>}
          {limitReached && <Notice tone="warn" className="mt-3">You have reached today's limit of {lim!.dailyPerUser} runs on research websites. It resets at midnight UTC.</Notice>}
          {can && (
            <button type="button" className={`${btnPrimary} mt-3`} disabled={running || loading || starting || !!blocked || limitReached} onClick={prepare}>
              <Calculator className="w-3.5 h-3.5" />{running ? 'A run is in progress' : 'Check the cost and run'}
            </button>
          )}
        </>
      )}

      {confirm && (
        <Modal onClose={() => setConfirm(null)} ariaLabel="Confirm the run" className="bg-white rounded-2xl shadow-xl w-full max-w-md" bodyClassName="p-5">
          <h2 className="font-heading font-bold text-slate-900 pr-8">Start the run?</h2>
          <dl className="grid grid-cols-2 gap-y-1.5 text-xs mt-3">
            <dt className="text-slate-500">Keywords</dt><dd className="font-mono font-semibold text-right">{confirm.keywords}</dd>
            <dt className="text-slate-500">From the 7-day cache</dt><dd className="font-mono font-semibold text-right">{confirm.cached}</dd>
            <dt className="text-slate-900 font-semibold">SERP calls</dt><dd className="font-mono font-bold text-right">{confirm.requests}</dd>
            <dt className="text-slate-500">Per call (top {confirm.depth})</dt><dd className="font-mono font-semibold text-right">{confirm.perKeyword} credit{confirm.perKeyword > 1 ? 's' : ''}</dd>
            <dt className="text-slate-900 font-bold">Estimated credits</dt><dd className="font-mono font-bold text-right text-[#101ec5] text-sm">{confirm.credits}</dd>
          </dl>
          {weights && <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-slate-600"><span>Keyword weights:</span><WeightsBadge w={weights} /></div>}
          {weights?.mode === 'volume' && weights.source === 'bing' && <p className="text-xs text-slate-500 mt-1">Bing answers about one keyword a second, so the run first looks up the volumes (no SERP credits).</p>}
          <p className="text-xs text-slate-500 mt-3">Provider: {confirm.providerLabel}. {confirm.provider === 'serper' ? 'Serper bills one credit per 10 results.' : 'Billing follows your provider plan (one request per keyword).'} Failed searches are not retried automatically.{ext ? ' This run counts toward your daily limit for research websites.' : ''}</p>
          <div className="flex flex-wrap justify-end gap-2 mt-4">
            <button type="button" className={btnGhost} onClick={() => setConfirm(null)}>Cancel</button>
            <button type="button" className={btnPrimary} disabled={starting || confirm.keywords === 0} onClick={start} data-autofocus><Play className="w-3.5 h-3.5" />{starting ? 'Starting...' : `Use up to ${confirm.credits} credits`}</button>
          </div>
        </Modal>
      )}
    </Card>
  );
};
