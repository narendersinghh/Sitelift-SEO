import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, ChevronLeft, ChevronRight, CloudOff, Eye, Loader2, PencilLine, Redo2, RefreshCw, Save, Sparkles, Undo2 } from 'lucide-react';
import { MonthlyReport, ReportSectionId, Website } from '../../../types';
import { monthLabel } from '../../../utils/dates';
import { MonthlyReportsApi } from '../useMonthlyReports';
import { DownloadMenu } from '../DownloadMenu';
import { downloadReport } from '../reportExport';
import { Callout, btn, useMediaQuery } from '../reportUi';
import { BUILDER_STEPS, BuilderStepId, stepIndex } from './steps';
import { DraftInit, ReportDraft, useReportDraft } from './useReportDraft';
import { StepSetup } from './StepSetup';
import { StepSections } from './StepSections';
import { StepData } from './StepData';
import { StepTone } from './StepTone';
import { StepDesign } from './StepDesign';
import { StepReview } from './StepReview';
import { ScaledPreview } from './LivePreview';

/**
 * Steps across the top: numbers, ticks for done steps and the current step highlighted, each clickable.
 * From the md breakpoint every step shows its label (lg) or number; phones get a compact "Step 5 of 6" line
 * with a row of segments.
 */
const StepBar: React.FC<{ current: BuilderStepId; busy: boolean; onGo: (s: BuilderStepId) => void }> = ({ current, busy, onGo }) => {
  const at = stepIndex(current);
  return (
    <>
      <nav aria-label="Report steps" className="max-md:hidden rounded-2xl border border-slate-200 bg-white shadow-xs px-2 py-1.5" data-testid="step-bar">
        <ol className="flex items-center gap-1 min-w-0">
          {BUILDER_STEPS.map((s, i) => {
            const on = i === at;
            const done = i < at;
            return (
              <li key={s.id} className={`flex items-center gap-1 min-w-0 ${on ? 'shrink-0' : 'flex-1'}`}>
                <button
                  type="button"
                  onClick={() => onGo(s.id)}
                  disabled={busy && !on}
                  aria-current={on ? 'step' : undefined}
                  aria-label={`Step ${i + 1}: ${s.label}${done ? ' (done)' : ''}`}
                  title={s.label}
                  data-step={s.id}
                  className={`flex items-center gap-2 min-w-0 px-2 py-1.5 rounded-xl text-left text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    on ? 'bg-blue-50 text-slate-900 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                      on ? 'bg-[#101ec5] text-white' : done ? 'bg-blue-100 text-blue-700' : 'bg-slate-200 text-slate-600'
                    }`}
                    aria-hidden="true"
                  >
                    {done ? <Check className="w-3.5 h-3.5" /> : i + 1}
                  </span>
                  <span className={`min-w-0 truncate ${on ? 'whitespace-nowrap' : 'max-lg:hidden'}`}>{s.label}</span>
                </button>
                {i < BUILDER_STEPS.length - 1 && <span className={`h-px flex-1 min-w-3 ${done ? 'bg-blue-300' : 'bg-slate-200'}`} aria-hidden="true" />}
              </li>
            );
          })}
        </ol>
      </nav>
      <nav aria-label="Report steps" className="md:hidden space-y-1.5" data-testid="step-bar-compact">
        <p className="text-xs text-slate-600 min-w-0 truncate">
          <span className="font-bold text-blue-700">
            Step {at + 1} of {BUILDER_STEPS.length}
          </span>{' '}
          <span className="font-semibold text-slate-900">{BUILDER_STEPS[at].label}</span>
        </p>
        <ol className="grid grid-cols-6 gap-1">
          {BUILDER_STEPS.map((s, i) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onGo(s.id)}
                disabled={busy && i !== at}
                aria-current={i === at ? 'step' : undefined}
                aria-label={`Step ${i + 1}: ${s.label}`}
                data-step={s.id}
                className="w-full h-8 flex items-center disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
              >
                <span className={`block w-full h-1.5 rounded-full ${i < at ? 'bg-blue-300' : i === at ? 'bg-[#101ec5]' : 'bg-slate-300'}`} />
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
};

const timeOf = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '');

/** Save state for the builder bar: saved report vs draft kept on this device. */
const SaveState: React.FC<{ draft: ReportDraft; savedFlash: boolean; isNew: boolean }> = ({ draft, savedFlash, isNew }) => {
  if (savedFlash)
    return (
      <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
        <Check className="w-3.5 h-3.5" aria-hidden="true" />
        Saved
      </span>
    );
  if (draft.dirty)
    return (
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
        <span className="truncate">
          Unsaved changes
          <span className="text-slate-500 font-normal">
            {draft.draftPending ? ', saving draft' : draft.draftSavedAt ? `, draft kept on this device ${timeOf(draft.draftSavedAt)}` : ''}
          </span>
        </span>
      </span>
    );
  return <span>{isNew ? 'Nothing saved yet' : 'All changes saved'}</span>;
};

/** One line under the steps: the data build, its error with Retry, and the Quick create result. */
const StatusStrip: React.FC<{ draft: ReportDraft; quickDone: boolean; onDismissQuick: () => void }> = ({ draft, quickDone, onDismissQuick }) => {
  const generating = draft.busy === 'generate';
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!generating) return;
    setSecs(0);
    const t = setInterval(() => setSecs(s => s + 1), 1000);
    return () => clearInterval(t);
  }, [generating]);
  if (draft.error)
    return (
      <Callout
        tone="error"
        role="alert"
        title="The report data could not be built"
        onDismiss={draft.clearError}
        actions={
          <button type="button" className={btn('secondary', 'sm')} onClick={() => void draft.generate()} data-testid="builder-retry">
            <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
            Try again
          </button>
        }
      >
        {draft.error}
      </Callout>
    );
  if (generating)
    return (
      <div className="flex items-center gap-2.5 rounded-2xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-xs text-blue-950" role="status" data-testid="builder-status">
        <Loader2 className="w-4 h-4 animate-spin text-[#101ec5] shrink-0" aria-hidden="true" />
        <span className="min-w-0">
          <span className="font-bold">Building the {monthLabel(draft.state.month)} data</span>{' '}
          <span className="text-blue-900/80">from Google Analytics, Search Console, rankings, your work log and the research modules{secs >= 3 ? ` (${secs} s)` : ''}.</span>
        </span>
      </div>
    );
  if (quickDone)
    return (
      <Callout tone="success" role="status" title="Your report is ready to check" onDismiss={onDismissQuick}>
        Built with {draft.state.basedOn ? `the settings of the ${monthLabel(draft.state.basedOn.month)} report` : 'the default settings'}. Click any text or number to change it, then create the report. Every step above stays open for changes.
      </Callout>
    );
  return <span className="sr-only" role="status" />;
};

/**
 * `#/reports/new` and `#/reports/edit/<id>`: create or customize a report step by step with a live preview.
 * The draft is autosaved to this browser; the report is written on Save. Quick create (init.quick) builds the data
 * and opens Review & edit straight away.
 */
export const ReportBuilder: React.FC<{
  website: Website;
  api: MonthlyReportsApi;
  init: DraftInit;
  /** Kept in sync with the draft's unsaved state (the screen asks before leaving). */
  dirtyRef: React.MutableRefObject<boolean>;
  /** Set to a function that writes the draft to this browser now (used by "Keep draft and leave"). */
  flushRef?: React.MutableRefObject<(() => void) | null>;
  onCancel: () => void;
  onCreated: (rep: MonthlyReport) => void;
  onOpenReport: (id: string) => void;
  /** The builder opened with an unsaved draft from this device (ISO time it was saved, '' when unknown). */
  restoredAt?: string;
  /** Drop that draft and start again. */
  onDiscardRestored?: () => void;
}> = ({ website, api, init, dirtyRef, flushRef, onCancel, onCreated, onOpenReport, restoredAt, onDiscardRestored }) => {
  const draft = useReportDraft(website, api, init);
  const { state, report } = draft;
  const [savedFlash, setSavedFlash] = useState(false);
  const [saving, setSaving] = useState(false);
  const [quickDone, setQuickDone] = useState(false);
  const [restoredNote, setRestoredNote] = useState(restoredAt !== undefined);
  /** Below 1280 px: the panel shows the step ('edit') or the preview. */
  const [pane, setPane] = useState<'edit' | 'preview'>('edit');
  const wide = useMediaQuery('(min-width: 1280px)');
  const topRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const isNew = state.mode === 'new';
  const at = stepIndex(state.step);
  const step = BUILDER_STEPS[at];
  const review = state.step === 'review';
  const generating = draft.busy === 'generate';
  dirtyRef.current = draft.dirty;
  const { needsSnapshot, error, generate, clearError } = draft;

  // Ask the browser to confirm closing or reloading the tab with unsaved changes (the draft is kept either way).
  useEffect(() => {
    if (!draft.dirty) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, [draft.dirty]);

  // Leaving for another screen keeps the unsaved draft so it can be resumed from the reports list.
  const stash = draft.stashIfDirty;
  useEffect(() => () => stash(), [stash]);
  if (flushRef) flushRef.current = stash;

  // The data is built as soon as the month is known (and again when it changes), so the preview fills in on Setup.
  useEffect(() => {
    if (!needsSnapshot || generating || error) return;
    // a short pause so stepping through months with the keyboard does not start a build for each one
    const t = setTimeout(() => void generate({ reuse: true }), 600);
    return () => clearTimeout(t);
  }, [needsSnapshot, generating, error, state.month, generate]);
  // A new month gets a fresh try after a failed build.
  const monthRef = useRef(state.month);
  useEffect(() => {
    if (monthRef.current === state.month) return;
    monthRef.current = state.month;
    clearError();
  }, [state.month, clearError]);

  // Quick create: once the data is built, go to Review & edit.
  const { clearQuick, setStep } = draft;
  useEffect(() => {
    if (!state.quick || !report || generating) return;
    clearQuick();
    setStep('review');
    setQuickDone(true);
  }, [state.quick, report, generating, clearQuick, setStep]);

  useEffect(() => {
    if (!savedFlash) return;
    const t = setTimeout(() => setSavedFlash(false), 4000);
    return () => clearTimeout(t);
  }, [savedFlash]);

  // Undo / redo from the keyboard, outside text fields (those keep their own undo).
  const { undo, redo } = draft;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== 'z' && k !== 'y') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]') || t.isContentEditable)) return;
      e.preventDefault();
      if (k === 'y' || e.shiftKey) redo();
      else undo();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [undo, redo]);

  const goTo = async (id: BuilderStepId) => {
    if (id !== 'setup' && draft.needsSnapshot && !(await draft.generate({ reuse: true }))) return;
    draft.setStep(id);
    setPane('edit');
    requestAnimationFrame(() => {
      topRef.current?.scrollIntoView({ block: 'start' });
      document.getElementById('rb-step-h')?.focus({ preventScroll: true });
    });
  };

  const save = async () => {
    setSaving(true);
    try {
      const rep = await draft.save();
      if (!rep) return;
      dirtyRef.current = false;
      if (isNew) onCreated(rep);
      else setSavedFlash(true);
    } finally {
      setSaving(false);
    }
  };

  /** Scroll the live preview to a section and flash it (sections step: toggle, move, click). */
  const revealSection = useCallback((id: ReportSectionId) => {
    requestAnimationFrame(() => {
      const box = previewRef.current;
      const el = box?.querySelector<HTMLElement>(`[data-sec="${id}"]`);
      if (!box || !el || !box.offsetParent) return;
      const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 8;
      box.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      el.animate?.([{ boxShadow: 'inset 0 0 0 4px #f5d708' }, { boxShadow: 'inset 0 0 0 4px rgba(245,215,8,0)' }], { duration: 1400, easing: 'ease-out' });
    });
  }, []);

  const stepBody = () => {
    if (state.step === 'setup') return <StepSetup draft={draft} website={website} profiles={api.profiles} onOpenReport={onOpenReport} onSkipToReview={() => void goTo('review')} />;
    if (!report) return <PreviewPlaceholder draft={draft} />;
    switch (state.step) {
      case 'sections':
        return <StepSections draft={draft} onReveal={revealSection} />;
      case 'data':
        return <StepData draft={draft} />;
      case 'tone':
        return <StepTone draft={draft} />;
      case 'design':
        return <StepDesign draft={draft} customDesigns={api.customDesigns} onDesignsChanged={api.reloadDesigns} />;
      case 'review':
        return <StepReview draft={draft} website={website} designs={api.customDesigns} />;
    }
  };

  const saveLabel = isNew ? 'Create report' : 'Save changes';
  const lastStep = at === BUILDER_STEPS.length - 1;
  // Below 1280 px the panel switches between the step and the preview (Review & edit is the preview itself).
  const showPreviewPane = !wide && pane === 'preview' && !review;

  return (
    <div ref={topRef} className="min-w-0 space-y-4 scroll-mt-24" data-testid="report-builder">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={onCancel} className={btn('ghost', 'sm')}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Reports
        </button>
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="font-heading text-lg sm:text-xl font-bold text-slate-900 tracking-tight">{isNew ? 'Create report' : 'Edit report'}</h1>
          <p className="text-xs text-slate-500 truncate">
            {monthLabel(state.month)} for {website.domain}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center" role="group" aria-label="Undo and redo">
            <button type="button" onClick={draft.undo} disabled={!draft.canUndo} className={`${btn('ghost', 'iconSm')} text-slate-700`} aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="builder-undo">
              <Undo2 className="w-4 h-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={draft.redo} disabled={!draft.canRedo} className={`${btn('ghost', 'iconSm')} text-slate-700`} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="builder-redo">
              <Redo2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          {!isNew && report && (
            <button type="button" onClick={() => void draft.generate()} disabled={generating} className={btn('secondary', 'sm')} title="Rebuild the figures from the latest synced data">
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
              Refresh data
            </button>
          )}
          {report && (
            <DownloadMenu
              variant="secondary"
              pdf={state.config.pdf || { orientation: 'portrait', pageBreaks: true }}
              onDownload={d => downloadReport(d, report, website, draft.company, api.customDesigns)}
            />
          )}
        </div>
      </header>

      <StepBar current={state.step} busy={generating && !report} onGo={s => void goTo(s)} />

      {restoredNote && !draft.error && (
        <Callout
          tone="info"
          role="status"
          title="Your unsaved draft is back"
          onDismiss={() => setRestoredNote(false)}
          actions={
            onDiscardRestored && (
              <button type="button" className={btn('secondary', 'sm')} onClick={onDiscardRestored} data-testid="discard-restored">
                {isNew ? 'Discard it and start again' : 'Discard the unsaved changes'}
              </button>
            )
          }
        >
          {restoredAt ? `Restored from this device (saved ${new Date(restoredAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}).` : 'Restored from this device.'} Nothing
          is saved to the report until you {isNew ? 'create it' : 'save it'}.
        </Callout>
      )}
      <StatusStrip draft={draft} quickDone={quickDone && review} onDismissQuick={() => setQuickDone(false)} />

      {!wide && !review && (
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200" role="group" aria-label="Show" data-testid="pane-toggle">
          {(
            [
              ['edit', 'Edit', PencilLine],
              ['preview', 'Preview', Eye]
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-pressed={pane === id}
              onClick={() => setPane(id)}
              className={`h-9 inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                pane === id ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
              {id === 'preview' && generating && <Loader2 className="w-3 h-3 animate-spin text-blue-600" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}

      <div className={`grid grid-cols-1 gap-5 items-start ${review ? '' : 'xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,540px)_minmax(0,1fr)]'}`}>
        <section aria-labelledby="rb-step-h" className={`min-w-0 space-y-4 ${showPreviewPane ? 'hidden' : ''}`}>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-blue-700 max-md:hidden">
              Step {at + 1} of {BUILDER_STEPS.length}
            </p>
            <h2 id="rb-step-h" tabIndex={-1} className="font-heading text-base sm:text-lg font-bold text-slate-900 outline-none">
              {step.label}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{step.intro}</p>
          </div>
          {stepBody()}
        </section>

        {!review && (wide || showPreviewPane) && (
          <aside aria-label="Live preview" className="xl:sticky xl:top-[88px] min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Live preview</span>
              {generating && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" aria-label="Building data" />}
              {report && !generating && <span className="text-xs text-slate-500">Updates as you change the report</span>}
            </div>
            <div ref={previewRef} className="relative rounded-2xl border border-slate-200 bg-white shadow-xs overflow-y-auto overflow-x-hidden xl:max-h-[calc(100dvh-210px)]">
              {report ? (
                <>
                  <ScaledPreview report={report} website={website} company={draft.company} designs={api.customDesigns} />
                  {generating && <div className="absolute inset-0 bg-white/50 pointer-events-none" aria-hidden="true" />}
                </>
              ) : (
                <PreviewPlaceholder draft={draft} />
              )}
            </div>
          </aside>
        )}
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-3 bg-white/95 backdrop-blur-xs border-t border-slate-200 flex items-center gap-2" data-testid="builder-bar">
        <button type="button" onClick={onCancel} className={`${btn('ghost')} max-sm:hidden`}>
          {draft.dirty || isNew ? 'Cancel' : 'Close'}
        </button>
        <span className="text-xs text-slate-600 max-md:hidden min-w-0 truncate" aria-live="polite" data-testid="save-state">
          <SaveState draft={draft} savedFlash={savedFlash} isNew={isNew} />
        </span>
        <div className="flex-1" />
        <button type="button" onClick={() => void goTo(BUILDER_STEPS[at - 1].id)} disabled={at === 0 || generating} className={btn('secondary')} aria-label="Previous step">
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
          <span className="max-sm:hidden">Back</span>
        </button>
        {!lastStep && (
          <button type="button" onClick={() => void goTo(BUILDER_STEPS[at + 1].id)} disabled={generating} className={btn(isNew ? 'primary' : 'secondary')}>
            {generating ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : null}
            {generating ? 'Building data' : 'Next'}
            {!generating && <ChevronRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || generating || (!isNew && !draft.dirty)}
          className={btn(!isNew || lastStep ? 'primary' : 'secondary')}
          data-testid="builder-save"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Save className="w-4 h-4" aria-hidden="true" />}
          {saveLabel}
        </button>
      </div>
    </div>
  );
};

/** Preview area before the data exists: building, failed or waiting. */
const PreviewPlaceholder: React.FC<{ draft: ReportDraft }> = ({ draft }) => (
  <div className="p-8 text-center text-xs text-slate-500 space-y-2" data-testid="preview-placeholder">
    {draft.busy === 'generate' ? (
      <>
        <Loader2 className="w-6 h-6 mx-auto animate-spin text-[#101ec5]" aria-hidden="true" />
        <p className="font-semibold text-slate-700">Building the preview</p>
        <p>The report data for {monthLabel(draft.state.month)} is being put together.</p>
      </>
    ) : draft.error ? (
      <>
        <AlertCircle className="w-6 h-6 mx-auto text-rose-600" aria-hidden="true" />
        <p className="font-semibold text-slate-700">No preview: the data could not be built</p>
        <button type="button" className={btn('secondary', 'sm')} onClick={() => void draft.generate()}>
          <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
          Try again
        </button>
      </>
    ) : (
      <>
        <CloudOff className="w-6 h-6 mx-auto text-slate-400" aria-hidden="true" />
        <p className="font-semibold text-slate-700">The preview appears once the data is built</p>
        <button type="button" className={btn('secondary', 'sm')} onClick={() => void draft.generate()}>
          <Sparkles className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
          Build it now
        </button>
      </>
    )}
  </div>
);
