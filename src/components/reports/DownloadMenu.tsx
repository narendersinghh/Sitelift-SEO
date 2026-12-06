import React from 'react';
import { ChevronDown, Download, FileCode2, FileDown, FileSpreadsheet } from 'lucide-react';
import { ReportPdfOptions } from '../../types';
import { DropdownMenu, MenuEntry, btn } from './reportUi';
import { PDF_HELP, PDF_LAYOUTS, ReportDownload, pdfLayoutKey } from './reportExport';

/** One menu for every download: PDF portrait / landscape / continuous, HTML and CSV. */
export const DownloadMenu: React.FC<{
  /** The report's default PDF layout (marked "Default"). */
  pdf: ReportPdfOptions;
  onDownload: (d: ReportDownload) => void;
  /** primary / secondary button with text, or an icon-only button (list rows). */
  variant?: 'primary' | 'secondary' | 'icon';
  /** Accessible name, e.g. "Download the December 2026 report". */
  label?: string;
  disabled?: boolean;
}> = ({ pdf, onDownload, variant = 'primary', label = 'Download', disabled }) => {
  const entries: MenuEntry[] = [
    { key: 'h-pdf', heading: 'PDF' },
    ...PDF_LAYOUTS.map(l => ({
      key: `pdf-${l.key}`,
      label: l.label,
      hint: l.hint,
      icon: FileDown,
      badge: pdfLayoutKey(pdf) === l.key ? 'Default' : undefined,
      disabled,
      onSelect: () => onDownload({ kind: 'pdf', pdf: l.options(pdf) })
    })),
    { key: 'h-files', heading: 'Files' },
    { key: 'html', label: 'HTML file', hint: 'Self-contained page to email or host', icon: FileCode2, disabled, onSelect: () => onDownload({ kind: 'html' }) },
    { key: 'csv', label: 'CSV data', hint: 'Key tables for spreadsheets', icon: FileSpreadsheet, disabled, onSelect: () => onDownload({ kind: 'csv' }) }
  ];
  const icon = variant === 'icon';
  return (
    <DropdownMenu
      label={label}
      iconOnly={icon}
      triggerTitle={icon ? label : undefined}
      triggerClassName={icon ? `${btn('ghost', 'iconSm')} text-slate-600` : btn(variant === 'secondary' ? 'secondary' : 'primary')}
      trigger={
        icon ? (
          <Download className="w-4 h-4" aria-hidden="true" />
        ) : (
          <>
            <Download className="w-4 h-4" aria-hidden="true" />
            Download
            <ChevronDown className="w-3.5 h-3.5 opacity-80" aria-hidden="true" />
          </>
        )
      }
      entries={entries}
      menuClassName="w-72"
      footer={PDF_HELP}
    />
  );
};
