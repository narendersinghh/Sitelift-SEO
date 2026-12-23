import { api, ApiError, setApiFailureHook } from './api';
import { storage } from './storage';

/**
 * Browser-side error reporting for Logs → Errors.
 *
 * Captures uncaught errors, unhandled promise rejections, React render errors (via ui/ErrorBoundary),
 * API failures (network, HTTP 5xx, 409 conflicts), failed saves and lazy-chunk load failures, and sends
 * them to POST api/logs/error. Same message within 60 s is sent once; at most 30 reports per page load.
 */

export type ErrorSource = 'frontend' | 'api' | 'sync' | 'conflict';

export interface ErrorReport {
  message: string;
  detail?: string;
  source?: ErrorSource;
  level?: 'error' | 'warning';
  /** Defaults to the current hash route. */
  url?: string;
  /** Skip the 60-second browser dedupe (the server still merges it into the same entry). */
  force?: boolean;
}

const DEDUPE_MS = 60_000;
const MAX_PER_PAGE = 30;
const recent = new Map<string, number>();
let sentCount = 0;
let installed = false;
let appVersion = '';

export function setReporterAppVersion(v: string | undefined | null) {
  if (v) appVersion = String(v);
}

/** Chunk files fail to load after a deploy (old hashed file names) or on a flaky connection. */
export const isChunkLoadError = (e: unknown): boolean => {
  const m = String((e as any)?.message || e || '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|ChunkLoadError/i.test(m);
};

/** Thrown by a browser extension: its own code is the first stack frame (or it is named in the message). Not an error of this app. */
export const isExtensionError = (message: string, detail = ''): boolean => {
  const ext = /[a-z-]*extension:\/\//i;
  if (ext.test(message)) return true;
  const frame = detail.split('\n').find(l => /^\s*(at\s|\S*@)|^\s*[a-z-]+:\/\//i.test(l) && l.includes('://'));
  return !!frame && ext.test(frame);
};

const currentRoute = () => {
  try {
    return window.location.hash || '#/';
  } catch {
    return '';
  }
};

const trim = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

export function reportError(r: ErrorReport): void {
  try {
    const message = trim(String(r.message || 'Unknown error').trim(), 1000);
    const source = r.source || 'frontend';
    if (source === 'frontend' && isExtensionError(message, r.detail)) return;
    const key = source + '|' + message;
    const now = Date.now();
    const last = recent.get(key);
    if (last && now - last < DEDUPE_MS && !r.force) return;
    if (sentCount >= MAX_PER_PAGE) return;
    recent.set(key, now);
    sentCount++;
    const payload = {
      message,
      detail: trim(String(r.detail || ''), 8000),
      source,
      level: r.level || 'error',
      url: trim(r.url || currentRoute(), 500),
      appVersion,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : ''
    };
    api('logs/error', { body: payload, silent401: true, noReport: true }).catch(() => {
      try {
        navigator.sendBeacon?.('api/logs/error', new Blob([JSON.stringify(payload)], { type: 'application/json' }));
      } catch {
        /* nothing else we can do */
      }
    });
  } catch {
    /* reporting must never throw */
  }
}

const errorText = (e: unknown): { message: string; detail: string } => {
  if (e instanceof Error) return { message: `${e.name && e.name !== 'Error' ? e.name + ': ' : ''}${e.message}`, detail: e.stack || '' };
  if (typeof e === 'string') return { message: e, detail: '' };
  try {
    return { message: JSON.stringify(e).slice(0, 500), detail: '' };
  } catch {
    return { message: String(e), detail: '' };
  }
};

/** Report a caught exception (e.g. from an ErrorBoundary). */
export function reportException(e: unknown, extra?: { detail?: string; source?: ErrorSource; level?: 'error' | 'warning'; prefix?: string; force?: boolean }) {
  const t = errorText(e);
  const chunk = isChunkLoadError(e);
  reportError({
    message: (extra?.prefix || (chunk ? 'Screen failed to load: ' : '')) + t.message,
    detail: [t.detail, extra?.detail].filter(Boolean).join('\n\nComponent stack:') || '',
    source: extra?.source || 'frontend',
    level: extra?.level || (chunk ? 'warning' : 'error'),
    force: extra?.force
  });
}

/** Install global handlers once (called from main.tsx). */
/**
 * A screen's file is gone: usually the app was updated while this tab was open, and the tab still asks for the
 * old build's files. Reload once to get the new build (at most once a minute, so a real network fault shows its
 * error instead of looping). Returns true when a reload was started.
 */
export const reloadForNewVersion = (): boolean => {
  try {
    const last = Number(sessionStorage.getItem('sl-chunk-reload') || 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem('sl-chunk-reload', String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
};

export function installErrorReporter(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  // A preloaded file of a lazy screen failed (see reloadForNewVersion).
  window.addEventListener('vite:preloadError', (ev: Event) => {
    if (reloadForNewVersion()) ev.preventDefault();
  });

  window.addEventListener('error', (ev: ErrorEvent) => {
    const msg = ev?.message || '';
    // Browser noise that is not a bug in the app.
    if (!msg || /ResizeObserver loop|^Script error\.?$/i.test(msg)) return;
    const where = ev.filename ? `${ev.filename}:${ev.lineno}:${ev.colno}` : '';
    if (isExtensionError(where)) return;
    reportError({
      message: ev.error ? errorText(ev.error).message : msg,
      detail: (ev.error?.stack as string) || where,
      source: 'frontend'
    });
  });

  window.addEventListener('unhandledrejection', (ev: PromiseRejectionEvent) => {
    const reason = ev?.reason;
    // API errors are reported by the API hook below (5xx, network, 409); 4xx are expected validation answers.
    if (reason instanceof ApiError) return;
    if (reason && (reason as any).name === 'AbortError') return;
    // an import that was not wrapped by Vite's preload helper (reloadForNewVersion allows one reload a minute)
    if (isChunkLoadError(reason) && reloadForNewVersion()) return;
    const t = errorText(reason);
    reportError({ message: 'Unhandled promise rejection: ' + t.message, detail: t.detail, source: 'frontend', level: isChunkLoadError(reason) ? 'warning' : 'error' });
  });

  setApiFailureHook(({ path, method, status, code, message }) => {
    if (path.replace(/^\//, '').startsWith('logs/')) return;
    const what = status === 0 ? 'Network error' : status === 409 ? 'Conflict (HTTP 409)' : `HTTP ${status}`;
    reportError({
      message: `${what} on ${method} api/${path.replace(/^\//, '').split('?')[0]}: ${message}`,
      detail: `Code: ${code}\nStatus: ${status}\nRequest: ${method} api/${path.replace(/^\//, '')}`,
      source: status === 409 ? 'conflict' : 'api',
      level: status === 0 ? 'warning' : 'error'
    });
  });

  storage.onSaveStatus((status, message) => {
    if (status !== 'error' || !message) return;
    // Being signed out is not a bug (changes are kept and saved after signing in again).
    if (/signed out/i.test(message)) return;
    reportError({
      message: 'Save failed: ' + message,
      detail: 'storage.onSaveStatus reported an error while saving workspace data.',
      source: /conflict/i.test(message) ? 'conflict' : 'api'
    });
  });
}
