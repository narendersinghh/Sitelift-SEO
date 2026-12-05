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

export async function api<T = any>(path: string, options: { method?: string; body?: any; raw?: string; silent401?: boolean } = {}): Promise<T> {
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
    throw new ApiError(0, 'NETWORK', 'Could not reach the Sitelift server. Check your internet connection and try again.', null);
  }
  let data: any = null;
  const text = await res.text();
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 401 && !options.silent401 && onUnauthorized) onUnauthorized();
    throw new ApiError(res.status, data?.error || 'HTTP_' + res.status, data?.message || `Server error (HTTP ${res.status}).`, data);
  }
  return data as T;
}

export const errorMessage = (e: any, fallback = 'Something went wrong.') => (e && e.message) || fallback;
