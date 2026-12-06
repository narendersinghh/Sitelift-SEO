import React, { useCallback, useRef, useState } from 'react';
import { MousePointerClick } from 'lucide-react';
import { ReportDesign, ReportSectionId, Website } from '../../../types';
import { ReportViewer } from '../ReportViewer';
import { useMediaQuery } from '../reportUi';
import { ReportDraft } from './useReportDraft';
import { AskAiCard } from './AskAiCard';
import { EditsMenu } from './EditsMenu';
import { aiReady, useEditables } from './aiHelpers';
import { WriteWithAi } from './WriteWithAi';
import { can } from '../../../services/permissions';

/**
 * Step 6: the report in edit mode. Texts and numbers are edited in place (config.edits), section commentary
 * under each heading, and a click on a section opens Ask AI for it.
 */
export const StepReview: React.FC<{ draft: ReportDraft; website: Website; designs: ReportDesign[] }> = ({ draft, website, designs }) => {
  const report = draft.report;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<{ section: ReportSectionId; top: number } | null>(null);
  const phone = !useMediaQuery('(min-width: 640px)');
  const editables = useEditables(report, website, draft.company, designs);
  const edits = draft.state.config.edits || {};
  const canWrite = aiReady() && can('reports');

  /** The renderer reports a click on a section (not on an editable text): open Ask AI next to it. */
  const select = useCallback((section: ReportSectionId, rect: DOMRect) => {
    const box = wrapRef.current?.getBoundingClientRect();
    setSelected({ section, top: box ? Math.max(0, rect.top - box.top) : 0 });
  }, []);

  if (!report) return null;
  const sel = selected?.section;

  return (
    <div className="space-y-3 min-w-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-blue-50 border border-blue-200 px-3 py-2.5 text-xs text-blue-950" data-testid="review-hint">
        <MousePointerClick className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
        <span className="min-w-0">Click any text or number to change it. Click a section to ask AI.</span>
        <EditsMenu edits={edits} editables={editables} onReset={k => draft.setEdit(k, '')} onResetAll={draft.resetEdits} />
        {canWrite && <WriteWithAi report={report} website={website} onAccept={(section, notes) => draft.applyAi(section, { notes, edits: {} })} />}
      </div>

      <div ref={wrapRef} className="relative min-w-0">
        <div className="rounded-2xl overflow-hidden shadow-xs border border-slate-200 bg-white" data-testid="review-preview">
          <ReportViewer
            report={report}
            website={website}
            company={draft.company}
            designs={designs}
            editable
            onEdit={draft.setEdit}
            onSectionSelect={select}
            selectedSection={sel ?? null}
            onNoteChange={draft.setNote}
          />
        </div>
        {selected && (
          <AskAiCard
            section={selected.section}
            report={report}
            website={website}
            editables={editables}
            lastPrompt={draft.state.config.aiPrompts?.[selected.section]}
            onPromptUsed={p => draft.setAiPrompt(selected.section, p)}
            onAccept={r => draft.applyAi(selected.section, r)}
            onClose={() => setSelected(null)}
            className={phone ? 'fixed inset-x-2 bottom-20 z-50 max-h-[70dvh] overflow-y-auto' : 'absolute right-3 z-30 w-[340px]'}
            style={phone ? undefined : { top: selected.top + 8 }}
          />
        )}
      </div>
    </div>
  );
};
