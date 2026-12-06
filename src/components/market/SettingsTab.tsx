import React, { useState } from 'react';
import { Loader2, Save, Settings2 } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { saveMarketSettings } from '../../services/marketApi';
import { errorMessage } from '../../services/api';
import { Note, Section, btnGhost, btnPrimary, inputCls } from './ui';

const Field: React.FC<{ label: string; hint?: string; children: React.ReactNode; htmlFor?: string }> = ({ label, hint, children, htmlFor }) => (
  <div className="space-y-1">
    <label htmlFor={htmlFor} className="block text-xs font-bold text-slate-600">
      {label}
    </label>
    {children}
    {hint && <p className="text-xs text-slate-500 leading-snug">{hint}</p>}
  </div>
);

export const SettingsTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const s = m.settings!;
  const [f, setF] = useState({
    country: s.country,
    language: s.language,
    schedule: s.schedule,
    targetPosition: s.targetPosition,
    maxSeeds: s.maxSeeds,
    maxSuggestRequests: s.maxSuggestRequests,
    maxSerpRequests: s.maxSerpRequests,
    dataforseoMaxKeywords: s.dataforseoMaxKeywords,
    dataforseoLogin: s.dataforseo.login,
    dataforseoPassword: '',
    seSite: s.seSite || 'stackoverflow',
    demandMaxKeywords: s.demandMaxKeywords ?? 100
  });
  const ext = m.external;
  const integ = m.integrations;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ro = !m.canRun;
  const up = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.type === 'number' ? +e.target.value : e.target.value });

  const save = async (extra: { clearDataforseo?: boolean } = {}) => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await saveMarketSettings(m.website.id, { ...f, seSite: f.seSite.trim().toLowerCase(), schedule: (ext ? 'off' : f.schedule) as 'off' | 'monthly', ...extra });
      m.patchServer({ settings: next });
      setF({ ...f, dataforseoPassword: '', dataforseoLogin: next.dataforseo.login });
      setMsg({ ok: true, text: 'Saved.' });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e, 'Could not save.') });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      icon={Settings2}
      title="Market analysis settings"
      subtitle={ext ? 'Saved on the server for this research website. Country and language start from the research website.' : 'Saved on the server for this project and used by everyone on it.'}
    >
      {ro && <Note>Your access level can view these settings but not change them.</Note>}
      <fieldset disabled={ro || busy} className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        <Field label="Country" htmlFor="mk-country" hint="Two-letter code for autocomplete, SERP and Google Ads volumes (e.g. us, gb, in).">
          <input id="mk-country" value={f.country} onChange={up('country')} maxLength={2} className={`${inputCls} w-full uppercase`} />
        </Field>
        <Field label="Language" htmlFor="mk-lang" hint="e.g. en, de, fr.">
          <input id="mk-lang" value={f.language} onChange={up('language')} maxLength={5} className={`${inputCls} w-full`} />
        </Field>
        {!ext && (
          <Field label="Opportunity target position" htmlFor="mk-target" hint="The position the opportunity model assumes you could reach.">
            <select id="mk-target" value={f.targetPosition} onChange={up('targetPosition')} className={`${inputCls} w-full`}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(n => (
                <option key={n} value={n}>
                  Position {n}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!ext && (
          <Field label="Monthly refresh" htmlFor="mk-sched" hint="The server scheduler refetches 16 months of Search Console tables once a month (no credits used).">
            <select id="mk-sched" value={f.schedule} onChange={up('schedule')} className={`${inputCls} w-full`}>
              <option value="off">Off (refresh by hand)</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
        )}
        <Field label="Keywords per demand run" htmlFor="mk-demand-max" hint={`20 to 300. Seeds plus autocomplete and Google Ads ideas, looked up in ${integ?.volumeSource === 'bing' ? 'Bing (about 1 per second)' : integ?.volumeSource === 'google_ads' ? 'Google Ads' : 'Google Ads or Bing when connected'}.`}>
          <input id="mk-demand-max" type="number" min={20} max={300} value={f.demandMaxKeywords} onChange={up('demandMaxKeywords')} className={`${inputCls} w-full`} />
        </Field>
        <Field label="Stack Exchange site" htmlFor="mk-se-site" hint={integ?.stackexchange ? 'Where question ideas come from, e.g. stackoverflow, diy, money, cooking.' : 'Stack Exchange is switched off in Settings > Integrations.'}>
          <input id="mk-se-site" value={f.seSite} onChange={up('seSite')} maxLength={60} className={`${inputCls} w-full`} />
        </Field>
        <Field label="Seeds per run" htmlFor="mk-seeds-max" hint="1 to 25.">
          <input id="mk-seeds-max" type="number" min={1} max={25} value={f.maxSeeds} onChange={up('maxSeeds')} className={`${inputCls} w-full`} />
        </Field>
        <Field label="Autocomplete requests per run" htmlFor="mk-ac-max" hint="10 to 500. Google suggest runs at about 1 per second; Serper uses about 1 credit each.">
          <input id="mk-ac-max" type="number" min={10} max={500} value={f.maxSuggestRequests} onChange={up('maxSuggestRequests')} className={`${inputCls} w-full`} />
        </Field>
        <Field label="SERP requests per run" htmlFor="mk-serp-max" hint="0 to 50, one per seed, for People also ask.">
          <input id="mk-serp-max" type="number" min={0} max={50} value={f.maxSerpRequests} onChange={up('maxSerpRequests')} className={`${inputCls} w-full`} />
        </Field>
      </fieldset>

      <div className="border-t border-slate-100 pt-4 space-y-3">
        <div>
          <h3 className="font-heading text-xs font-bold text-slate-900">DataForSEO (optional, paid)</h3>
          <p className="text-xs text-slate-500">Google Ads search volumes and 12-month trends. Use your DataForSEO API login and API password (not your account password). The password is stored on the server and never sent back to the browser.</p>
        </div>
        <fieldset disabled={ro || busy} className="grid sm:grid-cols-3 gap-4">
          <Field label="API login" htmlFor="mk-dfs-login">
            <input id="mk-dfs-login" value={f.dataforseoLogin} onChange={up('dataforseoLogin')} autoComplete="off" className={`${inputCls} w-full`} />
          </Field>
          <Field label="API password" htmlFor="mk-dfs-pw" hint={s.dataforseo.configured ? `Saved (${s.dataforseo.passwordMasked}). Leave blank to keep it.` : 'Not set.'}>
            <input id="mk-dfs-pw" type="password" value={f.dataforseoPassword} onChange={up('dataforseoPassword')} autoComplete="new-password" placeholder={s.dataforseo.configured ? s.dataforseo.passwordMasked : ''} className={`${inputCls} w-full`} />
          </Field>
          <Field label="Keywords per run" htmlFor="mk-dfs-max" hint="1 to 1,000 (one request).">
            <input id="mk-dfs-max" type="number" min={1} max={1000} value={f.dataforseoMaxKeywords} onChange={up('dataforseoMaxKeywords')} className={`${inputCls} w-full`} />
          </Field>
        </fieldset>
      </div>

      {msg && <Note tone={msg.ok ? 'info' : 'error'}>{msg.text}</Note>}
      {!ro && (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => save()} disabled={busy} className={btnPrimary}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save settings
          </button>
          {s.dataforseo.configured && (
            <button type="button" onClick={() => window.confirm('Remove the saved DataForSEO login and password?') && save({ clearDataforseo: true })} disabled={busy} className={btnGhost}>
              Remove DataForSEO key
            </button>
          )}
        </div>
      )}
    </Section>
  );
};
