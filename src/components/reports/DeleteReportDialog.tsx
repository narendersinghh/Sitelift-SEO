import React from 'react';
import { Trash2 } from 'lucide-react';
import { MonthlyReport } from '../../types';
import { monthLabel } from '../../utils/dates';
import { Modal } from '../ui/Modal';
import { cleanTitle } from './reportShared';
import { btn } from './reportUi';

/** Confirmation before a report is deleted. */
export const DeleteReportDialog: React.FC<{ report: MonthlyReport; onConfirm: () => void; onClose: () => void }> = ({ report, onConfirm, onClose }) => (
  <Modal onClose={onClose} labelledBy="del-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-md" bodyClassName="p-5 sm:p-6 space-y-4">
    <div className="flex items-start gap-3 pr-8">
      <span className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
        <Trash2 className="w-5 h-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h2 id="del-title" className="text-base font-bold text-slate-900">
          Delete the {monthLabel(report.month)} report?
        </h2>
        <p className="text-xs text-slate-600 mt-1 break-words">
          “{cleanTitle(report.title)}” and its notes and settings will be removed. Downloaded files are not affected. This can’t be undone.
        </p>
      </div>
    </div>
    <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
      <button type="button" onClick={onClose} className={btn('secondary')} data-autofocus>
        Cancel
      </button>
      <button type="button" onClick={onConfirm} className={btn('danger')}>
        Delete report
      </button>
    </div>
  </Modal>
);
