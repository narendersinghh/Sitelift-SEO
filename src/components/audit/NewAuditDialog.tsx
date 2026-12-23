import React, { useMemo, useState } from 'react';
import { Check, Globe, Loader2, Play } from 'lucide-react';
import type { Website } from '../../types';
import type { AuditStatus } from '../../types/audit';
import Modal from '../ui/Modal';
import { auditApi } from '../../services/auditApi';
import { targetAsWebsite, targetsApi } from '../../services/targetsApi';
import { errorMessage } from '../../services/api';
import { Note, btnGhost, btnPrimary, inputCls } from './ui';
import { ScopeFields, emptyScope, scopeOptions, scopeProblem } from './ScopeFields';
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
  const [scope, setScope] = useState(() => emptyScope());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const project = useMemo(() => (bare(url) ? projects.find(p => bare(p.domain) === bare(url)) : undefined), [url, projects]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bare(url)) return setError('Enter the website address, for example example.com.');
    const p = scopeProblem(scope, MAX_LIST);
    if (p) return setError(p);
    setBusy(true);
    setError(null);
    try {
      const w = project || targetAsWebsite((await targetsApi.create({ url: url.trim() })).target);
      const s = await auditApi.start(w.id, scopeOptions(scope));
      onStarted(w, s);
    } catch (err) {
      setError(errorMessage(err, 'Could not start the audit.'));
      setBusy(false);
    }
  };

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
          <ScopeFields value={scope} onChange={setScope} onError={setError} domain={bare(url) || undefined} maxList={MAX_LIST} />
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
