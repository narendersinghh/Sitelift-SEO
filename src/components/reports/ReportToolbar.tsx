import React from 'react';
import { Loader2, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react';
import { MonthlyReport } from '../../types';
import { DEFAULT_REPORT_PDF, isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { cleanTitle } from './reportShared';
import { headlineFigures, reportBadges, shortDate } from './reportStatus';
import { ReportDownload } from './reportExport';
import { DownloadMenu } from './DownloadMenu';
import { Badge, btn } from './reportUi';

/** Header of the selected report with the one action bar: Customize, Download, Regenerate, Delete. */
export const ReportToolbar: React.FC<{
  report: MonthlyReport;
  latestId: string | null;
  designName?: string;
  customizing: boolean;
  onCustomize: () => void;
  customizeRef?: React.Ref<HTMLButtonElement>;
  onDownload: (d: ReportDownload) => void;
  onRegenerate: () => void;
  regenerating: boolean;
  busy: boolean;
  onDelete: () => void;
}> = ({ report, latestId, designName, customizing, onCustomize, customizeRef, onDownload, onRegenerate, regenerating, busy, onDelete }) => {
  const current = isCurrentReport(report);
  const meta = [`Generated ${shortDate(report.createdAt)}`, current ? headlineFigures(report) : '', designName ? `${designName} design` : ''].filter(Boolean);

  return (
    <div className="@container bg-white border border-slate-200 rounded-2xl shadow-xs p-3 sm:p-4 min-w-0">
      <div className="flex flex-col @2xl:flex-row @2xl:items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-tight">{monthLabel(report.month)}</h2>
            {reportBadges(report, latestId).map(b => (
              <Badge key={b.label} tone={b.tone} title={b.title}>
                {b.label}
              </Badge>
            ))}
          </div>
          <p className="text-xs text-slate-600 mt-0.5 truncate" title={cleanTitle(report.title)}>
            {cleanTitle(report.title)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">{meta.join(' · ')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2" aria-label="Report actions" role="group">
          {current && (
            <>
              <button ref={customizeRef} type="button" onClick={onCustomize} aria-pressed={customizing} className={btn(customizing ? 'pressed' : 'secondary')}>
                <SlidersHorizontal className="w-4 h-4 text-blue-600" aria-hidden="true" />
                Customize
              </button>
              <DownloadMenu pdf={report.config.pdf || DEFAULT_REPORT_PDF} onDownload={onDownload} />
            </>
          )}
          <button
            type="button"
            onClick={onRegenerate}
            disabled={busy}
            className={`${btn('secondary')} max-sm:w-9 max-sm:px-0`}
            title="Rebuild from the latest Google, ranking and activity data. Notes and settings are kept."
            aria-label="Regenerate report"
          >
            {regenerating ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-4 h-4 text-blue-600" aria-hidden="true" />}
            <span className="max-sm:sr-only">{regenerating ? 'Regenerating…' : 'Regenerate'}</span>
          </button>
          <button type="button" onClick={onDelete} disabled={busy} className={btn('dangerGhost', 'icon')} title="Delete report" aria-label="Delete report">
            <Trash2 className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
