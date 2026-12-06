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
}> = ({ pdf, onDownload }) => {
  const entries: MenuEntry[] = [
    { key: 'h-pdf', heading: 'PDF' },
    ...PDF_LAYOUTS.map(l => ({
      key: `pdf-${l.key}`,
      label: l.label,
      hint: l.hint,
      icon: FileDown,
      badge: pdfLayoutKey(pdf) === l.key ? 'Default' : undefined,
      onSelect: () => onDownload({ kind: 'pdf', pdf: l.options(pdf) })
    })),
    { key: 'h-files', heading: 'Files' },
    { key: 'html', label: 'HTML file', hint: 'Self-contained page to email or host', icon: FileCode2, onSelect: () => onDownload({ kind: 'html' }) },
    { key: 'csv', label: 'CSV data', hint: 'Key tables for spreadsheets', icon: FileSpreadsheet, onSelect: () => onDownload({ kind: 'csv' }) }
  ];
  return (
    <DropdownMenu
      label="Download"
      triggerClassName={btn('primary')}
      trigger={
        <>
          <Download className="w-4 h-4" aria-hidden="true" />
          Download
          <ChevronDown className="w-3.5 h-3.5 opacity-80" aria-hidden="true" />
        </>
      }
      entries={entries}
      menuClassName="w-72"
      footer={`${PDF_HELP} Set the default layout in Customize, PDF.`}
    />
  );
};
