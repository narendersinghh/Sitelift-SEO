import { SyncJob } from '../types';
import { storage } from './storage';
import { ApiError } from './api';
import { runInsightEngine } from './insightEngine';
import { generateMonthlyActivities, hasGeneratedActivitiesForMonth } from './activityGenerator';
import { currentMonth, prevMonth, today } from '../utils/dates';
import { generateReportSnapshot } from './reportGenerator';
import { syncWebsiteGoogleData, googleApi, GoogleStatus } from './google';
import { checkKeywordRanks } from './rankTracker';
import { isModuleEnabled } from './modules';

export interface CronExecutionResult {
  success: boolean;
  /** True when the run stopped early because the session ended (logout / 401). Nothing more was saved. */
  aborted?: boolean;
  message: string;
  /** Tasks that ran (successfully or not). */
  tasksRun: string[];
  /** Tasks that were due but skipped, with the reason (e.g. "Google not connected"). */
  skipped: string[];
  /** Error messages of tasks that ran but failed. */
  errors: string[];
  /** Extra information, e.g. which tasks the server scheduler handled. */
  notes?: string[];
  totalRecordsProcessed: number;
  durationMs: number;
  jobs: SyncJob[];
}

/** Thrown inside a run when the user's session ended; the run stops without writing anything else. */
export class AutomationAbortedError extends Error {
  constructor(message = 'Your session ended, so the automation run was stopped.') {
    super(message);
    this.name = 'AutomationAbortedError';
  }
}

const hoursSince = (iso?: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : Infinity);

/** True for a 401 from the Sitelift API (an expired or ended session). */
export const isSessionError = (e: unknown): boolean =>
  (e instanceof ApiError && e.status === 401) || /session has expired|HTTP 401\)/i.test(typeof e === 'string' ? e : (e as any)?.message || '');

/** Logs a due task that could not run (shows in Sync Logs). SyncJob has no 'skipped' status, so the message starts with "Skipped:". */
function logSkippedJob(websiteId: string, jobType: SyncJob['jobType'], reason: string) {
  const now = new Date().toISOString();
  storage.addSyncJob({
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    websiteId,
    jobType,
    status: 'skipped',
    startedAt: now,
    endedAt: now,
    lastSyncedDate: today(),
    attempts: 0,
    recordsProcessed: 0,
    errorMessage: `Skipped: ${reason}`
  });
}

/** True when GA4 or Search Console rows exist for the site in the given month (YYYY-MM). */
function hasDataForMonth(websiteId: string, month: string): boolean {
  return (
    storage.getPageMetrics(websiteId).some(m => String(m.date || '').startsWith(month)) ||
    storage.getGscMetrics(websiteId).some(m => String(m.date || '').startsWith(month))
  );
}

export interface CronRunOptions {
  /**
   * The server scheduler (api/lib/cron.php) handles the Google sync, keyword rank checks and the
   * retention cleanup, so the browser only prepares insights, activity plans and monthly reports.
   */
  skipServerTasks?: boolean;
}

/**
 * Runs the automation cycle in the browser of a signed-in user:
 * GA4 + Search Console refresh (daily), keyword rank checks (per website cadence),
 * insights/activity planning and the monthly report.
 * With `skipServerTasks` the data tasks are left to the server scheduler.
 */
export async function runCronJobs(
  taskType: 'all' | 'daily_sync' | 'keyword_tracking' | 'activity_gen' | 'report_gen' = 'all',
  websiteId?: string,
  force = false,
  options: CronRunOptions = {}
): Promise<CronExecutionResult> {
  const serverHandlesData = !!options.skipServerTasks;
  const startTime = Date.now();
  const websites = storage.getWebsites().filter(w => w.status === 'active' && (!websiteId || w.id === websiteId));
  const tasksRun: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  const jobsBefore = storage.getSyncJobs().length;
  let totalRecords = 0;
  let googleStatus: GoogleStatus | false | null = null;

  // Stop as soon as the user logs out (cache is cleared) or another user signs in.
  const authId = storage.getAuthUser()?.id || null;
  const ensureSession = () => {
    if (!authId || storage.getAuthUser()?.id !== authId) throw new AutomationAbortedError();
  };
  const failIfSession = (msg?: string) => {
    if (msg && isSessionError(msg)) throw new AutomationAbortedError();
  };

  const finish = (aborted: boolean, abortMessage?: string): CronExecutionResult => {
    const all = storage.getSyncJobs();
    const failures = errors.length + skipped.length;
    return {
      success: !aborted && failures === 0,
      aborted,
      message: aborted
        ? abortMessage || 'Automation stopped: your session ended.'
        : tasksRun.length || skipped.length
          ? `Automation finished: ${tasksRun.length} ${tasksRun.length === 1 ? 'task' : 'tasks'} run${errors.length ? `, ${errors.length} failed` : ''}${skipped.length ? `, ${skipped.length} skipped` : ''}.`
          : 'Everything is up to date. Nothing was due.',
      tasksRun,
      skipped,
      errors,
      totalRecordsProcessed: totalRecords,
      durationMs: Date.now() - startTime,
      jobs: all.slice(0, Math.max(0, all.length - jobsBefore))
    };
  };

  try {
    ensureSession();
    // Is anything due for a project whose data is not open? (Its data is downloaded only then.)
    const dueWithoutData = (site: (typeof websites)[number]): boolean => {
      if (!serverHandlesData && (taskType === 'all' || taskType === 'daily_sync')) {
        const ga = storage.getGaConnections()[site.id];
        const gsc = storage.getGscConnections()[site.id];
        const configured = (ga?.propertyId && ga.status !== 'disconnected') || (gsc?.siteUrl && gsc.status !== 'disconnected');
        const last = [ga?.lastSyncedAt, gsc?.lastSyncedAt].filter(Boolean).sort()[0];
        if (configured && (force || hoursSince(last) >= 20)) return true;
      }
      if (!serverHandlesData && isModuleEnabled('keywords') && (taskType === 'all' || taskType === 'keyword_tracking')) {
        const cadence = site.rankTrackingCadence || 'weekly';
        const keywords = storage.getKeywords(site.id).filter(k => k.status === 'active');
        const lastTracked = keywords.map(k => k.lastTrackedAt).filter(Boolean).sort()[0] as string | undefined;
        if (keywords.length && (force || (cadence !== 'on_demand' && hoursSince(lastTracked) >= (cadence === 'monthly' ? 24 * 30 : 24 * 7)))) return true;
      }
      if ((taskType === 'all' || taskType === 'activity_gen') && isModuleEnabled('activities') && (taskType === 'activity_gen' || !hasGeneratedActivitiesForMonth(site.id, currentMonth()))) return true;
      if (isModuleEnabled('reports') && (taskType === 'all' || taskType === 'report_gen') && !storage.getMonthlyReports(site.id).some(r => r.month === prevMonth())) return true;
      return false;
    };

    for (const site of websites) {
      ensureSession();
      // Projects that are not open are skipped unless a task is due for them; insights of a project are brought
      // up to date whenever its data is open (here or when someone opens the project).
      if (!storage.isSiteLoaded(site.id) && !dueWithoutData(site)) continue;
      await storage.withSite(site.id, async () => {
      ensureSession();
      if (!serverHandlesData && (taskType === 'all' || taskType === 'daily_sync')) {
        const ga = storage.getGaConnections()[site.id];
        const gsc = storage.getGscConnections()[site.id];
        const configured = (ga?.propertyId && ga.status !== 'disconnected') || (gsc?.siteUrl && gsc.status !== 'disconnected');
        const last = [ga?.lastSyncedAt, gsc?.lastSyncedAt].filter(Boolean).sort()[0];
        if (configured && (force || hoursSince(last) >= 20)) {
          if (googleStatus === null) {
            googleStatus = await googleApi
              .status(true)
              .catch(e => {
                if (isSessionError(e)) throw new AutomationAbortedError();
                return false;
              });
          }
          ensureSession();
          if (!googleStatus || !googleApi.forProject(googleStatus, site.id).connected) {
            const reason = 'Google not connected. Connect it in Settings → Google.';
            skipped.push(`Google data sync (${site.name}): ${reason}`);
            logSkippedJob(site.id, gsc?.siteUrl ? 'gsc_daily_sync' : 'ga4_daily_sync', reason);
          } else {
            const r = await syncWebsiteGoogleData(site);
            r.errors.forEach(e => failIfSession(e.message));
            ensureSession();
            totalRecords += r.gscRows + r.ga4Rows;
            tasksRun.push(`Google data sync (${site.name})`);
            if (!r.ok) errors.push(`Google data sync (${site.name}): ${r.errors.map(e => e.message).join(' ')}`);
          }
        }
      }

      if (!serverHandlesData && isModuleEnabled('keywords') && (taskType === 'all' || taskType === 'keyword_tracking')) {
        const cadence = site.rankTrackingCadence || 'weekly';
        const keywords = storage.getKeywords(site.id).filter(k => k.status === 'active');
        const lastTracked = keywords.map(k => k.lastTrackedAt).filter(Boolean).sort()[0] as string | undefined;
        const dueHours = cadence === 'monthly' ? 24 * 30 : 24 * 7;
        if (keywords.length && (force || (cadence !== 'on_demand' && hoursSince(lastTracked) >= dueHours))) {
          const r = await checkKeywordRanks(site, keywords);
          r.errors.forEach(failIfSession);
          ensureSession();
          totalRecords += r.checked;
          tasksRun.push(`Keyword rank check (${site.name}, ${r.checked} keywords)`);
          if (r.errors.length && !r.checked) errors.push(`Keyword rank check (${site.name}): ${r.errors[0]}`);
        }
      }

      if (taskType === 'all' || taskType === 'activity_gen') {
        // Insights dedupe by a stable key (type + page/query + month), so re-running is safe.
        if (isModuleEnabled('insights') || isModuleEnabled('activities')) runInsightEngine(site.id);
        // Activity planning (may call a paid AI model) runs at most once per site per month,
        // unless the activity_gen task is requested explicitly.
        const month = currentMonth();
        const explicit = taskType === 'activity_gen';
        if (isModuleEnabled('activities') && (explicit || !hasGeneratedActivitiesForMonth(site.id, month))) {
          try {
            await generateMonthlyActivities(site.id, month, { oncePerMonth: !explicit });
            tasksRun.push(`Insights & activity planning ${month} (${site.name})`);
          } catch (e: any) {
            if (isSessionError(e)) throw new AutomationAbortedError();
            errors.push(`Activity planning ${month} (${site.name}): ${e?.message || 'failed'}`);
          }
          ensureSession();
        }
      }

      if (isModuleEnabled('reports') && (taskType === 'all' || taskType === 'report_gen')) {
        const month = prevMonth();
        if (!storage.getMonthlyReports(site.id).some(r => r.month === month)) {
          // Don't create an empty report for a site without any GA4 / Search Console data that month.
          if (hasDataForMonth(site.id, month)) {
            try {
              await generateReportSnapshot(site, month);
              tasksRun.push(`Monthly report ${month} (${site.name})`);
            } catch (e: any) {
              if (isSessionError(e)) throw new AutomationAbortedError();
              errors.push(`Monthly report ${month} (${site.name}): ${e?.message || 'failed'}`);
            }
            ensureSession();
          }
        }
      }
      });
    }

    if (taskType === 'all' && !websiteId && !serverHandlesData) {
      ensureSession();
      const pruned = storage.pruneRetention();
      if (pruned) tasksRun.push(`Retention cleanup (${pruned} old rows removed)`);
    }
  } catch (e) {
    if (e instanceof AutomationAbortedError) return finish(true, e.message);
    throw e;
  }

  return finish(false);
}

export async function runCronBatch(websiteId?: string, force = false, options: CronRunOptions = {}): Promise<CronExecutionResult> {
  return runCronJobs('all', websiteId, force, options);
}
