import { StrictMode, Suspense, lazy, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { storage } from './services/storage';
import { api, setUnauthorizedHandler } from './services/api';
import { LoginView } from './components/LoginView';
import { AuthUser } from './types';
import { installErrorReporter, setReporterAppVersion } from './services/errorReporter';
import { ErrorBoundary } from './components/ui/ErrorBoundary';

// Report uncaught errors, failed API calls and failed saves to Logs → Errors.
installErrorReporter();

// The signed-in app (dashboard, sidebar, sync engines) is a separate chunk: the sign-in page does not wait for it,
// and for a signed-in user it downloads while the workspace data loads.
const loadApp = () => import('./App.tsx');
const App = lazy(loadApp);

type Phase = 'loading' | 'setup' | 'login' | 'ready' | 'error';

function Root() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [error, setError] = useState('');

  const enter = async (user: AuthUser) => {
    storage.setAuthUser(user);
    await Promise.all([storage.load(), storage.loadUsers().catch(() => []), loadApp()]);
    setPhase('ready');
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
