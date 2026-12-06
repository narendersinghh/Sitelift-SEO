import type React from 'react';
import { CalendarDays, Database, LayoutList, Palette, Smile, WandSparkles } from 'lucide-react';

export type BuilderStepId = 'setup' | 'sections' | 'data' | 'tone' | 'design' | 'review';

export interface BuilderStep {
  id: BuilderStepId;
  label: string;
  /** One line under the step heading. */
  intro: string;
  icon: React.ElementType;
}

export const BUILDER_STEPS: BuilderStep[] = [
  { id: 'setup', label: 'Setup', intro: 'Month, company and business profiles, and cover text.', icon: CalendarDays },
  { id: 'sections', label: 'Sections', intro: 'Choose the sections, their order and commentary.', icon: LayoutList },
  { id: 'data', label: 'Data', intro: 'Choose which metrics, keywords, pages and queries appear.', icon: Database },
  { id: 'tone', label: 'Tone', intro: 'Report everything, or leave out the negative points.', icon: Smile },
  { id: 'design', label: 'Design & branding', intro: 'Design, fonts, colours and logos for this report.', icon: Palette },
  { id: 'review', label: 'Review & edit', intro: 'Change any text or number, and ask AI to rewrite a section.', icon: WandSparkles }
];

export const stepIndex = (id: BuilderStepId) => BUILDER_STEPS.findIndex(s => s.id === id);
