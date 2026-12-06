import type { MonthlyReport, ReportPdfOptions, ReportSectionId, ReportSnapshotData, Website } from '../../types';
import type { AuditRunListItem, AuditSummary } from '../../types/audit';
import { storage } from '../../services/storage';
import { auditReportFromSummary } from '../../services/auditReport';
import { logActivity } from '../../services/activityLog';
import { DEFAULT_SECTION_ORDER } from '../../services/reportGenerator';
import { fullConfig } from '../reports/reportStatus';
import { buildReportHtml } from '../reports/reportHtml';
import { printReportPdf } from '../reports/pdf';

/**
 * Standalone "Audit report": the report builder's Site audit section, rendered on its own with the company
 * profile's branding and default design (reportHtml.buildReportHtml), for the selected audit run of a project or a
 * research website. HTML file download, or the browser's print dialog for PDF.
 */

const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

const pair = { cur: null, prev: null };

/** A report holding only the Site audit section (all other report data empty). Exported for tests. */
export function buildAuditOnlyReport(website: Website, summary: AuditSummary, runs: AuditRunListItem[]): MonthlyReport {
  const history = runs
    .filter(r => r.status === 'done' && r.finishedAt && r.finishedAt <= summary.finishedAt)
    .map(r => ({ runDate: r.finishedAt as string, score: r.score ?? null }))
    .reverse();
  const siteAudit = auditReportFromSummary(summary, history);
  const runDate = summary.finishedAt.slice(0, 10);
  const label = day(summary.finishedAt);
  const prevLabel = summary.prevFinishedAt ? `the audit of ${day(summary.prevFinishedAt)}` : 'no earlier audit';
  const snapshot: ReportSnapshotData = {
    period: { from: runDate, to: runDate, prevFrom: (summary.prevFinishedAt || summary.finishedAt).slice(0, 10), prevTo: (summary.prevFinishedAt || summary.finishedAt).slice(0, 10), label, prevLabel, isPartial: !!summary.partial },
    dataStatus: { ga4Connected: false, gscConnected: false, ga4Rows: 0, gscRows: 0, prevGa4Rows: 0, prevGscRows: 0, rankSource: 'none', brandTerms: [] },
    kpis: {
      sessions: pair, organicSessions: pair, engagedSessions: pair, conversions: pair, clicks: pair, impressions: pair, ctr: pair, position: pair, top3: pair, top10: pair,
      trackedKeywords: 0, completedTasks: 0
    },
    narrative: [],
    trend: { cur: [], prev: [] },
    channels: [],
    topPages: [],
    topQueries: [],
    topNonBrandedQueries: [],
    topBrandedQueries: [],
    brandSplit: null,
    keywords: { tracked: 0, checked: 0, buckets: [], improved: 0, declined: 0, newlyRanking: 0, lost: 0, gainers: [], losers: [], all: [] },
    declining: [],
    work: { completed: [], inProgress: [], nextMonth: [] },
    pipelineWins: [],
    recommendations: [],
    siteAudit
  };
  const sections = Object.fromEntries(DEFAULT_SECTION_ORDER.map(id => [id, id === 'site_audit'])) as Record<ReportSectionId, boolean>;
  const profile = storage.getCompanyProfile();
  const intro = website.external
    ? `This report summarises a technical SEO audit of ${website.domain}: how search engines can crawl and index the website, on-page issues, speed, security and domain health, with the most important fixes first.`
    : `This report summarises the latest technical SEO audit of ${website.domain}: crawlability, indexing, on-page issues, speed and security, compared with the previous audit where there is one.`;
  return {
    id: `audit-${website.id}-${summary.runId}`,
    websiteId: website.id,
    month: runDate.slice(0, 7),
    title: 'Site audit report',
    createdAt: new Date().toISOString(),
    version: 2,
    config: fullConfig({
      sections,
      sectionOrder: ['site_audit'],
      clientName: website.name || website.domain,
      customIntro: intro,
      companyProfileId: profile.id,
      edits: { 'cover.eyebrow': 'Site audit report' }
    }),
    snapshotData: snapshot
  };
}

const fileBase = (website: Website, summary: AuditSummary) => `site-audit-${website.domain.replace(/[^a-z0-9.-]+/gi, '-')}-${summary.finishedAt.slice(0, 10)}`.toLowerCase();

/** Download the audit report as an HTML file, or open the print dialog for a PDF. */
export function exportAuditReport(kind: 'html' | 'pdf', website: Website, summary: AuditSummary, runs: AuditRunListItem[], pdf: ReportPdfOptions = { orientation: 'portrait', pageBreaks: true }): void {
  const report = buildAuditOnlyReport(website, summary, runs);
  const company = storage.getCompanyProfile(report.config.companyProfileId);
  const designs = storage.getReportDesigns();
  const html = buildReportHtml(report, website, company, { designs, pdf });
  if (kind === 'html') {
    const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileBase(website, summary)}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } else {
    const client = (website.name || website.domain).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim();
    printReportPdf(html, { ...pdf, title: `Site audit - ${client} - ${day(summary.finishedAt)}` });
  }
  // Activity log entries belong to projects; research websites are logged without a project id.
  logActivity('report_exported', `Site audit report (${kind === 'html' ? 'HTML' : 'PDF'}): ${website.domain}, audit of ${day(summary.finishedAt)}`, website.external ? undefined : website.id);
}
