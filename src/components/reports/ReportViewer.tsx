import React from 'react';
import { CompanyProfile, MonthlyReport, ReportDesign, ReportSectionId, Website } from '../../types';
import { buildReportParts } from './reportHtml';
import { AI_SECTION_MISSING, hiddenSummary } from './reportShared';

/** Load a Google Fonts stylesheet once per page (the app CSP allows fonts.googleapis.com / fonts.gstatic.com). */
const useFontStylesheet = (href: string | null) => {
  React.useEffect(() => {
    if (!href || typeof document === 'undefined') return;
    const exists = Array.from(document.querySelectorAll<HTMLLinkElement>('link[data-report-font]')).some(l => l.dataset.reportFont === href);
    if (exists) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.dataset.reportFont = href;
    document.head.appendChild(link);
  }, [href]);
};

/** Extra rules for the in-app viewer (commentary editor, smaller cover). */
const viewerCss = (S: string) => `
${S} .cover { min-height: 560px; }
${S} .sec { scroll-margin-top: 200px; }
${S} .rpt-note { display: block; margin: 0 0 18px; }
${S} .rpt-note-l { display: flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); margin-bottom: 5px; }
${S} .rpt-note-l em { font-style: normal; font-weight: 500; text-transform: none; letter-spacing: 0; opacity: .85; }
${S} .rpt-note textarea { display: block; width: 100%; font: inherit; font-size: 12px; line-height: 1.5; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); padding: 8px 12px; resize: vertical; }
${S} .rpt-note textarea::placeholder { color: var(--faint); }
${S} .rpt-note textarea:focus { outline: none; border-color: var(--primary-ink); background: var(--bg); }
${S} > .note { margin: 0 0 14px; }
`;

const Html: React.FC<{ html: string; className?: string }> = ({ html, className }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />;

export const ReportViewer: React.FC<{
  report: MonthlyReport;
  website: Website;
  company: CompanyProfile;
  onNoteChange?: (id: ReportSectionId, text: string) => void;
  /** Custom (e.g. AI-generated) designs, searched before the built-in ones. */
  designs?: ReportDesign[];
  /** Edit mode: texts and numbers marked data-edit become editable in place; changes go to onEdit. */
  editable?: boolean;
  /** A text or number was edited (value = new text; '' resets it to the computed value). */
  onEdit?: (key: string, value: string) => void;
  /** A section was clicked in edit mode (for the "Ask AI" popover); rect is the section's box in viewport coordinates. */
  onSectionSelect?: (section: ReportSectionId, rect: DOMRect) => void;
  /** Section to highlight as selected. */
  selectedSection?: ReportSectionId | null;
}> = ({ report, website, company, onNoteChange, designs }) => {
  // Everything except the notes; notes are edited live and rendered by React below.
  const parts = React.useMemo(() => buildReportParts(report, website, company, { designs }), [report, website, company, designs]);
  const uid = 'rpt-v-' + React.useId().replace(/[^a-z0-9]/gi, '');
  const css = React.useMemo(() => parts.css(`.${uid}`) + viewerCss(`.${uid}`), [parts, uid]);
  const ref = React.useRef<HTMLDivElement>(null);
  useFontStylesheet(parts.fontHref);

  const aiHidden = report.config.sections.aiVisibility !== false && !report.snapshotData.aiVisibility;
  const hidden = hiddenSummary(parts.hidden);

  // Contents links scroll inside the page instead of changing the app's hash route.
  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest?.('a[href^="#sec-"]');
    if (!a || !ref.current) return;
    e.preventDefault();
    const id = (a.getAttribute('href') || '').slice(5);
    ref.current.querySelector(`[data-sec="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div ref={ref} className={`${parts.rootClass} ${uid} min-w-0`} onClick={onClick}>
      <style>{css}</style>
      <Html html={parts.cover} />
      {parts.sections.length === 0 && <div className="note info">All sections are switched off. Turn sections on in Customize.</div>}
      {aiHidden && onNoteChange && <div className="note info">{AI_SECTION_MISSING}</div>}
      {hidden && onNoteChange && <div className="note info">Left out of this report: {hidden}. Totals still include them. Change this in Customize.</div>}
      <Html html={parts.overview} />
      {parts.sections.map(sec => {
        const text = report.config.notes[sec.id] || '';
        return (
          <section key={sec.id} className="sec" data-sec={sec.id}>
            <Html html={sec.head} />
            {onNoteChange ? (
              <label className="rpt-note">
                <span className="rpt-note-l">
                  Commentary <em>(optional, shown in exports)</em>
                </span>
                <textarea
                  value={text}
                  onChange={e => onNoteChange(sec.id, e.target.value)}
                  rows={text ? 3 : 1}
                  placeholder="Add context for the client before exporting…"
                  maxLength={4000}
                />
              </label>
            ) : (
              sec.comment && <Html html={sec.comment} />
            )}
            <Html html={sec.body} />
          </section>
        );
      })}
      <Html html={parts.end} />
    </div>
  );
};
