import React, { useRef, useState } from 'react';
import { OAuthHealthNote } from './ui/OAuthHealthNote';
import { CheckCircle2, Loader2, KeyRound, LogIn, Settings as SettingsIcon, Upload, Undo2, Users } from 'lucide-react';
import { Website } from '../types';
import { googleApi, GoogleStatus, startGoogleOAuthPopup } from '../services/google';
import { CopyButton } from './GoogleConnectionPanel';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can, isFullAdmin } from '../services/permissions';

type Props = {
  website: Website;
  status: GoogleStatus | null;
  statusError: string;
  onChanged: (s: GoogleStatus) => void;
  onNavigateToSettings?: () => void;
};

/**
 * Step 1 of API Connection: which Google account this project uses.
 * Default is the workspace connection (Settings → Google); a project can instead use its own
 * service-account key or its own Google sign-in, e.g. when the client's properties live in another account.
 */
export const ProjectGoogleAccount: React.FC<Props> = ({ website, status, statusError, onChanged, onNavigateToSettings }) => {
  const conn = googleApi.forProject(status, website.id);
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<'key' | 'oauth'>('key');
  const [keyText, setKeyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const oauthReady = !!(status?.oauth.clientId && status.oauth.hasClientSecret);
  const canConnect = can('connections');
  const fullAdmin = isFullAdmin();

  const run = async (fn: () => Promise<GoogleStatus | null>, okText: string) => {
    setBusy(true);
    setMsg(null);
    try {
      const s = await fn();
      if (s) {
        onChanged(s);
        setMsg({ ok: true, text: okText });
        setOpen(false);
        setKeyText('');
      }
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message || 'Something went wrong. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  const saveKey = () => run(() => googleApi.saveProjectKey(website.id, keyText), 'Service account saved for this project. Share your properties with its email, then choose them below.');
  const signIn = () =>
    run(async () => {
      const r = await startGoogleOAuthPopup(googleApi.projectOAuthUrl(website.id));
      if (!r.ok) throw new Error(r.message || 'Sign-in was cancelled.');
      return googleApi.status(true);
    }, 'Google account connected to this project.');
  const useWorkspace = () => {
    if (!window.confirm(`Stop using ${conn.identity} for ${website.domain} and use the workspace Google account instead?`)) return;
    run(() => googleApi.removeProjectConnection(website.id), 'This project now uses the workspace Google account.');
  };
  const onFile = (f?: File) => {
    if (!f) return;
    if (f.size > 20000) {
      setMsg({ ok: false, text: 'That file is too large to be a service account key.' });
      return;
    }
    f.text().then(setKeyText);
  };


  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs">
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold text-white ${conn.connected ? 'bg-emerald-500' : 'bg-blue-600'}`}>
            {conn.connected ? <CheckCircle2 className="w-4 h-4" /> : 1}
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
              Google account
              {status && conn.connected && (
                <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full font-bold ${conn.own ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
                  {conn.own ? 'This project only' : 'Workspace account'}
                </span>
              )}
            </h2>
            {!status && !statusError && <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-1"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking…</p>}
            {statusError && <p className="text-xs text-rose-700 mt-1">{statusError}</p>}
            {status && conn.connected && (
              <div className="text-xs text-slate-600 mt-1 flex flex-wrap items-center gap-2">
                <span>{conn.mode === 'service_account' ? 'Service account' : 'Google sign-in'}:</span>
                <code className="font-semibold text-slate-900 break-all">{conn.identity}</code>
                {conn.mode === 'service_account' && <CopyButton value={conn.identity} label="Copy" />}
                {conn.mode === 'oauth' && <OAuthHealthNote health={conn.health} className="basis-full" />}
              </div>
            )}
            {status && !conn.connected && (
              <p className="text-xs text-slate-600 mt-1">
                {fullAdmin
                  ? 'Connect Google once in Settings for all projects, or give this project its own Google account.'
                  : canConnect
                    ? 'Ask an administrator to connect Google for all projects, or give this project its own Google account.'
                    : 'Google is not connected for this project. Ask an administrator to connect it.'}
              </p>
            )}
          </div>
        </div>
        {status && (canConnect || fullAdmin) && (
          <div className="flex flex-wrap gap-2 shrink-0">
            {conn.own ? (
              canConnect && (
              <button type="button" onClick={useWorkspace} disabled={busy} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                <Undo2 className="w-3.5 h-3.5" /> Use workspace account
              </button>
              )
            ) : (
              fullAdmin && (
              <button type="button" onClick={onNavigateToSettings} className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold ${conn.connected ? 'border border-slate-300 text-slate-700 hover:bg-slate-50' : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
                <SettingsIcon className="w-3.5 h-3.5" /> {conn.connected ? 'Manage workspace account' : 'Connect Google for all projects'}
              </button>
              )
            )}
            {canConnect && (
            <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <Users className="w-3.5 h-3.5" /> {conn.own ? 'Change account' : 'Use a different account'}
            </button>
            )}
          </div>
        )}
      </div>

      {msg && <p role="status" className={`mt-3 text-xs rounded-lg px-3 py-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-rose-50 text-rose-800 border border-rose-200'}`}>{msg.text}</p>}

      {open && canConnect && (
        <div className="mt-4 border border-slate-200 rounded-xl bg-slate-50/60 p-4 space-y-3">
          <p className="text-xs text-slate-600">
            Use this when {website.domain}'s Analytics and Search Console are in a different Google account (for example the client's own). Only this project uses it; other projects keep the workspace account.
          </p>
          <CapsuleTabs
            ariaLabel="How to connect this project"
            value={method}
            onChange={setMethod}
            tabs={[
              { id: 'key', label: 'Service account key', icon: KeyRound },
              { id: 'oauth', label: 'Sign in with Google', icon: LogIn }
            ]}
          />
          {method === 'key' ? (
            <div className="space-y-2">
              <ol className="text-xs text-slate-600 list-decimal pl-4 space-y-0.5">
                <li>In Google Cloud → IAM & Admin → Service Accounts, create one and add a JSON key.</li>
                <li>Upload or paste the key here.</li>
                <li>Add the service account email in Search Console (Users and permissions) and in GA4 (Property access, Viewer).</li>
              </ol>
              <div className="flex flex-wrap gap-2">
                <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={e => onFile(e.target.files?.[0])} />
                <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5" /> Choose JSON key file
                </button>
              </div>
              <label htmlFor={`pk-${website.id}`} className="sr-only">Service account JSON key</label>
              <textarea id={`pk-${website.id}`} value={keyText} onChange={e => setKeyText(e.target.value)} rows={4} spellCheck={false} placeholder='…or paste the key: {"type": "service_account", …}' className="w-full font-mono text-[12px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500" />
              <button type="button" onClick={saveKey} disabled={busy || !keyText.trim()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />} Save key for this project
              </button>
            </div>
          ) : oauthReady ? (
            <div className="space-y-2">
              <p className="text-xs text-slate-600">Sign in with the Google account that can see {website.domain} in Analytics and Search Console. Sitelift only asks for read-only access.</p>
              <button type="button" onClick={signIn} disabled={busy} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50">
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />} Sign in with Google
              </button>
            </div>
          ) : (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Google sign-in needs an OAuth client, which an administrator adds once in Settings, Google & Search APIs, "Sign in with Google". After that, any project can sign in with its own account. A service account key works right away.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
