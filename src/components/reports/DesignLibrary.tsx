import React, { useEffect, useRef, useState } from 'react';
import { Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { ReportBranding, ReportDesign, ReportLook } from '../../types';
import { storage } from '../../services/storage';
import { closestBuiltInDesign, designFrom } from './themes';
import { inputCls, labelCls, smallBtn } from './brandingControls';
import { ConfirmDialog, btn } from './reportUi';

type Mode = null | 'save' | 'duplicate' | 'rename';

const MODE_TEXT: Record<Exclude<Mode, null>, { label: string; submit: string; intro: string }> = {
  save: {
    label: 'Name of the new design',
    submit: 'Save design',
    intro: 'Saves the fonts, colours, layout, theme, header and footer, logo size and text size shown now as a design you can pick for any report.'
  },
  duplicate: { label: 'Name of the copy', submit: 'Duplicate', intro: 'Copies the design with its own colours and fonts, as a starting point.' },
  rename: { label: 'Design name', submit: 'Rename', intro: '' }
};

/**
 * Actions for the selected design under a design grid: save the current look as a new custom design,
 * duplicate any design, and rename or delete custom ones (built-in designs cannot be deleted).
 * Custom designs are stored with storage.saveReportDesign (sitelift_report_designs).
 */
export const DesignActions: React.FC<{
  idBase: string;
  /** The selected design (resolved). */
  design: ReportDesign;
  /** Fonts and colours shown with it now (saved by "Save as new design"). */
  branding: ReportBranding;
  /** Theme, header / footer, logo size and text size shown with it now (saved with the design). */
  look?: ReportLook;
  /** Saved custom designs. */
  custom: ReportDesign[];
  /** Adding, renaming and deleting designs is allowed. */
  canManage: boolean;
  /** A design was created (select it). */
  onCreated: (d: ReportDesign) => void;
  /** A design was renamed. */
  onRenamed: (d: ReportDesign) => void;
  /** A design was deleted; `fallback` is the closest built-in design. */
  onDeleted: (d: ReportDesign, fallback: ReportDesign) => void;
}> = ({ idBase, design, branding, look, custom, canManage, onCreated, onRenamed, onDeleted }) => {
  const [mode, setMode] = useState<Mode>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const stored = custom.find(d => d.id === design.id);
  const isCustom = !design.builtIn;

  useEffect(() => {
    setMode(null);
    setError('');
  }, [design.id]);
  useEffect(() => {
    if (mode) inputRef.current?.focus();
  }, [mode]);

  const open = (m: Exclude<Mode, null>) => {
    setError('');
    setName(m === 'rename' ? design.name : m === 'duplicate' ? `${design.name} (copy)` : `${design.name} (custom)`);
    setMode(m);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!mode || !canManage) return;
    const n = name.trim().replace(/\s+/g, ' ');
    if (!n) return setError('Enter a name.');
    if (n.length > 60) return setError('Use 60 characters or fewer.');
    if (custom.some(d => d.id !== (mode === 'rename' ? design.id : '') && d.name.trim().toLowerCase() === n.toLowerCase())) return setError('A custom design already has this name.');
    if (mode === 'rename') {
      if (!stored) return;
      const next = { ...stored, name: n };
      storage.saveReportDesign(next);
      onRenamed(next);
    } else {
      const d = mode === 'save' ? designFrom(design, branding, n, undefined, look) : designFrom(design, { ...design.defaults, logoUrl: '' }, n, undefined, design.look);
      storage.saveReportDesign(d);
      onCreated(d);
    }
    setMode(null);
  };

  const fallback = closestBuiltInDesign(design);

  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-2" data-testid="design-actions">
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <span className="text-[11px] text-slate-600 min-w-0 truncate">
          Selected: <strong className="text-slate-900">{design.name}</strong>
        </span>
        <span
          className={`text-[10px] font-bold uppercase rounded-full px-1.5 py-0.5 whitespace-nowrap shrink-0 ${isCustom ? 'text-violet-700 bg-violet-50' : 'text-slate-600 bg-slate-100'}`}
        >
          {isCustom ? 'Custom' : 'Built-in'}
        </span>
        {isCustom && !stored && <span className="text-[11px] text-amber-800 whitespace-nowrap shrink-0">Deleted; a copy is kept with this report</span>}
      </div>
      {canManage ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => open('save')} className={smallBtn} data-design-action="save">
              <Plus className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Save as new design
            </button>
            <button type="button" onClick={() => open('duplicate')} className={smallBtn} data-design-action="duplicate">
              <Copy className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Duplicate
            </button>
            {stored && (
              <>
                <button type="button" onClick={() => open('rename')} className={smallBtn} data-design-action="rename">
                  <Pencil className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  Rename
                </button>
                <button type="button" onClick={() => setConfirmDelete(true)} className={`${smallBtn} hover:!bg-rose-50 hover:text-rose-700`} data-design-action="delete">
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete
                </button>
              </>
            )}
          </div>
          {mode ? (
            <form onSubmit={submit} className="space-y-1.5" data-testid="design-name-form" onKeyDown={e => e.key === 'Escape' && (e.stopPropagation(), setMode(null))}>
              {MODE_TEXT[mode].intro && <p className="text-[11px] text-slate-500">{MODE_TEXT[mode].intro}</p>}
              <label htmlFor={`${idBase}-name`} className={labelCls}>
                {MODE_TEXT[mode].label}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={inputRef}
                  id={`${idBase}-name`}
                  className={`${inputCls} flex-1 basis-40`}
                  value={name}
                  maxLength={60}
                  onChange={e => {
                    setName(e.target.value);
                    setError('');
                  }}
                  aria-invalid={!!error}
                  aria-describedby={error ? `${idBase}-name-err` : undefined}
                />
                <button type="submit" className={btn('primary', 'sm')}>
                  {MODE_TEXT[mode].submit}
                </button>
                <button type="button" onClick={() => setMode(null)} className={btn('ghost', 'sm')}>
                  Cancel
                </button>
              </div>
              {error && (
                <p id={`${idBase}-name-err`} className="text-[11px] text-rose-700" role="alert">
                  {error}
                </p>
              )}
            </form>
          ) : (
            !isCustom && <p className="text-[11px] text-slate-500">Built-in designs cannot be deleted. Duplicate one, or save the current look, to start your own.</p>
          )}
        </>
      ) : (
        <p className="text-[11px] text-slate-500">Your access level cannot add, rename or delete designs.</p>
      )}
      {confirmDelete && stored && (
        <ConfirmDialog
          title={`Delete the design “${stored.name}”?`}
          confirmLabel="Delete design"
          danger
          icon={Trash2}
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            if (!canManage) return;
            storage.deleteReportDesign(stored.id);
            onDeleted(stored, fallback);
          }}
        >
          Saved reports that use it keep a copy and still look the same. This report switches to {fallback.name}, the closest built-in design.
        </ConfirmDialog>
      )}
    </div>
  );
};
