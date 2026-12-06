import { CompanyProfile, MonthlyReport, ReportDesign, ReportPdfOptions, Website } from '../../types';
import { logActivity } from '../../services/activityLog';
import { monthLabel } from '../../utils/dates';
import { buildReportCsv, buildReportHtml, reportFileBase } from './reportHtml';
import { cleanTitle } from './reportShared';
import { printReportPdf } from './pdf';

/** What the Download menu can produce. */
export type ReportDownload = { kind: 'pdf'; pdf: ReportPdfOptions } | { kind: 'html' } | { kind: 'csv' };

/** The three PDF layouts offered in the Download menu. */
export const PDF_LAYOUTS: { key: string; label: string; hint: string; options: (current: ReportPdfOptions) => ReportPdfOptions }[] = [
  { key: 'portrait', label: 'PDF: Portrait', hint: 'A4 pages, upright', options: () => ({ orientation: 'portrait', pageBreaks: true }) },
  { key: 'landscape', label: 'PDF: Landscape', hint: 'A4 pages, sideways', options: () => ({ orientation: 'landscape', pageBreaks: true }) },
  { key: 'continuous', label: 'PDF: Continuous', hint: 'One long page, no page breaks', options: cur => ({ orientation: cur.orientation, pageBreaks: false }) }
];
export const pdfLayoutKey = (p: ReportPdfOptions) => (!p.pageBreaks ? 'continuous' : p.orientation);
export const pdfLayoutText = (p: ReportPdfOptions) => `${p.orientation}${p.pageBreaks ? '' : ', continuous'}`;
export const PDF_HELP = 'PDF opens your browser’s print dialog with this page setup: choose “Save as PDF” as the destination.';

const saveFile = (content: string, filename: string, type: string) => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

/** Export a report through the shared code paths (buildReportHtml, buildReportCsv, printReportPdf) and log it. */
export const downloadReport = (d: ReportDownload, report: MonthlyReport, website: Website, company: CompanyProfile, designs: ReportDesign[]) => {
  const base = reportFileBase(report, website);
  let format = '';
  if (d.kind === 'html') {
    saveFile(buildReportHtml(report, website, company, { designs, pdf: report.config.pdf }), `${base}.html`, 'text/html;charset=utf-8');
    format = 'HTML';
  } else if (d.kind === 'csv') {
    saveFile(buildReportCsv(report, website), `${base}.csv`, 'text/csv;charset=utf-8');
    format = 'CSV';
  } else {
    printReportPdf(buildReportHtml(report, website, company, { designs, pdf: d.pdf }), d.pdf);
    format = `PDF (${pdfLayoutText(d.pdf)})`;
  }
  logActivity('report_exported', `${format}: ${cleanTitle(report.title)} (${monthLabel(report.month)})`, website.id);
};
