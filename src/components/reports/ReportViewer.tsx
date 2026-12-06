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

/** Extra rules for the in-app viewer (commentary editor, smaller cover, edit mode). */
const viewerCss = (S: string) => `
${S} { position: relative; }
${S} .cover { min-height: 560px; }
${S} .sec { scroll-margin-top: 200px; }
${S} .rpt-note { display: block; margin: 0 0 18px; }
${S} .rpt-note-l { display: flex; align-items: center; gap: 6px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); margin-bottom: 5px; }
${S} .rpt-note-l em { font-style: normal; font-weight: 500; text-transform: none; letter-spacing: 0; opacity: .85; }
${S} .rpt-note textarea { display: block; width: 100%; font: inherit; font-size: 12px; line-height: 1.5; color: var(--text); background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); padding: 8px 12px; resize: vertical; }
${S} .rpt-note textarea::placeholder { color: var(--faint); }
${S} .rpt-note textarea:focus { outline: none; border-color: var(--primary-ink); background: var(--bg); }
${S} > .note { margin: 0 0 14px; }
${S}.is-editing .sec { cursor: pointer; transition: box-shadow .15s; }
${S}.is-editing .sec:hover { box-shadow: var(--shadow), 0 0 0 2px color-mix(in srgb, var(--primary-ink) 30%, transparent); }
${S}.is-editing .sec.is-selected { box-shadow: var(--shadow), 0 0 0 3px var(--primary-ink); }
${S}.is-editing .rpt-note { cursor: auto; }
${S}.is-editing [data-edit] { cursor: text; border-radius: 3px; transition: outline-color .1s, background-color .1s; outline: 1.5px dashed transparent; outline-offset: 2px; }
${S}.is-editing [data-edit]:hover { outline-color: var(--primary-ink); }
${S}.is-editing [data-edited] { text-decoration: underline dotted var(--accent-ink); text-decoration-thickness: 2px; text-underline-offset: 3px; }
${S}.is-editing [data-edit][contenteditable] { outline: 2px solid var(--primary-ink); background: var(--primary-soft); color: var(--heading); text-decoration: none; cursor: text; }
${S} .rpt-edit-bar { position: absolute; z-index: 5; display: flex; align-items: center; gap: 8px; font: 600 11px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; border-radius: 8px; padding: 6px 8px; box-shadow: 0 6px 18px rgba(15,23,42,.25); white-space: nowrap; }
${S} .rpt-edit-bar span { opacity: .75; font-weight: 500; }
${S} .rpt-edit-bar button { font: inherit; color: #0f172a; background: #f8fafc; border: 0; border-radius: 6px; padding: 4px 8px; cursor: pointer; white-space: nowrap; }
`;

/** Static markup; memoised so a re-render with the same string keeps the DOM (and any element being edited in place). */
const Html = React.memo<{ html: string; className?: string }>(({ html, className }) => <div className={className} dangerouslySetInnerHTML={{ __html: html }} />);

/** The element being edited in place. */
interface ActiveEdit {
  el: HTMLElement;
  key: string;
  /** markup before editing (restored on cancel and before the parent re-renders) */
  html: string;
  /** text before editing */
  text: string;
  multi: boolean;
  edited: boolean;
}

/** Plain text of an edited element (single-line items lose line breaks). */
const readText = (el: HTMLElement, multi: boolean) => {
  // textContent, not innerText: innerText applies CSS text-transform (uppercase headings would be saved in capitals).
  const c = el.cloneNode(true) as HTMLElement;
  c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  c.querySelectorAll('div,p,li').forEach(b => b.prepend('\n'));
  const t = (c.textContent || '').replace(/\u00a0/g, ' ');
  return multi ? t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() : t.replace(/\s+/g, ' ').trim();
};

/** Insert plain text at the caret (used for paste and line breaks so no markup gets in). */
const insertPlain = (text: string) => {
  if (document.queryCommandSupported?.('insertText') && document.execCommand('insertText', false, text)) return;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
};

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
}> = ({ report, website, company, onNoteChange, designs, editable = false, onEdit, onSectionSelect, selectedSection }) => {
  // Everything except the notes; notes are edited live and rendered by React below.
  const parts = React.useMemo(() => buildReportParts(report, website, company, { designs, editable }), [report, website, company, designs, editable]);
  const uid = 'rpt-v-' + React.useId().replace(/[^a-z0-9]/gi, '');
  const css = React.useMemo(() => parts.css(`.${uid}`) + viewerCss(`.${uid}`), [parts, uid]);
  const ref = React.useRef<HTMLDivElement>(null);
  const active = React.useRef<ActiveEdit | null>(null);
  /** Position of the small bar above the element being edited (relative to the viewer root). */
  const [bar, setBar] = React.useState<{ top: number; left: number; edited: boolean } | null>(null);
  useFontStylesheet(parts.fontHref);

  const aiHidden = report.config.sections.aiVisibility !== false && !report.snapshotData.aiVisibility;
  const hidden = hiddenSummary(parts.hidden);

  const onEditRef = React.useRef(onEdit);
  onEditRef.current = onEdit;

  /** Leave edit mode for the active element: `value` undefined = cancel, '' = reset, else the new text. */
  const finish = React.useCallback((value?: string) => {
    const a = active.current;
    if (!a) return;
    active.current = null;
    setBar(null);
    a.el.removeAttribute('contenteditable');
    // Put the rendered markup back; the parent re-renders with the new text when it accepts the edit.
    a.el.innerHTML = a.html;
    const save = onEditRef.current;
    if (value === undefined || !save) return;
    if (value === '') {
      if (a.edited) save(a.key, '');
    } else if (value !== a.text) save(a.key, value);
  }, []);

  // Edit mode switched off, or the edited element was re-rendered away (another change arrived): cancel.
  React.useEffect(() => {
    const a = active.current;
    if (a && (!editable || !a.el.isConnected)) finish();
  }, [editable, parts, finish]);

  const start = (el: HTMLElement, e: React.MouseEvent) => {
    const key = el.dataset.edit || '';
    const multi = el.hasAttribute('data-multi');
    active.current = { el, key, html: el.innerHTML, text: readText(el, multi), multi, edited: el.hasAttribute('data-edited') };
    try {
      el.contentEditable = 'plaintext-only';
    } catch {
      el.contentEditable = 'true';
    }
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.focus();
    // Numbers: select the whole value; text: caret where the click was.
    const sel = window.getSelection();
    const range = el.hasAttribute('data-num') ? null : document.caretRangeFromPoint?.(e.clientX, e.clientY);
    if (sel) {
      const r = range && el.contains(range.startContainer) ? range : document.createRange();
      if (r !== range) r.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    const root = ref.current;
    if (root) {
      const er = el.getBoundingClientRect();
      const rr = root.getBoundingClientRect();
      setBar({ top: er.top - rr.top - 34, left: Math.max(0, er.left - rr.left), edited: active.current.edited });
    }
  };

  /** What the last mousedown hit: committing an edit on blur can re-render that node away before the click arrives. */
  const down = React.useRef<{ el: HTMLElement; key: string | null; nth: number; sec: string | null } | null>(null);
  const onMouseDown = (e: React.MouseEvent) => {
    const t = e.target as HTMLElement;
    const ed = t.closest<HTMLElement>('[data-edit]');
    const key = ed?.dataset.edit ?? null;
    const same = key && ref.current ? Array.from(ref.current.querySelectorAll(`[data-edit="${CSS.escape(key)}"]`)) : [];
    down.current = { el: t, key, nth: ed ? same.indexOf(ed) : -1, sec: t.closest<HTMLElement>('[data-sec]')?.dataset.sec ?? null };
  };
  /**
   * The browser fires no click when the mousedown node was replaced meanwhile, so act on mouseup then,
   * on the re-rendered element the mousedown was on.
   */
  const onMouseUp = (e: React.MouseEvent) => {
    const d = down.current;
    const root = ref.current;
    if (!d || d.el.isConnected || !root) return;
    down.current = null;
    const el = d.key ? root.querySelectorAll<HTMLElement>(`[data-edit="${CSS.escape(d.key)}"]`)[d.nth] : null;
    const sec = d.sec ? root.querySelector<HTMLElement>(`[data-sec="${CSS.escape(d.sec)}"]`) : null;
    if (el || sec) activate((el || sec) as HTMLElement, e);
  };

  const onClick = (e: React.MouseEvent) => activate(e.target as HTMLElement, e);

  const activate = (target: HTMLElement, e: React.MouseEvent) => {
    // Contents links scroll inside the page instead of changing the app's hash route.
    const a = target.closest?.('a[href^="#sec-"]');
    if (a && ref.current) {
      e.preventDefault();
      const id = (a.getAttribute('href') || '').slice(5);
      ref.current.querySelector(`[data-sec="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (!editable) return;
    const el = target.closest?.<HTMLElement>('[data-edit]');
    if (el) {
      if (active.current?.el !== el) {
        if (active.current) finish(readText(active.current.el, active.current.multi));
        start(el, e);
      }
      return;
    }
    if (target.closest('.rpt-note, .rpt-edit-bar')) return;
    const sec = target.closest<HTMLElement>('[data-sec]');
    if (sec && onSectionSelect) onSectionSelect(sec.dataset.sec as ReportSectionId, sec.getBoundingClientRect());
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const a = active.current;
    if (!a || e.target !== a.el) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      finish();
    } else if (e.key === 'Enter' && !(e.shiftKey && a.multi)) {
      e.preventDefault();
      finish(readText(a.el, a.multi));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      insertPlain('\n');
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const a = active.current;
    if (!a || !a.el.contains(e.target as Node)) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    insertPlain(a.multi ? text : text.replace(/\s+/g, ' '));
  };

  const onBlur = (e: React.FocusEvent) => {
    const a = active.current;
    if (a && e.target === a.el) finish(readText(a.el, a.multi));
  };

  const keep = (e: React.MouseEvent) => e.preventDefault(); // keep focus in the edited element

  return (
    <div
      ref={ref}
      className={`${parts.rootClass} ${uid} min-w-0${editable ? ' is-editing' : ''}`}
      onClick={onClick}
      onMouseDown={editable ? onMouseDown : undefined}
      onMouseUp={editable ? onMouseUp : undefined}
      onKeyDown={editable ? onKeyDown : undefined}
      onPaste={editable ? onPaste : undefined}
      onBlur={editable ? onBlur : undefined}
    >
      <style>{css}</style>
      {bar && (
        <div className="rpt-edit-bar" style={{ top: bar.top, left: bar.left }} onMouseDown={keep}>
          <span>Enter to save, Esc to cancel</span>
          {bar.edited && (
            <button type="button" onClick={() => finish('')}>
              Reset to original
            </button>
          )}
        </div>
      )}
      <Html html={parts.cover} />
      {parts.sections.length === 0 && <div className="note info">All sections are switched off. Turn sections on in Customize.</div>}
      {aiHidden && onNoteChange && <div className="note info">{AI_SECTION_MISSING}</div>}
      {hidden && onNoteChange && <div className="note info">Left out of this report: {hidden}. Totals still include them. Change this in Customize.</div>}
      <Html html={parts.overview} />
      {parts.sections.map(sec => {
        const text = report.config.notes[sec.id] || '';
        return (
          <section key={sec.id} className={`sec ${sec.cls}${editable && selectedSection === sec.id ? ' is-selected' : ''}`} data-sec={sec.id}>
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
            {sec.foot && <Html html={sec.foot} />}
          </section>
        );
      })}
      <Html html={parts.end} />
    </div>
  );
};
