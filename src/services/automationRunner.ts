import { storage } from './storage';
import { runCronBatch, CronExecutionResult } from './cronEngine';

let automationTimer: NodeJS.Timeout | null = null;
let isAutomationRunning = false;

export interface AutomationStatus {
  isActive: boolean;
  lastRunAt: string | null;
  nextScheduledRun: string;
  totalRunsCount: number;
  lastRunResult?: CronExecutionResult;
}

/**
 * Check if the automation batch is due to run.
 * The batch runs in the browser while someone has Sitelift open: at most once per (UTC) day,
 * or after 20 hours. Each task inside it has its own cadence (Google sync daily, ranks per site cadence,
 * activity planning monthly, the report once per month).
 */
export function isAutomationDue(): boolean {
  const settings = storage.getGlobalSettings();
  if (settings.autoCronEnabled === false) {
    return false;
  }

  const lastRunStr = settings.lastAutomatedCronRun;
  if (!lastRunStr) {
    return true;
  }

  const lastRun = new Date(lastRunStr).getTime();
  const now = Date.now();
  const hoursSinceLastRun = (now - lastRun) / (1000 * 60 * 60);

  // Run if it hasn't run in the last 20 hours, or if the (UTC) date changed
  const lastDate = new Date(lastRunStr).toISOString().slice(0, 10);
  const todayDate = new Date().toISOString().slice(0, 10);

  return hoursSinceLastRun >= 20 || lastDate !== todayDate;
}

/**
 * Executes the automation cycle. Returns null when it did not start (already running / not due).
 * If the session ends during the run (logout or a 401), the run stops and nothing more is saved.
 */
export async function triggerAutomatedRun(forced: boolean = false): Promise<CronExecutionResult | null> {
  if (isAutomationRunning) {
    return null;
  }

  if (!forced && !isAutomationDue()) {
    return null;
  }

  isAutomationRunning = true;
  try {
    const authId = storage.getAuthUser()?.id;
    if (!authId) return null;
    const result = await runCronBatch(undefined, forced);
    // Never write settings after logout / session expiry (or into another user's workspace).
    if (result.aborted || storage.getAuthUser()?.id !== authId) return result;
    const settings = storage.getGlobalSettings();
    storage.saveGlobalSettings({
      ...settings,
      lastAutomatedCronRun: new Date().toISOString()
    });
    return result;
  } catch (err: any) {
    console.error('[Automation Runner] Error executing automated background batch:', err);
    const message = err?.message || 'Automation run failed.';
    return { success: false, message: 'Automation run failed.', tasksRun: [], skipped: [], errors: [message], totalRecordsProcessed: 0, durationMs: 0, jobs: [] };
  } finally {
    isAutomationRunning = false;
  }
}

/**
 * Starts the in-browser scheduler: checks shortly after the app loads and then every 10 minutes
 * whether the batch is due. Nothing runs while no one has Sitelift open.
 */
export function initAutomationRunner(): () => void {
  if (automationTimer) {
    clearInterval(automationTimer);
  }

  // Initial check shortly after app boots
  setTimeout(() => {
    triggerAutomatedRun();
  }, 2500);

  // Periodic heartbeat every 10 minutes
  automationTimer = setInterval(() => {
    triggerAutomatedRun();
  }, 10 * 60 * 1000);

  return () => {
    if (automationTimer) {
      clearInterval(automationTimer);
      automationTimer = null;
    }
  };
}

/**
 * Returns current status of background automations.
 */
export function getAutomationStatus(): AutomationStatus {
  const settings = storage.getGlobalSettings();
  const jobs = storage.getSyncJobs();
  const lastRunAt = settings.lastAutomatedCronRun || (jobs[0]?.startedAt ?? null);

  // Next due: 20 hours after the last run or the next UTC date change, whichever comes first.
  // It only runs while someone has Sitelift open.
  let nextScheduledRun = 'Next time Sitelift is opened';
  if (settings.autoCronEnabled === false) {
    nextScheduledRun = 'Automation is turned off';
  } else if (settings.lastAutomatedCronRun) {
    const last = new Date(settings.lastAutomatedCronRun);
    const after20h = last.getTime() + 20 * 3600000;
    const nextUtcDay = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), last.getUTCDate() + 1);
    const next = new Date(Math.min(after20h, nextUtcDay));
    nextScheduledRun =
      next.getTime() <= Date.now()
        ? 'Due now (runs while Sitelift is open)'
        : next.toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' (while Sitelift is open)';
  }

  return {
    isActive: settings.autoCronEnabled !== false,
    lastRunAt,
    nextScheduledRun,
    totalRunsCount: jobs.length
  };
}
