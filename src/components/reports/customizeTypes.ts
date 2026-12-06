import { MonthlyReport, ReportConfig, Website } from '../../types';

export type CustomizeTab = 'content' | 'design' | 'exclude' | 'pdf';

/** Props shared by every Customize tab: the report being edited and how to save a change. */
export interface CustomizeSectionProps {
  report: MonthlyReport;
  website: Website;
  /** Save a config patch (and optionally a new title); the preview updates at once. */
  onChange: (patch: Partial<ReportConfig>, title?: string) => void;
}

/** "Rows per table" choices, including a stored value that is not one of the presets. */
export const rowChoices = (current?: number) => [...new Set([5, 10, 15, 20, 25, ...(current ? [current] : [])])].sort((a, b) => a - b);
