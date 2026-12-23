import React, { useRef, useState } from 'react';
import {
  Activity as ActivityIcon,
  Plus,
  Sparkles,
  CheckCircle2,
  Clock,
  User,
  Calendar,
  AlertCircle,
  Trash2,
  Edit2,
  Columns3,
  List,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  X,
  RotateCcw,
  Check,
  Search,
  Download,
  ThumbsUp,
  EyeOff
} from 'lucide-react';
import { Website, Activity, ActivityStatus, ActivityType, EffortLevel, ImpactLevel } from '../types';
import { storage } from '../services/storage';
import { aiConfigured } from '../services/aiService';
import { generateMonthlyActivities, hasGeneratedActivitiesForMonth } from '../services/activityGenerator';
import { today, addDays, monthStart, monthEnd, currentMonth, monthLabel } from '../utils/dates';
import { downloadCsvRows } from '../utils/csv';
import { th, td } from './ui/metrics';
import { Modal } from './ui/Modal';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can } from '../services/permissions';
import { assignableUsers, assigneeName, isMine, userLabel, type Assignee } from '../services/assignees';
import { AssigneeSelect } from './ui/AssigneeSelect';

interface ActivitiesViewProps {
  website: Website;
}

type PresetKey =
  | 'this_month'
  | 'last_month'
  | 'next_month'
  | 'last_30_days'
  | 'last_60_days'
  | 'last_90_days'
  | 'this_quarter'
  | 'year_to_date'
  | 'all'
  | 'custom';

const isOpen = (a: Activity) => a.status === 'approved' || a.status === 'in_progress';
/** Not finished and past its due date (a task with only a month is late once that month is over). */
const isOverdue = (a: Activity) => isOpen(a) && (a.dueDate ? a.dueDate < today() : !!a.month && a.month < currentMonth());
const typeName = (t: string) => t.replace(/_/g, ' ');
const STATUS_NAMES: Record<string, string> = { suggested: 'Suggested', approved: 'Approved', in_progress: 'In progress', completed: 'Completed', ignored: 'Dismissed' };
const fieldCls = 'w-full min-w-0 px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-800 focus:bg-white focus:outline-none focus:border-blue-500';
const OverdueBadge = () => <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full font-bold bg-rose-50 text-rose-700 border border-rose-200">Overdue</span>;

export const ActivitiesView: React.FC<ActivitiesViewProps> = ({ website }) => {
  const canEdit = can('keywords');
  // Primary Date Range Filter State (defaults to the current month)
  const [activePreset, setActivePreset] = useState<PresetKey>('this_month');
  const [startDate, setStartDate] = useState<string>(() => monthStart(0));
  const [endDate, setEndDate] = useState<string>(() => monthEnd(0));
  const [showCalendarModal, setShowCalendarModal] = useState<boolean>(false);

  // Temporary state for the Pop-up Calendar Modal
  const [tempPreset, setTempPreset] = useState<PresetKey>('this_month');
  const [tempStartDate, setTempStartDate] = useState<string>(() => monthStart(0));
  const [tempEndDate, setTempEndDate] = useState<string>(() => monthEnd(0));
  
  // Calendar month navigator inside modal (0-indexed month)
  const [calendarViewYear, setCalendarViewYear] = useState<number>(() => new Date().getFullYear());
  const [calendarViewMonth, setCalendarViewMonth] = useState<number>(() => new Date().getMonth());
  const [rangeSelectionStep, setRangeSelectionStep] = useState<'start' | 'end'>('start');

  // Secondary Filters
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');

  // Activities Data
  const [activities, setActivities] = useState<Activity[]>(() => storage.getActivities(website.id));
  const [showAddModal, setShowAddModal] = useState<boolean>(false);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const generatingRef = useRef(false);
  const [generateConfirm, setGenerateConfirm] = useState<{ month: string; existing: number; alreadyGenerated: boolean } | null>(null);
  const [generateNotice, setGenerateNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [activityToDelete, setActivityToDelete] = useState<Activity | null>(null);
  const [editingActivityId, setEditingActivityId] = useState<string | null>(null);

  // Form State
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [type, setType] = useState<ActivityType>('content_refresh');
  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('high');
  const [effort, setEffort] = useState<EffortLevel>('medium');
  const [impact, setImpact] = useState<ImpactLevel>('high');
  const [assignee, setAssignee] = useState<Assignee>({});
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [dueDate, setDueDate] = useState(() => addDays(today(), 7));
  const [relatedUrl, setRelatedUrl] = useState('');
  const [relatedKeyword, setRelatedKeyword] = useState('');

  // Preset ranges relative to today
  const tdy = today();
  const qStartMonth = Math.floor(new Date().getMonth() / 3) * 3 - new Date().getMonth();
  const fmt = (a: string, b: string) => `${new Date(a + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} to ${new Date(b + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const PRESETS: { key: PresetKey; label: string; start: string; end: string; desc: string }[] = [
    { key: 'this_month', label: 'This Month', start: monthStart(0), end: monthEnd(0), desc: fmt(monthStart(0), monthEnd(0)) },
    { key: 'last_month', label: 'Last Month', start: monthStart(-1), end: monthEnd(-1), desc: fmt(monthStart(-1), monthEnd(-1)) },
    { key: 'next_month', label: 'Next Month', start: monthStart(1), end: monthEnd(1), desc: fmt(monthStart(1), monthEnd(1)) },
    { key: 'last_30_days', label: 'Last 30 Days', start: addDays(tdy, -29), end: tdy, desc: 'Past 30 calendar days' },
    { key: 'last_60_days', label: 'Last 60 Days', start: addDays(tdy, -59), end: tdy, desc: 'Past 60 calendar days' },
    { key: 'last_90_days', label: 'Last 90 Days', start: addDays(tdy, -89), end: tdy, desc: 'Past 90 calendar days' },
    { key: 'this_quarter', label: 'This Quarter', start: monthStart(qStartMonth), end: monthEnd(qStartMonth + 2), desc: fmt(monthStart(qStartMonth), monthEnd(qStartMonth + 2)) },
    { key: 'year_to_date', label: 'Year to Date', start: `${tdy.slice(0, 4)}-01-01`, end: tdy, desc: fmt(`${tdy.slice(0, 4)}-01-01`, tdy) },
    { key: 'all', label: 'All Time (Full History)', start: '2020-01-01', end: '2030-12-31', desc: 'All past & future tasks' },
  ];

  const handleOpenCalendarModal = () => {
    setTempPreset(activePreset);
    setTempStartDate(startDate);
    setTempEndDate(endDate);
    
    // Set calendar month view according to start date
    if (startDate) {
      const parts = startDate.split('-');
      if (parts.length >= 2) {
        setCalendarViewYear(parseInt(parts[0], 10));
        setCalendarViewMonth(parseInt(parts[1], 10) - 1);
      }
    }
    setRangeSelectionStep('start');
    setShowCalendarModal(true);
  };

  const applyPresetSelection = (preset: typeof PRESETS[0]) => {
    setTempPreset(preset.key);
    setTempStartDate(preset.start);
    setTempEndDate(preset.end);
    if (preset.start) {
      const parts = preset.start.split('-');
      setCalendarViewYear(parseInt(parts[0], 10));
      setCalendarViewMonth(parseInt(parts[1], 10) - 1);
    }
  };

  const handleDateClickOnCalendar = (dateStr: string) => {
    if (rangeSelectionStep === 'start' || !tempStartDate || (tempStartDate && tempEndDate && tempStartDate !== tempEndDate)) {
      setTempStartDate(dateStr);
      setTempEndDate(dateStr);
      setTempPreset('custom');
      setRangeSelectionStep('end');
    } else {
      // Second click: set end date or swap if earlier
      if (dateStr >= tempStartDate) {
        setTempEndDate(dateStr);
      } else {
        setTempEndDate(tempStartDate);
        setTempStartDate(dateStr);
      }
      setTempPreset('custom');
      setRangeSelectionStep('start');
    }
  };

  const handleApplyCalendarRange = () => {
    setActivePreset(tempPreset);
    // Typed dates can be the wrong way round
    setStartDate(tempStartDate <= tempEndDate ? tempStartDate : tempEndDate);
    setEndDate(tempStartDate <= tempEndDate ? tempEndDate : tempStartDate);
    setShowCalendarModal(false);
  };

  const handleResetToCurrentMonth = () => {
    const thisMonthPreset = PRESETS[0];
    setTempPreset(thisMonthPreset.key);
    setTempStartDate(thisMonthPreset.start);
    setTempEndDate(thisMonthPreset.end);
    setCalendarViewYear(new Date().getFullYear());
    setCalendarViewMonth(new Date().getMonth());
  };

  const handleEditClick = (act: Activity) => {
    setEditingActivityId(act.id);
    setTitle(act.title);
    setDescription(act.description);
    setType(act.type);
    setPriority(act.priority);
    setEffort(act.effort);
    setImpact(act.impact);
    setAssignee({ assignedUserId: act.assignedUserId, assignedUser: act.assignedUser });
    setDueDate(act.dueDate || '');
    setRelatedUrl(act.relatedPageUrl || '');
    setRelatedKeyword(act.relatedKeyword || '');
    setShowAddModal(true);
  };

  const handleOpenAddModal = () => {
    setEditingActivityId(null);
    setTitle('');
    setDescription('');
    setType('content_refresh');
    setPriority('high');
    setEffort('medium');
    setImpact('high');
    setAssignee({});
    // A week from now, or a week into a later period that is being planned
    setDueDate(addDays(startDate > today() ? startDate : today(), 7));
    setRelatedUrl('');
    setRelatedKeyword('');
    setShowAddModal(true);
  };

  const refreshList = () => {
    setActivities(storage.getActivities(website.id));
  };

  /** Assign straight from a card or row, saved at once. */
  const assignTask = (act: Activity, v: Assignee) => {
    storage.saveActivity({ ...act, assignedUserId: v.assignedUserId, assignedUser: v.assignedUser });
    refreshList();
  };

  const aiSettings = storage.getSettings().aiSettings;
  const aiEnabled = aiConfigured(aiSettings);

  /** The month "Generate" plans for: the current month if it is inside the selected range, else the range's first month. */
  const generateTargetMonth = () => {
    const cm = currentMonth();
    if (activePreset === 'all' || !startDate) return cm;
    return startDate.slice(0, 7) <= cm && endDate.slice(0, 7) >= cm ? cm : startDate.slice(0, 7);
  };

  const runGenerate = async (targetMonth: string) => {
    if (generatingRef.current) return;
    generatingRef.current = true;
    setIsGenerating(true);
    setGenerateConfirm(null);
    setGenerateNotice(null);
    const before = new Set(storage.getActivities(website.id).map(a => a.id));
    try {
      await generateMonthlyActivities(website.id, targetMonth);
      const added = storage.getActivities(website.id).filter(a => !before.has(a.id)).length;
      setGenerateNotice({
        ok: true,
        text: added
          ? `Added ${added} suggested task${added === 1 ? '' : 's'} for ${monthLabel(targetMonth)}. Review them under “Suggested” to approve or dismiss.`
          : `No new tasks for ${monthLabel(targetMonth)}: every suggestion already exists.`
      });
    } catch (e: any) {
      setGenerateNotice({ ok: false, text: e?.message || 'Could not generate tasks.' });
    } finally {
      generatingRef.current = false;
      setIsGenerating(false);
      refreshList();
    }
  };

  const handleGenerate = () => {
    if (generatingRef.current) return;
    const targetMonth = generateTargetMonth();
    const existing = storage.getActivities(website.id).filter(a => (a.month || a.dueDate?.slice(0, 7)) === targetMonth).length;
    const alreadyGenerated = hasGeneratedActivitiesForMonth(website.id, targetMonth);
    if (existing > 0 || alreadyGenerated) {
      setGenerateConfirm({ month: targetMonth, existing, alreadyGenerated });
      return;
    }
    runGenerate(targetMonth);
  };

  const handleUpdateStatus = (id: string, newStatus: ActivityStatus) => {
    const act = activities.find(a => a.id === id);
    if (!act) return;

    const updated = {
      ...act,
      status: newStatus,
      completedDate: newStatus === 'completed' ? today() : undefined
    };

    storage.saveActivity(updated);
    refreshList();
  };

  const handleDelete = (id: string) => {
    const act = activities.find(a => a.id === id);
    if (act) setActivityToDelete(act);
  };

  const confirmDelete = () => {
    if (!activityToDelete) return;
    storage.deleteActivity(activityToDelete.id);
    setActivityToDelete(null);
    refreshList();
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    if (editingActivityId) {
      const act = activities.find(a => a.id === editingActivityId);
      if (act) {
        const updated: Activity = {
          ...act,
          title: title.trim(),
          description: description.trim(),
          type,
          priority,
          effort,
          impact,
          relatedPageUrl: relatedUrl.trim() || undefined,
          relatedKeyword: relatedKeyword.trim() || undefined,
          assignedUserId: assignee.assignedUserId,
          assignedUser: assignee.assignedUser,
          dueDate,
          // Keep the planning month in sync with the due date.
          month: dueDate ? dueDate.slice(0, 7) : act.month
        };
        storage.saveActivity(updated);
      }
    } else {
      const newAct: Activity = {
        id: `act-custom-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
        websiteId: website.id,
        title: title.trim(),
        description: description.trim(),
        type,
        priority,
        effort,
        impact,
        relatedPageUrl: relatedUrl.trim() || undefined,
        relatedKeyword: relatedKeyword.trim() || undefined,
        month: dueDate ? dueDate.slice(0, 7) : startDate.slice(0, 7),
        status: 'approved',
        assignedUserId: assignee.assignedUserId,
        assignedUser: assignee.assignedUser,
        dueDate,
        createdAt: new Date().toISOString()
      };
      storage.saveActivity(newAct);
    }

    setEditingActivityId(null);
    setTitle('');
    setDescription('');
    setShowAddModal(false);
    refreshList();
  };

  // Check if an activity falls inside a date range
  const isActivityInDateRange = (a: Activity, start: string, end: string, preset: PresetKey) => {
    if (preset === 'all') return true;

    // Direct day comparison if activity has a day date
    const targetDate = a.dueDate || a.plannedDate || a.completedDate || (a.createdAt ? a.createdAt.slice(0, 10) : null);
    if (targetDate) {
      return targetDate >= start && targetDate <= end;
    }

    // Month level comparison if activity only has a month string (YYYY-MM)
    if (a.month) {
      const monthStart = `${a.month}-01`;
      const monthEnd = `${a.month}-31`;
      return !(monthEnd < start || monthStart > end);
    }

    return true;
  };

  /** "This month" also keeps the unfinished tasks of earlier months in view, so nothing slips away at the month change. */
  const isCarriedOver = (a: Activity, start: string) => isOpen(a) && (a.dueDate || a.plannedDate || (a.month ? `${a.month}-31` : start)) < start;
  const inWindow = (a: Activity, start: string, end: string, preset: PresetKey) =>
    isActivityInDateRange(a, start, end, preset) || (preset === 'this_month' && isCarriedOver(a, start));

  // Filter activities by the selected period and secondary filters
  const matchingActivities = activities.filter(a => {
    if (!inWindow(a, startDate, endDate, activePreset)) return false;
    if (overdueOnly && !isOverdue(a)) return false;

    // Priority filter
    if (priorityFilter !== 'all' && a.priority !== priorityFilter) return false;

    // Type filter
    if (typeFilter !== 'all' && a.type !== typeFilter) return false;

    // Assignee filter
    if (assigneeFilter !== 'all') {
      if (assigneeFilter === 'me') { if (!isMine(a)) return false; }
      else if (assigneeFilter === 'none') { if (assigneeName(a)) return false; }
      else if (a.assignedUserId !== assigneeFilter) return false;
    }

    // Search query filter
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = a.title.toLowerCase().includes(q);
      const matchDesc = a.description.toLowerCase().includes(q);
      const matchUrl = a.relatedPageUrl?.toLowerCase().includes(q) || a.relatedKeyword?.toLowerCase().includes(q);
      const matchAssignee = assigneeName(a).toLowerCase().includes(q);
      if (!matchTitle && !matchDesc && !matchUrl && !matchAssignee) return false;
    }

    return true;
  });
  // Suggested tasks (from automation / Generate) are reviewed in their own section, not on the board.
  const suggestedActivities = matchingActivities.filter(a => a.status === 'suggested');
  // Dismissed tasks only show in the list, where they can be brought back.
  const filteredActivities = matchingActivities.filter(a => a.status !== 'suggested' && (viewMode === 'list' || a.status !== 'ignored'));
  const carriedCount = activePreset === 'this_month' ? filteredActivities.filter(a => isCarriedOver(a, startDate)).length : 0;
  const overdueCount = activities.filter(a => isOverdue(a) && inWindow(a, startDate, endDate, activePreset)).length;
  const filtersOn = priorityFilter !== 'all' || typeFilter !== 'all' || assigneeFilter !== 'all' || overdueOnly || !!searchQuery.trim();
  const clearFilters = () => {
    setPriorityFilter('all');
    setTypeFilter('all');
    setAssigneeFilter('all');
    setOverdueOnly(false);
    setSearchQuery('');
  };

  const exportCsv = () =>
    downloadCsvRows(
      `activities-${website.domain}-${today()}.csv`,
      ['Task', 'Description', 'Type', 'Status', 'Overdue', 'Priority', 'Effort', 'Impact', 'Assigned to', 'Due date', 'Month', 'Completed on', 'Page URL', 'Keyword'],
      [...suggestedActivities, ...filteredActivities].map(a => [a.title, a.description, typeName(a.type), STATUS_NAMES[a.status] || a.status, isOverdue(a) ? 'yes' : '', a.priority, a.effort, a.impact, assigneeName(a), a.dueDate, a.month, a.completedDate, a.relatedPageUrl, a.relatedKeyword])
    );

  const approveAll = () => {
    suggestedActivities.forEach(a => storage.saveActivity({ ...a, status: 'approved' }));
    refreshList();
  };

  // Calculate matching activities in modal preview
  const previewMatchCount = activities.filter(a => {
    if (a.status === 'suggested' || a.status === 'ignored') return false;
    return inWindow(a, tempStartDate, tempEndDate, tempPreset);
  }).length;

  const columns: { id: ActivityStatus; title: string; headerColor: string; laneBg: string }[] = [
    { id: 'approved', title: 'Approved & Planned', headerColor: 'text-blue-800 bg-blue-100/80 border-blue-200', laneBg: 'bg-blue-50/30 border-blue-200/60' },
    { id: 'in_progress', title: 'In Progress', headerColor: 'text-amber-800 bg-amber-100/80 border-amber-200', laneBg: 'bg-amber-50/30 border-amber-200/60' },
    { id: 'completed', title: 'Completed Tasks', headerColor: 'text-emerald-800 bg-emerald-100/80 border-emerald-200', laneBg: 'bg-emerald-50/30 border-emerald-200/60' }
  ];

  // Helper to format date nicely
  const formatDateDisplay = (dateStr: string) => {
    if (!dateStr) return '';
    try {
      const [y, m, d] = dateStr.split('-');
      const date = new Date(parseInt(y, 10), parseInt(m, 10) - 1, parseInt(d, 10));
      return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  const dueText = (a: Activity) => (a.dueDate ? formatDateDisplay(a.dueDate) : a.month ? monthLabel(a.month) : 'No due date');

  // Calendar generation helpers
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const getCalendarDays = (year: number, month: number) => {
    const firstDayIndex = new Date(year, month, 1).getDay(); // 0 = Sunday
    const totalDays = new Date(year, month + 1, 0).getDate();
    const days: ({ day: number; dateStr: string; isCurrentMonth: boolean } | null)[] = [];

    // Prepend nulls for empty slots before 1st of month
    for (let i = 0; i < firstDayIndex; i++) {
      days.push(null);
    }

    for (let d = 1; d <= totalDays; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ day: d, dateStr, isCurrentMonth: true });
    }

    return days;
  };

  const handlePrevMonth = () => {
    if (calendarViewMonth === 0) {
      setCalendarViewYear(prev => prev - 1);
      setCalendarViewMonth(11);
    } else {
      setCalendarViewMonth(prev => prev - 1);
    }
  };

  const handleNextMonth = () => {
    if (calendarViewMonth === 11) {
      setCalendarViewYear(prev => prev + 1);
      setCalendarViewMonth(0);
    } else {
      setCalendarViewMonth(prev => prev + 1);
    }
  };

  const activePresetObj = PRESETS.find(p => p.key === activePreset);

  return (
    <div className="space-y-6">
      
      {/* Full Width Header with Controls Below */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="w-full">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <ActivityIcon className="w-5 h-5 text-blue-600" />
            SEO Activity & Sprint Planner
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Prioritize content refreshes, technical fixes, CTR experiments, and internal linking sprints.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-slate-100">
          {canEdit ? (
          <div className="flex items-center gap-2 flex-wrap">
            {/* Auto-generate from Insights */}
            <button
              onClick={handleGenerate}
              disabled={isGenerating}
              aria-busy={isGenerating}
              title={`Suggest tasks for ${monthLabel(generateTargetMonth())}${aiEnabled ? ' using AI' : ' from built-in rules'}`}
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-bold transition-all disabled:opacity-50 shadow-xs"
            >
              <Sparkles className={`w-3.5 h-3.5 text-amber-600 ${isGenerating ? 'animate-spin' : ''}`} />
              <span>{isGenerating ? 'Generating Tasks...' : 'Generate Monthly Plan'}</span>
            </button>

            {/* Add Manual Task */}
            <button
              onClick={handleOpenAddModal}
              className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Task</span>
            </button>
          </div>
          ) : (
            <p className="text-[12px] text-slate-500">View only: your access level cannot change activities.</p>
          )}

          <div className="flex items-center gap-2 flex-wrap">
            <CapsuleTabs
              ariaLabel="Board layout"
              value={viewMode}
              onChange={setViewMode}
              tabs={[
                { id: 'kanban', label: 'Board', icon: Columns3, title: 'Board with one column per status' },
                { id: 'list', label: 'List', icon: List, title: 'Compact list, also shows dismissed tasks' }
              ]}
            />
            <button
              type="button"
              onClick={exportCsv}
              disabled={filteredActivities.length + suggestedActivities.length === 0}
              title="Download the tasks shown below as a CSV file"
              className="flex items-center gap-1.5 px-3.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 rounded-full text-xs font-semibold text-slate-700 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>
      </div>

      {generateNotice && (
        <div role="status" className={`p-3 border rounded-xl text-xs flex items-start gap-2 ${generateNotice.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
          {generateNotice.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span className="flex-1">{generateNotice.text}</span>
          <button type="button" onClick={() => setGenerateNotice(null)} aria-label="Dismiss message" className="p-0.5 rounded hover:bg-black/5 shrink-0">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Date Range Pop-up Calendar Trigger & Multi-Colored Filters Strip */}

      <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
        {/* Top Row: Calendar Pop-up Trigger + Activity Count */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-xs font-bold text-slate-700">Time Window:</span>
            
            {/* Pop-up Calendar Date Range Trigger Button */}
            <button
              onClick={handleOpenCalendarModal}
              className="flex items-center gap-2.5 px-3.5 py-2 bg-blue-50/80 hover:bg-blue-100/80 border border-blue-300 rounded-xl text-xs font-bold text-blue-950 shadow-xs transition-all group"
              title="Click to open Pop-up Calendar Date Picker"
            >
              <div className="p-1 bg-blue-600 rounded-lg text-white group-hover:scale-105 transition-transform">
                <Calendar className="w-3.5 h-3.5" />
              </div>
              
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-mono text-blue-900 font-bold whitespace-nowrap">
                  {activePreset === 'all'
                    ? 'All Time (Full History)'
                    : `${formatDateDisplay(startDate)} to ${formatDateDisplay(endDate)}`}
                </span>
                
                {activePresetObj && activePreset !== 'custom' && (
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-blue-200/80 text-blue-900 border border-blue-300/60">
                    {activePresetObj.label}
                  </span>
                )}
                {activePreset === 'custom' && (
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-teal-100 text-teal-900 border border-teal-300">
                    Custom Range
                  </span>
                )}
              </div>

              <ChevronDown className="w-4 h-4 text-blue-700 ml-1 group-hover:translate-y-0.5 transition-transform" />
            </button>
          </div>

          <div className="text-xs font-bold text-slate-500">
            Showing <span className="text-slate-900 font-extrabold">{filteredActivities.length}</span> {filteredActivities.length === 1 ? 'task' : 'tasks'}
            {carriedCount > 0 && <span className="font-medium"> ({carriedCount} unfinished from earlier months)</span>}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CapsuleTabs
            label="Priority:"
            value={priorityFilter}
            onChange={setPriorityFilter}
            tabs={[
              { id: 'all', label: 'All' },
              { id: 'critical', label: 'Critical', dotClassName: 'bg-rose-500' },
              { id: 'high', label: 'High', dotClassName: 'bg-amber-500' },
              { id: 'medium', label: 'Medium', dotClassName: 'bg-blue-500' },
              { id: 'low', label: 'Low', dotClassName: 'bg-slate-400' }
            ]}
          />
          {(overdueCount > 0 || overdueOnly) && (
            <button
              type="button"
              aria-pressed={overdueOnly}
              onClick={() => setOverdueOnly(!overdueOnly)}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-semibold sm:ml-auto ${overdueOnly ? 'bg-rose-600 border-rose-600 text-white' : 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'}`}
            >
              <Clock className="w-3.5 h-3.5" />
              Overdue only ({overdueCount})
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <label className="min-w-0">
            <span className="block font-bold text-slate-700 mb-1">Type</span>
            <select value={typeFilter} onChange={e => setTypeFilter(e.target.value)} aria-label="Filter by activity type" className={fieldCls}>
              <option value="all">All types</option>
              <option value="content_refresh">Content Refresh</option>
              <option value="new_content">New Content</option>
              <option value="title_meta_improvement">Title & Meta</option>
              <option value="internal_linking">Internal Linking</option>
              <option value="ctr_optimization">CTR Optimization</option>
              <option value="technical_review">Technical Review</option>
              <option value="cannibalization_fix">Cannibalization Fix</option>
            </select>
          </label>
          <label className="min-w-0">
            <span className="block font-bold text-slate-700 mb-1">Assigned to</span>
            <select value={assigneeFilter} onChange={e => setAssigneeFilter(e.target.value)} aria-label="Filter by assigned person" className={fieldCls}>
              <option value="all">Everyone</option>
              <option value="me">Assigned to me</option>
              <option value="none">Unassigned</option>
              {assignableUsers(website.id).map(u => <option key={u.id} value={u.id}>{userLabel(u)}</option>)}
            </select>
          </label>
          <label className="min-w-0 col-span-2">
            <span className="block font-bold text-slate-700 mb-1">Search</span>
            <span className="relative block">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                aria-label="Search tasks"
                placeholder="Search tasks, URLs, people"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className={fieldCls + ' pl-8'}
              />
            </span>
          </label>
        </div>
      </div>

      {/* POP-UP CALENDAR MODAL WITH AUTO-FILL PRESETS */}
      {showCalendarModal && (
        <Modal onClose={() => setShowCalendarModal(false)} showCloseButton={false} labelledBy="activities-range-title" layout="custom" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-3xl">
            
            {/* Modal Header */}
            <div className="p-4 sm:p-5 bg-slate-900 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-blue-600 rounded-xl text-white">
                  <Calendar className="w-5 h-5" />
                </div>
                <div>
                  <h2 id="activities-range-title" className="text-base font-bold text-white flex items-center gap-2">
                    <span>Select Time Period & Date Range</span>
                  </h2>
                  <p className="text-xs text-slate-300">
                    Filter SEO activities scheduled, due, or completed within this timeframe.
                  </p>
                </div>
              </div>
              
              <button
                type="button"
                onClick={() => setShowCalendarModal(false)}
                aria-label="Close"
                title="Close"
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body: Split Layout (Auto-Fill Presets Column on Left + Interactive Calendar on Right) */}
            <div className="grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-slate-200 flex-1 min-h-0 overflow-y-auto">
              
              {/* Left Column: Quick Auto-Fill Presets */}
              <div className="md:col-span-5 p-4 sm:p-5 bg-slate-50/80 space-y-3">
                <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  <span>Auto-Fill Presets</span>
                </div>

                <div className="space-y-1.5">
                  {PRESETS.map(preset => {
                    const isSelected = tempPreset === preset.key;
                    return (
                      <button
                        key={preset.key}
                        type="button"
                        onClick={() => applyPresetSelection(preset)}
                        className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-all flex items-center justify-between group ${
                          isSelected
                            ? 'bg-blue-600 text-white border-blue-700 shadow-xs'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-blue-50/60 hover:border-blue-300'
                        }`}
                      >
                        <div>
                          <div className="font-bold flex items-center gap-1.5">
                            <span>{preset.label}</span>
                            {preset.key === 'this_month' && (
                              <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-1.5 py-0.5 rounded font-mono font-bold uppercase ${
                                isSelected ? 'bg-white/20 text-white' : 'bg-blue-100 text-blue-800'
                              }`}>
                                Current
                              </span>
                            )}
                          </div>
                          <div className={`text-[11px] font-normal mt-0.5 ${
                            isSelected ? 'text-blue-100' : 'text-slate-500'
                          }`}>
                            {preset.desc}
                          </div>
                        </div>

                        {isSelected && <Check className="w-4 h-4 text-white shrink-0 ml-2" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right Column: Visual Calendar & Manual Inputs */}
              <div className="md:col-span-7 p-4 sm:p-5 space-y-4">
                
                {/* Visual Month Navigation Bar */}
                <div className="flex items-center justify-between bg-slate-100 p-2.5 rounded-xl border border-slate-200">
                  <button
                    onClick={handlePrevMonth}
                    className="p-1.5 text-slate-700 hover:text-slate-900 hover:bg-white rounded-lg transition shadow-2xs"
                    title="Previous Month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <div className="text-sm font-extrabold text-slate-900">
                    {monthNames[calendarViewMonth]} {calendarViewYear}
                  </div>

                  <button
                    onClick={handleNextMonth}
                    className="p-1.5 text-slate-700 hover:text-slate-900 hover:bg-white rounded-lg transition shadow-2xs"
                    title="Next Month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Calendar Day Grid */}
                <div>
                  {/* Day of Week Headers */}
                  <div className="grid grid-cols-7 text-center text-[12px] font-bold text-slate-400 mb-1">
                    <span>Su</span>
                    <span>Mo</span>
                    <span>Tu</span>
                    <span>We</span>
                    <span>Th</span>
                    <span>Fr</span>
                    <span>Sa</span>
                  </div>

                  {/* Day Cells */}
                  <div className="grid grid-cols-7 gap-1 text-xs">
                    {getCalendarDays(calendarViewYear, calendarViewMonth).map((item, idx) => {
                      if (!item) {
                        return <div key={`empty-${idx}`} className="h-9" />;
                      }

                      const dateStr = item.dateStr;
                      const isStart = dateStr === tempStartDate;
                      const isEnd = dateStr === tempEndDate;
                      const inRange = tempStartDate && tempEndDate && dateStr >= tempStartDate && dateStr <= tempEndDate;
                      const isToday = dateStr === tdy;

                      let cellClass = 'bg-slate-50 text-slate-700 hover:bg-blue-100 hover:text-blue-900';
                      if (isStart || isEnd) {
                        cellClass = 'bg-blue-600 text-white font-bold shadow-xs';
                      } else if (inRange) {
                        cellClass = 'bg-blue-100 text-blue-900 font-semibold';
                      }

                      return (
                        <button
                          key={dateStr}
                          type="button"
                          onClick={() => handleDateClickOnCalendar(dateStr)}
                          className={`h-9 rounded-lg flex items-center justify-center transition-all relative ${cellClass}`}
                        >
                          <span>{item.day}</span>
                          {isToday && !isStart && !isEnd && (
                            <span className="w-1 h-1 rounded-full bg-blue-600 absolute bottom-1" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Manual Start Date & End Date Inputs */}
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="text-[12px] font-bold text-slate-700 flex items-center justify-between">
                    <span>Custom Date Inputs</span>
                    <span className="text-[11px] text-slate-500 font-normal">Click days on calendar or type below</span>
                  </div>
                  
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">Start Date</label>
                      <input
                        type="date"
                        value={tempStartDate}
                        onChange={e => {
                          setTempStartDate(e.target.value);
                          setTempPreset('custom');
                        }}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">End Date</label>
                      <input
                        type="date"
                        value={tempEndDate}
                        onChange={e => {
                          setTempEndDate(e.target.value);
                          setTempPreset('custom');
                        }}
                        className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                </div>

              </div>
            </div>

            {/* Modal Footer: Live Preview Summary + Actions */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between flex-wrap gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs min-w-0">
                <span className="font-bold text-slate-700">Preview:</span>
                <span className="inline-flex items-center whitespace-nowrap shrink-0 font-mono text-blue-900 font-bold bg-white px-2.5 py-1 rounded-lg border border-slate-200">
                  {tempPreset === 'all'
                    ? 'All Time'
                    : `${formatDateDisplay(tempStartDate) || 'pick a date'} to ${formatDateDisplay(tempEndDate) || 'pick a date'}`}
                </span>
                <span className="text-slate-500 font-medium">
                  ({previewMatchCount} {previewMatchCount === 1 ? 'activity' : 'activities'} match)
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetToCurrentMonth}
                  className="flex items-center gap-1.5 px-3 py-2 text-slate-600 hover:text-slate-900 hover:bg-slate-200 rounded-xl text-xs font-bold transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowCalendarModal(false)}
                  className="px-3.5 py-2 text-slate-700 hover:bg-slate-200 rounded-xl text-xs font-bold transition"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  onClick={handleApplyCalendarRange}
                  disabled={!tempStartDate || !tempEndDate}
                  className="disabled:opacity-50 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
                >
                  <Check className="w-4 h-4" />
                  <span>Apply</span>
                </button>
              </div>
            </div>
        </Modal>
      )}

      {/* Suggested tasks (created by automation or Generate) awaiting review */}
      {suggestedActivities.length > 0 && (
        <section aria-labelledby="suggested-heading" className="p-4 bg-amber-50/50 border border-amber-200 rounded-2xl shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <h2 id="suggested-heading" className="text-xs font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                Suggested ({suggestedActivities.length})
              </h2>
              {canEdit && <p className="text-[12px] text-slate-600 mt-0.5">Approve a suggestion to put it on the board, or dismiss it.</p>}
            </div>
            {canEdit && (
            <button
              type="button"
              onClick={approveAll}
              className="px-3 py-1.5 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-bold flex items-center gap-1.5 transition"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span>Approve all</span>
            </button>
            )}
          </div>
          <ul className="space-y-2">
            {suggestedActivities.map(act => (
              <li key={act.id} className="p-3 bg-white border border-slate-200 rounded-xl text-xs flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={`text-[11px] px-1.5 rounded uppercase font-bold ${act.priority === 'critical' ? 'bg-rose-100 text-rose-800' : act.priority === 'high' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{act.priority}</span>
                    <span className="text-[11px] text-slate-500 capitalize">{typeName(act.type)}</span>
                    <span className="text-[11px] text-slate-500">{dueText(act)}</span>
                  </div>
                  <div className="font-semibold text-slate-900 mt-0.5">{act.title}</div>
                  {act.description && <p className="text-[12px] text-slate-600 mt-0.5 line-clamp-2">{act.description}</p>}
                  {act.relatedPageUrl && <div className="text-[11px] text-blue-700 font-mono truncate mt-0.5" title={act.relatedPageUrl}>{act.relatedPageUrl}</div>}
                </div>
                {canEdit && (
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(act.id, 'approved')}
                    aria-label={`Approve: ${act.title}`}
                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[12px] font-bold flex items-center gap-1 transition"
                  >
                    <Check className="w-3 h-3" />
                    <span>Approve</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUpdateStatus(act.id, 'ignored')}
                    aria-label={`Dismiss: ${act.title}`}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[12px] font-bold flex items-center gap-1 transition"
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>Dismiss</span>
                  </button>
                  <button type="button" onClick={() => handleEditClick(act)} className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-slate-100 transition-colors" title="Edit task" aria-label={`Edit: ${act.title}`}>
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  <button type="button" onClick={() => handleDelete(act.id)} className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 transition-colors" title="Delete task" aria-label={`Delete: ${act.title}`}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {filteredActivities.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs px-6 py-10 text-center space-y-3">
          <div className="w-11 h-11 mx-auto rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center"><ActivityIcon className="w-5 h-5" /></div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              {filtersOn ? 'No tasks match these filters' : suggestedActivities.length ? 'Nothing on the board yet' : activities.length ? 'No tasks in this period' : 'No tasks yet'}
            </h2>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              {filtersOn ? 'Clear the filters to see every task in this period.' : suggestedActivities.length ? 'Approve a suggestion above, or add your own task.' : 'Add your own task, or let Sitelift suggest a plan from your data. You approve each suggestion before it goes on the board.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            {filtersOn ? (
              <button type="button" onClick={clearFilters} className="px-4 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-700">Clear filters</button>
            ) : canEdit && (
              <>
                <button type="button" onClick={handleOpenAddModal} className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white"><Plus className="w-3.5 h-3.5" />New task</button>
                <button type="button" onClick={handleGenerate} disabled={isGenerating} className="flex items-center gap-1.5 px-4 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-bold disabled:opacity-50"><Sparkles className="w-3.5 h-3.5 text-amber-600" />Generate monthly plan</button>
              </>
            )}
          </div>
        </div>
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 w-full items-start">
          {columns.map(col => {
            const colActivities = filteredActivities.filter(a => a.status === col.id);
            return (
              <div
                key={col.id}
                className={`w-full min-w-0 p-4 border rounded-2xl flex flex-col space-y-3.5 shadow-xs transition-all ${col.laneBg}`}
              >
                <div className="flex items-center justify-between pb-3 border-b border-slate-200">
                  <div className={`px-2.5 py-1 rounded-lg text-xs font-bold uppercase tracking-wider border ${col.headerColor}`}>
                    {col.title}
                  </div>
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700 font-bold shadow-xs">
                    {colActivities.length}
                  </span>
                </div>

                <div className="space-y-3 flex-1">
                  {colActivities.length === 0 ? (
                    <div className="py-3 text-center border border-dashed border-slate-300 rounded-xl text-slate-500 text-xs font-medium">No tasks</div>
                  ) : (
                    colActivities.map(act => (
                      <div
                        key={act.id}
                        className="p-4 bg-white border border-slate-200 hover:border-slate-300 rounded-xl shadow-xs space-y-2.5 transition-all text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full uppercase font-bold tracking-wider ${
                            act.priority === 'critical'
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : act.priority === 'high'
                              ? 'bg-amber-100 text-amber-800 border border-amber-200'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}>
                            {act.priority}
                          </span>
                          {isOverdue(act) && <OverdueBadge />}
                          </div>

                          {canEdit && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => handleEditClick(act)}
                              className="p-1 text-slate-400 hover:text-blue-600 rounded transition-colors"
                              title="Edit task"
                              aria-label={`Edit: ${act.title}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(act.id)}
                              className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors"
                              title="Delete task"
                              aria-label={`Delete: ${act.title}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          )}
                        </div>

                        <div>
                          <h4 className="font-bold text-slate-900 leading-snug">{act.title}</h4>
                          <p className="text-slate-600 mt-1 text-[12px] line-clamp-3 leading-relaxed">{act.description}</p>
                        </div>

                        {act.relatedPageUrl && (
                          <div className="flex items-center gap-1 text-[11px] text-blue-700 bg-blue-50 p-1.5 rounded-lg font-mono truncate">
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate">{act.relatedPageUrl}</span>
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-2 border-t border-slate-100 text-[11px] text-slate-500">
                          <div className="flex items-center gap-1 min-w-0">
                            <User className="w-3 h-3 text-slate-400 shrink-0" />
                            {canEdit ? (
                              <AssigneeSelect value={act} websiteId={website.id} onChange={v => assignTask(act, v)} ariaLabel={`Assign ${act.title}`} className="min-w-0 max-w-[140px] truncate bg-transparent border border-transparent hover:border-slate-300 focus:border-blue-500 rounded-md px-1 py-0.5 text-[11px] text-slate-600 cursor-pointer focus:outline-none" />
                            ) : (
                              <span className="truncate">{assigneeName(act) || 'Unassigned'}</span>
                            )}
                          </div>

                          <div className={`flex items-center gap-1 whitespace-nowrap ${isOverdue(act) ? 'text-rose-700 font-semibold' : ''}`}>
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>{dueText(act)}</span>
                          </div>
                        </div>

                        {/* Status Mover Quick Buttons */}
                        <div className="flex items-center justify-end gap-1 pt-1">
                          {canEdit && act.status === 'approved' && (
                            <button
                              onClick={() => handleUpdateStatus(act.id, 'in_progress')}
                              className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold flex items-center gap-1 transition"
                            >
                              <span>Start Task</span>
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          )}
                          {canEdit && act.status === 'in_progress' && (
                            <button
                              onClick={() => handleUpdateStatus(act.id, 'completed')}
                              className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-[11px] font-bold flex items-center gap-1 transition"
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Mark Complete</span>
                            </button>
                          )}
                          {act.status === 'completed' && (
                            <span className="text-[11px] text-emerald-700 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Completed
                            </span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* List View */
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={th}>Task</th>
                <th className={th}>Status</th>
                <th className={th + ' hidden md:table-cell'}>Owner & due</th>
                {canEdit && <th className={th + ' w-20'}><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredActivities.map(act => (
                <tr key={act.id} className="hover:bg-slate-50/70 transition-colors">
                  <td className={td + ' max-w-0 w-full'}>
                    <div className="font-semibold text-slate-900 truncate" title={act.description || act.title}>{act.title}</div>
                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 min-w-0 text-[11px] text-slate-500">
                      <span className={`px-1.5 rounded uppercase font-bold shrink-0 ${act.priority === 'critical' ? 'bg-rose-100 text-rose-800' : act.priority === 'high' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>{act.priority}</span>
                      <span className="capitalize shrink-0">{typeName(act.type)}</span>
                      {isOverdue(act) && <OverdueBadge />}
                      <span className="shrink-0 md:hidden"><span className="hidden sm:inline">· </span>{dueText(act)}</span>
                      <span className="shrink-0 hidden sm:inline">· effort {act.effort} · impact {act.impact}</span>
                      {act.relatedPageUrl && <span className="max-w-full text-blue-700 font-mono truncate" title={act.relatedPageUrl}>· {act.relatedPageUrl.replace(/^https?:\/\/[^/]+/, '') || '/'}</span>}
                    </div>
                  </td>
                  <td className={td}>
                    {canEdit ? (
                    <select
                      value={act.status}
                      onChange={e => handleUpdateStatus(act.id, e.target.value as any)}
                      aria-label={`Status of task: ${act.title}`}
                      className={`text-[12px] font-bold px-2 py-1 rounded-lg border focus:outline-none ${
                        act.status === 'completed' ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : act.status === 'in_progress' ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                      }`}
                    >
                      <option value="suggested">Suggested</option>
                      <option value="approved">Approved</option>
                      <option value="in_progress">In progress</option>
                      <option value="completed">Completed</option>
                      <option value="ignored">Dismissed</option>
                    </select>
                    ) : (
                      <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[12px] font-bold px-2 py-1 rounded-lg border ${
                        act.status === 'completed' ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : act.status === 'in_progress' ? 'bg-amber-50 text-amber-800 border-amber-300'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                      }`}>
                        {STATUS_NAMES[act.status] || act.status}
                      </span>
                    )}
                  </td>
                  <td className={td + ' hidden md:table-cell whitespace-nowrap'}>
                    {canEdit ? (
                      <AssigneeSelect value={act} websiteId={website.id} onChange={v => assignTask(act, v)} ariaLabel={`Assign ${act.title}`} className="max-w-[170px] bg-slate-50 border border-slate-300 rounded-lg px-1.5 py-0.5 text-[12px] font-semibold text-slate-700 focus:outline-none focus:border-blue-500" />
                    ) : (
                      <div className="font-semibold text-slate-700">{assigneeName(act) || 'Unassigned'}</div>
                    )}
                    <div className={`text-[11px] ${isOverdue(act) ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>{dueText(act)}</div>
                  </td>
                  {canEdit && (
                  <td className={td + ' text-right whitespace-nowrap'}>
                    <button onClick={() => handleEditClick(act)} className="p-1.5 text-slate-400 hover:text-blue-600 rounded-lg hover:bg-slate-100 transition-colors" title="Edit task" aria-label="Edit task">
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => handleDelete(act.id)} className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 transition-colors" title="Delete task" aria-label="Delete task">
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {/* Add Task Modal */}
      {showAddModal && (
        <Modal onClose={() => setShowAddModal(false)} closeOnBackdrop={false} labelledBy="activity-form-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-lg" bodyClassName="p-6 space-y-4">
            <h3 id="activity-form-title" className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2 pr-8">
              <ActivityIcon className="w-4 h-4 text-blue-600" />
              {editingActivityId ? 'Edit SEO Activity' : 'Create New SEO Activity'}
            </h3>

            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label htmlFor="activity-field-1" className="block text-slate-700 font-bold mb-1">Task Title <span className="text-rose-600">*</span></label>
                <input
                  id="activity-field-1"
                  type="text"
                  placeholder="e.g. Refresh pillar blog post with updated framework"
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <label htmlFor="activity-field-2" className="block text-slate-700 font-bold mb-1">Description & Strategic Intent <span className="font-normal text-slate-500">(optional)</span></label>
                <textarea
                  id="activity-field-2"
                  placeholder="Explain steps, subtopics to add, and targeted search terms..."
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  rows={3}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="activity-field-3" className="block text-slate-700 font-bold mb-1">Activity Type</label>
                  <select
                    id="activity-field-3"
                    value={type}
                    onChange={e => setType(e.target.value as any)}
                    aria-label="Activity type"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold"
                  >
                    <option value="content_refresh">Content Refresh</option>
                    <option value="new_content">New Content Creation</option>
                    <option value="title_meta_improvement">Title / Meta Tag Improvement</option>
                    <option value="ctr_optimization">CTR Optimization</option>
                    <option value="internal_linking">Internal Linking Sprint</option>
                    <option value="technical_review">Technical CWV Review</option>
                    <option value="cannibalization_fix">Cannibalization Fix</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="activity-field-4" className="block text-slate-700 font-bold mb-1">Priority</label>
                  <select
                    id="activity-field-4"
                    value={priority}
                    onChange={e => setPriority(e.target.value as any)}
                    aria-label="Priority"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold"
                  >
                    <option value="critical">Critical</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="activity-field-5" className="block text-slate-700 font-bold mb-1">Estimated Effort</label>
                  <select
                    id="activity-field-5"
                    value={effort}
                    onChange={e => setEffort(e.target.value as any)}
                    aria-label="Estimated effort"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold"
                  >
                    <option value="low">Low (1 to 2 hours)</option>
                    <option value="medium">Medium (Half day)</option>
                    <option value="high">High (Full day+)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="activity-field-6" className="block text-slate-700 font-bold mb-1">Expected Impact</label>
                  <select
                    id="activity-field-6"
                    value={impact}
                    onChange={e => setImpact(e.target.value as any)}
                    aria-label="Expected impact"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold"
                  >
                    <option value="critical">Critical Growth</option>
                    <option value="high">High Impact</option>
                    <option value="medium">Medium Impact</option>
                    <option value="low">Low Impact</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="activity-field-7" className="block text-slate-700 font-bold mb-1">Assigned Person</label>
                  <AssigneeSelect
                    id="activity-field-7"
                    value={assignee}
                    websiteId={website.id}
                    onChange={setAssignee}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900"
                  />
                </div>

                <div>
                  <label htmlFor="activity-field-8" className="block text-slate-700 font-bold mb-1">Due Date</label>
                  <input
                    id="activity-field-8"
                    type="date"
                    value={dueDate}
                    onChange={e => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-700 font-semibold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="activity-field-9" className="block text-slate-700 font-bold mb-1">Page URL <span className="font-normal text-slate-500">(optional)</span></label>
                  <input
                    id="activity-field-9"
                    type="text"
                    inputMode="url"
                    placeholder={`https://${website.domain}/page`}
                    value={relatedUrl}
                    onChange={e => setRelatedUrl(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="activity-field-10" className="block text-slate-700 font-bold mb-1">Keyword <span className="font-normal text-slate-500">(optional)</span></label>
                  <input
                    id="activity-field-10"
                    type="text"
                    placeholder="e.g. seo agency"
                    value={relatedKeyword}
                    onChange={e => setRelatedKeyword(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold shadow-xs transition-all"
                >
                  {editingActivityId ? 'Save Changes' : 'Create Activity'}
                </button>
              </div>
            </form>
        </Modal>
      )}

      {/* Delete confirmation */}
      {activityToDelete && (
        <Modal onClose={() => setActivityToDelete(null)} labelledBy="delete-activity-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-6 space-y-4">
          <h3 id="delete-activity-title" className="text-sm font-bold text-rose-700 uppercase tracking-wider flex items-center gap-2 pr-8">
            <Trash2 className="w-4 h-4" />
            Delete this task?
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            <strong className="text-slate-900">{activityToDelete.title}</strong> will be removed permanently. This cannot be undone.
          </p>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button type="button" data-autofocus onClick={() => setActivityToDelete(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors">
              Cancel
            </button>
            <button type="button" onClick={confirmDelete} className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all">
              Delete task
            </button>
          </div>
        </Modal>
      )}

      {/* Generate again? */}
      {generateConfirm && (
        <Modal onClose={() => setGenerateConfirm(null)} labelledBy="generate-confirm-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-6 space-y-4">
          <h3 id="generate-confirm-title" className="text-sm font-bold text-slate-900 uppercase tracking-wider flex items-center gap-2 pr-8">
            <Sparkles className="w-4 h-4 text-amber-600" />
            Tasks for {monthLabel(generateConfirm.month)} already exist
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            {generateConfirm.existing > 0
              ? `There ${generateConfirm.existing === 1 ? 'is 1 task' : `are ${generateConfirm.existing} tasks`} for this month${generateConfirm.alreadyGenerated ? ' and a plan was already generated' : ''}.`
              : 'A plan was already generated for this month.'}{' '}
            Generating again only adds suggestions that don&rsquo;t exist yet
            {aiEnabled ? ', and it sends a new request to your AI provider (which may cost money).' : '.'}
          </p>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
            <button type="button" data-autofocus onClick={() => setGenerateConfirm(null)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold transition-colors">
              Cancel
            </button>
            <button type="button" onClick={() => runGenerate(generateConfirm.month)} disabled={isGenerating} className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all disabled:opacity-50">
              Generate anyway
            </button>
          </div>
        </Modal>
      )}

    </div>
  );

};
