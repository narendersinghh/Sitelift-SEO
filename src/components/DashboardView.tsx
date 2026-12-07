import React, { useEffect, useMemo, useState } from 'react';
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
import { computeDecliningPages, peekDecliningPages } from '../services/decliningPagesEngine';
import { getEffectiveTimezone } from '../data/geoConstants';
import { fmt, signed, StackCell, th, td } from './ui/metrics';
import { can } from '../services/permissions';
import { gaTotals, gscTotals, lastDataDate } from '../services/siteTotals';
import { COMPARE_PRESETS, CompareSetting, declineOptions, loadCompare, resolvePeriod, saveCompare } from '../services/comparePeriod';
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
  const [cmp, setCmpState] = useState<CompareSetting>(loadCompare);
  const setCmp = (v: CompareSetting) => { setCmpState(v); saveCompare(v); };
  const lastData = website ? lastDataDate(website.id) : { ga: '', gsc: '' };
  const latest = [lastData.ga, lastData.gsc].filter(Boolean).sort().pop() || '';
  const period = resolvePeriod(cmp, latest);
  const dOpts = declineOptions(period);
  const dKey = JSON.stringify(dOpts);

  // computeDecliningPages is expensive (all GA4 + GSC rows per site), so compute it once per site and
  // only again when the site list or the stored metrics change. The stored arrays are replaced or grown
  // on every sync, so their identity + length act as the data revision.
  const allPageMetricsRef = storage.getPageMetrics();
  const allGscMetricsRef = storage.getGscMetrics();
  const declineSiteIds = Array.from(new Set([...(website ? [website.id] : []), ...allWebsites.map(w => w.id)])).join('|');
  // The open project is worked out now; the other projects (portfolio table) right after the screen is shown,
  // one per idle slot, so the dashboard appears without waiting for every project. Results are cached.
  const [declineTick, setDeclineTick] = useState(0);
  const declineBySite = useMemo(() => {
    const map: Record<string, ReturnType<typeof computeDecliningPages>['summary'] | undefined> = {};
    declineSiteIds
      .split('|')
      .filter(Boolean)
      .forEach(id => {
        map[id] = id === website?.id ? computeDecliningPages(id, dOpts).summary : peekDecliningPages(id, dOpts)?.summary;
      });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [declineSiteIds, website?.id, declineTick, dKey, allPageMetricsRef, allPageMetricsRef.length, allGscMetricsRef, allGscMetricsRef.length]);
  useEffect(() => {
    const todo = declineSiteIds.split('|').filter(id => id && !declineBySite[id]);
    if (!todo.length) return;
    let stop = false;
    const idle = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 16));
    const next = () => {
      if (stop) return;
      const id = todo.shift();
      if (!id) return setDeclineTick(t => t + 1);
      computeDecliningPages(id, dOpts);
      idle(next);
    };
    idle(next);
    return () => {
      stop = true;
    };
  }, [declineBySite, declineSiteIds]);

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

  const declineSummary = declineBySite[website.id] || computeDecliningPages(website.id, dOpts).summary;

  // Totals for the open project over the chosen period (organic sessions only; exact Google totals once synced).
  const gaCur = gaTotals(website.id, period.from, period.to);
  const gaPrev = gaTotals(website.id, period.prevFrom, period.prevTo);
  const scCur = gscTotals(website.id, period.from, period.to);
  const scPrev = gscTotals(website.id, period.prevFrom, period.prevTo);
  const totalSessions = gaCur.sessions;
  const sessionsChange = gaPrev.has ? pctChange(totalSessions, gaPrev.sessions) : null;
  const totalClicks = scCur.clicks;
  const clicksChange = scPrev.has ? pctChange(totalClicks, scPrev.clicks) : null;
  const totalImpressions = scCur.impressions;
  const seoLabel = seoChannelLabel(globalSettings.seoChannels);
  // The period runs past the latest synced day (Google lags 2 to 3 days, or the last sync is older).
  const partial = !!latest && latest < period.to && period.from <= latest;
  const hasGa = !!gaConn?.propertyId;
  const hasGsc = !!gscConn?.siteUrl;
  const syncLabel = hasGa && hasGsc ? 'GA4 & Search Console linked' : hasGa ? 'GA4 linked · Search Console not linked' : hasGsc ? 'Search Console linked · GA4 not linked' : 'Google not linked yet';
  const avgCtr = totalImpressions > 0 ? ((totalClicks / totalImpressions) * 100).toFixed(1) : null;

  const top3Keywords = keywords.filter(k => k.currentRank && k.currentRank <= 3);
  const top10Keywords = keywords.filter(k => k.currentRank && k.currentRank <= 10);
  const rankGains = keywords.filter(k => k.currentRank && k.previousRank && k.currentRank < k.previousRank);
  const rankDrops = keywords.filter(k => k.currentRank && k.previousRank && k.currentRank > k.previousRank);

  // Compute summary metrics across all projects for the portfolio overview
  const allProjectsSummary = allWebsites.map(site => {
    const siteKeywords = storage.getKeywords(site.id);
    const siteSummary = declineBySite[site.id];
    const sGa = gaTotals(site.id, period.from, period.to);
    const sGaPrev = gaTotals(site.id, period.prevFrom, period.prevTo);
    const sSc = gscTotals(site.id, period.from, period.to);
    const sScPrev = gscTotals(site.id, period.prevFrom, period.prevTo);
    const siteTop3 = siteKeywords.filter(k => k.currentRank && k.currentRank <= 3).length;
    const siteTop10 = siteKeywords.filter(k => k.currentRank && k.currentRank <= 10).length;

    const effTz = getEffectiveTimezone(site.timezone, globalSettings.timezone);

    return {
      site,
      sessions: sGa.sessions,
      sessionsChange: sGaPrev.has ? pctChange(sGa.sessions, sGaPrev.sessions) : null,
      clicks: sSc.clicks,
      clicksChange: sScPrev.has ? pctChange(sSc.clicks, sScPrev.clicks) : null,
      totalKeywords: siteKeywords.length,
      top3: siteTop3,
      top10: siteTop10,
      decliningCount: siteSummary ? siteSummary.totalDecliningPages : null,
      trafficLoss: siteSummary ? siteSummary.totalTrafficLoss : null,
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
              <span className="text-slate-300">•</span>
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
            Declining ({declineSummary.totalDecliningPages})
          </button>
          <button
            onClick={onNavigateToActivities}
            className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-300 rounded-xl text-blue-900 font-bold transition shadow-xs"
          >
            Activity Planner
          </button>
        </div>
      </div>

      {/* Comparison period */}
      <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-xs flex items-center gap-x-3 gap-y-2 flex-wrap text-xs">
        <label htmlFor="dash-compare" className="font-bold text-slate-700">Compare</label>
        <select
          id="dash-compare"
          value={cmp.preset}
          onChange={e => setCmp({ ...cmp, preset: e.target.value as CompareSetting['preset'], from: cmp.from || period.from, to: cmp.to || period.to })}
          className="px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800 focus:outline-none focus:border-blue-500"
        >
          {COMPARE_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {cmp.preset === 'custom' && (
          <div className="flex items-center gap-2 flex-wrap">
            <input type="date" aria-label="Period start" value={cmp.from || period.from} max={cmp.to || undefined} onChange={e => e.target.value && setCmp({ ...cmp, from: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
            <span className="text-slate-500">to</span>
            <input type="date" aria-label="Period end" value={cmp.to || period.to} min={cmp.from || undefined} onChange={e => e.target.value && setCmp({ ...cmp, to: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
            <span className="font-bold text-slate-700 pl-1">vs</span>
            <select aria-label="Compare with" value={cmp.cmp || 'previous'} onChange={e => setCmp({ ...cmp, cmp: e.target.value as CompareSetting['cmp'], cmpFrom: cmp.cmpFrom || period.prevFrom, cmpTo: cmp.cmpTo || period.prevTo })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-semibold text-slate-800">
              <option value="previous">Previous period</option>
              <option value="yoy">Same period last year</option>
              <option value="custom">Custom dates</option>
            </select>
            {cmp.cmp === 'custom' && (
              <>
                <input type="date" aria-label="Comparison start" value={cmp.cmpFrom || period.prevFrom} onChange={e => e.target.value && setCmp({ ...cmp, cmpFrom: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
                <span className="text-slate-500">to</span>
                <input type="date" aria-label="Comparison end" value={cmp.cmpTo || period.prevTo} onChange={e => e.target.value && setCmp({ ...cmp, cmpTo: e.target.value })} className="px-2 py-1 bg-slate-50 border border-slate-300 rounded-lg font-mono text-[12px]" />
              </>
            )}
          </div>
        )}
        <span className="text-slate-600 font-semibold" data-testid="dash-period">
          <strong className="text-slate-900">{period.label}</strong> vs {period.prevLabel}
        </span>
        {partial && <span className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-0.5 whitespace-nowrap shrink-0">Data until {latest}</span>}
      </div>

      {/* Primary Multi-Color KPI Stats Grid (At Top) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        
        {/* GA4 Sessions (Blue Theme) */}
        <div className="p-5 bg-blue-50/60 border border-blue-200 hover:border-blue-300 rounded-2xl shadow-xs transition-all relative overflow-hidden">
          <div className="flex items-center justify-between text-blue-800 text-xs font-bold uppercase tracking-wider">
            <span title={`GA4 sessions from ${seoLabel}. Change the channels in Settings.`}>Organic Sessions</span>
            <div className="p-2 bg-blue-100 text-blue-700 rounded-xl">
              <Users className="w-4 h-4" />
            </div>
          </div>
          <div className="text-3xl font-extrabold text-slate-900 mt-2">{totalSessions.toLocaleString()}</div>
          <div className="text-[11px] text-slate-500 font-semibold truncate" title={seoLabel}>{period.label} · {seoLabel}</div>
          <div className={`text-xs font-bold mt-1.5 flex items-center gap-1 ${sessionsChange === null ? 'text-slate-500' : sessionsChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {sessionsChange === null ? (
              <span>{hasGa ? `No data for ${period.prevLabel} to compare` : 'Link GA4 to see sessions'}</span>
            ) : (
              <>
                {sessionsChange >= 0 ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                <span>{signed(sessionsChange,1,'%')} vs {period.prevLabel}</span>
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
          <div className="text-3xl font-extrabold text-slate-900 mt-2">{totalClicks.toLocaleString()}</div>
          <div className="text-[11px] text-slate-500 font-semibold">{period.label} · Google Search</div>
          {!hasGsc && totalImpressions === 0 ? (
            <div className="text-xs font-bold mt-1.5 text-slate-500">Link Search Console to see clicks</div>
          ) : (
          <div className="text-xs text-slate-700 mt-1.5 flex items-center gap-x-3 gap-y-1 flex-wrap font-semibold">
            <span className="whitespace-nowrap">CTR: <strong className="text-purple-800 font-bold">{avgCtr !== null ? `${avgCtr}%` : 'n/a'}</strong></span>
            <span className="whitespace-nowrap">Impr: <strong className="text-slate-900 font-bold">{compact(totalImpressions)}</strong></span>
            {clicksChange !== null && (
              <>
                <span className={`whitespace-nowrap ${clicksChange >= 0 ? 'text-emerald-700' : 'text-rose-700'}`} title={`Clicks compared with ${period.prevLabel}`}>{signed(clicksChange,1,'%')} vs prev.</span>
              </>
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
            <span className="text-xs text-amber-800 font-bold">in Top 3</span>
            <span className="text-xs text-slate-600 font-semibold">({top10Keywords.length} in Top 10)</span>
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
            <span className="text-3xl font-extrabold text-slate-900">{declineSummary.totalDecliningPages}</span>
            <span className="text-xs text-rose-800 font-bold">{declineSummary.totalDecliningPages === 1 ? 'page losing traffic' : 'pages losing traffic'}</span>
          </div>
          <div className="text-xs text-rose-800 mt-1 font-bold">
            {declineSummary.totalTrafficLoss > 0 ? `−${declineSummary.totalTrafficLoss.toLocaleString()} organic sessions lost, ${period.label} vs ${period.prevLabel}` : 'No traffic losses detected'}
          </div>
        </div>

      </div>

      {/* Portfolio Overview & All Projects Table */}
      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm space-y-0">
        <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
            <Globe className="w-4 h-4 text-blue-600" />
            All Tracked Projects ({allWebsites.length})
          </div>
          {onNavigateToWebsites && can('projects') && (
            <button
              onClick={onNavigateToWebsites}
              className="flex items-center gap-1 px-3 py-1 bg-blue-600 hover:bg-blue-700 rounded-lg text-xs font-semibold text-white transition shadow-xs"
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
                <th className={th + ' text-right'} title={`Organic sessions, ${period.label} (change vs ${period.prevLabel})`}>Organic sessions</th>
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
                        <div className={`w-8 h-8 shrink-0 rounded-lg flex items-center justify-center font-bold text-sm ${isCurrent ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-700'}`}>
                          {item.site.name.charAt(0)}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{item.site.name}{isCurrent && <span className="ml-1.5 text-[11px] text-blue-700 font-bold">● current</span>}</div>
                          <div className="flex items-center gap-2 text-[11px] mt-0.5 min-w-0">
                            <span className="text-slate-500 font-mono truncate">{item.site.domain}</span>
                            {dot(item.gaStatus === 'connected', 'GA4')}
                            {dot(item.gscStatus === 'connected', 'GSC')}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className={td}><StackCell main={fmt(item.sessions)} sub={item.sessionsChange !== null ? signed(item.sessionsChange, 1, '%') : undefined} /></td>
                    <td className={td + ' hidden sm:table-cell'}><StackCell main={fmt(item.clicks)} sub={item.clicksChange !== null ? signed(item.clicksChange, 1, '%') : undefined} /></td>
                    <td className={td + ' hidden md:table-cell'}><StackCell main={fmt(item.totalKeywords)} sub={item.totalKeywords ? `${item.top3} in top 3` : undefined} /></td>
                    <td className={td + ' text-right whitespace-nowrap'}>
                      {item.decliningCount === null ? (
                        <span className="text-[12px] text-slate-400" aria-label="Working out">...</span>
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
