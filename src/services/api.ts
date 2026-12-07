// Thin client for the Sitelift PHP API. Paths are relative so the app works in any folder.

export class ApiError extends Error {
  status: number;
  code: string;
  data: any;
  constructor(status: number, code: string, message: string, data: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export const API_BASE = 'api/';

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

/** Called for network failures, HTTP 5xx and 409 conflicts (not 4xx validation errors). Used by the error reporter. */
export type ApiFailureHook = (info: { path: string; method: string; status: number; code: string; message: string }) => void;
let onFailure: ApiFailureHook | null = null;
export function setApiFailureHook(fn: ApiFailureHook | null) {
  onFailure = fn;
}
const notifyFailure = (path: string, method: string, err: ApiError) => {
  if (!onFailure || (err.status !== 0 && err.status !== 409 && err.status < 500)) return;
  try {
    onFailure({ path, method, status: err.status, code: err.code, message: err.message });
  } catch {
    /* never let reporting break a request */
  }
};

export async function api<T = any>(path: string, options: { method?: string; body?: any; raw?: string; silent401?: boolean; noReport?: boolean; onBody?: (bytes: ArrayBuffer) => void } = {}): Promise<T> {
  const method = options.method || (options.body !== undefined || options.raw !== undefined ? 'POST' : 'GET');
  const init: RequestInit = { method, credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (method !== 'GET') {
    (init.headers as any)['Content-Type'] = 'application/json';
    init.body = options.raw !== undefined ? options.raw : JSON.stringify(options.body ?? {});
  }
  let res: Response;
  try {
    res = await fetch(API_BASE + path.replace(/^\//, ''), init);
  } catch {
    const err = new ApiError(0, 'NETWORK', 'Could not reach the Sitelift server. Check your internet connection and try again.', null);
    if (!options.noReport) notifyFailure(path, method, err);
    throw err;
  }
  let data: any = null;
  let text: string;
  if (options.onBody && res.ok) {
    // the caller also wants the raw bytes (e.g. to parse them again in a worker)
    const buf = await res.arrayBuffer();
    text = new TextDecoder().decode(buf);
    options.onBody(buf);
  } else {
    text = await res.text();
  }
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && !options.silent401 && onUnauthorized) onUnauthorized();
    const err = new ApiError(res.status, data?.error || 'HTTP_' + res.status, data?.message || `Server error (HTTP ${res.status}).`, data);
    if (!options.noReport) notifyFailure(path, method, err);
    throw err;
  }
  return data as T;
}

export const errorMessage = (e: any, fallback = 'Something went wrong.') => (e && e.message) || fallback;
