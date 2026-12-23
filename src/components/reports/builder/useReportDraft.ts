import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MonthlyReport, ReportConfig, ReportSectionId, ReportSnapshotData, Website } from '../../../types';
import { storage } from '../../../services/storage';
import { defaultReportTitle, generateReportSnapshot, isCurrentReport, reportIdFor, reportProfileAndDesign, withDesignSnapshot } from '../../../services/reportGenerator';
import { SectionAiResult } from '../../../services/reportAi';
import { logActivity } from '../../../services/activityLog';
import { monthLabel, prevMonth } from '../../../utils/dates';
import { fullConfig, isReportCopy } from '../reportStatus';
import { MonthlyReportsApi } from '../useMonthlyReports';
import { BuilderStepId } from './steps';
import { ReportPresetId, presetPatch } from './presets';

/** Everything the builder edits. Autosaved to this browser as a draft; written to the report on Save. */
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
  /** New report: the report its settings were copied from (null = the defaults). */
  basedOn?: { id: string; month: string } | null;
  /** Quick create: open Review & edit as soon as the data is built. */
  quick?: boolean;
}

export type DraftInit = { mode: 'new'; quick?: boolean } | { mode: 'edit'; report: MonthlyReport } | { mode: 'restore'; state: DraftState };

/* ------------------------------------------------------------------ */
/* Draft autosave (this browser, per user, project and report)         */
/* ------------------------------------------------------------------ */
interface StoredDraft {
  siteId: string;
  state: DraftState;
  savedAt: string;
}
const DRAFT_PREFIX = () => `sl_report_draft_${storage.getAuthUser()?.id || 'anon'}_`;
/** Which draft it is: the edited report's id, or 'new'. */
const draftId = (s: DraftState) => s.sourceId || 'new';
/** Every report has its own draft, so starting a new report never drops the changes to another one. */
const draftKey = (siteId: string, id: string) => `${DRAFT_PREFIX()}${siteId}~${id}`;

/** The drafts of a project, newest first (drafts from before they were kept per report have no "~id" in their key). */
const readStashes = (siteId: string): (StoredDraft & { key: string })[] => {
  try {
    const base = DRAFT_PREFIX() + siteId;
    return Object.keys(localStorage)
      .filter(k => k === base || k.startsWith(base + '~'))
      .flatMap(key => {
        try {
          const d = JSON.parse(localStorage.getItem(key) || 'null') as StoredDraft | null;
          return d && d.siteId === siteId && d.state && typeof d.state.month === 'string' && d.state.config ? [{ ...d, key }] : [];
        } catch {
          return [];
        }
      })
      .sort((a, b) => (b.savedAt || '').localeCompare(a.savedAt || ''));
  } catch {
    return [];
  }
};
const readStash = (siteId: string, id?: string) => readStashes(siteId).find(d => !id || draftId(d.state) === id) || null;

/** Keep the draft in this browser. A large data snapshot is left out when it does not fit (it is rebuilt on resume). */
const writeStash = (siteId: string, state: DraftState): string | null => {
  const savedAt = new Date().toISOString();
  const put = (s: DraftState) => localStorage.setItem(draftKey(siteId, draftId(state)), JSON.stringify({ siteId, state: { ...s, quick: false }, savedAt }));
  try {
    const full = JSON.stringify(state.snapshot || null);
    put(full.length > 1500000 ? { ...state, snapshot: null, snapshotMonth: null, snapshotTopLimit: null } : state);
    return savedAt;
  } catch {
    try {
      put({ ...state, snapshot: null, snapshotMonth: null, snapshotTopLimit: null });
      return savedAt;
    } catch {
      return null;
    }
  }
};

/** The drafts left with unsaved changes (kept in this browser), for the "Continue editing" notice on the reports list. */
export const stashedDrafts = (siteId: string) => readStashes(siteId).filter((d, i, all) => all.findIndex(x => draftId(x.state) === draftId(d.state)) === i).map(d => ({ id: draftId(d.state), state: d.state, savedAt: d.savedAt }));
/** The draft of one report ('new' = a report not saved yet). */
export const stashedDraft = (siteId: string, id: string) => readStash(siteId, id)?.state ?? null;
/** When that draft was last saved (ISO), or null. */
export const stashedDraftSavedAt = (siteId: string, id: string) => readStash(siteId, id)?.savedAt ?? null;
/** Forget the stored draft of one report. */
export const clearStashedDraft = (siteId: string, id: string) => {
  try {
    readStashes(siteId).filter(d => draftId(d.state) === id).forEach(d => localStorage.removeItem(d.key));
  } catch {
    /* storage unavailable */
  }
};

/* ------------------------------------------------------------------ */
/* New and edit drafts                                                 */
/* ------------------------------------------------------------------ */
/** The most recent current-format report of the site (its settings are the defaults of a new one). */
export const lastReportOf = (reports: MonthlyReport[]) => reports.filter(isCurrentReport).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null;

/**
 * Settings a new report copies from the last one: sections, order, rows, tone, design and branding, company profile,
 * PDF layout, client and "prepared by" names, the business profile switch and what was left out. Never the month's
 * commentary, inline edits, title, introduction or AI prompts.
 */
const carryOver = (last: MonthlyReport): Partial<ReportConfig> => {
  const c = last.config;
  return {
    sections: c.sections,
    sectionOrder: c.sectionOrder,
    topLimit: c.topLimit,
    tone: c.tone,
    positive: c.positive,
    designId: c.designId,
    designSnapshot: c.designSnapshot,
    branding: c.branding ? { ...c.branding } : undefined,
    look: c.look ? { ...c.look } : undefined,
    companyProfileId: c.companyProfileId,
    pdf: c.pdf,
    useBusiness: c.useBusiness,
    clientName: c.clientName,
    preparedBy: c.preparedBy,
    exclusions: c.exclusions ? structuredClone(c.exclusions) : undefined
  };
};

const newDraft = (reports: MonthlyReport[], quick = false, fresh = false): DraftState => {
  const last = fresh ? null : lastReportOf(reports);
  const base: Partial<ReportConfig> = last ? carryOver(last) : {};
  const config = fullConfig({ ...base, ...reportProfileAndDesign(base) });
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
    step: 'setup',
    basedOn: last ? { id: last.id, month: last.month } : null,
    quick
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

/** A restored draft without its data: an edited report gets its saved data back (a new report is rebuilt). */
const restoreDraft = (s: DraftState, reports: MonthlyReport[]): DraftState => {
  if (s.snapshot || !s.sourceId) return s;
  const rep = reports.find(r => r.id === s.sourceId);
  return rep && isCurrentReport(rep) && rep.month === s.month ? { ...s, snapshot: rep.snapshotData, snapshotMonth: rep.month, snapshotTopLimit: rep.config.topLimit } : s;
};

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

/** What undo and redo restore. */
type HistoryEntry = Pick<DraftState, 'config' | 'title' | 'month' | 'replaceExisting'>;
const entryOf = (s: DraftState): HistoryEntry => ({ config: s.config, title: s.title, month: s.month, replaceExisting: s.replaceExisting });
/** Changes closer together than this are one undo step (typing a word, dragging a colour). */
const HISTORY_GAP_MS = 700;
const HISTORY_MAX = 60;
const AUTOSAVE_MS = 700;

/**
 * State and actions of the report builder: setup fields, config changes, inline edits, AI results, presets,
 * undo and redo, building the data snapshot, autosaving the draft to this browser and saving the report.
 */
export function useReportDraft(current: Website, api: MonthlyReportsApi, init: DraftInit) {
  // A draft belongs to the project it was started for: building, autosaving and saving never use another one.
  const owner = useRef(current);
  if (owner.current.id === current.id) owner.current = current;
  const website = owner.current;
  const foreign = website.id !== current.id;
  const [state, setState] = useState<DraftState>(() =>
    init.mode === 'restore' ? restoreDraft(init.state, api.reports) : init.mode === 'edit' ? editDraft(init.report) : newDraft(api.reports, !!init.quick)
  );
  const [dirty, setDirty] = useState(init.mode === 'restore');
  const [busy, setBusy] = useState<'generate' | null>(null);
  const [error, setError] = useState('');
  /** When the draft was last written to this browser (ISO), and whether a write is pending. */
  const [draftSavedAt, setDraftSavedAt] = useState<string | null>(null);
  const [draftPending, setDraftPending] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  /* ----------------------------- history ----------------------------- */
  const past = useRef<HistoryEntry[]>([]);
  const future = useRef<HistoryEntry[]>([]);
  const lastPush = useRef(0);
  const [, setHistoryVersion] = useState(0);
  const bump = () => setHistoryVersion(v => v + 1);

  /** Set the next state now (stateRef too, so two changes in one tick both apply). */
  const commit = useCallback((fn: (s: DraftState) => DraftState) => {
    const next = fn(stateRef.current);
    if (next === stateRef.current) return next;
    stateRef.current = next;
    setState(next);
    return next;
  }, []);

  const change = useCallback(
    (fn: (s: DraftState) => DraftState, markDirty = true) => {
      const before = stateRef.current;
      const after = commit(fn);
      if (after === before || !markDirty) return;
      const now = Date.now();
      if (now - lastPush.current > HISTORY_GAP_MS || !past.current.length) {
        past.current.push(entryOf(before));
        if (past.current.length > HISTORY_MAX) past.current.shift();
      }
      lastPush.current = now;
      future.current = [];
      bump();
      setDirty(true);
    },
    [commit]
  );

  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(entryOf(stateRef.current));
    lastPush.current = 0;
    commit(s => ({ ...s, ...prev }));
    setDirty(true);
    bump();
  }, [commit]);

  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(entryOf(stateRef.current));
    lastPush.current = 0;
    commit(s => ({ ...s, ...next }));
    setDirty(true);
    bump();
  }, [commit]);

  /* ----------------------------- edits ----------------------------- */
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
  const applyPreset = useCallback((id: ReportPresetId) => patch(presetPatch(id)), [patch]);
  /** New report: drop the settings copied from the last report and start from the defaults (keeps month and texts). */
  const startFromDefaults = useCallback(
    () =>
      change(s => {
        const d = newDraft([], false, true);
        return { ...s, config: { ...d.config, clientName: s.config.clientName, preparedBy: s.config.preparedBy, customIntro: s.config.customIntro }, basedOn: null };
      }),
    [change]
  );
  const setMonth = useCallback((month: string) => change(s => ({ ...s, month, replaceExisting: false })), [change]);
  const setTitle = useCallback((title: string) => change(s => ({ ...s, title })), [change]);
  const setReplaceExisting = useCallback((replaceExisting: boolean) => change(s => ({ ...s, replaceExisting })), [change]);
  const setStep = useCallback((step: BuilderStepId) => change(s => ({ ...s, step }), false), [change]);
  const clearQuick = useCallback(() => change(s => (s.quick ? { ...s, quick: false } : s), false), [change]);

  /** The snapshot is missing or was built for another month. */
  const needsSnapshot = !state.snapshot || state.snapshotMonth !== state.month;
  /** Rows per table changed since the snapshot was built (applies after "Refresh data"). */
  const rowsStale = !needsSnapshot && state.snapshotTopLimit !== state.config.topLimit;

  /** Builds running now (a quick month change can start a second one before the first ends). */
  const running = useRef(0);
  const inflight = useRef<{ month: string; topLimit: number; p: Promise<boolean> } | null>(null);
  /** Snapshots built in this session by month and rows (going back to a month reuses its data: no new AI call). */
  const built = useRef(new Map<string, ReportSnapshotData>());

  /**
   * Build (or rebuild) the data snapshot for the draft's month and config. A build already running for the same
   * month and rows is reused. A build that ends after the month was changed is dropped (returns false).
   */
  const generate = useCallback((opts?: { reuse?: boolean }): Promise<boolean> => {
    const s = stateRef.current;
    const cacheKey = `${s.month}|${s.config.topLimit}`;
    const cached = opts?.reuse ? built.current.get(cacheKey) : undefined;
    if (cached) {
      commit(cur => ({ ...cur, snapshot: cached, snapshotMonth: s.month, snapshotTopLimit: s.config.topLimit }));
      return Promise.resolve(true);
    }
    if (inflight.current && inflight.current.month === s.month && inflight.current.topLimit === s.config.topLimit) return inflight.current.p;
    running.current++;
    setBusy('generate');
    setError('');
    const p = (async () => {
      try {
        const snapshot = await buildSnapshot(website, s.month, s.config);
        built.current.set(cacheKey, snapshot);
        if (stateRef.current.month !== s.month) return false;
        commit(cur => ({ ...cur, snapshot, snapshotMonth: s.month, snapshotTopLimit: s.config.topLimit, createdAt: new Date().toISOString() }));
        // New data is a change to a saved report; a new report is unsaved anyway.
        if (s.mode === 'edit' && stateRef.current.mode === 'edit') setDirty(true);
        return true;
      } catch (err: unknown) {
        console.error('Failed to build report data:', err);
        if (stateRef.current.month === s.month) setError((err as Error)?.message || 'The report data could not be built.');
        return false;
      } finally {
        running.current--;
        if (!running.current) setBusy(null);
        if (inflight.current?.p === p) inflight.current = null;
      }
    })();
    inflight.current = { month: s.month, topLimit: s.config.topLimit, p };
    return p;
  }, [website, commit]);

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

  /* ----------------------------- autosave ----------------------------- */
  useEffect(() => {
    if (!dirty) {
      setDraftPending(false);
      return;
    }
    setDraftPending(true);
    const t = setTimeout(() => {
      const at = writeStash(website.id, stateRef.current);
      setDraftPending(false);
      if (at) setDraftSavedAt(at);
    }, AUTOSAVE_MS);
    return () => clearTimeout(t);
  }, [state, dirty, website.id]);

  /** Write the draft to storage. Returns the saved report, or null when it could not be saved. */
  const save = useCallback(async (): Promise<MonthlyReport | null> => {
    if (foreign) {
      setError(`This draft belongs to ${website.name}. Open that project to save it.`);
      return null;
    }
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
    commit(cur => ({ ...cur, mode: 'edit', sourceId: id, config: cur.config === s.config ? rep.config : cur.config, quick: false }));
    setDirty(false);
    dirtyRef.current = false;
    clearStashedDraft(website.id, draftId(s));
    setDraftSavedAt(null);
    api.reload();
    return rep;
  }, [needsSnapshot, generate, website.id, website.name, foreign, existing, api, commit]);

  /** Keep the draft in this browser right away (the builder is closing with unsaved changes). Returns which draft it is. */
  const stashIfDirty = useCallback(() => {
    if (dirtyRef.current) writeStash(website.id, stateRef.current);
    return draftId(stateRef.current);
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
    draftSavedAt,
    draftPending,
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0,
    undo,
    redo,
    patch,
    setNote,
    setEdit,
    resetEdits,
    setAiPrompt,
    applyAi,
    applyPreset,
    startFromDefaults,
    setMonth,
    setTitle,
    setReplaceExisting,
    setStep,
    clearQuick,
    generate,
    save,
    stashIfDirty
  };
}

export type ReportDraft = ReturnType<typeof useReportDraft>;
