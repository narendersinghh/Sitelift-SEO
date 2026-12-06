import { useMemo } from 'react';
import { CompanyProfile, MonthlyReport, ReportDesign, ReportEditable, Website } from '../../../types';
import { SECTION_AI_PRESETS, reportAiAvailable } from '../../../services/reportAi';
import { listEditables } from '../reportHtml';

/** Quick prompts offered in the Ask AI card (chip label and the instruction it fills in). */
export const QUICK_PROMPTS: { label: string; prompt: string }[] = SECTION_AI_PRESETS?.length
  ? SECTION_AI_PRESETS
  : ['Make it positive', 'Shorter', 'Explain in plain words', 'More detail'].map(l => ({ label: l, prompt: l }));

/** True when the built-in AI can be used (Settings, AI). */
export const aiReady = (): boolean => {
  try {
    return reportAiAvailable();
  } catch {
    return false;
  }
};

/** Settings, AI tab. */
export const AI_SETTINGS_HREF = '#/settings?section=ai';

/** Editable texts of the rendered report by edit key (labels for the "Edited" list and AI results). */
export const useEditables = (report: MonthlyReport | null, website: Website, company: CompanyProfile, designs: ReportDesign[]) =>
  useMemo(() => {
    const map = new Map<string, ReportEditable>();
    if (!report) return map;
    try {
      listEditables(report, website, company, { designs }).forEach(e => map.set(e.key, e));
    } catch (err) {
      console.warn('Could not list the report texts:', err);
    }
    return map;
  }, [report, website, company, designs]);

/** The edit's label from the renderer, e.g. "Sessions value"; "summary.kpi.sessions" becomes "Summary kpi sessions" otherwise. */
export const editLabel = (key: string, editables: Map<string, ReportEditable>) => {
  const l = editables.get(key)?.label;
  if (l) return l;
  const t = key.replace(/[._:-]+/g, ' ').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : key;
};
