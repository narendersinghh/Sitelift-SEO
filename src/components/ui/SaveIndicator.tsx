import React, { useEffect, useState } from 'react';
import { AlertCircle, Loader2, RotateCw } from 'lucide-react';
import { storage, SaveStatus } from '../../services/storage';

/** Shows when changes are being saved and, more importantly, when a save failed. */
export const SaveIndicator: React.FC = () => {
  const [state, setState] = useState<{ s: SaveStatus; m?: string }>({ s: 'idle' });
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = storage.onSaveStatus((s, m) => {
      if (t) clearTimeout(t);
      // Only show "Saving…" if it takes a moment, to avoid flicker on every click.
      if (s === 'saving') t = setTimeout(() => setState({ s }), 600);
      else setState({ s, m });
      if (s === 'saved') t = setTimeout(() => setState({ s: 'idle' }), 1500);
    });
    const warn = (e: BeforeUnloadEvent) => {
      if (storage.hasPendingChanges()) e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => { off(); if (t) clearTimeout(t); window.removeEventListener('beforeunload', warn); };
  }, []);
  if (state.s === 'idle' || state.s === 'saved') return null;
  return (
    <div role="status" aria-live="polite" className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] max-w-[calc(100vw-2rem)] flex items-center gap-2 px-3.5 py-2 rounded-xl shadow-lg text-xs font-semibold ${state.s === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white'}`}>
      {state.s === 'saving' ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving…</> : (
        <>
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="min-w-0">{state.m || 'Some changes could not be saved.'}</span>
          <button onClick={() => storage.retryFailedSaves()} className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25"><RotateCw className="w-3 h-3" />Retry</button>
        </>
      )}
    </div>
  );
};
