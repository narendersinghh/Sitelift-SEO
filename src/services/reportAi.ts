import { MonthlyReport, ReportSectionId, Website } from '../types';

/** Result of asking the built-in AI to rewrite one report section. Applied by the builder into config.notes / config.edits. */
export interface SectionAiResult {
  /** New commentary for the section (config.notes[section]); undefined = unchanged. */
  notes?: string;
  /** New text for editable items of the section, keyed by edit key (config.edits). */
  edits: Record<string, string>;
}

/** True when the built-in AI is configured (Settings, AI). */
export function reportAiAvailable(): boolean {
  throw new Error('reportAiAvailable: not implemented yet');
}

/**
 * Ask the built-in AI to rewrite one section following the user's instruction (e.g. "make it upbeat",
 * "shorter", "explain the drop in plain words"). Uses the section's data and its editable texts.
 */
export async function rewriteSectionWithAi(_report: MonthlyReport, _website: Website, _section: ReportSectionId, _prompt: string): Promise<SectionAiResult> {
  throw new Error('rewriteSectionWithAi: not implemented yet');
}
