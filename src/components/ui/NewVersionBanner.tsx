import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

/** The main script this tab is running, e.g. ./assets/index-AbC123.js. */
const runningScript = (): string => (document.querySelector('script[type="module"][src*="assets/index-"]') as HTMLScriptElement | null)?.getAttribute('src') || '';

/**
 * Shows a banner when a newer build was installed (App Updates) than the one this tab loaded.
 * A tab left open keeps running the old code until it reloads, so fixes would not show.
 * Checks when the tab comes back into view, at most every 5 minutes, with one small request for index.html.
 */
export const NewVersionBanner: React.FC = () => {
  const [stale, setStale] = useState(false);
  useEffect(() => {
    const mine = runningScript();
    if (!mine) return; // dev server
    let last = Date.now();
    let stop = false;
    const check = async () => {
      if (stop || document.visibilityState !== 'visible' || Date.now() - last < 300000) return;
      last = Date.now();
      try {
        const r = await fetch(`./?v=${last}`, { cache: 'no-store', credentials: 'same-origin' });
        if (!r.ok) return;
        const m = (await r.text()).match(/<script[^>]+src="([^"]*assets\/index-[^"]+\.js)"/);
        if (m && m[1] !== mine && !stop) setStale(true);
      } catch {
        /* offline: try again later */
      }
    };
    const t = window.setInterval(check, 60000);
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    return () => {
      stop = true;
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
  }, []);
  if (!stale) return null;
  return (
    <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-3 max-w-[calc(100vw-2rem)] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm shadow-lg">
      <span className="min-w-0">A newer version of Sitelift is installed. Reload to use it.</span>
      <button type="button" onClick={() => window.location.reload()} className="inline-flex items-center gap-1.5 shrink-0 px-3 py-1 rounded-lg bg-[#f5d708] text-slate-900 text-xs font-bold">
        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
        Reload
      </button>
    </div>
  );
};
