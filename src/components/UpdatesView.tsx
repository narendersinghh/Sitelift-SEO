import React, { useEffect, useState } from 'react';
import { DownloadCloud, GitBranch, Tag, Lock, RefreshCw, CheckCircle2, AlertCircle, History, ExternalLink, Loader2, RotateCcw, BookOpen, ShieldCheck, Settings2, Undo2 } from 'lucide-react';
import { api, errorMessage } from '../services/api';
import { CapsuleTabs, capsuleTabPanelProps } from './ui/CapsuleTabs';

type SourceForm = { repo: string; mode: 'release' | 'commit'; branch: string; prerelease: boolean; assetPattern: string };

interface Cfg extends SourceForm { hasToken: boolean; tokenHint: string; defaults?: SourceForm }
interface Installed { mode?: string; repo?: string; ref?: string; sha?: string; version?: string; title?: string; installedAt?: string; installedBy?: string; restoredFrom?: string }
interface Latest { mode: string; ref: string; sha: string; version: string; title: string; notes: string; date: string; author: string; url: string; prerelease?: boolean; asset?: { name: string; size: number } | null }
interface Backup { id: string; createdAt: string; version: Installed }

const when = (s?: string) => (s ? new Date(s).toLocaleString() : 'n/a');
const card = 'bg-white rounded-2xl border border-slate-200 shadow-xs';
const input = 'w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#101ec5]/30 focus:border-[#101ec5]';
const label = 'block text-xs font-bold text-slate-700 mb-1';

export const UpdatesView: React.FC = () => {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [form, setForm] = useState({ repo: '', mode: 'commit' as 'release' | 'commit', branch: '', prerelease: false, assetPattern: '', token: '' });
  const [tab, setTab] = useState<'updates' | 'backups' | 'source'>('updates');
  const [installed, setInstalled] = useState<Installed>({});
  const [backups, setBackups] = useState<Backup[]>([]);
  const [env, setEnv] = useState({ appVersion: '', zip: true, writable: true });
  const [latest, setLatest] = useState<Latest | null>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState<'' | 'load' | 'save' | 'check' | 'install' | 'rollback'>('load');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: 'install' } | { kind: 'rollback'; id: string }>(null);
  const [done, setDone] = useState(false);

  const load = async () => {
    try {
      const r = await api<any>('updates/config');
      setCfg(r.config);
      setForm(f => ({ ...f, repo: r.config.repo, mode: r.config.mode, branch: r.config.branch || '', prerelease: !!r.config.prerelease, assetPattern: r.config.assetPattern || '', token: '' }));
      setInstalled(r.installed || {});
      setBackups(r.backups || []);
      setEnv({ appVersion: r.appVersion, zip: r.zip, writable: r.writable });
    } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); }
    setBusy('');
  };
  useEffect(() => { load(); }, []);

  const save = async (silent = false) => {
    setBusy('save'); if (!silent) setMsg(null);
    try {
      const r = await api<any>('updates/config', { body: form });
      setCfg(r.config); setForm(f => ({ ...f, token: '' }));
      const sched: { active: boolean; state: string; message: string } | null = r.scheduling || null;
      const schedNote = !sched || sched.state === 'not_connected' ? '' : sched.active ? ' Automatic scheduling through GitHub Actions is on.' : ` Automatic scheduling: ${sched.message}`;
      if (!silent) setMsg({ ok: true, text: `Update source saved.${schedNote}` });
      setBusy(''); return true;
    } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); setBusy(''); return false; }
  };
  const removeToken = async () => {
    setBusy('save');
    try { const r = await api<any>('updates/config', { body: { ...form, token: '', clearToken: true } }); setCfg(r.config); setMsg({ ok: true, text: 'Access token removed.' }); }
    catch (e) { setMsg({ ok: false, text: errorMessage(e) }); }
    setBusy('');
  };
  const dirty = !!cfg && (form.repo !== cfg.repo || form.mode !== cfg.mode || form.branch !== (cfg.branch || '') || form.prerelease !== !!cfg.prerelease || form.assetPattern !== (cfg.assetPattern || '') || form.token !== '');
  const d = cfg?.defaults;
  const isDefault = !!d && form.repo === d.repo && form.mode === d.mode && form.branch === d.branch;
  const useDefaults = () => d && setForm(f => ({ ...f, repo: d.repo, mode: d.mode, branch: d.branch, prerelease: d.prerelease, assetPattern: d.assetPattern }));
  const check = async () => {
    setMsg(null); setLatest(null);
    if (dirty && !(await save(true))) return;
    setBusy('check');
    try { const r = await api<any>('updates/check', { body: {} }); setLatest(r.latest); setAvailable(r.updateAvailable); setInstalled(r.installed || {}); }
    catch (e) { setMsg({ ok: false, text: errorMessage(e) }); }
    setBusy('');
  };
  const install = async () => {
    setConfirm(null); setBusy('install'); setMsg(null);
    try {
      const r = await api<any>('updates/install', { body: {} });
      setInstalled(r.installed); setAvailable(false); setDone(true);
      setMsg({ ok: true, text: `Installed ${r.installed.version || 'the update'}. A backup of the previous version was saved. Reload to start using it.` });
      load();
    } catch (e) { setMsg({ ok: false, text: errorMessage(e) }); setBusy(''); }
  };
  const rollback = async (id: string) => {
    setConfirm(null); setBusy('rollback'); setMsg(null);
    try { await api<any>('updates/rollback', { body: { id } }); setDone(true); setMsg({ ok: true, text: 'Previous version restored. Reload to use it.' }); load(); }
    catch (e) { setMsg({ ok: false, text: errorMessage(e) }); setBusy(''); }
  };

  if (busy === 'load') return <div className="p-10 text-center text-sm text-slate-500"><Loader2 className="w-5 h-5 animate-spin inline mr-2" />Loading update settings…</div>;

  const curLabel = installed.version ? `${installed.mode === 'commit' ? 'Commit' : 'Release'} ${installed.version}` : `v${env.appVersion} (manual upload)`;

  return (
    <div className="space-y-5 max-w-4xl">
      {msg && (
        <div className={`p-3 rounded-xl border text-sm flex items-start gap-2 ${msg.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-rose-50 border-rose-200 text-rose-900'}`}>
          {msg.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />}
          <div className="flex-1">{msg.text}</div>
          {done && msg.ok && <button onClick={() => window.location.reload()} className="shrink-0 px-3 py-1 rounded-lg bg-emerald-700 text-white text-xs font-bold">Reload now</button>}
        </div>
      )}

      <CapsuleTabs
        ariaLabel="App updates"
        idBase="upd"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'updates', label: 'Updates', icon: DownloadCloud },
          { id: 'backups', label: 'Backups', icon: History, count: backups.length || undefined },
          { id: 'source', label: 'Update source', icon: Settings2 }
        ]}
      />

      {tab === 'updates' && (
        <div {...capsuleTabPanelProps('upd', 'updates')} className="space-y-5">
      {/* Current version */}
      <div className={`${card} p-5 flex flex-col sm:flex-row sm:items-center gap-4`}>
        <div className="w-11 h-11 rounded-xl bg-[#101ec5]/10 flex items-center justify-center shrink-0"><ShieldCheck className="w-5 h-5 text-[#101ec5]" /></div>
        <div className="flex-1 min-w-0">
          <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Installed version</div>
          <div className="font-heading font-bold text-slate-900 truncate">{curLabel}{installed.title ? <span className="font-normal text-slate-500"> · {installed.title}</span> : null}</div>
          <div className="text-xs text-slate-500">{installed.installedAt ? `Installed ${when(installed.installedAt)}${installed.installedBy ? ` by ${installed.installedBy}` : ''}${installed.restoredFrom ? ' (restored from backup)' : ''}` : 'Not installed through the updater yet.'}</div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
          <span className={`inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full border ${env.zip ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>PHP zip {env.zip ? 'OK' : 'missing'}</span>
          <span className={`inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full border ${env.writable ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}`}>Files {env.writable ? 'writable' : 'read-only'}</span>
        </div>
      </div>
      <div className={`${card} p-5 flex flex-col sm:flex-row sm:items-center gap-3`}>
        <div className="flex-1 min-w-0 text-xs text-slate-600">
          <div className="font-bold text-slate-900 text-sm">Check GitHub for a newer version</div>
          <div className="mt-0.5 break-words">From <code className="font-mono break-all">{cfg?.repo}</code>{cfg?.mode === 'commit' ? <>, latest commit on <code className="font-mono">{cfg?.branch || 'main'}</code></> : ', latest release'}. <button type="button" onClick={() => setTab('source')} className="text-[#101ec5] font-semibold underline">Change</button></div>
        </div>
        <button onClick={check} disabled={!!busy || !form.repo.trim()} className="shrink-0 px-4 py-2 rounded-lg bg-[#101ec5] text-white text-sm font-bold hover:bg-[#0c17a0] disabled:opacity-40 inline-flex items-center justify-center gap-2 whitespace-nowrap">
          {busy === 'check' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}Check for updates
        </button>
      </div>

      {/* Latest */}
      {latest && (
        <div className={`${card} p-5 space-y-3 ${available ? 'ring-2 ring-[#f5d708]' : ''}`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`inline-flex items-center whitespace-nowrap shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${available ? 'bg-[#f5d708] text-black' : 'bg-emerald-100 text-emerald-800'}`}>{available ? 'Update available' : 'Up to date'}</span>
                {latest.prerelease && <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">Pre-release</span>}
              </div>
              <div className="font-heading font-bold text-slate-900 mt-1.5 break-words">{latest.title}</div>
              <div className="text-xs text-slate-500 mt-0.5">
                {latest.mode === 'commit' ? <>Commit <code className="font-mono">{latest.version}</code> on {latest.ref}</> : <>Release <code className="font-mono">{latest.version}</code></>}
                {latest.date && <> · {when(latest.date)}</>}{latest.author && <> · {latest.author}</>}
                {latest.mode === 'release' && <> · {latest.asset ? `file ${latest.asset.name} (${(latest.asset.size / 1048576).toFixed(1)} MB)` : 'source zip'}</>}
              </div>
            </div>
            <div className="flex gap-2 shrink-0">
              {latest.url && <a href={latest.url} target="_blank" rel="noreferrer" className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"><ExternalLink className="w-3.5 h-3.5" />GitHub</a>}
              <button onClick={() => setConfirm({ kind: 'install' })} disabled={!!busy || !env.zip || !env.writable} className={`px-4 py-2 rounded-lg text-sm font-bold inline-flex items-center gap-2 disabled:opacity-40 ${available ? 'bg-black text-white hover:bg-slate-800' : 'border border-slate-300 text-slate-800 hover:bg-slate-50'}`}>
                {busy === 'install' ? <Loader2 className="w-4 h-4 animate-spin" /> : <DownloadCloud className="w-4 h-4" />}{busy === 'install' ? 'Installing…' : available ? 'Install update' : 'Reinstall'}
              </button>
            </div>
          </div>
          {latest.notes && latest.notes !== latest.title && (
            <details className="text-xs">
              <summary className="cursor-pointer font-semibold text-slate-700">{latest.mode === 'commit' ? 'Commit message' : 'Release notes'}</summary>
              <pre className="mt-2 p-3 bg-slate-50 border border-slate-200 rounded-lg whitespace-pre-wrap break-words font-sans text-slate-700 max-h-64 overflow-auto">{latest.notes}</pre>
            </details>
          )}
        </div>
      )}


      <details className={`${card} p-5 text-sm text-slate-700`}>
        <summary className="cursor-pointer font-heading font-bold text-slate-900 inline-flex items-center gap-2"><BookOpen className="w-4 h-4 text-[#101ec5]" />How updates work</summary>
        <ol className="list-decimal pl-5 mt-3 space-y-2 text-xs leading-relaxed">
          <li>The repository holds the built app in its <code className="px-1 bg-slate-100 rounded">release/</code> folder, committed together with each change (<code className="px-1 bg-slate-100 rounded">npm run release</code>). No GitHub Action is needed.</li>
          <li>Click <strong>Check for updates</strong>, then <strong>Install update</strong>. Sitelift downloads that commit (or release) and installs its <code className="px-1 bg-slate-100 rounded">release/</code> folder.</li>
          <li>The current version is backed up first. If anything goes wrong it is restored automatically, and you can roll back any time from Backups.</li>
          <li>Your websites, users, Google connections and reports live in the separate data folder and are never changed by an update.</li>
        </ol>
      </details>
        </div>
      )}

      {tab === 'backups' && (
        <div {...capsuleTabPanelProps('upd', 'backups')}>
      {/* Backups */}
      <div className={`${card} overflow-hidden`}>
        <div className="p-5 pb-3 flex items-center gap-2"><History className="w-4 h-4 text-slate-500" /><h3 className="font-heading font-bold text-slate-900">Backups</h3><span className="text-xs text-slate-500">The last 3 versions are kept automatically. Your data is never touched.</span></div>
        {backups.length === 0 ? <div className="px-5 pb-5 text-xs text-slate-500">No backups yet. One is created before every update.</div> : (
          <ul className="divide-y divide-slate-100 border-t border-slate-100">
            {backups.map(b => (
              <li key={b.id} className="px-5 py-3 flex items-center gap-3 text-xs">
                <div className="flex-1 min-w-0">
                  <div className="font-bold text-slate-900 truncate">{b.version?.version ? `${b.version.mode === 'commit' ? 'Commit' : 'Release'} ${b.version.version}` : 'Version before update'}{b.version?.title ? <span className="font-normal text-slate-500"> · {b.version.title}</span> : null}</div>
                  <div className="text-slate-500">Saved {when(b.createdAt)}</div>
                </div>
                <button onClick={() => setConfirm({ kind: 'rollback', id: b.id })} disabled={!!busy} className="px-3 py-1.5 rounded-lg border border-slate-300 font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1.5"><RotateCcw className="w-3.5 h-3.5" />Restore</button>
              </li>
            ))}
          </ul>
        )}
      </div>

        </div>
      )}

      {tab === 'source' && (
        <div {...capsuleTabPanelProps('upd', 'source')}>
      {/* Source */}
      <div className={`${card} p-5 space-y-4`}>
        <div>
          <h3 className="font-heading font-bold text-slate-900 flex flex-wrap items-center gap-2">Update source{isDefault && <span className="inline-flex items-center whitespace-nowrap shrink-0 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Default</span>}</h3>
          <p className="text-xs text-slate-500 mt-0.5">Already set up for the official Sitelift repository. Change it only if you use a fork or another branch. Public repositories need no token.</p>
        </div>
        <div>
          <label className={label} htmlFor="upd-repo">GitHub repository</label>
          <input id="upd-repo" className={input} placeholder="owner/repository or https://github.com/owner/repository" value={form.repo} onChange={e => setForm({ ...form, repo: e.target.value })} />
        </div>
        <div>
          <span className={label}>Update from</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {([['commit', GitBranch, 'Latest commit on a branch', 'Installs the newest commit of a branch (default).'], ['release', Tag, 'Latest release', 'Installs the newest published release.']] as const).map(([v, Icon, t, d]) => (
              <button key={v} type="button" onClick={() => setForm({ ...form, mode: v })} className={`text-left p-3 rounded-xl border-2 transition ${form.mode === v ? 'border-[#101ec5] bg-[#101ec5]/5' : 'border-slate-200 hover:border-slate-300'}`}>
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900"><Icon className="w-4 h-4 text-[#101ec5]" />{t}</div>
                <div className="text-xs text-slate-500 mt-0.5">{d}</div>
              </button>
            ))}
          </div>
        </div>
        {form.mode === 'commit' ? (
          <div>
            <label className={label} htmlFor="upd-branch">Branch</label>
            <input id="upd-branch" className={input} placeholder={d?.branch || 'main'} value={form.branch} onChange={e => setForm({ ...form, branch: e.target.value })} />
            <p className="text-[11px] text-slate-500 mt-1">The branch must contain the built app in its <code className="px-1 bg-slate-100 rounded">release/</code> folder.</p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:mt-6"><input type="checkbox" checked={form.prerelease} onChange={e => setForm({ ...form, prerelease: e.target.checked })} className="rounded" />Include pre-releases</label>
            <div>
              <label className={label} htmlFor="upd-asset">Release file name contains <span className="font-normal text-slate-400">(optional)</span></label>
              <input id="upd-asset" className={input} placeholder="zip" value={form.assetPattern} onChange={e => setForm({ ...form, assetPattern: e.target.value })} />
            </div>
          </div>
        )}
        <div>
          <label className={label} htmlFor="upd-token"><Lock className="w-3 h-3 inline mr-1" />Access token <span className="font-normal text-slate-400">(private repositories only)</span></label>
          <input id="upd-token" type="password" autoComplete="off" className={input} placeholder={cfg?.hasToken ? `Saved ${cfg.tokenHint}. Paste a new token to replace it` : 'github_pat_…'} value={form.token} onChange={e => setForm({ ...form, token: e.target.value })} />
          <p className="text-[11px] text-slate-500 mt-1">
            Create a <a className="text-[#101ec5] font-semibold underline" href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noreferrer">fine-grained token</a> with access to only this repository and <strong>Contents: Read-only</strong>. It stays on your server and is never shown again.
            {cfg?.hasToken && <> <button type="button" onClick={removeToken} className="text-rose-600 font-semibold underline">Remove token</button></>}
          </p>
          <p className="text-[11px] text-slate-500 mt-1.5 p-2 bg-slate-50 border border-slate-200 rounded-lg">
            <strong className="text-slate-700">Automatic scheduling:</strong> also give the token <strong>Secrets: Read and write</strong> and <strong>Actions: Read and write</strong>.
            Sitelift then saves its cron URL as the repository secret <code className="px-1 bg-white border border-slate-200 rounded">SITELIFT_CRON_URL</code>, and the included workflow runs the scheduler every hour through GitHub Actions. Status is shown under Logs, Sync &amp; Cron.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button onClick={() => save()} disabled={!!busy || !dirty} className="px-4 py-2 rounded-lg bg-[#101ec5] text-white text-sm font-bold hover:bg-[#0c17a0] disabled:opacity-40">{busy === 'save' ? 'Saving…' : 'Save source'}</button>
          {d && !isDefault && (
            <button type="button" onClick={useDefaults} disabled={!!busy} className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-2"><Undo2 className="w-4 h-4" />Use default source</button>
          )}
        </div>
      </div>

        </div>
      )}

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={() => setConfirm(null)} onKeyDown={e => e.key === 'Escape' && setConfirm(null)}>
          <div role="dialog" aria-modal="true" className="bg-white rounded-2xl w-full max-w-md p-5 space-y-3 shadow-2xl" onClick={e => e.stopPropagation()}>
            <h3 className="font-heading font-bold text-slate-900">{confirm.kind === 'install' ? `Install ${latest?.version || 'update'}?` : 'Restore this backup?'}</h3>
            <p className="text-sm text-slate-600">{confirm.kind === 'install' ? 'Sitelift backs up the current version, downloads the update from GitHub and replaces the app files. Your data is not touched. This usually takes under a minute.' : 'The app files are replaced with the backup. A backup of the current version is taken first, and your data is not touched.'}</p>
            <div className="flex justify-end gap-2 pt-1">
              <button autoFocus onClick={() => setConfirm(null)} className="px-4 py-2 rounded-lg border border-slate-300 text-sm font-bold">Cancel</button>
              <button onClick={() => (confirm.kind === 'install' ? install() : rollback(confirm.id))} className="px-4 py-2 rounded-lg bg-black text-white text-sm font-bold">{confirm.kind === 'install' ? 'Install' : 'Restore'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
