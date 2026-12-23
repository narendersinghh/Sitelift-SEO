import React, { useId, useRef, useState } from 'react';
import {
  X,
  ExternalLink,
  TrendingDown,
  Activity as ActivityIcon,
  PlusCircle,
  BarChart2,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Sparkles,
  Search,
  Award,
  ShieldAlert,
  ArrowRight,
  SplitSquareVertical
} from 'lucide-react';
import { DecliningPageItem, ActivityType, Website } from '../types';
import { storage } from '../services/storage';
import { today, addDays, currentMonth } from '../utils/dates';
import { fmt, signed, signedPct, ChangeCell, PositionCell, th, td } from './ui/metrics';
import { Modal } from './ui/Modal';
import { CapsuleTabs, capsuleTabPanelProps } from './ui/CapsuleTabs';
import { rangeLabel } from '../services/comparePeriod';
import { can } from '../services/permissions';
import { usePageSplit, analyseSplit, SplitQuery, SplitSeg } from '../services/pageBrandSplit';

interface PageDetailModalProps {
  item: DecliningPageItem | null;
  website: Website;
  onClose: () => void;
  onActivityCreated: () => void;
}

export const PageDetailModal: React.FC<PageDetailModalProps> = ({
  item,
  website,
  onClose,
  onActivityCreated
}) => {
  const canPlan = can('keywords');
  const [activeTab, setActiveTab] = useState<'comparison' | 'branded' | 'non_branded' | 'action_plan'>('comparison');
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState(() => {
    if (!item) return '';
    // The loss as a positive number ("recover 3,222 sessions"), whatever sign the caller used.
    const lost = Math.abs(Math.round(item.absoluteLoss || 0));
    return `Refresh & modernize ${item.cleanPath}${lost > 0 ? ` to recover ${lost.toLocaleString()} ${item.lossMetric === 'clicks' ? 'search clicks' : 'sessions'}` : ''}`;
  });
  const [taskType, setTaskType] = useState<ActivityType>('content_refresh');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [taskDueDate, setTaskDueDate] = useState(() => addDays(today(), 14));
  const [taskNotes, setTaskNotes] = useState(
    item && item.topLosingQueries.length ? `Focus on search queries: ${item.topLosingQueries.map(q => q.query).slice(0, 3).join(', ')}.` : ''
  );
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState('');
  // Titles being saved right now (a ref, so a fast double click cannot slip past before re-render).
  const savingTitles = useRef<Set<string>>(new Set());
  const [, setScheduledVersion] = useState(0);
  const titleId = useId();
  const tabBase = `pd-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { split, loading: splitLoading, error: splitError } = usePageSplit(website, item);
  const [showAllQ, setShowAllQ] = useState(false);

  if (!item) return null;

  const month = currentMonth();
  const normTitle = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();
  /** An activity with the same title for this page already exists for this month. */
  const isAlreadyScheduled = (title: string) => {
    const t = normTitle(title);
    return storage
      .getActivities(website.id)
      .some(a => a.month === month && a.relatedPageUrl === item.pageUrl && normTitle(a.title) === t);
  };

  const research = item.research;
  const totC = split?.total.clicks ?? item.currentClicks;
  const totPC = split?.total.prevClicks ?? item.previousClicks;
  const totI = split?.total.imp ?? item.currentImpressions;
  const totPI = split?.total.prevImp ?? item.previousImpressions;
  const hasGsc = totI > 0 || totPI > 0 || totC > 0 || totPC > 0;
  /** "4.2%" or "n/a" when there were no impressions (CTR undefined). */
  const pctOrDash = (v: number, impressions: number) => (impressions > 0 ? `${fmt(v, 2)}%` : 'n/a');
  const posOrDash = (v: number) => (v > 0 ? `#${fmt(v, 1)}` : 'n/a');
  const ctrCell = (cur: number, prev: number, curImp: number, prevImp: number) =>
    curImp > 0 && prevImp > 0 ? (
      <ChangeCell cur={Number(cur)} prev={Number(prev)} d={1} suffix="%" />
    ) : (
      <div className="text-right font-mono text-slate-700">
        {curImp > 0 ? `${fmt(cur, 1)}%` : 'n/a'}
        <div className="text-[11px] text-slate-400">prev {prevImp > 0 ? `${fmt(prev, 1)}%` : 'n/a'}</div>
      </div>
    );

  const handleCreateActivity = (e: React.FormEvent) => {
    e.preventDefault();
    const title = taskTitle.trim();
    if (!title || isSaving || isSaved || savingTitles.current.has(normTitle(title))) return;
    if (isAlreadyScheduled(title)) {
      setFormError('A task with this title is already planned for this page this month.');
      return;
    }
    setFormError('');
    setIsSaving(true);
    savingTitles.current.add(normTitle(title));
    const newAct = {
      id: `act-p-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      title,
      description: `Targeting root-cause traffic decline on ${item.cleanPath}. Action: ${item.suggestedAction}`,
      type: taskType,
      priority: taskPriority,
      effort: 'medium' as const,
      impact: item.priorityLevel === 'critical' ? ('critical' as const) : ('high' as const),
      relatedPageUrl: item.pageUrl,
      relatedKeyword: item.topLosingQueries[0]?.query,
      month,
      status: 'approved' as const,
      dueDate: taskDueDate,
      notes: taskNotes,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newAct);
    setIsSaving(false);
    setIsSaved(true);
    setTimeout(() => {
      savingTitles.current.delete(normTitle(title));
      setIsSaved(false);
      setShowTaskForm(false);
      onActivityCreated();
    }, 1000);
  };

  const planTitle = (planItem: { title: string }) => `${planItem.title} on ${item.cleanPath}`;

  const handleQuickAddPlanItem = (planItem: { title: string; category: string; action: string }) => {
    const title = planTitle(planItem);
    const key = normTitle(title);
    if (savingTitles.current.has(key) || isAlreadyScheduled(title)) return;
    savingTitles.current.add(key);
    setScheduledVersion(v => v + 1);
    const newAct = {
      id: `act-plan-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      title,
      description: planItem.action,
      type: (planItem.category === 'CTR Optimization' ? 'ctr_optimization' : 'content_refresh') as ActivityType,
      priority: 'high' as const,
      effort: 'medium' as const,
      impact: 'high' as const,
      relatedPageUrl: item.pageUrl,
      relatedKeyword: item.topLosingQueries[0]?.query,
      month,
      status: 'approved' as const,
      dueDate: addDays(today(), 14),
      notes: `Root cause: ${research?.primaryFactorLabel || 'Traffic decline'}`,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newAct);
    savingTitles.current.delete(key);
    setScheduledVersion(v => v + 1);
    onActivityCreated();
  };

  const getPriorityColor = (level: string) => {
    switch (level) {
      case 'critical':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      case 'high':
        return 'bg-amber-50 text-amber-700 border-amber-200';
      case 'medium':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      default:
        return 'bg-slate-50 text-slate-700 border-slate-200';
    }
  };

  const allQ = split?.queries || [];
  const brandedQueries = allQ.filter(q => q.isBranded);
  const nonBrandedQueries = allQ.filter(q => !q.isBranded);
  const analysis = split ? analyseSplit(split) : null;
  const pctOf = (c: number, i: number) => (i > 0 ? (c / i) * 100 : 0);
  const trendBadge = (t: 'declining' | 'growing' | 'stable') => (
    <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] font-bold px-2 py-0.5 rounded-full border normal-case tracking-normal ${t === 'declining' ? 'bg-rose-50 text-rose-700 border-rose-200' : t === 'growing' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-50 text-slate-600 border-slate-200'}`}>{t === 'stable' ? 'steady' : t}</span>
  );
  const sourceNote = (
    <span className="text-[12px] text-slate-500" data-testid="split-source">
      {splitLoading ? 'Reading this page live from Search Console…' : split?.source === 'live' ? 'Live from Search Console: every query Google reports for this page' : splitError ? `From the last sync (live read failed: ${splitError})` : 'From the last sync'}
    </span>
  );
  /** KPI strip and query table for one segment (branded or non-branded). */
  const segmentPanel = (kind: 'branded' | 'non_branded', seg: SplitSeg, list: SplitQuery[]) => {
    const isB = kind === 'branded';
    const label = isB ? 'Branded' : 'Non-brand';
    const col = isB ? 'text-blue-700' : 'text-purple-700';
    const shown = showAllQ ? list : list.slice(0, 25);
    return (
      <div {...capsuleTabPanelProps(tabBase, kind)} className="space-y-6 animate-in fade-in duration-150">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className={`text-[11px] font-bold uppercase tracking-wider mb-1 ${col}`}>{label} Clicks</div>
            <ChangeCell cur={seg.clicks} prev={seg.prevClicks} showPct />
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className={`text-[11px] font-bold uppercase tracking-wider mb-1 ${col}`}>{label} Impressions</div>
            <ChangeCell cur={seg.imp} prev={seg.prevImp} showPct />
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className={`text-[11px] font-bold uppercase tracking-wider mb-1 ${col}`}>{label} CTR</div>
            {ctrCell(pctOf(seg.clicks, seg.imp), pctOf(seg.prevClicks, seg.prevImp), seg.imp, seg.prevImp)}
          </div>
          <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
            <div className={`text-[11px] font-bold uppercase tracking-wider mb-1 ${col}`}>{label} Avg Position</div>
            <PositionCell cur={seg.pos} prev={seg.prevPos} />
            <div className="text-[11px] text-slate-500 mt-1 text-right">{fmt(seg.queries)} queries (prev {fmt(seg.prevQueries)})</div>
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h4 className="min-w-0 text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
              {isB ? <Sparkles className="w-4 h-4 text-purple-600 shrink-0" /> : <Search className="w-4 h-4 text-purple-600 shrink-0" />}
              {isB ? 'Branded' : 'Non-branded'} queries: clicks and impressions
            </h4>
            {sourceNote}
          </div>
          {list.length === 0 ? (
            <div className="p-8 bg-white rounded-2xl border border-slate-200 text-center text-xs text-slate-500 shadow-xs">
              No {isB ? 'branded' : 'non-branded'} queries reported for this page in these periods.{split && (split.hidden.imp || split.hidden.prevImp) ? ' Google keeps some queries hidden (anonymised); they are in the "Not attributed to a query" column on the first tab.' : ''}
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-x-auto bg-white shadow-xs">
              <table className="w-full text-left text-xs" data-testid={`${kind}-queries`}>
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr>
                    <th className={th}><span className="hidden sm:inline">{isB ? 'Branded' : 'Non-branded'} </span>query</th>
                    <th className={`${th} text-right`}>Clicks</th>
                    <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
                    <th className={`${th} text-right`}>Position</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {shown.map(q => (
                    <tr key={q.query} className="hover:bg-slate-50 transition-colors">
                      <td className={`${td} max-w-0 w-full`}><div className={`font-bold break-words sm:truncate ${isB ? 'text-blue-700' : 'text-slate-900'}`} title={q.query}>{q.query}</div></td>
                      <td className={td}><ChangeCell cur={q.clicks} prev={q.prevClicks} /></td>
                      <td className={td + ' hidden sm:table-cell'}><ChangeCell cur={q.imp} prev={q.prevImp} /></td>
                      <td className={td}><PositionCell cur={q.pos} prev={q.prevPos} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.length > 25 && (
                <button type="button" onClick={() => setShowAllQ(v => !v)} className="w-full px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 border-t border-slate-200">
                  {showAllQ ? 'Show top 25' : `Show all ${list.length.toLocaleString()} queries`}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <Modal
      onClose={onClose}
      labelledBy={titleId}
      layout="custom"
      className="bg-white border border-slate-200 rounded-3xl max-w-5xl shadow-2xl"
      closeButtonClassName="top-3 right-3 sm:top-4 sm:right-4"
    >
        
        {/* Modal Header */}
        <div className="pl-4 sm:pl-6 pr-14 py-4 border-b border-slate-200 flex items-center justify-between shrink-0 bg-slate-50 rounded-t-3xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden sm:block shrink-0 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-600">
              <TrendingDown className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <h3 id={titleId} className="text-base font-bold text-slate-900 truncate max-w-full sm:max-w-lg">{item.cleanPath}</h3>
                <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold">
                  {item.pageCategory}
                </span>
                <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2.5 py-0.5 rounded-full border uppercase font-bold ${getPriorityColor(item.priorityLevel)}`}>
                  {item.priorityLevel} · {item.priorityScore}
                </span>
              </div>
              <a
                href={item.pageUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-blue-600 hover:underline flex items-center gap-1 mt-0.5 font-mono min-w-0"
              >
                <span className="truncate">{item.pageUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
              {item.dateRangeLabel && (
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {item.windows ? `${rangeLabel(item.windows[0], item.windows[1])} vs ${rangeLabel(item.windows[2], item.windows[3])}` : item.dateRangeLabel}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-white shrink-0">
          <CapsuleTabs
            ariaLabel="Page diagnosis sections"
            idBase={tabBase}
            value={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'comparison', label: 'Brand vs Non-Brand', icon: SplitSquareVertical },
              { id: 'branded', label: 'Branded Queries', icon: Sparkles, count: brandedQueries.length },
              { id: 'non_branded', label: 'Non-Branded Queries', icon: Search, count: nonBrandedQueries.length },
              { id: 'action_plan', label: 'Remediation Roadmap', icon: Award }
            ]}
          />
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0 bg-[#f0f5fa]">
          
          {/* TAB 1: SIDE BY SIDE COMPARISON */}
          {activeTab === 'comparison' && research && (
            <div {...capsuleTabPanelProps(tabBase, 'comparison')} className="space-y-6 animate-in fade-in duration-150">
              
              {/* Overall Summary Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 [&>:last-child]:col-span-2 lg:[&>:last-child]:col-span-1">
                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Organic Sessions</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{item.currentSessions.toLocaleString()}</div>
                  <div className={`text-xs font-bold mt-0.5 ${item.currentSessions < item.previousSessions ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {item.previousSessions > 0 ? <>{signed(item.currentSessions - item.previousSessions)} ({signedPct(((item.currentSessions - item.previousSessions) / item.previousSessions) * 100)})</> : 'n/a'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Prev: {item.previousSessions.toLocaleString()}</div>
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs" data-testid="pd-clicks">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">GSC Clicks</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{hasGsc ? totC.toLocaleString() : 'n/a'}</div>
                  {hasGsc ? (
                    <>
                      <div className={`text-xs font-bold mt-0.5 ${totC < totPC ? 'text-rose-600' : 'text-emerald-600'}`}>{signed(totC - totPC)} clicks</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">Prev: {totPC.toLocaleString()}</div>
                    </>
                  ) : (
                    <div className="text-xs text-slate-500 mt-0.5">No Search Console data yet</div>
                  )}
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs" data-testid="pd-impressions">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">GSC Impressions</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{hasGsc ? totI.toLocaleString() : 'n/a'}</div>
                  {hasGsc && (
                    <>
                      <div className={`text-xs font-bold mt-0.5 ${totI < totPI ? 'text-rose-600' : 'text-emerald-600'}`}>{signed(totI - totPI)} impressions</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">Prev: {totPI.toLocaleString()}</div>
                    </>
                  )}
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Overall CTR</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{pctOrDash(pctOf(totC, totI), totI)}</div>
                  <div className="text-xs text-slate-500 mt-0.5">Prev: {pctOrDash(pctOf(totPC, totPI), totPI)}</div>
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Avg SERP Position</div>
                  <div className="text-xl font-bold text-slate-900 mt-1">{posOrDash(split?.total.pos ?? item.currentAvgPosition)}</div>
                  <div className="text-xs text-slate-500 mt-0.5">Prev: {posOrDash(split?.total.prevPos ?? item.previousAvgPosition)}</div>
                </div>
              </div>

              {/* Comprehensive Metric Comparison Matrix */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-xs" data-testid="brand-split">
                <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <h4 className="min-w-0 text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <SplitSquareVertical className="w-4 h-4 text-blue-600 shrink-0" />
                    Branded vs Non-Branded: clicks and impressions
                  </h4>
                  {sourceNote}
                </div>

                {!hasGsc || !split ? (
                  <div className="p-6 text-center text-xs text-slate-500">{!hasGsc ? 'No Search Console data for this page in these periods.' : 'Loading…'}</div>
                ) : (
                <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 border-b border-slate-200">
                    <tr>
                      <th className={`${th} sticky left-0 z-10 bg-slate-100`}>Metric</th>
                      <th className={`${th} text-right text-blue-800`}><span className="inline-flex items-center gap-1.5">Branded {analysis && trendBadge(analysis.brand)}</span></th>
                      <th className={`${th} text-right text-purple-800`}><span className="inline-flex items-center gap-1.5">Non-branded {analysis && trendBadge(analysis.non)}</span></th>
                      <th className={`${th} text-right text-amber-800 bg-amber-50/60`} title="Clicks and impressions Search Console reports for the page but not for any query: anonymised and very rare searches. Lost when filtering by query, so they cannot be split into branded or non-branded.">Not attributed to a query</th>
                      <th className={`${th} text-right text-slate-900 bg-slate-200/60`}>Page total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    <tr data-testid="split-clicks"><td className={`${td} sticky left-0 z-10 bg-white font-bold text-slate-800`}>Clicks</td><td className={td}><ChangeCell cur={split.brand.clicks} prev={split.brand.prevClicks} showPct /></td><td className={td}><ChangeCell cur={split.non.clicks} prev={split.non.prevClicks} showPct /></td><td className={`${td} bg-amber-50/40`}><ChangeCell cur={split.hidden.clicks} prev={split.hidden.prevClicks} showPct /></td><td className={`${td} bg-slate-50`}><ChangeCell cur={split.total.clicks} prev={split.total.prevClicks} showPct /></td></tr>
                    <tr data-testid="split-impressions"><td className={`${td} sticky left-0 z-10 bg-white font-bold text-slate-800`}>Impressions</td><td className={td}><ChangeCell cur={split.brand.imp} prev={split.brand.prevImp} showPct /></td><td className={td}><ChangeCell cur={split.non.imp} prev={split.non.prevImp} showPct /></td><td className={`${td} bg-amber-50/40`}><ChangeCell cur={split.hidden.imp} prev={split.hidden.prevImp} showPct /></td><td className={`${td} bg-slate-50`}><ChangeCell cur={split.total.imp} prev={split.total.prevImp} showPct /></td></tr>
                    <tr><td className={`${td} sticky left-0 z-10 bg-white font-bold text-slate-800`}>CTR</td><td className={td}>{ctrCell(pctOf(split.brand.clicks, split.brand.imp), pctOf(split.brand.prevClicks, split.brand.prevImp), split.brand.imp, split.brand.prevImp)}</td><td className={td}>{ctrCell(pctOf(split.non.clicks, split.non.imp), pctOf(split.non.prevClicks, split.non.prevImp), split.non.imp, split.non.prevImp)}</td><td className={`${td} bg-amber-50/40`}>{ctrCell(pctOf(split.hidden.clicks, split.hidden.imp), pctOf(split.hidden.prevClicks, split.hidden.prevImp), split.hidden.imp, split.hidden.prevImp)}</td><td className={`${td} bg-slate-50`}>{ctrCell(pctOf(split.total.clicks, split.total.imp), pctOf(split.total.prevClicks, split.total.prevImp), split.total.imp, split.total.prevImp)}</td></tr>
                    <tr><td className={`${td} sticky left-0 z-10 bg-white font-bold text-slate-800`}>Avg position</td><td className={td}><PositionCell cur={split.brand.pos} prev={split.brand.prevPos} /></td><td className={td}><PositionCell cur={split.non.pos} prev={split.non.prevPos} /></td><td className={`${td} bg-amber-50/40 text-right text-slate-400 font-mono`} title="Google gives no position for queries it does not report">n/a</td><td className={`${td} bg-slate-50`}><PositionCell cur={split.total.pos} prev={split.total.prevPos} /></td></tr>
                    <tr><td className={`${td} sticky left-0 z-10 bg-white font-bold text-slate-800`}>Queries</td><td className={td}><ChangeCell cur={split.brand.queries} prev={split.brand.prevQueries} /></td><td className={td}><ChangeCell cur={split.non.queries} prev={split.non.prevQueries} /></td><td className={`${td} bg-amber-50/40 text-right text-slate-400 font-mono`}>n/a</td><td className={`${td} bg-slate-50`}><ChangeCell cur={split.total.queries} prev={split.total.prevQueries} /></td></tr>
                  </tbody>
                </table>
                </div>
                )}
                {hasGsc && split && (
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 text-[12px] text-slate-500">
                    Page total = branded + non-branded + not attributed to a query. "Not attributed to a query" is what Google reports for the page but leaves out of its query rows (anonymised and very rare searches), so it is lost when traffic is filtered into branded and non-branded.{split.truncated ? ' Google returned its maximum of 25,000 query rows, so some rare queries are also in that column.' : ''}
                  </div>
                )}
                <div className="px-4 py-3 bg-white border-t border-slate-200 space-y-1.5" data-testid="split-analysis">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">What changed (clicks and impressions; small ups and downs ignored)</div>
                  {analysis ? (
                    <ul className="space-y-1">
                      {analysis.lines.map((l, i) => (
                        <li key={i} className="flex items-start gap-2 text-[12px] text-slate-700">
                          <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${l.tone === 'down' ? 'bg-rose-500' : l.tone === 'up' ? 'bg-emerald-500' : l.tone === 'flat' ? 'bg-slate-400' : 'bg-blue-500'}`} />
                          <span>{l.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-[12px] text-slate-500">Loading…</div>
                  )}
                </div>
              </div>

              {/* Quick Actions to Drill Down */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <button
                  onClick={() => setActiveTab('branded')}
                  className="p-4 bg-white hover:bg-blue-50/50 border border-slate-200 hover:border-blue-300 rounded-2xl text-left transition-all group shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-blue-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-purple-600" />
                      View Branded Queries & Metrics
                    </span>
                    <ArrowRight className="w-4 h-4 text-blue-600 group-hover:translate-x-1 transition-transform" />
                  </div>
                  <p className="text-xs text-slate-600 mt-2">
                    Inspect brand navigation patterns, entity click volumes, and exact brand query drops.
                  </p>
                </button>

                <button
                  onClick={() => setActiveTab('non_branded')}
                  className="p-4 bg-white hover:bg-purple-50/50 border border-slate-200 hover:border-purple-300 rounded-2xl text-left transition-all group shadow-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-purple-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Search className="w-4 h-4 text-amber-600" />
                      View Non-Branded Queries & Metrics
                    </span>
                    <ArrowRight className="w-4 h-4 text-purple-600 group-hover:translate-x-1 transition-transform" />
                  </div>
                  <p className="text-xs text-slate-600 mt-2">
                    Inspect generic commercial search terms, competitor displacements, and keyword ranking decay.
                  </p>
                </button>
              </div>

            </div>
          )}

          {/* TAB 2 and 3: BRANDED / NON-BRANDED */}
          {activeTab === 'branded' && split && segmentPanel('branded', split.brand, brandedQueries)}
          {activeTab === 'non_branded' && split && segmentPanel('non_branded', split.non, nonBrandedQueries)}

          {/* TAB 4: REMEDIATION ROADMAP */}
          {activeTab === 'action_plan' && (
            <div {...capsuleTabPanelProps(tabBase, 'action_plan')} className="space-y-6 animate-in fade-in duration-150">
              
              {/* Primary Diagnostic Factor Banner */}
              {research && (
                <div className="p-5 bg-blue-50 border border-blue-200 rounded-2xl space-y-2 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                    <div className="min-w-0 text-xs font-bold text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
                      Likely cause: {research.primaryFactorLabel}
                    </div>
                    <span
                      className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 uppercase"
                      title="Inferred by simple rules from this page's Search Console clicks, impressions, CTR and position. Not a confirmed diagnosis."
                    >
                      Likely cause (rule-based)
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed font-medium">
                    {research.factorExplanation}
                  </p>
                </div>
              )}

              {/* SERP Features & Layout Shift Displacements */}
              {research && research.serpFeatureShifts.length > 0 && (
                <div className="p-4 bg-white border border-slate-200 rounded-2xl space-y-2 shadow-xs">
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-600" />
                    Possible causes to check
                  </div>
                  <p className="text-[12px] text-slate-500">
                    Hypotheses based on the metric pattern above. SERP features are not tracked, so check these manually in Google.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {research.serpFeatureShifts.map((shift, idx) => (
                      <span
                        key={idx}
                        className="px-3 py-1 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                        <span>{shift}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Action Plan Checklist */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      Recommended Remediation Checklist
                    </h4>
                    <p className="text-[12px] text-slate-500 mt-0.5">
                      Suggestions from rule-based checks on this page's GA4 and Search Console data.
                    </p>
                    {!canPlan && <p className="text-[12px] text-slate-500">View only: your access level cannot add activities.</p>}
                  </div>
                  {canPlan && (
                  <button
                    onClick={() => setShowTaskForm(true)}
                    className="shrink-0 self-start sm:self-auto whitespace-nowrap px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>Create Custom Task</span>
                  </button>
                  )}
                </div>

                {research?.actionPlan && (
                  <div className="space-y-3">
                    {research.actionPlan.map((plan, idx) => (
                      <div
                        key={idx}
                        className="p-4 bg-white border border-slate-200 hover:border-blue-300 rounded-2xl flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4 transition-all shadow-xs"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <h5 className="text-xs font-bold text-slate-900 leading-snug break-words">{plan.title}</h5>
                          <div className="flex flex-wrap gap-1.5">
                            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                              {plan.category}
                            </span>
                            <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full uppercase font-bold tracking-wide border ${
                              plan.priority === 'critical'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}>
                              {plan.priority}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">{plan.action}</p>
                        </div>

                        {(() => {
                          const title = planTitle(plan);
                          const saving = savingTitles.current.has(normTitle(title));
                          const scheduled = !saving && isAlreadyScheduled(title);
                          if (!canPlan)
                            return scheduled ? (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 self-start text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                                <CheckCircle2 className="w-3 h-3" /> Scheduled
                              </span>
                            ) : null;
                          return (
                            <button
                              type="button"
                              onClick={() => handleQuickAddPlanItem(plan)}
                              disabled={saving || scheduled}
                              aria-disabled={saving || scheduled}
                              className="shrink-0 self-start whitespace-nowrap px-3 py-1.5 bg-blue-50 hover:bg-blue-600 border border-blue-200 hover:border-transparent text-blue-700 hover:text-white rounded-xl text-xs font-bold transition-all flex items-center gap-1 disabled:opacity-60 disabled:pointer-events-none disabled:bg-emerald-50 disabled:text-emerald-700 disabled:border-emerald-200"
                            >
                              {scheduled ? <CheckCircle2 className="w-3.5 h-3.5" /> : <PlusCircle className="w-3.5 h-3.5" />}
                              <span>{saving ? 'Scheduling…' : scheduled ? 'Scheduled' : 'Schedule Task'}</span>
                            </button>
                          );
                        })()}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Custom Task Creation Form Drawer */}
              {canPlan && showTaskForm && (
                <form onSubmit={handleCreateActivity} className="p-5 bg-white border border-blue-300 rounded-2xl space-y-3 shadow-xl animate-in fade-in duration-150">
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="min-w-0 text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                      <ActivityIcon className="w-4 h-4 text-blue-600 shrink-0" />
                      Plan Activity for Current Month
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowTaskForm(false)}
                      className="shrink-0 text-xs text-slate-400 hover:text-slate-700 font-bold transition-colors"
                    >
                      Cancel
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Task Title</label>
                    <input
                      type="text"
                      value={taskTitle}
                      onChange={e => {
                        setTaskTitle(e.target.value);
                        setFormError('');
                      }}
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Activity Type</label>
                      <select
                        value={taskType}
                        onChange={e => setTaskType(e.target.value as ActivityType)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        <option value="content_refresh">Content Refresh</option>
                        <option value="title_meta_improvement">Title & Meta Improvement</option>
                        <option value="ctr_optimization">CTR Optimization</option>
                        <option value="internal_linking">Internal Linking Sprint</option>
                        <option value="technical_review">Technical CWV Review</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Priority</label>
                      <select
                        value={taskPriority}
                        onChange={e => setTaskPriority(e.target.value as any)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        <option value="critical">Critical</option>
                        <option value="high">High</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Due Date</label>
                      <input
                        type="date"
                        value={taskDueDate}
                        onChange={e => setTaskDueDate(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Implementation Notes</label>
                    <textarea
                      value={taskNotes}
                      onChange={e => setTaskNotes(e.target.value)}
                      rows={2}
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  {formError && (
                    <p role="alert" className="text-xs font-semibold text-rose-700">{formError}</p>
                  )}

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={isSaved || isSaving}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-70 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all"
                    >
                      {isSaved ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                          <span>Saved to Activity Board!</span>
                        </>
                      ) : (
                        <span>Save Task to Monthly Plan</span>
                      )}
                    </button>
                  </div>
                </form>
              )}

            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-6 py-3.5 border-t border-slate-200 bg-slate-50 rounded-b-3xl flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 truncate text-[12px] text-slate-500">
            Path: <span className="font-mono text-slate-800 font-bold">{item.cleanPath}</span>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 whitespace-nowrap px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition-colors"
          >
            Close Diagnosis
          </button>
        </div>

    </Modal>
  );
};
