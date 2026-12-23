import React, { useEffect, useRef, useState } from 'react';
import { Activity, AlertTriangle, ArrowLeftRight, ChevronDown, FileDown, FileSearch, Gauge, Globe, History, Link2, ListChecks, ListPlus, Loader2, Play, Quote, RefreshCw, ScanSearch, Settings2, ShieldCheck, Square, Table2, X } from 'lucide-react';
import { Website } from '../../types';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditSummary } from '../../types/audit';
import { useAudit } from './useAudit';
import { Badge, Empty, Note, ago, btnDanger, btnGhost, btnPrimary, card, fmtDate, fmtN, selectCls } from './ui';
import { OverviewTab } from './OverviewTab';
import { IssuesTab } from './IssuesTab';
import { PagesTab } from './PagesTab';
import { SpeedTab } from './SpeedTab';
import { IndexingTab } from './IndexingTab';
import { SettingsTab } from './SettingsTab';
import { PageDetailModal } from './PageDetailModal';
import { DomainTab } from './DomainTab';
import { DropdownMenu } from '../reports/reportUi';
import { LinksTab } from './LinksTab';
import { ContentTab } from './ContentTab';
import { RunsTab, runName } from './RunsTab';
import { ListAuditDialog } from './ListAuditDialog';

const ReportDialog = React.lazy(() => import('./ReportDialog').then(m => ({ default: m.ReportDialog })));

type Tab = 'overview' | 'issues' | 'pages' | 'links' | 'content' | 'runs' | 'speed' | 'indexing' | 'domain' | 'settings';

/** Site audit: crawl, technical and on-page checks, speed and indexing samples, with run history. */
export const AuditView: React.FC<{ website: Website }> = ({ website }) => {
  const a = useAudit(website.id);
  const [tab, setTab] = useState<Tab>('overview');
  const [run, setRun] = useState('');
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [pageId, setPageId] = useState<number | null>(null);
  const [issueFilter, setIssueFilter] = useState<{ issue?: string; nonce: number }>({ nonce: 0 });
  const [openIssue, setOpenIssue] = useState<{ id: string; nonce: number } | null>(null);
  const [reportFor, setReportFor] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const runningId = useRef<string | null>(null);
  const external = !!website.external;

  useEffect(() => {
    setTab('overview');
    setRun('');
    setPageId(null);
    setOpenIssue(null);
    setPair(null);
    setReportFor(null);
    runningId.current = null;
  }, [website.id]);

  const st = a.status;
  const latest = st?.latest ?? null;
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
      setTab(t => (t === 'settings' || t === 'runs' ? 'overview' : t));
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

  const startBtn = (label: string, primary = true) =>
    st.canRun ? (
      <button type="button" onClick={() => a.start()} disabled={!!a.acting || running} className={primary ? btnPrimary : btnGhost}>
        {a.acting === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
        {label}
      </button>
    ) : null;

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
    { id: 'overview' as Tab, label: 'Overview', icon: Activity },
    { id: 'issues' as Tab, label: 'Issues', icon: ListChecks, count: summary ? summary.types.error + summary.types.warning + summary.types.notice : undefined },
    { id: 'pages' as Tab, label: 'Pages', icon: Table2, count: summary?.pages },
    { id: 'links' as Tab, label: 'Links', icon: Link2 },
    { id: 'content' as Tab, label: 'Content', icon: Quote },
    { id: 'speed' as Tab, label: 'Speed', icon: Gauge },
    { id: 'indexing' as Tab, label: 'Indexing', icon: ScanSearch },
    { id: 'domain' as Tab, label: 'Domain', icon: ShieldCheck },
    { id: 'runs' as Tab, label: 'All audits', icon: History, count: runs.length },
    { id: 'settings' as Tab, label: 'Settings', icon: Settings2 }
  ];
  const curTab: Tab = hasData ? tab : 'settings';

  const viewed = selectedRun || latest?.runId || '';
  const viewRun = (id: string) => {
    setRun(id === latest?.runId ? '' : id);
    setTab('overview');
  };
  const comparePrevious = () => {
    const at = runs.findIndex(r => r.id === viewed);
    const cur0 = runs[at];
    const prev = cur0 && (runs.slice(at + 1).find(r => (r.mode || 'site') === (cur0.mode || 'site') && (r.listKey || '') === (cur0.listKey || '')) || runs.find(r => r.id !== viewed));
    if (!prev) return;
    setPair(runs.indexOf(prev) > at ? [prev.id, viewed] : [viewed, prev.id]);
    setTab('runs');
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className={`${card} p-4 sm:p-5 space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-72">
            <h1 className="font-heading text-lg font-bold text-slate-900 tracking-tight">Site audit</h1>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              Crawls <span className="font-mono text-slate-700 break-all">{st.domain || website.domain}</span> like a search engine and checks status codes, indexability, on-page tags, links,
              hreflang, structured data, HTTPS, images, speed and domain health.{external ? ' Audits of other websites run on demand and always follow their robots.txt.' : ''}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500 mt-2">
              {latest ? (
                <span>
                  Last audit {fmtDate(latest.finishedAt)} ({ago(latest.finishedAt)}), {fmtN(latest.pages)} URLs
                </span>
              ) : (
                <span>No finished audit yet</span>
              )}
              {st.settings.schedule !== 'off' && (
                <span>
                  Runs {st.settings.schedule}
                  {st.nextDue ? `, next ${fmtDate(st.nextDue, false)}` : ''}
                </span>
              )}
              {latest?.partial && <Badge className="bg-amber-50 text-amber-900 border-amber-200">Stopped early</Badge>}
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {runs.length > 1 && hasData && !running && (
              <label className="flex items-center gap-1.5 text-[12px] text-slate-500">
                <span className="sr-only sm:not-sr-only">View</span>
                <select className={selectCls} value={selectedRun} onChange={e => setRun(e.target.value)} aria-label="Audit to view">
                  <option value="">Latest audit</option>
                  {runs.filter(r => r.id !== latest?.runId).map(r => (
                    <option key={r.id} value={r.id}>
                      {runName(r)}{r.mode === 'list' ? ', URL list' : ''} (score {r.score ?? 'n/a'})
                    </option>
                  ))}
                </select>
              </label>
            )}
            {runs.length > 1 && hasData && !running && (
              <button type="button" className={btnGhost} onClick={comparePrevious}>
                <ArrowLeftRight className="w-3.5 h-3.5" /> Compare
              </button>
            )}
            {hasData && (
              <button type="button" className={btnGhost} onClick={() => setReportFor(viewed)}>
                <FileDown className="w-3.5 h-3.5" /> Download report
              </button>
            )}
            {!running && st.canRun && (
              <DropdownMenu
                label="Run audit"
                triggerClassName={btnPrimary}
                trigger={
                  <>
                    {a.acting === 'start' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Run audit <ChevronDown className="w-3.5 h-3.5" />
                  </>
                }
                entries={[
                  { key: 'site', label: 'Whole website', hint: `Crawl up to ${fmtN(st.settings.maxPages)} pages`, icon: Globe, onSelect: () => !a.acting && a.start() },
                  { key: 'list', label: 'Only a list of URLs', hint: 'Paste or upload the pages to check', icon: ListPlus, onSelect: () => setListOpen(true) }
                ]}
              />
            )}
          </div>
        </div>

        {running && cur && (
          <div className="rounded-xl border border-[#101ec5]/20 bg-[#101ec5]/[0.04] p-3 sm:p-4 space-y-2.5" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-4 h-4 animate-spin text-[#101ec5] shrink-0" />
                <span className="text-sm font-semibold text-slate-900">{cur.stopping ? 'Finishing with the pages found so far' : cur.phaseLabel}</span>
                <span className="text-xs text-slate-500">{cur.progress}%</span>
              </div>
              {st.canRun && (
                <div className="flex items-center gap-2">
                  <button type="button" className={btnGhost} onClick={a.stop} disabled={!!a.acting || cur.stopping} title="Stop crawling and build the report from the pages found so far">
                    {a.acting === 'stop' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                    Stop and report
                  </button>
                  <button
                    type="button"
                    className={btnDanger}
                    onClick={() => {
                      if (window.confirm('Cancel this audit and delete what it collected so far?')) a.cancel();
                    }}
                    disabled={!!a.acting}
                  >
                    {a.acting === 'cancel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                    Cancel
                  </button>
                </div>
              )}
            </div>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={cur.progress} aria-label="Audit progress">
              <div className="h-full bg-[#101ec5] transition-all duration-700" style={{ width: Math.max(2, cur.progress) + '%' }} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-600">
              <span>
                Crawled {fmtN(cur.counts.fetched)} of max {fmtN(cur.counts.maxPages)}
              </span>
              <span>Queued {fmtN(cur.counts.queued)}</span>
              {!!cur.counts.extTotal && (
                <span>
                  Links to other websites {fmtN(cur.counts.extDone)} of {fmtN(cur.counts.extTotal)}
                </span>
              )}
              {cur.counts.sitemapFiles > 0 && (
                <span>
                  Sitemaps {fmtN(cur.counts.sitemapFiles)} files, {fmtN(cur.counts.sitemapUrls)} URLs
                </span>
              )}
              {cur.counts.psiTotal > 0 && (
                <span>
                  PageSpeed {cur.counts.psiDone} of {cur.counts.psiTotal}
                </span>
              )}
              {cur.counts.inspectDone + cur.counts.inspectLeft > 0 && (
                <span>
                  URL Inspection {cur.counts.inspectDone} of {cur.counts.inspectDone + cur.counts.inspectLeft}
                </span>
              )}
              <span>Started {ago(cur.startedAt)}{cur.startedBy ? ` by ${cur.startedBy}` : ''}</span>
            </div>
            {cur.pausedUntil && cur.pausedUntil * 1000 > Date.now() && (
              <Note tone="warn">The website asked us to slow down (HTTP 429 or 503). The crawl waits and continues at {new Date(cur.pausedUntil * 1000).toLocaleTimeString()}.</Note>
            )}
            {cur.note && <Note>{cur.note}</Note>}
            {st.canRun ? (
              a.stalled ? (
                <Note tone="error">
                  <span>The audit stopped making progress: {a.stalled} </span>
                  <button type="button" className="underline font-semibold" onClick={a.resume}>
                    Try again
                  </button>
                </Note>
              ) : (
                <p className="text-[12px] text-slate-500">
                  {a.busy
                    ? 'Another browser tab or the scheduler is working on this audit right now. This screen follows along.'
                    : external
                      ? 'Keep this screen open to keep the audit running. If you leave, it pauses and continues when you open this website here again.'
                      : 'Keep this screen open to keep the audit running. If you leave, it continues with the hourly scheduler.'}
                </p>
              )
            ) : (
              <p className="text-[12px] text-slate-500">Someone with permission to run audits started this. The progress updates every few seconds.</p>
            )}
          </div>
        )}

        {failed && cur && (
          <Note tone="error">
            The last audit failed ({fmtDate(cur.finishedAt || cur.updatedAt)}): {(cur.error || 'unknown error').replace(/\.+$/, '')}. {st.canRun ? 'Check the settings and start it again.' : ''}
          </Note>
        )}
        {a.actionError && <Note tone="error">{a.actionError}</Note>}
        {summaryError && <Note tone="error">{summaryError}</Note>}
        {viewingOld && summary && (
          <Note tone="warn">
            You are viewing {summary.label ? <strong>{summary.label}</strong> : 'the audit'} from {fmtDate(summary.finishedAt)}{summary.mode === 'list' ? `, a check of ${fmtN(summary.listCount ?? summary.pages)} listed URLs` : ''}.{' '}
            <button type="button" className="underline font-semibold" onClick={() => setRun('')}>
              Back to the latest
            </button>
          </Note>
        )}

        {hasData && <CapsuleTabs ariaLabel="Site audit sections" value={curTab} onChange={t => (setOpenIssue(null), setPair(null), setTab(t))} tabs={tabs} />}
      </div>

      {!hasData && !running && (
        <Empty
          icon={FileSearch}
          title="No audit yet"
          actions={startBtn('Start the first audit')}
        >
          <p>
            The audit reads robots.txt and the sitemaps, crawls up to {fmtN(st.settings.maxPages)} pages, then checks more than 100 issues and builds a health score. Speed checks use
            PageSpeed Insights and the Chrome UX Report{st.hasApiKey ? '' : ' (needs a Google API key)'};{' '}
            {external
              ? 'domain health uses public registry, DNS and certificate data, and lost URLs come from the Wayback Machine. Google indexing data is only available for websites you own (connect them as a project).'
              : `indexing checks use Search Console URL Inspection${st.gsc.connected ? '' : ' (needs Search Console)'}.`}
          </p>
          <p>
            A typical 500-page site takes 5 to 15 minutes. Keep this screen open while it runs
            {external ? '.' : '; the hourly scheduler continues it if you leave.'}
          </p>
          {external && st.externalLimits && (
            <p>
              Limits for other websites: {st.externalLimits.maxRunning} audits at once in the workspace, {st.externalLimits.dailyPerUser} per person per day (you have started{' '}
              {st.externalLimits.usedToday} today).
            </p>
          )}
          {!st.canRun && <p className="font-semibold text-slate-700">Your access level cannot start audits. Ask someone who can run syncs.</p>}
        </Empty>
      )}
      {!hasData && running && (
        <Empty icon={AlertTriangle} title="First audit in progress">
          <p>Results appear here when the audit finishes. You can adjust the settings below for the next run.</p>
        </Empty>
      )}

      {hasData && summary && curTab === 'overview' && (
        <OverviewTab summary={summary} runs={runs} onOpenIssue={showIssue} onOpenTab={t => setTab(t)} hasApiKey={st.hasApiKey} gscConnected={st.gsc.connected} />
      )}
      {hasData && curTab === 'issues' && (
        <IssuesTab siteId={website.id} run={runParam} version={a.dataVersion} openIssue={openIssue} onOpenPage={openPage} onShowPages={showPagesWithIssue} home={summary?.home} canHide={st.canRun} onStatus={s => (a.setStatus(s), a.refreshData())} />
      )}
      {hasData && curTab === 'pages' && (
        <PagesTab siteId={website.id} run={runParam} version={a.dataVersion} initialIssue={issueFilter} onOpenPage={openPage} home={summary?.home} />
      )}
      {hasData && curTab === 'links' && <LinksTab key={runParam || 'latest'} siteId={website.id} run={runParam} version={a.dataVersion} home={summary?.home} onOpenPage={openPage} />}
      {hasData && curTab === 'content' && (
        <ContentTab siteId={website.id} run={runParam} version={a.dataVersion} home={summary?.home} canRun={st.canRun} onOpenPage={openPage} onOpenSettings={() => setTab('settings')} onOpenIssue={showIssue} />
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
      {(curTab === 'settings' || !hasData) && <SettingsTab siteId={website.id} status={st} onSaved={s => a.setStatus({ ...st, settings: s })} onStatus={s => (a.setStatus(s), a.refreshData())} />}

      {listOpen && <ListAuditDialog domain={st.domain || website.domain} max={st.listMax || 2000} onClose={() => setListOpen(false)} onStart={a.start} />}
      {reportFor && (
        <React.Suspense fallback={null}>
          <ReportDialog website={website} runs={runs} runId={reportFor} onClose={() => setReportFor(null)} />
        </React.Suspense>
      )}

      {pageId !== null && <PageDetailModal siteId={website.id} run={runParam} pageId={pageId} onClose={() => setPageId(null)} onOpenPage={setPageId} />}
    </div>
  );
};
