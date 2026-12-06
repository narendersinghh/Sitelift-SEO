import { storage } from './storage';
import { api, ApiError } from './api';
import type { CronExecutionResult } from './cronEngine';

let automationTimer: NodeJS.Timeout | null = null;
let isAutomationRunning = false;

export interface AutomationStatus {
  isActive: boolean;
  lastRunAt: string | null;
  nextScheduledRun: string;
  totalRunsCount: number;
  lastRunResult?: CronExecutionResult;
}

/* --------------------------- Server scheduler --------------------------- */

export type ServerCronTrigger = 'cli' | 'url' | 'app' | 'visit';

export interface ServerCronResult {
  status: 'ok' | 'partial' | 'failed' | 'already_running' | 'disabled';
  summary: string;
  trigger: ServerCronTrigger;
  tasksRun: string[];
  skipped: string[];
  errors: string[];
  deferred: number;
  records: number;
  didWork: boolean;
  durationMs: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface ServerCronRun {
  startedAt: string;
  finishedAt: string;
  /** When several idle runs in a row are folded into one line: the first of them. */
  firstStartedAt?: string;
  trigger: ServerCronTrigger;
  status: ServerCronResult['status'];
  summary: string;
  durationMs: number;
  tasks: number;
  skipped: number;
  errors: number;
  didWork: boolean;
  repeat?: number;
}

export interface ServerCronStatus {
  enabled: boolean;
  syncHour: number;
  timezone: string;
  running: boolean;
  /** The hourly cron job (or cron URL) called in within the last 3 hours. */
  automatic: boolean;
  lastScheduledAt: string | null;
  lastScheduledTrigger: ServerCronTrigger | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastTrigger: ServerCronTrigger | null;
  /** End of the last run that changed data (synced, checked ranks or pruned rows). */
  lastWorkAt: string | null;
  lastResult: ServerCronResult | null;
  runs: ServerCronRun[];
  nextDailySyncAt: string;
  googleSyncAvailable: boolean;
  serverTime: string;
  /** Full administrator: may run, configure and see the cron URL. */
  canManage: boolean;
  cronUrl?: string;
  cliCommand?: string;
}

let statusCache: { at: number; value: ServerCronStatus | null } | null = null;
const statusListeners = new Set<(s: ServerCronStatus) => void>();

function remember(s: ServerCronStatus) {
  statusCache = { at: Date.now(), value: s };
  statusListeners.forEach(l => l(s));
  return s;
}

/**
 * Status of the server scheduler. Returns null when it can't be read (an older server without it,
 * no network). `maxAgeMs` reuses a recent answer. Never signs the user out on a 401.
 */
export async function fetchServerCronStatus(maxAgeMs = 0): Promise<ServerCronStatus | null> {
  if (maxAgeMs > 0 && statusCache && Date.now() - statusCache.at < maxAgeMs) return statusCache.value;
  try {
    return remember(await api<ServerCronStatus>('cron/status', { silent401: true }));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    statusCache = { at: Date.now(), value: null };
    return null;
  }
}

/** Called with every fresh scheduler status (from any screen). */
export function onServerCronStatus(fn: (s: ServerCronStatus) => void): () => void {
  statusListeners.add(fn);
  return () => statusListeners.delete(fn);
}

export const serverCron = {
  status: fetchServerCronStatus,
  /** Full admins: run the server tasks now. */
  runNow: async (body: { force?: boolean; websiteId?: string } = {}) => {
    const r = await api<{ success: boolean; result: ServerCronResult; status: ServerCronStatus }>('cron/run-now', { body });
    remember(r.status);
    return r;
  },
  saveSettings: async (body: { syncHour?: number; enabled?: boolean }) => remember((await api<{ status: ServerCronStatus }>('cron/settings', { body })).status),
  rotateToken: async () => remember((await api<{ status: ServerCronStatus }>('cron/rotate-token', { body: {} })).status)
};

/* ------------------------- Fresh state tracking ------------------------- */

let stateLoadedAt = Date.now();
const reloadListeners = new Set<() => void>();

/** When the browser last loaded the workspace from the server (client clock). */
export const getStateLoadedAt = () => stateLoadedAt;

export function onStateReloaded(fn: () => void): () => void {
  reloadListeners.add(fn);
  return () => reloadListeners.delete(fn);
}

/** Save pending changes, then load the workspace again (picks up what the server scheduler wrote). */
export async function reloadWorkspaceState(): Promise<void> {
  await storage.flush();
  await storage.load();
  stateLoadedAt = Date.now();
  reloadListeners.forEach(l => l());
}

/* ------------------------------ Browser part ------------------------------ */

/**
 * Check if the browser part of the automation is due.
 * It runs while someone has Sitelift open: at most once per (UTC) day, or after 20 hours.
 * Each task inside it has its own cadence (Google sync daily, ranks per site cadence,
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

const serverLines = (r: ServerCronResult) => ({
  tasksRun: r.tasksRun.map(t => `Server: ${t}`),
  skipped: r.skipped.map(t => `Server: ${t}`),
  errors: r.errors.map(t => `Server: ${t}`)
});

/**
 * Executes the automation cycle. Returns null when it did not start (already running / not due).
 * If the session ends during the run (logout or a 401), the run stops and nothing more is saved.
 *
 * When the server scheduler runs automatically, the browser leaves the Google sync, rank checks and
 * retention cleanup to it and only prepares insights, activity plans and monthly reports.
 * A manual run (`forced`) by a full administrator runs the server tasks on the server first, reloads
 * the workspace so the browser works on the fresh data, then runs the browser part.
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
    const started = Date.now();

    let server: ServerCronStatus | null = null;
    try {
      server = await fetchServerCronStatus(forced ? 0 : 5 * 60 * 1000);
    } catch {
      return { success: false, aborted: true, message: 'Automation stopped: your session ended.', tasksRun: [], skipped: [], errors: [], totalRecordsProcessed: 0, durationMs: 0, jobs: [] };
    }

    let serverResult: ServerCronResult | null = null;
    let skipServerTasks = false;
    const notes: string[] = [];
    if (server && forced && server.canManage) {
      try {
        serverResult = (await serverCron.runNow({ force: true })).result;
      } catch (e: any) {
        if (e instanceof ApiError && e.status === 401) {
          return { success: false, aborted: true, message: 'Automation stopped: your session ended.', tasksRun: [], skipped: [], errors: [], totalRecordsProcessed: 0, durationMs: 0, jobs: [] };
        }
        notes.push(`The server scheduler could not run (${e?.message || 'error'}), so this browser ran the data tasks.`);
      }
      if (serverResult?.status === 'already_running') {
        skipServerTasks = true;
        notes.push('The server scheduler is already running. Data syncs and rank checks finish there.');
      } else if (serverResult) {
        skipServerTasks = true;
        if (storage.getAuthUser()?.id !== authId) return null;
        await reloadWorkspaceState();
      }
    } else if (server && server.enabled && server.automatic) {
      skipServerTasks = true;
      if (forced) notes.push('Data syncs and rank checks run on the server automatically; this run prepared insights, activity plans and reports.');
    }

    // The browser engine (sync, insights, activity plans, monthly report snapshot) loads only when a run is due.
    const { runCronBatch } = await import('./cronEngine');
    const result = await runCronBatch(undefined, forced, { skipServerTasks });
    if (serverResult && serverResult.status !== 'already_running') {
      const s = serverLines(serverResult);
      result.tasksRun = [...s.tasksRun, ...result.tasksRun];
      result.skipped = [...s.skipped, ...result.skipped];
      result.errors = [...s.errors, ...result.errors];
      result.totalRecordsProcessed += serverResult.records || 0;
      result.success = !result.aborted && !result.errors.length && !result.skipped.length;
      if (!result.aborted) {
        const ran = result.tasksRun.length;
        result.message = ran || result.skipped.length
          ? `Automation finished: ${ran} ${ran === 1 ? 'task' : 'tasks'} run${result.errors.length ? `, ${result.errors.length} failed` : ''}${result.skipped.length ? `, ${result.skipped.length} skipped` : ''}.`
          : 'Everything is up to date. Nothing was due.';
      }
      if (serverResult.deferred) notes.push(`${serverResult.deferred} server ${serverResult.deferred === 1 ? 'task' : 'tasks'} did not fit in this run and continue in the next scheduled run.`);
    }
    result.durationMs = Date.now() - started;
    if (notes.length) result.notes = [...(result.notes || []), ...notes];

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
 * Starts the in-browser part of the automation: checks shortly after the app loads and then every
 * 10 minutes whether it is due. The data tasks run on the server when its scheduler is set up.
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
 * Returns current status of the in-browser automation.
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
