import { MonthlyReport, ReportConfig, ReportPositiveOptions } from '../../types';
import { isCurrentReport, normalizeReportConfig, reportIdFor } from '../../services/reportGenerator';
import { BadgeTone } from './reportUi';

/** Positive tone leaves out every kind of negative point unless the report says otherwise. */
export const DEFAULT_POSITIVE: ReportPositiveOptions = { hideDeclines: true, hideNegativeChanges: true, hideNegativeHighlights: true };

/**
 * A report config with every default filled in. Builder-only fields (tone, positive options, edits, AI prompts)
 * are kept even when normalizeReportConfig does not know them yet.
 */
export const fullConfig = (c?: Partial<ReportConfig> | null): ReportConfig => {
  const src: Partial<ReportConfig> = c && typeof c === 'object' ? c : {};
  const n = normalizeReportConfig(src);
  const edits = src.edits && typeof src.edits === 'object' ? Object.fromEntries(Object.entries(src.edits).filter(([, v]) => typeof v === 'string')) : {};
  return {
    ...n,
    tone: (n.tone ?? src.tone) === 'positive' ? 'positive' : 'standard',
    positive: { ...DEFAULT_POSITIVE, ...(src.positive || {}), ...(n.positive || {}) },
    edits: { ...edits, ...(n.edits || {}) },
    aiPrompts: { ...(src.aiPrompts || {}), ...(n.aiPrompts || {}) }
  };
};

/** A stored report with its config completed (older reports have no design, branding, exclusions, tone or PDF settings). */
export const withConfigDefaults = (r: MonthlyReport): MonthlyReport => (isCurrentReport(r) ? { ...r, config: fullConfig(r.config) } : r);

/** Newest month first; for the same month the most recently generated first. Configs get their defaults filled in. */
export const sortReports = (list: MonthlyReport[]): MonthlyReport[] =>
  list.map(withConfigDefaults).sort((a, b) => b.month.localeCompare(a.month) || String(b.createdAt).localeCompare(String(a.createdAt)));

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

export const toneLabel = (r: MonthlyReport) => (isCurrentReport(r) && r.config.tone === 'positive' ? 'Positive' : 'Standard');
