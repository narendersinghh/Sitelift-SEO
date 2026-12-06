import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, Settings, Sparkles, X } from 'lucide-react';
import { MonthlyReport, ReportEditable, ReportSectionId, Website } from '../../../types';
import { SectionAiResult, rewriteSectionWithAi } from '../../../services/reportAi';
import { sectionLabel } from '../../../services/reportGenerator';
import { inputCls } from '../brandingControls';
import { Callout, btn, useDismiss } from '../reportUi';
import { AI_SETTINGS_HREF, QUICK_PROMPTS, aiReady, editLabel } from './aiHelpers';

type Status = { kind: 'idle' } | { kind: 'running' } | { kind: 'result'; result: SectionAiResult } | { kind: 'error'; message: string };

/**
 * "Ask AI" for one report section: a prompt, quick prompt chips and Apply. The AI result is shown for
 * Accept (merged into the report's commentary and edits) or Discard. Escape or a click outside closes it.
 */
export const AskAiCard: React.FC<{
  section: ReportSectionId;
  report: MonthlyReport;
  website: Website;
  editables: Map<string, ReportEditable>;
  /** The last prompt used for this section. */
  lastPrompt?: string;
  onPromptUsed: (prompt: string) => void;
  onAccept: (result: SectionAiResult) => void;
  onClose: () => void;
  className?: string;
  style?: React.CSSProperties;
}> = ({ section, report, website, editables, lastPrompt, onPromptUsed, onAccept, onClose, className = '', style }) => {
  const [prompt, setPrompt] = useState(lastPrompt || '');
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [ready] = useState(aiReady);
  const ref = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const label = sectionLabel(section);
  const headingId = `ai-card-h-${section}`;
  useDismiss(true, ref, onClose);

  useEffect(() => {
    setPrompt(lastPrompt || '');
    setStatus({ kind: 'idle' });
    requestAnimationFrame(() => (promptRef.current || ref.current)?.focus({ preventScroll: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  const apply = async () => {
    const p = prompt.trim();
    if (!p) return;
    onPromptUsed(p);
    setStatus({ kind: 'running' });
    try {
      const result = await rewriteSectionWithAi(report, website, section, p);
      setStatus({ kind: 'result', result: { notes: result?.notes, edits: result?.edits || {}, skipped: result?.skipped } });
    } catch (err: unknown) {
      setStatus({ kind: 'error', message: (err as Error)?.message || 'The AI could not rewrite this section.' });
    }
  };

  const edits = status.kind === 'result' ? Object.entries(status.result.edits) : [];
  const noChange = status.kind === 'result' && status.result.notes === undefined && !edits.length;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-labelledby={headingId}
      tabIndex={-1}
      className={`bg-white border border-slate-200 rounded-2xl shadow-xl p-4 space-y-3 outline-none ${className}`}
      style={style}
      data-testid="ask-ai-card"
      onClick={e => e.stopPropagation()}
    >
      <div className="flex items-start gap-2">
        <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
          <Sparkles className="w-4 h-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 id={headingId} className="text-sm font-bold text-slate-900">
            Ask AI
          </h3>
          <p className="text-[11px] text-slate-500 truncate">Section: {label}</p>
        </div>
        <button type="button" onClick={onClose} className={`${btn('ghost', 'iconSm')} -mr-1 -mt-1`} aria-label="Close Ask AI">
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      {!ready ? (
        <Callout tone="warn" title="The built-in AI is not set up" actions={
          <a href={AI_SETTINGS_HREF} className={btn('secondary', 'sm')}>
            <Settings className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
            Open Settings, AI
          </a>
        }>
          Add an AI provider and API key in Settings, AI to rewrite sections with a prompt. You can still click any text or number to change it yourself.
        </Callout>
      ) : status.kind === 'result' ? (
        <div className="space-y-3">
          {noChange ? (
            <p className="text-xs text-slate-600">The AI suggested no changes for this section.</p>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-2 text-xs">
              {status.result.notes !== undefined && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">Commentary</div>
                  <p className="text-slate-800 whitespace-pre-wrap break-words">{status.result.notes || 'n/a'}</p>
                </div>
              )}
              {edits.map(([k, v]) => (
                <div key={k} className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">{editLabel(k, editables)}</div>
                  <p className="text-slate-800 break-words">{v}</p>
                </div>
              ))}
            </div>
          )}
          {!!status.result.skipped?.length && (
            <details className="text-[11px] text-slate-600">
              <summary className="cursor-pointer font-semibold">
                {status.result.skipped.length} {status.result.skipped.length === 1 ? 'suggestion was' : 'suggestions were'} left out
              </summary>
              <ul className="list-disc pl-4 mt-1 space-y-0.5">
                {status.result.skipped.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            {!noChange && (
              <button
                type="button"
                className={btn('primary', 'sm')}
                onClick={() => {
                  onAccept(status.result);
                  onClose();
                }}
              >
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                Accept
              </button>
            )}
            <button type="button" className={btn('secondary', 'sm')} onClick={() => setStatus({ kind: 'idle' })}>
              Discard
            </button>
          </div>
        </div>
      ) : (
        <form
          className="space-y-2.5"
          onSubmit={e => {
            e.preventDefault();
            void apply();
          }}
        >
          <label htmlFor={`ai-prompt-${section}`} className="block text-xs font-semibold text-slate-700">
            What should change?
          </label>
          <textarea
            ref={promptRef}
            id={`ai-prompt-${section}`}
            className={inputCls}
            rows={3}
            value={prompt}
            maxLength={600}
            onChange={e => setPrompt(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void apply();
              }
            }}
            placeholder="For example: highlight the growth in clicks"
            disabled={status.kind === 'running'}
          />
          <div className="flex flex-wrap gap-1.5" aria-label="Quick prompts" role="group">
            {QUICK_PROMPTS.map(q => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setPrompt(q.prompt);
                  promptRef.current?.focus();
                }}
                disabled={status.kind === 'running'}
                aria-pressed={prompt === q.prompt}
                title={q.prompt}
                className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold whitespace-nowrap ${
                  prompt === q.prompt ? 'bg-blue-600 border-blue-600 text-white' : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
          {status.kind === 'error' && (
            <Callout tone="error" role="alert" title="The AI could not rewrite this section">
              {status.message}
            </Callout>
          )}
          <button type="submit" className={btn('primary', 'sm')} disabled={!prompt.trim() || status.kind === 'running'}>
            {status.kind === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
            {status.kind === 'running' ? 'Rewriting...' : status.kind === 'error' ? 'Try again' : 'Apply'}
          </button>
        </form>
      )}
    </div>
  );
};
