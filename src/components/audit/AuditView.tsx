import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, ArrowLeftRight, ChevronDown, FileDown, Gauge, Globe, History, Link2, ListChecks, ListPlus, Network, Loader2, Play, Quote, RefreshCw, ScanSearch, Settings2, ShieldCheck, Table2 } from 'lucide-react';
import { Website } from '../../types';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditMode, AuditSummary } from '../../types/audit';
import { useAudit } from './useAudit';
import { Badge, Note, ScoreRing, ago, btnGhost, btnPrimary, card, fmtDate, fmtN, sevDot } from './ui';
import { OverviewTab } from './OverviewTab';
import { IssuesTab } from './IssuesTab';
import { PagesTab } from './PagesTab';
import { SpeedTab } from './SpeedTab';
import { IndexingTab } from './IndexingTab';
import { SettingsDialog } from './SettingsDialog';
import { PageDetailModal } from './PageDetailModal';
import { DomainTab } from './DomainTab';
import { DropdownMenu } from '../reports/reportUi';
import { LinksTab } from './LinksTab';
import { ContentTab } from './ContentTab';
import { RunsTab, runName, scopeName } from './RunsTab';
import { AuditAgainDialog } from './ScopeFields';
import { useShots } from './useShots';
import { RunProgress } from './RunProgress';
import { Devices, Spot } from './ArtImage';

const ReportDialog = React.lazy(() => import('./ReportDialog').then(m => ({ default: m.ReportDialog })));

export type AuditTab = 'overview' | 'issues' | 'pages' | 'links' | 'content' | 'runs' | 'speed' | 'indexing' | 'domain';

const heroBtn =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/25 text-white px-3.5 py-2.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white';
const heroMain =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#f5d708] text-slate-950 px-4 py-2.5 text-xs font-bold hover:bg-[#ffe52e] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0d1a]';

const verdict = (s: number) => (s >= 90 ? 'In very good shape' : s >= 70 ? 'Good, with points to improve' : s >= 50 ? 'Needs work' : 'Needs urgent attention');

/** One website's audit: score and key numbers on top, the findings in tabs, older audits and settings one click away. */
export const AuditView: React.FC<{ website: Website; start?: { run?: string; tab?: AuditTab }; onBack?: () => void }> = ({ website, start, onBack }) => {
  const a = useAudit(website.id);
  const [tab, setTab] = useState<AuditTab>(start?.tab || 'overview');
  const [run, setRun] = useState(start?.run || '');
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [issueFilter, setIssueFilter] = useState<{ issue?: string; nonce: number }>({ nonce: 0 });
  const [openIssue, setOpenIssue] = useState<{ id: string; nonce: number } | null>(null);
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [again, setAgain] = useState<AuditMode | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const sections = useRef<HTMLDivElement>(null);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const runningId = useRef<string | null>(null);
  const external = !!website.external;

  const st = a.status;
  const latest = st?.latest ?? null;
  const fresh = useShots(website.id, latest?.runId || '', !!st?.shotsDue);
  const runs = (st?.runs || []).filter(r => r.status === 'done');
  const selectedRun = run && runs.some(r => r.id === run) ? run : '';

  // Show an audit of a URL list as soon as it is done (it does not become the latest audit of the website).
  useEffect(() => {
    if (!st) return;
    if (st.run?.status === 'running') {
      runningId.current = st.run.id;
      return;
    }
    const id = runningId.current;
    runningId.current = null;
    const done = id ? st.runs.find(r => r.id === id && r.status === 'done') : undefined;
    if (done) {
      setRun(done.id === st.latest?.runId ? '' : done.id);
      setPair(null);
      setTab(t => (t === 'runs' ? 'overview' : t));
    }
  }, [st]);

  // Summary of the selected run (latest comes with the status).
  useEffect(() => {
    if (!selectedRun) {
      setSummary(latest);
      setSummaryError(null);
      return;
    }
    let off = false;
    setSummaryError(null);
    auditApi
      .summary(website.id, selectedRun)
      .then(r => !off && setSummary(r.summary))
      .catch(e => !off && setSummaryError(errorMessage(e, 'Could not load this audit.')));
    return () => {
      off = true;
    };
  }, [selectedRun, latest, website.id]);

  if (a.loading && !st)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading site audit…
      </div>
    );

  if (a.loadError && !st)
    return (
      <div className="space-y-4">
        <Note tone="error">{a.loadError}</Note>
        <button type="button" onClick={a.reload} className={btnGhost}>
          <RefreshCw className="w-3.5 h-3.5" /> Try again
        </button>
      </div>
    );
  if (!st) return null;

  const cur = st.run;
  const running = cur?.status === 'running';
  const failed = cur && cur.status === 'failed';
  const hasData = !!latest;
  const runParam = selectedRun || undefined;
  const viewingOld = !!selectedRun && selectedRun !== latest?.runId;

  const openPage = (id: number) => setPageId(id);
  const showIssue = (id: string) => {
    setTab('issues');
    setOpenIssue({ id, nonce: Date.now() });
  };
  const showPagesWithIssue = (id: string) => {
    setOpenIssue(null);
    setIssueFilter({ issue: id, nonce: Date.now() });
    setTab('pages');
  };

  const tabs = [
    { id: 'overview' as AuditTab, label: 'Overview', icon: Activity },
    { id: 'issues' as AuditTab, label: 'Issues', icon: ListChecks, count: summary ? summary.types.error + summary.types.warning + summary.types.notice : undefined },
    { id: 'pages' as AuditTab, label: 'Pages', icon: Table2, count: summary?.pages },
    { id: 'links' as AuditTab, label: 'Links', icon: Link2 },
    { id: 'content' as AuditTab, label: 'Content', icon: Quote },
    { id: 'speed' as AuditTab, label: 'Speed', icon: Gauge },
    { id: 'indexing' as AuditTab, label: 'Indexing', icon: ScanSearch },
    { id: 'domain' as AuditTab, label: 'Domain', icon: ShieldCheck }
  ];
  const curTab: AuditTab = hasData ? tab : 'overview';

  const viewed = selectedRun || latest?.runId || '';
  const viewRun = (id: string) => {
    setRun(id === latest?.runId ? '' : id);
    setTab('overview');
  };
  // The header is tall: a click in it brings the part it opened into view.
  const toSections = () => requestAnimationFrame(() => sections.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const comparePrevious = () => {
    const at = runs.findIndex(r => r.id === viewed);
    const cur0 = runs[at];
    const prev = cur0 && (runs.slice(at + 1).find(r => (r.mode || 'site') === (cur0.mode || 'site') && (r.listKey || '') === (cur0.listKey || '')) || runs.find(r => r.id !== viewed));
    if (!prev) return;
    setPair(runs.indexOf(prev) > at ? [prev.id, viewed] : [viewed, prev.id]);
    setTab('runs');
    toSections();
  };

  const openTab = (t: AuditTab) => {
    setOpenIssue(null);
    setPair(null);
    setTab(t);
  };
  const fromHeader = (t: AuditTab) => (openTab(t), toSections());
  const ofFresh = summary && summary.runId === latest?.runId ? fresh.got : null;
  const shot = (d: 'desktop' | 'mobile') => (summary && (summary.shots?.includes(d) || ofFresh?.shots.includes(d)) ? auditApi.shotUrl(website.id, summary.runId, d, !!ofFresh) : null);
  const pics = { desktop: shot('desktop'), mobile: shot('mobile') };
  const page = summary && (summary.page || ofFresh?.page) ? auditApi.pageUrl(website.id, summary.runId) : null;
  const hasPic = !!(pics.desktop || pics.mobile || page);
  const ofViewed = summary && summary.runId === viewed ? summary : null;
  const delta = ofViewed && ofViewed.prevScore != null ? ofViewed.score - ofViewed.prevScore : 0;

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="relative rounded-3xl bg-[#0b0d1a] text-white">
        <div className="absolute inset-0 rounded-3xl overflow-hidden" aria-hidden="true">
          <div className="absolute -right-48 -top-56 w-[380px] h-[380px] sm:-right-28 sm:-top-44 sm:w-[480px] sm:h-[480px] rounded-full bg-[#101ec5]" />
        </div>
        <div className="relative px-5 sm:px-8 pt-5 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {onBack ? (
              <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 -ml-1 px-1 py-1 text-xs font-semibold text-slate-300 hover:text-white rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <ArrowLeft className="w-4 h-4" /> All audit reports
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-1">
              {hasData && (
                <button type="button" onClick={() => fromHeader('runs')} aria-pressed={curTab === 'runs'} className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${curTab === 'runs' ? 'bg-white/20' : ''}`}>
                  <History className="w-3.5 h-3.5" /> History ({runs.length})
                </button>
              )}
              <button type="button" onClick={() => setSettingsOpen(true)} aria-haspopup="dialog" className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white">
                <Settings2 className="w-3.5 h-3.5" /> Settings
              </button>
            </div>
          </div>

          <div className="mt-4 grid lg:grid-cols-[1fr_auto] items-center gap-x-8 gap-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center gap-5 sm:gap-7 min-w-0">
              {ofViewed && <ScoreRing score={ofViewed.score} size={132} dark />}
              <div className="min-w-0">
                <h1 className="font-heading text-2xl sm:text-3xl font-bold !text-white break-words leading-tight">{website.name || website.domain}</h1>
                {website.name && website.name !== website.domain && <p className="text-sm text-slate-300 break-all mt-0.5">{website.domain}</p>}
                {ofViewed ? (
                  <p className="text-sm text-slate-200 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <b className="text-white">{verdict(ofViewed.score)}</b>
                    {delta !== 0 && <Badge className={delta > 0 ? 'bg-emerald-400/20 text-emerald-200 border-emerald-300/40' : 'bg-rose-400/20 text-rose-200 border-rose-300/40'}>{delta > 0 ? '+' : ''}{delta} since the last audit</Badge>}
                    {ofViewed.partial && <Badge className="bg-white/10 text-white border-white/25">Stopped early</Badge>}
                    {scopeName(ofViewed) && <Badge className="bg-white/10 text-white border-white/25">{scopeName(ofViewed)}</Badge>}
                  </p>
                ) : (
                  !hasData && <p className="text-sm text-slate-300 mt-2">{running ? 'The first audit is running.' : 'Not audited yet.'}</p>
                )}
                {hasData && (
                  <div className="mt-2 text-xs text-slate-300 flex flex-wrap items-center gap-x-2 gap-y-1">
                    {runs.length > 1 ? (
                      <label className="relative inline-flex items-center">
                        <span className="sr-only">Audit to view</span>
                        <select
                          className="appearance-none max-w-64 truncate rounded-lg bg-white/10 border border-white/20 pl-2.5 pr-7 py-1.5 text-xs font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white [&>option]:text-slate-900"
                          value={viewed}
                          onChange={e => setRun(e.target.value === latest?.runId ? '' : e.target.value)}
                        >
                          {runs.map(r => (
                            <option key={r.id} value={r.id}>
                              {runName(r)}
                              {scopeName(r) ? `, ${scopeName(r)}` : ''} (score {r.score ?? 'n/a'})
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-3.5 h-3.5 absolute right-2 pointer-events-none" />
                      </label>
                    ) : (
                      <span>{summary ? fmtDate(summary.finishedAt) : ''}</span>
                    )}
                    <span>{ago(summary?.finishedAt)}</span>
                    {st.settings.schedule !== 'off' && st.nextDue && <span>Next one {fmtDate(st.nextDue, false)}</span>}
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  {hasData && (
                    <button type="button" className={heroMain} onClick={() => setReportFor(viewed)}>
                      <FileDown className="w-4 h-4" /> Download report
                    </button>
                  )}
                  {!running && st.canRun && (
                    <DropdownMenu
                      label="Run audit"
                      align="left"
                      triggerClassName={hasData ? heroBtn : heroMain}
                      trigger={
                        <>
                          {a.acting === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : hasData ? <RefreshCw className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />} {hasData ? 'Audit again' : 'Start the audit'} <ChevronDown className="w-3.5 h-3.5" />
                        </>
                      }
                      entries={[
                        { key: 'site', label: 'Whole website', hint: `Crawl up to ${fmtN(st.settings.maxPages)} pages`, icon: Globe, onSelect: () => !a.acting && a.start() },
                        { key: 'sitemap', label: 'By sitemap', hint: 'Only the pages in the XML sitemap', icon: Network, onSelect: () => setAgain('sitemap') },
                        { key: 'list', label: 'List of URLs', hint: 'Paste or upload the pages to check', icon: ListPlus, onSelect: () => setAgain('list') }
                      ]}
                    />
                  )}
                  {runs.length > 1 && hasData && (
                    <button type="button" className={heroBtn} onClick={comparePrevious}>
                      <ArrowLeftRight className="w-3.5 h-3.5" /> Compare
                    </button>
                  )}
                </div>
              </div>
            </div>
            <figure className={`${hasPic || fresh.taking ? '' : 'hidden lg:block'} w-full max-w-[17rem] sm:max-w-xs mx-auto lg:mx-0 lg:w-72 xl:w-[340px] xl:max-w-none`}>
              <Devices {...pics} page={page} />
              {hasPic && <figcaption className="sr-only">The homepage on a computer and a phone</figcaption>}
              {summary && !hasPic && (
                <figcaption className="mt-2 text-xs text-white text-center flex items-center justify-center gap-1.5">
                  {fresh.taking ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Taking the screenshots
                    </>
                  ) : (
                    'This website could not be pictured'
                  )}
                </figcaption>
              )}
            </figure>
          </div>
        </div>
        {ofViewed && (
          <dl className="relative grid grid-cols-2 sm:grid-cols-4 border-t border-white/15 px-3 sm:px-6">
            {(
              [
                ['Pages checked', ofViewed.pages, 'pages', null],
                ['Errors', ofViewed.counts.error, 'issues', 'error'],
                ['Warnings', ofViewed.counts.warning, 'issues', 'warning'],
                ['Notices', ofViewed.counts.notice, 'issues', 'notice']
              ] as const
            ).map(([l, v, t, sev]) => (
              <div key={l} className="relative px-2.5 py-3.5 rounded-lg hover:bg-white/5">
                <dt className="text-xs text-slate-300 flex items-center gap-1.5">
                  {sev && <span className={`w-2 h-2 rounded-full ${sevDot(sev)}`} />}
                  <button type="button" className="after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-white" onClick={() => fromHeader(t)}>
                    {l}
                  </button>
                </dt>
                <dd className="font-heading text-2xl font-bold text-white leading-tight mt-0.5">{fmtN(v)}</dd>
              </div>
            ))}
          </dl>
        )}
      </header>

      {running && cur && <RunProgress a={a} cur={cur} canRun={st.canRun} external={external} />}
      {failed && cur && (
        <Note tone="error">
          The last audit failed ({fmtDate(cur.finishedAt || cur.updatedAt)}): {(cur.error || 'unknown error').replace(/\.+$/, '')}. {st.canRun ? 'Check the settings and start it again.' : ''}
        </Note>
      )}
      {a.actionError && <Note tone="error">{a.actionError}</Note>}
      {summaryError && <Note tone="error">{summaryError}</Note>}
      {viewingOld && summary && curTab !== 'runs' && (
        <Note tone="warn">
          {summary.mode === 'list' ? `This audit covers only ${fmtN(summary.listCount ?? summary.pages)} listed URLs.` : summary.mode === 'sitemap' && summary.listKey ? `This audit covers only one sitemap: ${summary.sitemapUrl}.` : 'This is an older audit.'}{' '}
          <button type="button" className="underline font-semibold" onClick={() => setRun('')}>
            {summary.mode === 'list' || summary.listKey ? 'Open the latest audit of the website' : 'Open the latest'}
          </button>
        </Note>
      )}

      {hasData && (
        <div ref={sections} className="scroll-mt-20">
          <CapsuleTabs ariaLabel="Site audit sections" value={curTab} onChange={openTab} tabs={tabs} />
        </div>
      )}

      {!hasData && !running && (
        <div className={`${card} px-5 py-10 text-center`}>
          <Spot name="look" className="w-48 mx-auto" />
          <h2 className="font-heading text-lg font-bold text-slate-900 mt-4">Ready for the first audit</h2>
          <p className="text-sm text-slate-500 mt-1 max-w-lg mx-auto leading-relaxed">
            Up to {fmtN(st.settings.maxPages)} pages are checked for more than 100 kinds of issues. A website with 500 pages takes 5 to 15 minutes.
          </p>
          {!st.hasApiKey && <p className="text-[12px] text-slate-500 mt-2">Speed tests need a Google API key (Settings, Google and Search APIs).</p>}
          {external && st.externalLimits && (
            <p className="text-[12px] text-slate-500 mt-2">
              Other websites: {st.externalLimits.maxRunning} audits at once, {st.externalLimits.dailyPerUser} per person per day ({st.externalLimits.usedToday} used today).
            </p>
          )}
          {st.canRun ? (
            <button type="button" onClick={() => a.start()} disabled={!!a.acting} className={btnPrimary + ' mt-5'}>
              {a.acting === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Start the first audit
            </button>
          ) : (
            <p className="text-xs font-semibold text-slate-700 mt-4">Your access level cannot start audits. Ask someone who can run syncs.</p>
          )}
        </div>
      )}

      {hasData && summary && curTab === 'overview' && (
        <OverviewTab summary={summary} runs={runs} onOpenIssue={showIssue} onOpenTab={openTab} onOpenSettings={() => setSettingsOpen(true)} hasApiKey={st.hasApiKey} gscConnected={st.gsc.connected} />
      )}
      {hasData && curTab === 'issues' && (
        <IssuesTab siteId={website.id} run={runParam} version={a.dataVersion} openIssue={openIssue} onOpenPage={openPage} onShowPages={showPagesWithIssue} home={summary?.home} canHide={st.canRun} onStatus={s => (a.setStatus(s), a.refreshData())} />
      )}
      {hasData && curTab === 'pages' && (
        <PagesTab siteId={website.id} run={runParam} version={a.dataVersion} initialIssue={issueFilter} onOpenPage={openPage} home={summary?.home} />
      )}
      {hasData && curTab === 'links' && <LinksTab key={runParam || 'latest'} siteId={website.id} run={runParam} version={a.dataVersion} home={summary?.home} onOpenPage={openPage} />}
      {hasData && curTab === 'content' && (
        <ContentTab siteId={website.id} run={runParam} version={a.dataVersion} home={summary?.home} canRun={st.canRun} onOpenPage={openPage} onOpenSettings={() => setSettingsOpen(true)} onOpenIssue={showIssue} />
      )}
      {hasData && curTab === 'runs' && (
        <RunsTab siteId={website.id} status={st} runs={runs} viewing={viewed} home={summary?.home} pair={pair} onPair={setPair} onView={viewRun} onDownload={setReportFor} onStatus={a.setStatus} />
      )}
      {hasData && curTab === 'speed' && <SpeedTab siteId={website.id} run={runParam} version={a.dataVersion} hasApiKey={st.hasApiKey} />}
      {hasData && curTab === 'indexing' && <IndexingTab siteId={website.id} run={runParam} version={a.dataVersion} gscConnected={st.gsc.connected} home={summary?.home} external={external} />}
      {hasData && curTab === 'domain' && (
        <DomainTab
          siteId={website.id}
          run={runParam}
          version={a.dataVersion}
          home={summary?.home}
          lostEnabled={st.settings.lostUrls !== false}
          canRetryLost={st.canRun && !viewingOld && !running}
          onLostRetried={a.reload}
        />
      )}

      {settingsOpen && (
        <SettingsDialog siteId={website.id} name={website.name || website.domain} status={st} onClose={() => setSettingsOpen(false)} onSaved={s => a.setStatus({ ...st, settings: s })} onStatus={s => (a.setStatus(s), a.refreshData())} />
      )}
      {again && <AuditAgainDialog domain={st.domain || website.domain} mode={again} maxList={st.listMax} maxPages={st.settings.maxPages} onClose={() => setAgain(null)} onStart={a.start} />}
      {reportFor && (
        <React.Suspense fallback={null}>
          <ReportDialog website={website} runs={runs} runId={reportFor} onClose={() => setReportFor(null)} />
        </React.Suspense>
      )}

      {pageId !== null && <PageDetailModal siteId={website.id} run={runParam} pageId={pageId} onClose={() => setPageId(null)} onOpenPage={setPageId} />}
    </div>
  );
};
