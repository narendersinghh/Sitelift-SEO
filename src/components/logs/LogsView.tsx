import React, { useCallback, useEffect, useState, lazy, Suspense } from 'react';
import { Bug, Clock, History, Loader2 } from 'lucide-react';
import { Website } from '../../types';
import { CapsuleTabs, capsuleTabPanelProps } from '../ui/CapsuleTabs';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { api } from '../../services/api';
import { isFullAdmin } from './logsShared';

const SyncLogsView = lazy(() => import('../SyncLogsView').then(m => ({ default: m.SyncLogsView })));
const ActivityLogView = lazy(() => import('./ActivityLogView').then(m => ({ default: m.ActivityLogView })));
const ErrorLogView = lazy(() => import('./ErrorLogView').then(m => ({ default: m.ErrorLogView })));

export type LogsTab = 'sync' | 'activity' | 'errors';

/** `#/logs` (Sync & Cron), `#/logs/activity` and `#/logs/errors`. */
const tabFromHash = (): LogsTab => {
  const sub = (window.location.hash.replace(/^#\/?/, '').split('?')[0] || '').toLowerCase().split('/')[1];
  return sub === 'activity' ? 'activity' : sub === 'errors' ? 'errors' : 'sync';
};
const setHashTab = (tab: LogsTab) => {
  const query = window.location.hash.split('?')[1];
  const target = `#/logs${tab === 'sync' ? '' : '/' + tab}${query ? '?' + query : ''}`;
  if (window.location.hash !== target) window.history.replaceState(null, '', target);
};

const INTRO: Record<LogsTab, { title: string; text: string; icon: React.ElementType; tone: string }> = {
  sync: { title: 'Sync & Cron', text: 'Google syncs and keyword rank checks for this website, and the hourly scheduler that runs them.', icon: Clock, tone: 'bg-orange-500' },
  activity: { title: 'Activity', text: 'Who did what and when: sign-ins, user and access changes, Google connections, scheduler runs and changes to projects, keywords, tasks, reports and settings.', icon: History, tone: 'bg-[#101ec5]' },
  errors: { title: 'Errors', text: 'Problems anyone ran into: screen crashes, failed requests, save conflicts, server and scheduler errors. Repeats are grouped; resolve them once fixed, and they reopen if they happen again.', icon: Bug, tone: 'bg-rose-600' }
};

const Spinner = () => <div className="py-20 flex justify-center text-slate-400" role="status" aria-label="Loading"><Loader2 className="w-6 h-6 animate-spin" /></div>;

/** All logs in one place: Sync & Cron for everyone, Activity and Errors for full administrators. */
export const LogsView: React.FC<{ website?: Website | null; onRefresh?: () => void }> = ({ website, onRefresh }) => {
  const admin = isFullAdmin();
  const [tab, setTab] = useState<LogsTab>(() => (admin ? tabFromHash() : 'sync'));
  const [openErrors, setOpenErrors] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (!admin) return;
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    api<{ counts: { open: number } }>('logs/errors?status=open').then(r => setOpenErrors(r.counts.open)).catch(() => {});
    return () => window.removeEventListener('hashchange', onHash);
  }, [admin]);

  const changeTab = (t: LogsTab) => { setTab(t); setHashTab(t); };
  const onCounts = useCallback((c: { open: number }) => setOpenErrors(c.open), []);
  const intro = INTRO[tab];
  const Icon = intro.icon;

  return (
    <div className="space-y-4">
      {admin && (
        <CapsuleTabs<LogsTab>
          idBase="logs-tabs"
          ariaLabel="Logs"
          value={tab}
          onChange={changeTab}
          tabs={[
            { id: 'sync', label: 'Sync & Cron', icon: Clock },
            { id: 'activity', label: 'Activity', icon: History },
            { id: 'errors', label: 'Errors', icon: Bug, count: openErrors || undefined, title: openErrors ? `${openErrors} open ${openErrors === 1 ? 'error' : 'errors'}` : undefined }
          ]}
        />
      )}
      <div {...(admin ? capsuleTabPanelProps('logs-tabs', tab) : {})}>
        <ErrorBoundary key={tab} label={`The ${intro.title} log`}>
          <Suspense fallback={<Spinner />}>
            {tab === 'sync' ? (
              website ? <SyncLogsView website={website} onRefresh={onRefresh} /> : (
                <div className="bg-white p-8 rounded-2xl border border-slate-200 text-center text-sm text-slate-500">Add or select a website to see its sync and scheduler logs.</div>
              )
            ) : (
              <div className="space-y-4">
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs flex items-start gap-3">
                  <div className={`p-2.5 rounded-xl text-white shadow-xs shrink-0 ${intro.tone}`}><Icon className="w-5 h-5" /></div>
                  <div className="min-w-0">
                    <h1 className="text-xl font-bold text-slate-900 tracking-tight">{intro.title}</h1>
                    <p className="text-xs text-slate-500 mt-1 max-w-2xl leading-relaxed">{intro.text}</p>
                  </div>
                </div>
                {tab === 'activity' ? <ActivityLogView onOpenSettings={() => (window.location.hash = '#/settings?section=retention')} /> : <ErrorLogView onCounts={onCounts} />}
              </div>
            )}
          </Suspense>
        </ErrorBoundary>
      </div>
    </div>
  );
};
