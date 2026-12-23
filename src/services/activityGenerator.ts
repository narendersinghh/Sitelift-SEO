import { Activity, ActivityType, EffortLevel, ImpactLevel, SyncJob } from '../types';
import { storage } from './storage';
import { currentPeriod } from './comparePeriod';
import { lastDataDate } from './siteTotals';
import { computeDecliningPages, defaultThresholds, projectDeclineOptions } from './decliningPagesEngine';
import { aiService } from './aiService';
import { currentMonth } from '../utils/dates';
import { stableHash } from './insightEngine';

const pathOf = (url?: string) => (url || '').replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$/, '') || '/';

/** Prefix of every auto-generated (rule or AI) activity id for a site + month. */
export const autoActivityPrefix = (websiteId: string, month: string) => `auto-${websiteId}-${month}-`;
/** Deterministic id: auto-<site>-<month>-<type>-<hash(path or keyword)>. */
const autoActivityId = (websiteId: string, month: string, type: string, subject: string) =>
  `${autoActivityPrefix(websiteId, month)}${type}-${stableHash(subject.trim().toLowerCase())}`;
/** Persisted per-site marker (a sync-log entry) recording that a month was already generated. */
const markerJobId = (websiteId: string, month: string) => `auto-actgen-${websiteId}-${month}`;

/** True when auto-generation already ran for this site + month (marker job or auto activities exist). */
export function hasGeneratedActivitiesForMonth(websiteId: string, month: string): boolean {
  const prefix = autoActivityPrefix(websiteId, month);
  if (storage.getActivities(websiteId).some(a => a.id.startsWith(prefix))) return true;
  return storage.getSyncJobs(websiteId).some(j => j.id === markerJobId(websiteId, month));
}

export interface GenerateActivitiesOptions {
  /** Skip entirely if this site + month was already generated (used by the automation cycle). */
  oncePerMonth?: boolean;
}

/**
 * Creates suggested activities for a month from insights / declining pages (or AI when enabled).
 * Auto-created tasks are 'suggested' (a person approves them) and have deterministic ids, so
 * re-running never duplicates them.
 */
export async function generateMonthlyActivities(
  websiteId: string,
  monthStr: string = currentMonth(),
  options: GenerateActivitiesOptions = {}
): Promise<Activity[]> {
  if (options.oncePerMonth && hasGeneratedActivitiesForMonth(websiteId, monthStr)) {
    return storage.getActivities(websiteId);
  }

  const existingActivities = storage.getActivities(websiteId);
  const insights = storage.getInsights(websiteId);
  const keywords = storage.getKeywords(websiteId);
  const websites = storage.getWebsites();
  const currentWebsite = websites.find(w => w.id === websiteId) || {
    id: websiteId,
    name: 'Target Website',
    domain: 'example.com',
    brandTerms: ['example'],
    timezone: 'UTC',
    status: 'active' as const,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  const ld = lastDataDate(websiteId);
  const per = currentPeriod([ld.ga, ld.gsc].filter(Boolean).sort().pop() || '');
  const { items: decliningPages } = computeDecliningPages(websiteId, projectDeclineOptions(websiteId, per, defaultThresholds(websiteId)));

  const existingIds = new Set(existingActivities.map(a => a.id));
  const existingTitles = new Set(existingActivities.map(a => a.title.toLowerCase()));
  const saveUnique = (list: Activity[]) => {
    const added: Activity[] = [];
    list.forEach(a => {
      if (existingIds.has(a.id) || existingTitles.has(a.title.toLowerCase())) return;
      existingIds.add(a.id);
      existingTitles.add(a.title.toLowerCase());
      storage.saveActivity(a);
      added.push(a);
    });
    return added;
  };
  const markGenerated = (count: number) => {
    const now = new Date().toISOString();
    const job: SyncJob = {
      id: markerJobId(websiteId, monthStr),
      websiteId,
      jobType: 'monthly_activity_gen',
      status: 'completed',
      startedAt: now,
      endedAt: now,
      lastSyncedDate: monthStr,
      attempts: 1,
      recordsProcessed: count
    };
    storage.saveSyncJob(job);
  };

  // 1. Try generating with AI Engine if configured
  const aiTasks = await aiService.generateTasks({
    website: currentWebsite,
    monthStr,
    decliningPages,
    keywords,
    insights
  });

  if (aiTasks.length > 0) {
    // AI output is a suggestion: never auto-approve it.
    const added = saveUnique(
      aiTasks.map(a => ({
        ...a,
        id: autoActivityId(websiteId, monthStr, `ai-${a.type}`, a.relatedPageUrl ? pathOf(a.relatedPageUrl) : a.relatedKeyword || a.title),
        month: monthStr,
        status: 'suggested' as const
      }))
    );
    markGenerated(added.length);
    return storage.getActivities(websiteId);
  }

  // 2. Deterministic rule-based task generation
  const newActivities: Activity[] = [];
  const nowStr = new Date().toISOString();

  // From active critical & high insights
  insights
    .filter(i => i.status === 'active' && (i.severity === 'critical' || i.severity === 'high'))
    .forEach(ins => {
      let actType: ActivityType = 'content_refresh';
      let title = `Refresh content for ${ins.relatedPageUrl || 'target page'}`;
      let description = ins.description;
      let effort: EffortLevel = 'medium';
      let impact: ImpactLevel = ins.severity === 'critical' ? 'critical' : 'high';

      if (ins.type === 'ranking_drop') {
        actType = 'title_meta_improvement';
        title = `Optimize Title, H1 & content depth for query "${ins.relatedKeyword || 'target keyword'}"`;
        description = `Target ranking recovery for ${ins.relatedKeyword}. Add missing semantic subtopics, improve internal link anchor density.`;
        effort = 'low';
      } else if (ins.type === 'traffic_decline') {
        actType = 'content_refresh';
        title = `Pillar refresh & update for ${ins.relatedPageUrl ? ins.relatedPageUrl.replace(/^https?:\/\/[^/]+/, '') : 'page'}`;
        description = `Audit intent drift, modernize examples, add actionable step-by-step checklists or interactive assets.`;
        effort = 'medium';
      } else if (ins.type === 'ctr_opportunity') {
        actType = 'ctr_optimization';
        title = `CTR optimization: Revise snippet & title tag for "${ins.relatedKeyword}"`;
        description = `Test a more compelling title and meta description (year, pricing hook, benefits) to improve CTR.`;
        effort = 'low';
      }

      newActivities.push({
        id: autoActivityId(websiteId, monthStr, actType, ins.relatedPageUrl ? pathOf(ins.relatedPageUrl) : ins.relatedKeyword || ins.id),
        websiteId,
        title,
        description,
        type: actType,
        priority: ins.severity === 'critical' ? 'critical' : 'high',
        effort,
        impact,
        relatedPageUrl: ins.relatedPageUrl,
        relatedKeyword: ins.relatedKeyword,
        month: monthStr,
        status: 'suggested',
        dueDate: `${monthStr}-28`,
        sourceInsightId: ins.id,
        createdAt: nowStr
      });
    });

  // From top declining commercial pages
  decliningPages
    .filter(dp => dp.priorityLevel === 'critical' || dp.priorityLevel === 'high')
    .slice(0, 2)
    .forEach(dp => {
      newActivities.push({
        id: autoActivityId(websiteId, monthStr, 'internal_linking-dp', dp.cleanPath),
        websiteId,
        title: `Technical & Internal Linking Audit for ${dp.cleanPath}`,
        description: `${dp.lossMetric === 'clicks' ? 'Search clicks' : 'Organic sessions'} fell ${dp.dropPercentage}% (−${dp.absoluteLoss.toLocaleString()}) in ${per.label} vs ${per.prevLabel}. Check Core Web Vitals, fix internal redirect chains, and place 5 contextual inbound internal links.`,
        type: 'internal_linking',
        priority: 'high',
        effort: 'low',
        impact: 'high',
        relatedPageUrl: dp.pageUrl,
        relatedKeyword: dp.topLosingQueries[0]?.query,
        month: monthStr,
        status: 'suggested',
        dueDate: `${monthStr}-25`,
        createdAt: nowStr
      });
    });

  // Deduplicate against existing by deterministic id and title
  const added = saveUnique(newActivities);
  markGenerated(added.length);

  return storage.getActivities(websiteId);
}
