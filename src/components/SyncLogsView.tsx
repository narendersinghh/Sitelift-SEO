import React, { useEffect, useMemo, useState } from 'react';
import { Clock, CheckCircle2, AlertCircle, RefreshCw, Zap, ShieldCheck, X, Info, Server, Copy, Check, KeyRound, Terminal, Link2 } from 'lucide-react';
import { SyncJob, Website } from '../types';
import { storage } from '../services/storage';
import { fmt, StackCell, th, td } from './ui/metrics';
import { triggerAutomatedRun, fetchServerCronStatus, serverCron, ServerCronStatus, ServerCronRun, ServerCronTrigger } from '../services/automationRunner';

interface SyncLogsViewProps {
  website: Website;
  onRefresh: () => void;
}

type Feedback = { kind: 'success' | 'partial' | 'skipped' | 'error' | 'info'; title: string; lines: string[] };

const feedbackStyles: Record<Feedback['kind'], string> = {
  success: 'bg-emerald-50 border-emerald-200 text-emerald-900',
  partial: 'bg-amber-50 border-amber-200 text-amber-900',
  skipped: 'bg-amber-50 border-amber-200 text-amber-900',
  error: 'bg-rose-50 border-rose-200 text-rose-900',
  info: 'bg-blue-50 border-blue-200 text-blue-900'
};

/** Skipped jobs are stored as failed with an errorMessage starting "Skipped:" (SyncJob has no skipped status). */
const isSkippedJob = (job: SyncJob) => (job.status as string) === 'skipped' || /^skipped:/i.test(job.errorMessage || '');

const triggerLabels: Record<ServerCronTrigger, string> = {
  cli: 'Cron job',
  url: 'Cron URL',
  app: 'Run now',
  visit: 'Background (app visit)'
};

const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

const fmtWhen = (iso?: string | null, timeZone?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  try {
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(timeZone ? { timeZone } : {}) });
  } catch {
    return d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
};

const fmtAgo = (iso?: string | null) => {
  if (!iso) return '';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
};

type Pill = { label: string; className: string; dot: string };

function schedulerPill(s: ServerCronStatus): Pill {
  if (!s.enabled) return { label: 'Disabled', className: 'bg-slate-100 text-slate-700 border-slate-200', dot: 'bg-slate-400' };
  if (s.lastResult?.status === 'failed') return { label: 'Last run failed', className: 'bg-rose-50 text-rose-800 border-rose-200', dot: 'bg-rose-500' };
  if (s.automatic) return { label: 'Automatic', className: 'bg-emerald-50 text-emerald-800 border-emerald-200', dot: 'bg-emerald-500' };
  if (s.lastScheduledAt) return { label: 'Cron overdue', className: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' };
  return { label: 'Waiting for first run', className: 'bg-amber-50 text-amber-800 border-amber-200', dot: 'bg-amber-500' };
}

const runTone = (r: ServerCronRun) =>
  r.status === 'failed' ? 'text-rose-700' : r.status === 'partial' ? 'text-amber-700' : r.tasks > 0 ? 'text-emerald-700' : 'text-slate-500';

const CopyField: React.FC<{ label: string; value: string; icon: React.ElementType; secret?: boolean }> = ({ label, value, icon: Icon, secret }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  const shown = secret ? value.replace(/token=([0-9a-f]{6})[0-9a-f]+/i, 'token=$1…') : value;
  return (
    <div className="space-y-1 min-w-0">
      <div className="text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
        <Icon className="w-3.5 h-3.5 text-slate-400" />
        {label}
      </div>
      <div className="flex items-center gap-2 min-w-0">
        <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-800 font-mono" title={secret ? undefined : value}>
          {shown}
        </code>
        <button
          type="button"
          onClick={copy}
          className="shrink-0 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
};

export const SyncLogsView: React.FC<SyncLogsViewProps> = ({ website: _website, onRefresh }) => {
  const [jobs, setJobs] = useState<SyncJob[]>(() => storage.getSyncJobs());
  const [isTriggeringSync, setIsTriggeringSync] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<Feedback | null>(null);
  const [cron, setCron] = useState<ServerCronStatus | null>(null);
  const [cronLoaded, setCronLoaded] = useState(false);
  const [cronBusy, setCronBusy] = useState(false);
  const [cronError, setCronError] = useState('');
  const [showAllRuns, setShowAllRuns] = useState(false);
  const settings = storage.getSettings();
  const aiEnabled = !!(settings.aiSettings?.enabled && settings.aiSettings.apiKey?.trim());

  const providerLabels: Record<string, string> = {
    built_in: 'Built-in Rank Engine',
    serper: 'Serper.dev API',
    serpapi: 'SerpApi',
    brightdata: 'Bright Data SERP',
    dataforseo: 'DataForSEO',
    custom: 'Custom SERP'
  };
  const activeSerpProvider = providerLabels[settings.serpProvider || 'built_in'] || 'Built-in Engine';

  const loadCron = async () => {
    try {
      setCron(await fetchServerCronStatus());
    } catch {
      setCron(null);
    } finally {
      setCronLoaded(true);
    }
  };

  useEffect(() => {
    loadCron();
  }, []);

  const sortedJobs = useMemo(() => [...jobs].sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || '')), [jobs]);

  const refreshList = () => {
    setJobs(storage.getSyncJobs());
    onRefresh();
    loadCron();
  };

  const handleRunInstantCycle = async () => {
    setIsTriggeringSync(true);
    setSyncFeedback(null);
    try {
      const result = await triggerAutomatedRun(true);
      if (!result) {
        setSyncFeedback({ kind: 'info', title: 'An automation run is already in progress. Try again in a moment.', lines: [] });
      } else if (result.aborted) {
        setSyncFeedback({ kind: 'error', title: result.message, lines: [] });
      } else {
        const errors = result.errors || [];
        const skipped = result.skipped || [];
        const notes = result.notes || [];
        const ran = result.tasksRun.length;
        const stats = ran ? ` ${ran} task(s) run, ${fmt(result.totalRecordsProcessed)} records updated in ${fmt(result.durationMs / 1000, 1)}s.` : '';
        if (!errors.length && !skipped.length) {
          setSyncFeedback({ kind: 'success', title: ran ? `Run finished.${stats}` : result.message, lines: [...result.tasksRun, ...notes] });
        } else if (!ran && !errors.length) {
          setSyncFeedback({ kind: 'skipped', title: 'Run skipped.', lines: [...skipped, ...notes] });
        } else if (!ran) {
          setSyncFeedback({ kind: 'error', title: 'Run failed.', lines: [...errors, ...skipped, ...notes] });
        } else {
          setSyncFeedback({ kind: 'partial', title: `Run partly finished.${stats}`, lines: [...errors, ...skipped, ...notes] });
        }
      }
      refreshList();
    } catch (e: any) {
      setSyncFeedback({ kind: 'error', title: 'The run failed to start.', lines: e?.message ? [e.message] : [] });
    } finally {
      setIsTriggeringSync(false);
    }
  };

  const updateCron = async (fn: () => Promise<ServerCronStatus>) => {
    setCronBusy(true);
    setCronError('');
    try {
      setCron(await fn());
    } catch (e: any) {
      setCronError(e?.message || 'Could not save the scheduler settings.');
    } finally {
      setCronBusy(false);
    }
  };

  const rotateToken = () => {
    if (!window.confirm('Create a new cron URL? The current URL stops working, so update any cron service that uses it.')) return;
    updateCron(serverCron.rotateToken);
  };

  const pill = cron ? schedulerPill(cron) : null;
  const runs = cron?.runs || [];
  const visibleRuns = showAllRuns ? runs : runs.slice(0, 6);
  const last = cron?.lastResult || null;

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div className="min-w-0">
            <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <Clock className="w-5 h-5 text-[#101ec5]" />
              Sync &amp; Cron Logs
            </h1>
            <p className="text-xs text-slate-500 mt-1 max-w-3xl">
              Data syncs and rank checks run on the server automatically. Insights, activity plans and monthly reports are prepared the next time someone opens Sitelift.
            </p>
          </div>

          <button
            onClick={handleRunInstantCycle}
            disabled={isTriggeringSync || cron?.running}
            aria-busy={isTriggeringSync}
            className="flex items-center gap-1.5 px-4 py-2 bg-[#101ec5] hover:bg-[#0c17a0] disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs transition-all shrink-0 whitespace-nowrap"
          >
            <Zap className={`w-3.5 h-3.5 ${isTriggeringSync ? 'animate-spin' : ''}`} />
            <span>{isTriggeringSync ? 'Running...' : cron?.running ? 'Server run in progress' : 'Run now'}</span>
          </button>
        </div>

        {syncFeedback && (
          <div role="status" className={`p-3 border rounded-xl text-xs flex items-start gap-2 ${feedbackStyles[syncFeedback.kind]}`}>
            {syncFeedback.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : syncFeedback.kind === 'info' ? (
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0 space-y-1">
              <div className="font-semibold">{syncFeedback.title}</div>
              {syncFeedback.lines.length > 0 && (
                <ul className="list-disc pl-4 space-y-0.5">
                  {syncFeedback.lines.map((l, i) => (
                    <li key={i} className="break-words">{l}</li>
                  ))}
                </ul>
              )}
            </div>
            <button onClick={() => setSyncFeedback(null)} aria-label="Dismiss run result" className="p-0.5 rounded hover:bg-black/5 shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Server scheduler */}
        <section aria-labelledby="server-scheduler-title" className="pt-4 border-t border-slate-100 space-y-4">
          <div className="flex items-center gap-2 flex-wrap">
            <Server className="w-4 h-4 text-slate-500 shrink-0" />
            <h2 id="server-scheduler-title" className="text-sm font-bold text-slate-900">Server scheduler</h2>
            {pill && (
              <span className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full border text-[11px] font-bold ${pill.className}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${pill.dot}`} />
                {pill.label}
              </span>
            )}
            {cron?.running && (
              <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full border border-blue-200 bg-blue-50 text-blue-800 text-[11px] font-bold">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Running
              </span>
            )}
          </div>

          {!cronLoaded ? (
            <p className="text-xs text-slate-500">Loading scheduler status...</p>
          ) : !cron ? (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
              The server scheduler could not be reached, so Sitelift runs the automation in this browser while it is open.
            </p>
          ) : (
            <>
              <p className="text-xs text-slate-600 max-w-3xl">
                {!cron.enabled
                  ? 'The server scheduler is turned off. Sitelift runs the automation in the browser while someone has it open.'
                  : cron.automatic
                    ? 'The hourly cron job is working. Google data is synced every day after the sync hour, and keyword ranks are checked on each website\'s cadence, even when no one is signed in.'
                    : cron.lastScheduledAt
                      ? `The cron job last ran ${fmtAgo(cron.lastScheduledAt)}. Check the cron job on your hosting. Until it runs again, Sitelift syncs in the browser while it is open.`
                      : 'Set up an hourly cron job (see below) so syncs run even when no one is signed in. Until then, Sitelift syncs in the browser while it is open.'}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Last run</div>
                  {last && cron.lastFinishedAt ? (
                    <>
                      <div className="text-xs font-bold text-slate-900 mt-1">
                        {fmtWhen(cron.lastFinishedAt)} <span className="font-medium text-slate-500">({triggerLabels[last.trigger] || last.trigger})</span>
                      </div>
                      <div className={`text-[11px] mt-0.5 break-words ${last.status === 'failed' ? 'text-rose-700' : last.status === 'partial' ? 'text-amber-700' : 'text-slate-600'}`}>{last.summary}</div>
                    </>
                  ) : (
                    <div className="text-xs text-slate-500 mt-1">No run yet.</div>
                  )}
                </div>
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Next daily Google sync</div>
                  <div className="text-xs font-bold text-slate-900 mt-1">{cron.enabled ? fmtWhen(cron.nextDailySyncAt, cron.timezone) : 'Turned off'}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Every day after {hourLabel(cron.syncHour)} ({cron.timezone}), on the next hourly run.</div>
                </div>
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Cron job</div>
                  <div className="text-xs font-bold text-slate-900 mt-1">{cron.lastScheduledAt ? `Last call ${fmtAgo(cron.lastScheduledAt)}` : 'Not called yet'}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {cron.lastScheduledAt ? `${triggerLabels[cron.lastScheduledTrigger || 'cli']}, ${fmtWhen(cron.lastScheduledAt)}` : 'Runs every hour once it is set up.'}
                  </div>
                </div>
              </div>

              {!cron.googleSyncAvailable && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                  This server version cannot sync Google data on its own yet, so the daily Google sync is skipped on the server.
                </p>
              )}

              {/* Recent runs */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Recent server runs</h3>
                  {runs.length > 6 && (
                    <button onClick={() => setShowAllRuns(v => !v)} className="text-[11px] font-bold text-[#101ec5] hover:underline">
                      {showAllRuns ? 'Show fewer' : `Show all (${runs.length})`}
                    </button>
                  )}
                </div>
                {runs.length === 0 ? (
                  <p className="text-xs text-slate-500">No server runs yet.</p>
                ) : (
                  <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {visibleRuns.map((r, i) => (
                      <li key={r.startedAt + i} className="px-3 py-2 flex items-start gap-3 text-xs bg-white">
                        <span className="w-24 sm:w-28 shrink-0 text-slate-700 font-medium">{fmtWhen(r.finishedAt || r.startedAt)}</span>
                        <span className="hidden sm:inline w-36 shrink-0 text-slate-500">{triggerLabels[r.trigger] || r.trigger}</span>
                        <span className={`flex-1 min-w-0 break-words ${runTone(r)}`}>
                          {r.summary}
                          {(r.repeat || 1) > 1 && <span className="text-slate-400"> ({r.repeat} runs since {fmtWhen(r.firstStartedAt)})</span>}
                          <span className="sm:hidden text-slate-400"> ({triggerLabels[r.trigger] || r.trigger})</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Admin settings */}
              {cron.canManage && (
                <div className="pt-4 border-t border-slate-100 space-y-4">
                  <h3 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Scheduler settings</h3>
                  <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={cron.enabled}
                        aria-label="Run the server scheduler"
                        disabled={cronBusy}
                        onClick={() => updateCron(() => serverCron.saveSettings({ enabled: !cron.enabled }))}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2 disabled:opacity-60 ${cron.enabled ? 'bg-[#101ec5]' : 'bg-slate-300'}`}
                      >
                        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${cron.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                      </button>
                      <span className="text-xs font-bold text-slate-700">{cron.enabled ? 'Scheduler on' : 'Scheduler off'}</span>
                    </div>
                    <div>
                      <label htmlFor="cron-sync-hour" className="block text-[11px] font-bold text-slate-600 mb-1">Daily Google sync after</label>
                      <select
                        id="cron-sync-hour"
                        value={cron.syncHour}
                        disabled={cronBusy}
                        onChange={e => updateCron(() => serverCron.saveSettings({ syncHour: Number(e.target.value) }))}
                        className="px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-[#101ec5] focus:outline-none"
                      >
                        {Array.from({ length: 24 }, (_, h) => (
                          <option key={h} value={h}>{hourLabel(h)} ({cron.timezone})</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {cronError && <p role="alert" className="text-xs text-rose-700">{cronError}</p>}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {cron.cliCommand && <CopyField label="Cron job command (recommended)" value={cron.cliCommand} icon={Terminal} />}
                    {cron.cronUrl && (
                      <div className="space-y-1.5 min-w-0">
                        <CopyField label="Cron URL (alternative)" value={cron.cronUrl} icon={Link2} secret />
                        <button
                          type="button"
                          onClick={rotateToken}
                          disabled={cronBusy}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-600 hover:text-rose-700 disabled:opacity-50"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          Create a new URL
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed max-w-3xl">
                    On Hostinger, open hPanel, then Advanced, then Cron Jobs, and add a job that runs <strong>every hour</strong> with the command above.
                    If your host has no cron jobs, ask any cron service to open the cron URL every hour. Keep the URL private: anyone with it can start a run.
                  </p>
                </div>
              )}
            </>
          )}
        </section>

        {/* What runs where */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-4 border-t border-slate-100">
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-blue-800 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-blue-600" />
              GSC & GA4 Sync
            </div>
            <p className="text-xs text-slate-600">
              On the server, once a day per site{cron ? ` after ${hourLabel(cron.syncHour)}` : ''}, when Google is connected.
            </p>
          </div>

          <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              Keyword Rank Tracker ({activeSerpProvider})
            </div>
            <p className="text-xs text-slate-600">
              On the server, on each site's cadence (weekly, monthly or on demand) using your provider or Search Console estimates.
            </p>
          </div>

          <div className="p-3.5 bg-purple-50/70 border border-purple-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-purple-800 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
              Insights, Tasks & Reports
            </div>
            <p className="text-xs text-slate-600">
              {aiEnabled
                ? 'Prepared in the browser the next time someone opens Sitelift: insights each day, suggested tasks once a month using AI, and last month\'s report.'
                : 'Prepared in the browser the next time someone opens Sitelift: insights each day, suggested tasks once a month from built-in rules, and last month\'s report.'}
            </p>
          </div>
        </div>
      </div>

      {/* Sync Job History Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/50">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Recent Sync Logs ({jobs.length})</h3>
          <button onClick={refreshList} className="text-xs text-blue-700 hover:text-blue-800 font-bold flex items-center gap-1.5 transition-colors shrink-0">
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={th}>Job</th>
                <th className={th}>Status</th>
                <th className={th + ' text-right hidden sm:table-cell'}>Records</th>
                <th className={th + ' text-right hidden md:table-cell'}>When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {jobs.length === 0 && (
                <tr><td colSpan={4} className="px-6 py-10 text-center text-slate-500">No sync jobs yet. They appear here after a Google sync, rank check or automation run.</td></tr>
              )}
              {sortedJobs.map(job => {
                const skippedJob = isSkippedJob(job);
                const ok = (job.status as string) === 'success' || job.status === 'completed';
                const bad = !skippedJob && ((job.status as string) === 'error' || job.status === 'failed');
                const secs = job.endedAt ? Math.max(0, (new Date(job.endedAt).getTime() - new Date(job.startedAt).getTime()) / 1000) : null;
                const when = new Date(job.startedAt);
                return (
                  <tr key={job.id} className="hover:bg-slate-50 transition-colors">
                    <td className={td + ' max-w-0 w-full'}>
                      <div className="font-semibold text-slate-900 capitalize truncate">{job.jobType.replace(/_/g, ' ')}</div>
                      {job.errorMessage ? (
                        <div className={`text-[11px] mt-0.5 line-clamp-2 ${skippedJob ? 'text-amber-700' : 'text-rose-700'}`} title={job.errorMessage}>{job.errorMessage}</div>
                      ) : (
                        <div className="text-[10px] text-slate-400 mt-0.5 md:hidden">{when.toLocaleString()}</div>
                      )}
                    </td>
                    <td className={td + ' whitespace-nowrap'}>
                      <span className={`whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : bad ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                        {ok ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                        <span className="capitalize">{ok ? 'Done' : skippedJob ? 'Skipped' : job.status}</span>
                      </span>
                    </td>
                    <td className={td + ' hidden sm:table-cell'}><StackCell main={job.recordsProcessed != null ? fmt(job.recordsProcessed) : 'n/a'} /></td>
                    <td className={td + ' hidden md:table-cell'}>
                      <StackCell main={<span className="font-sans font-medium text-slate-700">{when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, {when.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>} sub={secs !== null ? (secs < 60 ? `${fmt(secs, 1)}s` : `${fmt(secs / 60, 1)} min`) : undefined} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
