import React, { useEffect, useState } from 'react';
import { Activity, BarChart3, Bot, Globe2, Layers, Lightbulb, LineChart, Loader2, RefreshCw, Search, Settings2, Sprout, TrendingUp } from 'lucide-react';
import { Website } from '../../types';
import { useMarket } from './useMarket';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Empty, Note, SourceBadge, btnGhost, btnPrimary, fmtDate, fmtN, fmtRange } from './ui';
import { OverviewTab } from './OverviewTab';
import { DemandTab } from './DemandTab';
import { TopicsTab } from './TopicsTab';
import { IdeasTab } from './IdeasTab';
import { BriefTab } from './BriefTab';
import { SettingsTab } from './SettingsTab';
import { SeedSetup } from './SeedSetup';
import { VolumeTab } from './VolumeTab';
import { TrendsTab } from './TrendsTab';
import { KeywordTopicsTab } from './KeywordTopicsTab';
import { activeDemandSource, demandLabel } from '../../services/marketDemand';

type Tab = 'overview' | 'demand' | 'topics' | 'ktopics' | 'volume' | 'trends' | 'setup' | 'ideas' | 'brief' | 'settings';

/** Market analysis: measured demand, seasonality, topics and opportunities, question ideas and an optional AI brief. */
export const MarketView: React.FC<{ website: Website }> = ({ website }) => {
  const m = useMarket(website);
  const ext = !!website.external || m.external;
  const [tab, setTab] = useState<Tab | null>(null);
  useEffect(() => setTab(null), [website.id]);
  const a = m.analysis;
  const d = m.data;
  const hasData = !ext && !!d;
  const hasSeeds = (m.server?.target?.keywords || []).length > 0;
  const available: Tab[] = ext
    ? ['setup', 'volume', 'trends', 'ktopics', 'ideas', 'brief', 'settings']
    : hasData
      ? ['overview', 'demand', 'topics', 'volume', 'trends', 'ideas', 'brief', 'settings']
      : ['volume', 'trends', 'ideas', 'brief', 'settings'];
  const fallback: Tab = ext ? (hasSeeds || m.demand ? 'volume' : 'setup') : hasData ? 'overview' : 'ideas';
  const cur: Tab = tab && available.includes(tab) ? tab : fallback;
  const canFetch = !ext && m.canRun && !!m.server?.gscSiteUrl;
  const src = activeDemandSource(m.integrations);
  const runFromSetup = () => {
    setTab('volume');
    void m.runDemand({});
  };

  const refreshBtn = (label: string, primary = false) =>
    canFetch ? (
      <button type="button" onClick={m.refreshGsc} disabled={m.refreshing} className={primary ? btnPrimary : btnGhost} title="Fetch 16 months of Search Console totals and query tables (no credits)">
        {m.refreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
        {m.refreshing ? 'Fetching from Search Console...' : label}
      </button>
    ) : null;

  if (m.loading && !m.server)
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-xs flex items-center justify-center gap-2 text-sm text-slate-500" role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading market analysis...
      </div>
    );

  if (m.loadError && !m.server)
    return (
      <div className="space-y-4">
        <Note tone="error">{m.loadError}</Note>
        <button type="button" onClick={m.reload} className={btnGhost}>
          <RefreshCw className="w-3.5 h-3.5" /> Try again
        </button>
      </div>
    );

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-heading text-lg font-bold text-slate-900 tracking-tight">Market analysis</h1>
            {ext ? (
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Demand, seasonality and topics for {website.domain}, from seed keywords and free integrations. Every figure names its source: measured, third party, estimated or AI.
              </p>
            ) : (
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                Demand, seasonality and topic opportunities for {website.name}, measured from Search Console, with search volumes and Google Trends from the integrations. Third-party and AI numbers are labelled and kept apart.
              </p>
            )}
          </div>
          {hasData && <div className="flex items-center gap-2 flex-wrap">{refreshBtn(d!.source === 'gsc_api' ? 'Refresh' : 'Fetch 16 months')}</div>}
        </div>
        {ext && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <SourceBadge kind={src === 'wikipedia' ? 'measured' : 'third_party'} text={`Demand: ${demandLabel(src)}`} />
            <span>
              Country {(m.settings?.country || 'us').toUpperCase()}, language {m.settings?.language || 'en'}
            </span>
            <span className="text-slate-500">Click change split (demand vs performance) and brand share need Search Console, so they are only shown for your projects.</span>
          </div>
        )}
        {hasData && d && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
            <SourceBadge kind="measured" text={d.source === 'gsc_api' ? 'Search Console API' : 'Synced Search Console rows'} />
            <span>
              {fmtRange(d.startDate, d.endDate)} ({fmtN(a?.historyDays ?? 0)} days)
            </span>
            {d.fetchedAt && <span>fetched {fmtDate(d.fetchedAt)}</span>}
            {d.siteUrl && <span className="font-mono text-slate-500 truncate max-w-[220px]">{d.siteUrl}</span>}
            {a && a.historyDays < 395 && <span className="text-amber-700">short history: year over year and seasonality are limited</span>}
          </div>
        )}
        {!ext && m.refreshError && <Note tone="error">{m.refreshError}</Note>}
        {!ext && m.brandTermsChanged && <Note tone="warn">The project's brand terms changed since the last fetch. Refresh to split brand and non-brand with the new terms.</Note>}
        {hasData && d?.errors && d.errors.length > 0 && <Note tone="warn">Some Search Console requests failed: {d.errors.join('; ')}</Note>}
        {!ext && m.dataError && !d && <Note tone="warn">{m.dataError}</Note>}
        {hasData && !m.server?.gscSiteUrl && d?.source === 'local' && <Note>Search Console is not linked on the server for this project, so only the rows synced into the browser are used.</Note>}
        <CapsuleTabs
          ariaLabel="Market analysis sections"
          value={cur}
          onChange={setTab}
          tabs={
            ext
              ? [
                  { id: 'setup' as Tab, label: 'Seeds', icon: Sprout, count: (m.server?.target?.keywords || []).length || undefined },
                  { id: 'volume' as Tab, label: 'Search volume', icon: Search, count: m.demand?.keywords.length || undefined },
                  { id: 'trends' as Tab, label: 'Google Trends', icon: LineChart },
                  { id: 'ktopics' as Tab, label: 'Topics', icon: Layers },
                  { id: 'ideas' as Tab, label: 'Ideas', title: 'Questions and keyword ideas', icon: Lightbulb, count: m.ideas.length || undefined },
                  { id: 'brief' as Tab, label: 'AI brief', icon: Bot },
                  { id: 'settings' as Tab, label: 'Settings', icon: Settings2 }
                ]
              : [
            ...(hasData
              ? [
                  { id: 'overview' as Tab, label: 'Overview', icon: Activity },
                  { id: 'demand' as Tab, label: 'Seasonality', title: 'Trends and seasonality', icon: TrendingUp },
                  { id: 'topics' as Tab, label: 'Topics', icon: Layers, count: a ? a.topics.filter(t => !t.isBrand && !t.isOther).length : undefined }
                ]
              : []),
            { id: 'volume' as Tab, label: 'Search volume', icon: Search, count: m.demand?.keywords.length || undefined },
            { id: 'trends' as Tab, label: 'Google Trends', icon: LineChart },
            { id: 'ideas' as Tab, label: 'Ideas', title: 'Questions and keyword ideas', icon: Lightbulb, count: m.ideas.length || undefined },
            { id: 'brief' as Tab, label: 'AI brief', icon: Bot },
            { id: 'settings' as Tab, label: 'Settings', icon: Settings2 }
          ]}
        />
      </div>

      {!ext && !hasData && (cur === 'ideas' || cur === 'brief') && (
        <Empty
          icon={Globe2}
          title="No Search Console data yet"
          actions={
            <>
              {refreshBtn('Fetch 16 months from Search Console', true)}
            </>
          }
        >
          <p>Market analysis measures demand from Search Console: trends, year over year, seasonality and topics. {m.server?.gscSiteUrl ? 'Fetch the data to start (no credits are used).' : 'Link Search Console for this project in API Connection first, then fetch here.'}</p>
          {!m.canRun && <p>Ask someone who can run syncs to fetch it.</p>}
          <p>You can still expand questions and keywords from seed terms below, and size demand in Search volume and Google Trends.</p>
        </Empty>
      )}

      {hasData && !a && (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 shadow-xs flex items-center justify-center gap-2 text-sm text-slate-500" role="status">
          <Loader2 className="w-4 h-4 animate-spin" /> Analysing {fmtN(d!.windows.cur?.rows.length || 0)} queries...
        </div>
      )}

      <div className={m.computing && a ? 'opacity-60 transition-opacity' : ''}>
        {a && cur === 'overview' && <OverviewTab m={m} />}
        {a && cur === 'demand' && <DemandTab m={m} />}
        {a && cur === 'topics' && <TopicsTab m={m} />}
        {cur === 'setup' && m.server && <SeedSetup m={m} onRun={runFromSetup} />}
        {cur === 'volume' && m.server && <VolumeTab m={m} onEditSeeds={ext ? () => setTab('setup') : undefined} />}
        {cur === 'trends' && m.server && <TrendsTab m={m} />}
        {cur === 'ktopics' && m.server && <KeywordTopicsTab m={m} onOpenVolume={() => setTab('volume')} />}
        {cur === 'ideas' && m.server && (hasData ? !!a : true) && <IdeasTab m={m} onOpenSettings={() => setTab('settings')} />}
        {cur === 'brief' && m.server && <BriefTab m={m} />}
        {cur === 'settings' && m.server && <SettingsTab m={m} />}
      </div>
      {!ext && a && a.warnings.length > 0 && ['overview', 'demand', 'topics'].includes(cur) && (
        <div className="space-y-2">
          {a.warnings.map(w => (
            <Note key={w} tone="warn">
              {w}
            </Note>
          ))}
        </div>
      )}
      {ext ? (
        <p className="text-xs text-slate-500 flex items-start gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 mt-0.5 shrink-0" /> Google Ads volumes are rounded ranges, Bing counts Bing searches only, Wikipedia pageviews are an interest proxy and Google Trends is relative (0 to 100). Research websites are never refreshed on a schedule.
        </p>
      ) : (
        <p className="text-xs text-slate-500 flex items-start gap-1.5">
          <BarChart3 className="w-3.5 h-3.5 mt-0.5 shrink-0" /> Search Console keeps 16 months, hides anonymised queries from query rows, counts AI Mode inside web search and changed how impressions are counted in Sept 2025 (num=100).
        </p>
      )}
    </div>
  );
};
