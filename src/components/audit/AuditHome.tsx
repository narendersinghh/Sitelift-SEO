import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, FileDown, FolderOpen, Globe, History, Loader2, MoreHorizontal, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import type { Website } from '../../types';
import type { AuditReportSite, AuditRunListItem } from '../../types/audit';
import Modal from '../ui/Modal';
import { auditApi } from '../../services/auditApi';
import type { AuditStartOptions } from '../../services/auditApi';
import { targetAsWebsite, targetsApi } from '../../services/targetsApi';
import { errorMessage } from '../../services/api';
import { getResearchScope, setResearchScope } from '../../utils/router';
import { DropdownMenu } from '../reports/reportUi';
import { AuditView } from './AuditView';
import type { AuditTab } from './AuditView';
import { NewAuditDialog } from './NewAuditDialog';
import { AuditAgainDialog } from './ScopeFields';
import { useShots } from './useShots';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { useAudit } from './useAudit';
import { runName, scopeName } from './RunsTab';
import { Devices, Spot } from './ArtImage';
import { Badge, Note, ScoreRing, ago, btnDanger, btnGhost, btnPrimary, card, fmtDate, fmtN, inputCls, plural, sevDot } from './ui';

const ReportDialog = React.lazy(() => import('./ReportDialog').then(m => ({ default: m.ReportDialog })));

export const btnYellow =
  'inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#f5d708] text-slate-950 px-4 py-2.5 text-xs font-bold hover:bg-[#ffe52e] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0d1a]';

interface Open {
  id: string;
  run?: string;
  tab?: AuditTab;
}

/**
 * Site audit with two tabs. "All websites" (opens first) lists every finished audit report of projects and other
 * websites as a card, with view, download, rename, compare and delete, and a "New audit" button for any website.
 * "This domain" shows the audit of the project chosen in the header.
 */
export const AuditHome: React.FC<{ projects: Website[]; project?: Website; onSelectProject: (id: string) => void }> = ({ projects, project, onSelectProject }) => {
  const [open, setOpen] = useState<Open | null>(() => {
    const u = getResearchScope();
    return u.scope === 'any' && u.target ? { id: u.target } : u.scope === 'project' && project ? { id: project.id } : null;
  });
  const [targets, setTargets] = useState<Record<string, Website>>({});
  const [targetError, setTargetError] = useState('');

  // Back and Forward, and a click on "Site Audit" in the menu.
  const projectId = useRef(project?.id);
  projectId.current = project?.id;
  useEffect(() => {
    const sync = () => {
      const u = getResearchScope();
      const id = u.scope === 'any' ? u.target : u.scope === 'project' ? projectId.current : undefined;
      setOpen(o => (id ? (o?.id === id ? o : { id }) : null));
    };
    window.addEventListener('hashchange', sync);
    window.addEventListener('popstate', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);

  const show = (o: Open | null) => {
    const ext = !!o && o.id.startsWith('ext-');
    if (o && !ext && o.id !== project?.id) onSelectProject(o.id);
    setResearchScope(o ? (ext ? 'any' : 'project') : null, ext ? o!.id : undefined, true);
    setOpen(o);
    window.scrollTo({ top: 0 });
  };

  // Choosing another project in the header while an audit is open shows that project's audit.
  const before = useRef(project?.id);
  useEffect(() => {
    const was = before.current;
    before.current = project?.id;
    if (!project?.id || was === project.id || !open || open.id === project.id) return;
    setResearchScope('project');
    setOpen({ id: project.id });
  }, [project?.id, open]);

  const isExt = !!open && open.id.startsWith('ext-');
  useEffect(() => {
    if (!open || !isExt || targets[open.id]) return;
    let off = false;
    setTargetError('');
    targetsApi
      .get(open.id)
      .then(r => !off && setTargets(t => ({ ...t, [r.target.id]: targetAsWebsite(r.target) })))
      .catch(e => !off && setTargetError(errorMessage(e, 'This website is not available.')));
    return () => {
      off = true;
    };
  }, [open, isExt, targets]);

  const inAll = !open || isExt;
  const tabs = (
    <CapsuleTabs
      ariaLabel="Site audit"
      value={inAll ? 'all' : 'this'}
      onChange={t => show(t === 'this' && project ? { id: project.id } : null)}
      tabs={[
        { id: 'this', icon: FolderOpen, disabled: !project, title: project ? `Audit of ${project.domain}` : 'Add a project first', label: project ? <>This domain<span className="hidden sm:inline font-normal opacity-75"> {project.domain}</span></> : 'This domain' },
        { id: 'all', icon: Globe, label: 'All websites', title: 'Every audit report in this workspace' }
      ]}
    />
  );

  const body = () => {
    if (open) {
      const w = isExt ? targets[open.id] : projects.find(p => p.id === open.id);
      if (w) return <AuditView key={w.id} website={w} start={open} onBack={isExt ? () => show(null) : undefined} />;
      if (isExt && !targetError)
        return (
          <div className={`${card} p-10 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading the audit…
          </div>
        );
      return (
        <div className="space-y-4">
          <Note tone="error">{targetError || 'This website is not available: it was deleted or you do not have access to it.'}</Note>
          <button type="button" className={btnGhost} onClick={() => show(null)}>
            All audits
          </button>
        </div>
      );
    }
    return (
      <ReportsHome
        projects={projects}
        onOpen={show}
        onStarted={w => {
          if (w.external) setTargets(t => ({ ...t, [w.id]: w }));
          show({ id: w.id });
        }}
      />
    );
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {tabs}
      {body()}
    </div>
  );
};

/* --------------------------------- The list --------------------------------- */

const ReportsHome: React.FC<{ projects: Website[]; onOpen: (o: Open) => void; onStarted: (w: Website) => void }> = ({ projects, onOpen, onStarted }) => {
  const [sites, setSites] = useState<AuditReportSite[] | null>(null);
  const [canRun, setCanRun] = useState(false);
  const [hasApiKey, setHasApiKey] = useState(true);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState('');
  const [report, setReport] = useState<{ site: AuditReportSite; run: string } | null>(null);
  const [rename, setRename] = useState<{ site: AuditReportSite; run: AuditRunListItem } | null>(null);
  const [remove, setRemove] = useState<{ site: AuditReportSite; ids: string[] } | null>(null);
  const [again, setAgain] = useState<AuditReportSite | null>(null);
  const { found, taking } = useShots(useMemo(() => (sites || []).filter(s => s.shotsDue).map(s => s.id), [sites]));

  const load = useCallback(async () => {
    try {
      const r = await auditApi.reports();
      setSites(r.sites);
      setCanRun(r.canRun);
      setHasApiKey(r.hasApiKey);
      setError('');
    } catch (e) {
      setError(errorMessage(e, 'Could not load the audit reports.'));
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const done = useMemo(() => (sites || []).filter(s => s.runs.length), [sites]);
  const running = (sites || []).filter(s => s.run);
  const shotsOf = (s: AuditReportSite) => [...s.shots, ...(found[s.id] || [])];
  const noPicture = done.filter(s => !taking[s.id] && (!shotsOf(s).includes('desktop') || !shotsOf(s).includes('mobile'))).length;
  const needle = q.trim().toLowerCase();
  const shown = done.filter(s => !needle || `${s.name} ${s.domain} ${s.runs.map(r => r.label || '').join(' ')}`.toLowerCase().includes(needle));
  const reports = done.reduce((a, s) => a + s.runs.length, 0);
  const websiteOf = (s: AuditReportSite): Website => projects.find(p => p.id === s.id) || ({ id: s.id, name: s.name, domain: s.domain, timezone: 'UTC', status: 'active', brandTerms: [], createdAt: '', updatedAt: '', external: s.external ? { id: s.id } : undefined } as unknown as Website);
  const start = async (s: AuditReportSite, o: AuditStartOptions) => {
    try {
      await auditApi.start(s.id, o);
      onOpen({ id: s.id });
      return null;
    } catch (e) {
      return errorMessage(e, 'Could not start the audit.');
    }
  };

  return (
    <div className="space-y-5 sm:space-y-6">
      <header className="relative overflow-hidden rounded-3xl bg-[#0b0d1a] text-white">
        <div className="absolute -right-56 -top-60 w-[380px] h-[380px] sm:-right-24 sm:-top-40 sm:w-[430px] sm:h-[430px] rounded-full bg-[#101ec5]" aria-hidden="true" />
        <div className="relative grid md:grid-cols-[1fr_auto] items-center gap-6 px-5 sm:px-8 py-6 sm:py-7">
          <div className="min-w-0">
            <h1 className="font-heading text-2xl sm:text-3xl font-bold !text-white">Website audits</h1>
            <p className="text-sm text-slate-300 mt-2 max-w-lg leading-relaxed">
              {sites && !done.length ? 'Check any website for technical SEO, content, links and speed, and get a report you can share.' : 'All your finished audit reports. Open one to see what to fix, or download it to share.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-7 gap-y-3">
              {canRun && (
                <button type="button" className={btnYellow} onClick={() => setAdding(true)}>
                  <Plus className="w-4 h-4" /> New audit
                </button>
              )}
              {done.length > 0 && (
                <p className="text-sm text-slate-300">
                  <b className="text-white">{fmtN(reports)}</b> {reports === 1 ? 'report' : 'reports'} for <b className="text-white">{fmtN(done.length)}</b> {done.length === 1 ? 'website' : 'websites'}
                </p>
              )}
            </div>
          </div>
          <Devices className="hidden md:block w-72 lg:w-80" />
        </div>
      </header>

      {error && (
        <Note tone="error">
          {error}{' '}
          <button type="button" className="underline font-semibold" onClick={load}>
            Try again
          </button>
        </Note>
      )}
      {!sites && !error && (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3" role="status" aria-label="Loading the audit reports">
          {[0, 1, 2].map(i => (
            <div key={i} className={`${card} h-80 animate-pulse !bg-slate-100`} />
          ))}
        </div>
      )}

      {running.length > 0 && (
        <section className="space-y-3" aria-label="Running audits">
          {running.map(s => (
            <RunningRow key={s.id} site={s} onOpen={() => onOpen({ id: s.id })} onDone={load} />
          ))}
        </section>
      )}

      {done.length > 5 && (
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input className={inputCls + ' !pl-9 !py-2.5'} placeholder="Find a website or report" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a website or report" />
        </div>
      )}

      {sites && done.length === 0 && running.length === 0 && (
        <div className={`${card} px-5 py-10 sm:py-14 text-center`}>
          <Spot name="list" className="w-44 mx-auto" />
          <h2 className="font-heading text-lg font-bold text-slate-900 mt-4">No audit reports yet</h2>
          <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">{canRun ? 'Enter a website address and the first report appears here in a few minutes.' : 'Reports appear here when someone who can run audits has made one.'}</p>
          {canRun && (
            <button type="button" className={btnPrimary + ' mt-5'} onClick={() => setAdding(true)}>
              <Plus className="w-4 h-4" /> Audit a website
            </button>
          )}
        </div>
      )}

      {done.length > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map(s => (
            <SiteCard
              key={s.id}
              site={s}
              shots={shotsOf(s)}
              taking={!!taking[s.id]}
              canRun={canRun}
              onOpen={o => onOpen({ id: s.id, ...o })}
              onDownload={run => setReport({ site: s, run })}
              onRename={run => setRename({ site: s, run })}
              onRemove={ids => setRemove({ site: s, ids })}
              onAgain={() => setAgain(s)}
            />
          ))}
          {canRun && !needle && (
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="group min-h-56 rounded-2xl border-2 border-dashed border-slate-300 hover:border-[#101ec5] hover:bg-[#101ec5]/[0.03] flex flex-col items-center justify-center gap-3 p-6 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]"
            >
              <span className="w-14 h-14 rounded-full bg-[#101ec5] text-white flex items-center justify-center transition-transform group-hover:scale-105">
                <Plus className="w-7 h-7" />
              </span>
              <span className="font-heading text-base font-bold text-slate-900">Audit a new website</span>
              <span className="text-xs text-slate-500">Yours, a client's or a competitor's</span>
            </button>
          )}
        </div>
      )}
      {canRun && !hasApiKey && noPicture > 0 && !Object.values(taking).some(Boolean) && (
        <p className="text-[12px] text-slate-500 leading-relaxed max-w-3xl">
          {plural(noPicture, 'website')} still {noPicture === 1 ? 'shows' : 'show'} a drawn picture, because without a Google API key only a few screenshots can be taken per day. More are taken each day this page is opened. With a free key (Settings, Google & Search APIs) they are all taken right away.
        </p>
      )}
      {needle && !shown.length && <p className="text-sm text-slate-500">No report matches "{q}".</p>}

      {adding && <NewAuditDialog projects={projects} onClose={() => setAdding(false)} onStarted={onStarted} />}
      {report && (
        <React.Suspense fallback={null}>
          <ReportDialog website={websiteOf(report.site)} runs={report.site.runs} runId={report.run} onClose={() => setReport(null)} />
        </React.Suspense>
      )}
      {again && <AuditAgainDialog domain={again.domain} mode={again.runs.find(r => r.id === again.latestId)?.mode} onClose={() => setAgain(null)} onStart={o => start(again, o)} />}
      {rename && <RenameDialog site={rename.site} run={rename.run} onClose={() => setRename(null)} onDone={() => (setRename(null), load())} />}
      {remove && <DeleteDialog site={remove.site} ids={remove.ids} onClose={() => setRemove(null)} onDone={() => (setRemove(null), load())} />}
    </div>
  );
};

/** Small line of the last scores. */
const Spark: React.FC<{ values: number[] }> = ({ values }) => {
  const x = (i: number) => 3 + (i / (values.length - 1)) * 74;
  const y = (v: number) => 3 + (1 - v / 100) * 22;
  const lastY = y(values[values.length - 1]);
  return (
    <svg width="80" height="28" viewBox="0 0 80 28" role="img" aria-label={`Scores of the last ${values.length} audits: ${values.join(', ')}`}>
      <path d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('')} fill="none" stroke="#101ec5" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(values.length - 1)} cy={lastY} r="3" fill="#101ec5" />
    </svg>
  );
};

const SiteCard: React.FC<{
  site: AuditReportSite;
  shots: string[];
  /** The screenshots are being taken now. */
  taking: boolean;
  canRun: boolean;
  onOpen: (o: { run?: string; tab?: AuditTab }) => void;
  onDownload: (run: string) => void;
  onRename: (r: AuditRunListItem) => void;
  onRemove: (ids: string[]) => void;
  onAgain: () => void;
}> = ({ site: s, shots, taking, canRun, onOpen, onDownload, onRename, onRemove, onAgain }) => {
  const r = s.runs.find(x => x.id === s.latestId) || s.runs[0];
  const pic = (d: 'desktop' | 'mobile') => (shots.includes(d) ? auditApi.shotUrl(s.id, r.id, d) : null);
  const same = s.runs.filter(x => (x.mode || 'site') === (r.mode || 'site') && (x.listKey || '') === (r.listKey || '') && typeof x.score === 'number');
  const prev = same[same.indexOf(r) + 1];
  const d = prev && r.score != null ? r.score - (prev.score as number) : 0;
  const n = s.runs.length;
  const title = s.name || s.domain;
  return (
    <article className={`${card} overflow-hidden flex flex-col transition-shadow hover:shadow-md`} aria-label={`Audit of ${s.domain}`}>
      <button type="button" onClick={() => onOpen({})} className="relative block h-48 w-full bg-[#101ec5]/[0.07] overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#101ec5]" aria-label={`Open the audit of ${s.domain}`} tabIndex={-1}>
        <Devices desktop={pic('desktop')} mobile={pic('mobile')} className="w-[17rem] max-w-[92%] mx-auto pt-4" />
        {taking && (
          <span className="absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-sm">
            <Loader2 className="w-3 h-3 animate-spin" /> Taking the screenshots
          </span>
        )}
      </button>
      <div className="relative px-4 sm:px-5 pb-4 flex-1 flex flex-col">
        <div className="absolute -top-3 right-4 rounded-full bg-white p-1.5 shadow-sm">
          <ScoreRing score={r.score ?? null} size={68} compact />
        </div>
        <div className="pt-4 pr-24 min-w-0">
          <h2 className="font-heading text-base font-bold text-slate-900 truncate" title={title}>
            <button type="button" className="hover:text-[#101ec5] max-w-full truncate" onClick={() => onOpen({})}>
              {title}
            </button>
          </h2>
          <p className="text-[12px] text-slate-500 truncate">{title === s.domain ? (s.external ? 'Other website' : 'Project') : s.domain}</p>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 min-h-7">
          <div className="text-[12px] text-slate-600 min-w-0">
            <span className="block truncate" title={fmtDate(r.finishedAt || r.startedAt)}>
              {r.label ? <b className="text-slate-800">{r.label}</b> : fmtDate(r.finishedAt || r.startedAt, false)}
              {scopeName(r) && `, ${scopeName(r)}`}
            </span>
            <span className="text-slate-500">
              {plural(r.pages, 'page')}, {ago(r.finishedAt || r.startedAt)}
            </span>
          </div>
          {same.length > 1 && (
            <div className="flex items-center gap-2 shrink-0">
              <Spark values={same.slice(0, 8).map(x => x.score as number).reverse()} />
              {d !== 0 && <Badge className={d > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}>{(d > 0 ? '+' : '') + d}</Badge>}
            </div>
          )}
        </div>
        <dl className="mt-3 grid grid-cols-3 rounded-xl bg-slate-50 divide-x divide-slate-200/80">
          {([['error', 'Errors', r.errors], ['warning', 'Warnings', r.warnings], ['notice', 'Notices', r.notices]] as const).map(([k, l, v]) => (
            <div key={k} className="px-3 py-2">
              <dt className="flex items-center gap-1.5 text-[12px] text-slate-500">
                <span className={`w-2 h-2 rounded-full ${sevDot(k)}`} /> {l}
              </dt>
              <dd className="font-heading text-lg font-bold text-slate-900 leading-tight">{fmtN(v)}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex items-center gap-2">
          <button type="button" className={btnPrimary + ' flex-1'} onClick={() => onOpen({})}>
            View report <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button type="button" className={btnGhost} onClick={() => onDownload(r.id)}>
            <FileDown className="w-3.5 h-3.5" /> Download
          </button>
          <DropdownMenu
            label={`More for ${s.domain}`}
            iconOnly
            triggerClassName={btnGhost + ' !px-2.5'}
            trigger={<MoreHorizontal className="w-4 h-4" />}
            entries={[
              { key: 'all', label: n > 1 ? `All ${n} audits` : 'Audit history', hint: 'Open, compare or delete older audits', icon: History, onSelect: () => onOpen({ tab: 'runs' }) },
              ...(canRun
                ? [
                    { key: 'again', label: 'Audit again', hint: 'Whole website, sitemap or a list of URLs', icon: RefreshCw, onSelect: onAgain },
                    { key: 'name', label: 'Rename report', icon: Pencil, onSelect: () => onRename(r) },
                    { key: 'del', label: n > 1 ? 'Delete newest report' : 'Delete report', icon: Trash2, danger: true, onSelect: () => onRemove([r.id]) },
                    ...(n > 1 ? [{ key: 'delall', label: `Delete all ${n} reports`, icon: Trash2, danger: true, onSelect: () => onRemove(s.runs.map(x => x.id)) }] : [])
                  ]
                : [])
            ]}
          />
        </div>
      </div>
    </article>
  );
};

/** A running audit; showing it here also keeps it working. */
const RunningRow: React.FC<{ site: AuditReportSite; onOpen: () => void; onDone: () => void }> = ({ site, onOpen, onDone }) => {
  const a = useAudit(site.id);
  const st = a.status;
  const cur = st ? st.run : site.run;
  const running = cur?.status === 'running';
  const told = useRef(false);
  useEffect(() => {
    if (st && !running && !told.current) {
      told.current = true;
      onDone();
    }
  }, [st, running, onDone]);
  if (!cur || !running) return null;
  return (
    <div className={`${card} px-4 sm:px-5 py-4 flex flex-wrap items-center gap-x-5 gap-y-3`} aria-live="polite">
      <span className="w-10 h-10 rounded-full bg-[#101ec5]/10 text-[#101ec5] flex items-center justify-center shrink-0">
        <Globe className="w-5 h-5" />
      </span>
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <span className="font-heading text-sm font-bold text-slate-900 truncate">{site.name || site.domain}</span>
          <span className="text-[12px] text-slate-500">
            {a.stalled ? 'Paused: ' + a.stalled : `${cur.phaseLabel}, ${fmtN(cur.counts.fetched)} pages`}
          </span>
        </div>
        <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={cur.progress} aria-label={`Audit of ${site.domain}`}>
          <div className="h-full rounded-full bg-[#101ec5] transition-all duration-700" style={{ width: Math.max(2, cur.progress) + '%' }} />
        </div>
      </div>
      <button type="button" className={btnGhost} onClick={onOpen}>
        Follow <ArrowRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

const RenameDialog: React.FC<{ site: AuditReportSite; run: AuditRunListItem; onClose: () => void; onDone: () => void }> = ({ site, run, onClose, onDone }) => {
  const [text, setText] = useState(run.label || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await auditApi.renameRun(site.id, run.id, text.trim());
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'Could not save the name.'));
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} labelledBy="rename-audit" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md">
      <form onSubmit={save} className="space-y-4">
        <h2 id="rename-audit" className="font-heading text-base font-bold text-slate-900 pr-8">
          Rename report
        </h2>
        <label className="block text-xs font-semibold text-slate-800">
          Name
          <input data-autofocus className={inputCls + ' mt-1.5 font-normal'} maxLength={80} value={text} onChange={e => setText(e.target.value)} placeholder={fmtDate(run.finishedAt || run.startedAt)} />
        </label>
        <p className="text-[12px] text-slate-500">Leave it empty to show the date.</p>
        {error && <Note tone="error">{error}</Note>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Save name
          </button>
        </div>
      </form>
    </Modal>
  );
};

const DeleteDialog: React.FC<{ site: AuditReportSite; ids: string[]; onClose: () => void; onDone: () => void }> = ({ site, ids, onClose, onDone }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const one = ids.length === 1 ? site.runs.find(r => r.id === ids[0]) : null;
  const go = async () => {
    setBusy(true);
    try {
      await auditApi.deleteRuns(site.id, ids);
      onDone();
    } catch (err) {
      setError(errorMessage(err, 'Could not delete.'));
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose} labelledBy="delete-audit" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md">
      <div className="space-y-4">
        <h2 id="delete-audit" className="font-heading text-base font-bold text-slate-900 pr-8">
          {one ? 'Delete this audit report?' : `Delete all ${ids.length} audit reports?`}
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          {one ? `The report "${runName(one)}" of ${site.domain}` : `Every audit report of ${site.domain}`} is deleted for good. {site.external ? 'The website itself is not touched.' : 'The project and its other data stay.'}
        </p>
        {error && <Note tone="error">{error}</Note>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>
            Keep
          </button>
          <button type="button" className={btnDanger} onClick={go} disabled={busy}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />} Delete
          </button>
        </div>
      </div>
    </Modal>
  );
};
