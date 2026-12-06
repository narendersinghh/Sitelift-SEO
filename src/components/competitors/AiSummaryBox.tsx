import React, { useState } from 'react';
import { Sparkles, Trash2 } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { aiModel, aiReady } from './ai';
import { Notice, SourceBadge, Spinner, btnGhost, day } from './ui';

/** A stored AI summary (labelled "AI summary"), with generate / regenerate / remove when allowed. */
export const AiSummaryBox: React.FC<TabProps & { target: string; title: string; generate: () => Promise<{ text: string; basis: string[] }>; disabledReason?: string }> = ({ website, data, setData, target, title, generate, disabledReason }: TabProps & { target: string; title: string; generate: () => Promise<{ text: string; basis: string[] }>; disabledReason?: string }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = data.ai?.[target];
  const ready = aiReady();
  const canGen = data.canRun && ready && !disabledReason;
  const run = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await generate();
      const res = await competitorsApi.saveAi(website.id, { target, text: r.text, basis: r.basis, model: aiModel() });
      setData(d => (d ? { ...d, ai: res.ai } : d));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    try {
      const res = await competitorsApi.saveAi(website.id, { target, text: '' });
      setData(d => (d ? { ...d, ai: res.ai } : d));
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  if (!s && !ready) return <p className="text-[11px] text-slate-500">AI summaries are optional. Set up an AI provider in Settings to write one from this data.</p>;
  return (
    <div className="border border-violet-200 bg-violet-50/40 rounded-xl p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold text-slate-900">{title}</span>
        <SourceBadge tag="ai" />
        {s && <span className="text-[10px] text-slate-500">{day(s.generatedAt)}{s.model ? ` · ${s.model}` : ''}</span>}
        <div className="flex gap-1.5 sm:ml-auto">
          {canGen && <button type="button" className={btnGhost} disabled={busy} onClick={run}><Sparkles className="w-3.5 h-3.5" />{s ? 'Rewrite' : 'Write summary'}</button>}
          {s && data.canRun && <button type="button" className={btnGhost} onClick={remove} aria-label="Remove AI summary"><Trash2 className="w-3.5 h-3.5" /></button>}
        </div>
      </div>
      {busy && <div className="mt-2"><Spinner label="Writing from the data on this screen..." /></div>}
      {s && !busy && <p className="text-xs text-slate-700 mt-2 whitespace-pre-line leading-relaxed">{s.text}</p>}
      {s && s.basis.length > 0 && <p className="text-[10px] text-slate-500 mt-1.5">Based only on: {s.basis.join(', ')}. Check it before you use it.</p>}
      {!s && !busy && <p className="text-[11px] text-slate-500 mt-1">{disabledReason || 'Written by the AI from the retrieved data only (no outside facts).'}</p>}
      {err && <Notice tone="error" className="mt-2">{err}</Notice>}
    </div>
  );
};
