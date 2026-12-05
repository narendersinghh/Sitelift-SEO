import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, RotateCw, X } from 'lucide-react';
import { storage, SaveStatus } from '../../services/storage';
import { fetchServerCronStatus, getStateLoadedAt, onServerCronStatus, onStateReloaded, ServerCronStatus } from '../../services/automationRunner';

const CHECK_EVERY_MS = 5 * 60 * 1000;

/**
 * Shows when changes are being saved and, more importantly, when a save failed.
 * Also tells the user when the server scheduler synced new data after this page loaded its data.
 */
export const SaveIndicator: React.FC = () => {
  const [state, setState] = useState<{ s: SaveStatus; m?: string }>({ s: 'idle' });
  const [freshData, setFreshData] = useState(false);
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);
  const lastWorkRef = useRef<string | null>(null);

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

  // Fresh-data check: on focus / when the tab becomes visible (at most every 5 minutes), and every 10 minutes while visible.
  useEffect(() => {
    let lastCheck = Date.now();
    // The workspace was loaded just before this mounted (or later, after a reload).
    const mountedAt = Date.now();
    const evaluate = (s: ServerCronStatus | null) => {
      if (!s?.lastWorkAt) return;
      // Compare on the server's clock: convert this page's load time using the server time offset.
      const offset = new Date(s.serverTime).getTime() - Date.now();
      const loadedServerTime = Math.max(getStateLoadedAt(), mountedAt) + offset;
      const workAt = new Date(s.lastWorkAt).getTime();
      if (workAt > loadedServerTime + 1000) {
        lastWorkRef.current = s.lastWorkAt;
        setFreshData(true);
      }
    };
    const check = (force = false) => {
      if (document.visibilityState !== 'visible') return;
      if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      fetchServerCronStatus(60 * 1000).then(evaluate).catch(() => { /* signed out: nothing to show */ });
    };
    const onFocus = () => check();
    const onVisible = () => check();
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(() => check(true), 2 * CHECK_EVERY_MS);
    const offStatus = onServerCronStatus(evaluate);
    const offReload = onStateReloaded(() => setFreshData(false));
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(timer);
      offStatus();
      offReload();
    };
  }, []);

  const showFresh = freshData && dismissedAt !== lastWorkRef.current;
  const showSave = state.s === 'saving' || state.s === 'error';
  if (!showFresh && !showSave) return null;
  const unsaved = storage.hasPendingChanges() || state.s === 'error' || state.s === 'saving';

  return (
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] w-max max-w-[calc(100vw-2rem)] flex flex-col items-center gap-2">
      {showFresh && (
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5 rounded-xl shadow-lg text-xs font-semibold bg-white text-slate-800 border border-slate-200">
          <RefreshCw className="w-3.5 h-3.5 shrink-0 text-[#101ec5]" />
          <span className="min-w-0">
            New data was synced in the background.
            {unsaved && <span className="font-normal text-slate-600"> Wait until your changes are saved, then reload.</span>}
          </span>
          <div className="flex items-center gap-1.5 ml-auto">
            <button
              onClick={() => location.reload()}
              disabled={unsaved}
              className="shrink-0 whitespace-nowrap px-2.5 py-1 rounded-lg bg-[#101ec5] text-white hover:bg-[#0c17a0] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Reload
            </button>
            <button onClick={() => setDismissedAt(lastWorkRef.current)} aria-label="Dismiss" className="shrink-0 p-1 rounded-lg text-slate-500 hover:bg-slate-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      {showSave && (
        <div role="status" aria-live="polite" className={`flex items-center gap-2 px-3.5 py-2 rounded-xl shadow-lg text-xs font-semibold ${state.s === 'error' ? 'bg-rose-600 text-white' : 'bg-slate-900 text-white'}`}>
          {state.s === 'saving' ? <><Loader2 className="w-3.5 h-3.5 animate-spin" />Saving…</> : (
            <>
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="min-w-0">{state.m || 'Some changes could not be saved.'}</span>
              <button onClick={() => storage.retryFailedSaves()} className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/15 hover:bg-white/25"><RotateCw className="w-3 h-3" />Retry</button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
