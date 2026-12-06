import React from 'react';
import { FileDown } from 'lucide-react';
import { ReportPdfOptions } from '../../types';
import { DEFAULT_REPORT_PDF } from '../../services/reportGenerator';
import { labelCls } from './brandingControls';
import { PDF_HELP, pdfLayoutText } from './reportExport';
import { CustomizeSectionProps } from './customizeTypes';
import { btn } from './reportUi';

const choice = (on: boolean) =>
  `flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
    on ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 text-slate-700 hover:bg-slate-50'
  }`;

/** PDF tab: the report's default page layout, used by Download and marked "Default" in its menu. */
export const CustomizePdf: React.FC<CustomizeSectionProps & { onPdf: (opts: ReportPdfOptions) => void }> = ({ report, onChange, onPdf }) => {
  const pdf = report.config.pdf || DEFAULT_REPORT_PDF;
  return (
    <div className="space-y-5">
      <fieldset>
        <legend className={labelCls}>Orientation</legend>
        <div className="flex gap-2 flex-wrap">
          {(['portrait', 'landscape'] as const).map(o => (
            <label key={o} className={choice(pdf.orientation === o)}>
              <input
                type="radio"
                name="rc-orientation"
                checked={pdf.orientation === o}
                onChange={() => onChange({ pdf: { ...pdf, orientation: o } })}
                className="accent-blue-600"
              />
              <span className={`inline-block border-2 border-current rounded-sm ${o === 'portrait' ? 'w-2.5 h-3.5' : 'w-3.5 h-2.5'}`} aria-hidden="true" />
              {o === 'portrait' ? 'Portrait' : 'Landscape'}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className={labelCls}>Pages</legend>
        <div className="flex gap-2 flex-wrap">
          {[
            { v: true, label: 'A4 pages' },
            { v: false, label: 'Continuous (no page breaks)' }
          ].map(o => (
            <label key={String(o.v)} className={choice(pdf.pageBreaks === o.v)}>
              <input
                type="radio"
                name="rc-pagebreaks"
                checked={pdf.pageBreaks === o.v}
                onChange={() => onChange({ pdf: { ...pdf, pageBreaks: o.v } })}
                className="accent-blue-600"
              />
              {o.label}
            </label>
          ))}
        </div>
      </fieldset>
      <p className="text-[11px] text-slate-500">This is the report’s default layout. {PDF_HELP} Continuous makes one long page with no breaks, which reads well on screen.</p>
      <button type="button" onClick={() => onPdf(pdf)} className={btn('primary')}>
        <FileDown className="w-4 h-4" aria-hidden="true" />
        Download PDF ({pdfLayoutText(pdf)})
      </button>
    </div>
  );
};
