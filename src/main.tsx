import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { storage } from './services/storage';
import { api, setUnauthorizedHandler } from './services/api';
import { LoginView } from './components/LoginView';
import { AuthUser } from './types';
import { installErrorReporter, setReporterAppVersion } from './services/errorReporter';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { getCurrentRoute } from './utils/router';

// Report uncaught errors, failed API calls and failed saves to Logs → Errors.
installErrorReporter();

// The signed-in app (dashboard, sidebar, sync engines) is a separate chunk: the sign-in page does not wait for it,
// and for a signed-in user it downloads while the workspace data loads.
const loadApp = () => import('./App.tsx');
const App = lazy(loadApp);

type Phase = 'loading' | 'setup' | 'login' | 'ready' | 'error';

const mb = (n: number) => (n / 1048576).toFixed(n >= 10485760 ? 0 : 1);
/** No data for this long while downloading the workspace counts as stuck (the first byte may take a while: the server prepares it). */
const STALL_MS = 45000;
const FIRST_BYTE_MS = 120000;

function Root() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');

  /**
   * Download the workspace (settings, projects, keywords…), then the open project's data (metrics, pages, AI and
   * search data). Other projects are downloaded when they are opened. Retries once by itself when a download stalls.
   */
  const loadWorkspace = async () => {
    await withRetry('workspace data', (signal, onProgress) => storage.load({ signal, onProgress }));
    // the project in the link (if any) is the one to open, otherwise the last one used
    const route = getCurrentRoute().siteId;
    if (route && storage.getWebsites().some(w => w.id === route)) storage.setActiveWebsiteId(route);
    const site = storage.getWebsites().find(w => w.id === storage.getActiveWebsiteId());
    if (site) await withRetry(`${site.name} data`, (signal, onProgress) => storage.ensureSite(site.id, { signal, onProgress }));
  };

  const withRetry = async (what: string, run: (signal: AbortSignal, onProgress: (loaded: number, total: number, done: boolean) => void) => Promise<void>) => {
    for (let attempt = 1; ; attempt++) {
      const ctl = new AbortController();
      let last = Date.now();
      let started = false;
      let lastPaint = 0;
      const timer = setInterval(() => {
        if (Date.now() - last > (started ? STALL_MS : FIRST_BYTE_MS)) ctl.abort();
      }, 2000);
      try {
        setProgress(`Downloading ${what}…`);
        await run(ctl.signal, (loaded, total, done) => {
          last = Date.now();
          started = true;
          if (done) return setProgress('Preparing your data…');
          if (last - lastPaint < 250) return;
          lastPaint = last;
          setProgress(`Downloading ${what}: ${mb(loaded)}${total ? ` of ${mb(total)}` : ''} MB${attempt > 1 ? ' (second try)' : ''}`);
        });
        return;
      } catch (e: any) {
        if (!ctl.signal.aborted) throw e;
        if (attempt >= 2) throw new Error(`Downloading ${what} stopped responding twice.`.replace(/^./, c => c.toUpperCase()) + ' Check your connection and try again; if it keeps happening, the workspace data may be too large for this device.');
        setProgress('The download stalled. Trying again…');
      } finally {
        clearInterval(timer);
      }
    }
  };

  const enter = async (user: AuthUser) => {
    storage.setAuthUser(user);
    setProgress('');
    setPhase('loading');
    try {
      await Promise.all([loadWorkspace(), storage.loadUsers().catch(() => []), loadApp()]);
      setPhase('ready');
    } catch (e: any) {
      setError(e?.message || 'Could not load the workspace.');
      setPhase('error');
    }
  };

  const boot = async () => {
    setPhase('loading');
    try {
      const s = await api<{ setupRequired: boolean; user: AuthUser | null; version?: string }>('auth/status', { silent401: true });
      setReporterAppVersion(s.version);
      if (s.setupRequired) setPhase('setup');
      else if (s.user) await enter(s.user);
      else setPhase('login');
    } catch (e: any) {
      setError(e?.message || 'Could not reach the server.');
      setPhase('error');
    }
  };

  useEffect(() => {
    setUnauthorizedHandler(() => setPhase('login'));
    const unload = () => storage.flushOnUnload();
    window.addEventListener('pagehide', unload);
    boot();
    return () => window.removeEventListener('pagehide', unload);
  }, []);

  const loading = (
    <div className="min-h-screen flex items-center justify-center bg-[#f4f6fb]">
      <div className="flex flex-col items-center gap-3 text-slate-500 text-sm">
        <div className="w-9 h-9 border-[3px] border-blue-600 border-t-transparent rounded-full animate-spin" />
        <span>Loading your workspace…</span>
        {progress && <span className="text-xs text-slate-400" data-testid="load-progress">{progress}</span>}
      </div>
    </div>
  );
  if (phase === 'loading') {
    return loading;
  }
  if (phase === 'error') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f4f6fb] p-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-8 max-w-md text-center space-y-3">
          <h1 className="text-lg font-bold text-slate-900">Sitelift is unavailable</h1>
          <p className="text-sm text-slate-600">{error}</p>
          <button onClick={boot} className="px-4 py-2 bg-blue-600 text-white rounded-xl text-sm font-semibold">Try again</button>
        </div>
      </div>
    );
  }
  if (phase === 'setup' || phase === 'login') {
    return <LoginView mode={phase} onLoginSuccess={user => enter(user)} />;
  }
  return (
    <Suspense fallback={loading}>
      <App
        onLogout={async () => {
          await storage.logout();
          setPhase('login');
        }}
      />
    </Suspense>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary variant="page" label="Sitelift">
      <Root />
    </ErrorBoundary>
  </StrictMode>
);
