import React, { useMemo, useState } from 'react';
import { Building2, FilePen, Plus, Search, X } from 'lucide-react';
import { MonthlyReport, Website } from '../../types';
import { isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { cleanTitle } from './reportShared';
import { toneLabel } from './reportStatus';
import { MonthlyReportsApi } from './useMonthlyReports';
import { ReportList, ReportRowActions } from './ReportList';
import { ReportEmptyState } from './ReportStates';
import { DeleteReportDialog } from './DeleteReportDialog';
import { inputCls } from './brandingControls';
import { Callout, btn } from './reportUi';

type ToneFilter = 'all' | 'standard' | 'positive';

/** Shown when the user left the builder with unsaved changes (the draft is kept in memory). */
export interface UnsavedDraftInfo {
  label: string;
  onResume: () => void;
  onDiscard: () => void;
}

/** `#/reports`: the reports created for the current website, with search, a tone filter and row actions. */
export const ReportListPage: React.FC<{
  website: Website;
  api: MonthlyReportsApi;
  onCreate: () => void;
  onView: (rep: MonthlyReport) => void;
  onEdit: (rep: MonthlyReport) => void;
  unsavedDraft?: UnsavedDraftInfo | null;
  /** The user may change reports; otherwise the list is view and download only. */
  canEdit: boolean;
  /** The user may change company profiles. */
  canSettings: boolean;
}> = ({ website, api, onCreate, onView, onEdit, unsavedDraft, canEdit, canSettings }) => {
  const [query, setQuery] = useState('');
  const [tone, setTone] = useState<ToneFilter>('all');
  const [toDelete, setToDelete] = useState<MonthlyReport | null>(null);
  const { reports, notice } = api;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reports.filter(r => {
      if (tone !== 'all' && (!isCurrentReport(r) || toneLabel(r).toLowerCase() !== tone)) return false;
      if (!q) return true;
      return [monthLabel(r.month), r.month, cleanTitle(r.title)].some(t => t.toLowerCase().includes(q));
    });
  }, [reports, query, tone]);

  const defaultProfile = api.profiles.find(p => p.isDefault) || api.profiles[0];
  const companyEmpty = api.profiles.length <= 1 && !!defaultProfile && !defaultProfile.name.trim() && !defaultProfile.logoUrl.trim();
  const positiveCount = reports.filter(r => isCurrentReport(r) && r.config.tone === 'positive').length;

  const actions: ReportRowActions = {
    onView,
    onEdit,
    onDownload: (rep, d) => api.download(rep, d),
    onDuplicate: api.duplicate,
    onDelete: setToDelete,
    onRebuild: rep => void api.rebuild(rep)
  };

  return (
    <div className="space-y-5 min-w-0">
      <header className="flex flex-col sm:flex-row sm:items-end gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Monthly reports</h1>
          <p className="text-sm text-slate-500 mt-1">
            {canEdit
              ? `Client-ready SEO reports for ${website.domain}. Create one, customize what it shows, then view or download it.`
              : `Client-ready SEO reports for ${website.domain}. Open a report to view or download it.`}
          </p>
          {!canEdit && (
            <p className="text-[11px] text-slate-400 mt-1" data-testid="view-only-hint">
              View only: your access level cannot change reports.
            </p>
          )}
        </div>
        {canEdit && (
          <button type="button" onClick={onCreate} className={`${btn('primary')} max-sm:w-full`} data-testid="create-report">
            <Plus className="w-4 h-4" aria-hidden="true" />
            Create report
          </button>
        )}
      </header>

      {notice && (
        <Callout tone={notice.tone === 'error' ? 'error' : 'success'} role={notice.tone === 'error' ? 'alert' : 'status'} onDismiss={() => api.setNotice(null)}>
          {notice.text}
        </Callout>
      )}
      {unsavedDraft && canEdit && (
        <Callout
          tone="warn"
          title="You have an unsaved report"
          actions={
            <>
              <button type="button" onClick={unsavedDraft.onResume} className={btn('secondary', 'sm')}>
                <FilePen className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                Continue editing
              </button>
              <button type="button" onClick={unsavedDraft.onDiscard} className={btn('ghost', 'sm')}>
                Discard it
              </button>
            </>
          }
        >
          {unsavedDraft.label} was left without saving.
        </Callout>
      )}
      {companyEmpty && canSettings && (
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
          Your company name, logos and contact details appear on every report.
        </Callout>
      )}

      {reports.length === 0 ? (
        <ReportEmptyState website={website} onCreate={canEdit ? onCreate : undefined} />
      ) : (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
            <div className="relative w-full sm:max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="Search by month or title"
                aria-label="Search reports"
                className={`${inputCls} !pl-9 !bg-white h-9`}
              />
            </div>
            <CapsuleTabs<ToneFilter>
              ariaLabel="Filter by tone"
              value={tone}
              onChange={setTone}
              tabs={[
                { id: 'all', label: 'All', count: reports.length },
                { id: 'standard', label: 'Standard' },
                { id: 'positive', label: 'Positive', count: positiveCount || undefined }
              ]}
            />
          </div>
          {shown.length ? (
            <ReportList
              reports={shown}
              latestId={api.latestId}
              companyFor={api.companyFor}
              designs={api.customDesigns}
              highlightId={notice?.id}
              rebuilding={api.rebuilding}
              actions={actions}
              canEdit={canEdit}
            />
          ) : (
            <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
              <p className="text-sm text-slate-600">No reports match these filters.</p>
              <button
                type="button"
                className={btn('secondary', 'sm')}
                onClick={() => {
                  setQuery('');
                  setTone('all');
                }}
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Clear filters
              </button>
            </div>
          )}
        </>
      )}

      {toDelete && (
        <DeleteReportDialog
          report={toDelete}
          onClose={() => setToDelete(null)}
          onConfirm={() => {
            api.remove(toDelete);
            setToDelete(null);
          }}
        />
      )}
    </div>
  );
};
