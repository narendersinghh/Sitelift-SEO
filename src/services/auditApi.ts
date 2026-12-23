import { api, API_BASE, ApiError } from './api';
import type {
  AuditStatus, AuditSettings, AuditIssuesResponse, AuditIssueDetailResponse, AuditPagesQuery, AuditPagesResponse,
  AuditPageDetail, AuditSpeedResponse, AuditIndexingResponse, AuditSummary, AuditRunListItem, AuditDomainResponse, AuditLostRow, AuditLostSummary, AuditLostRetryResponse,
  AuditLinksQuery, AuditLinksResponse, AuditContentResponse, AuditFolderRow, AuditCompareResponse, AuditExportOptions, AuditHiddenRule, AuditExtractRule, AuditExtractTest, AuditReportList
} from '../types/audit';

export interface AuditStartOptions {
  label?: string;
  /** Check only these URLs, one per line. */
  list?: string;
  /** Check only the URLs in the website's sitemaps, or in the one given in `sitemap`. */
  mode?: 'sitemap';
  sitemap?: string;
}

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
  /** Every website the user can see that has a finished or running audit, newest first. */
  reports: () => api<AuditReportList>('audit/reports'),
  /** Take the homepage screenshots the newest audit still misses. pending: some are being made, ask again. */
  takeShots: (siteId: string) => api<{ shots: ('desktop' | 'mobile')[]; page?: boolean; pending: boolean }>(`${base(siteId)}/shots`, { method: 'POST', body: {}, noReport: true }),
  /** Address of the homepage copy kept with an audit, shown in the device frames when there is no screenshot. */
  pageUrl: (siteId: string, run: string) => `${API_BASE}${base(siteId)}/homepage${qs({ run })}`,
  /** Address of the homepage screenshot of an audit (its own, or the newest there is). fresh: just taken, skip the copy in the page. */
  shotUrl: (siteId: string, run: string, device: 'desktop' | 'mobile', fresh = false) => `${API_BASE}${base(siteId)}/shot/${device}${qs({ run, v: fresh ? 1 : undefined })}`,
  status: (siteId: string) => api<AuditStatus>(`${base(siteId)}/status`),
  /** Start an audit of the whole website, of its sitemap or of a list of URLs. */
  start: (siteId: string, o: AuditStartOptions = {}) =>
    api<AuditStatus & { success: boolean; list: { urls: number; skipped: number; foreign: number } | null }>(`${base(siteId)}/start`, { method: 'POST', body: o }),
  /** Runs about 40 s of work on the server. The answer has busy=true when another step (or the scheduler) is already working. */
  step: (siteId: string) => api<AuditStatus>(`${base(siteId)}/step`, { method: 'POST', body: {}, noReport: true }),
  /** Stop crawling and finish the report with what was found. */
  stop: (siteId: string) => api<AuditStatus>(`${base(siteId)}/stop`, { method: 'POST', body: {} }),
  /** Throw the running audit away. */
  cancel: (siteId: string) => api<AuditStatus>(`${base(siteId)}/cancel`, { method: 'POST', body: {} }),
  getSettings: (siteId: string) => api<{ settings: AuditSettings }>(`${base(siteId)}/settings`),
  saveSettings: (siteId: string, s: Partial<AuditSettings>) => api<{ success: boolean; settings: AuditSettings }>(`${base(siteId)}/settings`, { method: 'PUT', body: s }),
  runs: (siteId: string) => api<{ runs: AuditRunListItem[] }>(`${base(siteId)}/runs`),
  deleteRuns: (siteId: string, ids: string[]) => api<AuditStatus & { deleted: number }>(`${base(siteId)}/runs/delete`, { method: 'POST', body: { ids } }),
  renameRun: (siteId: string, id: string, label: string) => api<AuditStatus>(`${base(siteId)}/runs/rename`, { method: 'POST', body: { id, label } }),
  /** Compare two audits; rows are the changed pages (kind and issue filter them). */
  compare: (siteId: string, a: string, b: string, o: { kind?: string; issue?: string; q?: string; offset?: number; limit?: number } = {}) =>
    api<AuditCompareResponse>(`${base(siteId)}/compare${qs({ a, b, ...o })}`),
  links: (siteId: string, q: AuditLinksQuery = {}) => api<AuditLinksResponse>(`${base(siteId)}/links${qs(q as Record<string, string | number | undefined>)}`),
  /** Every page that holds one link. */
  linkSources: (siteId: string, o: { url: string; text: string; pos: number; type: 'internal' | 'external'; run?: string }) =>
    api<{ total: number; rows: { id: number; url: string }[] }>(`${base(siteId)}/links/sources${qs(o)}`),
  content: (siteId: string, run?: string) => api<AuditContentResponse>(`${base(siteId)}/content${qs({ run })}`),
  structure: (siteId: string, run?: string) => api<{ rows: AuditFolderRow[] }>(`${base(siteId)}/structure${qs({ run })}`),
  /** Replace the hidden-issue rules; recent audits are recalculated right away. */
  saveHidden: (siteId: string, hidden: AuditHiddenRule[]) => api<AuditStatus>(`${base(siteId)}/hidden`, { method: 'PUT', body: { hidden } }),
  testExtract: (siteId: string, url: string, rules: AuditExtractRule[]) => api<AuditExtractTest>(`${base(siteId)}/extract/test`, { method: 'POST', body: { url, rules } }),
  exportOptions: (siteId: string, run?: string) => api<AuditExportOptions>(`${base(siteId)}/export/options${qs({ run })}`),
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

  /**
   * Download a file: 'issues' (CSV of one, several or all issues), a data table (CSV), 'xlsx' (one workbook
   * with a tab per group) or 'zip' (one CSV per group plus tables). issues and tables take ids separated by commas, 'all' or 'none'.
   */
  download: (siteId: string, type: string, o: { issues?: string; tables?: string } & AuditPagesQuery = {}) => downloadFile(`${base(siteId)}/export/${type}${qs(o as Record<string, string | number | undefined>)}`, `audit-${type}`),
  downloadCompare: (siteId: string, a: string, b: string) => downloadFile(`${base(siteId)}/compare/csv${qs({ a, b })}`, 'audit-changes.csv')
};

async function downloadFile(path: string, fallback: string): Promise<void> {
    const url = API_BASE + path;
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
    const name = m ? m[1] : fallback;
    const a = document.createElement('a');
    const href = URL.createObjectURL(blob);
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
}
