import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, RefreshCw, Loader2, Settings as SettingsIcon, Sparkles, Search, BarChart3, Clock, Database, ExternalLink } from 'lucide-react';
import { Website, GaConnection, GscConnection } from '../types';
import { storage } from '../services/storage';
import { googleApi, GoogleStatus, GooglePropertiesResult, GoogleApiError, cleanPropertyId, syncWebsiteGoogleData } from '../services/google';
import { CopyButton, ErrorNote } from './GoogleConnectionPanel';
import { api } from '../services/api';
import { ProjectGoogleAccount } from './ProjectGoogleAccount';
import { can } from '../services/permissions';
import { dateText } from '../utils/dates';

// Property lists rarely change; keep them for 10 minutes so revisiting this page is instant.
const propsCache = new Map<string, { at: number; data: GooglePropertiesResult }>();

interface ConnectionsViewProps {
  website: Website;
  onRefresh: () => void;
  onNavigateToSettings?: () => void;
}

type TestState = { loading?: boolean; ok?: boolean; message?: string; error?: GoogleApiError | null };
const MANUAL = '__manual__';

const timeAgo = (iso?: string | null) => {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  if (isNaN(diff)) return 'never';
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return dateText(iso);
};

export const ConnectionsView: React.FC<ConnectionsViewProps> = ({ website, onRefresh, onNavigateToSettings }) => {
  const savedGa = storage.getGaConnections()[website.id];
  const savedGsc = storage.getGscConnections()[website.id];
  const canConnect = can('connections');
  const canSync = can('sync');

  const [status, setStatus] = useState<GoogleStatus | null>(googleApi.cachedStatus());
  const [statusError, setStatusError] = useState('');
  const [props, setProps] = useState<GooglePropertiesResult | null>(null);
  const needsSetup = (gsc?: { siteUrl?: string; status?: string }, ga?: { propertyId?: string; status?: string }) => !(gsc?.siteUrl || ga?.propertyId) || gsc?.status === 'error' || ga?.status === 'error';
  const [editingState, setEditing] = useState(needsSetup(savedGsc, savedGa));
  // Without the connections permission the saved properties are shown read-only.
  const editing = editingState && canConnect;
  const [loadingProps, setLoadingProps] = useState(false);
  const [propsError, setPropsError] = useState('');
  // The Google account this project uses: its own, or the workspace connection.
  const conn = googleApi.forProject(status, website.id);

  const [gscValue, setGscValue] = useState(savedGsc?.siteUrl || website.gscSiteUrl || '');
  const [gaValue, setGaValue] = useState(cleanPropertyId(savedGa?.propertyId || website.gaPropertyId || ''));
  const [gscManual, setGscManual] = useState(false);
  const [gaManual, setGaManual] = useState(false);
  const [gscTest, setGscTest] = useState<TestState>({});
  const [gaTest, setGaTest] = useState<TestState>({});
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string; errors: GoogleApiError[] } | null>(null);
  const [, force] = useState(0);

  const loadProps = async (refresh = false) => {
    const cacheKey = `${website.id}|${website.domain}|${googleApi.forProject(googleApi.cachedStatus(), website.id).identity}`;
    const hit = propsCache.get(cacheKey);
    setPropsError('');
    let r: GooglePropertiesResult;
    if (!refresh && hit && Date.now() - hit.at < 600000) r = hit.data;
    else {
      setLoadingProps(true);
      try {
        r = await api<GooglePropertiesResult>(`google/properties?domain=${encodeURIComponent(website.domain)}&websiteId=${encodeURIComponent(website.id)}${refresh ? '&refresh=1' : ''}`);
        propsCache.set(cacheKey, { at: Date.now(), data: r });
      } catch (e: any) {
        setPropsError(e?.message || 'Could not load your Google properties.');
        setLoadingProps(false);
        return;
      }
    }
    try {
      setProps(r);
      const sites = r.gsc.sites || [];
      const gas = r.ga4.properties || [];
      setGscValue(v => v || r.suggested.gscSiteUrl || (sites.length === 1 ? sites[0].siteUrl : ''));
      setGaValue(v => v || r.suggested.ga4PropertyId || (gas.length === 1 ? gas[0].propertyId : ''));
      setGscManual(m => m || (!!gscValue && sites.length > 0 && !sites.some(s => s.siteUrl === gscValue)));
      setGaManual(m => m || (!!gaValue && gas.length > 0 && !gas.some(p => p.propertyId === gaValue)));
    } finally {
      setLoadingProps(false);
    }
  };

  useEffect(() => {
    setGscValue(savedGsc?.siteUrl || website.gscSiteUrl || '');
    setGaValue(cleanPropertyId(savedGa?.propertyId || website.gaPropertyId || ''));
    setGscManual(false);
    setGaManual(false);
    setGscTest({});
    setGaTest({});
    setSyncMsg(null);
    setProps(null);
    const edit = needsSetup(savedGsc, savedGa) && canConnect;
    setEditing(edit);
    // Already connected sites show their saved properties straight away; Google is only asked when changing them.
    googleApi
      .status(!googleApi.cachedStatus())
      .then(s => {
        setStatus(s);
        if (googleApi.forProject(s, website.id).connected && edit) loadProps();
      })
      .catch(e => setStatusError(e?.message || 'Could not load Google status.'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website.id]);

  const sites = props?.gsc.sites || [];
  const gaProps = props?.ga4.properties || [];
  const gaByAccount = useMemo(() => {
    const m = new Map<string, typeof gaProps>();
    gaProps.forEach(p => m.set(p.account, [...(m.get(p.account) || []), p]));
    return Array.from(m.entries());
  }, [gaProps]);

  const persist = (gsc: string, ga: string, gscOk?: boolean, gaOk?: boolean, gscErr?: string, gaErr?: string) => {
    const now = new Date().toISOString();
    const identity = conn.identity;
    if (gsc) {
      storage.saveGscConnection({
        ...(savedGsc || {}),
        id: savedGsc?.id || `gsc-${website.id}`,
        websiteId: website.id,
        siteUrl: gsc,
        propertyType: gsc.startsWith('sc-domain:') ? 'domain' : 'url_prefix',
        connectedAccountEmail: identity,
        authSource: conn.own ? 'custom' : 'global',
        status: gscOk ? 'connected' : gscOk === false ? 'error' : savedGsc?.siteUrl === gsc ? savedGsc.status : 'disconnected',
        lastError: gscOk === false ? gscErr : undefined,
        autoSyncEnabled: true,
        syncFrequency: 'daily',
        createdAt: savedGsc?.createdAt || now
      } as GscConnection);
    } else if (savedGsc?.siteUrl) storage.saveGscConnection({ ...savedGsc, siteUrl: '', status: 'disconnected', lastError: undefined }); // emptied on purpose
    if (ga) {
      const p = gaProps.find(x => x.propertyId === ga);
      storage.saveGaConnection({
        ...(savedGa || {}),
        id: savedGa?.id || `ga-${website.id}`,
        websiteId: website.id,
        propertyId: ga,
        propertyName: p?.displayName || savedGa?.propertyName,
        connectedAccountEmail: identity,
        authSource: conn.own ? 'custom' : 'global',
        status: gaOk ? 'connected' : gaOk === false ? 'error' : savedGa?.propertyId === ga ? savedGa.status : 'disconnected',
        lastError: gaOk === false ? gaErr : undefined,
        autoSyncEnabled: true,
        syncFrequency: 'daily',
        createdAt: savedGa?.createdAt || now
      } as GaConnection);
    } else if (savedGa?.propertyId) storage.saveGaConnection({ ...savedGa, propertyId: '', propertyName: undefined, status: 'disconnected', lastError: undefined });
    storage.saveWebsite({ ...website, gscSiteUrl: gsc, gaPropertyId: ga, googleAuthSource: 'global', updatedAt: now });
  };

  const testOne = async (type: 'gsc' | 'ga4', value: string): Promise<TestState> => {
    try {
      const r = await googleApi.test(type, value, website.id);
      return r.success ? { ok: true, message: r.message } : { ok: false, error: r };
    } catch (e: any) {
      return { ok: false, error: { message: e?.message || 'Test failed.' } };
    }
  };

  const savedValues = () => ({
    gsc: storage.getGscConnections()[website.id]?.siteUrl || website.gscSiteUrl || '',
    ga: cleanPropertyId(storage.getGaConnections()[website.id]?.propertyId || website.gaPropertyId || '')
  });
  /** Leave the form without changes: the next "Test access again" must test what is saved, not what was picked. */
  const cancelEdit = () => {
    const v = savedValues();
    setGscValue(v.gsc);
    setGaValue(v.ga);
    setGscManual(false);
    setGaManual(false);
    setGscTest({});
    setGaTest({});
    setEditing(false);
  };

  const handleSaveAndTest = async () => {
    const gsc = gscValue.trim();
    const ga = cleanPropertyId(gaValue);
    if (!gsc && !ga && !hasSaved) return setGscTest({ ok: false, error: { message: 'Choose at least one property to connect.' } });
    setSaving(true);
    setGscTest(gsc ? { loading: true } : {});
    setGaTest(ga ? { loading: true } : {});
    const [g, a] = await Promise.all([gsc ? testOne('gsc', gsc) : Promise.resolve({} as TestState), ga ? testOne('ga4', ga) : Promise.resolve({} as TestState)]);
    setGscTest(g);
    setGaTest(a);
    if ((!gsc || g.ok) && (!ga || a.ok)) setEditing(false);
    persist(gsc, ga, gsc ? !!g.ok : undefined, ga ? !!a.ok : undefined, g.error?.message, a.error?.message);
    setSaving(false);
    onRefresh();
    force(x => x + 1);
    // First successful connection: import data straight away.
    const neverSynced = !storage.getGscConnections()[website.id]?.lastSyncedAt && !storage.getGaConnections()[website.id]?.lastSyncedAt;
    if ((g.ok || a.ok) && neverSynced && canSync) handleSync();
  };

  const handleSync = async () => {
    setSyncing(true);
    setSyncMsg(null);
    const r = await syncWebsiteGoogleData(storage.getWebsites().find(w => w.id === website.id) || website);
    setSyncMsg({ ok: r.ok, text: r.summary, errors: r.errors });
    setSyncing(false);
    onRefresh();
    force(x => x + 1);
  };

  const gaConn = storage.getGaConnections()[website.id];
  const gscConn = storage.getGscConnections()[website.id];
  const hasSaved = !!(gscConn?.siteUrl || gaConn?.propertyId);
  const identity = conn.identity;
  const selectCls = 'w-full px-3 py-2.5 text-sm bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100';

  // Saved properties can't be "Connected" while the workspace Google account itself is disconnected.
  const googleDisconnected = !!status && !conn.connected;
  const Badge = ({ conn }: { conn?: { status: string; lastError?: string; siteUrl?: string; propertyId?: string } }) =>
    !conn || !(conn.siteUrl || conn.propertyId) ? (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold">Not set</span>
    ) : googleDisconnected ? (
      <span className="text-[12px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold whitespace-nowrap" title="The saved property is kept, but Google is not connected, so no data can be synced.">Google not connected</span>
    ) : conn.status === 'connected' ? (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">Connected</span>
    ) : conn.status === 'error' ? (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold">Needs attention</span>
    ) : (
      <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[12px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-semibold">Not tested</span>
    );

  const TestLine = ({ t }: { t: TestState }) =>
    t.loading ? (
      <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-2"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Checking access…</p>
    ) : t.ok ? (
      <p className="text-xs text-emerald-700 flex items-center gap-1.5 mt-2 font-medium"><CheckCircle2 className="w-3.5 h-3.5" /> {t.message}</p>
    ) : t.error ? (
      <ErrorNote error={t.error} className="mt-2" />
    ) : null;

  return (
    <div className="space-y-5 animate-in fade-in duration-150">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs">
        <div className="text-xs text-slate-500 font-medium">{website.name} · {website.domain}</div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight mt-0.5">Google Analytics 4 & Search Console</h1>
        <p className="text-sm text-slate-500 mt-1">Pick the properties for this website. Sitelift then imports the last 180 days, refreshes daily and keeps the older days for a year (change this in Settings, Storage).</p>
      </div>

      {/* Step 1: account */}
      <ProjectGoogleAccount
        website={website}
        status={status}
        statusError={statusError}
        onNavigateToSettings={onNavigateToSettings}
        onChanged={s => {
          setStatus(s);
          setProps(null);
          setGscTest({});
          setGaTest({});
          if (googleApi.forProject(s, website.id).connected) {
            setEditing(true);
            loadProps(true);
          }
        }}
      />

      {/* Step 2: properties */}
      <div className={`bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-5 ${status && !conn.connected ? 'opacity-60 pointer-events-none select-none' : ''}`} aria-disabled={status ? !conn.connected : undefined}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-7 h-7 shrink-0 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold">2</span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Choose properties for {website.domain}</h2>
              <p className="text-xs text-slate-500 mt-0.5">Only properties shared with {identity || 'your Google account'} are listed.</p>
            </div>
          </div>
          {editing && (
            <button type="button" onClick={() => loadProps(true)} disabled={loadingProps || !conn.connected} className="self-start inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800 disabled:opacity-50">
              <RefreshCw className={`w-3.5 h-3.5 ${loadingProps ? 'animate-spin' : ''}`} /> Refresh list
            </button>
          )}
        </div>

        <ErrorNote error={propsError} />

        {!editing ? (
          <div className="space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              {[
                { label: 'Search Console', icon: Search, conn: gscConn, value: gscConn?.siteUrl },
                { label: 'GA4 property', icon: BarChart3, conn: gaConn, value: gaConn?.propertyName ? `${gaConn.propertyName} (${gaConn.propertyId})` : gaConn?.propertyId }
              ].map(c => (
                <div key={c.label} className="p-3.5 rounded-xl border border-slate-200 flex items-center gap-3 min-w-0">
                  <c.icon className="w-4 h-4 text-slate-500 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[12px] font-bold text-slate-500 uppercase tracking-wider">{c.label}</div>
                    <div className="text-sm font-semibold text-slate-900 truncate" title={c.value || ''}>{c.value || 'Not connected'}</div>
                  </div>
                  <Badge conn={c.conn} />
                </div>
              ))}
            </div>
            {canConnect ? (
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => { setEditing(true); if (conn.connected) loadProps(); }} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50">Change properties</button>
              <button type="button" onClick={handleSaveAndTest} disabled={saving || !conn.connected} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}{saving ? 'Testing…' : 'Test access again'}
              </button>
            </div>
            ) : (
              <p className="text-[12px] text-slate-500">View only: your access level cannot change Google connections.</p>
            )}
            <TestLine t={gscTest} />
            <TestLine t={gaTest} />
          </div>
        ) : (
        <>
        <div className="grid lg:grid-cols-2 gap-4">
          {/* GSC */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="gsc-select" className="text-xs font-bold text-slate-800 flex items-center gap-1.5"><Search className="w-3.5 h-3.5 text-blue-600" /> Search Console property</label>
              <Badge conn={gscConn} />
            </div>
            {loadingProps ? (
              <div className="h-10 rounded-xl bg-slate-100 animate-pulse" />
            ) : !gscManual && sites.length > 0 ? (
              <select id="gsc-select" value={gscValue} onChange={e => (e.target.value === MANUAL ? setGscManual(true) : setGscValue(e.target.value))} className={selectCls}>
                <option value="">{gscConn?.siteUrl ? 'None (disconnect Search Console)' : 'Select a property'}</option>
                {sites.map(s => (
                  <option key={s.siteUrl} value={s.siteUrl}>
                    {s.siteUrl}
                    {s.siteUrl === props?.suggested.gscSiteUrl ? '  ★ matches this website' : ''}
                  </option>
                ))}
                <option value={MANUAL}>Enter manually…</option>
              </select>
            ) : (
              <input id="gsc-select" value={gscValue} onChange={e => setGscValue(e.target.value)} placeholder={`sc-domain:${website.domain} or https://${website.domain}/`} className={selectCls + ' font-mono text-xs'} />
            )}
            {gscManual && sites.length > 0 && (
              <button type="button" onClick={() => setGscManual(false)} className="text-[12px] text-blue-700 font-semibold">Choose from list instead</button>
            )}
            {props?.gsc.error && <ErrorNote error={props.gsc.error} />}
            {props && !props.gsc.error && sites.length === 0 && (
              <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                No Search Console properties are shared yet. In Search Console → Settings → Users and permissions, add <strong className="break-all">{identity}</strong>, then click Refresh list.
              </p>
            )}
            {props?.suggested.gscSiteUrl && gscValue === props.suggested.gscSiteUrl && !gscTest.error && (
              <p className="text-[12px] text-emerald-700 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Auto-matched to {website.domain}</p>
            )}
            <TestLine t={gscTest} />
          </div>

          {/* GA4 */}
          <div className="p-4 rounded-xl border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="ga-select" className="text-xs font-bold text-slate-800 flex items-center gap-1.5"><BarChart3 className="w-3.5 h-3.5 text-orange-500" /> GA4 property</label>
              <Badge conn={gaConn} />
            </div>
            {loadingProps ? (
              <div className="h-10 rounded-xl bg-slate-100 animate-pulse" />
            ) : !gaManual && gaProps.length > 0 ? (
              <select id="ga-select" value={gaValue} onChange={e => (e.target.value === MANUAL ? setGaManual(true) : setGaValue(e.target.value))} className={selectCls}>
                <option value="">{gaConn?.propertyId ? 'None (disconnect GA4)' : 'Select a property'}</option>
                {gaByAccount.map(([acc, list]) => (
                  <optgroup key={acc} label={acc}>
                    {list.map(p => (
                      <option key={p.propertyId} value={p.propertyId}>
                        {p.displayName} ({p.propertyId}){p.propertyId === props?.suggested.ga4PropertyId ? '  ★ matches this website' : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
                <option value={MANUAL}>Enter property ID manually…</option>
              </select>
            ) : (
              <input id="ga-select" value={gaValue} onChange={e => setGaValue(e.target.value)} placeholder="Numeric property ID, e.g. 345678901" inputMode="numeric" className={selectCls + ' font-mono text-xs'} />
            )}
            {gaManual && gaProps.length > 0 && (
              <button type="button" onClick={() => setGaManual(false)} className="text-[12px] text-blue-700 font-semibold">Choose from list instead</button>
            )}
            {props?.ga4.error && <ErrorNote error={props.ga4.error} />}
            {props && !props.ga4.error && gaProps.length === 0 && (
              <p className="text-[12px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                No GA4 properties are shared yet. In GA4 → Admin → Property access management, add <strong className="break-all">{identity}</strong> as Viewer, then click Refresh list.
              </p>
            )}
            {(gaManual || gaProps.length === 0) && (
              <p className="text-[12px] text-slate-500">Find it in GA4 → Admin → Property details. It is a number, not the “G-…” measurement ID.</p>
            )}
            {props?.suggested.ga4PropertyId && gaValue === props.suggested.ga4PropertyId && !gaTest.error && (
              <p className="text-[12px] text-emerald-700 flex items-center gap-1"><Sparkles className="w-3 h-3" /> Auto-matched to {website.domain}</p>
            )}
            <TestLine t={gaTest} />
          </div>
        </div>

        {[gscConn?.siteUrl && !gscValue.trim() && 'Search Console', gaConn?.propertyId && !gaValue.trim() && 'GA4'].filter(Boolean).map(n => (
          <p key={String(n)} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">Saving disconnects {n} from this project. Data already imported is kept, but it stops updating.</p>
        ))}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button type="button" onClick={handleSaveAndTest} disabled={saving || !conn.connected || (!gscValue.trim() && !gaValue.trim() && !hasSaved)} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-50">
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            {saving ? 'Saving & testing…' : 'Save & test connection'}
          </button>
          <span className="text-xs text-slate-500">You can connect just one of them if you only use GA4 or Search Console.</span>
          {hasSaved && <button type="button" onClick={cancelEdit} className="text-xs font-semibold text-slate-600 hover:text-slate-900">Cancel</button>}
        </div>
        </>
        )}
      </div>

      {/* Step 3: data */}
      <div className={`bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs space-y-4 ${!hasSaved ? 'opacity-60' : ''}`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="w-7 h-7 shrink-0 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold">3</span>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Import data</h2>
              <p className="text-xs text-slate-500 mt-0.5">Data refreshes automatically once a day when Sitelift is opened.{canSync ? ' You can also sync now.' : ''}</p>
            </div>
          </div>
          {canSync && (
          <button type="button" onClick={handleSync} disabled={syncing || !hasSaved || !conn.connected} className="self-start inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-black text-white text-sm font-semibold disabled:opacity-50">
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Importing from Google…' : 'Sync data now'}
          </button>
          )}
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          {[
            { label: 'Search Console', conn: gscConn, value: gscConn?.siteUrl, icon: Search, rows: storage.getGscMetrics(website.id).length, unit: 'query rows' },
            { label: 'Google Analytics 4', conn: gaConn, value: gaConn?.propertyName ? `${gaConn.propertyName} (${gaConn.propertyId})` : gaConn?.propertyId, icon: BarChart3, rows: storage.getPageMetrics(website.id).length, unit: 'page-day rows' }
          ].map(c => (
            <div key={c.label} className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900 flex items-center gap-1.5"><c.icon className="w-3.5 h-3.5 text-slate-500" /> {c.label}</span>
                <Badge conn={c.conn} />
              </div>
              <div className="text-slate-600 truncate">{c.value || 'No property selected'}</div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-slate-500">
                <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> Last sync: {timeAgo(c.conn?.lastSyncedAt)}</span>
                <span className="flex items-center gap-1"><Database className="w-3 h-3" /> {c.rows.toLocaleString()} {c.unit}</span>
              </div>
              {c.conn?.status === 'error' && c.conn.lastError && <p className="text-rose-700">{c.conn.lastError}</p>}
            </div>
          ))}
        </div>

        {syncMsg && (
          <div className="space-y-2">
            {syncMsg.ok ? (
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" /> {syncMsg.text || 'Sync finished, but Google returned no data for this period.'}
              </div>
            ) : (
              syncMsg.errors.map((e, i) => <ErrorNote key={i} error={e} />)
            )}
            {syncMsg.ok && (
              <p className="text-xs text-slate-500 flex items-center gap-1">
                <ExternalLink className="w-3 h-3" /> Open Dashboard, All Pages or Declining Pages to see the imported data.
              </p>
            )}
          </div>
        )}
        {!syncMsg && canConnect && <AlertNote show={!!(gscConn?.status === 'error' || gaConn?.status === 'error')} />}
      </div>
    </div>
  );
};

const AlertNote: React.FC<{ show: boolean }> = ({ show }) =>
  show ? (
    <p className="text-xs text-amber-800 flex items-center gap-1.5">
      <AlertCircle className="w-3.5 h-3.5" /> One source needs attention. Use “Save & test connection” above to see what to fix.
    </p>
  ) : null;
