import React, { useEffect, useRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { CompanyProfile, ReportDesign, ReportPdfOptions } from '../../types';
import { StoredCompanyProfile } from '../../services/storage';
import { CapsuleTabs, capsuleTabPanelProps } from '../ui/CapsuleTabs';
import { CustomizeContent } from './CustomizeContent';
import { CustomizeDesign } from './CustomizeDesign';
import { CustomizeExclude } from './CustomizeExclude';
import { CustomizePdf } from './CustomizePdf';
import { CustomizeSectionProps, CustomizeTab } from './customizeTypes';
import { btn, useMediaQuery } from './reportUi';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Customize the selected report while it stays visible.
 * Desktop (lg+): a sticky side panel next to the live preview. Phones and tablets: a full-screen sheet (modal dialog).
 * Every change is saved at once and shows in the preview. Escape or "Done" closes it.
 */
export const CustomizePanel: React.FC<
  CustomizeSectionProps & {
    profiles: StoredCompanyProfile[];
    customDesigns: ReportDesign[];
    company: CompanyProfile & { id: string };
    onPdf: (opts: ReportPdfOptions) => void;
    onClose: () => void;
    tab: CustomizeTab;
    onTabChange: (t: CustomizeTab) => void;
  }
> = ({ report, website, onChange, profiles, customDesigns, company, onPdf, onClose, tab, onTabChange }) => {
  const desktop = useMediaQuery('(min-width: 1024px)');
  const panelRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const ex = report.config.exclusions;
  const nExcluded = ex ? ex.metrics.length + ex.keywords.length + ex.pages.length + ex.queries.length : 0;

  // Focus the panel when it opens; Escape closes it; on the phone sheet Tab stays inside.
  useEffect(() => {
    const panel = panelRef.current;
    panel?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (!panel) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || desktop) return;
      const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [desktop]);

  const tabs = [
    { id: 'content' as const, label: 'Content' },
    { id: 'design' as const, label: 'Design' },
    { id: 'exclude' as const, label: 'Exclude', count: nExcluded || undefined },
    { id: 'pdf' as const, label: 'PDF' }
  ];
  const shared = { report, website, onChange };

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      aria-labelledby="rc-title-h"
      {...(desktop ? {} : { role: 'dialog', 'aria-modal': true })}
      data-testid="report-customizer"
      className="max-lg:fixed max-lg:inset-0 max-lg:z-[100] flex flex-col min-w-0 bg-white outline-none lg:sticky lg:top-[88px] lg:self-start lg:h-[calc(100dvh-112px)] lg:rounded-2xl lg:border lg:border-slate-200 lg:shadow-xs"
    >
      <div className="flex items-start gap-3 px-4 pt-4 pb-3">
        <div className="min-w-0 flex-1">
          <h2 id="rc-title-h" className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            Customize report
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5">Changes save automatically and show in the preview{desktop ? '' : ' when you close this'}.</p>
        </div>
        <button type="button" onClick={onClose} className={btn('primary', 'sm')} title="Close (Esc)">
          Done
        </button>
      </div>
      <div className="px-4 pb-3 border-b border-slate-100">
        <CapsuleTabs tabs={tabs} value={tab} onChange={onTabChange} ariaLabel="Customize report" idBase="rc" />
      </div>
      <div {...capsuleTabPanelProps('rc', tab)} className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">
        {tab === 'content' && <CustomizeContent {...shared} preparedByFallback={company.preparedBy} />}
        {tab === 'design' && <CustomizeDesign {...shared} profiles={profiles} customDesigns={customDesigns} company={company} />}
        {tab === 'exclude' && <CustomizeExclude {...shared} />}
        {tab === 'pdf' && <CustomizePdf {...shared} onPdf={onPdf} />}
      </div>
    </aside>
  );
};
