import React, { useState } from 'react';
import { AlertCircle, FileText, Loader2, Plug, RefreshCw, SlidersHorizontal, Download, Trash2, Wand2 } from 'lucide-react';
import { MonthlyReport, Website } from '../../types';
import { googleConnectionStatus } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { dataNotes } from './reportShared';
import { Callout, btn } from './reportUi';

const CONNECT_HREF = '#/connections';

/** Shown when a website has no reports yet: one click generates last month's report with the defaults. */
export const ReportEmptyState: React.FC<{
  website: Website;
  month: string;
  generating: boolean;
  onGenerate: () => void;
  onOptions: () => void;
}> = ({ website, month, generating, onGenerate, onOptions }) => {
  const google = googleConnectionStatus(website);
  const steps = [
    { icon: Wand2, title: 'Generate', text: 'Built from your Google, ranking and activity data' },
    { icon: SlidersHorizontal, title: 'Customize', text: 'Sections, commentary, design and exclusions' },
    { icon: Download, title: 'Download', text: 'PDF, HTML or CSV for your client' }
  ];
  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-10 text-center space-y-6">
      <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
        <FileText className="w-7 h-7" aria-hidden="true" />
      </div>
      <div className="space-y-2 max-w-lg mx-auto">
        <h2 className="text-lg sm:text-xl font-bold text-slate-900">Generate your first report</h2>
        <p className="text-sm text-slate-600">
          A client-ready monthly SEO report for {website.domain}: traffic, search visibility, rankings and the work you completed. It takes a few seconds, and you can change
          everything afterwards.
        </p>
      </div>
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2">
        <button type="button" onClick={onGenerate} disabled={generating} className={btn('primary')}>
          {generating ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Wand2 className="w-4 h-4" aria-hidden="true" />}
          {generating ? 'Generating…' : `Generate ${monthLabel(month)} report`}
        </button>
        <button type="button" onClick={onOptions} disabled={generating} className={btn('secondary')}>
          Choose month and options
        </button>
      </div>
      {(!google.ga4Connected || !google.gscConnected) && (
        <Callout tone="warn" className="max-w-lg mx-auto text-left" title="Google is not fully connected for this website">
          {!google.ga4Connected && !google.gscConnected
            ? 'Without Google Analytics and Search Console the report has no traffic or search figures (they show as n/a).'
            : !google.ga4Connected
              ? 'Google Analytics 4 is not connected, so sessions show as n/a.'
              : 'Search Console is not connected, so clicks, impressions and queries show as n/a.'}{' '}
          <a href={CONNECT_HREF} className="font-bold underline underline-offset-2">
            Connect Google
          </a>
        </Callout>
      )}
      <ol className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl mx-auto text-left">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
            <span className="w-7 h-7 rounded-full bg-white border border-slate-200 text-blue-600 flex items-center justify-center shrink-0">
              <s.icon className="w-3.5 h-3.5" aria-hidden="true" />
            </span>
            <span className="min-w-0">
              <span className="block text-xs font-bold text-slate-900">
                {i + 1}. {s.title}
              </span>
              <span className="block text-[11px] text-slate-500">{s.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
};

/** Shown in place of the viewer for reports saved by older versions. */
export const OldFormatState: React.FC<{ report: MonthlyReport; regenerating: boolean; busy: boolean; onRegenerate: () => void; onDelete: () => void }> = ({
  report,
  regenerating,
  busy,
  onRegenerate,
  onDelete
}) => (
  <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-10 text-center space-y-4">
    <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" aria-hidden="true" />
    <div className="space-y-1.5 max-w-md mx-auto">
      <h2 className="text-base font-bold text-slate-900">This report uses an old format</h2>
      <p className="text-sm text-slate-600">
        The {monthLabel(report.month)} report was made by an older version of Sitelift and can’t be shown or downloaded. Regenerate it to rebuild it from the stored data.
      </p>
    </div>
    <div className="flex flex-wrap justify-center gap-2">
      <button type="button" onClick={onRegenerate} disabled={busy} className={btn('primary')}>
        {regenerating ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-4 h-4" aria-hidden="true" />}
        {regenerating ? 'Regenerating…' : 'Regenerate'}
      </button>
      <button type="button" onClick={onDelete} disabled={busy} className={btn('dangerGhost')}>
        <Trash2 className="w-4 h-4" aria-hidden="true" />
        Delete
      </button>
    </div>
  </div>
);

/** Summary above the report when Google Analytics or Search Console figures are missing for its month. */
export const DataGapCallout: React.FC<{ report: MonthlyReport; busy: boolean; onRegenerate: () => void }> = ({ report, busy, onRegenerate }) => {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const n = dataNotes(report);
  const gaps = [n.ga, n.gsc].filter(Boolean);
  if (!gaps.length || dismissed === report.id) return null;
  const ds = report.snapshotData.dataStatus;
  const needsConnect = (!!n.ga && !ds.ga4Connected) || (!!n.gsc && !ds.gscConnected);
  return (
    <Callout
      tone="warn"
      title={`Some Google data is missing for ${report.snapshotData.period.label}`}
      onDismiss={() => setDismissed(report.id)}
      actions={
        <>
          {needsConnect && (
            <a href={CONNECT_HREF} className={btn('secondary', 'sm')}>
              <Plug className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Connect Google
            </a>
          )}
          <button type="button" onClick={onRegenerate} disabled={busy} className={btn('secondary', 'sm')}>
            <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
            Regenerate after syncing
          </button>
        </>
      }
    >
      <ul className="list-disc pl-4 space-y-0.5">
        {gaps.map(g => (
          <li key={g}>{g}</li>
        ))}
      </ul>
      <p className="mt-1 text-amber-900/80">Missing figures show as n/a in the report.</p>
    </Callout>
  );
};
