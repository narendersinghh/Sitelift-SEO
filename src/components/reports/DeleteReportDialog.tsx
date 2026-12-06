import React from 'react';
import { Trash2 } from 'lucide-react';
import { MonthlyReport } from '../../types';
import { monthLabel } from '../../utils/dates';
import { cleanTitle } from './reportShared';
import { ConfirmDialog } from './reportUi';

/** Confirmation before a report is deleted. */
export const DeleteReportDialog: React.FC<{ report: MonthlyReport; onConfirm: () => void; onClose: () => void }> = ({ report, onConfirm, onClose }) => (
  <ConfirmDialog title={`Delete the ${monthLabel(report.month)} report?`} confirmLabel="Delete report" danger icon={Trash2} onConfirm={onConfirm} onClose={onClose}>
    “{cleanTitle(report.title)}” and its notes, edits and settings will be removed. Downloaded files are not affected. This can’t be undone.
  </ConfirmDialog>
);
