import React from 'react';
import { Copy, Eye, FileText, Loader2, MoreHorizontal, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { MonthlyReport, ReportDesign } from '../../types';
import { StoredCompanyProfile } from '../../services/storage';
import { isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { cleanTitle } from './reportShared';
import { designPreviewSvg, resolveBranding, resolveDesign } from './themes';
import { profileLabel } from './CompanyProfileSettings';
import { reportBadges, shortDate, toneLabel } from './reportStatus';
import { ReportDownload } from './reportExport';
import { DownloadMenu } from './DownloadMenu';
import { Badge, DropdownMenu, btn } from './reportUi';

export interface ReportRowActions {
  onView: (rep: MonthlyReport) => void;
  onEdit: (rep: MonthlyReport) => void;
  onDownload: (rep: MonthlyReport, d: ReportDownload) => void;
  onDuplicate: (rep: MonthlyReport) => void;
  onDelete: (rep: MonthlyReport) => void;
  /** Old-format reports cannot be edited; they are rebuilt from the stored data instead. */
  onRebuild: (rep: MonthlyReport) => void;
}

/** Everything a row shows, worked out once for the table and the cards. */
interface RowInfo {
  rep: MonthlyReport;
  current: boolean;
  month: string;
  title: string;
  profile: string;
  design: string;
  tone: string;
  generated: string;
  /** Design thumbnail (data URL), '' when it cannot be drawn. */
  thumb: string;
}

/** Small picture of the report's design and colours (built-in designs and the report's own branding). */
const thumbFor = (rep: MonthlyReport, company: StoredCompanyProfile | undefined, designs: ReportDesign[]): string => {
  if (!isCurrentReport(rep) || !company) return '';
  try {
    const d = resolveDesign(rep.config.designId || company.defaultDesignId, designs, rep.config.designSnapshot);
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(designPreviewSvg(d, resolveBranding(d, company, rep.config.branding)))}`;
  } catch {
    return '';
  }
};

const rowInfo = (rep: MonthlyReport, companyFor: (r: MonthlyReport) => StoredCompanyProfile, designs: ReportDesign[]): RowInfo => {
  const current = isCurrentReport(rep);
  const company = companyFor(rep);
  return {
    rep,
    current,
    month: monthLabel(rep.month),
    title: cleanTitle(rep.title) || 'Untitled report',
    profile: current && company ? profileLabel(company) : 'n/a',
    design: current ? resolveDesign(rep.config.designId || company?.defaultDesignId, designs).name : 'n/a',
    tone: current ? toneLabel(rep) : 'n/a',
    generated: shortDate(rep.createdAt),
    thumb: thumbFor(rep, company, designs)
  };
};

const Pills: React.FC<{ rep: MonthlyReport; latestId: string | null }> = ({ rep, latestId }) => {
  const badges = reportBadges(rep, latestId);
  if (!badges.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1 min-w-0" data-testid="report-pills">
      {badges.map(b => (
        <Badge key={b.label} tone={b.tone} title={b.title}>
          {b.label}
        </Badge>
      ))}
    </span>
  );
};

/** View / Edit (or Rebuild), Download and a menu with Duplicate and Delete. */
const RowActions: React.FC<{ info: RowInfo; actions: ReportRowActions; rebuilding: boolean; busy: boolean; canEdit: boolean }> = ({ info, actions, rebuilding, busy, canEdit }) => {
  const { rep, current, month } = info;
  return (
    <div className="flex items-center gap-1 min-w-0" role="group" aria-label={`Actions for the ${month} report`}>
      <button type="button" className={btn('secondary', 'sm')} onClick={() => actions.onView(rep)} aria-label={`View the ${month} report`}>
        <Eye className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
        View
      </button>
      {!canEdit ? null : current ? (
        <button type="button" className={btn('secondary', 'sm')} onClick={() => actions.onEdit(rep)} aria-label={`Edit the ${month} report`}>
          <Pencil className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
          Edit
        </button>
      ) : (
        <button type="button" className={btn('secondary', 'sm')} onClick={() => actions.onRebuild(rep)} disabled={busy} aria-label={`Rebuild the ${month} report`}>
          {rebuilding ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
          {rebuilding ? 'Rebuilding' : 'Rebuild'}
        </button>
      )}
      {current && <DownloadMenu variant="icon" label={`Download the ${month} report`} pdf={rep.config.pdf || { orientation: 'portrait', pageBreaks: true }} onDownload={d => actions.onDownload(rep, d)} />}
      {canEdit && (
      <DropdownMenu
        label={`More actions for the ${month} report`}
        iconOnly
        triggerTitle="More actions"
        triggerClassName={`${btn('ghost', 'iconSm')} text-slate-600`}
        trigger={<MoreHorizontal className="w-4 h-4" aria-hidden="true" />}
        menuClassName="w-60"
        entries={[
          ...(current ? [{ key: 'duplicate', label: 'Duplicate', hint: 'A copy to try other settings', icon: Copy, onSelect: () => actions.onDuplicate(rep) }] : []),
          { key: 'delete', label: 'Delete', icon: Trash2, danger: true, disabled: busy, onSelect: () => actions.onDelete(rep) }
        ]}
      />
      )}
    </div>
  );
};

/**
 * The website's reports as cards with a design thumbnail (default), or as a table when there is room (container 56rem
 * and wider; narrower screens get the cards). Status pills sit right after the month name.
 */
export const ReportList: React.FC<{
  reports: MonthlyReport[];
  latestId: string | null;
  companyFor: (r: MonthlyReport) => StoredCompanyProfile;
  designs: ReportDesign[];
  highlightId?: string;
  rebuilding: string | null;
  actions: ReportRowActions;
  /** The user may change reports (else View and Download only). */
  canEdit: boolean;
  layout?: 'cards' | 'table';
}> = ({ reports, latestId, companyFor, designs, highlightId, rebuilding, actions, canEdit, layout = 'cards' }) => {
  const rows = reports.map(r => rowInfo(r, companyFor, designs));
  if (layout === 'cards')
    return (
      <div className="min-w-0" data-testid="report-list">
        <ul className="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-3 gap-4" aria-label="Reports for this website">
          {rows.map(info => (
            <ReportCard
              key={info.rep.id}
              info={info}
              latestId={latestId}
              highlight={info.rep.id === highlightId}
              actions={actions}
              rebuilding={rebuilding === info.rep.id}
              busy={!!rebuilding}
              canEdit={canEdit}
            />
          ))}
        </ul>
      </div>
    );
  const th = 'px-3 py-2.5 text-left text-xs font-bold uppercase tracking-wider text-slate-500 whitespace-nowrap';
  const td = 'px-3 py-3 align-middle text-xs text-slate-700';
  return (
    <div className="@container min-w-0" data-testid="report-list">
      <div className="hidden @4xl:block bg-white border border-slate-200 rounded-2xl shadow-xs">
        <table className="w-full table-auto">
          <caption className="sr-only">Reports for this website</caption>
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr className="[&>th:first-child]:rounded-tl-2xl [&>th:last-child]:rounded-tr-2xl">
              <th scope="col" className={th}>Month</th>
              <th scope="col" className={th}>Title</th>
              <th scope="col" className={th}>Prepared with</th>
              <th scope="col" className={th}>Design</th>
              <th scope="col" className={th}>Tone</th>
              <th scope="col" className={th}>Generated</th>
              <th scope="col" className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map(info => (
              <tr key={info.rep.id} data-report-id={info.rep.id} className={info.rep.id === highlightId ? 'bg-blue-50/60' : 'hover:bg-slate-50/60'}>
                <td className={`${td} min-w-[150px]`}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <button type="button" onClick={() => actions.onView(info.rep)} className="font-heading font-bold text-sm text-slate-900 hover:text-blue-700 whitespace-nowrap text-left focus-visible:outline-none focus-visible:underline">
                      {info.month}
                    </button>
                    <Pills rep={info.rep} latestId={latestId} />
                  </span>
                </td>
                <td className={`${td} max-w-[240px]`}>
                  <span className="block truncate" title={info.title}>
                    {info.title}
                  </span>
                </td>
                <td className={`${td} max-w-[150px]`}>
                  <span className="block truncate" title={info.profile}>
                    {info.profile}
                  </span>
                </td>
                <td className={`${td} whitespace-nowrap`}>{info.design}</td>
                <td className={`${td} whitespace-nowrap`}>
                  <ToneText tone={info.tone} />
                </td>
                <td className={`${td} whitespace-nowrap`}>{info.generated}</td>
                <td className={`${td} w-px`}>
                  <RowActions info={info} actions={actions} rebuilding={rebuilding === info.rep.id} busy={!!rebuilding} canEdit={canEdit} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="@4xl:hidden space-y-3" aria-label="Reports for this website">
        {rows.map(info => (
          <li
            key={info.rep.id}
            data-report-id={info.rep.id}
            className={`bg-white border rounded-2xl shadow-xs p-4 space-y-3 min-w-0 ${info.rep.id === highlightId ? 'border-blue-300 ring-2 ring-blue-100' : 'border-slate-200'}`}
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <button type="button" onClick={() => actions.onView(info.rep)} className="font-heading font-bold text-base text-slate-900 hover:text-blue-700 text-left">
                  {info.month}
                </button>
                <Pills rep={info.rep} latestId={latestId} />
              </div>
              <p className="text-xs text-slate-700 break-words">{info.title}</p>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs min-w-0">
              {(
                [
                  ['Prepared with', info.profile],
                  ['Design', info.design],
                  ['Tone', info.tone],
                  ['Generated', info.generated]
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="min-w-0">
                  <dt className="text-slate-500">{k}</dt>
                  <dd className="font-semibold text-slate-800 truncate">{k === 'Tone' ? <ToneText tone={v} /> : v}</dd>
                </div>
              ))}
            </dl>
            <RowActions info={info} actions={actions} rebuilding={rebuilding === info.rep.id} busy={!!rebuilding} canEdit={canEdit} />
          </li>
        ))}
      </ul>
    </div>
  );
};

/** A report card: design thumbnail, month with status pills, title, design, tone, date and the quick actions. */
const ReportCard: React.FC<{
  info: RowInfo;
  latestId: string | null;
  highlight: boolean;
  actions: ReportRowActions;
  rebuilding: boolean;
  busy: boolean;
  canEdit: boolean;
}> = ({ info, latestId, highlight, actions, rebuilding, busy, canEdit }) => (
  <li
    data-report-id={info.rep.id}
    className={`group bg-white border rounded-2xl shadow-xs flex flex-col min-w-0 transition-shadow hover:shadow-md ${
      highlight ? 'border-[#101ec5] ring-2 ring-blue-100' : 'border-slate-200'
    }`}
  >
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      onClick={() => actions.onView(info.rep)}
      className="block w-full aspect-[160/62] bg-slate-50 border-b border-slate-200 overflow-hidden rounded-t-2xl"
    >
      {info.thumb ? (
        <img src={info.thumb} alt="" className="w-full h-full object-cover object-top scale-[1.04]" loading="lazy" />
      ) : (
        <span className="w-full h-full flex items-center justify-center gap-3 bg-gradient-to-br from-blue-50 to-white px-4 text-left">
          <span className="w-10 h-12 shrink-0 rounded-md bg-white border border-blue-200 shadow-xs flex items-center justify-center text-[#101ec5]">
            <FileText className="w-5 h-5" />
          </span>
          <span className="min-w-0 text-xs">
            <span className="block font-bold text-slate-800">{info.current ? 'No preview' : 'Report in the old format'}</span>
            <span className="block text-slate-500">{info.current ? 'Open the report to see it.' : canEdit ? 'Rebuild it to get a design.' : 'Open it to read it.'}</span>
          </span>
        </span>
      )}
    </button>
    <div className="p-4 space-y-3 flex-1 flex flex-col min-w-0">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button
            type="button"
            onClick={() => actions.onView(info.rep)}
            className="font-heading font-bold text-base text-slate-900 hover:text-[#101ec5] text-left focus-visible:outline-none focus-visible:underline"
          >
            {info.month}
          </button>
          <Pills rep={info.rep} latestId={latestId} />
        </div>
        <p className="text-xs text-slate-700 break-words line-clamp-2" title={info.title}>
          {info.title}
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-x-3 gap-y-1 text-xs min-w-0">
        {(
          [
            ['Design', info.design],
            ['Tone', info.tone],
            ['Generated', info.generated]
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="text-slate-500">{k}</dt>
            <dd className="font-semibold text-slate-800 truncate" title={v}>
              {k === 'Tone' ? <ToneText tone={v} /> : v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto pt-1">
        <RowActions info={info} actions={actions} rebuilding={rebuilding} busy={busy} canEdit={canEdit} />
      </div>
    </div>
  </li>
);

const ToneText: React.FC<{ tone: string }> = ({ tone }) =>
  tone === 'Positive' ? (
    <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
      Positive
    </span>
  ) : (
    <span>{tone}</span>
  );
