import React, { useMemo, useState } from 'react';
import { Check, FileStack, Globe, ListPlus, Loader2, Play, Upload } from 'lucide-react';
import type { Website } from '../../types';
import type { AuditStatus } from '../../types/audit';
import Modal from '../ui/Modal';
import { auditApi } from '../../services/auditApi';
import { targetAsWebsite, targetsApi } from '../../services/targetsApi';
import { errorMessage } from '../../services/api';
import { Note, btnGhost, btnPrimary, fmtN, inputCls } from './ui';
import { Spot } from './ArtImage';

const MAX_LIST = 2000;
const bare = (v: string) => v.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];

/** Start an audit of a new website, or of one of the projects. */
export const NewAuditDialog: React.FC<{
  projects: Website[];
  onClose: () => void;
  /** The audit is running: open this website. */
  onStarted: (w: Website, s: AuditStatus) => void;
}> = ({ projects, onClose, onStarted }) => {
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<'site' | 'list'>('site');
  const [list, setList] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lines = list.split('\n').filter(l => l.trim()).length;
  const project = useMemo(() => (bare(url) ? projects.find(p => bare(p.domain) === bare(url)) : undefined), [url, projects]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bare(url)) return setError('Enter the website address, for example example.com.');
    if (mode === 'list' && !lines) return setError('Add at least one URL to check.');
    setBusy(true);
    setError(null);
    try {
      const w = project || targetAsWebsite((await targetsApi.create({ url: url.trim() })).target);
      const s = await auditApi.start(w.id, { ...(label.trim() ? { label: label.trim() } : {}), ...(mode === 'list' ? { list } : {}) });
      onStarted(w, s);
    } catch (err) {
      setError(errorMessage(err, 'Could not start the audit.'));
      setBusy(false);
    }
  };
  const readFile = async (f?: File) => {
    if (!f) return;
    if (f.size > 1000000) return setError('This file is larger than 1 MB. Use a file with one URL per line.');
    setList(await f.text());
  };
  const choice = (m: 'site' | 'list', Icon: React.FC<{ className?: string }>, title: string, text: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={mode === m}
      onClick={() => (setMode(m), setError(null))}
      className={`text-left rounded-xl border p-3 flex items-start gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] ${mode === m ? 'border-[#101ec5] bg-[#101ec5]/5' : 'border-slate-200 hover:bg-slate-50'}`}
    >
      <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${mode === m ? 'text-[#101ec5]' : 'text-slate-400'}`} />
      <span className="min-w-0">
        <span className="block text-xs font-semibold text-slate-900">{title}</span>
        <span className="block text-[12px] text-slate-500 leading-snug mt-0.5">{text}</span>
      </span>
    </button>
  );

  return (
    <Modal onClose={onClose} labelledBy="new-audit-title" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl" bodyClassName="p-0">
      <form onSubmit={submit} noValidate>
        <div className="bg-[#101ec5]/[0.06] px-5 sm:px-6 pt-5 pb-4 flex items-center gap-4 rounded-t-2xl">
          <Spot name="look" className="w-24 sm:w-28 shrink-0" />
          <div className="min-w-0 pr-8">
            <h2 id="new-audit-title" className="font-heading text-lg font-bold text-slate-900">
              New website audit
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">Enter any public website. The report is saved in your list when the audit finishes.</p>
          </div>
        </div>
        <div className="px-5 sm:px-6 py-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="na-url" className="block text-xs font-semibold text-slate-800">
              Website address
            </label>
            <div className="relative">
              <Globe className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input id="na-url" data-autofocus type="url" inputMode="url" autoComplete="off" spellCheck={false} className={inputCls + ' !pl-9 !py-2.5 !text-sm'} placeholder="example.com" value={url} onChange={e => (setUrl(e.target.value), setError(null))} />
            </div>
            {project && (
              <p className="text-[12px] text-emerald-700 flex items-start gap-1.5">
                <Check className="w-3.5 h-3.5 mt-0.5 shrink-0" /> This is your project {project.name}, so its Search Console data is used when it is connected.
              </p>
            )}
          </div>
          {projects.length > 0 && (
            <div>
              <div className="text-[12px] text-slate-500 mb-1.5">Or pick one of your projects</div>
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {projects.map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => (setUrl(p.domain), setError(null))}
                    aria-pressed={project?.id === p.id}
                    className={`max-w-full truncate rounded-full border px-3 py-1.5 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] ${project?.id === p.id ? 'border-[#101ec5] bg-[#101ec5] text-white' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-2" role="radiogroup" aria-label="What to check">
            {choice('site', FileStack, 'Whole website', 'Finds and checks all pages by itself.')}
            {choice('list', ListPlus, 'Only a list of URLs', 'Checks just the pages you paste.')}
          </div>
          {mode === 'list' && (
            <div className="space-y-1.5">
              <label htmlFor="na-list" className="block text-xs font-semibold text-slate-800">
                URLs or paths, one per line
              </label>
              <textarea id="na-list" rows={6} className={inputCls + ' font-mono'} value={list} onChange={e => setList(e.target.value)} placeholder={'/services/\n/contact\n/blog/my-article'} />
              <div className="flex items-center justify-between gap-2 text-[12px] text-slate-500">
                <span className={lines > MAX_LIST ? 'text-rose-700 font-semibold' : ''}>
                  {fmtN(lines)} of max {fmtN(MAX_LIST)}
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
            <input id="na-label" className={inputCls} maxLength={80} value={label} onChange={e => setLabel(e.target.value)} placeholder="For example: Before the relaunch" />
          </div>
          {error && <Note tone="error">{error}</Note>}
        </div>
        <div className="px-5 sm:px-6 py-4 border-t border-slate-100 flex justify-end gap-2">
          <button type="button" className={btnGhost} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className={btnPrimary} disabled={busy || lines > MAX_LIST * 2}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Start audit
          </button>
        </div>
      </form>
    </Modal>
  );
};
