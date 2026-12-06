import React, { useRef, useState } from 'react';
import { ChevronDown, PencilLine, RotateCcw } from 'lucide-react';
import { ReportEditable } from '../../../types';
import { btn, useDismiss } from '../reportUi';
import { editLabel } from './aiHelpers';

/** "Edited (n)": the inline text and number edits, each with Reset, plus Reset all. */
export const EditsMenu: React.FC<{
  edits: Record<string, string>;
  editables: Map<string, ReportEditable>;
  onReset: (key: string) => void;
  onResetAll: () => void;
}> = ({ edits, editables, onReset, onResetAll }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const entries = Object.entries(edits);
  useDismiss(open, ref, () => setOpen(false), btnRef);

  return (
    <div className="relative shrink-0">
      <button
        ref={btnRef}
        type="button"
        className={btn(entries.length ? 'pressed' : 'secondary', 'sm')}
        onClick={() => setOpen(v => !v)}
        disabled={!entries.length}
        aria-expanded={open}
        aria-controls="rb-edits"
        title={entries.length ? 'Show your edits' : 'No edits yet'}
        data-testid="edits-button"
      >
        <PencilLine className="w-3.5 h-3.5" aria-hidden="true" />
        Edited ({entries.length})
        {entries.length > 0 && <ChevronDown className="w-3.5 h-3.5 opacity-70" aria-hidden="true" />}
      </button>
      {open && entries.length > 0 && (
        <div
          ref={ref}
          id="rb-edits"
          role="region"
          aria-label="Your edits"
          className="absolute left-0 top-full mt-1.5 z-40 w-80 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-xl shadow-lg p-2 space-y-1"
        >
          <ul className="max-h-72 overflow-y-auto divide-y divide-slate-100">
            {entries.map(([k, v]) => (
              <li key={k} className="flex items-start gap-2 px-1.5 py-2 min-w-0">
                <span className="min-w-0 flex-1">
                  <span className="block text-[11px] font-semibold text-slate-500 truncate">{editLabel(k, editables)}</span>
                  <span className="block text-xs text-slate-900 break-words">{v}</span>
                </span>
                <button type="button" className={btn('ghost', 'sm')} onClick={() => onReset(k)} aria-label={`Reset ${editLabel(k, editables)}`}>
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Reset
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-slate-100 pt-2 px-1.5 pb-1">
            <button
              type="button"
              className="text-[11px] font-semibold text-rose-700 hover:underline"
              onClick={() => {
                onResetAll();
                setOpen(false);
                btnRef.current?.focus();
              }}
            >
              Reset all edits
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
