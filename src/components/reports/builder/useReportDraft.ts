import { useCallback, useMemo, useRef, useState } from 'react';
import { MonthlyReport, ReportConfig, ReportSectionId, ReportSnapshotData, Website } from '../../../types';
import { storage } from '../../../services/storage';
import { defaultReportTitle, generateReportSnapshot, isCurrentReport, reportIdFor, reportProfileAndDesign, withDesignSnapshot } from '../../../services/reportGenerator';
import { SectionAiResult } from '../../../services/reportAi';
import { logActivity } from '../../../services/activityLog';
import { monthLabel, prevMonth } from '../../../utils/dates';
import { fullConfig, isReportCopy } from '../reportStatus';
import { MonthlyReportsApi } from '../useMonthlyReports';
import { BuilderStepId } from './steps';

/** Everything the builder edits. Held in memory until Save. */
export interface DraftState {
  mode: 'new' | 'edit';
  /** Id of the report being edited (edit mode). */
  sourceId: string | null;
  month: string;
  /** Custom title; '' = the default title for the month. */
  title: string;
  config: ReportConfig;
  snapshot: ReportSnapshotData | null;
  /** Month and rows per table the snapshot was built with. */
  snapshotMonth: string | null;
  snapshotTopLimit: number | null;
  createdAt: string;
  /** New report for a month that already has one: overwrite it on save (else it is saved next to it). */
  replaceExisting: boolean;
  step: BuilderStepId;
}

export type DraftInit = { mode: 'new' } | { mode: 'edit'; report: MonthlyReport } | { mode: 'restore'; state: DraftState };

/* A draft left with unsaved changes (e.g. the user opened another screen) is kept here so it can be resumed. */
let stash: { siteId: string; state: DraftState } | null = null;
export const stashedDraft = (siteId: string) => (stash && stash.siteId === siteId ? stash.state : null);
export const clearStashedDraft = () => {
  stash = null;
};

const newDraft = (website: Website, reports: MonthlyReport[]): DraftState => {
  // Sections, order and rows per table carry over from the most recent report of this site.
  const last = reports.filter(isCurrentReport).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  const base: Partial<ReportConfig> = last ? { sections: last.config.sections, sectionOrder: last.config.sectionOrder, topLimit: last.config.topLimit } : {};
  const config = fullConfig({ ...base, ...reportProfileAndDesign({}) });
  return {
    mode: 'new',
    sourceId: null,
    month: prevMonth(),
    title: '',
    config,
    snapshot: null,
    snapshotMonth: null,
    snapshotTopLimit: null,
    createdAt: new Date().toISOString(),
    replaceExisting: false,
    step: 'setup'
  };
};

const editDraft = (rep: MonthlyReport): DraftState => ({
  mode: 'edit',
  sourceId: rep.id,
  month: rep.month,
  title: rep.title === defaultReportTitle(rep.month) ? '' : rep.title,
  config: fullConfig(structuredClone(rep.config)),
  snapshot: rep.snapshotData,
  snapshotMonth: rep.month,
  snapshotTopLimit: rep.config.topLimit,
  createdAt: rep.createdAt,
  replaceExisting: false,
  step: 'setup'
});

/** Build a snapshot without keeping it in storage (generateReportSnapshot saves what it builds). */
const buildSnapshot = async (website: Website, month: string, config: ReportConfig) => {
  const tmpId = `draft-${month}-${website.id}-${Date.now().toString(36)}`;
  try {
    const rep = await generateReportSnapshot(website, month, config, { reportId: tmpId, fresh: true });
    return rep.snapshotData;
  } finally {
    storage.deleteMonthlyReport(tmpId);
  }
};

/**
 * State and actions of the report builder: setup fields, config changes, inline edits, AI results,
 * building the data snapshot and saving. One draft per builder; nothing is written until save().
 */
export function useReportDraft(website: Website, api: MonthlyReportsApi, init: DraftInit) {
  const [state, setState] = useState<DraftState>(() =>
    init.mode === 'restore' ? init.state : init.mode === 'edit' ? editDraft(init.report) : newDraft(website, api.reports)
  );
  const [dirty, setDirty] = useState(init.mode === 'restore');
  const [busy, setBusy] = useState<'generate' | null>(null);
  const [error, setError] = useState('');
  const stateRef = useRef(state);
  stateRef.current = state;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const change = useCallback((fn: (s: DraftState) => DraftState, markDirty = true) => {
    setState(s => fn(s));
    if (markDirty) setDirty(true);
  }, []);

  const patch = useCallback((p: Partial<ReportConfig>) => change(s => ({ ...s, config: { ...s.config, ...p } })), [change]);
  const setNote = useCallback((id: ReportSectionId, text: string) => change(s => ({ ...s, config: { ...s.config, notes: { ...s.config.notes, [id]: text } } })), [change]);
  /** Inline edit of a text or number; '' resets it to the computed value. */
  const setEdit = useCallback(
    (key: string, value: string) =>
      change(s => {
        const edits = { ...(s.config.edits || {}) };
        if (value === '') delete edits[key];
        else edits[key] = value;
        return { ...s, config: { ...s.config, edits } };
      }),
    [change]
  );
  const resetEdits = useCallback(() => change(s => ({ ...s, config: { ...s.config, edits: {} } })), [change]);
  const setAiPrompt = useCallback(
    (section: ReportSectionId, prompt: string) => change(s => ({ ...s, config: { ...s.config, aiPrompts: { ...(s.config.aiPrompts || {}), [section]: prompt } } })),
    [change]
  );
  /** Merge an accepted AI rewrite into the config (commentary and edits). */
  const applyAi = useCallback(
    (section: ReportSectionId, r: SectionAiResult) =>
      change(s => ({
        ...s,
        config: {
          ...s.config,
          notes: r.notes !== undefined ? { ...s.config.notes, [section]: r.notes } : s.config.notes,
          edits: { ...(s.config.edits || {}), ...(r.edits || {}) }
        }
      })),
    [change]
  );
  const setMonth = useCallback((month: string) => change(s => ({ ...s, month, replaceExisting: false })), [change]);
  const setTitle = useCallback((title: string) => change(s => ({ ...s, title })), [change]);
  const setReplaceExisting = useCallback((replaceExisting: boolean) => change(s => ({ ...s, replaceExisting })), [change]);
  const setStep = useCallback((step: BuilderStepId) => change(s => ({ ...s, step }), false), [change]);

  /** The snapshot is missing or was built for another month. */
  const needsSnapshot = !state.snapshot || state.snapshotMonth !== state.month;
  /** Rows per table changed since the snapshot was built (applies after "Refresh data"). */
  const rowsStale = !needsSnapshot && state.snapshotTopLimit !== state.config.topLimit;

  /** Build (or rebuild) the data snapshot for the draft's month and config. */
  const generate = useCallback(async (): Promise<boolean> => {
    const s = stateRef.current;
    setBusy('generate');
    setError('');
    try {
      const snapshot = await buildSnapshot(website, s.month, s.config);
      setState(cur => ({ ...cur, snapshot, snapshotMonth: s.month, snapshotTopLimit: s.config.topLimit, createdAt: new Date().toISOString() }));
      setDirty(true);
      return true;
    } catch (err: unknown) {
      console.error('Failed to build report data:', err);
      setError((err as Error)?.message || 'The report data could not be built.');
      return false;
    } finally {
      setBusy(null);
    }
  }, [website]);

  /** A report for the draft's month that already exists (new reports only). */
  const existing = useMemo(() => {
    if (state.mode !== 'new') return null;
    const same = api.reports.filter(r => r.month === state.month);
    return same.find(r => !isReportCopy(r)) || same[0] || null;
  }, [api.reports, state.mode, state.month]);

  /** The draft as a report (null until the snapshot exists). Same object while nothing changes, so the preview does not rebuild. */
  const report: MonthlyReport | null = useMemo(() => {
    if (!state.snapshot) return null;
    const id = state.sourceId || reportIdFor(state.month, website.id);
    return {
      id,
      websiteId: website.id,
      month: state.snapshotMonth || state.month,
      title: state.title.trim() || defaultReportTitle(state.month),
      createdAt: state.createdAt,
      version: 2,
      config: state.config,
      snapshotData: state.snapshot
    };
  }, [state.snapshot, state.snapshotMonth, state.sourceId, state.month, state.title, state.createdAt, state.config, website.id]);

  const company = useMemo(
    () => api.profiles.find(p => p.id === state.config.companyProfileId) || api.profiles.find(p => p.isDefault) || api.profiles[0],
    [api.profiles, state.config.companyProfileId]
  );

  /** Write the draft to storage. Returns the saved report, or null when it could not be saved. */
  const save = useCallback(async (): Promise<MonthlyReport | null> => {
    if (needsSnapshot && !(await generate())) return null;
    const s = stateRef.current;
    if (!s.snapshot) return null;
    let id = s.sourceId;
    if (!id) {
      const own = reportIdFor(s.month, website.id);
      const taken = storage.getMonthlyReports(website.id).some(r => r.id === own);
      id = s.replaceExisting && existing ? existing.id : taken ? `${own}-copy-${Date.now().toString(36)}` : own;
    }
    const rep: MonthlyReport = {
      id,
      websiteId: website.id,
      month: s.month,
      title: s.title.trim() || defaultReportTitle(s.month),
      createdAt: s.createdAt,
      version: 2,
      // a custom design is copied into the config so the report keeps its look if the design is deleted
      config: withDesignSnapshot(s.config, api.customDesigns),
      snapshotData: s.snapshot
    };
    storage.saveMonthlyReport(rep);
    logActivity(s.mode === 'new' ? 'report_created' : 'report_saved', `${rep.title} (${monthLabel(rep.month)})`, website.id);
    setState(cur => ({ ...cur, mode: 'edit', sourceId: id, config: cur.config === s.config ? rep.config : cur.config }));
    setDirty(false);
    dirtyRef.current = false;
    clearStashedDraft();
    api.reload();
    return rep;
  }, [needsSnapshot, generate, website.id, existing, api]);

  /** Keep the draft in memory when the builder closes with unsaved changes. */
  const stashIfDirty = useCallback(() => {
    if (dirtyRef.current) stash = { siteId: website.id, state: stateRef.current };
  }, [website.id]);

  return {
    state,
    report,
    company,
    existing,
    dirty,
    busy,
    error,
    clearError: () => setError(''),
    needsSnapshot,
    rowsStale,
    patch,
    setNote,
    setEdit,
    resetEdits,
    setAiPrompt,
    applyAi,
    setMonth,
    setTitle,
    setReplaceExisting,
    setStep,
    generate,
    save,
    stashIfDirty
  };
}

export type ReportDraft = ReturnType<typeof useReportDraft>;
