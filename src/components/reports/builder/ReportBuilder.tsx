import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Eye, Loader2, RefreshCw, Save } from 'lucide-react';
import { MonthlyReport, Website } from '../../../types';
import { monthLabel } from '../../../utils/dates';
import { MonthlyReportsApi } from '../useMonthlyReports';
import { DownloadMenu } from '../DownloadMenu';
import { downloadReport } from '../reportExport';
import { Callout, btn } from '../reportUi';
import { BUILDER_STEPS, BuilderStepId, stepIndex } from './steps';
import { DraftInit, useReportDraft } from './useReportDraft';
import { StepSetup } from './StepSetup';
import { StepSections } from './StepSections';
import { StepData } from './StepData';
import { StepTone } from './StepTone';
import { StepDesign } from './StepDesign';
import { StepReview } from './StepReview';
import { PreviewDialog, ScaledPreview } from './LivePreview';

/**
 * Steps across the top: numbers, ticks for done steps and the current step highlighted, each clickable.
 * From the md breakpoint every step shows its label (lg) or number; phones get a compact "Step 5 of 6" line
 * with a row of segments.
 */
const StepBar: React.FC<{ current: BuilderStepId; locked: boolean; busy: boolean; onGo: (s: BuilderStepId) => void }> = ({ current, locked, busy, onGo }) => {
  const at = stepIndex(current);
  const disabled = (i: number) => busy || (locked && BUILDER_STEPS[i].id !== 'setup' && i !== at);
  return (
    <>
      <nav aria-label="Report steps" className="max-md:hidden rounded-2xl border border-slate-200 bg-white shadow-xs px-2 py-1.5" data-testid="step-bar">
        <ol className="flex items-center gap-1 min-w-0">
          {BUILDER_STEPS.map((s, i) => {
            const on = i === at;
            const done = i < at;
            return (
              <li key={s.id} className={`flex items-center gap-1 min-w-0 ${on ? 'shrink-0' : 'flex-1'} ${i === BUILDER_STEPS.length - 1 ? '' : ''}`}>
                <button
                  type="button"
                  onClick={() => onGo(s.id)}
                  disabled={disabled(i)}
                  aria-current={on ? 'step' : undefined}
                  aria-label={`Step ${i + 1}: ${s.label}${done ? ' (done)' : ''}`}
                  title={s.label}
                  data-step={s.id}
                  className={`flex items-center gap-2 min-w-0 px-2 py-1.5 rounded-xl text-left text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                    on ? 'bg-blue-50 text-slate-900 ring-1 ring-blue-200' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${
                      on ? 'bg-blue-600 text-white' : done ? 'bg-blue-100 text-blue-700' : 'bg-slate-200 text-slate-600'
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
                disabled={disabled(i)}
                aria-current={i === at ? 'step' : undefined}
                aria-label={`Step ${i + 1}: ${s.label}`}
                data-step={s.id}
                className="w-full h-6 flex items-center disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
              >
                <span className={`block w-full h-1.5 rounded-full ${i < at ? 'bg-blue-300' : i === at ? 'bg-blue-600' : 'bg-slate-300'}`} />
              </button>
            </li>
          ))}
        </ol>
      </nav>
    </>
  );
};

/**
 * `#/reports/new` and `#/reports/edit/<id>`: create or customize a report step by step with a live preview.
 * The draft lives in memory (useReportDraft) until Save.
 */
export const ReportBuilder: React.FC<{
  website: Website;
  api: MonthlyReportsApi;
  init: DraftInit;
  /** Kept in sync with the draft's unsaved state (the screen asks before leaving). */
  dirtyRef: React.MutableRefObject<boolean>;
  onCancel: () => void;
  onCreated: (rep: MonthlyReport) => void;
  onOpenReport: (id: string) => void;
}> = ({ website, api, init, dirtyRef, onCancel, onCreated, onOpenReport }) => {
  const draft = useReportDraft(website, api, init);
  const { state, report } = draft;
  const [previewOpen, setPreviewOpen] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [saving, setSaving] = useState(false);
  const topRef = useRef<HTMLDivElement>(null);
  const isNew = state.mode === 'new';
  const at = stepIndex(state.step);
  const step = BUILDER_STEPS[at];
  const review = state.step === 'review';
  const locked = draft.needsSnapshot;
  const generating = draft.busy === 'generate';
  dirtyRef.current = draft.dirty;

  // Ask the browser to confirm closing or reloading the tab with unsaved changes.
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

  useEffect(() => {
    if (!savedFlash) return;
    const t = setTimeout(() => setSavedFlash(false), 4000);
    return () => clearTimeout(t);
  }, [savedFlash]);

  const goTo = async (id: BuilderStepId) => {
    if (id !== 'setup' && draft.needsSnapshot && !(await draft.generate())) return;
    draft.setStep(id);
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

  const stepBody = () => {
    if (state.step === 'setup') return <StepSetup draft={draft} website={website} profiles={api.profiles} onOpenReport={onOpenReport} />;
    if (!report) return null;
    switch (state.step) {
      case 'sections':
        return <StepSections draft={draft} />;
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

  return (
    <div ref={topRef} className="min-w-0 space-y-4 scroll-mt-24" data-testid="report-builder">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={onCancel} className={btn('ghost', 'sm')}>
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          Reports
        </button>
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">{isNew ? 'Create report' : 'Edit report'}</h1>
          <p className="text-xs text-slate-500 truncate">
            {monthLabel(state.month)} for {website.domain}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isNew && report && (
            <button type="button" onClick={() => void draft.generate()} disabled={generating} className={btn('secondary', 'sm')} title="Rebuild the figures from the latest synced data">
              {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
              Refresh data
            </button>
          )}
          {report && !review && (
            <button type="button" onClick={() => setPreviewOpen(true)} className={`${btn('secondary', 'sm')} xl:hidden`}>
              <Eye className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Preview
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

      {draft.error && (
        <Callout tone="error" role="alert" title="The report data could not be built" onDismiss={draft.clearError}>
          {draft.error}
        </Callout>
      )}

      <StepBar current={state.step} locked={locked} busy={generating} onGo={s => void goTo(s)} />

      <div className={`grid grid-cols-1 gap-5 items-start ${review ? '' : 'xl:grid-cols-[minmax(0,460px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,540px)_minmax(0,1fr)]'}`}>
        <section aria-labelledby="rb-step-h" className="min-w-0 space-y-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700 max-md:hidden">
              Step {at + 1} of {BUILDER_STEPS.length}
            </p>
            <h2 id="rb-step-h" tabIndex={-1} className="text-base sm:text-lg font-bold text-slate-900 outline-none">
              {step.label}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{step.intro}</p>
          </div>
          {stepBody()}
        </section>

        {!review && (
          <aside aria-label="Live preview" className="max-xl:hidden xl:sticky xl:top-[88px] min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Live preview</span>
              {generating && <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" aria-label="Building data" />}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-y-auto overflow-x-hidden max-h-[calc(100dvh-210px)]">
              {report ? (
                <ScaledPreview report={report} website={website} company={draft.company} designs={api.customDesigns} />
              ) : (
                <div className="p-8 text-center text-xs text-slate-500 space-y-1">
                  <p className="font-semibold text-slate-700">The preview appears after Setup</p>
                  <p>Choose the month and click Next to build the report data.</p>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      <div className="sticky bottom-0 z-30 -mx-4 sm:-mx-6 lg:-mx-8 px-4 sm:px-6 lg:px-8 py-3 bg-white/95 backdrop-blur-xs border-t border-slate-200 flex items-center gap-2" data-testid="builder-bar">
        <button type="button" onClick={onCancel} className={`${btn('ghost')} max-sm:hidden`}>
          {draft.dirty || isNew ? 'Cancel' : 'Close'}
        </button>
        <span className="text-[11px] text-slate-500 max-md:hidden min-w-0 truncate" aria-live="polite">
          {savedFlash ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Saved
            </span>
          ) : draft.dirty ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-hidden="true" />
              Unsaved changes
            </span>
          ) : !isNew ? (
            'No unsaved changes'
          ) : null}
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

      {previewOpen && report && <PreviewDialog report={report} website={website} company={draft.company} designs={api.customDesigns} onClose={() => setPreviewOpen(false)} />}
    </div>
  );
};
