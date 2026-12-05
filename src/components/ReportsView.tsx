import React, { useEffect, useMemo, useState } from 'react';
import {
  FileText,
  Plus,
  Printer,
  Download,
  Trash2,
  RefreshCw,
  Copy,
  Sliders,
  FileSpreadsheet,
  ChevronUp,
  ChevronDown,
  GripVertical,
  Building2,
  AlertCircle,
  X,
  Loader2
} from 'lucide-react';
import { Website, MonthlyReport, ReportConfig, ReportSectionId } from '../types';
import { storage } from '../services/storage';
import {
  generateReportSnapshot,
  duplicateReport,
  isCurrentReport,
  reportIdFor,
  normalizeReportConfig,
  REPORT_SECTIONS,
  defaultReportTitle
} from '../services/reportGenerator';
import { prevMonth, recentMonths, monthLabel, currentMonth } from '../utils/dates';
import { ReportViewer } from './reports/ReportViewer';
import { buildReportHtml, buildReportCsv, reportFileBase, reportHeadline } from './reports/reportHtml';
import { cleanTitle } from './reports/reportShared';

interface ReportsViewProps {
  website: Website;
}

const sortReports = (list: MonthlyReport[]) =>
  [...list].sort((a, b) => b.month.localeCompare(a.month) || String(b.createdAt).localeCompare(String(a.createdAt)));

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

/** Print the self-contained report document through a hidden iframe (A4 print CSS, no app chrome). */
const printHtml = (html: string) => {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;';
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    iframe.remove();
  };
  iframe.onload = () => {
    const w = iframe.contentWindow;
    if (!w) return cleanup();
    w.addEventListener('afterprint', () => setTimeout(cleanup, 500));
    setTimeout(() => {
      w.focus();
      w.print();
    }, 100);
    setTimeout(cleanup, 120000);
  };
  // The standalone file has its own Print button; drop it here (the app prints directly, and the app's CSP blocks inline handlers).
  iframe.srcdoc = html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '');
  document.body.appendChild(iframe);
};

const btn = 'flex items-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 shadow-xs transition-all disabled:opacity-50';
const inputCls = 'w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-xs focus:bg-white focus:border-blue-500 focus:outline-none';

export const ReportsView: React.FC<ReportsViewProps> = ({ website }) => {
  const [reports, setReports] = useState<MonthlyReport[]>(() => sortReports(storage.getMonthlyReports(website.id)));
  const [activeId, setActiveId] = useState<string | null>(() => sortReports(storage.getMonthlyReports(website.id))[0]?.id || null);
  const company = useMemo(() => storage.getCompanyProfile(), []);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [dragId, setDragId] = useState<ReportSectionId | null>(null);

  // Generate form
  const [showGenerate, setShowGenerate] = useState(false);
  const [targetMonth, setTargetMonth] = useState(() => prevMonth());
  const [clientName, setClientName] = useState('');
  const [preparedBy, setPreparedBy] = useState('');
  const [customIntro, setCustomIntro] = useState('');
  const [topLimit, setTopLimit] = useState(10);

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
    setShowCustomize(false);
    setConfirmDeleteId(null);
    setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website.id]);

  const active = reports.find(r => r.id === activeId) || null;
  const activeOk = active && isCurrentReport(active) ? active : null;
  const companyEmpty = !company.name.trim() && !company.logoUrl.trim();

  const openGenerate = () => {
    const last = reports.find(isCurrentReport);
    setTargetMonth(prevMonth());
    setClientName('');
    setPreparedBy('');
    setCustomIntro('');
    setTopLimit(last?.config.topLimit || 10);
    setShowGenerate(true);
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
    const cfg: Partial<ReportConfig> = { topLimit };
    if (clientName.trim()) cfg.clientName = clientName.trim();
    if (preparedBy.trim()) cfg.preparedBy = preparedBy.trim();
    if (customIntro.trim()) cfg.customIntro = customIntro.trim();
    const rep = await runGenerate(targetMonth, cfg);
    if (rep) setShowGenerate(false);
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

  /** Save a change to the active report's config (notes, sections, order, overrides). */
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

  const moveSection = (id: ReportSectionId, to: number) => {
    if (!activeOk) return;
    const order = activeOk.config.sectionOrder.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
    updateActive({ sectionOrder: order });
  };

  const exportHtml = () => activeOk && download(buildReportHtml(activeOk, website, storage.getCompanyProfile()), `${reportFileBase(activeOk, website)}.html`, 'text/html;charset=utf-8');
  const exportCsv = () => activeOk && download(buildReportCsv(activeOk, website), `${reportFileBase(activeOk, website)}.csv`, 'text/csv;charset=utf-8');
  const print = () => activeOk && printHtml(buildReportHtml(activeOk, website, storage.getCompanyProfile()));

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
              <button onClick={print} className={btn} title="Opens the print dialog; choose “Save as PDF” to create a PDF">
                <Printer className="w-3.5 h-3.5 text-blue-600" />
                Print / Save as PDF
              </button>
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
            <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-600" /> Customize report
                </div>
                <button onClick={() => setShowCustomize(false)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Close">
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1 text-xs">Report title</label>
                  <input className={inputCls} value={activeOk.title} onChange={e => updateActive({}, e.target.value)} placeholder={defaultReportTitle(activeOk.month)} maxLength={160} />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1 text-xs">Client name</label>
                  <input className={inputCls} value={activeOk.config.clientName || ''} onChange={e => updateActive({ clientName: e.target.value })} placeholder={website.name} maxLength={160} />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1 text-xs">Prepared by</label>
                  <input className={inputCls} value={activeOk.config.preparedBy || ''} onChange={e => updateActive({ preparedBy: e.target.value })} placeholder={company.preparedBy || 'Name'} maxLength={160} />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1 text-xs">Rows per table</label>
                  <select
                    className={inputCls}
                    value={activeOk.config.topLimit}
                    onChange={e => {
                      updateActive({ topLimit: Number(e.target.value) });
                    }}
                  >
                    {[5, 10, 15, 20, 25].map(n => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-slate-500 mt-1">Applies the next time you regenerate.</p>
                </div>
              </div>
              <div>
                <label className="block text-slate-700 font-bold mb-1 text-xs">Introduction</label>
                <textarea
                  className={inputCls}
                  rows={2}
                  value={activeOk.config.customIntro || ''}
                  onChange={e => updateActive({ customIntro: e.target.value })}
                  placeholder="Leave empty to use the default introduction"
                  maxLength={2000}
                />
              </div>
              <div>
                <div className="text-slate-700 font-bold mb-1.5 text-xs">Sections and order</div>
                <p className="text-[11px] text-slate-500 mb-2">Drag to reorder (or use the arrows); untick to leave a section out. Commentary boxes are under each section heading.</p>
                <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {activeOk.config.sectionOrder.map((id, idx) => {
                    const meta = REPORT_SECTIONS.find(s => s.id === id);
                    const on = activeOk.config.sections[id];
                    return (
                      <li
                        key={id}
                        draggable
                        onDragStart={e => {
                          setDragId(id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        onDragOver={e => {
                          if (dragId) e.preventDefault();
                        }}
                        onDrop={e => {
                          e.preventDefault();
                          if (dragId && dragId !== id) moveSection(dragId, activeOk.config.sectionOrder.filter(x => x !== dragId).indexOf(id) + (activeOk.config.sectionOrder.indexOf(dragId) < idx ? 1 : 0));
                          setDragId(null);
                        }}
                        onDragEnd={() => setDragId(null)}
                        className={`flex items-center gap-2 px-2 py-2 text-xs bg-white ${dragId === id ? 'opacity-50' : ''}`}
                      >
                        <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0 hidden sm:block" />
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={e => updateActive({ sections: { ...activeOk.config.sections, [id]: e.target.checked } })}
                          className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
                          aria-label={`Include ${meta?.label}`}
                        />
                        <div className={`min-w-0 flex-1 ${on ? '' : 'opacity-50'}`}>
                          <div className="font-bold text-slate-900 truncate">{meta?.label}</div>
                          <div className="text-[10px] text-slate-500 truncate">{meta?.description}</div>
                        </div>
                        <button onClick={() => moveSection(id, idx - 1)} disabled={idx === 0} className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30" aria-label="Move up">
                          <ChevronUp className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => moveSection(id, idx + 1)}
                          disabled={idx === activeOk.config.sectionOrder.length - 1}
                          className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30"
                          aria-label="Move down"
                        >
                          <ChevronDown className="w-4 h-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <button
                  onClick={() => updateActive({ sections: normalizeReportConfig(null).sections, sectionOrder: normalizeReportConfig(null).sectionOrder })}
                  className="mt-2 text-[11px] font-semibold text-blue-700 hover:underline"
                >
                  Reset sections to default
                </button>
              </div>
            </div>
          )}

          {activeOk ? (
            <ReportViewer report={activeOk} website={website} company={company} onNoteChange={(id, text) => updateActive({ notes: { [id]: text } })} />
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
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-lg p-4 sm:p-6 shadow-2xl space-y-4 max-h-[90vh] overflow-y-auto">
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
                  <select value={targetMonth} onChange={e => setTargetMonth(e.target.value)} className={inputCls}>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Client name</label>
                  <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder={website.name} className={inputCls} maxLength={160} />
                </div>
                <div>
                  <label className="block text-slate-700 font-bold mb-1">Prepared by</label>
                  <input value={preparedBy} onChange={e => setPreparedBy(e.target.value)} placeholder={company.preparedBy || 'From Settings → Company'} className={inputCls} maxLength={160} />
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
                Company name, logo, contact details, brand colour and footer come from Settings → Company. Sections, order and commentary can be changed after generating.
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
