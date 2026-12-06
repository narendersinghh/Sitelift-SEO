import React, { useCallback, useRef, useState } from 'react';
import { AlertCircle, Check, Info, Loader2, Settings } from 'lucide-react';
import type { BusinessProfile } from '../../types';
import { AI_SETTINGS_HREF, turnAiOn } from '../../services/aiService';
import { can } from '../../services/permissions';
import { BusinessAnalysisStage, analyzeBusinessDetailed, businessAiProblem } from '../../services/businessAi';

type Stage = 'idle' | Exclude<BusinessAnalysisStage, 'done'>;

export interface BusinessAnalysisState {
  stage: Stage;
  busy: boolean;
  /** Why the last run failed ('' when it did not). */
  error: string;
  /** The last run failed because the built-in AI is not set up (show the Settings link). */
  setupError: boolean;
  /** The website could not be read; the profile is less precise. */
  warning: string;
  /** Set for a few seconds after a successful run. */
  done: boolean;
}

/**
 * "Analyze with AI" for a business profile, shared by the project editor and the report builder: the button is
 * always clickable; a missing AI setup, a website that cannot be read and AI errors are all shown on screen.
 */
export function useBusinessAnalysis() {
  const [s, setS] = useState<BusinessAnalysisState>({ stage: 'idle', busy: false, error: '', setupError: false, warning: '', done: false });
  const running = useRef(false);

  const run = useCallback(async (input: { name: string; domain: string; websiteId?: string; current?: BusinessProfile }, onProfile: (p: BusinessProfile) => void) => {
    if (running.current) return;
    const problem = businessAiProblem();
    if (problem) {
      setS({ stage: 'idle', busy: false, error: problem, setupError: true, warning: '', done: false });
      return;
    }
    if (!(input.domain || '').trim()) {
      setS({ stage: 'idle', busy: false, error: 'Enter the project domain first (for example example.com), then analyze again.', setupError: false, warning: '', done: false });
      return;
    }
    running.current = true;
    setS({ stage: 'reading', busy: true, error: '', setupError: false, warning: '', done: false });
    try {
      const r = await analyzeBusinessDetailed(input, stage => stage !== 'done' && setS(cur => ({ ...cur, stage })));
      onProfile(r.profile);
      setS({ stage: 'idle', busy: false, error: '', setupError: false, warning: r.scanWarning || '', done: true });
      setTimeout(() => setS(cur => (cur.done ? { ...cur, done: false } : cur)), 6000);
    } catch (e: unknown) {
      const msg = (e as Error)?.message || 'The business profile could not be analysed.';
      setS({ stage: 'idle', busy: false, error: msg, setupError: /not set up|switched off/i.test(msg), warning: '', done: false });
    } finally {
      running.current = false;
    }
  }, []);

  const clear = useCallback(() => setS(cur => ({ ...cur, error: '', warning: '', setupError: false })), []);
  return { ...s, run, clear };
}

const STAGE_TEXT: Record<Exclude<Stage, 'idle'>, string> = {
  reading: 'Step 1 of 2: reading the website',
  asking: 'Step 2 of 2: asking the AI to write the profile'
};

/** Button label for the current stage. */
export const analyzeLabel = (s: Pick<BusinessAnalysisState, 'stage'>, again: boolean) =>
  s.stage === 'reading' ? 'Reading the website' : s.stage === 'asking' ? 'Asking the AI' : again ? 'Analyze again with AI' : 'Analyze with AI';

/** Progress, result, warning and error lines under the Analyze button (announced to screen readers). */
export const BusinessAnalysisFeedback: React.FC<{ state: BusinessAnalysisState; onDismiss?: () => void; onRetry?: () => void; className?: string }> = ({ state, onDismiss, onRetry, className = '' }) => (
  <div className={`space-y-2 empty:hidden ${className}`} data-testid="business-analysis-feedback">
    <p aria-live="polite" className={state.busy || state.done ? 'flex items-center gap-1.5 text-xs text-slate-700' : 'sr-only'} data-testid="business-analysis-progress">
      {state.busy ? (
        <>
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#101ec5] shrink-0" aria-hidden="true" />
          {STAGE_TEXT[state.stage as Exclude<Stage, 'idle'>]}
        </>
      ) : state.done ? (
        <>
          <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          Business profile filled in. Please check it.
        </>
      ) : null}
    </p>
    {state.warning && (
      <div className="flex items-start gap-2 p-2.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-950 text-xs leading-relaxed" role="status" data-testid="business-scan-warning">
        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
        <span className="min-w-0 break-words">{state.warning}</span>
      </div>
    )}
    {state.error && (
      <div className="flex items-start gap-2 p-2.5 rounded-xl border border-rose-200 bg-rose-50 text-rose-900 text-xs leading-relaxed" role="alert" data-testid="business-analysis-error">
        <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-rose-600" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">
          {state.error}
          {state.setupError && /switched off/i.test(state.error) && onRetry && can('settings') && (
            <>
              {' '}
              <button type="button" onClick={() => { if (turnAiOn()) onRetry(); }} className="inline-flex items-center gap-1 font-bold text-[#101ec5] underline underline-offset-2">
                Turn on AI and analyze
              </button>
              {' or'}
            </>
          )}
          {state.setupError && (
            <>
              {' '}
              <a href={AI_SETTINGS_HREF} className="inline-flex items-center gap-1 font-bold text-[#101ec5] underline underline-offset-2">
                <Settings className="w-3 h-3" aria-hidden="true" />
                Open Settings, AI
              </a>
            </>
          )}
        </span>
        {onDismiss && (
          <button type="button" onClick={onDismiss} className="text-xs font-semibold text-rose-800 hover:underline shrink-0">
            Dismiss
          </button>
        )}
      </div>
    )}
  </div>
);
