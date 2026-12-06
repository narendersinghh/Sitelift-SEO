import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Plus, Download, Trash2, RefreshCw, Copy, Sliders, FileSpreadsheet, Building2, AlertCircle, X, Loader2, FileDown, ChevronDown, Check } from 'lucide-react';
import { Website, MonthlyReport, ReportConfig, ReportPdfOptions } from '../types';
import { storage, StoredCompanyProfile } from '../services/storage';
import { generateReportSnapshot, duplicateReport, isCurrentReport, reportIdFor, withReportDefaults, DEFAULT_REPORT_PDF, DEFAULT_REPORT_DESIGN_ID } from '../services/reportGenerator';
import { logActivity } from '../services/activityLog';
import { prevMonth, recentMonths, monthLabel, currentMonth } from '../utils/dates';
import { ReportViewer } from './reports/ReportViewer';
import { buildReportHtml, buildReportCsv, reportFileBase, reportHeadline } from './reports/reportHtml';
import { cleanTitle } from './reports/reportShared';
import { printReportPdf } from './reports/pdf';
import { BUILT_IN_DESIGNS, resolveDesign, resolveBranding } from './reports/themes';
import { ReportCustomizer, CustomizerTab } from './reports/ReportCustomizer';
import { profileLabel } from './reports/CompanyProfileSettings';
import { DesignPicker } from './reports/brandingControls';

interface ReportsViewProps {
  website: Website;
}

const sortReports = (list: MonthlyReport[]) =>
  list.map(withReportDefaults).sort((a, b) => b.month.localeCompare(a.month) || String(b.createdAt).localeCompare(String(a.createdAt)));

const download = (content: string, filename: string, type: string) => {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const btn = 'flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 shadow-xs transition-all disabled:opacity-50';
const inputCls = 'w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-xs focus:bg-white focus:border-blue-500 focus:outline-none';

const PDF_CHOICES: { key: string; label: string; hint: string; opts: (def: ReportPdfOptions) => ReportPdfOptions }[] = [
  { key: 'portrait', label: 'Download PDF: Portrait', hint: 'A4 pages, upright', opts: () => ({ orientation: 'portrait', pageBreaks: true }) },
  { key: 'landscape', label: 'Download PDF: Landscape', hint: 'A4 pages, sideways', opts: () => ({ orientation: 'landscape', pageBreaks: true }) },
  { key: 'continuous', label: 'Download PDF: Continuous (no page breaks)', hint: 'One long page', opts: def => ({ orientation: def.orientation, pageBreaks: false }) }
];
const pdfKey = (p: ReportPdfOptions) => (!p.pageBreaks ? 'continuous' : p.orientation);
const PDF_TIP = 'Opens your browser’s print dialog with this page setup; choose “Save as PDF” as the destination.';

export const ReportsView: React.FC<ReportsViewProps> = ({ website }) => {
  const [reports, setReports] = useState<MonthlyReport[]>(() => sortReports(storage.getMonthlyReports(website.id)));
  const [activeId, setActiveId] = useState<string | null>(() => sortReports(storage.getMonthlyReports(website.id))[0]?.id || null);
  const [profiles, setProfiles] = useState<StoredCompanyProfile[]>(() => storage.getCompanyProfiles());
  const customDesigns = useMemo(() => storage.getReportDesigns(), []);
  const allDesigns = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [customTab, setCustomTab] = useState<CustomizerTab>('content');
  const [pdfMenu, setPdfMenu] = useState(false);
  const pdfMenuRef = useRef<HTMLDivElement>(null);

  // Generate form
  const [showGenerate, setShowGenerate] = useState(false);
  const [targetMonth, setTargetMonth] = useState(() => prevMonth());
  const [clientName, setClientName] = useState('');
  const [preparedBy, setPreparedBy] = useState('');
  const [customIntro, setCustomIntro] = useState('');
  const [topLimit, setTopLimit] = useState(10);
  const [genProfileId, setGenProfileId] = useState('');
  const [genDesignId, setGenDesignId] = useState('');

  const reload = (preferId?: string | null) => {
    const list = sortReports(storage.getMonthlyReports(website.id));
    setReports(list);
    setActiveId(cur => {
      const want = preferId !== undefined ? preferId : cur;
      return want && list.some(r => r.id === want) ? want : list[0]?.id || null;
    });
  };

  useEffect(() => {
    reload(null);
    setProfiles(storage.getCompanyProfiles());
    setShowCustomize(false);
    setConfirmDeleteId(null);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website.id]);

  // Close the PDF menu on outside click or Escape.
  useEffect(() => {
    if (!pdfMenu) return;
    const onDown = (e: MouseEvent) => {
      if (pdfMenuRef.current && !pdfMenuRef.current.contains(e.target as Node)) setPdfMenu(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setPdfMenu(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pdfMenu]);

  const active = reports.find(r => r.id === activeId) || null;
  const activeOk = active && isCurrentReport(active) ? active : null;
  const defaultProfile = profiles.find(p => p.isDefault) || profiles[0];
  /** Company used to render a report: its chosen profile, else the default profile. */
  const companyFor = (rep: MonthlyReport) => storage.getCompanyProfile(rep.config.companyProfileId);
  const activeProfileId = activeOk?.config.companyProfileId;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const company = useMemo(() => (activeOk ? storage.getCompanyProfile(activeProfileId) : defaultProfile), [activeProfileId, profiles, !!activeOk]);
  const companyEmpty = profiles.length <= 1 && !defaultProfile.name.trim() && !defaultProfile.logoUrl.trim();

  const openGenerate = () => {
    const last = reports.find(isCurrentReport);
    setTargetMonth(prevMonth());
    setClientName('');
    setPreparedBy('');
    setCustomIntro('');
    setTopLimit(last?.config.topLimit || 10);
    setProfiles(storage.getCompanyProfiles());
    pickGenDefaults(prevMonth());
    setShowGenerate(true);
  };

  /** Profile and design preselected in the generate form: the existing report's choice for that month, else the default profile's. */
  const pickGenDefaults = (month: string) => {
    const existing = reports.find(r => r.id === reportIdFor(month, website.id) && isCurrentReport(r));
    const p = storage.getCompanyProfile(existing?.config.companyProfileId);
    setGenProfileId(p.id);
    setGenDesignId(resolveDesign(existing?.config.designId || p.defaultDesignId || DEFAULT_REPORT_DESIGN_ID, customDesigns).id);
  };

  const runGenerate = async (month: string, cfg?: Partial<ReportConfig>, reportId?: string) => {
    setError('');
    setBusyId(reportId || reportIdFor(month, website.id));
    try {
      const rep = await generateReportSnapshot(website, month, cfg, reportId ? { reportId } : {});
      reload(rep.id);
      return rep;
    } catch (err: any) {
      console.error('Failed to generate report:', err);
      setError(err?.message || 'The report could not be generated.');
      return null;
    } finally {
      setBusyId(null);
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cfg: Partial<ReportConfig> = { topLimit, companyProfileId: genProfileId, designId: genDesignId };
    if (clientName.trim()) cfg.clientName = clientName.trim();
    if (preparedBy.trim()) cfg.preparedBy = preparedBy.trim();
    if (customIntro.trim()) cfg.customIntro = customIntro.trim();
    const rep = await runGenerate(targetMonth, cfg);
    if (rep) {
      setShowGenerate(false);
      // Open the customizer so metrics, keywords and pages can be excluded right away.
      setCustomTab('content');
      setShowCustomize(true);
    }
  };

  const handleDelete = (id: string) => {
    storage.deleteMonthlyReport(id);
    setConfirmDeleteId(null);
    reload(activeId === id ? null : activeId);
  };

  const handleDuplicate = (rep: MonthlyReport) => {
    if (!isCurrentReport(rep)) return;
    const copy = duplicateReport(rep);
    reload(copy.id);
  };

  /** Save a change to the active report's config (notes, sections, order, design, branding, exclusions, PDF). */
  const updateActive = (patch: Partial<ReportConfig>, title?: string) => {
    if (!activeOk) return;
    const next: MonthlyReport = {
      ...activeOk,
      title: title !== undefined ? title : activeOk.title,
      config: { ...activeOk.config, ...patch, notes: { ...activeOk.config.notes, ...(patch.notes || {}) } }
    };
    storage.saveMonthlyReport(next);
    setReports(list => list.map(r => (r.id === next.id ? next : r)));
  };

  const exported = (format: string, rep: MonthlyReport) => logActivity('report_exported', `${format}: ${cleanTitle(rep.title)} (${monthLabel(rep.month)})`, website.id);
  const exportHtml = () => {
    if (!activeOk) return;
    download(buildReportHtml(activeOk, website, companyFor(activeOk), { designs: customDesigns, pdf: activeOk.config.pdf }), `${reportFileBase(activeOk, website)}.html`, 'text/html;charset=utf-8');
    exported('HTML', activeOk);
  };
  const exportCsv = () => {
    if (!activeOk) return;
    download(buildReportCsv(activeOk, website), `${reportFileBase(activeOk, website)}.csv`, 'text/csv;charset=utf-8');
    exported('CSV', activeOk);
  };
  const exportPdf = (pdf: ReportPdfOptions) => {
    setPdfMenu(false);
    if (!activeOk) return;
    printReportPdf(buildReportHtml(activeOk, website, companyFor(activeOk), { designs: customDesigns, pdf }), pdf);
    exported(`PDF (${pdf.orientation}${pdf.pageBreaks ? '' : ', continuous'})`, activeOk);
  };
  const activePdf = activeOk?.config.pdf || DEFAULT_REPORT_PDF;

  const genProfile = profiles.find(p => p.id === genProfileId) || defaultProfile;

  const existingForMonth = reports.find(r => r.id === reportIdFor(targetMonth, website.id));

  return (
    <div className="space-y-6 min-w-0">
      {/* Header */}
      <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-xs space-y-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <FileText className="w-5 h-5 text-blue-600 shrink-0" />
            Monthly SEO Reports
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Client-ready monthly reports for {website.domain}, built from the Google Analytics, Search Console, ranking and activity data stored for this site.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap pt-3 border-t border-slate-100">
          <button onClick={openGenerate} className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white shadow-xs transition-all">
            <Plus className="w-3.5 h-3.5" />
            Generate report
          </button>
          {activeOk && (
            <>
              <button onClick={() => setShowCustomize(v => !v)} className={`${btn} ${showCustomize ? 'bg-blue-50 border-blue-300 text-blue-800' : ''}`}>
                <Sliders className="w-3.5 h-3.5 text-blue-600" />
                Customize
              </button>
              <div className="relative" ref={pdfMenuRef}>
                <button
                  onClick={() => setPdfMenu(v => !v)}
                  className={`${btn} ${pdfMenu ? 'bg-blue-50 border-blue-300' : ''}`}
                  title={PDF_TIP}
                  aria-haspopup="menu"
                  aria-expanded={pdfMenu}
                >
                  <FileDown className="w-3.5 h-3.5 text-blue-600" />
                  Download PDF
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                </button>
                {pdfMenu && (
                  <div role="menu" aria-label="Download PDF" className="absolute left-0 top-full mt-1.5 z-30 w-72 max-w-[calc(100vw-2.5rem)] bg-white border border-slate-200 rounded-xl shadow-lg p-1.5">
                    {PDF_CHOICES.map(c => {
                      const opts = c.opts(activePdf);
                      const isDefault = pdfKey(activePdf) === c.key;
                      return (
                        <button key={c.key} role="menuitem" data-pdf={c.key} onClick={() => exportPdf(opts)} title={PDF_TIP} className="w-full text-left flex items-start gap-2 px-2.5 py-2 rounded-lg hover:bg-slate-50 text-xs">
                          <FileDown className="w-3.5 h-3.5 text-blue-600 mt-0.5 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-slate-800">{c.label}</span>
                            <span className="block text-[10px] text-slate-500">{c.hint}</span>
                          </span>
                          {isDefault && (
                            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold uppercase text-emerald-700 bg-emerald-50 rounded-full px-1.5 py-0.5 whitespace-nowrap shrink-0">
                              <Check className="w-2.5 h-2.5" />
                              Default
                            </span>
                          )}
                        </button>
                      );
                    })}
                    <p className="px-2.5 pt-1.5 pb-1 mt-1 border-t border-slate-100 text-[10px] text-slate-500">Opens the print dialog; choose “Save as PDF”. The default is set in Customize → PDF.</p>
                  </div>
                )}
              </div>
              <button onClick={exportHtml} className={btn} title="Self-contained HTML file">
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                HTML
              </button>
              <button onClick={exportCsv} className={btn} title="Key tables as CSV">
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                CSV
              </button>
            </>
          )}
        </div>
      </div>

      {error && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="p-1 rounded-lg hover:bg-rose-100" aria-label="Dismiss">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {companyEmpty && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-2xl text-xs text-blue-900 flex flex-col sm:flex-row sm:items-center gap-2">
          <Building2 className="w-4 h-4 shrink-0 text-blue-600" />
          <span className="flex-1">Add your company name, logo and contact details so they appear on every report.</span>
          <button
            onClick={() => (window.location.hash = `#/settings?site=${encodeURIComponent(website.id)}&section=company`)}
            className="px-3 py-1.5 bg-white border border-blue-300 rounded-xl font-bold text-blue-800 hover:bg-blue-100 self-start sm:self-auto"
          >
            Settings → Company
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 min-w-0">
        {/* Report list */}
        <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-4 space-y-3 shadow-xs self-start min-w-0">
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">Reports ({reports.length})</div>
          {reports.length === 0 ? (
            <div className="text-xs text-slate-400 p-4 text-center">No reports yet. Generate one for last month to get started.</div>
          ) : (
            <div className="space-y-2 max-h-[60vh] lg:max-h-none overflow-y-auto">
              {reports.map(rep => {
                const ok = isCurrentReport(rep);
                const isActive = rep.id === activeId;
                const busy = busyId === rep.id;
                return (
                  <div
                    key={rep.id}
                    className={`rounded-xl border text-xs transition-all ${isActive ? 'bg-blue-50 border-blue-300' : 'bg-slate-50 border-slate-200 hover:bg-slate-100'}`}
                  >
                    <button type="button" onClick={() => setActiveId(rep.id)} className="w-full text-left p-3 pb-1.5 min-w-0">
                      <div className="font-bold text-slate-900 truncate">{monthLabel(rep.month)}</div>
                      <div className="text-[10px] text-slate-500 truncate" title={cleanTitle(rep.title)}>
                        {cleanTitle(rep.title)}
                      </div>
                      <div className="text-[10px] text-slate-500 mt-0.5">
                        Generated {new Date(rep.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        {ok ? ` · ${reportHeadline(rep)}` : ' · old format'}
                      </div>
                    </button>
                    <div className="flex items-center gap-0.5 px-2 pb-2">
                      {confirmDeleteId === rep.id ? (
                        <>
                          <span className="text-[10px] font-bold text-rose-700 mr-auto pl-1">Delete this report?</span>
                          <button onClick={() => handleDelete(rep.id)} className="px-2 py-1 rounded-lg bg-rose-600 text-white text-[10px] font-bold">
                            Delete
                          </button>
                          <button onClick={() => setConfirmDeleteId(null)} className="px-2 py-1 rounded-lg bg-white border border-slate-300 text-[10px] font-bold text-slate-600">
                            Keep
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => runGenerate(rep.month, undefined, rep.id)}
                            disabled={!!busyId}
                            className="p-1.5 text-slate-500 hover:text-blue-700 rounded-lg hover:bg-white disabled:opacity-50"
                            title="Regenerate with the latest data (keeps notes and section settings)"
                          >
                            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                          </button>
                          {ok && (
                            <button onClick={() => handleDuplicate(rep)} className="p-1.5 text-slate-500 hover:text-blue-700 rounded-lg hover:bg-white" title="Duplicate">
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button onClick={() => setConfirmDeleteId(rep.id)} className="p-1.5 text-slate-500 hover:text-rose-600 rounded-lg hover:bg-white ml-auto" title="Delete">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Viewer */}
        <div className="lg:col-span-3 space-y-4 min-w-0">
          {activeOk && showCustomize && (
            <ReportCustomizer
              report={activeOk}
              website={website}
              profiles={profiles}
              customDesigns={customDesigns}
              onChange={updateActive}
              onPdf={exportPdf}
              onClose={() => setShowCustomize(false)}
              tab={customTab}
              onTabChange={setCustomTab}
            />
          )}

          {activeOk ? (
            <ReportViewer report={activeOk} website={website} company={company} designs={customDesigns} onNoteChange={(id, text) => updateActive({ notes: { [id]: text } })} />
          ) : active ? (
            <div className="p-6 sm:p-8 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-600 shadow-xs space-y-3">
              <AlertCircle className="w-6 h-6 text-amber-500 mx-auto" />
              <div>
                The {monthLabel(active.month)} report was created with an older version of Sitelift and can’t be shown in the new format. Regenerate it to rebuild it from the stored data.
              </div>
              <button
                onClick={() => runGenerate(active.month, undefined, active.id)}
                disabled={!!busyId}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 rounded-xl text-xs font-bold text-white disabled:opacity-50"
              >
                {busyId === active.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Regenerate
              </button>
            </div>
          ) : (
            <div className="p-10 bg-white border border-slate-200 rounded-2xl text-center text-xs text-slate-500 shadow-xs">Select a report, or generate one.</div>
          )}
        </div>
      </div>

      {/* Generate modal */}
      {showGenerate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl p-4 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileText className="w-4 h-4 text-blue-600" />
                Generate monthly report
              </h3>
              <button onClick={() => setShowGenerate(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleGenerate} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Month</label>
                  <select
                    value={targetMonth}
                    onChange={e => {
                      setTargetMonth(e.target.value);
                      pickGenDefaults(e.target.value);
                    }}
                    className={inputCls}
                  >
                    {recentMonths(13).map(m => (
                      <option key={m} value={m}>
                        {monthLabel(m)}
                        {m === currentMonth() ? ' (month to date)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Rows per table</label>
                  <select value={topLimit} onChange={e => setTopLimit(Number(e.target.value))} className={inputCls}>
                    {[5, 10, 15, 20, 25].map(n => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {existingForMonth && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
                  A report for {monthLabel(targetMonth)} already exists. Generating replaces its figures; its notes, sections and settings are kept unless you fill in the fields below.
                </div>
              )}

              <div>
                <label htmlFor="gen-profile" className="block text-slate-700 font-bold mb-1">Company profile</label>
                <select
                  id="gen-profile"
                  value={genProfile.id}
                  onChange={e => {
                    const p = profiles.find(x => x.id === e.target.value) || defaultProfile;
                    setGenProfileId(p.id);
                    setGenDesignId(resolveDesign(p.defaultDesignId || DEFAULT_REPORT_DESIGN_ID, customDesigns).id);
                  }}
                  className={inputCls}
                >
                  {profiles.map(p => (
                    <option key={p.id} value={p.id}>
                      {profileLabel(p)}
                      {p.isDefault ? ' (default)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="text-slate-700 font-bold mb-1">Design</div>
                <DesignPicker name="Report design" designs={allDesigns} value={genDesignId} onChange={setGenDesignId} brandingFor={d => resolveBranding(d, genProfile)} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Client name</label>
                  <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder={website.name} className={inputCls} maxLength={160} />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Prepared by</label>
                  <input value={preparedBy} onChange={e => setPreparedBy(e.target.value)} placeholder={genProfile.preparedBy || 'From the company profile'} className={inputCls} maxLength={160} />
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-bold mb-1">Introduction</label>
                <textarea
                  value={customIntro}
                  onChange={e => setCustomIntro(e.target.value)}
                  rows={3}
                  placeholder={`Leave empty for the default: “This report covers search visibility, website traffic, keyword rankings and the SEO work completed for ${website.domain}…”`}
                  className={inputCls}
                  maxLength={2000}
                />
              </div>

              <p className="text-[11px] text-slate-500">
                Name, logos, contact details and footer come from the company profile (Settings → Company). After generating you can change sections, branding and the design, and exclude metrics, keywords or pages.
              </p>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setShowGenerate(false)} className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-semibold">
                  Cancel
                </button>
                <button type="submit" disabled={!!busyId} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold flex items-center gap-1.5 disabled:opacity-60">
                  {busyId ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                  {busyId ? 'Building report…' : 'Generate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
