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
 * Check if the background automation batch is due to run.
 * Runs automatically every 24 hours (or if no run has occurred today).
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

  // Run automatically if it hasn't run in the last 6 hours, or if date changed
  const lastDate = new Date(lastRunStr).toISOString().slice(0, 10);
  const todayDate = new Date().toISOString().slice(0, 10);

  return hoursSinceLastRun >= 20 || lastDate !== todayDate;
}

/**
 * Executes the full automated background cycle with zero user configuration.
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
    const result = await runCronBatch(undefined, forced);
    const settings = storage.getGlobalSettings();
    storage.saveGlobalSettings({
      ...settings,
      lastAutomatedCronRun: new Date().toISOString()
    });
    return result;
  } catch (err) {
    console.error('[Automation Runner] Error executing automated background batch:', err);
    return null;
  } finally {
    isAutomationRunning = false;
  }
}

/**
 * Starts the automatic, self-running background scheduler.
 * No configuration required — runs out-of-the-box.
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

  // Next scheduled run estimation
  const nextRun = new Date();
  nextRun.setHours(24, 0, 0, 0); // Next midnight

  return {
    isActive: true,
    lastRunAt,
    nextScheduledRun: nextRun.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' (Daily Midnight)',
    totalRunsCount: jobs.length
  };
}
