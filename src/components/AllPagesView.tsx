import React, { useId, useState } from 'react';
import {
  FileText,
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  EyeOff,
  TrendingDown,
  TrendingUp,
  BarChart3,
  ExternalLink,
  Filter,
  Calendar,
  Layers,
  ArrowUpDown,
  Plus,
  Clock,
  Sparkles,
  Zap,
  X,
  Check,
  Trash2
} from 'lucide-react';
import { Website, SubmittedPageItem, Activity, ActivityType } from '../types';
import { storage } from '../services/storage';
import { addDays, currentMonth, dataEndDate, today } from '../utils/dates';
import { fmt, compact, StackCell, PositionCell, th, td } from './ui/metrics';
import { Modal } from './ui/Modal';

/** "Add Task" from this page creates an on-page optimisation (title, meta, headings, internal links). */
const ADD_TASK_TYPE: ActivityType = 'title_meta_improvement';

/** One row per query: clicks / impressions summed, CTR = clicks / impressions, position weighted by impressions. */
interface AggregatedQuery {
  query: string;
  isBranded: boolean;
  clicks: number;
  impressions: number;
  ctr: number; // %
  position: number; // 0 = no data
}

/** Aggregates a page's daily GSC rows into one row per query over the 28 days ending at the latest data date. */
const aggregatePageQueries = (websiteId: string, page: SubmittedPageItem) => {
  const siteRows = storage.getGscQueries(websiteId);
  const pageRows = siteRows.filter(q => q.pageUrl === page.pageUrl || q.cleanPath === page.cleanPath);
  const end = dataEndDate(siteRows.map(r => r.date));
  const start = addDays(end, -27);
  const acc: Record<string, AggregatedQuery & { pw: number; pi: number }> = {};
  pageRows.forEach(r => {
    if (r.date < start || r.date > end) return;
    const key = r.query.trim().toLowerCase();
    const a = (acc[key] ||= { query: r.query.trim(), isBranded: false, clicks: 0, impressions: 0, ctr: 0, position: 0, pw: 0, pi: 0 });
    a.isBranded = a.isBranded || !!r.isBranded;
    a.clicks += r.clicks || 0;
    a.impressions += r.impressions || 0;
    if (r.position > 0) {
      const w = Math.max(1, r.impressions || 0);
      a.pw += r.position * w;
      a.pi += w;
    }
  });
  const rows: AggregatedQuery[] = Object.values(acc)
    .map(({ pw, pi, ...a }) => ({
      ...a,
      ctr: a.impressions > 0 ? (a.clicks / a.impressions) * 100 : 0,
      position: pi > 0 ? Number((pw / pi).toFixed(1)) : 0
    }))
    .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  return { rows, start, end, hasRows: pageRows.length > 0 };
};

/** Statuses that explicitly say a page is NOT in Google's index (only set when URL Inspection data exists). */
const NOT_INDEXED_STATUSES: string[] = ['crawled_not_indexed', 'discovered_not_indexed', 'excluded_noindex', 'duplicate_no_canonical', 'not_found_404'];

interface AllPagesViewProps {
  website: Website;
  onOpenActivityPlanner?: () => void;
  onNavigateToConnections?: () => void;
  onNavigateToKeywords?: () => void;
}

export const AllPagesView: React.FC<AllPagesViewProps> = ({
  website,
  onOpenActivityPlanner,
  onNavigateToConnections,
  onNavigateToKeywords
}) => {
  const [activeTab, setActiveTab] = useState<
    'all' | 'indexed' | 'not_indexed' | 'zero_traffic' | 'zero_impressions' | 'top_performers'
  >('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [sortBy, setSortBy] = useState<'clicks' | 'sessions' | 'impressions' | 'position' | 'crawled'>('clicks');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 50;

  // Selection & Bulk deletion state
  const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
  const [dataVersion, setDataVersion] = useState(0);
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
  
  // Research & Plan Modal State
  const [selectedPageForModal, setSelectedPageForModal] = useState<SubmittedPageItem | null>(null);
  const [planTaskTitle, setPlanTaskTitle] = useState('');
  const [planTaskPriority, setPlanTaskPriority] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [taskAddedToast, setTaskAddedToast] = useState(false);
  const modalTitleId = useId();

  // Fetch submitted pages from storage
  const submittedPages = storage.getSubmittedPages(website.id);

  const handleToggleSelectPage = (id: string) => {
    setSelectedPageIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Removes pages: hides them from the list (also after later syncs) and deletes their stored GA4 / GSC rows. */
  const removePages = (ids: string[]) => storage.bulkDeleteSubmittedPages(website.id, ids);

  const handleDeleteSingle = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('Are you sure you want to remove this page?')) return;
    removePages([id]);
    setSelectedPageIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    setDataVersion(v => v + 1);
    setFeedbackToast('Page removed successfully');
    setTimeout(() => setFeedbackToast(null), 3000);
  };

  const handleBulkDelete = () => {
    const ids: string[] = Array.from(selectedPageIds);
    if (ids.length === 0) return;
    if (!window.confirm(`Are you sure you want to delete ${ids.length} selected pages?`)) return;
    removePages(ids);
    setSelectedPageIds(new Set());
    setDataVersion(v => v + 1);
    setFeedbackToast(`Successfully deleted ${ids.length} pages`);
    setTimeout(() => setFeedbackToast(null), 3000);
  };

  // Filter based on active tab and search filters
  const filteredPages = submittedPages.filter(page => {
    // Tab filter
    // "Seen in search" = had impressions in Search Console (proof it was indexed in that period).
    if (activeTab === 'indexed' && !(page.totalImpressions > 0)) return false;
    if (activeTab === 'not_indexed' && !NOT_INDEXED_STATUSES.includes(page.indexStatus)) return false;
    if (activeTab === 'zero_traffic' && !page.isZeroTraffic) return false;
    if (activeTab === 'zero_impressions' && !page.isZeroImpressions) return false;
    if (activeTab === 'top_performers' && !page.isTopPerformer) return false;

    // Category filter
    if (selectedCategory !== 'all' && page.category !== selectedCategory) return false;

    // Status filter
    if (selectedStatus !== 'all' && page.indexStatus !== selectedStatus) return false;

    // Search query
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchUrl = page.cleanPath.toLowerCase().includes(q) || page.pageUrl.toLowerCase().includes(q);
      const matchTitle = page.title.toLowerCase().includes(q);
      const matchQuery = page.topQueries.some(tq => tq.query.toLowerCase().includes(q));
      if (!matchUrl && !matchTitle && !matchQuery) return false;
    }

    return true;
  });

  // Sort
  filteredPages.sort((a, b) => {
    let valA = 0;
    let valB = 0;

    if (sortBy === 'clicks') {
      valA = a.totalClicks;
      valB = b.totalClicks;
    } else if (sortBy === 'sessions') {
      valA = a.totalSessions;
      valB = b.totalSessions;
    } else if (sortBy === 'impressions') {
      valA = a.totalImpressions;
      valB = b.totalImpressions;
    } else if (sortBy === 'position') {
      valA = a.avgPosition || 999;
      valB = b.avgPosition || 999;
      // for position, lower is better by default in asc
      return sortDirection === 'asc' ? valA - valB : valB - valA;
    } else if (sortBy === 'crawled') {
      valA = new Date(a.lastCrawledAt).getTime();
      valB = new Date(b.lastCrawledAt).getTime();
    }

    return sortDirection === 'asc' ? valA - valB : valB - valA;
  });

  // KPI Metrics
  const totalCount = submittedPages.length;
  // Index status is not checked (no URL Inspection). Only pages with impressions are known to be in Google's index,
  // and "not indexed" is only counted for pages with an explicit not-indexed status.
  const indexedCount = submittedPages.filter(p => p.totalImpressions > 0).length;
  const notIndexedCount = submittedPages.filter(p => NOT_INDEXED_STATUSES.includes(p.indexStatus)).length;
  const indexStatusKnown = notIndexedCount > 0;
  const zeroTrafficCount = submittedPages.filter(p => p.isZeroTraffic).length;
  const zeroImpCount = submittedPages.filter(p => p.isZeroImpressions).length;

  const categories = Array.from(new Set(submittedPages.map(p => p.category))).filter(Boolean);

  const totalPages = Math.ceil(filteredPages.length / PAGE_SIZE) || 1;
  const paginatedPages = filteredPages.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const getStatusBadge = (status: SubmittedPageItem['indexStatus'], label: string) => {
    switch (status) {
      case 'indexed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            {label}
          </span>
        );
      case 'crawled_not_indexed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
            <AlertTriangle className="w-3 h-3 text-amber-600" />
            {label}
          </span>
        );
      case 'discovered_not_indexed':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
            <Clock className="w-3 h-3 text-blue-600" />
            {label}
          </span>
        );
      case 'excluded_noindex':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
            <EyeOff className="w-3 h-3 text-purple-600" />
            {label}
          </span>
        );
      case 'not_found_404':
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
            <XCircle className="w-3 h-3 text-rose-600" />
            {label}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
            {label}
          </span>
        );
    }
  };

  const handleCreateActivityTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPageForModal || !planTaskTitle.trim()) return;

    const newActivity: Activity = {
      id: `act-${Date.now()}`,
      websiteId: website.id,
      title: planTaskTitle.trim(),
      description: `Target URL: ${selectedPageForModal.cleanPath}\nStatus: ${selectedPageForModal.indexStatusLabel}\nPriority: ${planTaskPriority}\nCategory: ${selectedPageForModal.category}`,
      type: ADD_TASK_TYPE,
      priority: planTaskPriority,
      status: 'approved',
      effort: 'medium',
      impact: selectedPageForModal.isZeroTraffic ? 'high' : 'medium',
      assignedUser: 'SEO Specialist',
      dueDate: addDays(today(), 7),
      month: currentMonth(),
      relatedPageUrl: selectedPageForModal.pageUrl,
      relatedKeyword: selectedPageForModal.topQueries[0]?.query || '',
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newActivity);
    setTaskAddedToast(true);
    setPlanTaskTitle('');
    setTimeout(() => {
      setTaskAddedToast(false);
    }, 3000);
  };

  return (
    <div className="space-y-6">
      
      {/* View Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="w-full">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Layers className="w-5 h-5 text-blue-600" />
            All Pages
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Every URL that appears in this site's Search Console or GA4 data. Index status is not checked; use URL Inspection in Search Console for that.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap pt-2 border-t border-slate-100">
          <div
            className="px-3.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1.5 shadow-xs"
            title="Pages with impressions are in Google's index. For other pages the index status is unknown."
          >
            <Clock className="w-4 h-4 text-slate-500" />
            <span>Index status not checked · {indexedCount}/{totalCount} URLs had search impressions</span>
          </div>
          {onOpenActivityPlanner && (
            <button
              onClick={onOpenActivityPlanner}
              className="px-3.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 shadow-xs transition-all flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span>Activity Planner</span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div
          onClick={() => setActiveTab('all')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            activeTab === 'all'
              ? 'bg-blue-100/70 border-blue-400 ring-2 ring-blue-400'
              : 'bg-blue-50/60 border-blue-200 hover:bg-blue-100/50'
          }`}
        >
          <div className="text-xs font-bold text-blue-800 uppercase tracking-wider">Total URLs</div>
          <div className="text-2xl font-extrabold text-blue-950 mt-1">{totalCount}</div>
          <div className="text-xs text-blue-700/80 mt-0.5 font-medium">In GSC / GA4 data</div>
        </div>

        <div
          onClick={() => setActiveTab('indexed')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            activeTab === 'indexed'
              ? 'bg-emerald-100/80 border-emerald-500 ring-2 ring-emerald-400'
              : 'bg-emerald-50/60 border-emerald-200 hover:bg-emerald-100/50'
          }`}
        >
          <div className="text-xs font-bold text-emerald-800 uppercase tracking-wider">Seen in Search</div>
          <div className="text-2xl font-extrabold text-emerald-900 mt-1">{indexedCount}</div>
          <div className="text-xs text-emerald-700 font-semibold mt-0.5">Had impressions (GSC)</div>
        </div>

        {indexStatusKnown ? (
          <div
            onClick={() => setActiveTab('not_indexed')}
            className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
              activeTab === 'not_indexed'
                ? 'bg-amber-100/80 border-amber-500 ring-2 ring-amber-400'
                : 'bg-amber-50/60 border-amber-200 hover:bg-amber-100/50'
            }`}
          >
            <div className="text-xs font-bold text-amber-800 uppercase tracking-wider">Not Indexed</div>
            <div className="text-2xl font-extrabold text-amber-900 mt-1">{notIndexedCount}</div>
            <div className="text-xs text-amber-700 font-semibold mt-0.5">Excluded / Crawled</div>
          </div>
        ) : (
          <div className="p-4 rounded-2xl border shadow-xs bg-slate-50 border-slate-200" title="The app does not query Google's URL Inspection API, so it cannot tell which pages are not indexed.">
            <div className="text-xs font-bold text-slate-600 uppercase tracking-wider">Not Indexed</div>
            <div className="text-2xl font-extrabold text-slate-400 mt-1">—</div>
            <div className="text-xs text-slate-500 font-semibold mt-0.5">Index status not checked</div>
          </div>
        )}

        <div
          onClick={() => setActiveTab('zero_traffic')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            activeTab === 'zero_traffic'
              ? 'bg-rose-100/80 border-rose-500 ring-2 ring-rose-400'
              : 'bg-rose-50/60 border-rose-200 hover:bg-rose-100/50'
          }`}
        >
          <div className="text-xs font-bold text-rose-800 uppercase tracking-wider">Zero Traffic</div>
          <div className="text-2xl font-extrabold text-rose-900 mt-1">{zeroTrafficCount}</div>
          <div className="text-xs text-rose-700 font-semibold mt-0.5">0 Sessions</div>
        </div>

        <div
          onClick={() => setActiveTab('zero_impressions')}
          className={`p-4 rounded-2xl border transition-all cursor-pointer shadow-xs ${
            activeTab === 'zero_impressions'
              ? 'bg-purple-100/80 border-purple-500 ring-2 ring-purple-400'
              : 'bg-purple-50/60 border-purple-200 hover:bg-purple-100/50'
          }`}
        >
          <div className="text-xs font-bold text-purple-800 uppercase tracking-wider">Zero Impressions</div>
          <div className="text-2xl font-extrabold text-purple-900 mt-1">{zeroImpCount}</div>
          <div className="text-xs text-purple-700 font-semibold mt-0.5">Invisible in Search</div>
        </div>
      </div>

      {/* Tabs & Filters Bar */}
      <div className="space-y-3">
        {/* Navigation Multi-Colored Filter Tabs */}
        <div className="flex items-center gap-1.5 p-1 bg-white border border-slate-200 rounded-2xl shadow-xs overflow-x-auto">
          {[
            { id: 'all', label: 'All URLs', count: totalCount, activeClass: 'bg-slate-900 text-white shadow-xs', inactiveClass: 'bg-slate-50 text-slate-700 hover:bg-slate-100' },
            { id: 'indexed', label: 'Seen in Search', count: indexedCount, activeClass: 'bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-200', inactiveClass: 'bg-emerald-50 text-emerald-900 hover:bg-emerald-100 border border-emerald-200' },
            ...(indexStatusKnown
              ? [{ id: 'not_indexed', label: 'Not Indexed', count: notIndexedCount, activeClass: 'bg-amber-600 text-white shadow-xs ring-2 ring-amber-200', inactiveClass: 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200' }]
              : []),
            { id: 'zero_traffic', label: 'Zero Traffic', count: zeroTrafficCount, activeClass: 'bg-rose-600 text-white shadow-xs ring-2 ring-rose-200', inactiveClass: 'bg-rose-50 text-rose-900 hover:bg-rose-100 border border-rose-200' },
            { id: 'zero_impressions', label: 'Zero Impressions', count: zeroImpCount, activeClass: 'bg-purple-600 text-white shadow-xs ring-2 ring-purple-200', inactiveClass: 'bg-purple-50 text-purple-900 hover:bg-purple-100 border border-purple-200' },
            { id: 'top_performers', label: 'Top Performers', count: submittedPages.filter(p => p.isTopPerformer).length, activeClass: 'bg-blue-600 text-white shadow-xs ring-2 ring-blue-200', inactiveClass: 'bg-blue-50 text-blue-900 hover:bg-blue-100 border border-blue-200' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => {
                setActiveTab(tab.id as any);
                setCurrentPage(1);
              }}
              className={`px-3.5 py-2 text-xs font-bold rounded-xl whitespace-nowrap transition-all flex items-center gap-2 ${
                activeTab === tab.id
                  ? tab.activeClass
                  : tab.inactiveClass
              }`}
            >
              <span>{tab.label}</span>
              <span className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-bold ${
                activeTab === tab.id ? 'bg-white/20 text-white' : 'bg-black/5 text-slate-700'
              }`}>
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Search & Selectors Toolbar */}
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search submitted URL path, title, or ranking query..."
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none"
            />
          </div>

          {/* Category Filter */}
          <select
            value={selectedCategory}
            onChange={e => {
              setSelectedCategory(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Categories</option>
            {categories.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          {/* Status Filter (only when index statuses are actually known) */}
          {indexStatusKnown && (
          <select
            value={selectedStatus}
            onChange={e => {
              setSelectedStatus(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Index Statuses</option>
            <option value="indexed">Indexed</option>
            <option value="crawled_not_indexed">Crawled – currently not indexed</option>
            <option value="discovered_not_indexed">Discovered – currently not indexed</option>
            <option value="excluded_noindex">Excluded by 'noindex' tag</option>
            <option value="duplicate_no_canonical">Duplicate without canonical</option>
            <option value="not_found_404">Not found (404 Error)</option>
          </select>
          )}

          {/* Sort */}
          <div className="flex items-center gap-1.5">
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value as any)}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="clicks">Sort: GSC Clicks</option>
              <option value="sessions">Sort: GA4 Sessions</option>
              <option value="impressions">Sort: Impressions</option>
              <option value="position">Sort: Avg Position</option>
            </select>
            <button
              onClick={() => setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc')}
              className="p-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-slate-600 hover:text-slate-900 transition-colors shadow-xs"
              title="Toggle sort direction"
              aria-label={`Sort direction: ${sortDirection === 'asc' ? 'ascending' : 'descending'}. Click to reverse.`}
            >
              <ArrowUpDown className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Toast */}
      {feedbackToast && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold rounded-xl flex items-center gap-2 shadow-xs">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{feedbackToast}</span>
        </div>
      )}

      {/* Bulk Action Toolbar */}
      {selectedPageIds.size > 0 && (
        <div className="flex items-center justify-between p-3.5 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs text-xs">
          <div className="flex items-center gap-2 text-blue-900 font-bold">
            <span className="px-2 py-0.5 rounded-md bg-blue-600 text-white font-mono text-[11px]">
              {selectedPageIds.size}
            </span>
            <span>page{selectedPageIds.size > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelectedPageIds(new Set())}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-700 font-semibold transition-colors"
            >
              Clear Selection
            </button>
            <button
              onClick={handleBulkDelete}
              className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Selected ({selectedPageIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {/* Pages Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="w-10 px-3 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={paginatedPages.length > 0 && paginatedPages.every(p => selectedPageIds.has(p.id))}
                    onChange={() => {
                      if (paginatedPages.every(p => selectedPageIds.has(p.id))) {
                        setSelectedPageIds(prev => {
                          const next = new Set(prev);
                          paginatedPages.forEach(p => next.delete(p.id));
                          return next;
                        });
                      } else {
                        setSelectedPageIds(prev => {
                          const next = new Set(prev);
                          paginatedPages.forEach(p => next.add(p.id));
                          return next;
                        });
                      }
                    }}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                    aria-label="Select all pages on this page of results"
                  />
                </th>
                <th className={th}>Page</th>
                <th className={th + ' text-right'} title="Search Console clicks, with click-through rate">Clicks</th>
                <th className={th + ' text-right hidden md:table-cell'} title="Search Console impressions">Impressions</th>
                <th className={th + ' text-right hidden md:table-cell'} title="Average Google position (lower is better)">Position</th>
                <th className={th + ' text-right hidden sm:table-cell'} title="GA4 sessions">Sessions</th>
                <th className={th + ' w-20'}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans bg-white">
              {paginatedPages.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-6 py-14 text-center text-slate-500">
                    {totalCount === 0 ? (
                      <div className="max-w-md mx-auto space-y-3">
                        <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto border border-blue-200 shadow-xs">
                          <Layers className="w-6 h-6" />
                        </div>
                        <p className="text-sm font-bold text-slate-900">No Submitted Pages Yet for {website.name}</p>
                        <p className="text-xs text-slate-500 leading-relaxed">
                          Pages are populated automatically when you connect Google Search Console and GA4, or when XML sitemaps are imported for <span className="font-mono text-slate-700 font-semibold">{website.domain}</span>.
                        </p>
                        <div className="flex items-center justify-center gap-2 pt-2">
                          {onNavigateToConnections && (
                            <button
                              onClick={onNavigateToConnections}
                              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Connect Search Console & GA4</span>
                            </button>
                          )}
                          {onNavigateToKeywords && (
                            <button
                              onClick={onNavigateToKeywords}
                              className="px-3.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold border border-slate-300 shadow-xs transition-all"
                            >
                              <span>Track Keywords</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <FileText className="w-8 h-8 text-slate-400 mx-auto mb-2 opacity-50" />
                        <p className="text-sm font-bold text-slate-800">No Matching URLs Found</p>
                        <p className="text-xs text-slate-500 mt-1">
                          Try adjusting your search query, status filters, or category dropdown above.
                        </p>
                      </div>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedPages.map(page => (
                  <tr key={page.id} onClick={() => setSelectedPageForModal(page)} className={`hover:bg-blue-50/40 transition-colors group cursor-pointer ${selectedPageIds.has(page.id) ? 'bg-blue-50/60' : ''}`}>
                    <td className="w-10 px-3 py-2.5 text-center" onClick={e => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedPageIds.has(page.id)}
                        onChange={() => handleToggleSelectPage(page.id)}
                        className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        aria-label={`Select ${page.cleanPath}`}
                      />
                    </td>
                    <td className={td + ' max-w-0 w-full'}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-slate-900 truncate" title={page.cleanPath}>{page.cleanPath}</span>
                        <a href={page.pageUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="shrink-0 text-slate-300 hover:text-blue-600" aria-label="Open page">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 min-w-0 text-[10px]">
                        <span className="font-semibold text-indigo-700 bg-indigo-50 px-1.5 rounded border border-indigo-100 shrink-0">{page.category}</span>
                        {NOT_INDEXED_STATUSES.includes(page.indexStatus) ? (
                          <span className="shrink-0">{getStatusBadge(page.indexStatus, page.indexStatusLabel)}</span>
                        ) : page.totalImpressions === 0 ? (
                          <span className="text-slate-400 shrink-0">No impressions · index status not checked</span>
                        ) : null}
                        {page.topQueries[0] && <span className="text-slate-500 truncate font-mono" title={page.topQueries[0].query}>↳ {page.topQueries[0].query}</span>}
                      </div>
                    </td>
                    <td className={td}>
                      <StackCell main={fmt(page.totalClicks)} sub={page.totalImpressions > 0 ? `${fmt(page.ctr, 1)}% CTR` : undefined} />
                    </td>
                    <td className={td + ' hidden md:table-cell'}>
                      <StackCell main={compact(page.totalImpressions)} />
                    </td>
                    <td className={td + ' hidden md:table-cell'}>
                      <PositionCell cur={page.avgPosition} />
                    </td>
                    <td className={td + ' hidden sm:table-cell'}>
                      <StackCell main={fmt(page.totalSessions)} />
                    </td>
                    <td className={td + ' text-right whitespace-nowrap'} onClick={e => e.stopPropagation()}>
                      <button
                        onClick={() => setSelectedPageForModal(page)}
                        className="p-1.5 rounded-lg text-blue-700 bg-blue-50 hover:bg-blue-600 hover:text-white transition"
                        title="Page details & plan"
                        aria-label="Page details and plan"
                      >
                        <BarChart3 className="w-4 h-4" />
                      </button>
                      <button
                        onClick={e => handleDeleteSingle(page.id, e)}
                        className="p-1.5 ml-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                        title="Remove this page"
                        aria-label="Remove this page"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        {filteredPages.length > PAGE_SIZE && (
          <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-slate-500">
              Showing <span className="font-bold text-slate-800">{(currentPage - 1) * PAGE_SIZE + 1}</span> to{' '}
              <span className="font-bold text-slate-800">
                {Math.min(currentPage * PAGE_SIZE, filteredPages.length)}
              </span>{' '}
              of <span className="font-bold text-slate-800">{filteredPages.length}</span> submitted URLs
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all shadow-xs"
              >
                Previous
              </button>

              <span className="px-3 py-1 bg-white border border-slate-300 rounded-lg text-blue-700 font-mono font-bold shadow-xs">
                Page {currentPage} of {totalPages}
              </span>

              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all shadow-xs"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Research & Plan Detail Modal for Submitted Pages */}
      {selectedPageForModal && (
        <Modal
          onClose={() => setSelectedPageForModal(null)}
          labelledBy={modalTitleId}
          layout="custom"
          className="bg-white border border-slate-200 rounded-2xl max-w-4xl shadow-2xl"
          closeButtonClassName="top-3 right-3 sm:top-4 sm:right-4"
        >
            
            {/* Header */}
            <div className="pl-4 sm:pl-6 pr-14 py-4 border-b border-slate-200 flex items-center justify-between shrink-0 bg-slate-50">
              <div className="flex items-center gap-3 min-w-0">
                <div className="hidden sm:block shrink-0 p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-blue-600">
                  <FileText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <h3 id={modalTitleId} className="text-base font-bold text-slate-900 truncate max-w-full sm:max-w-lg">{selectedPageForModal.cleanPath}</h3>
                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-800 font-semibold border border-slate-300">
                      {selectedPageForModal.category}
                    </span>
                    {NOT_INDEXED_STATUSES.includes(selectedPageForModal.indexStatus)
                      ? getStatusBadge(selectedPageForModal.indexStatus, selectedPageForModal.indexStatusLabel)
                      : selectedPageForModal.totalImpressions > 0
                        ? getStatusBadge('indexed', 'Seen in search (has impressions)')
                        : getStatusBadge('unknown' as SubmittedPageItem['indexStatus'], 'Index status not checked')}
                  </div>
                  <a
                    href={selectedPageForModal.pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-blue-600 hover:underline flex items-center gap-1 mt-0.5 font-mono min-w-0"
                  >
                    <span className="truncate">{selectedPageForModal.pageUrl}</span>
                    <ExternalLink className="w-3 h-3 shrink-0" />
                  </a>
                </div>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-6">
              
              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[10px] text-slate-500 font-bold uppercase">GA4 Organic Sessions</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{selectedPageForModal.totalSessions.toLocaleString()}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Recorded user visits</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[10px] text-slate-500 font-bold uppercase">GSC Total Clicks</div>
                  <div className="text-2xl font-bold text-emerald-700 mt-1">{selectedPageForModal.totalClicks.toLocaleString()}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">CTR: {selectedPageForModal.ctr}%</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[10px] text-slate-500 font-bold uppercase">GSC Impressions</div>
                  <div className="text-2xl font-bold text-blue-700 mt-1">{selectedPageForModal.totalImpressions.toLocaleString()}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Search visibility</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[10px] text-slate-500 font-bold uppercase">Average Position</div>
                  <div className="text-2xl font-bold text-amber-700 mt-1">
                    {selectedPageForModal.avgPosition > 0 ? `#${selectedPageForModal.avgPosition}` : '–'}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">Rank in Google SERPs</div>
                </div>
              </div>

              {/* Index & Technical Crawl Status */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-blue-600" />
                  Indexing
                </h4>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {selectedPageForModal.totalImpressions > 0
                    ? 'This page had impressions in Search Console, so it was in Google\'s index during that period'
                    : 'Index status not checked: this page had no Search Console impressions in the synced data'}. For index status, crawl dates, mobile usability and Core Web Vitals, open the{' '}
                  <a className="text-blue-700 font-semibold hover:underline" target="_blank" rel="noreferrer" href={`https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(storage.getGscConnections()[selectedPageForModal.websiteId]?.siteUrl || '')}&id=${encodeURIComponent(selectedPageForModal.pageUrl)}`}>
                    URL Inspection tool in Search Console
                  </a>.
                </p>
                {selectedPageForModal.diagnosisNote && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900 font-medium mt-2">
                    <span className="font-bold">Diagnostic Observation: </span>
                    {selectedPageForModal.diagnosisNote}
                  </div>
                )}
              </div>

              {/* Ranking Search Queries & Tracked Keywords */}
              <div className="space-y-4">
                {/* Tracked Keywords for this URL */}
                {(() => {
                  const trackedKws = storage.getKeywords(website.id).filter(k => {
                    try {
                      return new URL(k.targetUrl).pathname === selectedPageForModal.cleanPath || k.targetUrl === selectedPageForModal.pageUrl;
                    } catch {
                      return k.targetUrl === selectedPageForModal.pageUrl;
                    }
                  });

                  if (trackedKws.length === 0) return null;

                  return (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <h5 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                          <BarChart3 className="w-4 h-4 text-blue-600" />
                          Tracked Keywords Targeting This Page ({trackedKws.length})
                        </h5>
                        <span className="text-[10px] text-slate-500">Source: Keyword Tracking Engine</span>
                      </div>
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className={th}>Keyword</th>
                            <th className={`${th} text-right`}>Rank</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {trackedKws.map((kw) => (
                            <tr key={kw.id} className="hover:bg-slate-50">
                              <td className={`${td} max-w-0 w-full`}>
                                <div className="font-bold text-slate-900 truncate" title={kw.keyword}>{kw.keyword}</div>
                                <div className="text-[10px] text-slate-500 truncate capitalize">{kw.device || 'mobile'} · {kw.country || 'Global'}{kw.category ? ` · ${kw.category}` : ''}</div>
                              </td>
                              <td className={`${td} text-right font-mono font-bold text-slate-900 whitespace-nowrap`}>{kw.currentRank ? `#${kw.currentRank}` : <span className="text-slate-400 font-normal font-sans">Not ranked</span>}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })()}

                {/* Google Search Console Queries */}
                <div>
                  {(() => {
                    const agg = aggregatePageQueries(website.id, selectedPageForModal);
                    // Pages kept only as a stored list (no daily rows) fall back to their saved top queries.
                    const queriesToShow: AggregatedQuery[] = agg.hasRows
                      ? agg.rows
                      : selectedPageForModal.topQueries.map(q => ({ ...q, isBranded: !!q.isBranded }));

                    return (
                      <div>
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 flex items-center justify-between gap-2 flex-wrap">
                          <span>Discovered Ranking Queries ({queriesToShow.length})</span>
                          <span className="text-[10px] text-slate-500 font-normal normal-case tracking-normal">
                            Source: Google Search Console{agg.hasRows ? ` · last 28 days (${agg.start} to ${agg.end})` : ''}
                          </span>
                        </h4>
                        {queriesToShow.length === 0 ? (
                          <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs text-slate-500">
                            {agg.hasRows
                              ? `No Search Console queries for this URL between ${agg.start} and ${agg.end}.`
                              : 'No query ranking data recorded for this URL in GSC yet.'}
                          </div>
                        ) : (
                          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 border-b border-slate-200">
                                <tr>
                                  <th className={th}>Search query</th>
                                  <th className={`${th} text-right`}>Clicks</th>
                                  <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
                                  <th className={`${th} text-right`}>Position</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {queriesToShow.map(q => (
                                  <tr key={q.query} className="hover:bg-slate-50">
                                    <td className={`${td} max-w-0 w-full`}>
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span className="font-bold text-slate-900 truncate" title={q.query}>{q.query}</span>
                                        {q.isBranded && <span className="shrink-0 text-[9px] px-1.5 bg-amber-100 text-amber-800 rounded font-bold border border-amber-200">Brand</span>}
                                      </div>
                                    </td>
                                    <td className={td}><StackCell main={fmt(q.clicks)} sub={`${fmt(Number(q.ctr), 1)}% CTR`} /></td>
                                    <td className={`${td} hidden sm:table-cell text-right font-mono text-slate-700`}>{fmt(q.impressions)}</td>
                                    <td className={td}><PositionCell cur={Number(q.position)} /></td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Add Activity Task Form */}
              <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Add Optimization Task to Activity Planner
                    </h4>
                  </div>
                  {taskAddedToast && (
                    <span className="text-[11px] text-emerald-700 font-bold flex items-center gap-1">
                      <Check className="w-3.5 h-3.5" /> Added to Activity Planner!
                    </span>
                  )}
                </div>

                <form onSubmit={handleCreateActivityTask} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      placeholder={`e.g. Optimize title tag & internal links for ${selectedPageForModal.cleanPath}`}
                      value={planTaskTitle}
                      onChange={e => setPlanTaskTitle(e.target.value)}
                      className="sm:col-span-2 px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none shadow-xs"
                    />

                    <div className="flex items-center gap-2">
                      <select
                        value={planTaskPriority}
                        onChange={e => setPlanTaskPriority(e.target.value as any)}
                        className="w-1/2 px-2.5 py-2 bg-white border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 shadow-xs"
                      >
                        <option value="critical">Critical</option>
                        <option value="high">High Priority</option>
                        <option value="medium">Medium</option>
                        <option value="low">Low Priority</option>
                      </select>

                      <button
                        type="submit"
                        disabled={!planTaskTitle.trim()}
                        className="w-1/2 px-3 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-xl text-xs shadow-xs transition-all flex items-center justify-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Task</span>
                      </button>
                    </div>
                  </div>
                </form>
              </div>

            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <span className="text-[11px] text-slate-600">
                URL Status: <strong className="text-slate-900">{selectedPageForModal.totalImpressions > 0 ? 'Seen in search (has impressions)' : 'Index status not checked'}</strong>
              </span>
              <button
                onClick={() => setSelectedPageForModal(null)}
                className="px-4 py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold transition-colors"
              >
                Close
              </button>
            </div>

        </Modal>
      )}

    </div>
  );
};
