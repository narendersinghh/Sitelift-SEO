import React, { useState } from 'react';
import { FileStack, ListPlus, Loader2, Network, Play, Upload } from 'lucide-react';
import type { AuditMode } from '../../types/audit';
import type { AuditStartOptions } from '../../services/auditApi';
import Modal from '../ui/Modal';
import { Note, btnGhost, btnPrimary, fmtN, inputCls } from './ui';

export interface AuditScope {
  mode: AuditMode;
  list: string;
  sitemap: string;
  label: string;
}
export const emptyScope = (mode: AuditMode = 'site'): AuditScope => ({ mode, list: '', sitemap: '', label: '' });
const lines = (v: string) => v.split('\n').filter(l => l.trim()).length;

/** What is missing before the audit can start, or ''. */
export const scopeProblem = (s: AuditScope, max: number): string => {
  if (s.mode !== 'list') return '';
  const n = lines(s.list);
  return !n ? 'Add at least one URL to check.' : n > max * 2 ? `The list is too long. The most in one audit is ${fmtN(max)} URLs.` : '';
};
export const scopeOptions = (s: AuditScope): AuditStartOptions => ({
  ...(s.label.trim() ? { label: s.label.trim() } : {}),
  ...(s.mode === 'list' ? { list: s.list } : s.mode === 'sitemap' ? { mode: 'sitemap', sitemap: s.sitemap.trim() } : {})
});

const CHOICES = [
  { id: 'site', icon: FileStack, title: 'Whole website', text: 'Follows links and finds all pages by itself.' },
  { id: 'sitemap', icon: Network, title: 'By sitemap', text: 'Checks the pages in your XML sitemap.' },
  { id: 'list', icon: ListPlus, title: 'List of URLs', text: 'Checks just the pages you paste.' }
] as const;

/** The three ways to audit a website (whole website, by sitemap, a list of URLs) with their fields and the report name. */
export const ScopeFields: React.FC<{ value: AuditScope; onChange: (s: AuditScope) => void; onError: (m: string | null) => void; domain?: string; maxList: number; maxPages?: number }> = ({ value: s, onChange, onError, domain = 'example.com', maxList, maxPages }) => {
  const set = (p: Partial<AuditScope>) => (onChange({ ...s, ...p }), onError(null));
  const n = lines(s.list);
  const readFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 1000000) return onError('This file is larger than 1 MB. Use a file with one URL per line.');
    set({ list: await f.text() });
  };
  const move = (e: React.KeyboardEvent) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 2 : 0;
    if (!by) return;
    e.preventDefault();
    const next = (CHOICES.findIndex(c => c.id === s.mode) + by) % 3;
    set({ mode: CHOICES[next].id });
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <>
      <div className="grid sm:grid-cols-3 gap-2" role="radiogroup" aria-label="What to check" onKeyDown={move}>
        {CHOICES.map(({ id, icon: Icon, title, text }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={s.mode === id}
            tabIndex={s.mode === id ? 0 : -1}
            onClick={() => set({ mode: id })}
            className={`text-left rounded-xl border p-3 flex sm:flex-col items-start gap-2.5 sm:gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] ${s.mode === id ? 'border-[#101ec5] bg-[#101ec5]/5' : 'border-slate-200 hover:bg-slate-50'}`}
          >
            <Icon className={`w-4 h-4 shrink-0 mt-0.5 sm:mt-0 ${s.mode === id ? 'text-[#101ec5]' : 'text-slate-400'}`} />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-slate-900">{title}</span>
              <span className="block text-[12px] text-slate-500 leading-snug mt-0.5">{text}</span>
            </span>
          </button>
        ))}
      </div>
      {s.mode === 'sitemap' && (
        <div className="space-y-1.5">
          <label htmlFor="na-sitemap" className="block text-xs font-semibold text-slate-800">
            Sitemap address <span className="font-normal text-slate-500">(optional)</span>
          </label>
          <input id="na-sitemap" type="text" inputMode="url" autoComplete="off" spellCheck={false} className={inputCls} value={s.sitemap} onChange={e => set({ sitemap: e.target.value })} placeholder={`https://${domain}/sitemap.xml`} />
          <p className="text-[12px] text-slate-500 leading-relaxed">
            Leave it empty and the sitemaps in robots.txt or at /sitemap.xml are used. Enter one address to check only that sitemap, for example the one with your blog posts.{maxPages ? ` Up to ${fmtN(maxPages)} pages are checked.` : ''}
          </p>
        </div>
      )}
      {s.mode === 'list' && (
        <div className="space-y-1.5">
          <label htmlFor="na-list" className="block text-xs font-semibold text-slate-800">
            URLs or paths, one per line
          </label>
          <textarea id="na-list" rows={6} className={inputCls + ' font-mono'} value={s.list} onChange={e => set({ list: e.target.value })} placeholder={'/services/\n/contact\n/blog/my-article'} />
          <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
            <span className={n > maxList ? 'text-rose-700 font-semibold' : ''}>
              {fmtN(n)} of max {fmtN(maxList)}
            </span>
            <label className="inline-flex items-center gap-1 font-semibold text-[#101ec5] cursor-pointer hover:underline focus-within:underline">
              <Upload className="w-3.5 h-3.5" /> Load a TXT or CSV file
              <input type="file" accept=".txt,.csv,text/plain,text/csv" className="sr-only" onChange={e => readFile(e.target.files?.[0])} />
            </label>
          </div>
        </div>
      )}
      <div className="space-y-1.5">
        <label htmlFor="na-label" className="block text-xs font-semibold text-slate-800">
          Report name <span className="font-normal text-slate-500">(optional)</span>
        </label>
        <input id="na-label" className={inputCls} maxLength={80} value={s.label} onChange={e => set({ label: e.target.value })} placeholder="For example: Before the relaunch" />
      </div>
    </>
  );
};

/** Audit a known website again: choose what to check. */
export const AuditAgainDialog: React.FC<{
  domain: string;
  mode?: AuditMode;
  maxList?: number;
  maxPages?: number;
  onClose: () => void;
  /** Resolves to an error message, or null when the audit started. */
  onStart: (o: AuditStartOptions) => Promise<string | null>;
}> = ({ domain, mode, maxList = 2000, maxPages, onClose, onStart }) => {
  const [scope, setScope] = useState(() => emptyScope(mode));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const p = scopeProblem(scope, maxList);
    if (p) return setError(p);
    setBusy(true);
    setError(null);
    const msg = await onStart(scopeOptions(scope));
    setBusy(false);
    if (msg) setError(msg);
    else onClose();
  };
  return (
    <Modal onClose={onClose} labelledBy="audit-again-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl" bodyClassName="p-0">
      <form onSubmit={submit} noValidate>
        <div className="px-5 sm:px-6 pt-5 pr-14">
          <h2 id="audit-again-title" className="font-heading text-lg font-bold text-slate-900 break-words">
            Audit {domain}
          </h2>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">The result is saved as a new report. Older reports stay, so you can compare them.</p>
        </div>
        <div className="px-5 sm:px-6 py-5 space-y-4">
          <ScopeFields value={scope} onChange={setScope} onError={setError} domain={domain} maxList={maxList} maxPages={maxPages} />
          {error && <Note tone="error">{error}</Note>}
        </div>
        <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Start audit
          </button>
        </div>
      </form>
    </Modal>
  );
};
