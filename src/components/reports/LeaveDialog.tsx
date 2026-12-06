import React from 'react';
import { AlertCircle, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { btn } from './reportUi';

/**
 * Leaving the report builder with unsaved changes: keep editing, leave and keep the draft (it is autosaved in this
 * browser and offered on the reports list), or discard the changes. "Keep editing" has the initial focus.
 */
export const LeaveDialog: React.FC<{ onKeepEditing: () => void; onKeepDraft: () => void; onDiscard: () => void }> = ({ onKeepEditing, onKeepDraft, onDiscard }) => (
  <Modal onClose={onKeepEditing} labelledBy="rb-leave-h" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-lg" bodyClassName="p-5 sm:p-6 space-y-4">
    <div className="flex items-start gap-3 pr-8">
      <span className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-amber-50 text-amber-600">
        <AlertCircle className="w-5 h-5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h2 id="rb-leave-h" className="font-heading text-base font-bold text-slate-900">
          Leave without saving?
        </h2>
        <p className="text-xs text-slate-600 mt-1 break-words">
          Your changes are not saved to the report yet. Keep them as a draft on this device to continue later from the reports list, or discard them.
        </p>
      </div>
    </div>
    <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap sm:justify-end gap-2">
      <button type="button" onClick={onDiscard} className={`${btn('dangerGhost')} sm:mr-auto`}>
        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
        Discard changes
      </button>
      <button type="button" onClick={onKeepDraft} className={btn('secondary')}>
        Keep draft and leave
      </button>
      <button type="button" onClick={onKeepEditing} className={btn('primary')} data-autofocus>
        Keep editing
      </button>
    </div>
  </Modal>
);
