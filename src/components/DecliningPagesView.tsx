import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { TrendingDown, Search, Download, ExternalLink, SlidersHorizontal, AlertCircle, BarChart3, Info } from 'lucide-react';
import { Website, DecliningPageItem } from '../types';
import { computeDecliningPages, DecliningPagesFilterOptions, DeclineThresholds as Thresholds, defaultThresholds, historyNote, loadThresholds, projectDeclineOptions, saveThresholds } from '../services/decliningPagesEngine';
import { dayLabel, useCompare } from '../services/comparePeriod';
import { lastDataDate } from '../services/siteTotals';
import { categoryOptions, ensureSitemap, scopeInfo, scopeVersion, subscribeScope } from '../services/pageClassify';
import { fmt, signed, signedPct, ChangeCell, PositionCell, th, td } from './ui/metrics';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { PeriodBar } from './ui/PeriodBar';
import { downloadCsvRows } from '../utils/csv';

interface DecliningPagesViewProps {
  website: Website;
  onOpenPageDetail: (item: DecliningPageItem) => void;
  onOpenCategories?: () => void;
}

type Basis = NonNullable<DecliningPagesFilterOptions['basis']>;

export const DecliningPagesView: React.FC<DecliningPagesViewProps> = ({ website, onOpenPageDetail, onOpenCategories }) => {
  useSyncExternalStore(subscribeScope, scopeVersion, scopeVersion);
  useEffect(() => ensureSitemap(website.id), [website.id]);
  const ld = lastDataDate(website.id);
  const latest = [ld.ga, ld.gsc].filter(Boolean).sort().pop() || '';
  const { cmp, setCmp, period } = useCompare(latest);

  const [priorityFilter, setPriorityFilter] = useState<'all' | 'critical' | 'high' | 'medium' | 'low'>('all');
  const [pageCategory, setPageCategory] = useState('all');
  const [brandedFilter, setBrandedFilter] = useState<'all' | 'branded' | 'non_branded'>('all');
  const [urlContains, setUrlContains] = useState('');
  const [t, setT] = useState<Thresholds>(() => loadThresholds(website.id));
  const setTh = (patch: Partial<Thresholds>) => { const n = { ...t, ...patch }; setT(n); saveThresholds(website.id, n); };
  const [sortBy, setSortBy] = useState<DecliningPagesFilterOptions['sortBy']>('priority_score');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 50;

  const { items: allDecliningPages, summary, categories } = computeDecliningPages(website.id, {
    ...projectDeclineOptions(website.id, period, t),
    pageCategory,
    brandedFilter,
    urlContains,
    sortBy,
    sortDirection: 'desc'
  });
  const opts = categoryOptions(website.id);
  const info = scopeInfo(website.id);

  const decliningPages = allDecliningPages.filter(p => priorityFilter === 'all' || p.priorityLevel === priorityFilter);
  const totalPages = Math.ceil(decliningPages.length / PAGE_SIZE) || 1;
  const page = Math.min(currentPage, totalPages);
  const paginatedPages = decliningPages.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  useEffect(() => setCurrentPage(1), [pageCategory, priorityFilter, brandedFilter, sortBy, urlContains, period.from, period.prevFrom, t]);
  const byBrand = brandedFilter !== 'all';
  const history = historyNote(website.id, period);
  const urlOf = (p: DecliningPageItem) => p.pageUrl || `https://${website.domain}${p.cleanPath}`;
  const exportCsv = () =>
    downloadCsvRows(
      `declining-pages-${website.domain}-${period.from}-to-${period.to}.csv`,
      ['Page', 'Category', 'Sub category', 'Sessions', 'Sessions before', 'Clicks', 'Clicks before', 'Impressions', 'Impressions before', 'Avg position', 'Avg position before', 'Fell in', 'Lost', 'Drop %', 'Priority', 'Priority score', 'Top losing query'],
      decliningPages.map(p => [urlOf(p), p.mainCategory || p.pageCategory, p.subCategory, p.currentSessions, p.previousSessions, p.currentClicks, p.previousClicks, p.currentImpressions, p.previousImpressions, p.currentAvgPosition || null, p.previousAvgPosition || null, p.lossMetric, p.absoluteLoss, p.dropPercentage, p.priorityLevel, p.priorityScore, p.topLosingQueries[0]?.query])
    );

  const getPriorityBadge = (level: string) =>
    level === 'critical' ? 'bg-rose-100 text-rose-800 border-rose-200' : level === 'high' ? 'bg-amber-100 text-amber-800 border-amber-200' : level === 'medium' ? 'bg-blue-100 text-blue-800 border-blue-200' : 'bg-slate-100 text-slate-700 border-slate-200';
  const basisText = byBrand ? `clicks from ${brandedFilter === 'branded' ? 'branded' : 'non-branded'} queries` : t.basis === 'sessions' ? 'organic sessions' : t.basis === 'clicks' ? 'Search Console clicks' : 'organic sessions or Search Console clicks';
  const num = (v: string) => Math.max(0, Number(v) || 0);
  const inp = 'w-full px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 font-mono';

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-2">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-rose-50 border border-rose-200 rounded-xl text-rose-600 shrink-0"><TrendingDown className="w-5 h-5" /></div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Declining Pages Analysis</h1>
        </div>
        <p className="text-xs text-slate-500 max-w-3xl">
          Pages whose {basisText} fell by at least {t.minDrop}% between the two periods. Only landing pages in the analysis scope count.
        </p>
        <div className="text-[12px] text-slate-600 flex items-start gap-1.5" data-testid="decline-scope">
          <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-blue-600" />
          <span>
            Scope: {info.usesSitemap ? <>the {fmt(info.sitemapUrls)} URLs in the sitemap</> : info.scope.source === 'sitemap' ? <>every URL with data (no sitemap pages are stored; open All Pages to read the sitemap)</> : <>every URL with data</>}
            {[info.scope.conversion && 'checkout and thank-you pages', info.scope.archives && 'archives', info.scope.files && 'PDFs and files'].filter(Boolean).length > 0 && <>, without {[info.scope.conversion && 'checkout and thank-you pages', info.scope.archives && 'archives', info.scope.files && 'PDFs and files'].filter(Boolean).join(', ')}</>}
            {info.scope.exclude.length > 0 && <>, {info.scope.exclude.length} exclude pattern{info.scope.exclude.length === 1 ? '' : 's'}</>}
            . {fmt(summary.pagesChecked)} pages checked. Clicks from {summary.clicksFrom === 'pages' ? 'the Search Console Pages report' : 'Search Console query rows (sync again for the exact Pages report numbers)'}.
            {onOpenCategories && <> <button type="button" onClick={onOpenCategories} className="text-blue-700 font-semibold underline">Change scope and categories</button></>}
          </span>
        </div>
      </div>

      <PeriodBar cmp={cmp} setCmp={setCmp} period={period} latest={latest} id="decline-compare" />
      {history && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 flex items-start gap-2" data-testid="decline-history">
          <AlertCircle className="w-4 h-4 shrink-0" /><span>{history}</span>
        </div>
      )}

      {/* Summary KPI Strip with Multi-Color Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-2xl shadow-xs">
          <div className="text-xs font-bold text-blue-800 uppercase tracking-wider">Declining URLs Found</div>
          <div className="text-2xl font-extrabold text-blue-950 mt-1">{summary.totalDecliningPages}</div>
          <div className="text-xs text-rose-700 mt-0.5 font-bold">{summary.criticalCount} marked Critical</div>
        </div>

        <div className="p-4 bg-rose-50/70 border border-rose-200 rounded-2xl shadow-xs">
          <div className="text-xs font-bold text-rose-800 uppercase tracking-wider">Traffic Lost</div>
          <div className="text-2xl font-extrabold text-rose-900 mt-1">{signed(-(byBrand ? summary.totalClickLoss : summary.totalTrafficLoss))} <span className="text-xs font-bold">{byBrand ? 'clicks' : 'sessions'}</span></div>
          <div className="text-xs text-rose-700 mt-0.5 font-semibold">{byBrand ? '' : `${signed(-summary.totalClickLoss)} search clicks `}vs {period.prevLabel}</div>
        </div>

        <div className="p-4 bg-amber-50/70 border border-amber-200 rounded-2xl shadow-xs">
          <div className="text-xs font-bold text-amber-800 uppercase tracking-wider">Average Drop Rate</div>
          <div className="text-2xl font-extrabold text-amber-900 mt-1">{summary.avgDropPercentage > 0 ? '−' : ''}{summary.avgDropPercentage}%</div>
          <div className="text-xs text-amber-700 mt-0.5 font-semibold">Threshold: {t.minDrop}% or more</div>
        </div>

        <div className="p-4 bg-purple-50/70 border border-purple-200 rounded-2xl shadow-xs">
          <div className="text-xs font-bold text-purple-800 uppercase tracking-wider">Priority Distribution</div>
          <div className="text-xs font-bold text-slate-800 mt-2 flex items-center gap-1.5 flex-wrap">
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-rose-800 font-bold bg-rose-100 px-1.5 py-0.5 rounded">{summary.criticalCount} critical</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-amber-800 font-bold bg-amber-100 px-1.5 py-0.5 rounded">{summary.highCount} high</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-blue-800 font-bold bg-blue-100 px-1.5 py-0.5 rounded">{summary.mediumCount} medium</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-slate-700 font-bold bg-slate-200 px-1.5 py-0.5 rounded">{summary.lowCount} low</span>
          </div>
          <div className="text-xs text-purple-700/80 mt-1 font-medium">Ranked by priority score (0 to 100)</div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
        {/* Multi-Colored Priority Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-slate-100">
          <div className="flex flex-wrap items-center gap-2">
            <CapsuleTabs
              label="Urgency:"
              value={priorityFilter}
              onChange={setPriorityFilter}
              tabs={[
                { id: 'all', label: 'All', count: allDecliningPages.length },
                { id: 'critical', label: 'Critical', dotClassName: 'bg-rose-500', count: summary.criticalCount },
                { id: 'high', label: 'High', dotClassName: 'bg-amber-500', count: summary.highCount },
                { id: 'medium', label: 'Medium', dotClassName: 'bg-blue-500', count: summary.mediumCount },
                { id: 'low', label: 'Low', dotClassName: 'bg-slate-400', count: summary.lowCount }
              ]}
            />
          </div>

          <div className="text-xs font-bold text-slate-500">
            Showing <span className="text-slate-900">{decliningPages.length}</span> declining URLs
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          
          {/* URL Search */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search declining URL path or slug..."
              value={urlContains}
              onChange={e => setUrlContains(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>

          {/* Category Dropdown */}
          <div className="flex items-center gap-2 flex-wrap">
            <select value={pageCategory} onChange={e => setPageCategory(e.target.value)} aria-label="Category" className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none">
              <option value="all">All categories</option>
              <optgroup label="Main categories">
                {opts.mains.map(c => <option key={'m' + c} value={'main:' + c}>{c}</option>)}
              </optgroup>
              {opts.subs.length > 0 && (
                <optgroup label="Sub categories">
                  {opts.subs.map(c => <option key={'s' + c.name} value={'sub:' + c.name}>{c.parent ? `${c.parent} › ${c.name}` : c.name}</option>)}
                  <option value="sub:">No sub category</option>
                </optgroup>
              )}
            </select>

            {/* Branded / Non-Branded Segment */}
            <select
              value={brandedFilter}
              aria-label="Branded or non-branded queries"
              onChange={e => setBrandedFilter(e.target.value as any)}
              className="px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 focus:border-blue-500 focus:outline-none"
            >
              <option value="all">Brand & Generic Queries</option>
              <option value="branded">Branded Clicks Only</option>
              <option value="non_branded">Non-Branded Clicks Only</option>
            </select>

            {/* Advanced Filters Toggle */}
            <button
              onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
              className={`p-2 rounded-xl border transition-colors ${
                showAdvancedFilters
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
              title="Toggle Advanced Sensitivity Filters"
              aria-label="Advanced sensitivity filters"
              aria-pressed={showAdvancedFilters}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Thresholds (kept per project in this browser) */}
        {showAdvancedFilters && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 text-xs" data-testid="decline-thresholds">
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="dt-basis" className="block text-slate-600 font-semibold mb-1">A page declines when</label>
              <select id="dt-basis" value={byBrand ? 'clicks' : t.basis} disabled={byBrand} title={byBrand ? 'Sessions cannot be split by query, so a brand filter compares clicks' : undefined} onChange={e => setTh({ basis: e.target.value as Basis })} className={inp + ' font-sans font-semibold'}>
                <option value="either">Sessions or clicks fell</option>
                <option value="sessions">Organic sessions fell</option>
                <option value="clicks">Search clicks fell</option>
              </select>
            </div>
            <div><label htmlFor="dt-drop" className="block text-slate-600 font-semibold mb-1">Min. drop %</label><input id="dt-drop" type="number" min={0} value={t.minDrop} onChange={e => setTh({ minDrop: num(e.target.value) })} className={inp} /></div>
            <div><label htmlFor="dt-prev" className="block text-slate-600 font-semibold mb-1">Min. sessions before</label><input id="dt-prev" type="number" min={0} value={t.minPrev} onChange={e => setTh({ minPrev: num(e.target.value) })} className={inp} /></div>
            <div><label htmlFor="dt-loss" className="block text-slate-600 font-semibold mb-1">Min. sessions lost</label><input id="dt-loss" type="number" min={0} value={t.minLoss} onChange={e => setTh({ minLoss: num(e.target.value) })} className={inp} /></div>
            <div><label htmlFor="dt-pc" className="block text-slate-600 font-semibold mb-1">Min. clicks before</label><input id="dt-pc" type="number" min={0} value={t.minPrevClicks} onChange={e => setTh({ minPrevClicks: num(e.target.value) })} className={inp} /></div>
            <div><label htmlFor="dt-cl" className="block text-slate-600 font-semibold mb-1">Min. clicks lost</label><input id="dt-cl" type="number" min={0} value={t.minClickLoss} onChange={e => setTh({ minClickLoss: num(e.target.value) })} className={inp} /></div>
            <div>
              <label htmlFor="dt-sort" className="block text-slate-600 font-semibold mb-1">Sort by</label>
              <select id="dt-sort" value={sortBy} onChange={e => setSortBy(e.target.value as DecliningPagesFilterOptions['sortBy'])} className={inp + ' font-sans font-semibold'}>
                <option value="priority_score">Priority score</option>
                <option value="absolute_loss">Amount lost</option>
                <option value="drop_pct">Drop %</option>
                <option value="previous_sessions">Sessions before</option>
                <option value="current_sessions">Sessions now</option>
              </select>
            </div>
            <button type="button" onClick={() => { setT(defaultThresholds(website.id)); saveThresholds(website.id, null); }} className="col-span-2 sm:col-span-1 self-end px-3 py-1.5 bg-slate-100 hover:bg-slate-200 rounded-xl font-semibold text-slate-700">Reset thresholds</button>
          </div>
        )}
      </div>

      {/* Totals per category, over every page in scope (not only the declining ones) */}
      {categories.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs" data-testid="decline-categories">
          <div className="px-4 py-2.5 border-b border-slate-100 text-xs font-bold text-slate-800 flex items-center justify-between gap-2 flex-wrap">
            <span>Traffic by category: {period.label} vs {period.prevLabel}</span>
            <span className="text-[11px] font-normal text-slate-500">Click a category to list its declining pages.</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className={th}>Category</th>
                  <th className={th + ' text-right hidden sm:table-cell'}>Pages</th>
                  <th className={th + ' text-right hidden sm:table-cell'}>Declining</th>
                  <th className={th + ' text-right'}><span className="hidden sm:inline">Organic </span>sessions</th>
                  <th className={th + ' text-right'}>Search clicks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {categories.map(c => {
                  const v = c.level + ':' + c.name;
                  return (
                    <tr key={v} onClick={() => setPageCategory(pageCategory === v ? 'all' : v)} className={`cursor-pointer hover:bg-blue-50/40 ${pageCategory === v ? 'bg-blue-50' : ''}`}>
                      <td className={td}>
                        <span className={c.level === 'sub' ? 'pl-4 text-slate-700' : 'font-bold text-slate-900'}>{c.level === 'sub' && c.parent ? `${c.parent} › ` : ''}{c.name}</span>
                        <span className="ml-2 inline-flex whitespace-nowrap shrink-0 text-[11px] text-slate-500">{c.level === 'main' ? 'main' : 'sub'}</span>
                        <span className={`block sm:hidden text-[11px] mt-0.5 ${c.declining ? 'text-rose-700 font-semibold' : 'text-slate-500'}`}>{fmt(c.declining)} of {fmt(c.pages)} declining</span>
                      </td>
                      <td className={td + ' text-right font-mono hidden sm:table-cell'}>{fmt(c.pages)}</td>
                      <td className={td + ' text-right font-mono font-bold hidden sm:table-cell ' + (c.declining ? 'text-rose-700' : 'text-slate-400')}>{fmt(c.declining)}</td>
                      <td className={td}><ChangeCell cur={c.curSessions} prev={c.prevSessions} showPct /></td>
                      <td className={td}><ChangeCell cur={c.curClicks} prev={c.prevClicks} showPct /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Declining Pages Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="px-4 py-2.5 border-b border-slate-100 text-[12px] text-slate-500 flex items-center justify-between gap-2 flex-wrap">
          <span>Click a row for the full diagnosis (CTR, losing queries, recommendations).</span>
          <span className="flex items-center gap-3">
            <span className="font-mono">{fmt(decliningPages.length)} page{decliningPages.length === 1 ? '' : 's'}</span>
            {decliningPages.length > 0 && (
              <button type="button" onClick={exportCsv} title="Download the pages listed below as a CSV file" className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 px-2.5 py-1 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-700"><Download className="w-3.5 h-3.5" />CSV</button>
            )}
          </span>
        </div>
        {paginatedPages.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <AlertCircle className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-bold text-slate-700">No declining pages</p>
            <p className="text-xs text-slate-500 mt-1 max-w-xl mx-auto">
              {latest && latest < period.from
                ? `There is no data for ${period.label} yet. The latest synced day is ${dayLabel(latest)}.`
                : allDecliningPages.length || urlContains || pageCategory !== 'all'
                  ? 'No declining page matches these filters.'
                  : `No page in scope lost ${t.minDrop}% or more of its ${basisText} (${period.label} vs ${period.prevLabel}). Lower the thresholds with the filter button, or pick another period.`}
            </p>
          </div>
        ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-800">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={th}>Page</th>
                <th className={th + ' text-right'} title="GA4 sessions: current period vs comparison period">Sessions</th>
                <th className={th + ' text-right hidden md:table-cell'} title="Search Console clicks: current vs comparison period">Search clicks</th>
                <th className={th + ' text-right hidden lg:table-cell'} title="Average Google position (lower is better)">Avg position</th>
                <th className={th + ' text-right hidden sm:table-cell'}>Priority</th>
                <th className={th + ' w-10 hidden sm:table-cell'}><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {paginatedPages.map(item => (
                  <tr key={item.cleanPath} onClick={() => onOpenPageDetail(item)} className="hover:bg-blue-50/40 transition-colors group cursor-pointer">
                    <td className={td + ' max-w-0 w-full'}>
                      <div className="flex items-start sm:items-center gap-1.5 min-w-0">
                        <span className="font-semibold text-slate-900 min-w-0 break-words line-clamp-3 sm:block sm:truncate" title={item.cleanPath}>{item.cleanPath}</span>
                        <a href={urlOf(item)} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="shrink-0 mt-0.5 sm:mt-0 text-slate-400 hover:text-blue-600" aria-label="Open page">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 mt-0.5 min-w-0 text-[11px]">
                        <span className="text-slate-500 sm:shrink-0">{item.mainCategory && item.subCategory ? `${item.mainCategory} › ${item.subCategory}` : item.pageCategory}</span>
                        {item.lossMetric === 'clicks' && <span className="inline-flex whitespace-nowrap shrink-0 px-1.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">clicks fell</span>}
                        <span className={`sm:hidden inline-flex whitespace-nowrap shrink-0 px-1.5 rounded font-bold uppercase border ${getPriorityBadge(item.priorityLevel)}`}>{item.priorityLevel}</span>
                        {item.topLosingQueries[0] && <span className="w-full sm:w-auto min-w-0 text-blue-700 break-words sm:truncate font-mono" title={item.topLosingQueries[0].query}>↳ {item.topLosingQueries[0].query}</span>}
                      </div>
                    </td>
                    <td className={td}>
                      <div className="text-right whitespace-nowrap leading-tight">
                        <div className="font-mono font-bold text-slate-900">{fmt(item.currentSessions)}</div>
                        <div className="text-[11px] font-mono mt-0.5">
                          <span className="text-slate-400">{fmt(item.previousSessions)} → </span>
                          {item.previousSessions > 0 ? <span className={`font-semibold ${item.currentSessions < item.previousSessions ? 'text-rose-700' : 'text-emerald-700'}`}>{signed(item.currentSessions - item.previousSessions)} <span className="hidden sm:inline">({signedPct(((item.currentSessions - item.previousSessions) / item.previousSessions) * 100)})</span></span> : <span className="text-slate-400">n/a</span>}
                        </div>
                      </div>
                    </td>
                    <td className={td + ' hidden md:table-cell'}>
                      <ChangeCell cur={item.currentClicks} prev={item.previousClicks} />
                    </td>
                    <td className={td + ' hidden lg:table-cell'}>
                      <PositionCell cur={item.currentAvgPosition} prev={item.previousAvgPosition} />
                    </td>
                    <td className={td + ' text-right hidden sm:table-cell'}>
                      <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase border whitespace-nowrap ${getPriorityBadge(item.priorityLevel)}`} title={`Priority score ${item.priorityScore}/100`}>
                        {item.priorityLevel} <span className="font-mono opacity-70">{item.priorityScore}</span>
                      </span>
                    </td>
                    <td className={td + ' text-right hidden sm:table-cell'}>
                      <button
                        onClick={e => { e.stopPropagation(); onOpenPageDetail(item); }}
                        className="p-1.5 rounded-lg text-blue-700 bg-blue-50 hover:bg-blue-600 hover:text-white transition"
                        title="Diagnose & plan fixes"
                        aria-label="Diagnose and plan fixes"
                      >
                        <BarChart3 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        )}

        {/* Pagination Footer */}
        {decliningPages.length > PAGE_SIZE && (
          <div className="p-4 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs bg-slate-50/50">
            <div className="text-slate-600">
              Showing <span className="font-bold text-slate-900">{(page - 1) * PAGE_SIZE + 1}</span> to{' '}
              <span className="font-bold text-slate-900">
                {Math.min(page * PAGE_SIZE, decliningPages.length)}
              </span>{' '}
              of <span className="font-bold text-slate-900">{decliningPages.length}</span> declining URLs
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => setCurrentPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all"
              >
                Previous
              </button>

              <span className="inline-flex items-center whitespace-nowrap shrink-0 px-3 py-1 bg-blue-50 border border-blue-200 rounded-lg text-blue-700 font-mono font-bold">
                Page {page} of {totalPages}
              </span>

              <button
                onClick={() => setCurrentPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>

    </div>
  );
};
