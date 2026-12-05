import { SyncJob } from '../types';
import { storage } from './storage';
import { runInsightEngine } from './insightEngine';
import { generateMonthlyActivities, hasGeneratedActivitiesForMonth } from './activityGenerator';
import { currentMonth, prevMonth } from '../utils/dates';
import { generateReportSnapshot } from './reportGenerator';
import { syncWebsiteGoogleData, googleApi } from './google';
import { checkKeywordRanks } from './rankTracker';

export interface CronExecutionResult {
  success: boolean;
  message: string;
  tasksRun: string[];
  totalRecordsProcessed: number;
  durationMs: number;
  jobs: SyncJob[];
}

const hoursSince = (iso?: string | null) => (iso ? (Date.now() - new Date(iso).getTime()) / 3600000 : Infinity);

/**
 * Runs the automation cycle in the browser of a signed-in user:
 * GA4 + Search Console refresh (daily), keyword rank checks (per website cadence),
 * insights/activity planning and the monthly report.
 */
export async function runCronJobs(
  taskType: 'all' | 'daily_sync' | 'keyword_tracking' | 'activity_gen' | 'report_gen' = 'all',
  websiteId?: string,
  force = false
): Promise<CronExecutionResult> {
  const startTime = Date.now();
  const websites = storage.getWebsites().filter(w => w.status === 'active' && (!websiteId || w.id === websiteId));
  const tasksRun: string[] = [];
  const jobsBefore = storage.getSyncJobs().length;
  let totalRecords = 0;
  let failures = 0;
  let googleReady: boolean | null = null;

  for (const site of websites) {
    if (taskType === 'all' || taskType === 'daily_sync') {
      const ga = storage.getGaConnections()[site.id];
      const gsc = storage.getGscConnections()[site.id];
      const configured = (ga?.propertyId && ga.status !== 'disconnected') || (gsc?.siteUrl && gsc.status !== 'disconnected');
      const last = [ga?.lastSyncedAt, gsc?.lastSyncedAt].filter(Boolean).sort()[0];
      if (configured && (force || hoursSince(last) >= 20)) {
        if (googleReady === null) googleReady = await googleApi.status().then(st => !!st.connected).catch(() => false);
        if (!googleReady) {
          failures++;
          tasksRun.push(`Google data sync skipped (${site.name}) — Google is not connected. Open Settings → Google.`);
        } else {
          const r = await syncWebsiteGoogleData(site);
          totalRecords += r.gscRows + r.ga4Rows;
          if (!r.ok) failures++;
          tasksRun.push(`Google data sync (${site.name})${r.ok ? '' : ' — ' + r.errors[0]?.message}`);
        }
      }
    }

    if (taskType === 'all' || taskType === 'keyword_tracking') {
      const cadence = site.rankTrackingCadence || 'weekly';
      const keywords = storage.getKeywords(site.id).filter(k => k.status === 'active');
      const lastTracked = keywords.map(k => k.lastTrackedAt).filter(Boolean).sort()[0] as string | undefined;
      const dueHours = cadence === 'monthly' ? 24 * 30 : 24 * 7;
      if (keywords.length && (force || (cadence !== 'on_demand' && hoursSince(lastTracked) >= dueHours))) {
        const r = await checkKeywordRanks(site, keywords);
        totalRecords += r.checked;
        if (r.errors.length && !r.checked) failures++;
        tasksRun.push(`Keyword rank check (${site.name}, ${r.checked} keywords)`);
      }
    }

    if (taskType === 'all' || taskType === 'activity_gen') {
      // Insights dedupe by a stable key (type + page/query + month), so re-running is safe.
      runInsightEngine(site.id);
      // Activity planning (may call a paid AI model) runs at most once per site per month,
      // unless the activity_gen task is requested explicitly.
      const month = currentMonth();
      const explicit = taskType === 'activity_gen';
      if (explicit || !hasGeneratedActivitiesForMonth(site.id, month)) {
        await generateMonthlyActivities(site.id, month, { oncePerMonth: !explicit }).catch(() => []);
        tasksRun.push(`Insights & activity planning ${month} (${site.name})`);
      }
    }

    if (taskType === 'all' || taskType === 'report_gen') {
      const month = prevMonth();
      if (!storage.getMonthlyReports(site.id).some(r => r.month === month)) {
        generateReportSnapshot(site, month);
        tasksRun.push(`Monthly report ${month} (${site.name})`);
      }
    }
  }

  if (taskType === 'all' && !websiteId) {
    const pruned = storage.pruneRetention();
    if (pruned) tasksRun.push(`Retention cleanup (${pruned} old rows removed)`);
  }

  return {
    success: failures === 0,
    message: tasksRun.length ? `Automation finished: ${tasksRun.length} task(s) run${failures ? `, ${failures} need attention` : ''}.` : 'Everything is up to date — nothing was due.',
    tasksRun,
    totalRecordsProcessed: totalRecords,
    durationMs: Date.now() - startTime,
    jobs: storage.getSyncJobs().slice(0, Math.max(0, storage.getSyncJobs().length - jobsBefore))
  };
}

export async function runCronBatch(websiteId?: string, force = false): Promise<CronExecutionResult> {
  return runCronJobs('all', websiteId, force);
}
