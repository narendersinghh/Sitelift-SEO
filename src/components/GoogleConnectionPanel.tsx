import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Check, ExternalLink, Upload, KeyRound, LogIn, ShieldCheck, AlertCircle, Loader2, RefreshCw, Trash2, ChevronDown, Search } from 'lucide-react';
import { OAuthHealthNote } from './ui/OAuthHealthNote';
import { googleApi, GoogleStatus, GoogleApiError, GooglePropertiesResult, startGoogleOAuthPopup } from '../services/google';
import { isFullAdmin } from '../services/permissions';
import { dateText } from '../utils/dates';

export const CopyButton: React.FC<{ value: string; label?: string; className?: string }> = ({ value, label = 'Copy', className = '' }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(value).catch(() => {});
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${copied ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'} ${className}`}
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  );
};

export const ErrorNote: React.FC<{ error: GoogleApiError | string | null | undefined; className?: string }> = ({ error, className = '' }) => {
  if (!error) return null;
  const e = typeof error === 'string' ? { message: error } : error;
  return (
    <div role="alert" className={`p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs leading-relaxed flex gap-2 ${className}`}>
      <AlertCircle className="w-4 h-4 shrink-0 mt-px text-rose-600" />
      <div className="space-y-1.5 min-w-0">
        <p className="break-words">{e.message}</p>
        {e.actionUrl && (
          <a href={e.actionUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-rose-900 underline">
            Fix it in Google Cloud <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
};

const Step: React.FC<{ n: number; title: string; done?: boolean; children: React.ReactNode }> = ({ n, title, done, children }) => (
  <li className="flex gap-3">
    <span className={`w-7 h-7 shrink-0 rounded-full flex items-center justify-center text-xs font-bold ${done ? 'bg-emerald-500 text-white' : 'bg-blue-600 text-white'}`}>
      {done ? <Check className="w-4 h-4" /> : n}
    </span>
    <div className="flex-1 min-w-0 pb-1">
      <h4 className="text-sm font-bold text-slate-900 leading-7">{title}</h4>
      <div className="text-xs text-slate-600 leading-relaxed space-y-2">{children}</div>
    </div>
  </li>
);

const LinkBtn: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
  <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-800 text-xs font-semibold hover:border-blue-400 hover:text-blue-700 transition-colors">
    {children}
    <ExternalLink className="w-3 h-3" />
  </a>
);

const apiLinks = (project?: string) => {
  const q = project ? `?project=${encodeURIComponent(project)}` : '';
  return [
    { name: 'Search Console API', href: `https://console.cloud.google.com/apis/library/searchconsole.googleapis.com${q}` },
    { name: 'Analytics Data API', href: `https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com${q}` },
    { name: 'Analytics Admin API', href: `https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com${q}` }
  ];
};

/** Lists what the connected identity can see — proves the setup works end-to-end. */
const AccessCheck: React.FC<{ identity: string }> = ({ identity }) => {
  const [loading, setLoading] = useState(false);
  const [res, setRes] = useState<GooglePropertiesResult | null>(null);
  const [err, setErr] = useState('');
  const run = async () => {
    setLoading(true);
    setErr('');
    try {
      setRes(await googleApi.properties(''));
    } catch (e: any) {
      setErr(e?.message || 'Check failed.');
    }
    setLoading(false);
  };
  const gscCount = res?.gsc.sites?.length ?? 0;
  const gaCount = res?.ga4.properties?.length ?? 0;
  return (
    <div className="space-y-2.5">
      <button type="button" onClick={run} disabled={loading} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-semibold disabled:opacity-60">
        {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
        {loading ? 'Checking access…' : 'Check what Sitelift can access'}
      </button>
      <ErrorNote error={err} />
      {res && (
        <div className="grid sm:grid-cols-2 gap-2.5">
          {[
            { label: 'Search Console properties', count: gscCount, error: res.gsc.error, items: (res.gsc.sites || []).map(s => s.siteUrl) },
            { label: 'GA4 properties', count: gaCount, error: res.ga4.error, items: (res.ga4.properties || []).map(p => `${p.displayName} (${p.propertyId})`) }
          ].map(b => (
            <div key={b.label} className={`p-3 rounded-xl border text-xs ${b.error ? 'border-rose-200 bg-rose-50/40' : b.count ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/60'}`}>
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                {b.error ? <AlertCircle className="w-3.5 h-3.5 text-rose-600" /> : b.count ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : <AlertCircle className="w-3.5 h-3.5 text-amber-600" />}
                {b.error ? b.label : `${b.count} ${b.label}`}
              </div>
              {b.error ? (
                <ErrorNote error={b.error} className="mt-2" />
              ) : b.count ? (
                <ul className="mt-1.5 space-y-0.5 text-slate-600 max-h-28 overflow-y-auto">
                  {b.items.map(i => (
                    <li key={i} className="truncate">{i}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-slate-600">Nothing shared yet. Add <strong className="break-all">{identity}</strong> as a user on the property (step above) and check again.</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const GoogleConnectionPanel: React.FC<{ onChange?: () => void }> = ({ onChange }) => {
  const [status, setStatus] = useState<GoogleStatus | null>(googleApi.cachedStatus());
  const [tab, setTab] = useState<'service_account' | 'oauth'>(googleApi.cachedStatus()?.mode || 'service_account');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  // Workspace Google credentials and the auth mode are for full administrators only (the API enforces the same).
  const admin = isFullAdmin();

  useEffect(() => {
    googleApi
      .status(true)
      .then(s => {
        setStatus(s);
        setTab(s.mode);
        setClientId(s.oauth.clientId);
      })
      .catch(e => setError(e?.message || 'Could not load Google connection status.'));
  }, []);

  const update = (s: GoogleStatus, msg = '') => {
    setStatus(s);
    setNotice(msg);
    setError('');
    onChange?.();
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message || 'Something went wrong.');
    }
    setBusy(false);
  };

  const uploadKey = (text: string) =>
    run(async () => {
      const s = await googleApi.saveServiceAccount(text);
      setPasted('');
      setPasteOpen(false);
      setReplacing(false);
      update(s, `Service account connected: ${s.serviceAccount?.email}. Now finish steps 3 and 4 below.`);
    });

  const onFile = (f: File | undefined | null) => {
    if (!f) return;
    if (f.size > 100_000) return setError('That file is too large to be a service account key.');
    f.text().then(uploadKey);
  };

  const switchMode = (m: 'service_account' | 'oauth') => {
    setTab(m);
    setError('');
    setNotice('');
    const ready = m === 'service_account' ? !!status?.serviceAccount : !!status?.oauth.connected;
    if (admin && status && status.mode !== m && ready) run(async () => update(await googleApi.setMode(m), `Sitelift now uses ${m === 'oauth' ? 'your Google sign-in' : 'the service account'} for all websites.`));
  };

  const sa = status?.serviceAccount;
  const o = status?.oauth;
  const activeIdentity = status?.identity || '';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
      <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <svg viewBox="0 0 48 48" className="w-5 h-5" aria-hidden="true">
              <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
              <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
              <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
              <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
            </svg>
            Google connection (GA4 & Search Console)
          </h2>
          <p className="text-xs text-slate-500 mt-1">One connection for all your websites. Credentials are stored on your server only and never shown in the browser.</p>
          {!admin && <p className="text-[12px] text-slate-500 mt-1">View only: only an administrator can change the workspace Google connection.</p>}
        </div>
        {status && (
          <span className={`whitespace-nowrap shrink-0 self-start inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${status.connected ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-amber-50 text-amber-800 border border-amber-200'}`}>
            <span className={`w-2 h-2 rounded-full ${status.connected ? 'bg-emerald-500' : 'bg-amber-500'}`} />
            {status.connected ? `Connected · ${activeIdentity}` : 'Not connected'}
          </span>
        )}
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        <div role="tablist" aria-label="Connection method" className="grid sm:grid-cols-2 gap-3">
          {[
            { id: 'service_account' as const, icon: KeyRound, title: 'Service account', badge: '', desc: 'Upload one key file. Never expires, works for every client site you share with it.' },
            { id: 'oauth' as const, icon: LogIn, title: 'Sign in with Google', badge: '', desc: 'Use your own Google login. Needs an OAuth client in Google Cloud.' }
          ].map(m => (
            <button
              key={m.id}
              role="tab"
              aria-selected={tab === m.id}
              type="button"
              onClick={() => switchMode(m.id)}
              className={`text-left p-4 rounded-xl border-2 transition-all ${tab === m.id ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:border-slate-300'}`}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm font-bold text-slate-900">
                <span className="inline-flex items-center gap-2 min-w-0">
                  <m.icon className={`w-4 h-4 shrink-0 ${tab === m.id ? 'text-blue-600' : 'text-slate-500'}`} />
                  {m.title}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  {m.badge && <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-accent text-black font-bold">{m.badge}</span>}
                  {status?.mode === m.id && status.connected && <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[11px] uppercase tracking-wide px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">In use</span>}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">{m.desc}</p>
            </button>
          ))}
        </div>

        <details open={!status?.connected} className="group rounded-xl border border-slate-200 bg-slate-50/60">
          <summary className="cursor-pointer select-none px-4 py-2.5 text-xs font-bold text-slate-700 flex items-center gap-2">
            <span className="text-[#101ec5] group-open:rotate-90 transition-transform">▸</span>
            How the two methods differ: please check before you choose
          </summary>
          <div className="px-4 pb-4 overflow-x-auto">
            <table className="w-full text-xs text-left border-separate border-spacing-0">
              <thead>
                <tr className="text-slate-500">
                  <th className="py-2 pr-3 font-semibold w-[26%]"></th>
                  <th className="py-2 pr-3 font-bold text-slate-900">Service account</th>
                  <th className="py-2 font-bold text-slate-900">Sign in with Google (OAuth)</th>
                </tr>
              </thead>
              <tbody className="text-slate-700 align-top">
                {[
                  ['What it is', 'A separate "robot" Google account that Sitelift owns, with a key file.', 'You sign in with your own Google account and Sitelift reads as you.'],
                  ['Which sites it sees', 'Only the sites where you add the robot\'s email as a user.', 'Every Search Console and GA4 property your Google account can already open.'],
                  ['Work per client site', 'Add one email to the site in Search Console and in GA4 (about a minute).', 'None, if your account already has access.'],
                  ['Does it stop working?', 'Never expires.', 'Stops every 7 days while your Google Cloud app is in "Testing". Never expires once the app is "In production" or "Internal".'],
                  ['If a person leaves', 'Keeps working. It is not tied to anyone.', 'Stops if that person\'s Google account is removed or their access is taken away.']
                ].map(([k, a, b]) => (
                  <tr key={k}>
                    <td className="py-2 pr-3 font-semibold text-slate-900 border-t border-slate-200">{k}</td>
                    <td className="py-2 pr-3 border-t border-slate-200">{a}</td>
                    <td className="py-2 border-t border-slate-200">{b}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-[12px] text-slate-500 mt-2">Both read the same data (read-only) and both work with the nightly scheduler.</p>
          </div>
        </details>

        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            {notice}
          </div>
        )}
        <ErrorNote error={error} />

        {!status && !error && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading connection status…
          </div>
        )}

        {status && tab === 'service_account' && (
          <ol className="space-y-5">
            <Step n={1} title="Create a service account key in Google Cloud" done={!!sa}>
              <p>
                Open Google Cloud (create a project first if you have none), create a service account named <em>sitelift</em> (no roles needed), then open it → <strong>Keys</strong> → <strong>Add key</strong> → <strong>Create new key</strong> → <strong>JSON</strong>. A .json file downloads.
              </p>
              <div className="flex flex-wrap gap-2">
                <LinkBtn href="https://console.cloud.google.com/projectcreate">New project</LinkBtn>
                <LinkBtn href="https://console.cloud.google.com/iam-admin/serviceaccounts/create">Create service account</LinkBtn>
              </div>
            </Step>

            <Step n={2} title="Upload the key file" done={!!sa && !replacing}>
              {sa && !replacing ? (
                <div className="p-3.5 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-2">
                  <div className="text-[12px] font-semibold text-emerald-800 uppercase tracking-wide">Connected service account</div>
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="text-xs sm:text-sm font-semibold text-slate-900 break-all bg-white border border-emerald-200 rounded-lg px-2.5 py-1.5">{sa.email}</code>
                    <CopyButton value={sa.email} label="Copy email" />
                  </div>
                  <div className="text-[12px] text-slate-500">Project: {sa.projectId || 'n/a'} {sa.savedAt ? `· added ${dateText(sa.savedAt)}` : ''}</div>
                  {admin && (
                  <div className="flex gap-2 pt-1">
                    <button type="button" onClick={() => setReplacing(true)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-blue-700">
                      <RefreshCw className="w-3.5 h-3.5" /> Replace key
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => window.confirm('Remove this service account from Sitelift? Data syncs will stop until you connect again.') && run(async () => update(await googleApi.removeServiceAccount(), 'Service account removed.'))}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 hover:text-rose-700 ml-3"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  </div>
                  )}
                </div>
              ) : !admin ? (
                <p>No service account key has been uploaded yet.</p>
              ) : (
                <>
                  <div
                    onDragOver={e => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={e => {
                      e.preventDefault();
                      setDragOver(false);
                      onFile(e.dataTransfer.files?.[0]);
                    }}
                    onClick={() => fileRef.current?.click()}
                    onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
                    role="button"
                    tabIndex={0}
                    className={`cursor-pointer border-2 border-dashed rounded-xl p-6 text-center transition-colors ${dragOver ? 'border-blue-500 bg-blue-50' : 'border-slate-300 hover:border-blue-400 bg-slate-50/60'}`}
                  >
                    {busy ? <Loader2 className="w-6 h-6 mx-auto text-blue-600 animate-spin" /> : <Upload className="w-6 h-6 mx-auto text-blue-600" />}
                    <p className="mt-2 text-sm font-semibold text-slate-800">{busy ? 'Verifying with Google…' : 'Drop the .json key here or click to choose'}</p>
                    <p className="text-[12px] text-slate-500 mt-1">We check the key with Google before saving it.</p>
                    <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={e => {
                      onFile(e.target.files?.[0]);
                      e.target.value = '';
                    }} />
                  </div>
                  <button type="button" onClick={() => setPasteOpen(!pasteOpen)} className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700">
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform ${pasteOpen ? 'rotate-180' : ''}`} /> Or paste the JSON instead
                  </button>
                  {pasteOpen && (
                    <div className="space-y-2">
                      <textarea value={pasted} onChange={e => setPasted(e.target.value)} rows={5} placeholder='{"type": "service_account", "project_id": "…", …}' className="w-full p-3 font-mono text-[12px] bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500" />
                      <button type="button" disabled={busy || !pasted.trim()} onClick={() => uploadKey(pasted)} className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">
                        Verify & save key
                      </button>
                    </div>
                  )}
                  {replacing && (
                    <button type="button" onClick={() => setReplacing(false)} className="text-xs text-slate-500 underline ml-3">
                      Cancel
                    </button>
                  )}
                </>
              )}
            </Step>

            <Step n={3} title="Enable the three Google APIs (one click each)">
              <p>On each page click <strong>Enable</strong>. {sa ? 'The links open your key’s project automatically.' : ''}</p>
              <div className="flex flex-wrap gap-2">
                {apiLinks(sa?.projectId).map(l => (
                  <LinkBtn key={l.name} href={l.href}>{l.name}</LinkBtn>
                ))}
              </div>
            </Step>

            <Step n={4} title="Give the service account access to your properties">
              <div className="grid lg:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="font-bold text-slate-900">Search Console</div>
                  <p>Settings → <strong>Users and permissions</strong> → <strong>Add user</strong> → paste the email → permission <strong>Restricted</strong> (read-only) → Add.</p>
                  <LinkBtn href="https://search.google.com/search-console/users">Open Search Console users</LinkBtn>
                </div>
                <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 space-y-1.5">
                  <div className="font-bold text-slate-900">Google Analytics 4</div>
                  <p>Admin → <strong>Property access management</strong> → <strong>+</strong> → Add users → paste the email → role <strong>Viewer</strong> → Add.</p>
                  <LinkBtn href="https://analytics.google.com/analytics/web/#/admin">Open GA4 Admin</LinkBtn>
                </div>
              </div>
              {sa && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span>Email to add:</span>
                  <code className="font-semibold text-slate-900 break-all">{sa.email}</code>
                  <CopyButton value={sa.email} />
                </div>
              )}
              <p className="text-[12px] text-slate-500">Tip: in Search Console a Domain property (sc-domain:example.com) gives the most complete data.</p>
            </Step>

            <Step n={5} title="Confirm access, then pick properties per website">
              {sa ? <AccessCheck identity={sa.email} /> : <p>Upload your key first.</p>}
              <p>Then open <strong>Google Connections</strong> in the sidebar for each website. Sitelift lists your properties and pre-selects the matching ones.</p>
            </Step>
          </ol>
        )}

        {status && tab === 'oauth' && o && (
          <ol className="space-y-5">
            <Step n={1} title="Create an OAuth client in Google Cloud" done={o.hasClientSecret && !!o.clientId}>
              <p>
                Configure the <strong>OAuth consent screen</strong> (with a Google Workspace account choose <strong>Internal</strong>; otherwise <strong>External</strong> and then <strong>Publish app</strong> under Audience, because in "Testing" Google signs you out every 7 days), then create credentials → <strong>OAuth client ID</strong> → type <strong>Web application</strong>, and add this <strong>Authorized redirect URI</strong>:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="text-xs bg-slate-100 border border-slate-200 rounded-lg px-2.5 py-1.5 break-all text-slate-900">{o.redirectUri}</code>
                <CopyButton value={o.redirectUri} />
              </div>
              <div className="flex flex-wrap gap-2">
                <LinkBtn href="https://console.cloud.google.com/auth/branding">Consent screen</LinkBtn>
                <LinkBtn href="https://console.cloud.google.com/apis/credentials/oauthclient">Create OAuth client</LinkBtn>
              </div>
            </Step>
            <Step n={2} title="Enable the three Google APIs">
              <div className="flex flex-wrap gap-2">
                {apiLinks().map(l => (
                  <LinkBtn key={l.name} href={l.href}>{l.name}</LinkBtn>
                ))}
              </div>
            </Step>
            <Step n={3} title="Paste your Client ID and Secret" done={o.hasClientSecret && !!o.clientId}>
              <form
                className="grid sm:grid-cols-2 gap-2.5"
                onSubmit={e => {
                  e.preventDefault();
                  if (!admin) return;
                  run(async () => {
                    const saved = await googleApi.saveOAuthClient(clientId, clientSecret);
                    // Only clear the secret once the server accepted it, so a failed save can be retried.
                    setClientSecret('');
                    update(saved, 'OAuth client saved. Now click "Sign in with Google".');
                  });
                }}
              >
                <label className="text-[12px] font-semibold text-slate-700">
                  Client ID
                  <input value={clientId} onChange={e => setClientId(e.target.value)} disabled={!admin} placeholder="123-abc.apps.googleusercontent.com" className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500 font-mono" />
                </label>
                <label className="text-[12px] font-semibold text-slate-700">
                  Client secret
                  <input type="password" value={clientSecret} onChange={e => setClientSecret(e.target.value)} disabled={!admin} placeholder={o.hasClientSecret ? '•••••••• (saved, leave blank to keep)' : 'GOCSPX-…'} className="mt-1 w-full px-3 py-2 text-xs bg-slate-50 border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500 font-mono" />
                </label>
                {admin && (
                <div>
                  <button type="submit" disabled={busy || !clientId.trim()} className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">
                    Save client
                  </button>
                </div>
                )}
              </form>
            </Step>
            <Step n={4} title="Sign in with the Google account that owns your properties" done={o.connected}>
              {o.connected ? (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 font-semibold">
                    <ShieldCheck className="w-4 h-4" /> Signed in as {o.email || 'Google account'}
                  </span>
                  <OAuthHealthNote health={o} className="basis-full" />
                  {admin && (
                  <button type="button" disabled={busy} onClick={() => run(async () => update(await googleApi.disconnectOAuth(), 'Signed out of Google.'))} className="text-xs font-semibold text-rose-600">
                    Disconnect
                  </button>
                  )}
                </div>
              ) : !admin ? (
                <p>No Google account is signed in yet.</p>
              ) : null}
              {admin && (
              <button
                type="button"
                disabled={busy || !o.hasClientSecret || !o.clientId}
                onClick={() =>
                  run(async () => {
                    const r = await startGoogleOAuthPopup();
                    const s = await googleApi.status(true);
                    if (r.ok) update(s, r.message || 'Google account connected.');
                    else {
                      setStatus(s);
                      if (r.message) setError(r.message);
                    }
                  })
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-sm font-semibold text-slate-800 disabled:opacity-50"
              >
                <LogIn className="w-4 h-4 text-blue-600" />
                {o.connected ? 'Sign in again / switch account' : 'Sign in with Google'}
              </button>
              )}
            </Step>
            {o.connected && (
              <Step n={5} title="Confirm access">
                <AccessCheck identity={o.email} />
              </Step>
            )}
          </ol>
        )}
      </div>
    </div>
  );
};
