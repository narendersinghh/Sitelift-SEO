import React, { useState } from 'react';
import { Check, Loader2, Sparkles, X } from 'lucide-react';
import { MonthlyReport, ReportSectionId, Website } from '../../../types';
import { WRITE_WITH_AI_PROMPT, WRITE_WITH_AI_SECTIONS, rewriteSectionWithAi } from '../../../services/reportAi';
import { sectionLabel } from '../../../services/reportGenerator';
import { visibleSections } from '../reportShared';
import { Callout, btn } from '../reportUi';

type Item = { section: ReportSectionId; notes?: string; error?: string };
type Status = { kind: 'idle' } | { kind: 'running'; at: number; section: ReportSectionId } | { kind: 'result'; items: Item[] };

/**
 * "Write with AI" in Review & edit: commentary for the Executive summary and Recommendations, written from the
 * period data and the business profile (rewriteSectionWithAi with a fixed instruction). Shown for Accept or Discard;
 * Accept sets the commentary only (texts and numbers are not touched).
 */
export const WriteWithAi: React.FC<{
  report: MonthlyReport;
  website: Website;
  onAccept: (section: ReportSectionId, notes: string) => void;
}> = ({ report, website, onAccept }) => {
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const shown = visibleSections(report);
  const sections = WRITE_WITH_AI_SECTIONS.filter(s => shown.includes(s));

  const run = async () => {
    const items: Item[] = [];
    for (const [i, section] of sections.entries()) {
      setStatus({ kind: 'running', at: i + 1, section });
      try {
        const r = await rewriteSectionWithAi(report, website, section, WRITE_WITH_AI_PROMPT);
        items.push(r.notes !== undefined ? { section, notes: r.notes } : { section, error: 'The AI did not write a commentary for this section.' });
      } catch (err: unknown) {
        items.push({ section, error: (err as Error)?.message || 'The AI could not write this commentary.' });
      }
    }
    setStatus({ kind: 'result', items });
  };

  const usable = status.kind === 'result' ? status.items.filter(i => i.notes !== undefined) : [];

  return (
    <>
      <button
        type="button"
        onClick={() => void run()}
        disabled={!sections.length || status.kind === 'running'}
        className={btn('secondary', 'sm')}
        title={sections.length ? 'Commentary for the Executive summary and Recommendations' : 'Switch on the Executive summary or Recommendations first'}
        data-testid="write-with-ai"
      >
        {status.kind === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
        {status.kind === 'running' ? `Writing ${status.at} of ${sections.length}` : 'Write with AI'}
      </button>
      <span className="sr-only" aria-live="polite">
        {status.kind === 'running' ? `AI is writing the ${sectionLabel(status.section)} commentary, ${status.at} of ${sections.length}.` : status.kind === 'result' ? 'The AI commentary is ready to accept or discard.' : ''}
      </span>
      {status.kind === 'result' && (
        <div className="basis-full rounded-xl bg-white border border-slate-200 p-3 space-y-2.5 text-slate-900" role="region" aria-label="Commentary written by AI" data-testid="write-with-ai-result">
          <p className="text-xs text-slate-600">
            Commentary written from this month's data{report.config.useBusiness === false ? '' : ' and the business profile'}. Accept to add it under each section heading (Undo takes it back).
          </p>
          {status.items.map(i => (
            <div key={i.section} className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">{sectionLabel(i.section)}</div>
              {i.notes !== undefined ? (
                <p className="text-xs text-slate-800 whitespace-pre-wrap break-words">{i.notes}</p>
              ) : (
                <Callout tone="error" role="alert">
                  {i.error}
                </Callout>
              )}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {!!usable.length && (
              <button
                type="button"
                className={btn('primary', 'sm')}
                onClick={() => {
                  usable.forEach(i => onAccept(i.section, i.notes as string));
                  setStatus({ kind: 'idle' });
                }}
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Accept
              </button>
            )}
            <button type="button" className={btn('secondary', 'sm')} onClick={() => setStatus({ kind: 'idle' })}>
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              Discard
            </button>
          </div>
        </div>
      )}
    </>
  );
};
