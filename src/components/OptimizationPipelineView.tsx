import React, { useState, useMemo, useId } from 'react';
import {
  TrendingUp,
  Activity as ActivityIcon,
  CheckCircle2,
  Clock,
  ExternalLink,
  Search,
  Plus,
  Tag,
  FileSpreadsheet,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Info,
  Calendar,
  User,
  Sparkles,
  CheckCircle,
  BarChart3,
  Layers,
  X
} from 'lucide-react';
import {
  Website,
  ActivityType,
  ActivityStatus,
  DecliningPageItem,
  OptimizationPipelineItem
} from '../types';
import {
  computeOptimizationPipeline,
  convertPipelineItemToDecliningPageItem
} from '../services/optimizationPipelineEngine';
import { storage } from '../services/storage';
import { addDays, dateText, today } from '../utils/dates';
import { downloadCsvRows } from '../utils/csv';
import { ChangeCell, PositionCell, StackCell, fmt, signed, th, td } from './ui/metrics';
import { Modal } from './ui/Modal';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can } from '../services/permissions';
import { assigneeName, type Assignee } from '../services/assignees';
import { AssigneeSelect } from './ui/AssigneeSelect';

/** Host without scheme, port, path or a leading "www.", lower-cased. */
const bareHost = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');

/**
 * Accepts a path ("/blog/post") or a URL on the website's own domain (with or without www).
 * Returns the full URL to store, or an error message.
 */
const normalizeTargetUrl = (input: string, domain: string): { url: string } | { error: string } => {
  const raw = input.trim();
  const siteHost = bareHost(domain);
  if (!raw) return { error: 'Enter a page path or URL.' };
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    return { url: `https://${siteHost}${raw}` };
  }
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return { error: 'This is not a valid URL or path.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'Only http(s) URLs or paths starting with "/" are allowed.' };
  if (bareHost(u.hostname) !== siteHost) {
    return { error: `Only pages on ${siteHost} (with or without www) can be planned here.` };
  }
  return { url: `${u.protocol}//${u.host}${u.pathname || '/'}${u.search}` };
};

/** The pipeline's sprint types, all valid ActivityType values. */
const SPRINT_TYPES: { value: ActivityType; label: string }[] = [
  { value: 'content_refresh', label: 'Content Refresh' },
  { value: 'title_meta_improvement', label: 'Title / Meta Tag Optimization' },
  { value: 'internal_linking', label: 'Internal Linking Expansion' },
  { value: 'ctr_optimization', label: 'CTR / Featured Snippet Optimization' },
  { value: 'technical_review', label: 'Technical / Schema / CWV Fix' },
  { value: 'keyword_targeting', label: 'Keyword Targeting' },
  { value: 'cannibalization_fix', label: 'Cannibalization Fix' },
  { value: 'conversion_optimization', label: 'Conversion Optimization' }
];

/** Change line of a before/after tile; nothing to compare until the work is done and new data came in. */
const Delta = ({ measured, change, pct }: { measured?: boolean; change: number; pct: number }) =>
  measured ? (
    <div className={`text-[12px] font-bold mt-0.5 ${change === 0 ? 'text-slate-500' : change > 0 ? 'text-emerald-700' : 'text-rose-700'}`}>{signed(change)} ({signed(Number(pct), 1, '%')})</div>
  ) : (
    <div className="text-[12px] text-slate-500 mt-0.5">Not measured yet</div>
  );

interface OptimizationPipelineViewProps {
  website: Website;
  onOpenPageDetail: (item: DecliningPageItem) => void;
  onNavigateToCategoryRules?: () => void;
  onNavigateToActivities?: () => void;
}

export const OptimizationPipelineView: React.FC<OptimizationPipelineViewProps> = ({
  website,
  onOpenPageDetail,
  onNavigateToCategoryRules,
  onNavigateToActivities
}) => {
  const canEdit = can('keywords');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBucket, setSelectedBucket] = useState('all');
  const [selectedOutcome, setSelectedOutcome] = useState('all');
  const [selectedStage, setSelectedStage] = useState('all');
  const [sortBy, setSortBy] = useState<'traffic_gain' | 'date_recent' | 'activities_count' | 'rank_gain'>('traffic_gain');

  // Selected item for the Details / History Popup Modal
  const [selectedDetailItem, setSelectedDetailItem] = useState<OptimizationPipelineItem | null>(null);

  // New Activity Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [targetUrlInput, setTargetUrlInput] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskType, setTaskType] = useState<ActivityType>('content_refresh');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [taskAssignee, setTaskAssignee] = useState<Assignee>({});
  const [taskPlannedDate, setTaskPlannedDate] = useState(() => today());
  const [taskNotes, setTaskNotes] = useState('');
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [targetUrlError, setTargetUrlError] = useState('');
  const detailTitleId = useId();
  const addTitleId = useId();

  // Tasks can also change on other screens (or in another session)
  const tasksVer = storage.dataVersion('sitelift_activities');
  const filtersOn = selectedBucket !== 'all' || selectedOutcome !== 'all' || selectedStage !== 'all' || !!searchQuery.trim();

  // Compute pipeline data
  const pipelineData = useMemo(() => {
    return computeOptimizationPipeline(website.id, {
      bucketFilter: selectedBucket,
      outcomeFilter: selectedOutcome,
      stageFilter: selectedStage,
      searchQuery,
      sortBy
    });
  }, [website.id, selectedBucket, selectedOutcome, selectedStage, searchQuery, sortBy, refreshTrigger, tasksVer]);

  const { items, allBuckets, summary } = pipelineData;

  // Outcome counts over all tracked pages (not just the filtered list), so the pills stay stable.
  const outcomeCounts = useMemo(() => {
    const all = computeOptimizationPipeline(website.id).items;
    return {
      positive: all.filter(i => i.outcome === 'positive_win').length,
      measuring: all.filter(i => i.outcome === 'measuring').length,
      needsIteration: all.filter(i => i.outcome === 'negative_regression').length
    };
  }, [website.id, refreshTrigger, tasksVer]);

  const handleOpenAddModal = (prefillUrl?: string) => {
    if (prefillUrl) {
      setTargetUrlInput(prefillUrl);
      setTaskTitle(`Content & SEO refresh for ${prefillUrl.replace(/^https?:\/\/[^/]+/, '')}`);
    } else {
      setTargetUrlInput('');
      setTaskTitle('');
    }
    setTargetUrlError('');
    setShowAddModal(true);
  };

  const handleSaveActivity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUrlInput.trim() || !taskTitle.trim()) return;
    const target = normalizeTargetUrl(targetUrlInput, website.domain);
    if ('error' in target) {
      setTargetUrlError(target.error);
      return;
    }
    setTargetUrlError('');
    const targetUrl = target.url;

    const newActivity = {
      id: `act-pipe-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      websiteId: website.id,
      title: taskTitle.trim(),
      description: `Optimization sprint for ${targetUrl}`,
      type: taskType,
      priority: taskPriority,
      effort: 'medium' as const,
      impact: taskPriority === 'critical' ? ('critical' as const) : ('high' as const),
      relatedPageUrl: targetUrl,
      month: (taskPlannedDate || today()).slice(0, 7),
      status: 'approved' as const,
      assignedUserId: taskAssignee.assignedUserId,
      assignedUser: taskAssignee.assignedUser,
      dueDate: addDays(taskPlannedDate || today(), 14),
      plannedDate: taskPlannedDate || today(),
      notes: taskNotes,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newActivity);
    setShowAddModal(false);
    setTaskTitle('');
    setTaskNotes('');
    setRefreshTrigger(prev => prev + 1);

    // Update popup detail if it was open
    if (selectedDetailItem) {
      const updated = computeOptimizationPipeline(website.id);
      const matched = updated.items.find(i => i.id === selectedDetailItem.id);
      if (matched) setSelectedDetailItem(matched);
    }
  };

  const handleQuickStatusChange = (activityId: string, newStatus: ActivityStatus) => {
    const allActivities = storage.getActivities(website.id);
    const found = allActivities.find(a => a.id === activityId);
    if (!found) return;
    const target = { ...found };

    target.status = newStatus;
    const nowStr = today();
    if (newStatus === 'in_progress' && !target.startedDate) {
      target.startedDate = nowStr;
    }
    target.completedDate = newStatus === 'completed' ? nowStr : undefined;
    storage.saveActivity(target);
    setRefreshTrigger(prev => prev + 1);

    if (selectedDetailItem) {
      setTimeout(() => {
        const updated = computeOptimizationPipeline(website.id);
        // no tasks left on the page (the last one was dismissed): close its details
        setSelectedDetailItem(updated.items.find(i => i.id === selectedDetailItem.id) || null);
      }, 50);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'URL',
      'Category Bucket',
      'Stage',
      'Outcome',
      'Activities Count',
      'Baseline Sessions',
      'Current Sessions',
      'Sessions Lift',
      'Sessions Lift %',
      'Baseline Clicks',
      'Current Clicks',
      'Baseline Rank',
      'Current Rank',
      'First Planned Date',
      'Last Activity Date'
    ];

    const rows = items.map(i => [
      i.pageUrl,
      i.category,
      i.stage,
      i.outcome,
      i.activitiesCount,
      i.metrics.baselineSessions,
      i.metrics.currentSessions,
      i.metrics.sessionsChange,
      `${i.metrics.sessionsChangePct}%`,
      i.metrics.baselineClicks,
      i.metrics.currentClicks,
      i.metrics.baselinePosition || '', // 0 = no data
      i.metrics.currentPosition || '',
      i.firstPlannedDate,
      i.lastActivityDate
    ]);

    downloadCsvRows(`optimization-pipeline-${website.domain}-${today()}.csv`, headers, rows);
  };

  const getBucketColor = (cat: string) => {
    const c = cat.toLowerCase();
    if (c.includes('blog') || c.includes('article')) return 'bg-cyan-50 text-cyan-800 border-cyan-200';
    if (c.includes('feature') || c.includes('product')) return 'bg-blue-50 text-blue-800 border-blue-200';
    if (c.includes('price') || c.includes('plan')) return 'bg-amber-50 text-amber-800 border-amber-200';
    if (c.includes('compare') || c.includes('vs')) return 'bg-purple-50 text-purple-800 border-purple-200';
    if (c.includes('doc') || c.includes('guide')) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
    return 'bg-slate-100 text-slate-700 border-slate-200';
  };

  return (
    <div className="space-y-6">
      
      {/* Header with Title, Description, and Action Buttons Directly Underneath */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-blue-50 border border-blue-200 rounded-xl text-blue-600">
              <TrendingUp className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
              Optimization Pipeline
              <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                {summary.totalUrls} tracked {summary.totalUrls === 1 ? 'page' : 'pages'}
              </span>
            </h1>
          </div>
          <p className="text-xs text-slate-500 max-w-3xl">
            Track pages undergoing optimization sprints, record multi-activity milestone dates, and verify before-and-after traffic lift.
          </p>
        </div>

        {/* Buttons cleanly positioned under Title & Description */}
        <div className="flex items-center gap-2.5 flex-wrap pt-2 border-t border-slate-100">
          {onNavigateToCategoryRules && (
            <button
              onClick={onNavigateToCategoryRules}
              className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-purple-800 bg-purple-50 hover:bg-purple-100 border border-purple-200 transition flex items-center gap-1.5 shadow-xs"
            >
              <Tag className="w-3.5 h-3.5 text-purple-600" />
              Category Rules
            </button>
          )}

          <button
            onClick={handleExportCsv}
            className="px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 transition flex items-center gap-1.5 shadow-xs"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Export CSV
          </button>

          {canEdit && (
          <button
            onClick={() => handleOpenAddModal()}
            className="px-4 py-1.5 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 shadow-sm transition flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            Plan New Optimization
          </button>
          )}
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 shadow-xs">
          <div className="flex items-center justify-between text-blue-800 text-xs font-bold uppercase tracking-wider mb-1">
            <span>Optimized URLs</span>
            <Layers className="w-4 h-4 text-blue-600" />
          </div>
          <div className="text-2xl font-extrabold text-blue-950">{summary.totalUrls}</div>
          <div className="text-xs text-blue-700/80 mt-1 font-medium">
            <span className="text-blue-900 font-bold">{summary.totalActivitiesTracked} {summary.totalActivitiesTracked === 1 ? 'activity' : 'activities'}</span> tracked
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 shadow-xs">
          <div className="flex items-center justify-between text-emerald-800 text-xs font-bold uppercase tracking-wider mb-1">
            <span>Win Rate</span>
            <CheckCircle className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="text-2xl font-extrabold text-emerald-900">{summary.measuredCount ? `${summary.winRatePct}%` : 'n/a'}</div>
          <div className="text-xs text-emerald-700 mt-1 font-semibold">
            {summary.measuredCount ? <><span className="text-emerald-900 font-bold">{summary.positiveWinsCount} of {summary.measuredCount}</span> measured {summary.measuredCount === 1 ? 'page' : 'pages'}</> : 'Nothing measured yet'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-purple-50/70 border border-purple-200 shadow-xs">
          <div className="flex items-center justify-between text-purple-800 text-xs font-bold uppercase tracking-wider mb-1">
            <span>Traffic Lift</span>
            <TrendingUp className="w-4 h-4 text-purple-600" />
          </div>
          <div className="text-2xl font-extrabold text-purple-900">
            {summary.measuredCount ? signed(summary.netSessionsGained) : 'n/a'}
          </div>
          <div className="text-xs text-purple-700/80 mt-1 font-medium">
            {summary.measuredCount ? 'Sessions gained in 28 days' : 'Nothing measured yet'}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-cyan-50/70 border border-cyan-200 shadow-xs">
          <div className="flex items-center justify-between text-cyan-800 text-xs font-bold uppercase tracking-wider mb-1">
            <span>In-Flight Work</span>
            <Clock className="w-4 h-4 text-cyan-600" />
          </div>
          <div className="text-2xl font-extrabold text-cyan-950">{summary.inProgressCount}</div>
          <div className="text-xs text-cyan-700/80 mt-1 font-medium">
            <span className="text-cyan-900 font-bold">Active sprints</span> in progress
          </div>
        </div>
      </div>

      {/* Category Filter Pills & Search/Select Bar */}
      <div className="space-y-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
        {/* Multi-Colored Category Pills */}
        <CapsuleTabs
          label={<span className="inline-flex items-center gap-1 uppercase tracking-wider"><Tag className="w-3.5 h-3.5 text-blue-600" />Category:</span>}
          value={selectedBucket}
          onChange={setSelectedBucket}
          tabs={[
            { id: 'all', label: 'All Categories', count: summary.totalUrls },
            ...allBuckets.map(b => ({ id: b.category, label: b.category, count: b.count }))
          ]}
        />

        {/* Multi-Colored Outcome Pills */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
          <CapsuleTabs
            label="Outcome:"
            value={selectedOutcome}
            onChange={setSelectedOutcome}
            tabs={[
              { id: 'all', label: 'All Outcomes' },
              { id: 'positive_win', label: 'Positive Wins', dotClassName: 'bg-emerald-500', count: outcomeCounts.positive },
              { id: 'measuring', label: 'Measuring', dotClassName: 'bg-cyan-500', count: outcomeCounts.measuring },
              { id: 'negative_regression', label: 'Needs Iteration', dotClassName: 'bg-rose-500', count: outcomeCounts.needsIteration }
            ]}
          />
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pt-2 border-t border-slate-100">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Search tracked pages"
              placeholder="Search pages, keywords or tasks"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="w-full bg-slate-50 border border-slate-300 rounded-xl pl-10 pr-4 py-2 text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white transition"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <select
              aria-label="Stage"
              value={selectedStage}
              onChange={e => setSelectedStage(e.target.value)}
              className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Stages</option>
              <option value="completed">Completed</option>
              <option value="in_progress">In Progress</option>
              <option value="planned">Planned</option>
            </select>

            <select
              aria-label="Sort by"
              value={sortBy}
              onChange={e => setSortBy(e.target.value as any)}
              className="bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:border-blue-500"
            >
              <option value="traffic_gain">Sort: Traffic Lift</option>
              <option value="rank_gain">Sort: Rank Lift</option>
              <option value="date_recent">Sort: Recent Activity</option>
              <option value="activities_count">Sort: Activities Count</option>
            </select>
          </div>
        </div>
      </div>

      {/* Clean 1-Row URL Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="p-3.5 bg-slate-50/70 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <span className="text-xs font-bold text-slate-800">
            Optimized Pages & Outcome Verification ({items.length})
          </span>
          <span className="text-[12px] text-slate-500">
            Click a row to see its results and history
          </span>
        </div>

        {items.length === 0 ? (
          <div className="p-12 text-center text-slate-400 space-y-3">
            <Layers className="w-8 h-8 mx-auto text-slate-300" />
            <div className="text-sm font-semibold text-slate-800">{filtersOn ? 'No pages match these filters' : 'No pages tracked yet'}</div>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              {filtersOn ? 'Clear the filters to see every tracked page.' : 'A page shows up here once a task is planned for it. Its results are measured after the task is completed.'}
            </p>
            {filtersOn ? (
              <button type="button" onClick={() => { setSelectedBucket('all'); setSelectedOutcome('all'); setSelectedStage('all'); setSearchQuery(''); }} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold">Clear filters</button>
            ) : canEdit && (
            <button
              onClick={() => handleOpenAddModal()}
              className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 shadow-sm"
            >
              <Plus className="w-3.5 h-3.5" />
              Plan New Optimization
            </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className={th}>Page</th>
                  <th className={th + ' hidden sm:table-cell'}>Status</th>
                  <th className={th + ' text-right'} title="Sessions in the last 28 days vs the 28 days before the work started">Sessions</th>
                  <th className={th + ' text-right hidden md:table-cell'} title="Average Google position (lower is better)">Position</th>
                  <th className={th + ' w-20'}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {items.map(item => {
                  const status =
                    item.outcome === 'positive_win' ? { label: 'Win', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', Icon: TrendingUp }
                    : item.outcome === 'negative_regression' ? { label: 'Needs iteration', cls: 'bg-rose-50 text-rose-800 border-rose-200', Icon: AlertTriangle }
                    : item.stage === 'completed' ? { label: 'Measuring', cls: 'bg-amber-50 text-amber-800 border-amber-200', Icon: Clock }
                    : item.stage === 'in_progress' ? { label: 'In progress', cls: 'bg-blue-50 text-blue-800 border-blue-200', Icon: ActivityIcon }
                    : { label: 'Planned', cls: 'bg-slate-100 text-slate-700 border-slate-200', Icon: Clock };
                  const badge = (
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[12px] font-semibold border whitespace-nowrap ${status.cls}`} title={item.outcomeLabel}>
                      <status.Icon className="w-3 h-3" />{status.label}
                    </span>
                  );
                  return (
                    <tr key={item.id} onClick={() => setSelectedDetailItem(item)} className="hover:bg-blue-50/40 transition-colors cursor-pointer">
                      <td className={td + ' max-w-0 w-full'}>
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 truncate" title={item.cleanPath}>{item.cleanPath}</span>
                          <a href={item.pageUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="shrink-0 text-slate-300 hover:text-blue-600" aria-label="Open page">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5 min-w-0 text-[11px] text-slate-500">
                          <span className="sm:hidden">{badge}</span>
                          <span className={`px-1.5 rounded font-semibold border shrink-0 ${getBucketColor(item.category)}`}>{item.category}</span>
                          <span className="shrink-0">{item.activitiesCount} {item.activitiesCount === 1 ? 'task' : 'tasks'} · {dateText(item.lastActivityDate || item.firstPlannedDate)}</span>
                          {item.primaryKeyword && <span className="text-blue-700 font-mono truncate" title={item.primaryKeyword}>↳ {item.primaryKeyword}</span>}
                        </div>
                      </td>
                      <td className={td + ' hidden sm:table-cell'}>{badge}</td>
                      <td className={td}>
                        {item.measured ? <ChangeCell cur={item.metrics.currentSessions} prev={item.metrics.baselineSessions} showPct /> : <StackCell main={fmt(item.metrics.currentSessions || item.metrics.baselineSessions || null)} sub="not measured" />}
                      </td>
                      <td className={td + ' hidden md:table-cell'}>
                        <PositionCell cur={item.metrics.currentPosition} prev={item.metrics.baselinePosition} />
                      </td>
                      <td className={td + ' text-right whitespace-nowrap'} onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => onOpenPageDetail(convertPipelineItemToDecliningPageItem(item, website.id))}
                          className="p-1.5 rounded-lg text-blue-700 bg-blue-50 hover:bg-blue-600 hover:text-white transition"
                          title="Diagnose & research"
                          aria-label="Diagnose and research"
                        >
                          <Sparkles className="w-4 h-4" />
                        </button>
                        {canEdit && (
                        <button
                          onClick={() => handleOpenAddModal(item.pageUrl)}
                          className="p-1.5 ml-1 rounded-lg text-emerald-700 bg-emerald-50 hover:bg-emerald-600 hover:text-white transition"
                          title="Add another optimization task"
                          aria-label="Add another optimization task"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* POPUP 1: URL Detail & Milestones Popup Modal */}
      {selectedDetailItem && (
        <Modal
          onClose={() => setSelectedDetailItem(null)}
          labelledBy={detailTitleId}
          className="bg-white border border-slate-200 rounded-2xl max-w-3xl shadow-2xl text-slate-800"
          bodyClassName="p-4 sm:p-6 space-y-5 custom-scrollbar"
          closeButtonClassName="top-3 right-3 sm:top-5 sm:right-5"
        >
            {/* Modal Header */}
            <div className="flex items-start justify-between border-b border-slate-200 pb-4 pr-10">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`inline-flex items-center whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-lg text-xs font-bold border ${getBucketColor(selectedDetailItem.category)}`}>
                    {selectedDetailItem.category}
                  </span>
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    {({ planned: 'Planned', in_progress: 'In progress', completed: 'Completed', measuring: 'Measuring' } as Record<string, string>)[selectedDetailItem.stage]}
                  </span>
                  {selectedDetailItem.outcome === 'positive_win' && (
                    <span className="whitespace-nowrap shrink-0 px-2.5 py-0.5 rounded-lg text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" />
                      Win ({signed(Number(selectedDetailItem.metrics.sessionsChangePct),1,'%')})
                    </span>
                  )}
                </div>
                <h3 id={detailTitleId} className="text-base font-bold text-slate-900 font-mono flex items-center gap-2 pt-1 min-w-0">
                  <span className="truncate" title={selectedDetailItem.cleanPath}>{selectedDetailItem.cleanPath}</span>
                  <a
                    href={selectedDetailItem.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-slate-400 hover:text-blue-600"
                    aria-label="Open page in a new tab"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </h3>
              </div>
            </div>

            {/* Before vs After Impact Grid */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-3">
              <div className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-emerald-600" />
                Before and after the work
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs">
                  <div className="text-[12px] text-slate-500 font-medium">Organic Sessions</div>
                  <div className="text-base font-extrabold text-slate-900 mt-1">
                    {fmt(selectedDetailItem.metrics.currentSessions || (selectedDetailItem.measured ? 0 : null))}
                  </div>
                  <Delta measured={selectedDetailItem.measured} change={selectedDetailItem.metrics.sessionsChange} pct={selectedDetailItem.metrics.sessionsChangePct} />
                </div>

                <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs">
                  <div className="text-[12px] text-slate-500 font-medium">Search Clicks</div>
                  <div className="text-base font-extrabold text-slate-900 mt-1">
                    {fmt(selectedDetailItem.metrics.currentClicks || (selectedDetailItem.measured ? 0 : null))}
                  </div>
                  <Delta measured={selectedDetailItem.measured} change={selectedDetailItem.metrics.clicksChange} pct={selectedDetailItem.metrics.clicksChangePct} />
                </div>

                <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs">
                  <div className="text-[12px] text-slate-500 font-medium">Avg SERP Position</div>
                  <div className="text-base font-extrabold text-slate-900 mt-1 font-mono">
                    {selectedDetailItem.metrics.currentPosition > 0 ? `#${fmt(selectedDetailItem.metrics.currentPosition, 1)}` : 'n/a'}
                  </div>
                  <div className="text-[12px] text-slate-500 font-bold mt-0.5">
                    Baseline: {selectedDetailItem.metrics.baselinePosition > 0 ? `#${fmt(selectedDetailItem.metrics.baselinePosition, 1)}` : 'n/a'}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-slate-200 shadow-xs">
                  <div className="text-[12px] text-slate-500 font-medium">CTR</div>
                  <div className="text-base font-extrabold text-slate-900 mt-1">
                    {selectedDetailItem.metrics.currentImpressions > 0 ? `${fmt(selectedDetailItem.metrics.currentCtr, 2)}%` : 'n/a'}
                  </div>
                  <div className="text-[12px] text-slate-500 mt-0.5 font-medium">
                    Baseline: {selectedDetailItem.metrics.baselineImpressions > 0 ? `${fmt(selectedDetailItem.metrics.baselineCtr, 2)}%` : 'n/a'}
                  </div>
                </div>
              </div>
            </div>

            {/* Timeline of Multi-Activity Lifecycle Dates */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-blue-600" />
                  Optimization Sprints & Milestone Dates ({selectedDetailItem.timeline.length})
                </div>
                {canEdit && (
                <button
                  onClick={() => {
                    handleOpenAddModal(selectedDetailItem.pageUrl);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 text-xs font-bold transition flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Add Next Sprint
                </button>
                )}
              </div>

              <div className="space-y-2.5">
                {selectedDetailItem.timeline.map(event => (
                  <div
                    key={event.id}
                    className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900">
                          {event.title}
                        </span>
                        <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.2 rounded text-[11px] uppercase font-bold bg-slate-100 text-slate-700 border border-slate-300">
                          {event.type.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-[12px] text-slate-500 flex-wrap">
                        <span className="flex items-center gap-1">
                          <User className="w-3 h-3 text-slate-400" />
                          {assigneeName(event) || 'Unassigned'}
                        </span>
                        <span>•</span>
                        <span>Planned: <strong className="text-slate-800 ">{dateText(event.plannedDate)}</strong></span>
                        {event.completedDate && (
                          <>
                            <span>•</span>
                            <span className="text-emerald-700 font-semibold">Completed: <strong>{dateText(event.completedDate)}</strong></span>
                          </>
                        )}
                      </div>
                      {event.notes && <p className="text-[12px] text-slate-600 whitespace-pre-line break-words">{event.notes}</p>}
                    </div>

                    {/* Status Changer */}
                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {canEdit ? (
                      <select
                        value={event.status}
                        onChange={e => handleQuickStatusChange(event.activityId, e.target.value as any)}
                        aria-label={`Status of ${event.title}`}
                        className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-700 focus:outline-none focus:border-blue-500"
                      >
                        <option value="suggested">Suggested</option>
                        <option value="approved">Approved / Planned</option>
                        <option value="in_progress">In Progress</option>
                        <option value="completed">Completed</option>
                        <option value="ignored">Dismissed</option>
                      </select>
                      ) : (
                        <span className="inline-flex items-center whitespace-nowrap shrink-0 bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-700">
                          {({ suggested: 'Suggested', approved: 'Approved / Planned', in_progress: 'In Progress', completed: 'Completed', ignored: 'Dismissed' } as Record<string, string>)[event.status] || event.status}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-between gap-2 flex-wrap pt-3 border-t border-slate-200">
              <button
                onClick={() => {
                  const decliningItem = convertPipelineItemToDecliningPageItem(selectedDetailItem, website.id);
                  setSelectedDetailItem(null);
                  onOpenPageDetail(decliningItem);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition flex items-center gap-1.5 shadow-sm"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Launch Deep Research & Diagnostic Planner
              </button>

              <button
                onClick={() => setSelectedDetailItem(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition"
              >
                Close
              </button>
            </div>
        </Modal>
      )}

      {/* POPUP 2: Plan New Optimization Activity Modal */}
      {showAddModal && (
        <Modal
          onClose={() => setShowAddModal(false)}
          labelledBy={addTitleId}
          className="bg-white border border-slate-200 rounded-2xl max-w-xl shadow-2xl text-slate-800"
          bodyClassName="p-4 sm:p-6 space-y-4"
          closeButtonClassName="top-4 right-4 sm:top-6 sm:right-6"
        >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 pr-10">
              <div className="flex items-center gap-2 min-w-0">
                <div className="shrink-0 p-2 rounded-lg bg-blue-50 text-blue-600 border border-blue-200">
                  <Plus className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id={addTitleId} className="text-sm font-bold text-slate-900">Plan Optimization Sprint</h3>
                  <p className="text-[12px] text-slate-500">Queue a new SEO initiative for this URL.</p>
                </div>
              </div>
            </div>

            <form onSubmit={handleSaveActivity} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Target Page URL <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder={`https://${website.domain}/blog/your-guide`}
                  value={targetUrlInput}
                  onChange={e => {
                    setTargetUrlInput(e.target.value);
                    setTargetUrlError('');
                  }}
                  aria-invalid={!!targetUrlError}
                  aria-describedby={targetUrlError ? `${addTitleId}-url-error` : undefined}
                  className={`w-full bg-slate-50 border rounded-xl px-3.5 py-2 text-xs font-mono text-slate-900 placeholder-slate-400 focus:outline-none focus:bg-white ${
                    targetUrlError ? 'border-rose-400 focus:border-rose-500' : 'border-slate-300 focus:border-blue-500'
                  }`}
                />
                {targetUrlError ? (
                  <p id={`${addTitleId}-url-error`} role="alert" className="mt-1 text-[12px] font-semibold text-rose-700">{targetUrlError}</p>
                ) : (
                  <p className="mt-1 text-[12px] text-slate-500">A path like /blog/guide or a URL on {bareHost(website.domain)}.</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Activity Title <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Refresh 2026 stats, expand FAQs & update schema"
                  value={taskTitle}
                  onChange={e => setTaskTitle(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Sprint Type</label>
                  <select
                    value={taskType}
                    onChange={e => setTaskType(e.target.value as any)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500"
                  >
                    {SPRINT_TYPES.map(t => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                  <select
                    value={taskPriority}
                    onChange={e => setTaskPriority(e.target.value as any)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:border-blue-500"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Planned Sprint Date</label>
                  <input
                    type="date"
                    value={taskPlannedDate}
                    onChange={e => setTaskPlannedDate(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label htmlFor="pipeline-task-assignee" className="block text-xs font-semibold text-slate-700 mb-1">Assignee</label>
                  <AssigneeSelect
                    id="pipeline-task-assignee"
                    value={taskAssignee}
                    websiteId={website.id}
                    onChange={setTaskAssignee}
                    className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Execution Notes</label>
                <textarea
                  rows={2}
                  value={taskNotes}
                  onChange={e => setTaskNotes(e.target.value)}
                  placeholder="Add target queries, competitor references, or specific checklist items..."
                  className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-500 hover:text-slate-800 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition shadow-sm"
                >
                  Save & Queue Activity
                </button>
              </div>
            </form>
        </Modal>
      )}

    </div>
  );
};
