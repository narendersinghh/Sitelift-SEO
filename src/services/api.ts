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

/** Download progress: bytes received so far (unpacked), the total when the server tells it, and whether it is done. */
export type ApiProgress = (loaded: number, total: number, done: boolean) => void;

/** Reads a response body in chunks, reporting progress (the browser unpacks gzip, so sizes are unpacked bytes). */
async function readWithProgress(res: Response, onProgress: ApiProgress): Promise<ArrayBuffer> {
  const total = Number(res.headers.get('X-Sitelift-Size')) || 0;
  if (!res.body) {
    const b = await res.arrayBuffer();
    onProgress(b.byteLength, total, true);
    return b;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  onProgress(0, total, false);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress(loaded, total, false);
  }
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  chunks.length = 0;
  onProgress(loaded, total, true);
  // let the screen paint "preparing" before the (long, blocking) parse
  await new Promise(r => setTimeout(r, 30));
  return out.buffer;
}

export async function api<T = any>(path: string, options: { method?: string; body?: any; raw?: string; silent401?: boolean; noReport?: boolean; onBody?: (bytes: ArrayBuffer) => void; onProgress?: ApiProgress; signal?: AbortSignal } = {}): Promise<T> {
  const method = options.method || (options.body !== undefined || options.raw !== undefined ? 'POST' : 'GET');
  const init: RequestInit = { method, credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: options.signal };
  if (method !== 'GET') {
    (init.headers as any)['Content-Type'] = 'application/json';
    init.body = options.raw !== undefined ? options.raw : JSON.stringify(options.body ?? {});
  }
  let res: Response;
  try {
    res = await fetch(API_BASE + path.replace(/^\//, ''), init);
  } catch {
    if (options.signal?.aborted) throw new ApiError(0, 'ABORTED', 'The request was stopped.', null);
    const err = new ApiError(0, 'NETWORK', 'Could not reach the Sitelift server. Check your internet connection and try again.', null);
    if (!options.noReport) notifyFailure(path, method, err);
    throw err;
  }
  let data: any = null;
  let text: string;
  try {
    if ((options.onBody || options.onProgress) && res.ok) {
      // the caller wants progress and/or the raw bytes (e.g. to parse them again in a worker)
      const buf = options.onProgress ? await readWithProgress(res, options.onProgress) : await res.arrayBuffer();
      text = new TextDecoder().decode(buf);
      options.onBody?.(buf);
    } else {
      text = await res.text();
    }
  } catch {
    if (options.signal?.aborted) throw new ApiError(0, 'ABORTED', 'The request was stopped.', null);
    const err = new ApiError(0, 'NETWORK', 'The connection to the Sitelift server was interrupted. Try again.', null);
    if (!options.noReport) notifyFailure(path, method, err);
    throw err;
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
