import { ReportConfig, ReportSectionId, ReportSnapshotData } from '../../../types';
import { DEFAULT_SECTION_ORDER, normalizeReportConfig, researchPresetSections } from '../../../services/reportGenerator';
import { DEFAULT_POSITIVE } from '../reportStatus';
import { RESEARCH_SECTIONS } from '../../../services/reportGenerator';
import { hasResearchData, sectionUnavailable } from '../reportShared';

export type ReportPresetId = 'full' | 'executive' | 'positive' | 'research';

export interface ReportPreset {
  id: ReportPresetId;
  label: string;
  /** One line under the label. */
  text: string;
}

export const REPORT_PRESETS: ReportPreset[] = [
  { id: 'full', label: 'Full monthly', text: 'Every standard section, gains and drops as measured.' },
  { id: 'executive', label: 'Executive summary', text: 'Short: summary, traffic, rankings, work and next steps.' },
  { id: 'positive', label: 'Positive', text: 'Every standard section; negative points left out.' },
  { id: 'research', label: 'Research report', text: 'Site audit, competitors, market analysis and recommendations.' }
];

const EXECUTIVE: ReportSectionId[] = ['summary', 'traffic', 'keywords', 'work', 'recommendations'];

const only = (ids: ReportSectionId[]) => Object.fromEntries(DEFAULT_SECTION_ORDER.map(id => [id, ids.includes(id)])) as Record<ReportSectionId, boolean>;

/** The config changes a preset makes (sections and tone; order, design and texts stay). */
export const presetPatch = (id: ReportPresetId): Partial<ReportConfig> => {
  const standard = normalizeReportConfig(null).sections;
  switch (id) {
    case 'executive':
      return { sections: only(EXECUTIVE), tone: 'standard' };
    case 'positive':
      return { sections: standard, tone: 'positive', positive: { ...DEFAULT_POSITIVE } };
    case 'research':
      return { sections: researchPresetSections() };
    case 'full':
    default:
      return { sections: standard, tone: 'standard' };
  }
};

/** The preset the config matches now (null when it was customised). */
export const activePreset = (cfg: ReportConfig): ReportPresetId | null => {
  const same = (s: Record<ReportSectionId, boolean>) => DEFAULT_SECTION_ORDER.every(id => !!cfg.sections[id] === !!s[id]);
  const positive = cfg.tone === 'positive';
  if (same(researchPresetSections())) return 'research';
  if (same(only(EXECUTIVE)) && !positive) return 'executive';
  if (same(normalizeReportConfig(null).sections)) return positive ? 'positive' : 'full';
  return null;
};

/** Research report is offered only when at least one research module has data for this report. */
export const researchAvailable = (snap: ReportSnapshotData | null) =>
  RESEARCH_SECTIONS.some(id => !sectionUnavailable(id, snap) && hasResearchData(id, snap));
