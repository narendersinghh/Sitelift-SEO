import React, { useEffect, useRef, useState } from 'react';
import { Building2, Plus, SlidersHorizontal } from 'lucide-react';
import { MonthlyReport, Website } from '../types';
import { prevMonth } from '../utils/dates';
import { useMonthlyReports } from './reports/useMonthlyReports';
import { ReportList } from './reports/ReportList';
import { ReportToolbar } from './reports/ReportToolbar';
import { ReportViewer } from './reports/ReportViewer';
import { CustomizePanel } from './reports/CustomizePanel';
import { CustomizeTab } from './reports/customizeTypes';
import { GenerateReportDialog } from './reports/GenerateReportDialog';
import { DeleteReportDialog } from './reports/DeleteReportDialog';
import { DataGapCallout, OldFormatState, ReportEmptyState } from './reports/ReportStates';
import { resolveDesign } from './reports/themes';
import { Callout, btn } from './reports/reportUi';

interface ReportsViewProps {
  website: Website;
}

/** Monthly reports screen: report list, the selected report with its action bar, and the customize panel. */
export const ReportsView: React.FC<ReportsViewProps> = ({ website }) => {
  const r = useMonthlyReports(website);
  const [customizing, setCustomizing] = useState(false);
  const [customTab, setCustomTab] = useState<CustomizeTab>('content');
  /** Month preselected in the generate dialog; null while the dialog is closed. */
  const [generateMonth, setGenerateMonth] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<MonthlyReport | null>(null);
  const customizeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setCustomizing(false);
    setGenerateMonth(null);
    setToDelete(null);
  }, [website.id]);

  // Old-format reports cannot be customized.
  const canCustomize = !!r.report;
  useEffect(() => {
    if (!canCustomize) setCustomizing(false);
  }, [canCustomize]);

  const lastMonth = prevMonth();
  const missingMonth = r.reports.some(x => x.month === lastMonth) ? null : lastMonth;
  const isBusy = !!r.busy;
  const generating = r.busy?.action === 'generate';
  const regeneratingActive = r.busy?.action === 'regenerate' && r.busy.id === r.active?.id;
  const defaultProfile = r.profiles.find(p => p.isDefault) || r.profiles[0];
  const companyEmpty = r.profiles.length <= 1 && !defaultProfile.name.trim() && !defaultProfile.logoUrl.trim();
  const designName = r.report ? resolveDesign(r.report.config.designId || r.company.defaultDesignId, r.customDesigns).name : undefined;

  const openGenerate = (month = lastMonth) => {
    r.refreshProfiles();
    setGenerateMonth(month);
  };
  const openCustomize = () => {
    r.refreshProfiles();
    setCustomizing(true);
  };
  const closeCustomize = () => {
    setCustomizing(false);
    requestAnimationFrame(() => customizeRef.current?.focus());
  };

  return (
    <div className="space-y-5 min-w-0">
      <header className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Monthly reports</h1>
          <p className="text-sm text-slate-500 mt-1">Client-ready SEO reports for {website.domain}, built from Google Analytics, Search Console, rankings and your logged work.</p>
        </div>
        <button type="button" onClick={() => openGenerate()} className={`${btn('primary')} max-sm:w-full`}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          Generate report
        </button>
      </header>

      {r.error && (
        <Callout tone="error" role="alert" title="The report could not be generated" onDismiss={r.clearError}>
          {r.error}
        </Callout>
      )}
      {r.notice && (
        <Callout
          tone="success"
          role="status"
          onDismiss={r.clearNotice}
          actions={
            r.report && !customizing ? (
              <button type="button" onClick={openCustomize} className={btn('secondary', 'sm')}>
                <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                Customize
              </button>
            ) : undefined
          }
        >
          {r.notice}
        </Callout>
      )}
      {companyEmpty && (
        <Callout
          tone="info"
          title="Add your agency details"
          actions={
            <a href={`#/settings?site=${encodeURIComponent(website.id)}&section=company`} className={btn('secondary', 'sm')}>
              <Building2 className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Open company settings
            </a>
          }
        >
          Your company name, logo and contact details appear on every report.
        </Callout>
      )}

      {r.reports.length === 0 ? (
        <ReportEmptyState website={website} month={lastMonth} generating={generating} onGenerate={() => r.generate(lastMonth)} onOptions={() => openGenerate()} />
      ) : (
        <div
          className={`grid grid-cols-1 gap-5 items-start min-w-0 ${
            customizing ? 'lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_400px]' : 'lg:grid-cols-[250px_minmax(0,1fr)]'
          }`}
        >
          {!customizing && (
            <ReportList
              reports={r.reports}
              activeId={r.active?.id ?? null}
              latestId={r.latestId}
              busy={r.busy}
              missingMonth={missingMonth}
              onGenerateMonth={m => r.generate(m)}
              onSelect={r.select}
              onRegenerate={r.regenerate}
              onDuplicate={r.duplicate}
              onDelete={setToDelete}
            />
          )}

          <div className="space-y-4 min-w-0">
            {r.active && (
              <div className="lg:sticky lg:top-[72px] lg:-mt-4 lg:pt-4 lg:bg-[#f0f5fa] z-20">
                <ReportToolbar
                  report={r.active}
                  latestId={r.latestId}
                  designName={designName}
                  customizing={customizing}
                  onCustomize={customizing ? closeCustomize : openCustomize}
                  customizeRef={customizeRef}
                  onDownload={r.download}
                  onRegenerate={() => r.active && r.regenerate(r.active)}
                  regenerating={regeneratingActive}
                  busy={isBusy}
                  onDelete={() => setToDelete(r.active)}
                />
              </div>
            )}
            {r.report ? (
              <>
                <DataGapCallout report={r.report} busy={isBusy} onRegenerate={() => r.report && r.regenerate(r.report)} />
                <ReportViewer report={r.report} website={website} company={r.company} designs={r.customDesigns} onNoteChange={(id, text) => r.update({ notes: { [id]: text } })} />
              </>
            ) : (
              r.active && (
                <OldFormatState
                  report={r.active}
                  regenerating={regeneratingActive}
                  busy={isBusy}
                  onRegenerate={() => r.active && r.regenerate(r.active)}
                  onDelete={() => setToDelete(r.active)}
                />
              )
            )}
          </div>

          {customizing && r.report && (
            <CustomizePanel
              report={r.report}
              website={website}
              onChange={r.update}
              profiles={r.profiles}
              customDesigns={r.customDesigns}
              company={r.company}
              onPdf={pdf => r.download({ kind: 'pdf', pdf })}
              onClose={closeCustomize}
              tab={customTab}
              onTabChange={setCustomTab}
            />
          )}
        </div>
      )}

      {generateMonth && (
        <GenerateReportDialog
          website={website}
          reports={r.reports}
          profiles={r.profiles}
          customDesigns={r.customDesigns}
          initialMonth={generateMonth}
          generating={generating}
          onGenerate={async (month, cfg, mode) => !!(await r.generate(month, cfg, mode))}
          onClose={() => setGenerateMonth(null)}
        />
      )}
      {toDelete && (
        <DeleteReportDialog
          report={toDelete}
          onClose={() => setToDelete(null)}
          onConfirm={() => {
            r.remove(toDelete);
            setToDelete(null);
          }}
        />
      )}
    </div>
  );
};
