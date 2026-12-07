import { api, API_BASE, ApiError } from './api';
import type {
  AuditStatus, AuditSettings, AuditIssuesResponse, AuditIssueDetailResponse, AuditPagesQuery, AuditPagesResponse,
  AuditPageDetail, AuditSpeedResponse, AuditIndexingResponse, AuditSummary, AuditRunListItem, AuditDomainResponse, AuditLostRow, AuditLostSummary, AuditLostRetryResponse
} from '../types/audit';

const base = (siteId: string) => `audit/${encodeURIComponent(siteId)}`;

const qs = (params: Record<string, string | number | undefined | null>) => {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  });
  const s = p.toString();
  return s ? '?' + s : '';
};

/** Client for /api/audit/<siteId>/... Reading needs site access; start, step, stop, cancel and settings need the "sync" permission. */
export const auditApi = {
  status: (siteId: string) => api<AuditStatus>(`${base(siteId)}/status`),
  start: (siteId: string) => api<AuditStatus & { success: boolean }>(`${base(siteId)}/start`, { method: 'POST', body: {} }),
  /** Runs about 40 s of work on the server. The answer has busy=true when another step (or the scheduler) is already working. */
  step: (siteId: string) => api<AuditStatus>(`${base(siteId)}/step`, { method: 'POST', body: {}, noReport: true }),
  /** Stop crawling and finish the report with what was found. */
  stop: (siteId: string) => api<AuditStatus>(`${base(siteId)}/stop`, { method: 'POST', body: {} }),
  /** Throw the running audit away. */
  cancel: (siteId: string) => api<AuditStatus>(`${base(siteId)}/cancel`, { method: 'POST', body: {} }),
  getSettings: (siteId: string) => api<{ settings: AuditSettings }>(`${base(siteId)}/settings`),
  saveSettings: (siteId: string, s: Partial<AuditSettings>) => api<{ success: boolean; settings: AuditSettings }>(`${base(siteId)}/settings`, { method: 'PUT', body: s }),
  runs: (siteId: string) => api<{ runs: AuditRunListItem[] }>(`${base(siteId)}/runs`),
  summary: (siteId: string, run?: string) => api<{ summary: AuditSummary | null }>(`${base(siteId)}/summary${qs({ run })}`),
  issues: (siteId: string, run?: string) => api<AuditIssuesResponse>(`${base(siteId)}/issues${qs({ run })}`),
  issue: (siteId: string, issueId: string, o: { q?: string; offset?: number; limit?: number; run?: string } = {}) =>
    api<AuditIssueDetailResponse>(`${base(siteId)}/issue/${encodeURIComponent(issueId)}${qs(o)}`),
  pages: (siteId: string, q: AuditPagesQuery = {}) => api<AuditPagesResponse>(`${base(siteId)}/pages${qs(q as Record<string, string | number | undefined>)}`),
  page: (siteId: string, pageId: number, run?: string) => api<AuditPageDetail>(`${base(siteId)}/page/${pageId}${qs({ run })}`),
  speed: (siteId: string, run?: string) => api<AuditSpeedResponse>(`${base(siteId)}/speed${qs({ run })}`),
  indexing: (siteId: string, run?: string) => api<AuditIndexingResponse>(`${base(siteId)}/indexing${qs({ run })}`),
  /** Domain health (RDAP, DNS, TLS, security headers) captured by the audit run, plus the Lost URLs summary. */
  domain: (siteId: string, run?: string) => api<AuditDomainResponse>(`${base(siteId)}/domain${qs({ run })}`),
  /** Lost URLs (archived pages that now return 404) with suggested redirect targets. */
  lost: (siteId: string, run?: string) => api<{ rows: AuditLostRow[]; summary: AuditLostSummary | null }>(`${base(siteId)}/lost${qs({ run })}`),
  /** Retry only the Lost URLs check of the latest audit (about 40 s of work per call; call again until done). */
  lostRetry: (siteId: string) => api<AuditLostRetryResponse>(`${base(siteId)}/lost/retry`, { method: 'POST', body: {}, noReport: true }),

  /** Download a CSV (issues, one issue's URLs, or pages) as a file. */
  async download(siteId: string, type: 'issues' | 'pages', o: { issue?: string; run?: string } = {}): Promise<void> {
    const url = API_BASE + `${base(siteId)}/export/${type}${qs(o)}`;
    let res: Response;
    try {
      res = await fetch(url, { credentials: 'same-origin' });
    } catch {
      throw new ApiError(0, 'NETWORK', 'Could not reach the Sitelift server. Check your internet connection and try again.', null);
    }
    if (!res.ok) {
      let msg = `Export failed (HTTP ${res.status}).`;
      try {
        const j = await res.json();
        if (j?.message) msg = j.message;
      } catch {
        /* not JSON */
      }
      throw new ApiError(res.status, 'EXPORT_FAILED', msg, null);
    }
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/i);
    const name = m ? m[1] : `audit-${type}.csv`;
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
  }
};
