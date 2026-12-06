import { MonthlyReport } from '../../types';
import { isCurrentReport, reportIdFor, withReportDefaults } from '../../services/reportGenerator';
import { compact } from '../ui/metrics';
import { BadgeTone } from './reportUi';

/** Newest month first; for the same month the most recently generated first. Configs get their defaults filled in. */
export const sortReports = (list: MonthlyReport[]): MonthlyReport[] =>
  list.map(withReportDefaults).sort((a, b) => b.month.localeCompare(a.month) || String(b.createdAt).localeCompare(String(a.createdAt)));

/** A duplicated report (its id is not the month's own id). */
export const isReportCopy = (r: MonthlyReport) => r.id !== reportIdFor(r.month, r.websiteId);

/** The newest current-format, non-copy report of a sorted list. */
export const latestReportId = (sorted: MonthlyReport[]): string | null => sorted.find(r => isCurrentReport(r) && !isReportCopy(r))?.id ?? null;

/** True when neither Google Analytics nor Search Console returned figures for the report month. */
const hasNoGoogleData = (r: MonthlyReport) => r.snapshotData.kpis.sessions.cur === null && r.snapshotData.kpis.clicks.cur === null;

export interface ReportBadgeInfo {
  label: string;
  tone: BadgeTone;
  title: string;
}

/** Status pills for a report in the list and the toolbar. */
export const reportBadges = (r: MonthlyReport, latestId: string | null): ReportBadgeInfo[] => {
  if (!isCurrentReport(r)) return [{ label: 'Old format', tone: 'warn', title: 'Made by an older version of Sitelift. Regenerate it to view and download it.' }];
  const out: ReportBadgeInfo[] = [];
  if (r.id === latestId) out.push({ label: 'Latest', tone: 'brand', title: 'The most recent month' });
  if (r.snapshotData.period.isPartial)
    out.push({ label: 'Month to date', tone: 'info', title: `Covers ${r.snapshotData.period.label}. Regenerate after the month ends for complete figures.` });
  if (isReportCopy(r)) out.push({ label: 'Copy', tone: 'muted', title: 'A duplicate of the month report' });
  if (hasNoGoogleData(r)) out.push({ label: 'No Google data', tone: 'warn', title: 'No Google Analytics or Search Console figures for this month' });
  return out;
};

/** Short date, e.g. "Dec 6, 2026" ("n/a" when missing or invalid). */
export const shortDate = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'n/a';
};

/** Headline figures for the list and toolbar, e.g. "220 clicks, 768 sessions" ("n/a" for missing figures). */
export const headlineFigures = (r: MonthlyReport) => {
  const k = r.snapshotData.kpis;
  const v = (n: number | null) => (n === null ? 'n/a' : compact(n));
  return `${v(k.clicks.cur)} clicks, ${v(k.sessions.cur)} sessions`;
};

/** Reports grouped by year, newest year first (input must be sorted). */
export const groupByYear = (sorted: MonthlyReport[]): { year: string; reports: MonthlyReport[] }[] => {
  const out: { year: string; reports: MonthlyReport[] }[] = [];
  sorted.forEach(r => {
    const year = r.month.slice(0, 4);
    const last = out[out.length - 1];
    if (last && last.year === year) last.reports.push(r);
    else out.push({ year, reports: [r] });
  });
  return out;
};
