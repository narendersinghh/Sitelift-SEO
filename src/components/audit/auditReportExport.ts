import type { Website } from '../../types';
import type { AuditIssueItem, AuditRunListItem, AuditSummary } from '../../types/audit';
import { auditApi } from '../../services/auditApi';
import { storage } from '../../services/storage';
import { logActivity } from '../../services/activityLog';
import { printReportPdf } from '../reports/pdf';
import { buildAuditPresentation } from './auditPresentation';

/** Download or print the presentation report of one audit (see auditPresentation.ts). */
export interface AuditReportOptions {
  kind: 'html' | 'pdf';
  orientation: 'portrait' | 'landscape';
  /** Company profile whose name, logo and contacts are shown; null for a report without any company name. */
  profileId: string | null;
  client: string;
  note: string;
  allIssues: boolean;
}

export type AuditShots = { desktop?: string; mobile?: string };

/** Homepage screenshots of an audit as data addresses, so the report stays one file. Missing ones are left out. */
export async function auditShots(siteId: string, s: AuditSummary): Promise<AuditShots> {
  const out: AuditShots = {};
  await Promise.all(
    (s.shots || []).map(async d => {
      try {
        const r = await fetch(auditApi.shotUrl(siteId, s.runId, d), { credentials: 'same-origin' });
        if (!r.ok) return;
        const b = await r.blob();
        out[d] = await new Promise<string>((ok, no) => {
          const f = new FileReader();
          f.onload = () => ok(String(f.result));
          f.onerror = () => no(f.error);
          f.readAsDataURL(b);
        });
      } catch {
        /* the report shows a drawn page instead */
      }
    })
  );
  return out;
}

export const auditReportHtml = (website: Website, summary: AuditSummary, issues: AuditIssueItem[], runs: AuditRunListItem[], shots: AuditShots, o: AuditReportOptions): string =>
  buildAuditPresentation({ domain: website.domain, client: o.client, summary, issues, runs, shots, company: o.profileId ? storage.getCompanyProfile(o.profileId) : null, note: o.note, allIssues: o.allIssues, orientation: o.orientation });

export function exportAuditReport(website: Website, summary: AuditSummary, issues: AuditIssueItem[], runs: AuditRunListItem[], shots: AuditShots, o: AuditReportOptions): void {
  const html = auditReportHtml(website, summary, issues, runs, shots, o);
  const date = summary.finishedAt.slice(0, 10);
  const domain = website.domain.replace(/[^a-z0-9.-]+/gi, '-');
  if (o.kind === 'html') {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `website-audit-${domain}-${date}.html`.toLowerCase();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else {
    printReportPdf(html, { orientation: o.orientation, pageBreaks: true, title: `Website audit - ${domain} - ${date}` });
  }
  // Activity log entries belong to projects; research websites are logged without a project id.
  logActivity('report_exported', `Site audit report (${o.kind.toUpperCase()}${o.profileId ? '' : ', without branding'}): ${website.domain}, audit of ${date}`, website.external ? undefined : website.id);
}
