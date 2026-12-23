import React, { useId, useRef, useState } from 'react';
import { RankSourceBadge } from './ui/RankSourceBadge';
import { keywordPageUrl, urlPath } from '../utils/keywordUrl';
import { marketLabel } from '../data/countryIso3';
import {
  X,
  TrendingDown,
  TrendingUp,
  Search,
  Sparkles,
  KeyRound,
  BarChart3,
  ExternalLink,
  PlusCircle,
  CheckCircle2,
  AlertTriangle,
  Award,
  Globe,
  Radio,
  Clock,
  ShieldAlert,
  ArrowRight,
  Calendar,
  Layers,
  Flame,
  Activity
} from 'lucide-react';
import { Website, Keyword, ActivityType } from '../types';
import { storage } from '../services/storage';
import { fmt, PositionCell, StackCell, th, td } from './ui/metrics';
import { dayLabel, rangeLabel } from '../services/comparePeriod';
import { rankDroppedOut } from '../services/rankTracker';
import { today, addDays, currentMonth, dataEndDate } from '../utils/dates';
import { Modal } from './ui/Modal';
import { CapsuleTabs, capsuleTabPanelProps } from './ui/CapsuleTabs';
import { can } from '../services/permissions';
import { KeywordDemandPanel } from './integrations/KeywordDemandPanel';

interface KeywordResearchModalProps {
  keyword: Keyword | null;
  website: Website;
  onClose: () => void;
  onActivityCreated: () => void;
}

export const KeywordResearchModal: React.FC<KeywordResearchModalProps> = ({
  keyword,
  website,
  onClose,
  onActivityCreated
}) => {
  const canPlan = can('keywords');
  const [activeTab, setActiveTab] = useState<'overview' | 'serp_competitors' | 'rank_history' | 'suggested_plan'>('overview');
  const [isSaved, setIsSaved] = useState(false);
  const [showCustomTask, setShowCustomTask] = useState(false);
  const [customTaskTitle, setCustomTaskTitle] = useState(
    keyword ? (keywordPageUrl(keyword) ? `Optimize ${urlPath(keywordPageUrl(keyword))} for rank recovery on "${keyword.keyword}"` : `Improve rankings for "${keyword.keyword}"`) : ''
  );
  const [customTaskType, setCustomTaskType] = useState<ActivityType>('content_refresh');
  const [customTaskPriority, setCustomTaskPriority] = useState<'critical' | 'high' | 'medium' | 'low'>('high');
  const [customTaskDueDate, setCustomTaskDueDate] = useState(() => addDays(today(), 14));
  const [customTaskNotes, setCustomTaskNotes] = useState(
    keyword ? `Target ranking for "${keyword.keyword}" on ${keywordPageUrl(keyword) || 'any page of ' + website.domain}. Priority: ${keyword.priority}.` : ''
  );
  const titleId = useId();
  const tabBase = `kr-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  // Titles being saved right now, so a fast double click cannot create the task twice.
  const savingTitles = useRef<Set<string>>(new Set());
  const [, setSavingVersion] = useState(0);

  if (!keyword) return null;

  // Rank from the rank tracker; null = not ranking (top 100) or never checked.
  const currentRank = keyword.currentRank && keyword.currentRank > 0 ? keyword.currentRank : null;
  const previousRank = keyword.previousRank && keyword.previousRank > 0 ? keyword.previousRank : null;
  const rankDiff = currentRank && previousRank ? previousRank - currentRank : 0; // positive = improved, negative = dropped
  const isDropped = rankDiff < 0 || rankDroppedOut(keyword);
  const rankLabel = currentRank ? `#${currentRank}` : keyword.lastTrackedAt ? 'Not ranking' : 'n/a';

  // Connections: the GSC / GA4 connection records are the source of truth; the website fields are a fallback.
  const gscConn = storage.getGscConnections()[website.id];
  const gaConn = storage.getGaConnections()[website.id];
  const connLabel = (value: string | undefined, status: string | undefined, fallback: string | undefined) => {
    if (value && status && status !== 'disconnected') return status === 'connected' ? value : `${value} (${status})`;
    return fallback || 'Not connected';
  };
  const gscSiteLabel = connLabel(gscConn?.siteUrl, gscConn?.status, website.gscSiteUrl);
  const gaPropertyLabel = connLabel(gaConn?.propertyId, gaConn?.status, website.gaPropertyId);

  // Google Search Console rows and GA4 sessions, both over the same latest 28 days of data.
  const gscRows = storage.getGscQueries(website.id);
  const allPageMetrics = storage.getSeoPageMetrics(website.id);
  const windowEnd = dataEndDate(gscRows.length ? gscRows.map(r => r.date) : allPageMetrics.map(m => m.date));
  const windowStart = addDays(windowEnd, -27);
  const kwNorm = keyword.keyword.toLowerCase().trim();
  type QueryAgg = { query: string; isBranded: boolean; clicks: number; impressions: number; ctr: number; position: number; pw: number; pi: number };
  const queryAgg: Record<string, QueryAgg> = {};
  gscRows.forEach(r => {
    if (r.date < windowStart || r.date > windowEnd) return;
    const qn = r.query.toLowerCase().trim();
    if (!(qn.includes(kwNorm) || kwNorm.includes(qn))) return;
    const a = (queryAgg[qn] ||= { query: r.query, isBranded: r.isBranded, clicks: 0, impressions: 0, ctr: 0, position: 0, pw: 0, pi: 0 });
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    if (r.position > 0) {
      const imp = Math.max(1, r.impressions);
      a.pw += r.position * imp;
      a.pi += imp;
    }
  });
  const finalize = (a: QueryAgg): QueryAgg => ({
    ...a,
    ctr: a.impressions > 0 ? Number(((a.clicks / a.impressions) * 100).toFixed(2)) : 0,
    position: a.pi > 0 ? Number((a.pw / a.pi).toFixed(1)) : 0
  });
  const relatedGscQueries = Object.values(queryAgg).map(finalize).sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions);
  const matchingGscQuery = relatedGscQueries.find(q => q.query.toLowerCase().trim() === kwNorm);

  // Real GA4 Page Metrics for this keyword's target URL
  const pageUrl = keywordPageUrl(keyword);
  const targetPath = pageUrl ? urlPath(pageUrl) : '';
  const pageMetrics = allPageMetrics.filter(
    m => (m.cleanPath === targetPath || m.pagePath === targetPath) && m.date >= windowStart && m.date <= windowEnd
  );
  const totalGa4Sessions = pageMetrics.reduce((sum, m) => sum + m.sessions, 0);

  // GSC metrics: exact query if present, otherwise all related queries (28 days)
  const sumRows = (rows: QueryAgg[]) => {
    const t = rows.reduce(
      (acc, q) => ({ clicks: acc.clicks + q.clicks, impressions: acc.impressions + q.impressions, pw: acc.pw + q.pw, pi: acc.pi + q.pi }),
      { clicks: 0, impressions: 0, pw: 0, pi: 0 }
    );
    return {
      clicks: t.clicks,
      impressions: t.impressions,
      ctr: t.impressions > 0 ? Number(((t.clicks / t.impressions) * 100).toFixed(2)) : null,
      position: t.pi > 0 ? Number((t.pw / t.pi).toFixed(1)) : null
    };
  };
  const gscTotals = sumRows(matchingGscQuery ? [matchingGscQuery] : relatedGscQueries);
  const realImpressions = gscTotals.impressions;
  const realClicks = gscTotals.clicks;
  const realCtr = gscTotals.ctr;
  const realGscPosition = gscTotals.position;

  // Benchmark CTR curve by position (rough industry averages, used only for estimates)
  const getExpectedCtr = (pos: number) => {
    if (pos <= 1) return 28.5;
    if (pos <= 2) return 15.7;
    if (pos <= 3) return 11.0;
    if (pos <= 4) return 8.0;
    if (pos <= 5) return 6.1;
    if (pos <= 10) return 3.2;
    return 1.1;
  };

  // Estimate only: clicks this query would get at the benchmark CTR for its GSC position, minus actual clicks.
  const benchmarkCtr = realGscPosition ? getExpectedCtr(realGscPosition) : null;
  const estimatedClickGap =
    benchmarkCtr !== null && realCtr !== null && realImpressions > 0
      ? Math.max(0, Math.round(((benchmarkCtr - realCtr) / 100) * realImpressions))
      : null;
  const isCtrBelowBenchmark = benchmarkCtr !== null && realCtr !== null && realImpressions >= 50 && realCtr < benchmarkCtr * 0.7;

  // Rule-based summary (not a confirmed diagnosis)
  let primaryDropReasonLabel = 'Rank tracking summary';
  let diagnosisNarrative = currentRank
    ? `Tracking Google ranking for "${keyword.keyword}" ${targetPath ? 'with ' + targetPath + ' ranking' : 'on any page of ' + website.domain}. Last checked rank is #${currentRank} on ${keyword.device || 'mobile'}.`
    : keyword.lastTrackedAt
      ? `"${keyword.keyword}" was not found in the top 100 results at the last rank check (${keyword.device || 'mobile'}).`
      : `"${keyword.keyword}" has not been rank-checked yet.`;

  if (keyword.serpFeatures?.includes('ai_overview')) {
    primaryDropReasonLabel = 'AI Overview present';
    diagnosisNarrative = `An AI Overview is recorded for "${keyword.keyword}". It appears above standard results and can reduce click-through rate.`;
  } else if (isCtrBelowBenchmark && realCtr !== null && realGscPosition) {
    primaryDropReasonLabel = 'CTR below benchmark (estimate)';
    diagnosisNarrative = `Search Console CTR is ${realCtr}% at average position ${realGscPosition}, below the typical ~${benchmarkCtr}% for that position. Possible causes to check: SERP features above the result or a weak title/meta snippet.${
      estimatedClickGap ? ` Estimate: about ${estimatedClickGap.toLocaleString()} more clicks in 28 days at the benchmark CTR.` : ''
    }`;
  } else if (keyword.isBranded && isDropped) {
    primaryDropReasonLabel = 'Brand ranking dropped';
    diagnosisNarrative = `Branded query rank dropped. Check for review sites, third-party directories, or subdomains competing for "${keyword.keyword}".`;
  } else if (matchingGscQuery && matchingGscQuery.clicks === 0 && matchingGscQuery.impressions > 50) {
    primaryDropReasonLabel = 'Low CTR Optimization Opportunity';
    diagnosisNarrative = `Google Search Console recorded ${matchingGscQuery.impressions.toLocaleString()} impressions but 0 clicks for this query in the last 28 days (avg position ${matchingGscQuery.position || 'n/a'}). Optimize title tag and meta description to improve CTR.`;
  }

  // Fetch actual rank history snapshots from storage
  const allSnapshots = storage.getKeywordRankSnapshots(website.id, keyword.id);
  const rankSnapshots = allSnapshots.slice(0, 10);

  // Concrete suggested activities based on data
  const suggestedActivities = [
    {
      title: `Content Depth & Section Expansion for "${keyword.keyword}"`,
      type: 'content_refresh' as ActivityType,
      category: 'Content Strategy',
      priority: keyword.priority === 'critical' ? 'critical' : 'high',
      description: `Expand ${pageUrl ? 'the page ' + pageUrl : 'the best matching page'} with structured comparison tables and step-by-step guidance directly addressing "${keyword.keyword}".`,
      expectedOutcome: 'Aim: better relevance and rankings for this keyword'
    },
    {
      title: `SERP Snippet & Title Tag Optimization for "${keyword.keyword}"`,
      type: 'title_meta_improvement' as ActivityType,
      category: 'CTR Optimization',
      priority: 'high',
      description: `Revamp <title> tag and meta description to test curiosity hooks and include primary phrase "${keyword.keyword}".`,
      expectedOutcome: 'Aim: higher organic CTR (measure in Search Console)'
    },
    {
      title: `Internal Linking Injection to Target Landing Page`,
      type: 'internal_linking' as ActivityType,
      category: 'Technical Architecture',
      priority: 'medium',
      description: `Add 3-5 contextual internal links from high-authority parent articles to ${pageUrl || 'the best matching page'} using variations of "${keyword.keyword}".`,
      expectedOutcome: 'Aim: stronger internal link signals to the target page'
    }
  ];

  const month = currentMonth();
  const normTitle = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();
  const isAlreadyPlanned = (title: string) =>
    storage
      .getActivities(website.id)
      .some(a => a.month === month && a.relatedKeyword === keyword.keyword && normTitle(a.title) === normTitle(title));

  const handleApproveSuggestedActivity = (item: typeof suggestedActivities[0]) => {
    const key = normTitle(item.title);
    if (savingTitles.current.has(key) || isAlreadyPlanned(item.title)) return;
    savingTitles.current.add(key);
    setSavingVersion(v => v + 1);
    const newAct = {
      id: `act-kw-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      title: item.title,
      description: item.description,
      type: item.type,
      priority: item.priority as any,
      effort: 'medium' as const,
      impact: (item.priority === 'critical' ? 'critical' : 'high') as any,
      relatedPageUrl: pageUrl || undefined,
      relatedKeyword: keyword.keyword,
      month,
      status: 'approved' as const,
      dueDate: addDays(today(), 14),
      notes: `Generated from keyword research data for "${keyword.keyword}" (Rank ${rankLabel}).`,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newAct);
    savingTitles.current.delete(key);
    setIsSaved(true);
    setTimeout(() => {
      setIsSaved(false);
      onActivityCreated();
    }, 800);
  };

  const handleCreateCustomTask = (e: React.FormEvent) => {
    e.preventDefault();
    const key = normTitle(customTaskTitle);
    if (!key || isSaved || savingTitles.current.has(key) || isAlreadyPlanned(customTaskTitle)) return;
    savingTitles.current.add(key);
    const newAct = {
      id: `act-kw-custom-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
      websiteId: website.id,
      title: customTaskTitle.trim(),
      description: customTaskNotes,
      type: customTaskType,
      priority: customTaskPriority,
      effort: 'medium' as const,
      impact: 'high' as const,
      relatedPageUrl: pageUrl || undefined,
      relatedKeyword: keyword.keyword,
      month,
      status: 'approved' as const,
      dueDate: customTaskDueDate,
      notes: `Custom plan for keyword "${keyword.keyword}".`,
      createdAt: new Date().toISOString()
    };

    storage.saveActivity(newAct);
    setIsSaved(true);
    setTimeout(() => {
      savingTitles.current.delete(key);
      setIsSaved(false);
      setShowCustomTask(false);
      onActivityCreated();
    }, 800);
  };

  return (
    <Modal
      onClose={onClose}
      labelledBy={titleId}
      layout="custom"
      className="bg-white border border-slate-200 rounded-3xl max-w-4xl shadow-2xl"
      closeButtonClassName="top-3 right-3 sm:top-4 sm:right-4"
    >
        
        {/* Modal Header */}
        <div className="pl-4 sm:pl-6 pr-14 py-4 border-b border-slate-200 flex items-center justify-between shrink-0 bg-slate-50 rounded-t-3xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="hidden sm:block shrink-0 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-600">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap min-w-0">
                <h3 id={titleId} className="text-base font-bold text-slate-900 truncate max-w-full sm:max-w-md">{keyword.keyword}</h3>
                <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-700 font-bold uppercase">
                  {keyword.category || 'General'}
                </span>
                <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200 font-bold capitalize">
                  {keyword.intent} Intent
                </span>
                {keyword.isBranded && (
                  <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold">
                    Branded
                  </span>
                )}
              </div>
              {pageUrl ? (
              <a
                href={pageUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-blue-600 hover:underline flex items-center gap-1 mt-0.5 font-mono min-w-0"
                title={keyword.rankedUrl ? 'Ranking page' : 'Target page'}
              >
                <span className="truncate">{pageUrl}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
              ) : <p className="text-xs text-slate-500 italic mt-0.5">Any page on {website.domain}</p>}
            </div>
          </div>
        </div>

        {/* Modal Tabs */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200 bg-white shrink-0">
          <CapsuleTabs
            ariaLabel="Keyword research sections"
            idBase={tabBase}
            value={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: 'overview', label: 'Keyword Metrics', icon: BarChart3 },
              { id: 'serp_competitors', label: 'Target Page & Related Queries', icon: Globe },
              { id: 'rank_history', label: 'Rank History', icon: Clock },
              { id: 'suggested_plan', label: 'Activity Plan', icon: Award, count: suggestedActivities.length }
            ]}
          />
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 space-y-6 overflow-y-auto overscroll-contain flex-1 min-h-0 bg-[#f0f5fa]">
          
          {/* TAB 1: OVERVIEW & SERP METRICS */}
          {activeTab === 'overview' && (
            <div {...capsuleTabPanelProps(tabBase, 'overview')} className="space-y-6 animate-in fade-in duration-150">
              
              {/* Core Metric Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Current Google Rank</div>
                  <div className="text-2xl font-bold text-slate-900 mt-1 flex items-center gap-2">{rankLabel}<RankSourceBadge source={keyword.rankSource} scope={keyword.rankScope} asOf={keyword.lastTrackedAt} /></div>
                  <div className={`text-xs font-bold mt-0.5 flex items-center gap-1 ${
                    rankDiff > 0 ? 'text-emerald-600' : isDropped ? 'text-rose-600' : 'text-slate-500'
                  }`}>
                    {rankDiff > 0 ? `▲${rankDiff} positions up` : rankDiff < 0 ? `▼${Math.abs(rankDiff)} positions down` : currentRank && previousRank ? 'Stable position' : isDropped ? `▼ was #${previousRank}` : 'No previous rank'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">{keyword.rankScope ? `${keyword.rankSource === 'live' ? 'Live check' : 'Estimate'}: ${keyword.rankScope}` : `Market: ${marketLabel(keyword.country, keyword.device)}`}</div>
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">GSC Impressions (28d)</div>
                  <div className="text-2xl font-bold text-blue-700 mt-1">
                    {gscRows.length ? realImpressions.toLocaleString() : 'n/a'}
                  </div>
                  <div className="text-xs text-blue-800 font-bold mt-0.5">
                    {matchingGscQuery ? 'Exact query match in GSC' : relatedGscQueries.length > 0 ? 'Aggregated related queries' : gscRows.length ? 'No matching queries' : 'Awaiting GSC sync'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 break-all">{gscRows.length ? rangeLabel(windowStart, windowEnd) : `GSC Site: ${gscSiteLabel}`}</div>
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">GSC Organic Clicks (28d)</div>
                  <div className="text-2xl font-bold text-emerald-700 mt-1">{gscRows.length ? realClicks.toLocaleString() : 'n/a'}</div>
                  <div className="text-xs text-slate-700 font-semibold mt-0.5">CTR: {realCtr !== null ? `${fmt(realCtr, 2)}%` : 'n/a'}</div>
                  <div className="text-[11px] text-slate-500 mt-1">GSC Avg Pos: {realGscPosition ? fmt(realGscPosition, 1) : 'n/a'}</div>
                </div>

                <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs">
                  <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">GA4 Page Sessions (28d)</div>
                  <div className="text-2xl font-bold text-purple-700 mt-1">
                    {totalGa4Sessions.toLocaleString()}
                  </div>
                  <div className="text-xs text-slate-600 font-medium mt-0.5 truncate" title={targetPath}>Target: {targetPath || 'Any page'}</div>
                  <div className="text-[11px] text-slate-500 mt-1 break-all">GA4 Property: {gaPropertyLabel}</div>
                </div>
              </div>

              {/* SERP Diagnosis Banner */}
              <div className="p-5 bg-blue-50 border border-blue-200 rounded-2xl space-y-2 shadow-xs">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-bold text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-purple-600" />
                    {primaryDropReasonLabel}
                  </div>
                </div>
                <p className="text-xs text-slate-700 leading-relaxed font-medium">
                  {diagnosisNarrative}
                </p>
              </div>

              {/* Search volume, suggestions, Trends and Wikipedia from Settings > Integrations */}
              <KeywordDemandPanel keyword={keyword} />

              {/* SERP Features Present */}
              <div className="p-5 bg-white border border-slate-200 rounded-2xl space-y-3 shadow-xs">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-amber-600" />
                  SERP features for “{keyword.keyword}”
                </h4>
                <div className="flex flex-wrap gap-2 pt-1">
                  {!keyword.serpFeatures?.length && <span className="text-xs text-slate-500">No SERP features recorded for this keyword.</span>}
                  {(keyword.serpFeatures || []).map((feature, idx) => (
                    <span
                      key={idx}
                      className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                      <span className="capitalize">{feature.replace(/_/g, ' ')}</span>
                    </span>
                  ))}
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: TARGET PAGE & RELATED GSC QUERIES */}
          {activeTab === 'serp_competitors' && (
            <div {...capsuleTabPanelProps(tabBase, 'serp_competitors')} className="space-y-4 animate-in fade-in duration-150">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Globe className="w-4 h-4 text-emerald-600" />
                    Target URL & Google Search Console Data
                  </h4>
                  <p className="text-[12px] text-slate-500 mt-0.5">
                    {pageUrl ? <>Live analytics for {keyword.rankedUrl ? 'the ranking page' : 'the target page'}: <strong className="text-slate-900 font-mono break-all">{pageUrl}</strong></> : <>No ranking page yet. Rankings count any page on {website.domain}.</>}
                  </p>
                </div>
              </div>

              {/* Target Page Summary */}
              <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 flex-1 text-xs font-bold text-slate-800 break-all">{keyword.rankedUrl ? 'Ranking page' : 'Target page'}: {targetPath || 'n/a'}</span>
                  {pageUrl && <a
                    href={pageUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 whitespace-nowrap text-xs text-blue-600 hover:underline inline-flex items-center gap-1 font-mono"
                  >
                    <span>Visit Page</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs pt-1">
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 font-bold uppercase">GA4 Sessions (28d)</div>
                    <div className="text-lg font-bold text-slate-900 mt-1">{totalGa4Sessions.toLocaleString()}</div>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 font-bold uppercase">GSC Clicks (28d)</div>
                    <div className="text-lg font-bold text-emerald-700 mt-1">{realClicks.toLocaleString()}</div>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 font-bold uppercase">GSC Impressions (28d)</div>
                    <div className="text-lg font-bold text-blue-700 mt-1">{realImpressions.toLocaleString()}</div>
                  </div>
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200">
                    <div className="text-[11px] text-slate-500 font-bold uppercase">Target Rank</div>
                    <div className="text-lg font-bold text-amber-700 mt-1">{rankLabel}</div>
                  </div>
                </div>
              </div>

              {/* Related Queries Table */}
              <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                  <h5 className="min-w-0 flex-1 text-xs font-bold text-slate-800 uppercase tracking-wider">
                    GSC Queries Related to this Keyword, last 28 days ({relatedGscQueries.length})
                  </h5>
                  <span className="shrink-0 whitespace-nowrap text-[11px] text-slate-500">Source: Google Search Console</span>
                </div>
                {relatedGscQueries.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    No GSC queries matching "{keyword.keyword}"{targetPath ? ` or ${targetPath}` : ''} found in local search analytics yet.
                    <br />
                    Click <strong>"Fetch Live Data"</strong> in API Connections to synchronize current search queries.
                  </div>
                ) : (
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
                      {relatedGscQueries.slice(0, 15).map((q, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className={`${td} max-w-0 w-full`}>
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-bold text-slate-900 truncate" title={q.query}>{q.query}</span>
                              {q.isBranded && <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-1.5 bg-amber-100 text-amber-800 rounded font-bold border border-amber-200">Brand</span>}
                            </div>
                          </td>
                          <td className={td}><StackCell main={fmt(q.clicks)} sub={`${fmt(Number(q.ctr), 1)}% CTR`} /></td>
                          <td className={`${td} hidden sm:table-cell text-right font-mono text-slate-700`}>{fmt(q.impressions)}</td>
                          <td className={td}><PositionCell cur={Number(q.position)} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: DATE-WISE RANK HISTORY */}
          {activeTab === 'rank_history' && (
            <div {...capsuleTabPanelProps(tabBase, 'rank_history')} className="space-y-4 animate-in fade-in duration-150">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Clock className="w-4 h-4 text-purple-600" />
                    Date-Wise Keyword Ranking Snapshots
                  </h4>
                  <p className="text-[12px] text-slate-500 mt-0.5">
                    One row per day. Est. = Search Console estimate, Live = rank provider check.
                  </p>
                </div>
                <div className="shrink-0 whitespace-nowrap text-xs text-slate-500">
                  Target: {marketLabel(keyword.country, keyword.device)}
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-xs">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 border-b border-slate-200">
                    <tr>
                      <th className={th}>Date</th>
                      <th className={th}>Source</th>
                      <th className={`${th} text-right`}>Rank</th>
                      <th className={`${th} text-right`}>Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {rankSnapshots.length === 0 && (
                      <tr>
                        <td colSpan={4} className={`${td} text-center text-slate-500`}>No rank checks recorded yet.</td>
                      </tr>
                    )}
                    {rankSnapshots.map((snap, idx) => (
                      <tr key={idx} className="hover:bg-slate-50 transition-colors">
                        <td className={`${td} text-slate-800 font-bold w-full`}>
                          {dayLabel(snap.snapshotDate)}
                          {snap.device && snap.device !== (keyword.device || 'desktop') && <span className="ml-2 text-[11px] text-slate-400 capitalize font-sans font-normal">{snap.device}</span>}
                        </td>
                        <td className={`${td} whitespace-nowrap`}>
                          {snap.source ? <span className="inline-flex items-center gap-1.5"><RankSourceBadge source={snap.source} scope={snap.scope} asOf={snap.snapshotDate} /><span className="text-[11px] text-slate-500">{snap.scope}</span></span> : <span className="text-[11px] text-slate-400">n/a</span>}
                        </td>
                        <td className={`${td} text-right font-mono font-bold text-slate-900`}>{snap.rank ? `#${snap.rank}` : <span className="text-slate-400 font-normal">{snap.source === 'estimate' ? 'No GSC data' : 'Not in top 100'}</span>}</td>
                        <td className={`${td} text-right font-mono font-bold whitespace-nowrap ${snap.rankChange > 0 ? 'text-emerald-700' : snap.rankChange < 0 || (!snap.rank && snap.previousRank) ? 'text-rose-700' : 'text-slate-400'}`}>
                          {snap.rankChange > 0 ? `▲${snap.rankChange}` : snap.rankChange < 0 ? `▼${Math.abs(snap.rankChange)}` : !snap.rank ? (snap.previousRank ? `▼ was #${snap.previousRank}` : 'n/a') : snap.previousRank ? '=' : 'new'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: DATA-DRIVEN ACTIVITY PLAN */}
          {activeTab === 'suggested_plan' && (
            <div {...capsuleTabPanelProps(tabBase, 'suggested_plan')} className="space-y-6 animate-in fade-in duration-150">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Data-Driven Activity Recommendations
                  </h4>
                  {canPlan ? (
                  <p className="text-[12px] text-slate-500 mt-0.5">
                    Planned activities will immediately populate your Monthly SEO Activity Planner upon approval.
                  </p>
                  ) : (
                  <p className="text-[12px] text-slate-500 mt-0.5">View only: your access level cannot add activities.</p>
                  )}
                </div>
                {canPlan && (
                <button
                  onClick={() => setShowCustomTask(true)}
                  className="shrink-0 self-start sm:self-auto whitespace-nowrap px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  <span>Customize Plan</span>
                </button>
                )}
              </div>

              {/* Suggested Activities List */}
              <div className="space-y-3">
                {suggestedActivities.map((act, idx) => (
                  <div
                    key={idx}
                    className="p-4 bg-white border border-slate-200 hover:border-blue-300 rounded-2xl flex flex-col sm:flex-row sm:items-start gap-3 sm:gap-4 transition-all shadow-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <h5 className="text-xs font-bold text-slate-900 leading-snug break-words">{act.title}</h5>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                          {act.category}
                        </span>
                        <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full uppercase font-bold tracking-wide border ${
                          act.priority === 'critical'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}>
                          {act.priority}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{act.description}</p>
                      <div className="text-[12px] text-blue-700 font-bold pt-0.5">
                        {act.expectedOutcome}
                      </div>
                    </div>

                    {(() => {
                      const saving = savingTitles.current.has(normTitle(act.title));
                      const planned = !saving && isAlreadyPlanned(act.title);
                      if (!canPlan)
                        return planned ? (
                          <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 self-start text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                            <CheckCircle2 className="w-3 h-3" /> Planned
                          </span>
                        ) : null;
                      return (
                        <button
                          type="button"
                          onClick={() => handleApproveSuggestedActivity(act)}
                          disabled={saving || planned}
                          className="shrink-0 self-start whitespace-nowrap px-3.5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-emerald-600 disabled:opacity-80 disabled:pointer-events-none text-white rounded-xl text-xs font-bold transition-all shadow-xs inline-flex items-center gap-1.5"
                        >
                          {planned ? <CheckCircle2 className="w-3.5 h-3.5" /> : <PlusCircle className="w-3.5 h-3.5" />}
                          <span>{saving ? 'Planning…' : planned ? 'Planned' : 'Plan Activity'}</span>
                        </button>
                      );
                    })()}
                  </div>
                ))}
              </div>

              {/* Custom Plan Creation Drawer */}
              {canPlan && showCustomTask && (
                <form onSubmit={handleCreateCustomTask} className="p-5 bg-white border border-blue-300 rounded-2xl space-y-3 shadow-xl animate-in fade-in duration-150">
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="min-w-0 text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                      <Activity className="w-4 h-4 text-blue-600 shrink-0" />
                      Create Custom SEO Task for "{keyword.keyword}"
                    </h4>
                    <button
                      type="button"
                      onClick={() => setShowCustomTask(false)}
                      className="shrink-0 text-xs text-slate-400 hover:text-slate-700 font-bold transition-colors"
                    >
                      Cancel
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Task Title</label>
                    <input
                      type="text"
                      value={customTaskTitle}
                      onChange={e => setCustomTaskTitle(e.target.value)}
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Activity Type</label>
                      <select
                        value={customTaskType}
                        onChange={e => setCustomTaskType(e.target.value as ActivityType)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      >
                        <option value="content_refresh">Content Refresh</option>
                        <option value="title_meta_improvement">Title & Meta Improvement</option>
                        <option value="ctr_optimization">CTR Optimization</option>
                        <option value="internal_linking">Internal Linking Sprint</option>
                        <option value="technical_review">Technical / Schema Review</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Priority</label>
                      <select
                        value={customTaskPriority}
                        onChange={e => setCustomTaskPriority(e.target.value as any)}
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
                        value={customTaskDueDate}
                        onChange={e => setCustomTaskDueDate(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Detailed Description & Notes</label>
                    <textarea
                      value={customTaskNotes}
                      onChange={e => setCustomTaskNotes(e.target.value)}
                      rows={2}
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={isSaved}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all"
                    >
                      {isSaved ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-white" />
                          <span>Added to Planner!</span>
                        </>
                      ) : (
                        <span>Save & Add to Activity Planner</span>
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
            Keyword: <span className="font-mono text-slate-800 font-bold">"{keyword.keyword}"</span>
          </div>
          <button
            onClick={onClose}
            className="shrink-0 whitespace-nowrap px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-bold rounded-xl transition-colors"
          >
            Close Research
          </button>
        </div>

    </Modal>
  );
};
