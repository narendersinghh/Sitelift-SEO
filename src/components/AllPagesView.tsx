import React, { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { urlPath } from '../utils/keywordUrl';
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
  Download,
  Map as MapIcon,
  SplitSquareVertical
} from 'lucide-react';
import { Website, SubmittedPageItem, Activity, ActivityType, PageMetricDaily, DecliningPageItem } from '../types';
import { computePageItem } from '../services/decliningPagesEngine';
import { currentPeriod, dayLabel, rangeLabel } from '../services/comparePeriod';
import { lastDataDate } from '../services/siteTotals';
import { storage } from '../services/storage';
import { addDays, currentMonth, dataEndDate, today } from '../utils/dates';
import { fmt, compact, StackCell, PositionCell, th, td } from './ui/metrics';
import { Modal } from './ui/Modal';
import { CapsuleTabs, capsuleTabPanelProps } from './ui/CapsuleTabs';
import { joinPages, normPath, PageRow, PagesTab, readPagesTab, rowAsPage, writePagesTab } from '../services/sitemapPages';
import { useSitemap } from './pages/useSitemap';
import { NotSeenBadge, SitemapEmpty, SitemapStatus, SourceBadges } from './pages/SitemapParts';
import { downloadCsvRows } from '../utils/csv';
import { can } from '../services/permissions';
import { seoChannelLabel } from '../services/channels';
import { categoryOptions, classifyPage, inScope, matchesCategory, scopeVersion, subscribeScope, type PageClass } from '../services/pageClassify';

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
  onOpenCategories?: () => void;
  /** Opens the period comparison (clicks, impressions, brand vs non-brand) for one page. */
  onOpenPageDetail?: (item: DecliningPageItem) => void;
}

type PageFilter =
  | 'all'
  | 'indexed'
  | 'not_seen'
  | 'not_indexed'
  | 'zero_traffic'
  | 'top_performers'
  | 'sitemap_not_search'
  | 'search_not_sitemap'
  | 'ga4_only';

type SortKey = 'clicks' | 'sessions' | 'impressions' | 'position' | 'lastmod';

const EMPTY_ROWS: PageMetricDaily[] = [];
const PAGE_SIZE = 50;
const SMALL_BTN = 'inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg text-xs font-semibold text-slate-700';
const classLabel = (c: PageClass) => (c.sub ? `${c.main} › ${c.sub}` : c.main);

const isNotIndexed = (r: PageRow) => !!r.page && NOT_INDEXED_STATUSES.includes(r.page.indexStatus);

const matchesFilter = (r: PageRow, f: PageFilter): boolean => {
  switch (f) {
    case 'indexed':
      return r.impressions > 0;
    case 'not_seen':
      return !(r.impressions > 0);
    case 'not_indexed':
      return isNotIndexed(r);
    case 'zero_traffic':
      return r.clicks === 0 && r.sessions === 0;
    case 'top_performers':
      return r.clicks > 50;
    case 'sitemap_not_search':
      return r.inSitemap && !(r.impressions > 0);
    case 'search_not_sitemap':
      return r.inSearch && !r.inSitemap;
    case 'ga4_only':
      return r.inGa4 && !r.inSearch && !r.inSitemap;
    default:
      return true;
  }
};

const FILTERS: PageFilter[] = ['all', 'indexed', 'not_seen', 'not_indexed', 'zero_traffic', 'top_performers', 'sitemap_not_search', 'search_not_sitemap', 'ga4_only'];

/** One pass over the rows: how many match each filter. */
const countFilters = (rows: PageRow[]): Record<PageFilter, number> => {
  const c = Object.fromEntries(FILTERS.map(f => [f, 0])) as Record<PageFilter, number>;
  for (const r of rows) for (const f of FILTERS) if (matchesFilter(r, f)) c[f]++;
  return c;
};

export const AllPagesView: React.FC<AllPagesViewProps> = ({
  website,
  onOpenActivityPlanner,
  onNavigateToConnections,
  onNavigateToKeywords,
  onOpenCategories,
  onOpenPageDetail
}) => {
  const scopeVer = useSyncExternalStore(subscribeScope, scopeVersion, scopeVersion);
  const [showOutOfScope, setShowOutOfScope] = useState(false);
  const [tab, setTabState] = useState<PagesTab>(() => readPagesTab());
  const [filter, setFilter] = useState<PageFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState('all');
  const [sortBy, setSortBy] = useState<SortKey>('clicks');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);

  // Selection & Bulk deletion state (row keys)
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [dataVersion, setDataVersion] = useState(0);
  const [showHidden, setShowHidden] = useState(false);
  const [hiddenSearch, setHiddenSearch] = useState('');
  const [feedbackToast, setFeedbackToast] = useState<string | null>(null);

  // Research & Plan Modal State
  const [selectedPageForModal, setSelectedPageForModal] = useState<SubmittedPageItem | null>(null);
  const [selectedRow, setSelectedRow] = useState<PageRow | null>(null);
  const [planTaskTitle, setPlanTaskTitle] = useState('');
  const [planTaskPriority, setPlanTaskPriority] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [taskAddedToast, setTaskAddedToast] = useState(false);
  const modalTitleId = useId();
  const hiddenTitleId = useId();

  const canEdit = can('keywords');
  const sitemap = useSitemap(website.id);

  // Follow the tab in the URL (back/forward, links), and write it there when it changes.
  useEffect(() => {
    const f = () => setTabState(readPagesTab());
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const setTab = (t: PagesTab) => {
    setTabState(t);
    writePagesTab(t);
    setCurrentPage(1);
    setFilter('all');
  };
  useEffect(() => {
    setSelectedKeys(new Set());
    setCurrentPage(1);
  }, [website.id]);

  // ---- Data: recomputed only when the stored data changes (never per row or per keystroke) ----
  const gscConn = storage.getGscConnections()[website.id];
  const gaConn = storage.getGaConnections()[website.id];
  const ga4All = storage.getSeoPageMetrics(website.id);
  const ga4Ref = ga4All.length ? ga4All : EMPTY_ROWS; // the stored array keeps its identity until a sync replaces it
  const hidden = storage.getHiddenPagePaths(website.id);
  const hiddenStamp = `${hidden.length}|${hidden[hidden.length - 1] || ''}`;
  const syncStamp = `${gscConn?.lastSyncedAt || ''}|${gaConn?.lastSyncedAt || ''}`;

  const searchPages = useMemo(
    () => storage.getSubmittedPages(website.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [website.id, syncStamp, hiddenStamp, dataVersion]
  );
  const joined = useMemo(
    () =>
      joinPages({
        websiteId: website.id,
        domain: website.domain,
        searchPages,
        ga4Rows: ga4Ref,
        sitemapUrls: sitemap.data?.urls || [],
        hiddenPaths: storage.getHiddenPagePaths(website.id)
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [website.id, website.domain, searchPages, ga4Ref, sitemap.data, hiddenStamp]
  );

  // Main / sub category and analysis scope of every row (rules, scope settings and sitemap change them).
  const rulesVer = storage.dataVersion('sitelift_category_rules') + '|' + storage.dataVersion('sitelift_websites') + '|' + scopeVer;
  const meta = useMemo(() => {
    const m = new Map<string, { cls: PageClass; out: string }>();
    for (const r of joined.all) {
      const sc = inScope(website.id, r.url && /^https?:/i.test(r.url) ? r.url : r.path);
      m.set(r.key, { cls: classifyPage(website.id, r.path, r.url), out: sc.inScope ? '' : sc.reason });
    }
    return m;
  }, [joined, website.id, rulesVer]);
  const scopedAll = useMemo(() => (showOutOfScope ? joined.all : joined.all.filter(r => !meta.get(r.key)?.out)), [joined, meta, showOutOfScope]);
  const scopedSitemap = useMemo(() => (showOutOfScope ? joined.sitemap : joined.sitemap.filter(r => !meta.get(r.key)?.out)), [joined, meta, showOutOfScope]);
  const outCount = joined.all.length - joined.all.filter(r => !meta.get(r.key)?.out).length;
  const baseRows = tab === 'sitemap' ? scopedSitemap : scopedAll;
  const counts = useMemo(() => countFilters(baseRows), [baseRows]);
  const catOpts = useMemo(() => categoryOptions(website.id), [website.id, rulesVer]);

  const hasSearchData = searchPages.length > 0 || !!gscConn?.siteUrl;
  const anyGa = useMemo(() => joined.all.some(r => r.inGa4), [joined]);
  const hasGaData = anyGa || !!gaConn?.propertyId;
  const sitemapRead = !!sitemap.data?.fetchedAt;
  const indexStatusKnown = counts.not_indexed > 0;

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const out = baseRows.filter(r => {
      if (filter !== 'all' && !matchesFilter(r, filter)) return false;
      if (selectedCategory !== 'all' && !matchesCategory(meta.get(r.key)?.cls || { main: 'Page', sub: '' }, selectedCategory)) return false;
      if (selectedStatus !== 'all' && r.page?.indexStatus !== selectedStatus) return false;
      if (q && !r.haystack.includes(q)) return false;
      return true;
    });
    const dir = sortDirection === 'asc' ? 1 : -1;
    /** null = no value: those rows stay at the end in both directions. */
    const val = (r: PageRow): number | null => {
      switch (sortBy) {
        case 'sessions':
          return r.sessions;
        case 'impressions':
          return r.impressions;
        case 'position':
          return r.position || null;
        case 'lastmod': {
          const t = r.lastmod ? Date.parse(r.lastmod) : NaN;
          return Number.isFinite(t) ? t : null;
        }
        default:
          return r.clicks;
      }
    };
    return out.sort((a, b) => {
      const x = val(a), y = val(b);
      return x === null || y === null ? (x === null ? 1 : 0) - (y === null ? 1 : 0) : (x - y) * dir;
    });
  }, [baseRows, filter, selectedCategory, selectedStatus, searchQuery, sortBy, sortDirection, meta]);

  const totalCount = baseRows.length;
  const totalPages = Math.ceil(filteredRows.length / PAGE_SIZE) || 1;
  const page = Math.min(currentPage, totalPages);
  const paginatedRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const handleToggleSelect = (key: string) => {
    setSelectedKeys(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  /** Every hidden page once (the stored list can hold "/a" and "/a/"), newest first. */
  const hiddenPaths = useMemo(() => Array.from(new Set(storage.getHiddenPagePaths(website.id).map(normPath))).reverse(), [website.id, hiddenStamp, dataVersion]);
  const hiddenShown = hiddenPaths.filter(p => p.toLowerCase().includes(hiddenSearch.trim().toLowerCase()));
  const restore = (paths: string[]) => {
    const back = new Set(paths);
    storage.unhidePagePaths(website.id, storage.getHiddenPagePaths(website.id).filter(p => back.has(normPath(p))));
    setDataVersion(v => v + 1);
    if (paths.length === hiddenPaths.length) setShowHidden(false);
  };
  const exportCsv = () =>
    downloadCsvRows(
      `pages-${website.domain}-${today()}.csv`,
      ['URL', 'Category', 'Sub category', 'In sitemap', 'In Search', 'In GA4', 'Clicks', 'Impressions', 'CTR %', 'Avg position', 'Organic sessions', 'Sitemap last modified', 'Outside the scope'],
      filteredRows.map(r => {
        const m = meta.get(r.key);
        return [r.url, m?.cls.main || r.category, m?.cls.sub, r.inSitemap ? 'yes' : 'no', r.inSearch ? 'yes' : 'no', r.inGa4 ? 'yes' : 'no', hasSearchData ? r.clicks : null, hasSearchData ? r.impressions : null, r.impressions > 0 ? r.ctr : null, r.position || null, hasGaData ? r.sessions : null, r.lastmod, m?.out];
      })
    );

  /** Hides pages from the lists (also after later syncs and sitemap reads). Their stored data is kept. */
  const hideRows = (keys: string[]) => {
    const rows = keys.map(k => joined.byKey.get(k)).filter((r): r is PageRow => !!r);
    storage.hidePagePaths(website.id, rows.flatMap(r => [r.path, ...r.pages.map(p => p.cleanPath)]).filter(Boolean));
  };

  const handleHideSingle = (key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!window.confirm('Hide this page from All Pages and Declining Pages? Its data is kept, and you can restore it under Hidden pages.')) return;
    hideRows([key]);
    setSelectedKeys(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setDataVersion(v => v + 1);
    setFeedbackToast('Page hidden. You can restore it under Hidden pages.');
    setTimeout(() => setFeedbackToast(null), 3000);
  };

  const handleBulkHide = () => {
    const keys: string[] = Array.from(selectedKeys);
    if (keys.length === 0) return;
    if (!window.confirm(`Hide ${keys.length} selected page${keys.length === 1 ? '' : 's'} from All Pages and Declining Pages? Their data is kept, and you can restore them under Hidden pages.`)) return;
    hideRows(keys);
    setSelectedKeys(new Set());
    setDataVersion(v => v + 1);
    setFeedbackToast(`${keys.length} page${keys.length === 1 ? '' : 's'} hidden. You can restore them under Hidden pages.`);
    setTimeout(() => setFeedbackToast(null), 3000);
  };

  const openRow = (r: PageRow) => {
    setSelectedRow(r);
    setSelectedPageForModal(rowAsPage(r, website.id));
  };

  const pickFilter = (f: PageFilter) => {
    setFilter(f);
    setCurrentPage(1);
  };

  const getStatusBadge = (status: SubmittedPageItem['indexStatus'], label: string) => {
    switch (status) {
      case 'indexed':
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
            <CheckCircle2 className="w-3 h-3 text-emerald-600" />
            {label}
          </span>
        );
      case 'crawled_not_indexed':
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
            <AlertTriangle className="w-3 h-3 text-amber-600" />
            {label}
          </span>
        );
      case 'discovered_not_indexed':
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
            <Clock className="w-3 h-3 text-blue-600" />
            {label}
          </span>
        );
      case 'excluded_noindex':
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
            <EyeOff className="w-3 h-3 text-purple-600" />
            {label}
          </span>
        );
      case 'not_found_404':
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
            <XCircle className="w-3 h-3 text-rose-600" />
            {label}
          </span>
        );
      default:
        return (
          <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
            {label}
          </span>
        );
    }
  };

  const modalClass = selectedRow ? meta.get(selectedRow.key)?.cls : undefined;
  const modalCategory = modalClass ? classLabel(modalClass) : selectedPageForModal?.category || '';

  const handleCreateActivityTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPageForModal || !planTaskTitle.trim()) return;

    const newActivity: Activity = {
      id: `act-${Date.now()}`,
      websiteId: website.id,
      title: planTaskTitle.trim(),
      description: `Target URL: ${selectedPageForModal.cleanPath}\nStatus: ${selectedPageForModal.indexStatusLabel}\nPriority: ${planTaskPriority}\nCategory: ${modalCategory}`,
      type: ADD_TASK_TYPE,
      priority: planTaskPriority,
      status: 'approved',
      effort: 'medium',
      impact: selectedPageForModal.isZeroTraffic ? 'high' : 'medium',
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

  const na = <span className="text-slate-400 font-mono">n/a</span>;

  // KPI cards: shortcuts to the filters of the current tab.
  const cards: { f: PageFilter; label: string; value: React.ReactNode; sub: string; tone: string; ring: string; disabled?: boolean; title?: string }[] =
    tab === 'sitemap'
      ? [
          { f: 'all', label: 'Sitemap URLs', value: sitemapRead ? totalCount : 'n/a', sub: 'Listed in the sitemap', tone: 'bg-blue-50/60 border-blue-200 text-blue-900', ring: 'ring-blue-400 border-blue-400 bg-blue-100/70' },
          { f: 'indexed', label: 'Seen in Search', value: counts.indexed, sub: 'Had impressions (GSC)', tone: 'bg-emerald-50/60 border-emerald-200 text-emerald-900', ring: 'ring-emerald-400 border-emerald-500 bg-emerald-100/80' },
          { f: 'not_seen', label: 'Not seen in search', value: hasSearchData ? counts.not_seen : 'n/a', sub: hasSearchData ? 'No impressions in the period' : 'Search Console not synced', tone: 'bg-slate-50 border-slate-200 text-slate-900', ring: 'ring-slate-400 border-slate-500 bg-slate-100', disabled: !hasSearchData },
          { f: 'zero_traffic', label: 'Zero Traffic', value: counts.zero_traffic, sub: '0 clicks and 0 sessions', tone: 'bg-rose-50/60 border-rose-200 text-rose-900', ring: 'ring-rose-400 border-rose-500 bg-rose-100/80' },
          { f: 'top_performers', label: 'Top Performers', value: counts.top_performers, sub: 'More than 50 clicks', tone: 'bg-purple-50/60 border-purple-200 text-purple-900', ring: 'ring-purple-400 border-purple-500 bg-purple-100/80' }
        ]
      : [
          { f: 'all', label: 'Total URLs', value: totalCount, sub: 'Sitemap, Search and GA4', tone: 'bg-blue-50/60 border-blue-200 text-blue-900', ring: 'ring-blue-400 border-blue-400 bg-blue-100/70' },
          { f: 'sitemap_not_search', label: 'Never in search', value: sitemapRead ? counts.sitemap_not_search : 'n/a', sub: 'In sitemap, no impressions', tone: 'bg-slate-50 border-slate-200 text-slate-900', ring: 'ring-slate-400 border-slate-500 bg-slate-100', disabled: !sitemapRead },
          { f: 'search_not_sitemap', label: 'Missing from sitemap', value: sitemapRead ? counts.search_not_sitemap : 'n/a', sub: 'Getting search traffic', tone: 'bg-amber-50/60 border-amber-200 text-amber-900', ring: 'ring-amber-400 border-amber-500 bg-amber-100/80', disabled: !sitemapRead },
          { f: 'ga4_only', label: 'GA4 only', value: counts.ga4_only, sub: 'Not in sitemap or search', tone: 'bg-yellow-50 border-yellow-200 text-yellow-900', ring: 'ring-yellow-400 border-yellow-500 bg-yellow-100' },
          { f: 'zero_traffic', label: 'Zero Traffic', value: counts.zero_traffic, sub: '0 clicks and 0 sessions', tone: 'bg-rose-50/60 border-rose-200 text-rose-900', ring: 'ring-rose-400 border-rose-500 bg-rose-100/80' }
        ];

  const noSitemapTitle = 'Read the sitemap first (Submitted pages tab, Refresh sitemap)';
  const filterTabs =
    tab === 'sitemap'
      ? [
          { id: 'all' as PageFilter, label: 'All sitemap URLs', count: totalCount },
          { id: 'indexed' as PageFilter, label: 'Seen in search', dotClassName: 'bg-emerald-500', count: counts.indexed },
          { id: 'not_seen' as PageFilter, label: 'Not seen in search', dotClassName: 'bg-slate-400', count: counts.not_seen, disabled: !hasSearchData },
          ...(indexStatusKnown ? [{ id: 'not_indexed' as PageFilter, label: 'Not Indexed', dotClassName: 'bg-amber-500', count: counts.not_indexed }] : []),
          { id: 'zero_traffic' as PageFilter, label: 'Zero Traffic', dotClassName: 'bg-rose-500', count: counts.zero_traffic },
          { id: 'top_performers' as PageFilter, label: 'Top Performers', dotClassName: 'bg-purple-500', count: counts.top_performers }
        ]
      : [
          { id: 'all' as PageFilter, label: 'All URLs', count: totalCount },
          { id: 'sitemap_not_search' as PageFilter, label: 'In sitemap but never shown in search', dotClassName: 'bg-slate-400', count: sitemapRead ? counts.sitemap_not_search : 'n/a', disabled: !sitemapRead, title: sitemapRead ? 'Listed in the sitemap, with no impressions in the synced Search Console period' : noSitemapTitle },
          { id: 'search_not_sitemap' as PageFilter, label: 'Getting search traffic but missing from sitemap', dotClassName: 'bg-amber-500', count: sitemapRead ? counts.search_not_sitemap : 'n/a', disabled: !sitemapRead, title: sitemapRead ? 'Shown in Google search (Search Console), but no sitemap lists it' : noSitemapTitle },
          { id: 'ga4_only' as PageFilter, label: 'GA4 only', dotClassName: 'bg-[#f5d708]', count: counts.ga4_only, title: 'Pages with GA4 sessions that are neither in the sitemap nor in Search Console' },
          { id: 'indexed' as PageFilter, label: 'Seen in search', dotClassName: 'bg-emerald-500', count: counts.indexed },
          ...(indexStatusKnown ? [{ id: 'not_indexed' as PageFilter, label: 'Not Indexed', dotClassName: 'bg-amber-500', count: counts.not_indexed }] : []),
          { id: 'zero_traffic' as PageFilter, label: 'Zero Traffic', dotClassName: 'bg-rose-500', count: counts.zero_traffic },
          { id: 'top_performers' as PageFilter, label: 'Top Performers', dotClassName: 'bg-purple-500', count: counts.top_performers }
        ];

  return (
    <div className="space-y-6">

      {/* View Header */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="w-full">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#101ec5]" />
            All Pages
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Submitted pages are the URLs in this site's sitemaps, with Search Console and GA4 data added. All also lists the pages Search Console or GA4 saw that no sitemap lists. Index status is not checked; use URL Inspection in Search Console for that.
          </p>
        </div>

        <CapsuleTabs
          ariaLabel="Page list"
          idBase="allpages"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'sitemap', label: 'Submitted pages (Sitemap)', icon: MapIcon, count: sitemapRead ? joined.sitemap.length : undefined },
            { id: 'all', label: 'All', icon: Layers, count: joined.all.length }
          ]}
        />

        <div className="flex items-center gap-2.5 flex-wrap pt-2 border-t border-slate-100">
          <div
            className="px-3.5 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 flex items-center gap-1.5 shadow-xs"
            title="Pages with impressions are in Google's index. For other pages the index status is unknown."
          >
            <Clock className="w-4 h-4 text-slate-500" />
            <span>Index status not checked · {counts.indexed}/{totalCount} URLs had search impressions</span>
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

      <div {...capsuleTabPanelProps('allpages', tab)} className="space-y-6">
      {tab === 'sitemap' && (
        <SitemapStatus
          data={sitemap.data}
          loading={sitemap.loading}
          refreshing={sitemap.refreshing}
          error={sitemap.error}
          onRefresh={sitemap.refresh}
          shownCount={joined.sitemap.length}
        />
      )}

      {/* KPI Cards Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {cards.map(c => (
          <button
            key={c.f}
            type="button"
            onClick={() => pickFilter(c.f)}
            disabled={c.disabled}
            aria-pressed={filter === c.f}
            title={c.title}
            className={`last:col-span-2 sm:last:col-span-1 text-left p-4 rounded-2xl border transition-all shadow-xs disabled:cursor-not-allowed ${filter === c.f ? 'ring-2 ' + c.ring : c.tone + ' hover:brightness-[0.98]'} ${c.tone.split(' ').filter(x => x.startsWith('text-')).join(' ')}`}
          >
            <div className="text-xs font-bold uppercase tracking-wider opacity-90">{c.label}</div>
            <div className={`text-2xl font-extrabold mt-1 ${c.value === 'n/a' ? 'text-slate-400' : ''}`}>{typeof c.value === 'number' ? c.value.toLocaleString() : c.value}</div>
            <div className="text-xs font-semibold mt-0.5 opacity-80">{c.sub}</div>
          </button>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="space-y-3">
        <CapsuleTabs ariaLabel="Filter pages" value={filter} onChange={pickFilter} tabs={filterTabs} />

        {/* Search & Selectors Toolbar */}
        <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search URL path, title, or ranking query..."
              aria-label="Search pages"
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:bg-white focus:border-blue-500 focus:outline-none"
            />
          </div>

          <select
            value={selectedCategory}
            aria-label="Category"
            onChange={e => {
              setSelectedCategory(e.target.value);
              setCurrentPage(1);
            }}
            className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All Categories</option>
            <optgroup label="Main categories">
              {catOpts.mains.map(c => <option key={'m' + c} value={'main:' + c}>{c}</option>)}
            </optgroup>
            {catOpts.subs.length > 0 && (
              <optgroup label="Sub categories">
                {catOpts.subs.map(c => <option key={'s' + c.name} value={'sub:' + c.name}>{c.parent ? `${c.parent} › ${c.name}` : c.name}</option>)}
                <option value="sub:">No sub category</option>
              </optgroup>
            )}
          </select>
          {outCount > 0 && (
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 whitespace-nowrap" title="Checkout, thank-you, archive, file, non-sitemap and excluded URLs">
              <input type="checkbox" checked={showOutOfScope} onChange={e => { setShowOutOfScope(e.target.checked); setCurrentPage(1); }} data-testid="show-out-of-scope" />
              Show {fmt(outCount)} URL{outCount === 1 ? '' : 's'} outside the scope
            </label>
          )}
          {onOpenCategories && <button type="button" onClick={onOpenCategories} className="text-xs font-semibold text-[#101ec5] hover:underline whitespace-nowrap">Scope & categories</button>}

          {indexStatusKnown && (
            <select
              value={selectedStatus}
              aria-label="Index status"
              onChange={e => {
                setSelectedStatus(e.target.value);
                setCurrentPage(1);
              }}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">All Index Statuses</option>
              <option value="indexed">Indexed</option>
              <option value="crawled_not_indexed">Crawled, currently not indexed</option>
              <option value="discovered_not_indexed">Discovered, currently not indexed</option>
              <option value="excluded_noindex">Excluded by 'noindex' tag</option>
              <option value="duplicate_no_canonical">Duplicate without canonical</option>
              <option value="not_found_404">Not found (404 Error)</option>
            </select>
          )}

          <div className="flex items-center gap-1.5">
            <select
              value={sortBy}
              aria-label="Sort by"
              onChange={e => { const k = e.target.value as SortKey; setSortBy(k); setSortDirection(k === 'position' ? 'asc' : 'desc'); setCurrentPage(1); }}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="clicks">Sort: GSC Clicks</option>
              <option value="sessions">Sort: Organic sessions</option>
              <option value="impressions">Sort: Impressions</option>
              <option value="position">Sort: Avg Position</option>
              <option value="lastmod">Sort: Sitemap last modified</option>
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
      {canEdit && selectedKeys.size > 0 && (
        <div className="flex flex-wrap gap-2 items-center justify-between p-3.5 bg-blue-50 border border-blue-200 rounded-2xl shadow-xs text-xs">
          <div className="flex items-center gap-2 text-blue-900 font-bold">
            <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-md bg-[#101ec5] text-white font-mono text-[12px]">
              {selectedKeys.size}
            </span>
            <span>page{selectedKeys.size > 1 ? 's' : ''} selected</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSelectedKeys(new Set())}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 border border-slate-300 rounded-xl text-slate-700 font-semibold transition-colors"
            >
              Clear Selection
            </button>
            <button
              onClick={handleBulkHide}
              className="px-3.5 py-1.5 whitespace-nowrap bg-[#101ec5] hover:bg-blue-800 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs transition-all"
            >
              <EyeOff className="w-3.5 h-3.5" />
              <span>Hide selected ({selectedKeys.size})</span>
            </button>
          </div>
        </div>
      )}

      {/* Pages Table */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-100 text-[12px] text-slate-500 flex items-center justify-between gap-2 flex-wrap">
          <span className="font-mono">{fmt(filteredRows.length)} URL{filteredRows.length === 1 ? '' : 's'}</span>
          <span className="flex items-center gap-2 flex-wrap">
            {hiddenPaths.length > 0 && (
              <button type="button" onClick={() => setShowHidden(true)} data-testid="hidden-pages" className={SMALL_BTN}><EyeOff className="w-3.5 h-3.5" />Hidden pages ({fmt(hiddenPaths.length)})</button>
            )}
            {filteredRows.length > 0 && (
              <button type="button" onClick={exportCsv} title="Download the pages listed below as a CSV file" className={SMALL_BTN}><Download className="w-3.5 h-3.5" />CSV</button>
            )}
          </span>
        </div>
        {paginatedRows.length === 0 ? (
          <div className="px-4 sm:px-6 py-12 text-center text-slate-500">
            {totalCount === 0 && tab === 'sitemap' ? (
              <SitemapEmpty
                data={sitemap.data}
                loading={sitemap.loading}
                refreshing={sitemap.refreshing}
                domain={website.domain}
                onRefresh={sitemap.refresh}
                onShowAll={() => setTab('all')}
              />
            ) : totalCount === 0 ? (
              <div className="max-w-md mx-auto space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-[#101ec5] flex items-center justify-center mx-auto border border-blue-200 shadow-xs">
                  <Layers className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold text-slate-900">No pages yet for {website.name}</p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Pages appear once the sitemap of <span className="font-mono text-slate-700 font-semibold">{website.domain}</span> is read, and after the first Search Console and GA4 sync: every page shown in Google search in the period and every page with GA4 sessions.
                </p>
                <div className="flex items-center justify-center gap-2 pt-2">
                  {onNavigateToConnections && can('connections') && (
                    <button
                      onClick={onNavigateToConnections}
                      className="px-3.5 py-1.5 bg-[#101ec5] hover:bg-blue-800 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-1.5"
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
                  Try adjusting your search query, filters, or category dropdown above.
                </p>
              </div>
            )}
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-700">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {canEdit && (
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      checked={paginatedRows.length > 0 && paginatedRows.every(r => selectedKeys.has(r.key))}
                      onChange={() => {
                        const all = paginatedRows.every(r => selectedKeys.has(r.key));
                        setSelectedKeys(prev => {
                          const next = new Set(prev);
                          paginatedRows.forEach(r => (all ? next.delete(r.key) : next.add(r.key)));
                          return next;
                        });
                      }}
                      className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                      aria-label="Select all pages on this page of results"
                    />
                  </th>
                )}
                <th className={th}>Page</th>
                {tab === 'all' && <th className={th + ' hidden sm:table-cell'} title="Where this page was found">Source</th>}
                <th className={th + ' text-right'} title="Search Console clicks, with click-through rate">Clicks</th>
                <th className={th + ' text-right hidden md:table-cell'} title="Search Console impressions">Impressions</th>
                <th className={th + ' text-right hidden md:table-cell'} title="Average Google position (lower is better)">Position</th>
                <th className={th + ' text-right hidden sm:table-cell'} title={`GA4 organic sessions (${seoChannelLabel(storage.getSettings().seoChannels)}), counted on the landing page`}>Organic sessions</th>
                <th className={th + ' w-20 hidden sm:table-cell'}><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans bg-white">
              {paginatedRows.map(r => {
                  const topQuery = r.page?.topQueries?.[0]?.query;
                  return (
                    <tr key={r.key} onClick={() => openRow(r)} className={`hover:bg-blue-50/40 transition-colors group cursor-pointer ${selectedKeys.has(r.key) ? 'bg-blue-50/60' : ''}`}>
                      {canEdit && (
                        <td className="w-10 px-3 py-2.5 text-center" onClick={e => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selectedKeys.has(r.key)}
                            onChange={() => handleToggleSelect(r.key)}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
                            aria-label={`Select ${r.path}`}
                          />
                        </td>
                      )}
                      <td className={td + ' max-w-0 w-full'}>
                        <div className="flex items-start sm:items-center gap-1.5 min-w-0">
                          <span className="font-semibold text-slate-900 min-w-0 break-words line-clamp-3 sm:block sm:truncate" title={r.url}>{r.path}</span>
                          <a href={r.url} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="shrink-0 mt-0.5 sm:mt-0 text-slate-400 hover:text-[#101ec5]" aria-label="Open page">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>
                        <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-1 mt-0.5 min-w-0 text-[11px]">
                          <span className="font-semibold text-indigo-700 bg-indigo-50 px-1.5 rounded border border-indigo-100 shrink-0 whitespace-nowrap">{(() => { const c = meta.get(r.key)?.cls; return c ? classLabel(c) : r.category; })()}</span>
                          {meta.get(r.key)?.out && <span className="shrink-0 whitespace-nowrap px-1.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{meta.get(r.key)!.out}</span>}
                          {isNotIndexed(r) && r.page ? (
                            <span className="shrink-0">{getStatusBadge(r.page.indexStatus, r.page.indexStatusLabel)}</span>
                          ) : hasSearchData && !(r.impressions > 0) ? (
                            <NotSeenBadge />
                          ) : null}
                          {tab === 'sitemap' && r.lastmod && <span className="text-slate-500 whitespace-nowrap shrink-0" title="lastmod in the sitemap">Updated {dayLabel(r.lastmod.slice(0, 10))}</span>}
                          {topQuery && <span className="w-full sm:w-auto min-w-0 text-slate-500 truncate font-mono" title={topQuery}>↳ {topQuery}</span>}
                        </div>
                        {tab === 'all' && (
                          <div className="sm:hidden mt-1">
                            <SourceBadges row={r} />
                          </div>
                        )}
                      </td>
                      {tab === 'all' && (
                        <td className={td + ' hidden sm:table-cell whitespace-nowrap'}>
                          <SourceBadges row={r} nowrap />
                        </td>
                      )}
                      <td className={td}>
                        {hasSearchData ? <StackCell main={fmt(r.clicks)} sub={r.impressions > 0 ? `${fmt(r.ctr, 1)}% CTR` : undefined} /> : <div className="text-right">{na}</div>}
                      </td>
                      <td className={td + ' hidden md:table-cell'}>
                        {hasSearchData ? <StackCell main={compact(r.impressions)} /> : <div className="text-right">{na}</div>}
                      </td>
                      <td className={td + ' hidden md:table-cell'}>
                        <PositionCell cur={r.position} />
                      </td>
                      <td className={td + ' hidden sm:table-cell'}>
                        {hasGaData ? <StackCell main={fmt(r.sessions)} /> : <div className="text-right">{na}</div>}
                      </td>
                      <td className={td + ' text-right whitespace-nowrap hidden sm:table-cell'} onClick={e => e.stopPropagation()}>
                        <button
                          onClick={() => openRow(r)}
                          className="p-1.5 rounded-lg text-[#101ec5] bg-blue-50 hover:bg-[#101ec5] hover:text-white transition"
                          title="Page details & plan"
                          aria-label="Page details and plan"
                        >
                          <BarChart3 className="w-4 h-4" />
                        </button>
                        {canEdit && (
                          <button
                            onClick={e => handleHideSingle(r.key, e)}
                            className="p-1.5 ml-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition"
                            title="Hide this page"
                            aria-label="Hide this page"
                          >
                            <EyeOff className="w-4 h-4" />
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

        {/* Pagination Footer */}
        {filteredRows.length > PAGE_SIZE && (
          <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="text-slate-500">
              Showing <span className="font-bold text-slate-800">{((page - 1) * PAGE_SIZE + 1).toLocaleString()}</span> to{' '}
              <span className="font-bold text-slate-800">{Math.min(page * PAGE_SIZE, filteredRows.length).toLocaleString()}</span>{' '}
              of <span className="font-bold text-slate-800">{filteredRows.length.toLocaleString()}</span> {tab === 'sitemap' ? 'sitemap URLs' : 'URLs'}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all shadow-xs"
              >
                Previous
              </button>

              <span className="inline-flex items-center whitespace-nowrap shrink-0 px-3 py-1 bg-white border border-slate-300 rounded-lg text-[#101ec5] font-mono font-bold shadow-xs">
                Page {page.toLocaleString()} of {totalPages.toLocaleString()}
              </span>

              <button
                onClick={() => setCurrentPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all shadow-xs"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
      </div>
      {showHidden && (
        <Modal onClose={() => setShowHidden(false)} labelledBy={hiddenTitleId} layout="custom" className="bg-white border border-slate-200 rounded-2xl max-w-xl shadow-2xl">
          <div className="pl-4 sm:pl-6 pr-14 pt-5 pb-3 space-y-1">
            <h3 id={hiddenTitleId} className="text-base font-bold text-slate-900">Hidden pages ({fmt(hiddenPaths.length)})</h3>
            <p className="text-xs text-slate-500">These pages are left out of All Pages and Declining Pages. Their data is kept.</p>
          </div>
          <div className="px-4 sm:px-6 pb-3 flex items-center gap-2">
            <input type="text" value={hiddenSearch} onChange={e => setHiddenSearch(e.target.value)} placeholder="Search hidden pages..." aria-label="Search hidden pages" className="flex-1 min-w-0 px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none" />
            {canEdit && hiddenShown.length > 1 && <button type="button" onClick={() => restore(hiddenShown)} className={SMALL_BTN + ' py-2'}>Restore {hiddenShown.length === hiddenPaths.length ? 'all' : `these ${fmt(hiddenShown.length)}`}</button>}
          </div>
          <ul className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 pb-5 divide-y divide-slate-100 text-xs">
            {hiddenShown.slice(0, 200).map(p => (
              <li key={p} className="py-2 flex items-center justify-between gap-3">
                <span className="font-mono text-slate-800 min-w-0 break-words">{p}</span>
                {canEdit && <button type="button" onClick={() => restore([p])} className={SMALL_BTN}>Restore</button>}
              </li>
            ))}
            {!hiddenShown.length && <li className="py-6 text-center text-slate-500">No hidden page matches your search.</li>}
            {hiddenShown.length > 200 && <li className="py-3 text-slate-500">Showing the first 200. Search to find the others.</li>}
          </ul>
        </Modal>
      )}
      {/* Research & Plan Detail Modal for Submitted Pages */}
      {selectedPageForModal && (
        <Modal
          onClose={() => { setSelectedPageForModal(null); setSelectedRow(null); }}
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
                    <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-800 font-semibold border border-slate-300">
                      {modalCategory}
                    </span>
                    {NOT_INDEXED_STATUSES.includes(selectedPageForModal.indexStatus)
                      ? getStatusBadge(selectedPageForModal.indexStatus, selectedPageForModal.indexStatusLabel)
                      : selectedPageForModal.totalImpressions > 0
                        ? getStatusBadge('indexed', 'Seen in search (has impressions)')
                        : getStatusBadge('unknown' as SubmittedPageItem['indexStatus'], selectedRow?.inSearch === false ? 'Not seen in search' : 'Index status not checked')}
                    {selectedRow && <SourceBadges row={selectedRow} />}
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
              {onOpenPageDetail && (() => {
                const ld = lastDataDate(website.id);
                const per = currentPeriod([ld.ga, ld.gsc].filter(Boolean).sort().pop() || '');
                const open = () => {
                  const pg = selectedPageForModal;
                  const it = computePageItem(website.id, pg.cleanPath, [per.from, per.to], [per.prevFrom, per.prevTo], { fullUrl: pg.pageUrl, queryMode: 'top' });
                  setSelectedPageForModal(null);
                  setSelectedRow(null);
                  onOpenPageDetail(it);
                };
                return (
                  <button type="button" onClick={open} data-testid="open-page-compare" className="w-full p-3.5 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-xl text-left flex items-center gap-3 transition-colors">
                    <SplitSquareVertical className="w-5 h-5 text-blue-700 shrink-0" />
                    <span className="min-w-0">
                      <span className="block text-xs font-bold text-blue-900">Compare {per.label} vs {per.prevLabel}: clicks, impressions, branded vs non-branded</span>
                      <span className="block text-[12px] text-blue-800/80">Page totals from Search Console, split by query type, including what Google does not attribute to a query.</span>
                    </span>
                  </button>
                );
              })()}

              {/* Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[11px] text-slate-500 font-bold uppercase">Organic sessions</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1">{hasGaData ? selectedPageForModal.totalSessions.toLocaleString() : 'n/a'}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{seoChannelLabel(storage.getSettings().seoChannels)}</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[11px] text-slate-500 font-bold uppercase">GSC Total Clicks</div>
                  <div className="text-2xl font-bold text-emerald-700 mt-1">{hasSearchData ? selectedPageForModal.totalClicks.toLocaleString() : 'n/a'}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">CTR: {selectedPageForModal.totalImpressions > 0 ? `${selectedPageForModal.ctr}%` : 'n/a'}</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[11px] text-slate-500 font-bold uppercase">GSC Impressions</div>
                  <div className="text-2xl font-bold text-blue-700 mt-1">{hasSearchData ? selectedPageForModal.totalImpressions.toLocaleString() : 'n/a'}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Search visibility</div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl">
                  <div className="text-[11px] text-slate-500 font-bold uppercase">Average Position</div>
                  <div className="text-2xl font-bold text-amber-700 mt-1">
                    {selectedPageForModal.avgPosition > 0 ? `#${selectedPageForModal.avgPosition}` : 'n/a'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">Rank in Google SERPs</div>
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
                  const samePage = (u?: string) => !!u && (u === selectedPageForModal.pageUrl || urlPath(u).replace(/\/+$/, '') === selectedPageForModal.cleanPath.replace(/\/+$/, ''));
                  const trackedKws = storage.getKeywords(website.id).filter(k => samePage(k.rankedUrl) || samePage(k.targetUrl));

                  if (trackedKws.length === 0) return null;

                  return (
                    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                      <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <h5 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                          <BarChart3 className="w-4 h-4 text-blue-600" />
                          Tracked Keywords Targeting This Page ({trackedKws.length})
                        </h5>
                        <span className="text-[11px] text-slate-500">Source: Keyword Tracking Engine</span>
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
                                <div className="text-[11px] text-slate-500 truncate capitalize">{kw.device || 'mobile'} · {kw.country || 'Global'}{kw.category ? ` · ${kw.category}` : ''}</div>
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
                          <span className="text-[11px] text-slate-500 font-normal normal-case tracking-normal">
                            Source: Google Search Console{agg.hasRows ? ` · last 28 days (${rangeLabel(agg.start, agg.end)})` : ''}
                          </span>
                        </h4>
                        {queriesToShow.length === 0 ? (
                          <div className="p-6 bg-slate-50 border border-slate-200 rounded-xl text-center text-xs text-slate-500">
                            {agg.hasRows
                              ? `No Search Console queries for this URL in ${rangeLabel(agg.start, agg.end)}.`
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
                                        {q.isBranded && <span className="whitespace-nowrap shrink-0 text-[11px] px-1.5 bg-amber-100 text-amber-800 rounded font-bold border border-amber-200">Brand</span>}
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
              {canEdit && (
              <div className="p-4 bg-blue-50 border border-blue-200 rounded-xl space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-blue-600" />
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Add Optimization Task to Activity Planner
                    </h4>
                  </div>
                  {taskAddedToast && (
                    <span className="text-[12px] text-emerald-700 font-bold flex items-center gap-1">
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
              )}

            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <span className="text-[12px] text-slate-600">
                URL Status: <strong className="text-slate-900">{selectedPageForModal.totalImpressions > 0 ? 'Seen in search (has impressions)' : 'Index status not checked'}</strong>
              </span>
              <button
                onClick={() => { setSelectedPageForModal(null); setSelectedRow(null); }}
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
