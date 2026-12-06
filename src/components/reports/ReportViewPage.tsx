import React, { useState } from 'react';
import { ArrowLeft, FileQuestion, Pencil } from 'lucide-react';
import { MonthlyReport, Website } from '../../types';
import { isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { cleanTitle } from './reportShared';
import { reportBadges } from './reportStatus';
import { MonthlyReportsApi } from './useMonthlyReports';
import { ReportViewer } from './ReportViewer';
import { DownloadMenu } from './DownloadMenu';
import { DataGapCallout, OldFormatState } from './ReportStates';
import { DeleteReportDialog } from './DeleteReportDialog';
import { Badge, Callout, btn } from './reportUi';

/** `#/reports/view/<id>`: a read-only preview with a slim bar (Back to reports, Edit, Download). */
export const ReportViewPage: React.FC<{
  website: Website;
  api: MonthlyReportsApi;
  report: MonthlyReport | null;
  onBack: () => void;
  onEdit: (rep: MonthlyReport) => void;
  /** The user may change reports (else view and download only). */
  canEdit: boolean;
}> = ({ website, api, report, onBack, onEdit, canEdit }) => {
  const [toDelete, setToDelete] = useState(false);

  if (!report) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-8 sm:p-12 text-center space-y-4" data-testid="report-not-found">
        <FileQuestion className="w-9 h-9 text-slate-400 mx-auto" aria-hidden="true" />
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Report not found</h1>
          <p className="text-sm text-slate-600">It may have been deleted, or it belongs to another website.</p>
        </div>
        <button type="button" onClick={onBack} className={btn('primary')}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to reports
        </button>
      </div>
    );
  }

  const current = isCurrentReport(report);
  const company = api.companyFor(report);
  const badges = reportBadges(report, api.latestId);

  return (
    <div className="space-y-4 min-w-0">
      <div
        role="group"
        aria-label="Report actions"
        className="sticky top-[72px] z-20 -mx-1 px-1 py-2 bg-[#f0f5fa]/95 backdrop-blur-xs flex flex-wrap items-center gap-x-3 gap-y-2 min-w-0"
      >
        <button type="button" onClick={onBack} className={btn('ghost', 'sm')}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Back to reports
        </button>
        <div className="min-w-0 flex-1 basis-56">
          <h1 className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <span className="font-heading font-bold text-base sm:text-lg text-slate-900 whitespace-nowrap">{monthLabel(report.month)}</span>
            <span className="inline-flex flex-wrap items-center gap-1">
              {badges.map(b => (
                <Badge key={b.label} tone={b.tone} title={b.title}>
                  {b.label}
                </Badge>
              ))}
            </span>
          </h1>
          <p className="text-[11px] text-slate-500 truncate">{cleanTitle(report.title)}</p>
        </div>
        {current && (
          <div className="flex items-center gap-2 max-sm:w-full">
            {canEdit && (
              <button type="button" onClick={() => onEdit(report)} className={`${btn('secondary')} max-sm:flex-1`}>
                <Pencil className="w-4 h-4 text-blue-600" aria-hidden="true" />
                Edit
              </button>
            )}
            <DownloadMenu pdf={report.config.pdf || { orientation: 'portrait', pageBreaks: true }} onDownload={d => api.download(report, d)} />
          </div>
        )}
      </div>

      {api.notice?.tone === 'error' && (
        <Callout tone="error" role="alert" onDismiss={() => api.setNotice(null)}>
          {api.notice.text}
        </Callout>
      )}

      {current ? (
        <>
          <DataGapCallout report={report} onRegenerate={canEdit ? () => onEdit(report) : undefined} regenerateLabel="Edit and refresh data" />
          <div className="rounded-2xl overflow-hidden shadow-xs border border-slate-200 bg-white" data-testid="report-preview">
            <ReportViewer report={report} website={website} company={company} designs={api.customDesigns} />
          </div>
        </>
      ) : (
        <OldFormatState
          report={report}
          regenerating={api.rebuilding === report.id}
          busy={!!api.rebuilding}
          onRegenerate={canEdit ? () => void api.rebuild(report) : undefined}
          onDelete={canEdit ? () => setToDelete(true) : undefined}
        />
      )}

      {toDelete && (
        <DeleteReportDialog
          report={report}
          onClose={() => setToDelete(false)}
          onConfirm={() => {
            api.remove(report);
            setToDelete(false);
            onBack();
          }}
        />
      )}
    </div>
  );
};
