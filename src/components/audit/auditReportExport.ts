import type { Website } from '../../types';
import type { AuditIssueItem, AuditRunListItem, AuditSummary } from '../../types/audit';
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

export const auditReportHtml = (website: Website, summary: AuditSummary, issues: AuditIssueItem[], runs: AuditRunListItem[], o: AuditReportOptions): string =>
  buildAuditPresentation({ domain: website.domain, client: o.client, summary, issues, runs, company: o.profileId ? storage.getCompanyProfile(o.profileId) : null, note: o.note, allIssues: o.allIssues, orientation: o.orientation });

export function exportAuditReport(website: Website, summary: AuditSummary, issues: AuditIssueItem[], runs: AuditRunListItem[], o: AuditReportOptions): void {
  const html = auditReportHtml(website, summary, issues, runs, o);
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
