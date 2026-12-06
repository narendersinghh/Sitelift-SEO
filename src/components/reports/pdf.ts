import { MonthlyReport, ReportPdfOptions, Website } from '../../types';
import { cleanTitle } from './reportShared';

const MM_PER_PX = 25.4 / 96;
const pageWidthMm = (o: ReportPdfOptions['orientation']) => (o === 'landscape' ? 297 : 210);
const layoutLabel = (opts: ReportPdfOptions) => (!opts.pageBreaks ? 'continuous' : opts.orientation);

/**
 * Suggested PDF file name, e.g. "SEO Report - Digital Nil - November 2026 (landscape).pdf".
 * Used as the print document title, which Chrome and Edge propose as the "Save as PDF" file name.
 */
export const reportPdfFileName = (report: MonthlyReport, website: Website, opts: ReportPdfOptions): string => {
  const client = (report.config.clientName || '').trim() || website.name || website.domain;
  const period = report.snapshotData?.period?.label || report.month;
  const safe = (s: string) =>
    cleanTitle(s)
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  return `${safe(`SEO Report - ${client} - ${period}`)} (${layoutLabel(opts)}).pdf`;
};

/** Wait for web fonts and images in a document (resolves after `timeout` ms at the latest). */
const whenReady = (doc: Document, timeout = 3000) =>
  new Promise<void>(resolve => {
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        resolve();
      }
    };
    setTimeout(finish, timeout);
    const imgs = Array.from(doc.images).filter(i => !i.complete);
    const imgReady = imgs.map(
      i =>
        new Promise<void>(r => {
          i.addEventListener('load', () => r(), { once: true });
          i.addEventListener('error', () => r(), { once: true });
        })
    );
    const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
    Promise.all([fonts ? fonts.ready.then(() => undefined) : Promise.resolve(), ...imgReady]).then(finish, finish);
  });

/**
 * Print a report document built by buildReportHtml through a hidden iframe, so the browser's
 * "Save as PDF" produces the chosen layout:
 * - pageBreaks true: A4 portrait / landscape pages (the document's own @page rules);
 * - pageBreaks false: one continuous page whose height is measured from the rendered document.
 */
export const printReportPdf = (html: string, opts: ReportPdfOptions & { title?: string }): void => {
  // Title proposed as the file name: explicit, else the one buildReportHtml embeds for this layout.
  const embedded = /<meta name="sitelift-pdf-title" content="([^"]*)"/.exec(html)?.[1];
  const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const title = (opts.title || (embedded ? decode(embedded) : '')).replace(/\.pdf$/i, '').trim();
  const parentTitle = document.title;
  const widthMm = pageWidthMm(opts.orientation);
  const widthPx = Math.round(widthMm / MM_PER_PX);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('tabindex', '-1');
  // Laid out at the paper width so the measured height matches the printed layout.
  iframe.style.cssText = `position:fixed;left:-20000px;top:0;width:${widthPx}px;height:1200px;border:0;visibility:hidden;`;
  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    if (title) document.title = parentTitle;
    iframe.remove();
  };
  iframe.onload = async () => {
    const w = iframe.contentWindow;
    const doc = iframe.contentDocument;
    if (!w || !doc) return cleanup();
    try {
      if (title) {
        doc.title = title;
        document.title = title; // some browsers name the PDF after the top-level page
      }
      // print layout (same rules as @media print) for measuring
      doc.documentElement.classList.add('as-print');
      await whenReady(doc);
      if (!opts.pageBreaks) {
        const h = Math.max(doc.documentElement.scrollHeight, doc.body?.scrollHeight || 0);
        const heightMm = Math.ceil(h * MM_PER_PX) + 2;
        const style = doc.createElement('style');
        style.textContent = `@page { size: ${widthMm}mm ${heightMm}mm; margin: 0; }`;
        doc.head.appendChild(style);
      }
      w.addEventListener('afterprint', () => setTimeout(cleanup, 500));
      setTimeout(() => {
        w.focus();
        w.print();
      }, 50);
      setTimeout(cleanup, 120000);
    } catch {
      cleanup();
    }
  };
  // The standalone file has a Print button and a sizing script; the app's CSP blocks inline handlers and scripts, so drop both.
  iframe.srcdoc = html.replace(/<div class="toolbar">[\s\S]*?<\/div>/, '').replace(/<script\b[\s\S]*?<\/script>/gi, '');
  document.body.appendChild(iframe);
};
