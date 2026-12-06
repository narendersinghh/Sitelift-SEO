import React, { useEffect, useState } from 'react';
import { Plug, Info, RefreshCw, Save, LogIn, LogOut, ChevronDown, ChevronRight, Copy, Check } from 'lucide-react';
import { can } from '../../services/permissions';
import { errorMessage } from '../../services/api';
import { startGoogleOAuthPopup } from '../../services/google';
import { integrationsApi, IntegrationSettings, IntegrationId, IntegrationState } from '../../services/integrationsApi';

/*
 * Settings > Integrations: optional keyword-data sources shared by Keywords, Keyword research,
 * Competitors and Market. Keys are saved on the server and come back masked. Only the
 * 'settings' permission can edit; everyone else sees the status read-only.
 */

type Drafts = {
  ads: { customerId: string; loginCustomerId: string; apiVersion: string; auth: 'oauth' | 'service_account'; historyMonths: number; clientId: string; clientSecret: string };
  bing: { apiKey: string };
  trendsApi: { endpoint: string };
  stackexchange: { key: string; authStyle: 'auto' | 'header' | 'query' };
};

const draftsFrom = (s: IntegrationSettings): Drafts => ({
  ads: { customerId: s.ads.customerId, loginCustomerId: s.ads.loginCustomerId, apiVersion: s.ads.apiVersion, auth: s.ads.auth, historyMonths: s.ads.historyMonths, clientId: s.ads.clientId, clientSecret: s.ads.clientSecret },
  bing: { apiKey: s.bing.apiKey },
  trendsApi: { endpoint: s.trendsApi.endpoint },
  stackexchange: { key: s.stackexchange.key, authStyle: s.stackexchange.authStyle },
});

const inputCls = 'w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-[#101ec5] disabled:bg-slate-50 disabled:text-slate-500';
const btnPrimary = 'px-3 py-1.5 bg-[#101ec5] hover:bg-[#0d18a0] text-white rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50';
const btnSecondary = 'px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-[#101ec5] border border-blue-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50';

const fmtAt = (at: string | null) => {
  if (!at) return '';
  const d = new Date(at);
  return isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

/** Status pill placed right after the card title. keyless: integrations without a key read "On" until tested. */
const StatusBadge: React.FC<{ state: IntegrationState; at: string | null; keyless?: boolean }> = ({ state, at, keyless }) => {
  const map: Record<IntegrationState, [string, string]> = {
    connected: [at ? 'Connected' : keyless ? 'On' : 'Set up, not tested', at ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-blue-50 text-[#101ec5] border-blue-200'],
    not_set_up: ['Not set up', 'bg-slate-100 text-slate-600 border-slate-200'],
    error: ['Error', 'bg-rose-50 text-rose-700 border-rose-200'],
    off: ['Off', 'bg-slate-100 text-slate-500 border-slate-200'],
  };
  const [text, cls] = map[state];
  return <span className={`whitespace-nowrap shrink-0 px-2 py-0.5 rounded-md border text-[10px] font-bold ${cls}`}>{text}</span>;
};

const Switch: React.FC<{ on: boolean; label: string; disabled?: boolean; onChange: (v: boolean) => void }> = ({ on, label, disabled, onChange }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60 ${on ? 'bg-[#101ec5]' : 'bg-slate-300'}`}>
    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0.5'}`} />
  </button>
);

interface CardProps {
  title: string;
  status: { state: IntegrationState; message: string | null; at: string | null };
  keyless?: boolean;
  adds: React.ReactNode;
  where: React.ReactNode;
  steps?: React.ReactNode[];
  toggle?: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  result?: { ok: boolean; message: string } | null;
  className?: string;
}

const Card: React.FC<CardProps> = ({ title, status, keyless, adds, where, steps, toggle, children, actions, result, className = '' }) => (
  <section className={`bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3 min-w-0 ${className}`}>
    <div className="flex items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <h4 className="font-heading text-sm font-bold text-slate-900">{title}</h4>
          <StatusBadge state={status.state} at={status.at} keyless={keyless} />
        </div>
        <p className="text-xs text-slate-600 mt-1 leading-relaxed">{adds}</p>
        <p className="text-[11px] text-slate-500 mt-1"><span className="font-semibold">Where:</span> {where}</p>
      </div>
      {toggle}
    </div>
    {status.state === 'error' && status.message && !result && (
      <p role="status" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 break-words">{status.message}</p>
    )}
    {status.state === 'connected' && status.message && !result && <p className="text-[11px] text-emerald-700 break-words">Last test{status.at ? ` (${fmtAt(status.at)})` : ''}: {status.message}</p>}
    {steps && steps.length > 0 && (
      <details className="group">
        <summary className="cursor-pointer list-none text-[11px] font-bold text-slate-700 flex items-center gap-1 select-none">
          <ChevronRight className="w-3.5 h-3.5 group-open:hidden" /><ChevronDown className="w-3.5 h-3.5 hidden group-open:block" />Setup steps
        </summary>
        <ol className="mt-2 ml-5 list-decimal space-y-1 text-xs text-slate-600 leading-relaxed">
          {steps.map((s, i) => <li key={i}>{s}</li>)}
        </ol>
      </details>
    )}
    {children}
    {result && <p role="status" className={`text-xs font-semibold break-words ${result.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{result.message}</p>}
    {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
  </section>
);

const Field: React.FC<{ id: string; label: string; hint?: React.ReactNode; children: React.ReactNode }> = ({ id, label, hint, children }) => (
  <div className="min-w-0">
    <label htmlFor={id} className="block text-[11px] font-bold text-slate-600 mb-1">{label}</label>
    {children}
    {hint && <p className="text-[11px] text-slate-500 mt-1">{hint}</p>}
  </div>
);

export const IntegrationsSettings: React.FC = () => {
  const editable = can('settings');
  const [s, setS] = useState<IntegrationSettings | null>(null);
  const [d, setD] = useState<Drafts | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<string>('');
  const [results, setResults] = useState<Record<string, { ok: boolean; message: string } | null>>({});
  const [showClient, setShowClient] = useState(false);
  const [copied, setCopied] = useState(false);

  const apply = (next: IntegrationSettings) => { setS(next); setD(draftsFrom(next)); };

  const load = async () => {
    setLoadError('');
    try {
      const r = await integrationsApi.settings();
      apply(r.settings);
      if (r.settings.ads.clientId) setShowClient(true);
    } catch (e) {
      setLoadError(errorMessage(e, 'Could not load the integration settings.'));
    }
  };
  useEffect(() => { if (editable) load(); }, [editable]);

  if (!editable) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-start gap-3">
        <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
        <p className="text-xs text-slate-600">Only admins can view and change integrations.</p>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="bg-white border border-rose-200 rounded-2xl p-5 shadow-xs space-y-2">
        <p className="text-xs text-rose-700 font-semibold">{loadError}</p>
        <button type="button" onClick={load} className={btnSecondary}><RefreshCw className="w-3.5 h-3.5" />Try again</button>
      </div>
    );
  }
  if (!s || !d) return <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs text-xs text-slate-500">Loading integrations...</div>;

  const setResult = (k: string, v: { ok: boolean; message: string } | null) => setResults(r => ({ ...r, [k]: v }));

  const save = async (key: string, patch: Record<string, Record<string, unknown>>) => {
    setBusy('save:' + key);
    setResult(key, null);
    try {
      const r = await integrationsApi.saveSettings(patch);
      apply(r.settings);
      setResult(key, { ok: true, message: 'Saved.' });
      window.dispatchEvent(new Event('sitelift:integrations'));
    } catch (e) {
      setResult(key, { ok: false, message: errorMessage(e, 'Could not save.') });
    } finally {
      setBusy('');
    }
  };

  const test = async (id: IntegrationId) => {
    setBusy('test:' + id);
    setResult(id, null);
    try {
      const r = await integrationsApi.test(id);
      apply(r.settings);
      setResult(id, { ok: r.success, message: r.message });
    } catch (e) {
      setResult(id, { ok: false, message: errorMessage(e, 'The test could not run.') });
    } finally {
      setBusy('');
    }
  };

  const signIn = async () => {
    setResult('ads', null);
    const r = await startGoogleOAuthPopup(integrationsApi.adsOAuthStartUrl);
    if (r.message) setResult('ads', { ok: r.ok, message: r.message });
    await load();
    window.dispatchEvent(new Event('sitelift:integrations'));
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const r = await integrationsApi.disconnectAds();
      apply(r.settings);
      setResult('ads', { ok: true, message: 'Signed out of Google Ads. The saved token was deleted.' });
      window.dispatchEvent(new Event('sitelift:integrations'));
    } catch (e) {
      setResult('ads', { ok: false, message: errorMessage(e, 'Could not disconnect.') });
    } finally {
      setBusy('');
    }
  };

  const toggle = (group: keyof IntegrationSettings, field: string, v: boolean) => save(group, { [group]: { [field]: v } });

  const setAds = (p: Partial<Drafts['ads']>) => setD({ ...d, ads: { ...d.ads, ...p } });
  const isBusy = (k: string) => busy === k;
  const testBtn = (id: IntegrationId, disabled = false) => (
    <button type="button" onClick={() => test(id)} disabled={!!busy || disabled} className={btnSecondary}>
      <RefreshCw className={`w-3.5 h-3.5 ${isBusy('test:' + id) ? 'animate-spin' : ''}`} />{isBusy('test:' + id) ? 'Testing...' : 'Test'}
    </button>
  );
  const saveBtn = (key: string, patch: Record<string, Record<string, unknown>>) => (
    <button type="button" onClick={() => save(key, patch)} disabled={!!busy} className={btnPrimary}>
      <Save className="w-3.5 h-3.5" />{isBusy('save:' + key) ? 'Saving...' : 'Save'}
    </button>
  );

  const a = s.ads;
  const copyRedirect = async () => {
    try { await navigator.clipboard.writeText(a.redirectUri); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex items-start gap-3">
        <div className="p-2 rounded-xl bg-blue-50 text-[#101ec5] shrink-0"><Plug className="w-5 h-5" /></div>
        <div className="min-w-0">
          <h3 className="font-heading text-sm font-bold text-slate-900">Integrations</h3>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">Optional data sources for keyword research. Search volumes come from Google Ads or, without it, Bing Webmaster. The free sources need no key and can be switched off. Keys are stored on this server only and are shown masked. Each card saves on its own.</p>
        </div>
      </div>

      <section className="space-y-2">
        <h4 className="px-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">Search volume</h4>
        <Card
          title="Google Ads Keyword Planner"
          status={a}
          adds="Average monthly searches with up to 48 months of history, competition and top-of-page bids. Google rounds these numbers. Also powers keyword ideas."
          where="Keywords (Volume column and Get volumes), Keyword research window, Competitors and Market."
          result={results.ads}
          steps={[
            <>You need a Google Ads account. Copy its 10-digit customer ID from the top of Google Ads. If you reach it through a manager account, also copy the manager ID.</>,
            <>In Google Cloud Console, enable the <strong>Google Ads API</strong> on the project that owns the OAuth client or service account you use.</>,
            <>Pick a connection method below, enter the IDs and press Save.</>,
            <>Sign in with Google (sign-in method), or add the service account email as a user in Google Ads under Admin &gt; Access and security (service account method).</>,
            <>Press Test. Errors show Google's own message.</>,
          ]}
          actions={<>
            {saveBtn('ads', { ads: { customerId: d.ads.customerId, loginCustomerId: d.ads.loginCustomerId, apiVersion: d.ads.apiVersion, auth: d.ads.auth, historyMonths: d.ads.historyMonths, ...(showClient ? { clientId: d.ads.clientId, clientSecret: d.ads.clientSecret } : {}) } })}
            {testBtn('ads')}
          </>}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field id="ads-cid" label="Customer ID" hint="10 digits, dashes are fine.">
              <input id="ads-cid" inputMode="numeric" autoComplete="off" value={d.ads.customerId} onChange={e => setAds({ customerId: e.target.value })} placeholder="123-456-7890" className={inputCls + ' font-mono'} />
            </Field>
            <Field id="ads-mcc" label="Manager ID (optional)" hint="Only when access goes through a manager.">
              <input id="ads-mcc" inputMode="numeric" autoComplete="off" value={d.ads.loginCustomerId} onChange={e => setAds({ loginCustomerId: e.target.value })} placeholder="Optional" className={inputCls + ' font-mono'} />
            </Field>
            <Field id="ads-ver" label="API version" hint="Default v26. Change when Google retires it.">
              <input id="ads-ver" autoComplete="off" value={d.ads.apiVersion} onChange={e => setAds({ apiVersion: e.target.value })} placeholder="v26" className={inputCls + ' font-mono'} />
            </Field>
            <Field id="ads-months" label="History (months)" hint="12 to 48.">
              <input id="ads-months" type="number" min={12} max={48} value={d.ads.historyMonths} onChange={e => setAds({ historyMonths: Number(e.target.value) })} className={inputCls} />
            </Field>
          </div>

          <fieldset className="space-y-2 min-w-0">
            <legend className="text-[11px] font-bold text-slate-600 mb-1">Connection method</legend>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <label className={`flex items-start gap-2 rounded-xl border p-3 cursor-pointer ${d.ads.auth === 'oauth' ? 'border-[#101ec5] bg-blue-50/40' : 'border-slate-200'}`}>
                <input type="radio" name="ads-auth" className="mt-0.5 accent-[#101ec5]" checked={d.ads.auth === 'oauth'} onChange={() => setAds({ auth: 'oauth' })} />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-900">Sign in with Google</span>
                  <span className="block text-[11px] text-slate-600 leading-relaxed">A Google user with access to the Ads account signs in once. A refresh token is kept on this server. It stops working if that user loses access, revokes it or changes the password, and then needs a new sign-in.</span>
                </span>
              </label>
              <label className={`flex items-start gap-2 rounded-xl border p-3 cursor-pointer ${d.ads.auth === 'service_account' ? 'border-[#101ec5] bg-blue-50/40' : 'border-slate-200'}`}>
                <input type="radio" name="ads-auth" className="mt-0.5 accent-[#101ec5]" checked={d.ads.auth === 'service_account'} onChange={() => setAds({ auth: 'service_account' })} />
                <span className="min-w-0">
                  <span className="block text-xs font-bold text-slate-900">Service account</span>
                  <span className="block text-[11px] text-slate-600 leading-relaxed">Uses the service account from Settings &gt; Google &amp; Search APIs. No sign-in or token to renew. The service account email has to be added as a user in Google Ads.</span>
                  {a.serviceAccountEmail
                    ? <span className="block text-[11px] text-slate-700 font-mono break-all mt-1">{a.serviceAccountEmail}</span>
                    : <span className="block text-[11px] text-amber-700 mt-1">No service account uploaded yet.</span>}
                </span>
              </label>
            </div>
          </fieldset>

          {d.ads.auth === 'oauth' && (
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-slate-700">{a.signedIn ? <>Signed in as <strong className="break-all">{a.email || 'a Google user'}</strong></> : 'Not signed in.'}</span>
                {a.signedIn && a.connectedAt && <span className="text-[11px] text-slate-500">since {fmtAt(a.connectedAt)}</span>}
              </div>
              <p className="text-[11px] text-slate-500">{a.usesWorkspaceClient ? 'Uses the OAuth client from Settings > Google & Search APIs.' : 'Uses the OAuth client entered below.'} Save the customer ID before signing in.</p>
              <div className="flex items-center gap-2 flex-wrap">
                <button type="button" onClick={signIn} disabled={!!busy || !a.hasOAuthClient} className={btnSecondary}><LogIn className="w-3.5 h-3.5" />{a.signedIn ? 'Sign in again' : 'Sign in with Google'}</button>
                {a.signedIn && <button type="button" onClick={disconnect} disabled={!!busy} className="px-3 py-1.5 bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold transition flex items-center gap-1.5 shadow-xs disabled:opacity-50"><LogOut className="w-3.5 h-3.5" />Disconnect</button>}
              </div>
              {!a.hasOAuthClient && <p className="text-[11px] text-amber-700">No OAuth client yet. Add one in Settings &gt; Google &amp; Search APIs, or enter one below.</p>}
              <button type="button" onClick={() => setShowClient(v => !v)} className="text-[11px] font-bold text-[#101ec5] flex items-center gap-1">
                {showClient ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}Use a different OAuth client
              </button>
              {showClient && (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <Field id="ads-client" label="Client ID" hint="Leave both empty to use the workspace client. Changing it removes the saved sign-in.">
                      <input id="ads-client" autoComplete="off" value={d.ads.clientId} onChange={e => setAds({ clientId: e.target.value })} placeholder="...apps.googleusercontent.com" className={inputCls + ' font-mono'} />
                    </Field>
                    <Field id="ads-secret" label="Client secret">
                      <input id="ads-secret" type="password" autoComplete="off" value={d.ads.clientSecret} onChange={e => setAds({ clientSecret: e.target.value })} placeholder="GOCSPX-..." className={inputCls + ' font-mono'} />
                    </Field>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    <span className="font-semibold">Authorized redirect URI</span> to add to that client:
                    <div className="mt-1 flex items-center gap-2 min-w-0">
                      <code className="px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg font-mono text-[11px] break-all min-w-0">{a.redirectUri}</code>
                      <button type="button" onClick={copyRedirect} aria-label="Copy redirect URI" className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 shrink-0">{copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}</button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card
          title="Bing Webmaster keyword data"
          status={s.bing}
          adds="Monthly impressions on Bing for each keyword, plus related keywords. Counts Bing searches only, so numbers are lower than Google's. Used when Google Ads is not connected."
          where="Keywords (Volume column), Keyword research window, Competitors and Market."
          result={results.bing}
          steps={[
            <>Sign in to Bing Webmaster Tools.</>,
            <>Open Settings (gear icon) &gt; API access and generate an API key.</>,
            <>Paste the key here, press Save, then Test.</>,
          ]}
          actions={<>{saveBtn('bing', { bing: { apiKey: d.bing.apiKey } })}{testBtn('bing', s.bing.apiKey === '')}</>}
        >
          <Field id="bing-key" label="API key" hint="Clear the field and Save to remove the key.">
            <input id="bing-key" type="password" autoComplete="off" value={d.bing.apiKey} onChange={e => setD({ ...d, bing: { apiKey: e.target.value } })} className={inputCls + ' font-mono max-w-md'} />
          </Field>
        </Card>
      </section>

      <section className="space-y-2">
        <h4 className="px-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">Free sources (no key)</h4>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Card
            title="Wikipedia and Wikidata"
            status={s.wikipedia}
            keyless
            adds="Measured interest in a topic from Wikipedia pageviews (daily, monthly, year on year and seasonality), and the Wikidata entity for a domain."
            where="Keyword research window (topic interest), Competitors and Market (company facts)."
            toggle={<Switch on={s.wikipedia.enabled} label="Wikipedia and Wikidata" disabled={!!busy} onChange={v => toggle('wikipedia', 'enabled', v)} />}
            result={results.wikipedia}
            actions={testBtn('wikipedia', !s.wikipedia.enabled)}
          >
            <p className="text-[11px] text-slate-500 break-words">Requests identify this app as <code className="font-mono">{s.wikipedia.userAgent}</code>, as Wikimedia asks.</p>
          </Card>

          <Card
            title="Extra autocomplete"
            status={s.autocomplete}
            keyless
            adds="Suggestions from more search boxes next to Google's, to find the words people type on each platform."
            where="Keyword research window (suggestion chips by source)."
            toggle={<Switch on={s.autocomplete.enabled} label="Extra autocomplete" disabled={!!busy} onChange={v => toggle('autocomplete', 'enabled', v)} />}
            result={results.autocomplete}
            actions={testBtn('autocomplete', !s.autocomplete.enabled)}
          >
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {([['youtube', 'YouTube'], ['bing', 'Bing'], ['duckduckgo', 'DuckDuckGo'], ['amazon', 'Amazon']] as const).map(([k, label]) => (
                <label key={k} className="flex items-center gap-1.5 text-xs text-slate-700">
                  <input type="checkbox" className="accent-[#101ec5]" disabled={!!busy || !s.autocomplete.enabled} checked={!!s.autocomplete[k]} onChange={e => toggle('autocomplete', k, e.target.checked)} />{label}
                </label>
              ))}
            </div>
            <p className="text-[11px] text-slate-500">Google suggestions are always included. Amazon is only asked when ticked.</p>
          </Card>

          <Card
            title="Google Trends"
            status={s.trendsRss}
            keyless
            adds="Relative interest (0 to 100) charts for up to 5 terms, and the daily Trending now list for a country."
            where="Keyword research window (Google Trends chart), Market (Trending now)."
            toggle={<Switch on={s.trendsRss.enabled} label="Trending now feed" disabled={!!busy} onChange={v => toggle('trendsRss', 'enabled', v)} />}
            result={results.trendsRss}
            actions={testBtn('trendsRss', !s.trendsRss.enabled)}
          >
            <ul className="text-[11px] text-slate-600 space-y-1 list-disc ml-4">
              <li>The switch controls the Trending now feed (read on this server, cached 1 hour).</li>
              <li>Charts are Google's own embed. They load from trends.google.com in your browser only when you open them.</li>
            </ul>
            <div className="rounded-xl border border-slate-200 p-3 space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                  <input type="checkbox" className="accent-[#101ec5]" disabled={!!busy} checked={s.trendsApi.enabled} onChange={e => toggle('trendsApi', 'enabled', e.target.checked)} />I have Google Trends API access
                </label>
                {s.trendsApi.enabled && <StatusBadge state={s.trendsApi.state} at={s.trendsApi.at} />}
              </div>
              <p className="text-[11px] text-slate-500">For accounts admitted to Google's Trends API test. Uses the Google Ads sign-in or service account. After turning this on, sign in with Google again to grant the Trends permission{s.trendsApi.hasScope ? ' (already granted)' : ''}.</p>
              {s.trendsApi.enabled && (
                <>
                  <Field id="trends-endpoint" label="Endpoint URL from Google's access email" hint="Must be an https://...googleapis.com address.">
                    <input id="trends-endpoint" autoComplete="off" value={d.trendsApi.endpoint} onChange={e => setD({ ...d, trendsApi: { endpoint: e.target.value } })} placeholder="https://trends.googleapis.com/..." className={inputCls + ' font-mono'} />
                  </Field>
                  {s.trendsApi.state === 'error' && s.trendsApi.message && !results.trendsApi && <p className="text-xs text-rose-700 break-words">{s.trendsApi.message}</p>}
                  {results.trendsApi && <p role="status" className={`text-xs font-semibold break-words ${results.trendsApi.ok ? 'text-emerald-700' : 'text-rose-700'}`}>{results.trendsApi.message}</p>}
                  <div className="flex items-center gap-2 flex-wrap">
                    {saveBtn('trendsApi', { trendsApi: { endpoint: d.trendsApi.endpoint } })}
                    {testBtn('trendsApi', !s.trendsApi.endpoint)}
                  </div>
                </>
              )}
            </div>
          </Card>
        </div>
      </section>

      <section className="space-y-2">
        <h4 className="px-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">Other</h4>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <Card
            title="Google Web Risk"
            status={s.webrisk}
            adds="Checks URLs against Google's lists of malware, phishing and unwanted software."
            where="Available to Site audit and Competitors for checking links."
            toggle={<Switch on={s.webrisk.enabled} label="Google Web Risk" disabled={!!busy} onChange={v => toggle('webrisk', 'enabled', v)} />}
            result={results.webrisk}
            steps={[
              <>Uses the Google API key from Settings &gt; Google &amp; Search APIs{s.webrisk.hasGoogleApiKey ? '' : ' (not added yet)'}.</>,
              <>In Google Cloud Console, enable the <strong>Web Risk API</strong> on the same project as that key. The project needs a billing account; Google lists the first 100,000 lookups a month as free.</>,
              <>If the key is restricted to certain APIs, add Web Risk API to its list. Then press Test.</>,
            ]}
            actions={testBtn('webrisk', !s.webrisk.enabled || !s.webrisk.hasGoogleApiKey)}
          >
            <p className="text-[11px] text-amber-700 flex items-start gap-1.5"><Info className="w-3.5 h-3.5 shrink-0 mt-px" />The Web Risk API has to be enabled on the key's Cloud project, otherwise checks fail.</p>
          </Card>

          <Card
            title="Stack Exchange questions"
            status={s.stackexchange}
            keyless
            adds="Real questions people ask about a topic on Stack Overflow and other Stack Exchange sites, with votes and views."
            where="Available to Market and Competitors for question research."
            toggle={<Switch on={s.stackexchange.enabled} label="Stack Exchange" disabled={!!busy} onChange={v => toggle('stackexchange', 'enabled', v)} />}
            result={results.stackexchange}
            steps={[
              <>Works without a key with a small daily quota shared by this server.</>,
              <>For a larger quota, register an app on Stack Apps and paste its key.</>,
              <>Auth style: Automatic tries the header and falls back to the key in the URL.</>,
            ]}
            actions={<>{saveBtn('stackexchange', { stackexchange: { key: d.stackexchange.key, authStyle: d.stackexchange.authStyle } })}{testBtn('stackexchange', !s.stackexchange.enabled)}</>}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Field id="se-key" label="Key (optional)">
                <input id="se-key" type="password" autoComplete="off" value={d.stackexchange.key} onChange={e => setD({ ...d, stackexchange: { ...d.stackexchange, key: e.target.value } })} className={inputCls + ' font-mono'} />
              </Field>
              <Field id="se-auth" label="Auth style">
                <select id="se-auth" value={d.stackexchange.authStyle} onChange={e => setD({ ...d, stackexchange: { ...d.stackexchange, authStyle: e.target.value as Drafts['stackexchange']['authStyle'] } })} className={inputCls}>
                  <option value="auto">Automatic</option>
                  <option value="header">Header</option>
                  <option value="query">Key in URL</option>
                </select>
              </Field>
            </div>
          </Card>
        </div>
      </section>
    </div>
  );
};
