import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  TrendingUp,
  TrendingDown,
  Users,
  Search,
  KeyRound,
  AlertTriangle,
  Radio,
  Globe,
  Plus,
  Layers,
  ArrowRight
} from 'lucide-react';
import { Website, DecliningPageItem } from '../types';
import { storage } from '../services/storage';
import { canCompareDeclines, computeDecliningPages, historyNote, projectDeclineOptions } from '../services/decliningPagesEngine';
import { rankMove } from '../services/rankTracker';
import { ensureSitemap, scopeVersion, subscribeScope } from '../services/pageClassify';
import { recordSummary, refreshSummaries, storedPeriod } from '../services/projectSummaries';

/** A portfolio cell whose project is still being summarized (or could not be). */
const pending = (failed: boolean) =>
  failed ? <span className="text-[12px] text-slate-400" title="This project's data could not be loaded">n/a</span> : <span className="text-[12px] text-slate-400" aria-label="Working out" title="Working out this project's numbers">...</span>;
import { getEffectiveTimezone } from '../data/geoConstants';
import { fmt, signedPct, StackCell, th, td } from './ui/metrics';
import { can } from '../services/permissions';
import { gaTotals, gscTotals, lastDataDate } from '../services/siteTotals';
import { useCompare } from '../services/comparePeriod';
import { PeriodBar } from './ui/PeriodBar';
import { seoChannelLabel } from '../services/channels';
const pctChange = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);
const compact = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'K' : String(n));

interface DashboardViewProps {
  website: Website;
  websites?: Website[];
  onSelectWebsite?: (id: string) => void;
  onNavigateToDeclining: () => void;
  onNavigateToKeywords: () => void;
  onNavigateToActivities: () => void;
  onNavigateToReports: () => void;
  onNavigateToInsights: () => void;
  onNavigateToWebsites?: () => void;
  onOpenPageDetail: (item: DecliningPageItem) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  website,
  websites = [],
  onSelectWebsite,
  onNavigateToDeclining,
  onNavigateToKeywords,
  onNavigateToActivities,
  onNavigateToReports,
  onNavigateToInsights,
  onNavigateToWebsites,
  onOpenPageDetail
}) => {
  const globalSettings = storage.getGlobalSettings();
  const allWebsites = websites.length > 0 ? websites : storage.getWebsites();

  // Comparison period: last full month vs the month before unless the user picked another one (kept per browser).
  const lastData = website ? lastDataDate(website.id) : { ga: '', gsc: '' };
  const latest = [lastData.ga, lastData.gsc].filter(Boolean).sort().pop() || '';
  const { cmp, setCmp, period } = useCompare(latest);

  // Which pages count depends on the sitemap: same scope as Declining Pages.
  useSyncExternalStore(subscribeScope, scopeVersion, scopeVersion);
  useEffect(() => ensureSitemap(website?.id || ''), [website?.id]);

  // Only the open project's data is in the browser. Other projects show their kept summaries (see
  // projectSummaries.ts); outdated ones are worked out again in the background, one project at a time.
  const [versions, setVersions] = useState<Record<string, string> | null>(null);
  const [sumTick, setSumTick] = useState(0);
  const recorded = useRef('');
  const [failed, setFailed] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let stop = false;
    storage.fetchSiteVersions().then(v => !stop && setVersions(v), () => !stop && setVersions({}));
    return () => {
      stop = true;
    };
  }, []);
  const otherIds = allWebsites.map(w => w.id).filter(id => id !== website?.id);
  const periodSig = `${period.from}|${period.to}|${period.prevFrom}|${period.prevTo}`;
  useEffect(() => {
    if (!versions) return;
    const todo = otherIds.filter(id => !storedPeriod(id, period, versions));
    if (!todo.length) return;
    return refreshSummaries(todo, period, (id, ok) => {
      if (!ok) setFailed(f => ({ ...f, [id]: true }));
      setSumTick(t => t + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versions, periodSig, otherIds.join('|')]);

  if (!website) {
    return (
      <div className="p-8 text-center bg-white border border-slate-200 rounded-3xl max-w-xl mx-auto my-12 shadow-sm space-y-4">
        <div className="w-14 h-14 bg-blue-100 text-blue-600 rounded-2xl flex items-center justify-center mx-auto shadow-xs">
          <Globe className="w-7 h-7" />
        </div>
        <h2 className="text-lg font-bold text-slate-900">Welcome to Sitelift Dashboard</h2>
        <p className="text-xs text-slate-600 max-w-md mx-auto">
          {can('projects')
            ? 'Your self-hosted instance is active. Connect your first website domain to begin tracking keyword rankings, detecting traffic drops, and planning SEO actions.'
            : 'No projects are available to you yet. Ask an administrator to add a project or give you access to one.'}
        </p>
        {can('projects') && (
        <div className="pt-2">
          <button
            onClick={onNavigateToWebsites}
            className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-xl shadow-xs transition"
          >
            Add Your First Website &rarr;
          </button>
        </div>
        )}
      </div>
    );
  }

  const gaConnections = storage.getGaConnections();
  const gscConnections = storage.getGscConnections();

  const keywords = storage.getKeywords(website.id);
  const gaConn = gaConnections[website.id];
  const gscConn = gscConnections[website.id];

  const declineSummary = computeDecliningPages(website.id, projectDeclineOptions(website.id, period)).summary;
  const history = historyNote(website.id, period);
  const declineCount = canCompareDeclines(website.id, period) ? declineSummary.totalDecliningPages : null;

  // Totals for the open project over the chosen period (organic sessions only; exact Google totals once synced).
  const gaCur = gaTotals(website.id, period.from, period.to);
  const gaPrev = gaTotals(website.id, period.prevFrom, period.prevTo);
  const scCur = gscTotals(website.id, period.from, period.to);
  const scPrev = gscTotals(website.id, period.prevFrom, period.prevTo);
  const totalSessions = gaCur.sessions;
  const sessionsChange = gaCur.has && gaPrev.complete ? pctChange(totalSessions, gaPrev.sessions) : null;
  const totalClicks = scCur.clicks;
  const clicksChange = scCur.has && scPrev.complete ? pctChange(totalClicks, scPrev.clicks) : null;
  const totalImpressions = scCur.impressions;
  const seoLabel = seoChannelLabel(globalSettings.seoChannels);
  /** Why a total has no change next to it. */
  const noChange = (cur: boolean, prev: { has: boolean }) =>
    !cur ? (cmp.preset === 'mtd' ? 'No data yet this month' : `No data for ${period.label}`) : prev.has ? `Data for ${period.prevLabel} is not complete` : `No data for ${period.prevLabel} to compare`;
  const hasGa = !!gaConn?.propertyId;
  const hasGsc = !!gscConn?.siteUrl;
  const syncLabel = hasGa && hasGsc ? 'GA4 & Search Console linked' : hasGa ? 'GA4 linked · Search Console not linked' : hasGsc ? 'Search Console linked · GA4 not linked' : 'Google not linked yet';
  const avgCtr = totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(1) : null;

  const top3Keywords = keywords.filter(k => k.currentRank && k.currentRank <= 3);
  const top10Keywords = keywords.filter(k => k.currentRank && k.currentRank <= 10);
  const rankGains = keywords.filter(k => rankMove(k) === 'improved');
  const rankDrops = keywords.filter(k => rankMove(k) === 'declined');

  const lostText = [
    declineSummary.totalTrafficLoss > 0 && `${fmt(declineSummary.totalTrafficLoss)} organic sessions`,
    declineSummary.totalClickLoss > 0 && `${fmt(declineSummary.totalClickLoss)} search clicks`
  ].filter(Boolean).join(' and ');

  // The open project's numbers, kept so the other users' overview does not have to download this project.
  const ownNumbers = {
    sessions: gaCur.has ? totalSessions : null,
    sessionsPrev: gaPrev.complete ? gaPrev.sessions : null,
    clicks: scCur.has ? totalClicks : null,
    clicksPrev: scPrev.complete ? scPrev.clicks : null,
    declining: declineCount,
    loss: declineSummary ? declineSummary.totalTrafficLoss : null
  };
  const ownSig = `${website.id}|${periodSig}|${JSON.stringify(ownNumbers)}`;
  if (recorded.current !== ownSig) {
    recorded.current = ownSig;
    const id = website.id;
    const p = period;
    setTimeout(() => recordSummary(id, p, ownNumbers), 0); // after this render (saving updates other components)
  }

  // Compute summary metrics across all projects for the portfolio overview
  void sumTick;
  const allProjectsSummary = allWebsites.map(site => {
    const siteKeywords = storage.getKeywords(site.id);
    const n = site.id === website.id ? ownNumbers : storedPeriod(site.id, period, versions);
    const unknown = !n && !!failed[site.id];
    const siteTop3 = siteKeywords.filter(k => k.currentRank && k.currentRank <= 3).length;
    const siteTop10 = siteKeywords.filter(k => k.currentRank && k.currentRank <= 10).length;

    const effTz = getEffectiveTimezone(site.timezone, globalSettings.timezone);

    return {
      site,
      known: !!n,
      unknown,
      sessions: n ? n.sessions : null,
      sessionsChange: n && n.sessions !== null && n.sessionsPrev !== null ? pctChange(n.sessions, n.sessionsPrev) : null,
      clicks: n ? n.clicks : null,
      clicksChange: n && n.clicks !== null && n.clicksPrev !== null ? pctChange(n.clicks, n.clicksPrev) : null,
      totalKeywords: siteKeywords.length,
      top3: siteTop3,
      top10: siteTop10,
      decliningCount: n ? n.declining : null,
      trafficLoss: n ? n.loss : null,
      effectiveTimezone: effTz,
      gaStatus: gaConnections[site.id]?.propertyId ? gaConnections[site.id]?.status || 'connected' : 'disconnected',
      gscStatus: gscConnections[site.id]?.siteUrl ? gscConnections[site.id]?.status || 'connected' : 'disconnected'
    };
  });

  return (
    <div className="space-y-6">
      
      {/* Active Project Highlight & Controls (Top) */}
      <div className="p-5 bg-white border border-slate-200 rounded-2xl shadow-sm space-y-4">
        <div className="flex items-center gap-3.5 w-full">
          <div className="w-11 h-11 rounded-xl bg-blue-600 flex items-center justify-center text-white font-bold text-lg shadow-sm shrink-0">
            {website.name.charAt(0)}
          </div>
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-bold text-slate-900 tracking-tight">{website.name}</h1>
              {website.status && website.status !== 'active' && (
                <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] px-2 py-0.5 rounded-full font-semibold uppercase bg-amber-100 text-amber-800 border border-amber-300">
                  {website.status}
                </span>
              )}
              <span className="text-[12px] text-slate-500 font-mono">
                ({website.domain})
              </span>
            </div>
            <div className="text-xs text-slate-500 flex items-center gap-2 flex-wrap font-medium">
              <span>Timezone: <strong className="text-slate-700">{getEffectiveTimezone(website.timezone, globalSettings.timezone)}</strong></span>
              <span className="hidden sm:inline text-slate-300">•</span>
              <span className={`font-semibold flex items-center gap-1 ${hasGa && hasGsc ? 'text-emerald-700' : hasGa || hasGsc ? 'text-amber-700' : 'text-slate-500'}`}>
                <span className={`w-2 h-2 rounded-full inline-block ${hasGa && hasGsc ? 'bg-emerald-500' : hasGa || hasGsc ? 'bg-amber-500' : 'bg-slate-400'}`}></span> {syncLabel}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 text-xs flex-wrap pt-3 border-t border-slate-100">
          <button
            onClick={onNavigateToKeywords}
            className="px-3.5 py-2 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-xl text-amber-900 font-bold transition shadow-xs"
          >
            Keywords ({keywords.length})
          </button>
          <button
            onClick={onNavigateToDeclining}
            className="px-3.5 py-2 bg-rose-50 hover:bg-rose-100 border border-rose-300 rounded-xl text-rose-900 font-bold transition shadow-xs"
          >
            Declining ({declineCount ?? 'n/a'})
          </button>
          <button
            onClick={onNavigateToActivities}
            className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-xl text-blue-900 font-bold transition shadow-xs"
          >
            Activity Planner
          </button>
        </div>
      </div>

      {/* Comparison period (shared by every screen) */}
      <PeriodBar cmp={cmp} setCmp={setCmp} period={period} latest={latest} />

      {/* Primary Multi-Color KPI Stats Grid (At Top) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        
        {/* GA4 Sessions (Blue Theme) */}
        <div className="p-5 bg-blue-50/60 border border-blue-200 hover:border-blue-300 rounded-2xl shadow-xs transition-all relative overflow-hidden">
          <div className="flex items-center justify-between text-blue-800 text-xs font-bold uppercase tracking-wider">
            <span title={`GA4 sessions from ${seoLabel}. Change the channels in Settings.`}>Organic Sessions</span>
            <div className="p-2 bg-blue-100 text-blue-700 rounded-xl">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-slate-900 mt-2">{gaCur.has ? totalSessions.toLocaleString() : 'n/a'}</div>
          <div className="text-[11px] text-slate-500 font-semibold truncate" title={seoLabel}>{period.label} · {seoLabel}</div>
          <div className={`text-xs font-bold mt-1.5 flex items-center gap-1 ${sessionsChange === null ? 'text-slate-500' : sessionsChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {sessionsChange === null ? (
              <span>{hasGa || gaCur.has ? noChange(gaCur.has, gaPrev) : 'Link GA4 to see sessions'}</span>
            ) : (
              <>
                {sessionsChange >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                <span>{signedPct(sessionsChange)} vs {period.prevLabel}</span>
              </>
            )}
          </div>
        </div>

        {/* Organic Clicks (Purple Theme) */}
        <div className="p-5 bg-purple-50/60 border border-purple-200 hover:border-purple-300 rounded-2xl shadow-xs transition-all relative overflow-hidden">
          <div className="flex items-center justify-between text-purple-800 text-xs font-bold uppercase tracking-wider">
            <span title="Search Console web search clicks">Organic Clicks</span>
            <div className="p-2 bg-purple-100 text-purple-700 rounded-xl">
              <Search className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-slate-900 mt-2">{scCur.has ? totalClicks.toLocaleString() : 'n/a'}</div>
          <div className="text-[11px] text-slate-500 font-semibold">{period.label} · Google Search</div>
          {!scCur.has ? (
            <div className="text-xs font-bold mt-1.5 text-slate-500">{hasGsc ? noChange(false, scPrev) : 'Link Search Console to see clicks'}</div>
          ) : (
          <div className="text-xs text-slate-700 mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap font-semibold">
            <span className="whitespace-nowrap">CTR: <strong className="text-purple-800 font-bold">{avgCtr !== null ? `${avgCtr}%` : 'n/a'}</strong></span>
            <span className="whitespace-nowrap">Impr: <strong className="text-slate-900 font-bold">{compact(totalImpressions)}</strong></span>
            {clicksChange !== null ? (
              <span className={`whitespace-nowrap ${clicksChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`} title={`Clicks compared with ${period.prevLabel}`}>{signedPct(clicksChange)} vs {period.prevLabel}</span>
            ) : (
              <span className="text-slate-500">{noChange(true, scPrev)}</span>
            )}
          </div>
          )}
        </div>

        {/* Tracked Keywords in Top 3 / Top 10 (Amber Theme) */}
        <div
          onClick={onNavigateToKeywords}
          role="button"
          tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNavigateToKeywords(); } }}
          className="p-5 bg-amber-50/60 border border-amber-200 hover:border-amber-400 rounded-2xl shadow-xs cursor-pointer transition-all hover:bg-amber-50"
        >
          <div className="flex items-center justify-between text-amber-900 text-xs font-bold uppercase tracking-wider">
            <span>Keyword Rankings</span>
            <div className="p-2 bg-amber-100 text-amber-800 rounded-xl">
              <KeyRound className="w-4 h-4" />
            </div>
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-3xl font-extrabold text-slate-900">{top3Keywords.length}</span>
            <span className="text-xs text-amber-800 font-bold whitespace-nowrap">in Top 3</span>
            <span className="text-xs text-slate-600 font-semibold whitespace-nowrap">({top10Keywords.length} in Top 10)</span>
          </div>
          {keywords.length === 0 ? (
            <div className="text-xs font-bold mt-1.5 text-slate-500">No keywords tracked yet</div>
          ) : (
          <div className="text-xs text-slate-700 mt-1.5 flex items-center gap-2">
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-emerald-800 font-bold bg-emerald-100/90 border border-emerald-200 px-2 py-0.5 rounded-md">{rankGains.length > 0 ? '+' : ''}{rankGains.length} {rankGains.length === 1 ? 'gain' : 'gains'}</span>
            <span className="inline-flex items-center whitespace-nowrap shrink-0 text-rose-800 font-bold bg-rose-100/90 border border-rose-200 px-2 py-0.5 rounded-md">{rankDrops.length} {rankDrops.length === 1 ? 'drop' : 'drops'}</span>
          </div>
          )}
        </div>

        {/* Declining Pages Alert Box (Rose / Red Theme) */}
        <div
          onClick={onNavigateToDeclining}
          role="button"
          tabIndex={0}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onNavigateToDeclining(); } }}
          className="p-5 bg-rose-50/70 border border-rose-200 hover:border-rose-300 rounded-2xl shadow-xs cursor-pointer transition-all hover:bg-rose-100/60"
        >
          <div className="flex items-center justify-between flex-wrap gap-x-2 gap-y-1 text-rose-900 text-xs font-bold uppercase tracking-wider">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-rose-600" />
              Declining Pages
            </span>
            {declineSummary.criticalCount > 0 && (
              <span className="inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full bg-rose-200/90 text-rose-950 text-[11px] font-bold border border-rose-300">
                {declineSummary.criticalCount} Critical
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="text-3xl font-extrabold text-slate-900">{(gaCur.has || scCur.has) && declineCount !== null ? declineCount : 'n/a'}</span>
            <span className="text-xs text-rose-800 font-bold">{declineSummary.totalDecliningPages === 1 ? 'page losing traffic' : 'pages losing traffic'}</span>
          </div>
          <div className="text-xs text-rose-800 mt-1 font-bold">
            {lostText ? `${lostText} lost, ${period.label} vs ${period.prevLabel}` : declineSummary.totalDecliningPages || history ? '' : !gaCur.has && !scCur.has ? noChange(false, gaPrev) : 'No traffic losses detected'}
          </div>
          {history && <div className="text-[11px] text-slate-600 mt-1" data-testid="dash-history">{history}</div>}
        </div>

      </div>

      {/* Portfolio Overview & All Projects Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm space-y-0">
        <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
            <Globe className="w-4 h-4 text-blue-600" />
            All Tracked Projects ({allWebsites.length})
          </div>
          {onNavigateToWebsites && can('projects') && (
            <button
              onClick={onNavigateToWebsites}
              className="flex items-center gap-1 whitespace-nowrap shrink-0 px-3 py-1 bg-blue-600 hover:bg-blue-700 rounded-lg text-xs font-semibold text-white transition shadow-xs"
            >
              <Plus className="w-3 h-3" />
              <span>Add / Manage Projects</span>
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className={th}>Project</th>
                <th className={th + ' text-right'} title={`Organic sessions, ${period.label} (change vs ${period.prevLabel})`}><span className="hidden sm:inline">Organic sessions</span><span className="sm:hidden">Sessions</span></th>
                <th className={th + ' text-right hidden sm:table-cell'} title={`Search Console clicks, ${period.label} (change vs ${period.prevLabel})`}>Clicks</th>
                <th className={th + ' text-right hidden md:table-cell'}>Keywords</th>
                <th className={th + ' text-right'}>Declining</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {allProjectsSummary.map(item => {
                const isCurrent = item.site.id === website.id;
                const dot = (on: boolean, label: string) => (
                  <span className={`inline-flex items-center gap-1 ${on ? 'text-emerald-700' : 'text-slate-400'}`} title={`${label} ${on ? 'linked' : 'not linked'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${on ? 'bg-emerald-500' : 'bg-slate-300'}`} />{label}
                  </span>
                );
                return (
                  <tr
                    key={item.site.id}
                    onClick={() => !isCurrent && onSelectWebsite && onSelectWebsite(item.site.id)}
                    className={`transition-colors ${isCurrent ? 'bg-blue-50/60' : 'hover:bg-slate-50 cursor-pointer'}`}
                    title={isCurrent ? 'Current project' : 'Switch to this project'}
                  >
                    <td className={td + ' max-w-0 w-full'}>
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`hidden sm:flex w-8 h-8 shrink-0 rounded-lg items-center justify-center font-bold text-sm ${isCurrent ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'}`}>
                          {item.site.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 break-words sm:truncate">{item.site.name}{isCurrent && <span className="ml-1.5 text-[11px] text-blue-700 font-bold whitespace-nowrap">● current</span>}</div>
                          <div className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 text-[11px] mt-0.5 min-w-0">
                            <span className="text-slate-500 font-mono max-w-full truncate">{item.site.domain}</span>
                            <span className="inline-flex items-center gap-2 shrink-0">{dot(item.gaStatus === 'connected', 'GA4')}{dot(item.gscStatus === 'connected', 'GSC')}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={td}><StackCell main={item.known ? fmt(item.sessions) : pending(item.unknown)} sub={item.sessionsChange !== null ? signedPct(item.sessionsChange) : undefined} /></td>
                    <td className={td + ' hidden sm:table-cell'}><StackCell main={item.known ? fmt(item.clicks) : pending(item.unknown)} sub={item.clicksChange !== null ? signedPct(item.clicksChange) : undefined} /></td>
                    <td className={td + ' hidden md:table-cell'}><StackCell main={fmt(item.totalKeywords)} sub={item.totalKeywords ? `${item.top3} in top 3` : undefined} /></td>
                    <td className={td + ' text-right whitespace-nowrap'}>
                      {!item.known ? (
                        pending(item.unknown)
                      ) : item.decliningCount === null || (item.sessions === null && item.clicks === null) ? (
                        <span className="font-mono text-slate-500">n/a</span>
                      ) : item.decliningCount > 0 ? (
                        <span className="whitespace-nowrap shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 text-rose-800 border border-rose-200 text-[12px] font-bold">
                          <AlertTriangle className="w-3 h-3 text-rose-600" />{item.decliningCount}
                        </span>
                      ) : (
                        <span className="text-[12px] text-emerald-700 font-semibold">None</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

    </div>
  );
};
