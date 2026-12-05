import React, { useState } from 'react';
import { Clock, CheckCircle2, AlertCircle, RefreshCw, Zap, ShieldCheck, X, Info } from 'lucide-react';
import { SyncJob, Website } from '../types';
import { storage } from '../services/storage';
import { fmt, StackCell, th, td } from './ui/metrics';
import { triggerAutomatedRun } from '../services/automationRunner';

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

export const SyncLogsView: React.FC<SyncLogsViewProps> = ({ website: _website, onRefresh }) => {
  const [jobs, setJobs] = useState<SyncJob[]>(() => storage.getSyncJobs());
  const [isTriggeringSync, setIsTriggeringSync] = useState(false);
  const [syncFeedback, setSyncFeedback] = useState<Feedback | null>(null);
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

  const refreshList = () => {
    setJobs(storage.getSyncJobs());
    onRefresh();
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
        const ran = result.tasksRun.length;
        const stats = ran ? ` ${ran} task(s) run, ${fmt(result.totalRecordsProcessed)} records updated in ${fmt(result.durationMs / 1000, 1)}s.` : '';
        if (!errors.length && !skipped.length) {
          setSyncFeedback({ kind: 'success', title: ran ? `Sync finished.${stats}` : result.message, lines: result.tasksRun });
        } else if (!ran && !errors.length) {
          setSyncFeedback({ kind: 'skipped', title: 'Sync skipped.', lines: skipped });
        } else if (!ran) {
          setSyncFeedback({ kind: 'error', title: 'Sync failed.', lines: [...errors, ...skipped] });
        } else {
          setSyncFeedback({ kind: 'partial', title: `Sync partly finished.${stats}`, lines: [...errors, ...skipped] });
        }
      }
      refreshList();
    } catch (e: any) {
      setSyncFeedback({ kind: 'error', title: 'Sync failed to start.', lines: e?.message ? [e.message] : [] });
    } finally {
      setIsTriggeringSync(false);
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Header with schedule summary */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="flex items-start justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
                <Clock className="w-5 h-5 text-blue-600" />
                Automation & Sync Logs
              </h1>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Automation runs in your browser while someone has Sitelift open — at most once a day. A server-side scheduler (so it also runs when no one is signed in) is on the roadmap.
            </p>
          </div>

          <button
            onClick={handleRunInstantCycle}
            disabled={isTriggeringSync}
            aria-busy={isTriggeringSync}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-xs transition-all shrink-0"
          >
            <Zap className={`w-3.5 h-3.5 ${isTriggeringSync ? 'animate-spin' : ''}`} />
            <span>{isTriggeringSync ? 'Running Sync...' : 'Trigger Sync Cycle Now'}</span>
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
            <button onClick={() => setSyncFeedback(null)} aria-label="Dismiss sync result" className="p-0.5 rounded hover:bg-black/5 shrink-0">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Schedule strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-3 border-t border-slate-100">
          <div className="p-3.5 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-blue-800 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-blue-600" />
              GSC & GA4 Sync
            </div>
            <p className="text-xs text-slate-600">
              Refreshed at most once a day per site, when Sitelift is open and Google is connected.
            </p>
          </div>

          <div className="p-3.5 bg-purple-50/70 border border-purple-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-purple-800 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-purple-600" />
              Insights & Suggested Tasks
            </div>
            <p className="text-xs text-slate-600">
              {aiEnabled
                ? 'Insights update with each run; suggested tasks are planned once a month per site, using AI.'
                : 'Insights update with each run; suggested tasks are planned once a month per site from built-in rules (AI is off).'}
            </p>
          </div>

          <div className="p-3.5 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1">
            <div className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              Keyword Rank Tracker ({activeSerpProvider})
            </div>
            <p className="text-xs text-slate-600">
              Rank checks follow each site's cadence (weekly, monthly or on demand) using your configured provider or built-in engine.
            </p>
          </div>
        </div>
      </div>

      {/* Sync Job History Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
          <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Recent Automated Sync Logs ({jobs.length})</h3>
          <button onClick={refreshList} className="text-xs text-blue-700 hover:text-blue-800 font-bold flex items-center gap-1.5 transition-colors">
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
              {jobs.map(job => {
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
                    <td className={td + ' hidden sm:table-cell'}><StackCell main={job.recordsProcessed != null ? fmt(job.recordsProcessed) : '—'} /></td>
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

