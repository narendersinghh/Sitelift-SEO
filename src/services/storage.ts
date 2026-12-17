import {
  Website,
  GaConnection,
  GscConnection,
  PageMetricDaily,
  GscQueryMetricDaily,
  Keyword,
  KeywordRankSnapshot,
  CategoryRule,
  Insight,
  Activity,
  MonthlyReport,
  GlobalSettings,
  SyncJob,
  InstallerState,
  SubmittedPageItem,
  SearchExtras,
  PageIndexStatus,
  AppVersionState,
  ReleaseSnapshot,
  GitHubReleaseInfo,
  AuthUser,
  UserAccount,
  CompanyProfile,
  ReportBranding,
  ReportDesign
} from '../types';

import { api, ApiProgress } from './api';

const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

// Clean defaults for a fresh installation (no demo data).
const initialWebsites: Website[] = [];
const initialGaConnections: Record<string, GaConnection> = {};
const initialGscConnections: Record<string, GscConnection> = {};
const initialCategoryRules: CategoryRule[] = [];
const initialKeywords: Keyword[] = [];
const initialRankSnapshots: KeywordRankSnapshot[] = [];
const initialInsights: Insight[] = [];
const initialActivities: Activity[] = [];
const initialMonthlyReports: MonthlyReport[] = [];
const initialInstallerState = { isInstalled: true } as unknown as InstallerState;
export const initialGlobalSettings: GlobalSettings = {
  appName: 'Sitelift',
  timezone: 'Asia/Kolkata',
  dateFormat: 'YYYY-MM-DD',
  defaultReportDay: 1,
  googleAuthMethod: 'service_account',
  googleClientId: '',
  googleClientSecret: '',
  googleConnectedAccount: { email: '', connectedAt: '', status: 'disconnected', scopes: [] },
  serpProvider: 'built_in',
  serpApiKey: '',
  serpApiEndpoint: '',
  serpCustomHeaders: '',
  brightDataApiToken: '',
  brightDataZone: '',
  brightDataDepthLimit: 100,
  defaultRetentionDaysDailyMetrics: 365,
  defaultRetentionDaysGscQueries: 180,
  defaultRetentionDaysRankSnapshots: 730,
  defaultRetentionDaysSyncLogs: 60,
  storeRawApiResponses: false,
  cronSecretToken: '',
  autoCronEnabled: true,
  emailNotifications: false,
  notificationEmail: '',
  aiSettings: { enabled: false, provider: 'gemini', apiKey: '', model: 'gemini-2.5-flash', customEndpoint: '', temperature: 0.7 }
};

/** Company / agency profile shown on reports. Empty by default — nothing is hard-coded. */
export const initialCompanyProfile: CompanyProfile = {
  name: '',
  logoUrl: '',
  website: '',
  email: '',
  phone: '',
  address: '',
  brandColor: '#101ec5',
  footerText: '',
  preparedBy: ''
};

/** A saved company profile: always has an id; exactly one profile in the list is the default. */
export type StoredCompanyProfile = CompanyProfile & { id: string; isDefault?: boolean; updatedAt?: string };

/** Id given to the profile migrated from the single legacy `sitelift_company_profile` key. */
export const LEGACY_COMPANY_PROFILE_ID = 'default';

const HEX = /^#[0-9a-f]{6}$/i;
const BRANDING_COLORS: (keyof ReportBranding)[] = ['primaryColor', 'accentColor', 'backgroundColor', 'surfaceColor', 'textColor'];
const BRANDING_TEXT: (keyof ReportBranding)[] = ['headingFont', 'bodyFont', 'logoUrl', 'logoDarkUrl', 'logoIconUrl'];

/** Keep only known, well-formed branding fields (colours must be #rrggbb; empty values are dropped). */
export const cleanBranding = (b: unknown): Partial<ReportBranding> => {
  const out: Partial<ReportBranding> = {};
  if (!b || typeof b !== 'object') return out;
  const src = b as Record<string, unknown>;
  BRANDING_COLORS.forEach(k => {
    const v = typeof src[k] === 'string' ? (src[k] as string).trim() : '';
    if (HEX.test(v)) (out as any)[k] = v;
  });
  BRANDING_TEXT.forEach(k => {
    const v = typeof src[k] === 'string' ? (src[k] as string).trim() : '';
    if (v) (out as any)[k] = v;
  });
  return out;
};

const STORAGE_KEYS = {
  WEBSITES: 'sitelift_websites',
  GA_CONNECTIONS: 'sitelift_ga_connections',
  GSC_CONNECTIONS: 'sitelift_gsc_connections',
  CATEGORY_RULES: 'sitelift_category_rules',
  KEYWORDS: 'sitelift_keywords',
  RANK_SNAPSHOTS: 'sitelift_rank_snapshots',
  PAGE_METRICS: 'sitelift_page_metrics',
  GSC_METRICS: 'sitelift_gsc_metrics',
  INSIGHTS: 'sitelift_insights',
  ACTIVITIES: 'sitelift_activities',
  MONTHLY_REPORTS: 'sitelift_monthly_reports',
  GLOBAL_SETTINGS: 'sitelift_global_settings',
  SYNC_JOBS: 'sitelift_sync_jobs',
  INSTALLER_STATE: 'sitelift_installer_state',
  ACTIVE_WEBSITE_ID: 'sitelift_active_website_id',
  AUTH_USER: 'sitelift_auth_user',
  USERS: 'sitelift_users',
  VERSION_STATE: 'sitelift_version_state',
  SUBMITTED_PAGES: 'sitelift_submitted_pages',
  HIDDEN_PAGES: 'sitelift_hidden_pages',
  COMPANY_PROFILE: 'sitelift_company_profile',
  COMPANY_PROFILES: 'sitelift_company_profiles',
  REPORT_DESIGNS: 'sitelift_report_designs',
  SEARCH_EXTRAS: 'sitelift_search_extras',
  PROJECT_SUMMARIES: 'sitelift_project_summaries'
};

/**
 * The large collections are stored per project on the server and downloaded when a project is opened
 * (see ensureSite), not at sign-in. In the cache each project's part sits under "<key>@<projectId>",
 * in the stored shape: the project's rows, or a map with only the project's own key.
 */
const SITE_KEYS = [STORAGE_KEYS.PAGE_METRICS, STORAGE_KEYS.GSC_METRICS, STORAGE_KEYS.SEARCH_EXTRAS, STORAGE_KEYS.SUBMITTED_PAGES];
const SITE_KEY_SET = new Set(SITE_KEYS);
const MAP_SITE_KEYS = new Set([STORAGE_KEYS.SEARCH_EXTRAS, STORAGE_KEYS.SUBMITTED_PAGES]);
const siteKey = (key: string, siteId: string) => key + '@' + siteId;
const baseKey = (key: string) => {
  const i = key.indexOf('@');
  return i < 0 ? key : key.slice(0, i);
};

/** What the overview shows for a project that is not open (kept on the server, see projectSummaries.ts). */
export interface ProjectSummaryPeriod {
  sessions: number;
  sessionsPrev: number | null;
  clicks: number;
  clicksPrev: number | null;
  declining: number | null;
  loss: number | null;
}
export interface ProjectSummary {
  /** Server version of the project's data the numbers were worked out from. */
  version: string;
  at: string;
  /** All stored organic sessions and Search Console clicks (Projects page). */
  totalSessions: number;
  totalClicks: number;
  periods: Record<string, ProjectSummaryPeriod>;
}

// Keys that are kept per-browser / in memory only and never written to the server.
const LOCAL_KEYS = new Set([STORAGE_KEYS.ACTIVE_WEBSITE_ID]);
const MEMORY_KEYS = new Set([STORAGE_KEYS.AUTH_USER, STORAGE_KEYS.USERS]);

import { Snapshot, snapshotOf } from './fingerprint';
import { seoChannelSet } from './channels';

/** Below this size the workspace load is fingerprinted on the main thread (a worker would not pay off). */
const WORKER_MIN_BYTES = 1_500_000;
/** Lists at least this long come back from the worker as plain numbers (much cheaper to hand over than a Map). */
const PACKED_MIN_ROWS = 2000;

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
type SaveListener = (status: SaveStatus, message?: string) => void;

/** Website records completed with default status / timezone / brand terms (see getWebsites). */
const normalizedSites = new WeakMap<Website, Website>();
/** Shared empty result for a project without rows (never modified). */
const EMPTY_LIST: any[] = Object.freeze([]) as unknown as any[];

class StorageService {
  private cache: Record<string, any> = {};
  private pending = new Map<string, ReturnType<typeof setTimeout>>();
  private inflight = 0;
  private listeners = new Set<SaveListener>();
  // A fingerprint of every record (list id or map key) as last agreed with the server. Saves send only the
  // records whose fingerprint changed, plus the removed ids, so big collections never travel whole.
  private synced = new Map<string, Snapshot | null>();
  private versions = new Map<string, number>();
  private failed = new Set<string>();
  public lastSaveError = '';
  private writeGuard: ((key: string) => boolean) | null = null;
  public setWriteGuard(fn: (key: string) => boolean): void {
    this.writeGuard = fn;
  }

  // Fingerprints of the last workspace load, computed in a worker; saves wait for them (see load).
  private snapsReady: Promise<void> | null = null;
  // Per-collection change counters and memoized per-project views of the large collections (see bySite).
  private gens = new Map<string, number>();
  private epoch = 0;
  private siteViews = new Map<string, { epoch: number; gen: number; src: any[]; groups: Map<string, any[]> }>();
  private defaults = new Map<string, { fb: unknown; epoch: number; gen: number; v: any }>();
  // Projects whose large collections are in the cache, downloads in progress, and fingerprints still being made.
  private loadedSites = new Set<string>();
  private siteLoads = new Map<string, Promise<void>>();
  private siteSnaps = new Map<string, Promise<void>>();
  private siteListeners = new Set<() => void>();
  /** Server version of each project's data (changes whenever any of its large collections is written). */
  private siteVers = new Map<string, string>();

  private snapshot(v: any): Snapshot | null {
    return snapshotOf(v);
  }

  /** Changes whenever the collection is replaced, saved or reloaded: a cheap cache key for derived data. */
  public dataVersion(key: string): string {
    return this.epoch + ':' + (this.gens.get(key) || 0);
  }

  /** Changes whenever one project's large collections change (other projects loading or saving leave it alone). */
  public siteDataVersion(siteId: string): string {
    return this.epoch + ':' + SITE_KEYS.map(k => this.gens.get(siteKey(k, siteId)) || 0).join('.');
  }

  private touch(key: string) {
    this.gens.set(key, (this.gens.get(key) || 0) + 1);
    // a project's part changing also changes the collection's version (derived data is keyed on it)
    const b = baseKey(key);
    if (b !== key) this.gens.set(b, (this.gens.get(b) || 0) + 1);
  }

  /**
   * The records of one project from a large collection, filtered once and reused until the collection changes
   * (screens ask for the same project's rows many times per render). Callers must not modify the returned array.
   */
  private bySite<T extends { websiteId?: string }>(key: string, list: T[], websiteId: string): T[] {
    const gen = this.gens.get(key) || 0;
    let hit = this.siteViews.get(key);
    if (!hit || hit.src !== list || hit.gen !== gen || hit.epoch !== this.epoch) {
      // one pass groups every project's rows (the dashboard asks for each project in turn)
      const groups = new Map<string, T[]>();
      for (const r of list) {
        const g = groups.get(r.websiteId as string);
        if (g) g.push(r);
        else groups.set(r.websiteId as string, [r]);
      }
      hit = { epoch: this.epoch, gen, src: list, groups };
      this.siteViews.set(key, hit);
    }
    return (hit.groups.get(websiteId) as T[]) || [];
  }

  private envelope(key: string): { body: string; snap: Snapshot | null } {
    const value = this.cache[key] ?? null;
    const prev = this.synced.get(key);
    const snap = this.snapshot(value);
    if (prev && snap && (prev.kind === snap.kind || prev.h.size === 0)) {
      const deleted = Array.from(prev.h.keys()).filter(id => !snap.h.has(id));
      if (snap.kind === 'list') {
        const changed: any[] = [];
        const front: string[] = [];
        const kept: string[] = [];
        for (const x of value) {
          const id = String(x.id);
          const old = prev.h.get(id);
          if (old === undefined && !kept.length) front.push(id);
          if (old !== undefined) kept.push(id);
          if (old !== snap.h.get(id)) changed.push(x);
        }
        // Records that were moved (e.g. a list re-sorted by the user) also send the new order of ids.
        const was = Array.from(prev.h.keys()).filter(id => snap.h.has(id));
        const moved = was.some((id, i) => id !== kept[i]);
        if (!changed.length && !deleted.length && !moved) return { body: '', snap };
        return { body: JSON.stringify({ __sl: 2, patch: 'list', value: changed, deleted, front, ...(moved ? { order: Array.from(snap.h.keys()) } : {}) }), snap };
      }
      const changed: Record<string, any> = {};
      snap.h.forEach((f, k) => { if (prev.h.get(k) !== f) changed[k] = value[k]; });
      if (!deleted.length && !Object.keys(changed).length) return { body: '', snap };
      return { body: JSON.stringify({ __sl: 2, patch: 'map', value: changed, deleted }), snap };
    }
    // First save of a collection the server does not have yet (or a plain value): send it whole.
    return { body: JSON.stringify({ __sl: 2, value, deleted: [], replace: false }), snap };
  }

  /** Send a save, in parts when it is large (each request stays well below the server's upload limits). */
  private async put(key: string, body: string): Promise<{ value?: any; version?: string }> {
    const size = 4_000_000;
    if (body.length <= size) return api<{ value?: any; version?: string }>('state/' + key, { method: 'PUT', raw: body });
    const parts: string[] = [];
    for (let i = 0; i < body.length;) {
      let end = Math.min(i + size, body.length);
      const c = body.charCodeAt(end - 1);
      if (end < body.length && c >= 0xd800 && c <= 0xdbff) end--; // never split a surrogate pair
      parts.push(body.slice(i, end));
      i = end;
    }
    const upload = randomToken().slice(0, 24);
    let res: any = null;
    for (let i = 0; i < parts.length; i++) {
      res = await api<{ value?: any }>(`state/${key}?part=${i + 1}&parts=${parts.length}&upload=${upload}`, { method: 'PUT', raw: parts[i] });
    }
    return res || {};
  }

  private unsavedKey(key: string) {
    return `sl_unsaved_${this.cache[STORAGE_KEYS.AUTH_USER]?.id || 'anon'}_${key}`;
  }

  private keepUnsaved(key: string, body: string) {
    try {
      localStorage.setItem(this.unsavedKey(key), body);
    } catch {
      /* quota: nothing more we can do */
    }
  }

  /** Send changes that could not be saved earlier (e.g. the session had expired). */
  private async replayUnsaved(): Promise<number> {
    const prefix = this.unsavedKey('');
    let n = 0;
    for (const lk of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
      const key = lk.slice(prefix.length);
      try {
        const res = await this.put(key, localStorage.getItem(lk) || 'null');
        const value = res && 'value' in res ? res.value : (await api<{ value: any }>('state/' + key)).value;
        this.cache[key] = value;
        this.touch(key);
        this.synced.set(key, this.snapshot(value));
        localStorage.removeItem(lk);
        n++;
      } catch (e: any) {
        // saves of a whole per-project collection made by the previous version can no longer be applied
        if (e?.status === 409 && SITE_KEY_SET.has(key)) localStorage.removeItem(lk);
        /* otherwise keep it for the next attempt */
      }
    }
    return n;
  }

  /** Retry every save that failed. */
  public retryFailedSaves(): void {
    Array.from(this.failed).forEach(k => this.schedule(k));
    this.replayUnsaved().then(n => n && this.emit('saved'));
  }

  private get<T>(key: string, fallback: T): T {
    if (LOCAL_KEYS.has(key)) {
      try {
        const v = localStorage.getItem(key);
        return v ? JSON.parse(v) : fallback;
      } catch {
        return fallback;
      }
    }
    let v = this.cache[key];
    // The server stores an empty map as [] (PHP has one array type). Treat it as {} for map keys,
    // otherwise entries written as map[id] = … would be dropped when the value is saved.
    if (Array.isArray(v) && v.length === 0 && fallback && typeof fallback === 'object' && !Array.isArray(fallback)) {
      v = this.cache[key] = {};
    }
    if (v !== null && v !== undefined) return v;
    // never hand out (and later mutate) the shared default objects; one copy per collection is reused until
    // the collection is saved or the workspace reloads (some screens read the same default thousands of times)
    if (!fallback || typeof fallback !== 'object') return fallback;
    const d = this.defaults.get(key);
    if (d && d.fb === fallback && d.epoch === this.epoch && d.gen === (this.gens.get(key) || 0)) return d.v;
    const copy = structuredClone(fallback);
    this.defaults.set(key, { fb: fallback, epoch: this.epoch, gen: this.gens.get(key) || 0, v: copy });
    return copy;
  }

  private set<T>(key: string, value: T): void {
    if (LOCAL_KEYS.has(key)) {
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {
        /* ignore quota / private mode */
      }
      return;
    }
    this.cache[key] = value;
    this.touch(key);
    if (MEMORY_KEYS.has(key)) return;
    // Collections this user's access level may not change stay local (the API would refuse them).
    if (this.writeGuard && !this.writeGuard(baseKey(key))) return;
    this.versions.set(key, (this.versions.get(key) || 0) + 1);
    this.schedule(key);
  }

  private schedule(key: string) {
    const t = this.pending.get(key);
    if (t) clearTimeout(t);
    this.emit('saving');
    this.pending.set(key, setTimeout(() => this.flushKey(key), 350));
  }

  private async flushKey(key: string) {
    this.pending.delete(key);
    this.inflight++;
    if (this.snapsReady) await this.snapsReady;
    const siteSnap = this.siteSnaps.get(key);
    if (siteSnap) await siteSnap;
    const { body, snap } = this.envelope(key);
    const version = this.versions.get(key) || 0;
    try {
      const res = body ? await this.put(key, body) : null; // nothing changed: no request
      // Adopt the merged result (it includes records saved meanwhile from other tabs or people),
      // unless the user changed this collection again while the save was in flight.
      const adopt = !!res && 'value' in res;
      if (adopt && (this.versions.get(key) || 0) === version && !this.pending.has(key)) {
        this.cache[key] = res.value;
        this.touch(key);
      }
      this.synced.set(key, adopt ? this.snapshot(res.value) : snap);
      if (res?.version) this.siteVers.set(key.slice(key.indexOf('@') + 1), res.version);
      this.failed.delete(key);
      try { localStorage.removeItem(this.unsavedKey(key)); } catch { /* ignore */ }
      this.lastSaveError = this.failed.size ? this.lastSaveError : '';
    } catch (e: any) {
      this.failed.add(key);
      this.keepUnsaved(key, body);
      this.lastSaveError = e?.status === 401 ? 'You were signed out. Your changes are kept and will be saved after you sign in again.' : e?.message || 'Could not save changes to the server.';
    } finally {
      this.inflight--;
      if (this.inflight === 0 && this.pending.size === 0) this.emit(this.lastSaveError ? 'error' : 'saved', this.lastSaveError);
    }
  }

  /** Immediately send all pending changes (used before logout / page unload). */
  public async flush(): Promise<void> {
    const keys = Array.from(this.pending.keys());
    keys.forEach(k => clearTimeout(this.pending.get(k)!));
    await Promise.all(keys.map(k => this.flushKey(k)));
  }

  public flushOnUnload(): void {
    this.pending.forEach((t, key) => {
      clearTimeout(t);
      try {
        const { body } = this.envelope(key);
        if (!body) return;
        // Beacons are capped at ~64 KB; anything larger is kept locally and saved on the next visit.
        if (body.length > 60000 || !navigator.sendBeacon('api/state/' + key, new Blob([body], { type: 'application/json' }))) this.keepUnsaved(key, body);
      } catch {
        /* ignore */
      }
    });
    this.pending.clear();
  }

  public hasPendingChanges(): boolean {
    return this.pending.size > 0 || this.inflight > 0;
  }

  public onSaveStatus(fn: SaveListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(status: SaveStatus, message?: string) {
    this.listeners.forEach(l => l(status, message));
  }

  /** Load the full workspace state from the server. */
  public async load(opts: { onProgress?: ApiProgress; signal?: AbortSignal } = {}): Promise<void> {
    let bytes: ArrayBuffer | null = null;
    const res = await api<{ state: Record<string, any> }>('state', { onBody: b => (bytes = b), onProgress: opts.onProgress, signal: opts.signal });
    SITE_KEYS.forEach(k => delete res.state?.[k]); // never part of this download (a server not yet updated)
    // projects that were open stay open: their data is downloaded again below
    const reopen = Array.from(this.loadedSites);
    this.cache = { ...(res.state || {}), [STORAGE_KEYS.AUTH_USER]: this.cache[STORAGE_KEYS.AUTH_USER], [STORAGE_KEYS.USERS]: this.cache[STORAGE_KEYS.USERS] };
    this.epoch++;
    this.loadedSites.clear();
    this.siteLoads.clear();
    this.siteSnaps.clear();
    this.siteViews.clear();
    this.synced.clear();
    this.snapsReady = null;
    // Saves send only changed records, so each collection is fingerprinted as loaded. For a large workspace that
    // takes long enough to hold up the first screen: a worker does it on its own copy of the answer while the app
    // renders, and saves wait for it.
    const state = res.state || {};
    const useWorker = !!bytes && (bytes as ArrayBuffer).byteLength >= WORKER_MIN_BYTES && typeof Worker !== 'undefined';
    // ids of the long lists in load order, read now (before anything can change them): the worker sends back
    // only their fingerprints, in the same order
    const ids: Record<string, string[]> = {};
    if (useWorker) for (const k of Object.keys(state)) {
      const v = state[k];
      if (Array.isArray(v) && v.length >= PACKED_MIN_ROWS && v.every(x => x && typeof x === 'object' && 'id' in x)) ids[k] = v.map(x => String(x.id));
    }
    const worker = useWorker ? this.startSnapshotWorker(bytes as unknown as ArrayBuffer, Object.keys(ids)) : null;
    if (worker) this.snapsReady = worker.then(({ out, packed }) => {
      for (const k of Object.keys(packed)) {
        const fps = packed[k];
        const list = ids[k];
        if (!list || list.length !== fps.length) continue; // should not happen; fall back below
        const h = new Map<string, number>();
        for (let i = 0; i < list.length; i++) h.set(list[i], fps[i]);
        out[k] = { kind: 'list', h };
      }
      Object.keys(state).forEach(k => { if (!this.synced.has(k)) this.synced.set(k, k in out ? out[k] : this.snapshot(state[k])); });
    }, () => {
      // no worker (old browser or blocked): fingerprint here, from the values as loaded where still possible
      Object.keys(state).forEach(k => { if (!this.synced.has(k)) this.synced.set(k, this.snapshot(state[k])); });
    }).finally(() => { this.snapsReady = null; });
    else Object.entries(state).forEach(([k, v]) => this.synced.set(k, this.snapshot(v)));
    this.failed.clear();
    // Saves left over from the last visit go first, but never hold up the start for long: what has not been
    // sent after 20 seconds stays on this device for the next attempt.
    await Promise.race([this.replayUnsaved(), new Promise(r => setTimeout(r, 20000))]);
    if (!this.cache[STORAGE_KEYS.GLOBAL_SETTINGS]) {
      this.set(STORAGE_KEYS.GLOBAL_SETTINGS, { ...initialGlobalSettings, cronSecretToken: 'sl_' + randomToken() });
    }
    this.init();
    const known = new Set(this.getWebsites().map(w => w.id));
    await Promise.all(reopen.filter(id => known.has(id)).map(id => this.ensureSite(id)));
    this.emitSites();
  }

  /* ------------------------- Per-project data (loaded on demand) ------------------------- */

  /** True when the project's large collections are in memory (or there is no project). */
  public isSiteLoaded(siteId: string | null | undefined): boolean {
    return !siteId || this.loadedSites.has(siteId);
  }

  /** Called whenever a project's data finishes loading or is let go. */
  public onSitesChange(fn: () => void): () => void {
    this.siteListeners.add(fn);
    return () => this.siteListeners.delete(fn);
  }

  private emitSites() {
    this.siteListeners.forEach(l => l());
  }

  /** Download a project's large collections once (later calls wait for the same download). */
  public ensureSite(siteId: string, opts: { onProgress?: ApiProgress; signal?: AbortSignal } = {}): Promise<void> {
    if (!siteId || this.loadedSites.has(siteId)) return Promise.resolve();
    let p = this.siteLoads.get(siteId);
    if (!p) {
      p = this.fetchSite(siteId, opts).finally(() => {
        if (this.siteLoads.get(siteId) === p) this.siteLoads.delete(siteId);
      });
      this.siteLoads.set(siteId, p);
    }
    return p;
  }

  private async fetchSite(siteId: string, opts: { onProgress?: ApiProgress; signal?: AbortSignal }): Promise<void> {
    const epoch = this.epoch;
    const prog = new Map<string, [number, number]>();
    const report = (k: string, loaded: number, total: number) => {
      prog.set(k, [loaded, total]);
      let l = 0;
      let t = 0;
      prog.forEach(([a, b]) => { l += a; t += b; });
      opts.onProgress?.(l, prog.size === SITE_KEYS.length ? t : 0, false);
    };
    const parts = await Promise.all(
      SITE_KEYS.map(async k => {
        let bytes: ArrayBuffer | null = null;
        const res = await api<{ value: any; version?: string }>('state/' + encodeURIComponent(siteKey(k, siteId)), {
          onBody: b => (bytes = b),
          onProgress: (l, t) => report(k, l, t),
          signal: opts.signal
        });
        return { k, value: res.value, version: res.version, bytes: bytes as ArrayBuffer | null };
      })
    );
    opts.onProgress?.(0, 0, true);
    if (epoch !== this.epoch) return; // the workspace was loaded again meanwhile (it reopens what it needs)
    for (const { k, value, version, bytes } of parts) {
      const ck = siteKey(k, siteId);
      const v = value ?? (MAP_SITE_KEYS.has(k) ? {} : []);
      this.cache[ck] = v;
      this.touch(ck);
      if (version) this.siteVers.set(siteId, version);
      const long = Array.isArray(v) && v.length >= PACKED_MIN_ROWS;
      if (bytes && (bytes as ArrayBuffer).byteLength >= WORKER_MIN_BYTES && long && typeof Worker !== 'undefined') {
        // fingerprint off the main thread, from the bytes the server sent; saves of this part wait for it
        const ids = (v as any[]).map(x => String(x?.id));
        this.synced.delete(ck);
        const done = this.startSnapshotWorker(bytes, [k], k).then(
          ({ packed }) => {
            const fps = packed[k];
            if (!fps || fps.length !== ids.length) throw new Error('fingerprints do not match');
            const h = new Map<string, number>();
            for (let i = 0; i < ids.length; i++) h.set(ids[i], fps[i]);
            this.synced.set(ck, { kind: 'list', h });
          }
        ).catch(() => {
          if (this.cache[ck] === v) this.synced.set(ck, this.snapshot(v));
        }).finally(() => this.siteSnaps.delete(ck));
        this.siteSnaps.set(ck, done);
      } else this.synced.set(ck, this.snapshot(v));
    }
    this.loadedSites.add(siteId);
    this.emitSites();
  }

  /**
   * Let go of a project's large collections (another project is open, or a background task is done with it).
   * Changes still waiting to be saved are sent first. The open project is never let go.
   */
  public async releaseSite(siteId: string): Promise<void> {
    if (!this.loadedSites.has(siteId) || siteId === this.getActiveWebsiteId() || this.pins.has(siteId)) return;
    const keys = SITE_KEYS.map(k => siteKey(k, siteId));
    const waiting = keys.filter(k => this.pending.has(k));
    waiting.forEach(k => clearTimeout(this.pending.get(k)!));
    await Promise.all(waiting.map(k => this.flushKey(k)));
    if (keys.some(k => this.failed.has(k) || this.pending.has(k)) || siteId === this.getActiveWebsiteId() || this.pins.has(siteId)) return; // keep unsaved changes
    keys.forEach(k => {
      delete this.cache[k];
      this.synced.delete(k);
      this.touch(k);
    });
    this.loadedSites.delete(siteId);
    this.emitSites();
  }

  /**
   * Work with a project's data that may not be open (background tasks): it is downloaded if needed, kept while
   * fn runs, and let go afterwards unless it is the open project.
   */
  public async withSite<T>(siteId: string, fn: () => Promise<T> | T): Promise<T> {
    this.pins.set(siteId, (this.pins.get(siteId) || 0) + 1);
    try {
      await this.ensureSite(siteId);
      return await fn();
    } finally {
      const n = (this.pins.get(siteId) || 1) - 1;
      if (n) this.pins.set(siteId, n);
      else {
        this.pins.delete(siteId);
        this.releaseSite(siteId);
      }
    }
  }
  private pins = new Map<string, number>();

  /** Let go of every project but the open one (keeps memory low after switching projects). */
  public releaseOtherSites(): void {
    const active = this.getActiveWebsiteId();
    Array.from(this.loadedSites).filter(id => id !== active).forEach(id => { this.releaseSite(id); });
  }

  /** Server version of each project's data (cheap; used to tell whether a kept summary is still current). */
  public async fetchSiteVersions(): Promise<Record<string, string>> {
    const res = await api<{ versions: Record<string, string> }>('state/versions');
    Object.entries(res.versions || {}).forEach(([id, v]) => this.siteVers.set(id, v));
    return res.versions || {};
  }

  public siteVersion(siteId: string): string {
    return this.siteVers.get(siteId) || '';
  }

  public getProjectSummary(siteId: string): ProjectSummary | null {
    return this.get<Record<string, ProjectSummary>>(STORAGE_KEYS.PROJECT_SUMMARIES, {})[siteId] || null;
  }

  public saveProjectSummary(siteId: string, summary: ProjectSummary): void {
    const all = { ...this.get<Record<string, ProjectSummary>>(STORAGE_KEYS.PROJECT_SUMMARIES, {}) };
    all[siteId] = summary;
    this.set(STORAGE_KEYS.PROJECT_SUMMARIES, all);
  }

  /** Remove a project's large collections on the server (project deleted permanently). */
  private clearSiteData(siteId: string): void {
    SITE_KEYS.forEach(k => {
      const ck = siteKey(k, siteId);
      const empty = MAP_SITE_KEYS.has(k) ? {} : [];
      const t = this.pending.get(ck);
      if (t) clearTimeout(t);
      this.pending.delete(ck);
      this.cache[ck] = empty;
      this.touch(ck);
      if (this.writeGuard && !this.writeGuard(k)) return;
      // replace: the server drops every stored row of the project
      api('state/' + encodeURIComponent(ck), { method: 'PUT', raw: JSON.stringify({ __sl: 2, value: empty, deleted: [], replace: true }) })
        .then(() => this.synced.set(ck, this.snapshot(empty)))
        .catch(() => { /* reported by the API hook */ });
    });
  }

  private startSnapshotWorker(bytes: ArrayBuffer, packedKeys: string[], key?: string): Promise<{ out: Record<string, Snapshot | null>; packed: Record<string, Float64Array> }> {
    return new Promise((resolve, reject) => {
      let w: Worker;
      try {
        w = new Worker(new URL('./snapshotWorker.ts', import.meta.url), { type: 'module' });
      } catch (e) {
        reject(e);
        return;
      }
      w.onmessage = (e: MessageEvent<{ ok: boolean; out?: Record<string, Snapshot | null>; packed?: Record<string, Float64Array>; error?: string }>) => {
        w.terminate();
        if (e.data?.ok && e.data.out) resolve({ out: e.data.out, packed: e.data.packed || {} });
        else reject(new Error(e.data?.error || 'snapshot worker failed'));
      };
      w.onerror = e => {
        w.terminate();
        reject(e);
      };
      const copy = bytes.slice(0); // the worker takes its own copy; the page keeps the original
      w.postMessage({ bytes: copy, packedKeys, key }, [copy]);
    });
  }

  public init(): void {
    const sites = this.getWebsites();
    const active = this.getActiveWebsiteId();
    if (sites.length && !sites.some(s => s.id === active)) this.setActiveWebsiteId(sites[0].id);
  }

  /** Wipe all workspace data (websites, metrics, keywords, settings) on the server. */
  public async resetToDefaults(): Promise<void> {
    await this.flush();
    await api('state/reset', { body: {} });
    const auth = this.cache[STORAGE_KEYS.AUTH_USER];
    const users = this.cache[STORAGE_KEYS.USERS];
    this.cache = { [STORAGE_KEYS.AUTH_USER]: auth, [STORAGE_KEYS.USERS]: users };
    this.epoch++;
    this.loadedSites.clear();
    this.siteLoads.clear();
    this.emitSites();
    this.set(STORAGE_KEYS.GLOBAL_SETTINGS, { ...initialGlobalSettings, cronSecretToken: 'sl_' + randomToken() });
    this.setActiveWebsiteId('');
  }

  /** Delete granular data older than the retention windows in settings. Returns rows removed. */
  public pruneRetention(): number {
    const st = this.getGlobalSettings();
    const cut = (days?: number) => new Date(Date.now() - Math.max(30, days || 365) * 86400000).toISOString().slice(0, 10);
    let removed = 0;
    const prune = <T,>(key: string, field: keyof T, days?: number) => {
      const list = this.get<T[]>(key, []);
      const c = cut(days);
      const kept = list.filter(r => String(r[field] || '').slice(0, 10) >= c);
      if (kept.length !== list.length) {
        removed += list.length - kept.length;
        this.set(key, kept);
      }
    };
    // open projects only (the server scheduler prunes every project)
    this.loadedSites.forEach(id => {
      prune<PageMetricDaily>(siteKey(STORAGE_KEYS.PAGE_METRICS, id), 'date', st.defaultRetentionDaysDailyMetrics);
      prune<GscQueryMetricDaily>(siteKey(STORAGE_KEYS.GSC_METRICS, id), 'date', st.defaultRetentionDaysGscQueries);
    });
    prune<KeywordRankSnapshot>(STORAGE_KEYS.RANK_SNAPSHOTS, 'snapshotDate', st.defaultRetentionDaysRankSnapshots);
    prune<SyncJob>(STORAGE_KEYS.SYNC_JOBS, 'startedAt', st.defaultRetentionDaysSyncLogs);
    return removed;
  }

  // Auth User
  public getAuthUser(): AuthUser | null {
    return this.cache[STORAGE_KEYS.AUTH_USER] || null;
  }

  public setAuthUser(user: AuthUser | null): void {
    this.cache[STORAGE_KEYS.AUTH_USER] = user;
  }

  // Active Website
  public getActiveWebsiteId(): string {
    return this.get<string>(STORAGE_KEYS.ACTIVE_WEBSITE_ID, '');
  }

  public setActiveWebsiteId(id: string): void {
    this.set(STORAGE_KEYS.ACTIVE_WEBSITE_ID, id);
  }

  public getActiveWebsite(): Website | undefined {
    const websites = this.getWebsites();
    const activeId = this.getActiveWebsiteId();
    return websites.find(w => w.id === activeId) || websites[0];
  }

  // Websites
  public getWebsites(): Website[] {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    // Records created by older versions, imports or the API may lack status, timezone or brand terms:
    // fill the defaults so screens never show an empty status badge, timezone or brand list.
    // Complete records are returned as they are (same object), so React dependencies stay stable.
    return list.filter(w => w && w.status !== 'deleted').map(w => {
      if (w.status && typeof w.timezone === 'string' && Array.isArray(w.brandTerms)) return w;
      let fixed = normalizedSites.get(w);
      if (!fixed) {
        fixed = { ...w, status: w.status || 'active', timezone: w.timezone || '', brandTerms: Array.isArray(w.brandTerms) ? w.brandTerms : [] };
        normalizedSites.set(w, fixed);
      }
      return fixed;
    });
  }

  public saveWebsite(site: Website): void {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    const index = list.findIndex(w => w.id === site.id);
    if (index >= 0) {
      list[index] = site;
    } else {
      list.push(site);
    }
    this.set(STORAGE_KEYS.WEBSITES, list);
  }

  public deleteWebsite(siteId: string, permanent: boolean = true): void {
    const list = this.get<Website[]>(STORAGE_KEYS.WEBSITES, initialWebsites);
    let updated: Website[];
    if (permanent) {
      updated = list.filter(w => w.id !== siteId);
    } else {
      updated = list.map(w => (w.id === siteId ? { ...w, status: 'deleted' as const } : w));
    }
    this.set(STORAGE_KEYS.WEBSITES, updated);

    // If deleted site was the active website, automatically switch to another active site
    const remaining = updated.filter(w => w.status !== 'deleted');
    if (this.getActiveWebsiteId() === siteId) {
      if (remaining.length > 0) {
        this.setActiveWebsiteId(remaining[0].id);
      }
    }

    // Clean up all associated records for this website
    if (permanent) {
      // 1. Clean keywords
      const keywords = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
      this.set(STORAGE_KEYS.KEYWORDS, keywords.filter(k => k.websiteId !== siteId));

      // 2. Clean rank snapshots
      const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
      this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => s.websiteId !== siteId));

      // 3. Clean metrics, pages and AI / search visibility data (stored per project)
      this.clearSiteData(siteId);
      const summaries = { ...this.get<Record<string, ProjectSummary>>(STORAGE_KEYS.PROJECT_SUMMARIES, {}) };
      if (summaries[siteId]) {
        delete summaries[siteId];
        this.set(STORAGE_KEYS.PROJECT_SUMMARIES, summaries);
      }

      // 4. Clean insights, activities, reports, sync jobs
      const insights = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
      this.set(STORAGE_KEYS.INSIGHTS, insights.filter(i => i.websiteId !== siteId));

      const activities = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
      this.set(STORAGE_KEYS.ACTIVITIES, activities.filter(a => a.websiteId !== siteId));

      const reports = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
      this.set(STORAGE_KEYS.MONTHLY_REPORTS, reports.filter(r => r.websiteId !== siteId));

      // 5. Clean connections & category rules
      const ga = this.getGaConnections();
      delete ga[siteId];
      this.set(STORAGE_KEYS.GA_CONNECTIONS, ga);

      const gsc = this.getGscConnections();
      delete gsc[siteId];
      this.set(STORAGE_KEYS.GSC_CONNECTIONS, gsc);

      const rules = this.getCategoryRules();
      this.set(STORAGE_KEYS.CATEGORY_RULES, rules.filter(r => r.websiteId !== siteId));
    }
  }

  // GA Connections
  public getGaConnections(): Record<string, GaConnection> {
    return this.get<Record<string, GaConnection>>(STORAGE_KEYS.GA_CONNECTIONS, initialGaConnections);
  }

  public saveGaConnection(conn: GaConnection): void {
    const all = this.getGaConnections();
    all[conn.websiteId] = conn;
    this.set(STORAGE_KEYS.GA_CONNECTIONS, all);
  }

  // GSC Connections
  public getGscConnections(): Record<string, GscConnection> {
    return this.get<Record<string, GscConnection>>(STORAGE_KEYS.GSC_CONNECTIONS, initialGscConnections);
  }

  public saveGscConnection(conn: GscConnection): void {
    const all = this.getGscConnections();
    all[conn.websiteId] = conn;
    this.set(STORAGE_KEYS.GSC_CONNECTIONS, all);
  }

  // Category Rules
  public getCategoryRules(websiteId?: string): CategoryRule[] {
    const rules = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    if (websiteId) {
      return rules.filter(r => r.websiteId === websiteId);
    }
    return rules;
  }

  public saveCategoryRule(rule: CategoryRule): void {
    const list = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    const idx = list.findIndex(r => r.id === rule.id);
    if (idx >= 0) {
      list[idx] = rule;
    } else {
      list.push(rule);
    }
    this.set(STORAGE_KEYS.CATEGORY_RULES, list);
  }

  public deleteCategoryRule(ruleId: string): void {
    const list = this.get<CategoryRule[]>(STORAGE_KEYS.CATEGORY_RULES, initialCategoryRules);
    this.set(STORAGE_KEYS.CATEGORY_RULES, list.filter(r => r.id !== ruleId));
  }

  // Keywords
  public getKeywords(websiteId?: string): Keyword[] {
    const keywords = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    if (websiteId) {
      return keywords.filter(k => k.websiteId === websiteId);
    }
    return keywords;
  }

  public saveKeyword(keyword: Keyword): void {
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    const idx = list.findIndex(k => k.id === keyword.id);
    if (idx >= 0) {
      list[idx] = keyword;
    } else {
      list.push(keyword);
    }
    this.set(STORAGE_KEYS.KEYWORDS, list);
  }

  public deleteKeyword(id: string): void {
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    this.set(STORAGE_KEYS.KEYWORDS, list.filter(k => k.id !== id));
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => s.keywordId !== id));
  }

  public bulkDeleteKeywords(websiteId: string, keywordIds: string[]): void {
    const idSet = new Set(keywordIds);
    const list = this.get<Keyword[]>(STORAGE_KEYS.KEYWORDS, initialKeywords);
    this.set(STORAGE_KEYS.KEYWORDS, list.filter(k => !(k.websiteId === websiteId && idSet.has(k.id))));
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots.filter(s => !(s.websiteId === websiteId && idSet.has(s.keywordId))));
  }

  // Rank Snapshots
  public getRankSnapshots(websiteId?: string): KeywordRankSnapshot[] {
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    if (websiteId) {
      return this.bySite(STORAGE_KEYS.RANK_SNAPSHOTS, snapshots, websiteId);
    }
    return snapshots;
  }

  public getKeywordRankSnapshots(websiteId: string, keywordId: string): KeywordRankSnapshot[] {
    const snapshots = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    return snapshots
      .filter(s => s.websiteId === websiteId && s.keywordId === keywordId)
      .sort((a, b) => (b.snapshotDate || '').localeCompare(a.snapshotDate || ''));
  }

  /** One snapshot per keyword per day: replaces that day's snapshot if there is one. */
  public upsertRankSnapshot(snapshot: KeywordRankSnapshot): void {
    const list = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots).filter(s => !(s.keywordId === snapshot.keywordId && s.snapshotDate === snapshot.snapshotDate));
    list.push(snapshot);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, list);
  }

  public saveRankSnapshot(snapshot: KeywordRankSnapshot): void {
    const list = this.get<KeywordRankSnapshot[]>(STORAGE_KEYS.RANK_SNAPSHOTS, initialRankSnapshots);
    list.push(snapshot);
    this.set(STORAGE_KEYS.RANK_SNAPSHOTS, list);
  }

  // Page Metrics Daily
  /** GA4 rows of the channels counted as SEO traffic (Settings > Data). What every sessions number shows. */
  public getSeoPageMetrics(websiteId?: string): PageMetricDaily[] {
    const all = this.getPageMetrics(websiteId);
    const chans = seoChannelSet(this.getGlobalSettings().seoChannels);
    const key = (websiteId || '*') + '|' + (websiteId ? this.dataVersion(siteKey(STORAGE_KEYS.PAGE_METRICS, websiteId)) : this.dataVersion(STORAGE_KEYS.PAGE_METRICS)) + '|' + Array.from(chans).join(',');
    const hit = this.seoRows.get(key);
    if (hit && hit.src === all) return hit.rows;
    const rows = all.filter(m => chans.has(m.channelGroup || 'Unassigned'));
    if (this.seoRows.size > 40) this.seoRows.clear();
    this.seoRows.set(key, { src: all, rows });
    return rows;
  }
  private seoRows = new Map<string, { src: PageMetricDaily[]; rows: PageMetricDaily[] }>();

  /**
   * Rows of every open project in one list (memoized until one of them changes). Only projects whose data is
   * loaded are included: screens about one project pass its id.
   */
  private allSites<T>(key: string): T[] {
    const ver = this.dataVersion(key);
    const hit = this.allViews.get(key);
    if (hit && hit.ver === ver) return hit.rows;
    const rows: T[] = [];
    this.loadedSites.forEach(id => {
      const part = this.cache[siteKey(key, id)];
      if (Array.isArray(part)) for (const r of part) rows.push(r);
    });
    this.allViews.set(key, { ver, rows });
    return rows;
  }
  private allViews = new Map<string, { ver: string; rows: any[] }>();

  /** Writes to a project whose data is not loaded would lose rows: they are made only after ensureSite(). */
  private siteWritable(websiteId: string): boolean {
    if (this.loadedSites.has(websiteId)) return true;
    console.warn('[storage] project data not loaded; write skipped for', websiteId);
    return false;
  }

  public getPageMetrics(websiteId?: string): PageMetricDaily[] {
    if (!websiteId) return this.allSites<PageMetricDaily>(STORAGE_KEYS.PAGE_METRICS);
    return this.get<PageMetricDaily[]>(siteKey(STORAGE_KEYS.PAGE_METRICS, websiteId), EMPTY_LIST as PageMetricDaily[]);
  }
  public savePageMetrics(websiteId: string, metrics: PageMetricDaily[]): void {
    if (!this.siteWritable(websiteId)) return;
    this.set(siteKey(STORAGE_KEYS.PAGE_METRICS, websiteId), metrics.filter(m => !m.websiteId || m.websiteId === websiteId));
  }

  // GSC Metrics Daily
  public getGscMetrics(websiteId?: string): GscQueryMetricDaily[] {
    if (!websiteId) return this.allSites<GscQueryMetricDaily>(STORAGE_KEYS.GSC_METRICS);
    return this.get<GscQueryMetricDaily[]>(siteKey(STORAGE_KEYS.GSC_METRICS, websiteId), EMPTY_LIST as GscQueryMetricDaily[]);
  }
  public getGscQueries(websiteId?: string): GscQueryMetricDaily[] {
    return this.getGscMetrics(websiteId);
  }
  public saveGscQueries(websiteId: string, queries: GscQueryMetricDaily[]): void {
    if (!this.siteWritable(websiteId)) return;
    this.set(siteKey(STORAGE_KEYS.GSC_METRICS, websiteId), queries.filter(m => !m.websiteId || m.websiteId === websiteId));
  }

  // AI & search visibility data, one entry per website (stored per project)
  public getSearchExtras(websiteId: string): SearchExtras | null {
    return this.get<Record<string, SearchExtras>>(siteKey(STORAGE_KEYS.SEARCH_EXTRAS, websiteId), {})[websiteId] || null;
  }

  /** Merge a partial update into a website's entry. */
  public saveSearchExtras(websiteId: string, patch: Partial<SearchExtras>): SearchExtras {
    const ck = siteKey(STORAGE_KEYS.SEARCH_EXTRAS, websiteId);
    const all = this.get<Record<string, SearchExtras>>(ck, {});
    const next: SearchExtras = { ...(all[websiteId] || {}), ...patch, websiteId };
    if (this.siteWritable(websiteId)) this.set(ck, { [websiteId]: next });
    return next;
  }

  // Stored / Synced Submitted Pages
  public saveSubmittedPages(websiteId: string, pages: SubmittedPageItem[]): void {
    if (!this.siteWritable(websiteId)) return;
    this.set(siteKey(STORAGE_KEYS.SUBMITTED_PAGES, websiteId), { [websiteId]: pages });
  }

  /** Paths removed from All Pages; they stay hidden after later syncs. */
  private hiddenPages(websiteId: string): Set<string> {
    return new Set(this.get<Record<string, string[]>>(STORAGE_KEYS.HIDDEN_PAGES, {})[websiteId] || []);
  }

  /** Paths removed from All Pages (also used to hide sitemap and GA4 pages there). */
  public getHiddenPagePaths(websiteId: string): string[] {
    return this.get<Record<string, string[]>>(STORAGE_KEYS.HIDDEN_PAGES, {})[websiteId] || [];
  }

  /** Hide paths from All Pages without touching stored metrics (pages that are only in the sitemap or GA4). */
  public hidePagePaths(websiteId: string, paths: string[]): void {
    if (!paths.length) return;
    const hidden = this.get<Record<string, string[]>>(STORAGE_KEYS.HIDDEN_PAGES, {});
    hidden[websiteId] = Array.from(new Set([...(hidden[websiteId] || []), ...paths])).slice(-5000);
    this.set(STORAGE_KEYS.HIDDEN_PAGES, hidden);
  }

  public deleteSubmittedPage(websiteId: string, pageIdOrUrl: string): void {
    this.bulkDeleteSubmittedPages(websiteId, [pageIdOrUrl]);
  }

  public bulkDeleteSubmittedPages(websiteId: string, pageIds: string[]): void {
    const idSet = new Set(pageIds);
    const toDelete = this.getSubmittedPages(websiteId).filter(p => idSet.has(p.id) || idSet.has(p.pageUrl) || idSet.has(p.cleanPath));
    if (!toDelete.length) return;
    const deletePaths = new Set(toDelete.map(p => p.cleanPath));
    const deleteUrls = new Set(toDelete.map(p => p.pageUrl));

    const hidden = this.get<Record<string, string[]>>(STORAGE_KEYS.HIDDEN_PAGES, {});
    hidden[websiteId] = Array.from(new Set([...(hidden[websiteId] || []), ...deletePaths])).slice(-5000);
    this.set(STORAGE_KEYS.HIDDEN_PAGES, hidden);

    const stored = this.get<Record<string, SubmittedPageItem[]>>(siteKey(STORAGE_KEYS.SUBMITTED_PAGES, websiteId), {})[websiteId];
    if (stored?.length) this.saveSubmittedPages(websiteId, stored.filter(p => !deletePaths.has(p.cleanPath) && !deleteUrls.has(p.pageUrl)));

    const pageRows = this.getPageMetrics(websiteId);
    const pageMetrics = pageRows.filter(m => !deletePaths.has(m.cleanPath) && !deletePaths.has(m.pagePath) && !deleteUrls.has(m.fullUrl));
    if (pageMetrics.length !== pageRows.length) this.savePageMetrics(websiteId, pageMetrics);

    const gscRows = this.getGscMetrics(websiteId);
    const gscMetrics = gscRows.filter(g => !deletePaths.has(g.cleanPath) && !deleteUrls.has(g.pageUrl));
    if (gscMetrics.length !== gscRows.length) this.saveGscQueries(websiteId, gscMetrics);
  }

  // All Submitted Pages from GSC / Sitemap & Performance Engine
  public getSubmittedPages(websiteId: string): SubmittedPageItem[] {
    const hidden = this.hiddenPages(websiteId);
    const visible = (list: SubmittedPageItem[]) => (hidden.size ? list.filter(p => !hidden.has(p.cleanPath)) : list);
    // 1. Pages saved by the last Search Console sync
    const storedMap = this.get<Record<string, SubmittedPageItem[]>>(siteKey(STORAGE_KEYS.SUBMITTED_PAGES, websiteId), {});
    const explicitPages = storedMap[websiteId];
    if (explicitPages && explicitPages.length > 0) {
      return visible(explicitPages);
    }

    const pageMetrics = this.getPageMetrics(websiteId);
    const gscMetrics = this.getGscMetrics(websiteId);
    const website = this.getWebsites().find(w => w.id === websiteId) || this.getWebsites()[0];
    const domain = website?.domain || '';

    // Group known URLs
    const urlMap: Record<
      string,
      {
        pageUrl: string;
        cleanPath: string;
        category: string;
        sessions: number;
        clicks: number;
        impressions: number;
        positions: number[];
        posW: number;
        posI: number;
        queries: Record<string, { query: string; clicks: number; impressions: number; ctr: number; position: number; isBranded: boolean }>;
      }
    > = {};

    pageMetrics.forEach(m => {
      const url = m.fullUrl || `https://${domain}${m.pagePath}`;
      if (!urlMap[url]) {
        urlMap[url] = {
          pageUrl: url,
          cleanPath: m.cleanPath || m.pagePath,
          category: m.category || 'General',
          sessions: 0,
          clicks: 0,
          impressions: 0,
          positions: [],
          posW: 0,
          posI: 0,
          queries: {}
        };
      }
      urlMap[url].sessions += m.sessions;
    });

    gscMetrics.forEach(g => {
      const url = g.pageUrl || `https://${domain}${g.cleanPath}`;
      if (!urlMap[url]) {
        urlMap[url] = {
          pageUrl: url,
          cleanPath: g.cleanPath || url.replace(/^https?:\/\/[^/]+/, '').split(/[?#]/)[0] || '/',
          category: g.category || 'General',
          sessions: 0,
          clicks: 0,
          impressions: 0,
          positions: [],
          posW: 0,
          posI: 0,
          queries: {}
        };
      }
      urlMap[url].clicks += g.clicks;
      urlMap[url].impressions += g.impressions;
      if (g.position > 0) {
        urlMap[url].positions.push(g.position);
        urlMap[url].posW += g.position * (g.impressions || 0);
        urlMap[url].posI += g.impressions || 0;
      }

      if (!urlMap[url].queries[g.query]) {
        urlMap[url].queries[g.query] = {
          query: g.query,
          clicks: 0,
          impressions: 0,
          ctr: 0,
          position: g.position,
          isBranded: g.isBranded
        };
      }
      urlMap[url].queries[g.query].clicks += g.clicks;
      urlMap[url].queries[g.query].impressions += g.impressions;
    });

    // Check if website has an active GSC connection
    const gscConns = this.getGscConnections();


    const result: SubmittedPageItem[] = Object.values(urlMap).map((entry, idx) => {
      // Impression-weighted, like Search Console itself.
      const avgPos = entry.posI > 0
        ? Number((entry.posW / entry.posI).toFixed(1))
        : entry.positions.length > 0 ? Number((entry.positions.reduce((a, b) => a + b, 0) / entry.positions.length).toFixed(1)) : 0;
      const ctr = entry.impressions > 0 ? Number(((entry.clicks / entry.impressions) * 100).toFixed(2)) : 0;
      
      // Search Console only reports pages that appeared in results, so impressions prove indexing.
      // Impressions prove a page is indexed; without URL Inspection anything else is unknown.
      const indexStatus: PageIndexStatus = entry.impressions > 0 ? 'indexed' : 'unknown';
      const indexStatusLabel = entry.impressions > 0 ? 'Indexed (has impressions)' : entry.sessions > 0 ? 'Getting traffic' : 'No search data yet';

      const isZeroTraffic = entry.sessions === 0 && entry.clicks === 0;
      const isZeroImpressions = entry.impressions === 0;
      const isTopPerformer = entry.clicks > 150 || entry.sessions > 500;

      const topQueriesList = Object.values(entry.queries)
        .map(q => ({
          ...q,
          ctr: q.impressions > 0 ? Number(((q.clicks / q.impressions) * 100).toFixed(1)) : 0
        }))
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 10);

      // Clean Title Generator
      const pathSlug = (entry.cleanPath || '/').replace(/^\//, '').replace(/\//g, ' > ').replace(/-/g, ' ');
      const formattedTitle = pathSlug
        ? pathSlug.replace(/\b\w/g, l => l.toUpperCase())
        : 'Homepage • Main Portal';

      return {
        id: `page-sub-${idx}-${entry.cleanPath.replace(/[^a-zA-Z0-9]/g, '-')}`,
        websiteId,
        pageUrl: entry.pageUrl,
        cleanPath: entry.cleanPath,
        title: formattedTitle,
        category: entry.category,
        indexStatus,
        indexStatusLabel,
        lastCrawledAt: '',
        totalSessions: entry.sessions,
        totalClicks: entry.clicks,
        totalImpressions: entry.impressions,
        avgPosition: avgPos,
        ctr,
        isZeroTraffic,
        isZeroImpressions,
        isTopPerformer,
        topQueries: topQueriesList,
      };
    });

    return visible(result).sort((a, b) => b.totalClicks - a.totalClicks);
  }

  // Insights
  public getInsights(websiteId?: string): Insight[] {
    const list = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
    if (websiteId) {
      return list.filter(i => i.websiteId === websiteId);
    }
    return list;
  }

  public saveInsight(insight: Insight): void {
    const list = this.get<Insight[]>(STORAGE_KEYS.INSIGHTS, initialInsights);
    const idx = list.findIndex(i => i.id === insight.id);
    if (idx >= 0) {
      list[idx] = insight;
    } else {
      list.push(insight);
    }
    this.set(STORAGE_KEYS.INSIGHTS, list);
  }

  // Activities
  public getActivities(websiteId?: string): Activity[] {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    if (websiteId) {
      return list.filter(a => a.websiteId === websiteId);
    }
    return list;
  }

  public saveActivity(activity: Activity): void {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    const idx = list.findIndex(a => a.id === activity.id);
    if (idx >= 0) {
      list[idx] = activity;
    } else {
      list.push(activity);
    }
    this.set(STORAGE_KEYS.ACTIVITIES, list);
  }

  public deleteActivity(id: string): void {
    const list = this.get<Activity[]>(STORAGE_KEYS.ACTIVITIES, initialActivities);
    this.set(STORAGE_KEYS.ACTIVITIES, list.filter(a => a.id !== id));
  }

  // Monthly Reports
  public getMonthlyReports(websiteId?: string): MonthlyReport[] {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    if (websiteId) {
      return list.filter(r => r.websiteId === websiteId);
    }
    return list;
  }

  public saveMonthlyReport(report: MonthlyReport): void {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    const idx = list.findIndex(r => r.id === report.id);
    if (idx >= 0) {
      list[idx] = report;
    } else {
      list.unshift(report);
    }
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, list);
  }

  public deleteMonthlyReport(id: string): void {
    const list = this.get<MonthlyReport[]>(STORAGE_KEYS.MONTHLY_REPORTS, initialMonthlyReports);
    this.set(STORAGE_KEYS.MONTHLY_REPORTS, list.filter(r => r.id !== id));
  }

  // Global Settings
  public getGlobalSettings(): GlobalSettings {
    const s = this.get<GlobalSettings>(STORAGE_KEYS.GLOBAL_SETTINGS, initialGlobalSettings);
    if (!s.googleConnectedAccount) {
      s.googleConnectedAccount = initialGlobalSettings.googleConnectedAccount;
    }
    if (!s.serpProvider) {
      s.serpProvider = s.brightDataApiToken ? 'brightdata' : 'built_in';
    }
    if (s.autoCronEnabled === undefined) {
      s.autoCronEnabled = true;
    }
    return s;
  }

  public saveGlobalSettings(settings: GlobalSettings): void {
    this.set(STORAGE_KEYS.GLOBAL_SETTINGS, settings);
  }

  // Company / agency profiles (used on reports). Several can be saved; one is the default.
  private normalizeProfile(p: unknown, id?: string): StoredCompanyProfile {
    const src = (p && typeof p === 'object' ? p : {}) as Partial<StoredCompanyProfile>;
    const merged: StoredCompanyProfile = { ...initialCompanyProfile, ...src, id: String(src.id || id || LEGACY_COMPANY_PROFILE_ID) };
    (['name', 'logoUrl', 'website', 'email', 'phone', 'address', 'footerText', 'preparedBy'] as const).forEach(k => {
      if (typeof merged[k] !== 'string') merged[k] = '';
    });
    // brandColor is the legacy single colour. It now mirrors branding.primaryColor; empty = use the design's colour.
    // A custom legacy colour (anything but the old default) becomes the profile's primary colour.
    const branding = cleanBranding(src.branding);
    const legacyColor = typeof src.brandColor === 'string' && HEX.test(src.brandColor.trim()) ? src.brandColor.trim().toLowerCase() : '';
    if (!branding.primaryColor && legacyColor && legacyColor !== initialCompanyProfile.brandColor) branding.primaryColor = legacyColor;
    merged.brandColor = branding.primaryColor || '';
    merged.branding = branding;
    if (typeof merged.label !== 'string') delete merged.label;
    if (typeof merged.defaultDesignId !== 'string' || !merged.defaultDesignId) delete merged.defaultDesignId;
    merged.isDefault = !!src.isDefault;
    return merged;
  }

  /**
   * All saved company profiles (default flagged with `isDefault`). Workspaces from before profiles
   * existed get their single `sitelift_company_profile` as the default profile (id "default");
   * it is written to the list the first time a profile is saved, and the old key stays readable.
   */
  public getCompanyProfiles(): StoredCompanyProfile[] {
    const raw = this.get<unknown>(STORAGE_KEYS.COMPANY_PROFILES, null);
    let list: StoredCompanyProfile[] = Array.isArray(raw)
      ? raw.filter(x => x && typeof x === 'object' && (x as any).id).map(x => this.normalizeProfile(x))
      : [];
    if (!list.length) {
      const legacy = this.get<unknown>(STORAGE_KEYS.COMPANY_PROFILE, null);
      list = [{ ...this.normalizeProfile(legacy, LEGACY_COMPANY_PROFILE_ID), id: LEGACY_COMPANY_PROFILE_ID, isDefault: true }];
    }
    const def = list.find(p => p.isDefault) || list[0];
    return list.map(p => ({ ...p, isDefault: p.id === def.id }));
  }

  /** The profile with this id, or the default profile when the id is missing or no longer exists. */
  public getCompanyProfile(id?: string): StoredCompanyProfile {
    const list = this.getCompanyProfiles();
    return (id && list.find(p => p.id === id)) || list.find(p => p.isDefault) || list[0];
  }

  public getDefaultCompanyProfileId(): string {
    return this.getCompanyProfile().id;
  }

  private saveCompanyProfileList(list: StoredCompanyProfile[]): void {
    const def = list.find(p => p.isDefault) || list[0];
    const next = list.map(p => ({ ...p, isDefault: !!def && p.id === def.id }));
    this.set(STORAGE_KEYS.COMPANY_PROFILES, next);
    // Mirror the default profile to the legacy key so older readers keep working.
    if (def) {
      const { isDefault: _d, updatedAt: _u, ...legacy } = def;
      this.set(STORAGE_KEYS.COMPANY_PROFILE, legacy);
    }
  }

  /**
   * Insert or update a profile (matched by id). A profile without an id updates the default profile,
   * so older callers that only know one profile keep working. Returns the saved profile.
   */
  public saveCompanyProfile(profile: CompanyProfile & { isDefault?: boolean }): StoredCompanyProfile {
    const list = this.getCompanyProfiles();
    const id = profile.id || list.find(p => p.isDefault)?.id || LEGACY_COMPANY_PROFILE_ID;
    const idx = list.findIndex(p => p.id === id);
    const saved: StoredCompanyProfile = {
      ...this.normalizeProfile({ ...profile, id }),
      isDefault: profile.isDefault ?? (idx >= 0 ? list[idx].isDefault : false),
      updatedAt: new Date().toISOString()
    };
    if (idx >= 0) list[idx] = saved;
    else list.push(saved);
    if (saved.isDefault) list.forEach(p => (p.isDefault = p.id === saved.id));
    this.saveCompanyProfileList(list);
    return saved;
  }

  /** Delete a profile. The last profile cannot be deleted; deleting the default makes the first remaining one the default. */
  public deleteCompanyProfile(id: string): boolean {
    const list = this.getCompanyProfiles();
    if (list.length <= 1 || !list.some(p => p.id === id)) return false;
    const next = list.filter(p => p.id !== id);
    if (!next.some(p => p.isDefault)) next[0].isDefault = true;
    this.saveCompanyProfileList(next);
    return true;
  }

  public setDefaultCompanyProfile(id: string): void {
    const list = this.getCompanyProfiles();
    if (!list.some(p => p.id === id)) return;
    this.saveCompanyProfileList(list.map(p => ({ ...p, isDefault: p.id === id })));
  }

  // Custom report designs (built-in designs live in src/components/reports/themes.ts)
  public getReportDesigns(): ReportDesign[] {
    const raw = this.get<unknown>(STORAGE_KEYS.REPORT_DESIGNS, []);
    return Array.isArray(raw) ? raw.filter(d => d && typeof d === 'object' && (d as any).id && (d as any).defaults) : [];
  }

  public saveReportDesign(design: ReportDesign): void {
    const list = this.getReportDesigns().filter(d => d.id !== design.id);
    this.set(STORAGE_KEYS.REPORT_DESIGNS, [...list, { ...design, builtIn: false }]);
  }

  public deleteReportDesign(id: string): void {
    this.set(STORAGE_KEYS.REPORT_DESIGNS, this.getReportDesigns().filter(d => d.id !== id));
  }

  // Sync Jobs
  public getSyncJobs(websiteId?: string): SyncJob[] {
    const list = this.get<SyncJob[]>(STORAGE_KEYS.SYNC_JOBS, []);
    if (websiteId) {
      return list.filter(j => j.websiteId === websiteId);
    }
    return list;
  }

  public addSyncJob(job: SyncJob): void {
    const list = this.getSyncJobs();
    list.unshift(job);
    this.set(STORAGE_KEYS.SYNC_JOBS, list.slice(0, 100)); // keep last 100
  }

  // Installer State
  public getInstallerState(): InstallerState {
    return this.get<InstallerState>(STORAGE_KEYS.INSTALLER_STATE, initialInstallerState);
  }

  public saveInstallerState(state: InstallerState): void {
    this.set(STORAGE_KEYS.INSTALLER_STATE, state);
  }
  // Global Settings aliases
  public getSettings(): GlobalSettings {
    return this.getGlobalSettings();
  }

  public saveSettings(settings: GlobalSettings): void {
    this.saveGlobalSettings(settings);
  }

  public saveSyncJob(job: SyncJob): void {
    this.addSyncJob(job);
  }

  public saveAuthUser(user: AuthUser): void {
    this.setAuthUser(user);
  }

  public async logout(): Promise<void> {
    try {
      await this.flush();
      await api('auth/logout', { body: {}, silent401: true });
    } catch {
      /* ignore */
    }
    this.cache = {};
    this.epoch++;
    this.loadedSites.clear();
    this.siteLoads.clear();
    this.siteSnaps.clear();
    this.pins.clear();
  }

  // User Management (stored securely on the server)
  public getUsers(): UserAccount[] {
    return this.get<UserAccount[]>(STORAGE_KEYS.USERS, []);
  }

  public async loadUsers(): Promise<UserAccount[]> {
    const res = await api<{ users: UserAccount[] }>('users');
    this.cache[STORAGE_KEYS.USERS] = res.users || [];
    return this.cache[STORAGE_KEYS.USERS];
  }

  public getUserById(id: string): UserAccount | undefined {
    return this.getUsers().find(u => u.id === id);
  }

  public async addUser(userData: Partial<UserAccount> & { password: string }): Promise<UserAccount> {
    const res = await api<{ user: UserAccount }>('users', { body: userData });
    await this.loadUsers();
    return res.user;
  }

  public async updateUser(id: string, updates: Partial<UserAccount> & { password?: string }): Promise<UserAccount> {
    const res = await api<{ user: UserAccount }>('users/' + encodeURIComponent(id), { method: 'PATCH', body: updates });
    await this.loadUsers();
    return res.user;
  }

  public async deleteUser(id: string): Promise<void> {
    await api('users/' + encodeURIComponent(id), { method: 'DELETE', body: {} });
    await this.loadUsers();
  }
}

export const storage = new StorageService();
