import React, { useEffect, useState } from 'react';
import {
  Sparkles,
  AlertTriangle,
  TrendingDown,
  TrendingUp,
  Target,
  Layers,
  Activity as ActivityIcon,
  CheckCircle2,
  ExternalLink,
  PlusCircle,
  RefreshCw,
  Clock,
  X
} from 'lucide-react';
import { Website, Insight, InsightSeverity, InsightType } from '../types';
import { storage } from '../services/storage';
import { runInsightEngine } from '../services/insightEngine';
import { dayLabel } from '../services/comparePeriod';
import { addDays, currentMonth, today } from '../utils/dates';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can } from '../services/permissions';

type StatusTab = 'active' | 'planned' | 'dismissed';
const statusTab = (i: Insight): StatusTab => (i.status === 'converted_to_activity' ? 'planned' : i.status === 'active' ? 'active' : 'dismissed');

interface InsightsViewProps {
  website: Website;
  onNavigateToActivities: () => void;
}

export const InsightsView: React.FC<InsightsViewProps> = ({ website, onNavigateToActivities }) => {
  const canPlan = can('keywords');
  const [insights, setInsights] = useState<Insight[]>(() => storage.getInsights(website.id));
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<StatusTab>('active');
  const [isScanning, setIsScanning] = useState(false);
  const [convertedId, setConvertedId] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const PAGE_SIZE = 50;

  const refreshList = () => {
    setInsights(storage.getInsights(website.id));
  };

  const handleRunEngine = () => {
    setIsScanning(true);
    setTimeout(() => {
      runInsightEngine(website.id);
      setIsScanning(false);
      refreshList();
    }, 600);
  };

  const handleConvertToActivity = (insight: Insight) => {
    const act = {
      id: `act-ins-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      title: `Intervene: ${insight.title}`,
      description: insight.description,
      type: insight.type === 'ranking_drop'
        ? ('title_meta_improvement' as const)
        : insight.type === 'ctr_opportunity'
        ? ('ctr_optimization' as const)
        : ('content_refresh' as const),
      priority: insight.severity === 'critical' ? ('critical' as const) : ('high' as const),
      effort: 'medium' as const,
      impact: insight.severity === 'critical' ? ('critical' as const) : ('high' as const),
      relatedPageUrl: insight.relatedPageUrl,
      relatedKeyword: insight.relatedKeyword,
      month: currentMonth(),
      status: 'approved' as const,
      dueDate: addDays(today(), 7),
      sourceInsightId: insight.id,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(act);
    storage.saveInsight({ ...insight, status: 'converted_to_activity' });
    setConvertedId(insight.id);
    setTimeout(() => {
      setConvertedId(null);
      refreshList();
    }, 1200);
  };

  const setStatus = (insight: Insight, status: Insight['status']) => {
    storage.saveInsight({ ...insight, status });
    refreshList();
  };

  const statusCounts = { active: 0, planned: 0, dismissed: 0 };
  insights.forEach(i => statusCounts[statusTab(i)]++);
  const filtersOn = severityFilter !== 'all' || typeFilter !== 'all';
  const clearFilters = () => {
    setSeverityFilter('all');
    setTypeFilter('all');
  };
  const filteredInsights = insights.filter(i => {
    if (statusTab(i) !== statusFilter && convertedId !== i.id) return false;
    if (severityFilter !== 'all' && i.severity !== severityFilter) return false;
    if (typeFilter !== 'all' && i.type !== typeFilter) return false;
    return true;
  });

  const totalPages = Math.ceil(filteredInsights.length / PAGE_SIZE) || 1;
  const page = Math.min(currentPage, totalPages);
  const paginatedInsights = filteredInsights.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  useEffect(() => setCurrentPage(1), [severityFilter, typeFilter, statusFilter]);

  const getSeverityPill = (sev: InsightSeverity) => {
    switch (sev) {
      case 'critical':
        return 'bg-rose-100 text-rose-800 border-rose-200';
      case 'high':
        return 'bg-amber-100 text-amber-800 border-amber-200';
      case 'medium':
        return 'bg-blue-100 text-blue-800 border-blue-200';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-200';
    }
  };

  const getTypeIcon = (type: InsightType) => {
    switch (type) {
      case 'traffic_decline':
        return <TrendingDown className="w-4 h-4 text-rose-600" />;
      case 'ranking_drop':
        return <AlertTriangle className="w-4 h-4 text-amber-600" />;
      case 'ctr_opportunity':
        return <Target className="w-4 h-4 text-blue-600" />;
      case 'keyword_win':
        return <TrendingUp className="w-4 h-4 text-emerald-600" />;
      default:
        return <Sparkles className="w-4 h-4 text-purple-600" />;
    }
  };

  return (
    <div className="space-y-6">
      
      {/* Full Width Header with Automation & Manual Rank Tracking Info */}
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div className="w-full">
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-start gap-2">
            <Sparkles className="w-5 h-5 mt-1 shrink-0 text-purple-600" />
            AI Diagnostic Insights & Optimization Recommendations
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            Diagnostic interventions derived from Google Analytics 4, Search Console, and SERP Rank positions.
          </p>
        </div>

        {/* Informational Guidance Strip */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2">
          <div className="p-3.5 bg-purple-50/70 border border-purple-200 rounded-xl space-y-1 text-xs">
            <div className="font-bold text-purple-900 flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
              <span>Automated insights (GA4 & GSC)</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Insights are refreshed from <strong>GA4 traffic</strong> and <strong>Search Console clicks and impressions</strong> on each daily automation run while Sitelift is open. With AI turned on in Settings, AI task suggestions are added once a month.
            </p>
          </div>

          <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-1 text-xs">
            <div className="font-bold text-amber-900 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Manual Rank Tracking Insights</span>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Activities related to <strong>Keyword SERP rankings</strong> are generated only on-demand when you run a rank check or click <em>Re-Evaluate Insights</em> below, since keyword SERP data fetching is strictly manual.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap pt-2 border-t border-slate-100">
          {can('keywords', 'sync') && <button
            onClick={handleRunEngine}
            disabled={isScanning}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? 'animate-spin' : ''}`} />
            <span>{isScanning ? 'Evaluating Diagnostic Rules...' : 'Re-Evaluate Insights On-Demand'}</span>
          </button>}
        </div>
      </div>

      {/* Filters */}
      <div className="p-4 bg-white border border-slate-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 shadow-xs">
        <CapsuleTabs
          label="Status:"
          value={statusFilter}
          onChange={setStatusFilter}
          className="w-full"
          tabs={[
            { id: 'active', label: 'Active', count: statusCounts.active },
            { id: 'planned', label: 'Planned', count: statusCounts.planned },
            { id: 'dismissed', label: 'Dismissed', count: statusCounts.dismissed }
          ]}
        />
        <div className="flex flex-wrap items-center gap-2">
          <CapsuleTabs
            label="Severity:"
            value={severityFilter}
            onChange={setSeverityFilter}
            tabs={[
              { id: 'all', label: 'All' },
              { id: 'critical', label: 'Critical', dotClassName: 'bg-rose-500' },
              { id: 'high', label: 'High', dotClassName: 'bg-amber-500' },
              { id: 'medium', label: 'Medium', dotClassName: 'bg-blue-500' },
              { id: 'info', label: 'Info', dotClassName: 'bg-purple-500' }
            ]}
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-bold text-slate-700">Type:</span>
          <select
            aria-label="Insight type"
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value)}
            className="px-3.5 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs font-bold text-slate-800 focus:border-blue-500 focus:outline-none transition-colors"
          >
            <option value="all">All Types</option>
            <option value="traffic_decline">Traffic Decline</option>
            <option value="ranking_drop">Ranking Drop</option>
            <option value="ctr_opportunity">CTR Opportunity</option>
            <option value="keyword_win">Keyword Win</option>
            <option value="content_decay">Content Decay</option>
          </select>
        </div>
      </div>

      {/* Insights List */}
      <div className="space-y-4">
        {paginatedInsights.length === 0 ? (
          <div className="px-5 py-12 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-500 shadow-xs space-y-3">
            {insights.length === 0 ? (
              <>
                <p className="text-sm font-bold text-slate-900">No insights yet</p>
                <p className="max-w-md mx-auto leading-relaxed">Insights come from your data: link GA4 and Search Console under Connections and sync, add keywords and run a rank check, then press the Re-Evaluate Insights button above.</p>
              </>
            ) : filtersOn ? (
              <>
                <p className="text-sm font-bold text-slate-900">No {statusFilter} insight matches these filters</p>
                <button type="button" onClick={clearFilters} className="px-3.5 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl font-bold text-slate-700">Clear filters</button>
              </>
            ) : (
              <p className="text-sm font-bold text-slate-900">{statusFilter === 'active' ? 'No active insights. Everything is planned or dismissed.' : `No ${statusFilter} insights`}</p>
            )}
          </div>
        ) : (
          paginatedInsights.map(ins => (
            <div
              key={ins.id}
              className="p-5 bg-white border border-slate-200 hover:border-slate-300 rounded-2xl transition-all space-y-3 shadow-xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 shrink-0 mt-0.5 shadow-xs">
                    {getTypeIcon(ins.type)}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2.5 py-0.5 rounded-full uppercase font-bold tracking-wider border ${getSeverityPill(ins.severity)}`}>
                        {ins.severity}
                      </span>
                      <span className="text-xs font-semibold text-slate-600 capitalize">
                        {ins.type.replace(/_/g, ' ')}
                      </span>
                      <span className="text-[11px] text-slate-500 flex items-center gap-1 whitespace-nowrap">
                        <Clock className="w-3 h-3" />
                        {dayLabel(ins.createdAt)}
                      </span>
                    </div>
                    <h3 className="text-sm font-bold text-slate-900 mt-1 break-words">{ins.title}</h3>
                    <p className="text-xs text-slate-600 mt-1.5 leading-relaxed">{ins.description}</p>
                  </div>
                </div>

                {/* Convert to Activity Button */}
                <div className="shrink-0 flex flex-wrap items-center gap-2">
                  {ins.status === 'converted_to_activity' || convertedId === ins.id ? (
                    <span className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 bg-emerald-100 border border-emerald-200 px-3.5 py-2 rounded-xl shadow-xs">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Task Planned
                    </span>
                  ) : canPlan && (
                    <>
                    <button
                      onClick={() => handleConvertToActivity(ins)}
                      className="flex whitespace-nowrap items-center gap-1.5 px-3.5 py-2 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white rounded-xl text-xs font-bold border border-blue-200 hover:border-blue-600 shadow-xs transition-all"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Convert to SEO Task</span>
                    </button>
                    {statusTab(ins) === 'active' ? (
                      <button type="button" onClick={() => setStatus(ins, 'dismissed')} title="Move this insight to Dismissed" className="flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-semibold border border-slate-300">
                        <X className="w-3.5 h-3.5" />Dismiss
                      </button>
                    ) : (
                      <button type="button" onClick={() => setStatus(ins, 'active')} className="px-3 py-2 bg-white hover:bg-slate-50 text-slate-600 rounded-xl text-xs font-semibold border border-slate-300">Restore</button>
                    )}
                    </>
                  )}
                </div>
              </div>

              {/* Related Resources Footer */}
              <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs text-slate-500">
                {ins.relatedPageUrl && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-slate-500 font-medium shrink-0">Page:</span>
                    <a
                      href={ins.relatedPageUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-blue-600 hover:underline flex items-center gap-1 font-mono font-medium transition-colors min-w-0"
                    >
                      <span className="min-w-0 break-words">{ins.relatedPageUrl.replace(/^https?:\/\/[^/]+/, '') || '/'}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                )}

                {ins.relatedKeyword && (
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-slate-500 font-medium shrink-0">Related Keyword:</span>
                    <strong className="text-slate-900 font-mono font-bold min-w-0 break-words">"{ins.relatedKeyword}"</strong>
                  </div>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Pagination Footer */}
      {filteredInsights.length > PAGE_SIZE && (
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="text-slate-500">
            Showing <span className="font-bold text-slate-800">{(page - 1) * PAGE_SIZE + 1}</span> to{' '}
            <span className="font-bold text-slate-800">
              {Math.min(page * PAGE_SIZE, filteredInsights.length)}
            </span>{' '}
            of <span className="font-bold text-slate-800">{filteredInsights.length}</span> diagnostic insights
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setCurrentPage(Math.max(1, page - 1))}
              disabled={page === 1}
              className="px-3 py-1.5 bg-white hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none border border-slate-300 rounded-xl text-slate-700 font-semibold transition-all shadow-xs"
            >
              Previous
            </button>

            <span className="inline-flex items-center whitespace-nowrap shrink-0 px-3 py-1 bg-white border border-slate-300 rounded-lg text-blue-700 font-mono font-bold shadow-xs">
              Page {page} of {totalPages}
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
  );
};
