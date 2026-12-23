import React, { useState } from 'react';
import { ListPlus, Loader2, Play, Upload } from 'lucide-react';
import Modal from '../ui/Modal';
import { Note, btnGhost, btnPrimary, fmtN, inputCls } from './ui';

/** Start an audit of a pasted list of URLs. */
export const ListAuditDialog: React.FC<{
  domain: string;
  max: number;
  onClose: () => void;
  onStart: (o: { label?: string; list: string }) => Promise<string | null>;
}> = ({ domain, max, onClose, onStart }) => {
  const [list, setList] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = list.split('\n').filter(l => l.trim()).length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const msg = await onStart({ list, ...(label.trim() ? { label: label.trim() } : {}) });
    setBusy(false);
    if (msg) setError(msg);
    else onClose();
  };
  const readFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 1000000) return setError('This file is larger than 1 MB. Use a file with one URL per line.');
    setList(await f.text());
  };

  return (
    <Modal onClose={onClose} labelledBy="list-audit-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl">
      <form onSubmit={submit} className="p-5 sm:p-6 space-y-4">
        <div className="pr-8">
          <h2 id="list-audit-title" className="font-heading text-base font-bold text-slate-900 flex items-center gap-2">
            <ListPlus className="w-4 h-4 text-[#101ec5]" /> Audit a list of URLs
          </h2>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">Checks only these pages of {domain}, for example after fixing them or before a launch. The result is saved as its own audit and does not replace the full one.</p>
        </div>
        <div className="space-y-1">
          <label htmlFor="la-list" className="block text-xs font-semibold text-slate-800">
            URLs or paths, one per line
          </label>
          <textarea id="la-list" data-autofocus rows={9} className={inputCls + ' font-mono'} value={list} onChange={e => setList(e.target.value)} placeholder={`https://${domain}/services/\n/contact\n/blog/my-article`} />
          <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
            <span className={lines > max ? 'text-rose-700 font-semibold' : ''}>{fmtN(lines)} of max {fmtN(max)}</span>
            <label className="inline-flex items-center gap-1 font-semibold text-[#101ec5] cursor-pointer hover:underline focus-within:underline">
              <Upload className="w-3.5 h-3.5" /> Load a TXT or CSV file
              <input type="file" accept=".txt,.csv,text/plain,text/csv" className="sr-only" onChange={e => readFile(e.target.files?.[0])} />
            </label>
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor="la-label" className="block text-xs font-semibold text-slate-800">
            Name <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <input id="la-label" className={inputCls} maxLength={80} value={label} onChange={e => setLabel(e.target.value)} placeholder="For example: Service pages after the rewrite" />
        </div>
        {error && <Note tone="error">{error}</Note>}
        <div className="flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy || !lines || lines > max * 2}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Start audit
          </button>
        </div>
      </form>
    </Modal>
  );
};
