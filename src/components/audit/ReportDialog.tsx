import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, Download, FileArchive, FileCode2, FileDown, FileSpreadsheet, FileText, Layers, Loader2, Search } from 'lucide-react';
import type { Website } from '../../types';
import type { AuditCategoryId, AuditExportOptions, AuditIssueItem, AuditRunListItem, AuditSeverity, AuditSummary } from '../../types/audit';
import Modal from '../ui/Modal';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import { storage } from '../../services/storage';
import { AUDIT_CATEGORY_LABELS } from '../../services/auditReport';
import { profileLabel } from '../reports/CompanyProfileSettings';
import { auditReportHtml, auditShots, exportAuditReport } from './auditReportExport';
import type { AuditReportOptions, AuditShots } from './auditReportExport';
import { runName } from './RunsTab';
import { Note, btnGhost, btnPrimary, fmtN, inputCls, plural, selectCls, sevDot } from './ui';

type Kind = 'report' | 'data';
const PREFS = 'sitelift_audit_report_prefs';
const readPrefs = (): { branded?: boolean; profileId?: string; orientation?: 'portrait' | 'landscape'; allIssues?: boolean } => {
  try {
    return JSON.parse(localStorage.getItem(PREFS) || '{}') || {};
  } catch {
    return {};
  }
};

/** Download an audit: a designed overview (HTML or PDF, with or without the agency's branding) or the data as one Excel file with a tab per group of issues. */
export const ReportDialog: React.FC<{
  website: Website;
  runs: AuditRunListItem[];
  runId: string;
  onClose: () => void;
}> = ({ website, runs, runId, onClose }) => {
  const [run, setRun] = useState(runId);
  const [kind, setKind] = useState<Kind>('report');
  const [error, setError] = useState<string | null>(null);

  const choice = (k: Kind, Icon: React.FC<{ className?: string }>, title: string, text: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={kind === k}
      onClick={() => (setKind(k), setError(null))}
      className={`text-left rounded-xl border p-3 flex items-start gap-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] ${kind === k ? 'border-[#101ec5] bg-[#101ec5]/5' : 'border-slate-200 hover:bg-slate-50'}`}
    >
      <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${kind === k ? 'text-[#101ec5]' : 'text-slate-400'}`} />
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-slate-900">{title}</span>
        <span className="block text-[12px] text-slate-500 leading-snug mt-0.5">{text}</span>
      </span>
    </button>
  );

  return (
    <Modal onClose={onClose} labelledBy="audit-report-title" layout="custom" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-5xl">
      <div className="px-5 sm:px-6 pt-5 pb-4 border-b border-slate-100 space-y-3">
        <div className="pr-10 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 id="audit-report-title" className="font-heading text-base font-bold text-slate-900">
            Download audit report
          </h2>
          {runs.length > 1 && (
            <select className={selectCls + ' max-w-full'} value={run} onChange={e => setRun(e.target.value)} aria-label="Audit">
              {runs.map(r => (
                <option key={r.id} value={r.id}>
                  {runName(r)} (score {r.score ?? 'n/a'})
                </option>
              ))}
            </select>
          )}
        </div>
        <div className="grid sm:grid-cols-2 gap-2" role="radiogroup" aria-label="Kind of report">
          {choice('report', FileText, 'Visual report', 'Overview for clients or your team, as PDF or HTML.')}
          {choice('data', FileSpreadsheet, 'Excel data file', 'Every issue with all affected URLs, similar issues together in one tab.')}
        </div>
      </div>
      {error && (
        <div className="px-5 sm:px-6 pt-4">
          <Note tone="error">{error}</Note>
        </div>
      )}
      {kind === 'report' ? <DesignedReport website={website} runs={runs} run={run} setError={setError} /> : <DataFiles siteId={website.id} run={run} setError={setError} />}
    </Modal>
  );
};

/* ------------------------------ Designed report ------------------------------ */

const DesignedReport: React.FC<{ website: Website; runs: AuditRunListItem[]; run: string; setError: (e: string | null) => void }> = ({ website, runs, run, setError }) => {
  const profiles = useMemo(() => storage.getCompanyProfiles(), []);
  const prefs = useMemo(readPrefs, []);
  const [branded, setBranded] = useState(prefs.branded !== false);
  const [profileId, setProfileId] = useState(profiles.some(p => p.id === prefs.profileId) ? (prefs.profileId as string) : storage.getDefaultCompanyProfileId());
  const [client, setClient] = useState(website.name || website.domain);
  const [note, setNote] = useState('');
  const [allIssues, setAllIssues] = useState(prefs.allIssues !== false);
  const [orientation, setOrientation] = useState<'portrait' | 'landscape'>(prefs.orientation === 'landscape' ? 'landscape' : 'portrait');
  const [data, setData] = useState<{ summary: AuditSummary; issues: AuditIssueItem[]; shots: AuditShots } | null>(null);
  const profile = profiles.find(p => p.id === profileId) || profiles[0];
  const noName = branded && !profile?.name.trim();

  useEffect(() => {
    let off = false;
    setData(null);
    Promise.all([auditApi.summary(website.id, run), auditApi.issues(website.id, run)])
      .then(async ([s, i]) => {
        const shots = s.summary ? await auditShots(website.id, s.summary) : {};
        if (off) return;
        if (s.summary) setData({ summary: s.summary, issues: i.items, shots });
        else setError('This audit is no longer available.');
      })
      .catch(e => !off && setError(errorMessage(e, 'Could not load this audit.')));
    return () => {
      off = true;
    };
  }, [website.id, run, setError]);
  useEffect(() => {
    try {
      localStorage.setItem(PREFS, JSON.stringify({ branded, profileId, orientation, allIssues }));
    } catch {
      /* storage full or blocked */
    }
  }, [branded, profileId, orientation, allIssues]);

  const opts = (kind: 'html' | 'pdf'): AuditReportOptions => ({ kind, orientation, profileId: branded ? profileId : null, client: client.trim(), note, allIssues });
  const preview = useMemo(
    () => (data ? auditReportHtml(website, data.summary, data.issues, runs, data.shots, opts('html')).replace(/<div class="toolbar">[\s\S]*?<\/div>/, '') : ''),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, branded, profileId, client, note, allIssues, orientation]
  );
  const go = (kind: 'html' | 'pdf') => {
    if (!data) return;
    setError(null);
    try {
      exportAuditReport(website, data.summary, data.issues, runs, data.shots, opts(kind));
    } catch (e) {
      setError(errorMessage(e, 'Could not build the report.'));
    }
  };

  const option = (on: boolean, set: () => void, title: string, text: string) => (
    <label className={`flex items-start gap-2.5 rounded-xl border p-3 cursor-pointer ${on ? 'border-[#101ec5] bg-[#101ec5]/5' : 'border-slate-200 hover:bg-slate-50'}`}>
      <input type="radio" name="audit-branding" className="mt-0.5 accent-[#101ec5]" checked={on} onChange={set} />
      <span className="text-xs">
        <span className="block font-semibold text-slate-900">{title}</span>
        <span className="block text-[12px] text-slate-500 leading-snug mt-0.5">{text}</span>
      </span>
    </label>
  );

  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 grid lg:grid-cols-[1fr_1.05fr] gap-6">
        <div className="space-y-4 min-w-0">
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold text-slate-800 mb-1.5">Who is the report from?</legend>
            {option(branded, () => setBranded(true), 'With my agency name', 'Logo, colours, contact details and "we analysed your website and created this report".')}
            {option(!branded, () => setBranded(false), 'Without any company name', 'A neutral report with no name, logo or credit of any company.')}
          </fieldset>
          {branded && (
            <div className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-slate-800 min-w-0">
                  Business profile
                  <select className={selectCls + ' w-full mt-1 font-normal'} value={profileId} onChange={e => setProfileId(e.target.value)}>
                    {profiles.map(p => (
                      <option key={p.id} value={p.id}>
                        {profileLabel(p)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-semibold text-slate-800 min-w-0">
                  Prepared for
                  <input className={inputCls + ' mt-1 font-normal'} maxLength={120} value={client} onChange={e => setClient(e.target.value)} />
                </label>
              </div>
              {noName && <Note tone="warn">This profile has no company name yet. Add the name, logo and contact details under Reports, Business profiles.</Note>}
            </div>
          )}
          <label className="block text-xs font-semibold text-slate-800">
            Your note <span className="font-normal text-slate-500">(optional, shown after the introduction)</span>
            <textarea rows={3} maxLength={1200} className={inputCls + ' mt-1 font-normal'} value={note} onChange={e => setNote(e.target.value)} placeholder="For example: The three broken service pages should be fixed first." />
          </label>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
            <label className="flex items-center gap-2 text-xs text-slate-800">
              <input type="checkbox" className="accent-[#101ec5]" checked={allIssues} onChange={e => setAllIssues(e.target.checked)} /> Include the list of all findings
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-800">
              PDF pages
              <select className={selectCls + ' !py-1.5'} value={orientation} onChange={e => setOrientation(e.target.value as 'portrait' | 'landscape')}>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
          </div>
        </div>
        <Preview html={preview} />
      </div>
      <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
        <span className="text-[12px] text-slate-500 mr-auto">For the PDF, choose "Save as PDF" in the print window.</span>
        <button type="button" className={btnGhost} disabled={!data} onClick={() => go('html')}>
          <FileCode2 className="w-3.5 h-3.5" /> Download HTML
        </button>
        <button type="button" className={btnPrimary} disabled={!data} onClick={() => go('pdf')}>
          <FileDown className="w-3.5 h-3.5" /> Save as PDF
        </button>
      </div>
    </>
  );
};

/** Scaled-down live preview of the report. */
const Preview: React.FC<{ html: string }> = ({ html }) => {
  const box = React.useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.45);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setScale(Math.max(0.2, el.clientWidth / 1000)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="hidden sm:block relative h-[430px] rounded-xl border border-slate-200 overflow-hidden bg-[#e9ebf2]">
      {html ? (
        <iframe title="Report preview" sandbox="" srcDoc={html} className="absolute left-0 top-0 border-0 origin-top-left" style={{ width: 1000, height: 430 / scale, transform: `scale(${scale})` }} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 gap-2">
          <Loader2 className="w-4 h-4 animate-spin" /> Preparing the preview…
        </div>
      )}
    </div>
  );
};

/* --------------------------------- Data files --------------------------------- */

/** One Excel file: a tab per group of similar issues, plus the complete tables as tabs. Everything is included unless unticked. */
const DataFiles: React.FC<{ siteId: string; run: string; setError: (e: string | null) => void }> = ({ siteId, run, setError }) => {
  const [opt, setOpt] = useState<AuditExportOptions | null>(null);
  const [issues, setIssues] = useState<Set<string>>(new Set());
  const [tables, setTables] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState('');
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let off = false;
    setOpt(null);
    auditApi
      .exportOptions(siteId, run)
      .then(r => {
        if (off) return;
        setOpt(r);
        setIssues(new Set(r.issues.map(i => i.id)));
        setTables(new Set(r.tables.map(t => t.id)));
      })
      .catch(e => !off && setError(errorMessage(e, 'Could not load the files of this audit.')));
    return () => {
      off = true;
    };
  }, [siteId, run, setError]);

  const groups = useMemo(() => {
    if (!opt) return [];
    const needle = q.trim().toLowerCase();
    return (Object.keys(AUDIT_CATEGORY_LABELS) as AuditCategoryId[])
      .map(c => ({ id: c as string, label: AUDIT_CATEGORY_LABELS[c], items: opt.issues.filter(i => i.cat === c && (!needle || i.title.toLowerCase().includes(needle))) }))
      .filter(g => g.items.length);
  }, [opt, q]);

  if (!opt)
    return (
      <div className="flex-1 p-10 flex items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading the audit data…
      </div>
    );

  const flip = (set: Set<string>, ids: string[], on: boolean) => {
    const x = new Set(set);
    ids.forEach(id => (on ? x.add(id) : x.delete(id)));
    return x;
  };
  const pick = (sev: AuditSeverity | 'all' | 'none') => {
    setIssues(new Set(sev === 'none' ? [] : opt.issues.filter(i => sev === 'all' || (i.sev === sev && !i.info)).map(i => i.id)));
    setTables(new Set(sev === 'all' ? opt.tables.map(t => t.id) : []));
  };
  const get = async (key: string, type: string, o: { issue?: string; issues?: string; tables?: string } = {}) => {
    setBusy(key);
    setError(null);
    try {
      await auditApi.download(siteId, type, { ...o, run });
    } catch (e) {
      setError(errorMessage(e, 'The download failed.'));
    } finally {
      setBusy('');
    }
  };
  const list = (s: Set<string>, all: number) => (s.size === all ? 'all' : s.size ? [...s].join(',') : 'none');
  const chosen = { issues: list(issues, opt.issues.length), tables: list(tables, opt.tables.length) };
  const cats = new Set(opt.issues.filter(i => issues.has(i.id)).map(i => i.cat)).size;
  const single = cats === 1 && !tables.size;
  const tabs = (single ? issues.size : cats) + tables.size;
  const none = !issues.size && !tables.size;
  const spin = (key: string, Icon: React.FC<{ className?: string }>) => (busy === key ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Icon className="w-3.5 h-3.5" />);
  const icon = 'p-1.5 rounded-lg text-slate-400 hover:text-[#101ec5] hover:bg-[#101ec5]/10 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]';
  const box = (label: string, ids: string[], sel: Set<string>, set: (s: Set<string>) => void) => {
    const on = ids.filter(i => sel.has(i)).length;
    return (
      <input
        type="checkbox"
        className="accent-[#101ec5] w-4 h-4 shrink-0"
        aria-label={`Include ${label}`}
        checked={on === ids.length}
        ref={el => {
          if (el) el.indeterminate = on > 0 && on < ids.length;
        }}
        onChange={e => set(flip(sel, ids, e.target.checked))}
      />
    );
  };

  return (
    <>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 basis-48 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={inputCls + ' !pl-8'} placeholder="Find an issue" value={q} onChange={e => setQ(e.target.value)} aria-label="Find an issue" />
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-xs" role="group" aria-label="Quick selection">
            {([['all', 'Everything'], ['error', 'Errors'], ['warning', 'Warnings'], ['notice', 'Notices'], ['none', 'None']] as const).map(([k, l]) => (
              <button key={k} type="button" className="rounded-full border border-slate-200 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]" onClick={() => pick(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        {!opt.zip && <Note tone="warn">This server cannot make Excel or ZIP files (the PHP zip extension is off). Use the arrow of a group to download it as one CSV file.</Note>}

        <div>
          <h3 className="font-heading text-sm font-bold text-slate-900">Issues</h3>
          <p className="text-[12px] text-slate-500 mt-0.5">{single ? 'Only one group is chosen, so each issue gets its own tab.' : 'Each group is one tab in the file.'}</p>
          <ul className="mt-2 rounded-xl border border-slate-200 divide-y divide-slate-100 overflow-hidden">
            {groups.map(g => {
              const ids = g.items.map(i => i.id);
              const urls = g.items.reduce((a, i) => a + i.count, 0);
              const on = open === g.id || !!q.trim();
              return (
                <li key={g.id}>
                  <div className="flex items-center gap-3 pl-3.5 pr-2 py-1.5">
                    {box(g.label, ids, issues, setIssues)}
                    <button type="button" className="flex-1 min-w-0 flex items-center gap-2 py-1 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]" aria-expanded={on} onClick={() => setOpen(open === g.id ? '' : g.id)}>
                      <span className="min-w-0 flex flex-wrap items-baseline gap-x-2">
                        <span className="text-[13px] font-semibold text-slate-900">{g.label}</span>
                        <span className="text-[12px] text-slate-500 whitespace-nowrap">
                          {plural(g.items.length, 'issue')}, {plural(urls, 'row')}
                        </span>
                      </span>
                      <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${on ? 'rotate-180' : ''}`} />
                    </button>
                    <button type="button" className={icon} disabled={!!busy} onClick={() => (opt.zip ? get('g-' + g.id, 'xlsx', { issues: ids.join(','), tables: 'none' }) : get('g-' + g.id, 'issues', { issues: ids.join(',') }))} aria-label={`Download only ${g.label}`} title={opt.zip ? 'Download only this group, one tab per issue' : 'Download only this group as CSV'}>
                      {spin('g-' + g.id, Download)}
                    </button>
                  </div>
                  {on && (
                    <ul className="bg-slate-50/70 border-t border-slate-100 py-1.5 sm:columns-2 gap-0">
                      {g.items.map(i => (
                        <li key={i.id} className="flex items-center gap-2 pl-10 sm:pl-4 pr-2 py-0.5 break-inside-avoid sm:first:pl-4">
                          <label className="flex items-center gap-2 text-xs text-slate-800 flex-1 min-w-0 cursor-pointer">
                            <input type="checkbox" className="accent-[#101ec5] shrink-0" checked={issues.has(i.id)} onChange={e => setIssues(flip(issues, [i.id], e.target.checked))} />
                            <span className={`w-2 h-2 rounded-full shrink-0 ${i.info ? 'bg-slate-300' : sevDot(i.sev)}`} />
                            <span className="min-w-0 break-words">{i.title}</span>
                            <span className="text-slate-500 whitespace-nowrap">{fmtN(i.count)}</span>
                          </label>
                          <button type="button" className={icon} disabled={!!busy} onClick={() => get(i.id, 'issues', { issue: i.id })} aria-label={`Download only ${i.title}`} title="Download only this issue as CSV">
                            {spin(i.id, Download)}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
          {!groups.length && <p className="text-xs text-slate-500 mt-2">{q ? `No issue matches "${q}".` : 'No issues were found in this audit.'}</p>}
        </div>

        {opt.tables.length > 0 && !q && (
          <div>
            <h3 className="font-heading text-sm font-bold text-slate-900">Complete tables</h3>
            <p className="text-[12px] text-slate-500 mt-0.5">Each one is a tab after the issues.</p>
            <ul className="mt-2 grid sm:grid-cols-2 gap-2">
              {opt.tables.map(t => (
                <li key={t.id} className={`flex items-center gap-2 rounded-xl border pl-3.5 pr-2 py-1 ${tables.has(t.id) ? 'border-[#101ec5]/40 bg-[#101ec5]/[0.03]' : 'border-slate-200'}`}>
                  <label className="flex items-center gap-3 text-[13px] text-slate-800 flex-1 min-w-0 cursor-pointer py-1">
                    <input type="checkbox" className="accent-[#101ec5] w-4 h-4 shrink-0" checked={tables.has(t.id)} onChange={e => setTables(flip(tables, [t.id], e.target.checked))} />
                    <span className="truncate">{t.label}</span>
                  </label>
                  <button type="button" className={icon} disabled={!!busy} onClick={() => get(t.id, t.id)} aria-label={`Download only ${t.label}`} title="Download only this table as CSV">
                    {spin(t.id, Download)}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2">
        <span className="text-[12px] text-slate-500 mr-auto flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5" /> {none ? 'Choose what to include' : `One file with ${plural(tabs, 'tab')} and an overview. No company name inside.`}
        </span>
        {opt.zip && (
          <>
            <button type="button" className={btnGhost} disabled={none || !!busy} onClick={() => get('zip', 'zip', chosen)} title="For tools that cannot read Excel files: one CSV per group">
              {spin('zip', FileArchive)} CSV files (ZIP)
            </button>
            <button type="button" className={btnPrimary} disabled={none || !!busy} onClick={() => get('xlsx', 'xlsx', chosen)}>
              {spin('xlsx', FileSpreadsheet)} Download Excel file
            </button>
          </>
        )}
      </div>
    </>
  );
};
