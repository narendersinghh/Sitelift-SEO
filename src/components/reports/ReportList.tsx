import React, { useState } from 'react';
import { ChevronDown, Copy, Eye, Loader2, MoreVertical, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { MonthlyReport } from '../../types';
import { isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { groupByYear, headlineFigures, reportBadges, shortDate } from './reportStatus';
import { ReportBusy } from './useMonthlyReports';
import { Badge, DropdownMenu, MenuEntry, btn } from './reportUi';

const monthName = (ym: string) => new Date(ym + '-01T12:00:00').toLocaleDateString('en-US', { month: 'long' });

/**
 * Month-by-month list of a website's reports, grouped by year, with status pills and a quick-action menu per report.
 * On phones it collapses to a single "Reports" button so the selected report stays near the top.
 */
export const ReportList: React.FC<{
  reports: MonthlyReport[];
  activeId: string | null;
  latestId: string | null;
  busy: ReportBusy | null;
  /** Last full month when it has no report yet: offered as a one-click "Generate" row. */
  missingMonth: string | null;
  onGenerateMonth: (month: string) => void;
  onSelect: (id: string) => void;
  onRegenerate: (rep: MonthlyReport) => void;
  onDuplicate: (rep: MonthlyReport) => void;
  onDelete: (rep: MonthlyReport) => void;
}> = ({ reports, activeId, latestId, busy, missingMonth, onGenerateMonth, onSelect, onRegenerate, onDuplicate, onDelete }) => {
  const [open, setOpen] = useState(false);
  const active = reports.find(r => r.id === activeId);

  const actionsFor = (rep: MonthlyReport): MenuEntry[] => [
    { key: 'open', label: 'Open', icon: Eye, onSelect: () => onSelect(rep.id) },
    { key: 'regenerate', label: 'Regenerate', hint: 'Latest data, keeps notes and settings', icon: RefreshCw, disabled: !!busy, onSelect: () => onRegenerate(rep) },
    ...(isCurrentReport(rep) ? [{ key: 'duplicate', label: 'Duplicate', hint: 'A copy to try other notes or settings', icon: Copy, onSelect: () => onDuplicate(rep) }] : []),
    { key: 'delete', label: 'Delete', icon: Trash2, danger: true, disabled: !!busy, onSelect: () => onDelete(rep) }
  ];

  return (
    <section aria-labelledby="report-list-title" className="bg-white border border-slate-200 rounded-2xl shadow-xs min-w-0 lg:self-start">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        aria-controls="report-list-body"
        className="lg:hidden w-full flex items-center gap-2 p-3 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500">All reports ({reports.length})</span>
          <span className="block text-sm font-bold text-slate-900 truncate">{active ? `Showing ${monthLabel(active.month)}` : 'Choose a report'}</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>

      <div id="report-list-body" className={`${open ? 'block' : 'hidden'} lg:block p-2 pt-0 lg:pt-2 space-y-3`}>
        <h2 id="report-list-title" className="max-lg:sr-only px-2 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
          Reports ({reports.length})
        </h2>

        {missingMonth && (
          <div className="mx-1 p-2.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold text-slate-800 truncate">{monthLabel(missingMonth)}</div>
              <div className="text-[11px] text-slate-500">Not generated yet</div>
            </div>
            <button
              type="button"
              onClick={() => onGenerateMonth(missingMonth)}
              disabled={!!busy}
              className={btn('primary', 'sm')}
              aria-label={`Generate ${monthLabel(missingMonth)} report`}
            >
              {busy?.action === 'generate' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Plus className="w-3.5 h-3.5" aria-hidden="true" />}
              Generate
            </button>
          </div>
        )}

        {groupByYear(reports).map(group => (
          <div key={group.year}>
            <h3 className="px-2 pb-1 text-[11px] font-bold text-slate-400">{group.year}</h3>
            <ul className="space-y-1">
              {group.reports.map(rep => {
                const isActive = rep.id === activeId;
                const current = isCurrentReport(rep);
                return (
                  <li
                    key={rep.id}
                    className={`flex items-start gap-1 rounded-xl border transition-colors ${isActive ? 'bg-blue-50 border-blue-300' : 'border-transparent hover:bg-slate-50'}`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(rep.id);
                        setOpen(false);
                      }}
                      aria-current={isActive ? 'true' : undefined}
                      data-report-id={rep.id}
                      className="min-w-0 flex-1 text-left p-2.5 pr-0 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                    >
                      <span className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">{monthName(rep.month)}</span>
                        {reportBadges(rep, latestId).map(b => (
                          <Badge key={b.label} tone={b.tone} title={b.title}>
                            {b.label}
                          </Badge>
                        ))}
                        {busy?.id === rep.id && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" aria-label="Building" />}
                      </span>
                      <span className="block text-[11px] text-slate-600 mt-0.5 truncate">{current ? headlineFigures(rep) : 'Regenerate to view it'}</span>
                      <span className="block text-[11px] text-slate-400">Generated {shortDate(rep.createdAt)}</span>
                    </button>
                    <div className="p-1.5 shrink-0">
                      <DropdownMenu
                        iconOnly
                        label={`Actions for the ${monthLabel(rep.month)} report`}
                        trigger={<MoreVertical className="w-4 h-4" aria-hidden="true" />}
                        triggerClassName={btn('ghost', 'iconSm')}
                        entries={actionsFor(rep)}
                        menuClassName="w-60"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
};
