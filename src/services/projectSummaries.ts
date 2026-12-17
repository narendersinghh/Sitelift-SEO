import { storage, ProjectSummary, ProjectSummaryPeriod } from './storage';
import { computeDecliningPages } from './decliningPagesEngine';
import { gaTotals, gscTotals } from './siteTotals';
import { declineOptions, ResolvedPeriod } from './comparePeriod';
import { fingerprint } from './fingerprint';

/**
 * Overview numbers of projects that are not open. Only the open project's data is in the browser, so the
 * all-projects table uses a small summary per project, kept on the server and shared by everyone. A summary
 * belongs to one version of the project's data (the server changes the version whenever its data is written)
 * and to one comparison period plus the settings that change the numbers; anything else is worked out again.
 */

const MAX_PERIODS = 6;

/** Key of a period's numbers: the dates and everything else that changes them for this project. */
export function summaryKey(siteId: string, period: ResolvedPeriod): string {
  const site = storage.getWebsites().find(w => w.id === siteId);
  const deps = JSON.stringify([storage.getGlobalSettings().seoChannels || null, storage.getCategoryRules(siteId), site || null, storage.getHiddenPagePaths(siteId).length]);
  return [period.from, period.to, period.prevFrom, period.prevTo, fingerprint(deps).toString(36)].join('|');
}

/** Work out a project's numbers for the period (its data must be loaded). */
export function computePeriod(siteId: string, period: ResolvedPeriod): ProjectSummaryPeriod {
  const ga = gaTotals(siteId, period.from, period.to);
  const gaPrev = gaTotals(siteId, period.prevFrom, period.prevTo);
  const sc = gscTotals(siteId, period.from, period.to);
  const scPrev = gscTotals(siteId, period.prevFrom, period.prevTo);
  const d = computeDecliningPages(siteId, declineOptions(period)).summary;
  return {
    sessions: ga.sessions,
    sessionsPrev: gaPrev.has ? gaPrev.sessions : null,
    clicks: sc.clicks,
    clicksPrev: scPrev.has ? scPrev.clicks : null,
    declining: d ? d.totalDecliningPages : null,
    loss: d ? d.totalTrafficLoss : null
  };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Keep a project's numbers for the period (only saved when something changed). Its data must be loaded. */
export function recordSummary(siteId: string, period: ResolvedPeriod, numbers: ProjectSummaryPeriod): void {
  if (!storage.isSiteLoaded(siteId)) return;
  const version = storage.siteVersion(siteId);
  const key = summaryKey(siteId, period);
  const prev = storage.getProjectSummary(siteId);
  const totalSessions = storage.getSeoPageMetrics(siteId).reduce((a, m) => a + (m.sessions || 0), 0);
  const totalClicks = storage.getGscMetrics(siteId).reduce((a, m) => a + (m.clicks || 0), 0);
  const keep = prev && prev.version === version ? prev.periods : {};
  if (prev && prev.version === version && same(keep[key], numbers) && prev.totalSessions === totalSessions && prev.totalClicks === totalClicks) return;
  const periods: Record<string, ProjectSummaryPeriod> = {};
  Object.keys(keep).filter(k => k !== key).slice(-(MAX_PERIODS - 1)).forEach(k => (periods[k] = keep[k]));
  periods[key] = numbers;
  const next: ProjectSummary = { version, at: new Date().toISOString(), totalSessions, totalClicks, periods };
  storage.saveProjectSummary(siteId, next);
}

/** Stored numbers for the period when they are still current (versions: from storage.fetchSiteVersions). */
export function storedPeriod(siteId: string, period: ResolvedPeriod, versions: Record<string, string> | null): ProjectSummaryPeriod | null {
  const s = storage.getProjectSummary(siteId);
  if (!s || (versions && s.version !== (versions[siteId] || ''))) return null;
  return s.periods[summaryKey(siteId, period)] || null;
}

/** Stored all-time totals (Projects page) when current; null when the project was never summarized or changed since. */
export function storedTotals(siteId: string, versions: Record<string, string> | null): { sessions: number; clicks: number } | null {
  const s = storage.getProjectSummary(siteId);
  if (!s || (versions && s.version !== (versions[siteId] || ''))) return null;
  return { sessions: s.totalSessions, clicks: s.totalClicks };
}

/**
 * Bring the numbers of projects that are not open up to date, one project at a time in the background: each one's
 * data is downloaded, summarized and let go again. onDone is called after each project.
 */
export function refreshSummaries(siteIds: string[], period: ResolvedPeriod, onDone: (siteId: string, ok: boolean) => void): () => void {
  let stop = false;
  (async () => {
    for (const id of siteIds) {
      if (stop) return;
      let ok = true;
      try {
        await storage.withSite(id, async () => {
          await new Promise(r => setTimeout(r, 0)); // let the screen paint between projects
          if (stop) return;
          recordSummary(id, period, computePeriod(id, period));
        });
      } catch {
        ok = false;
      }
      if (!stop) onDone(id, ok);
    }
  })();
  return () => {
    stop = true;
  };
}
