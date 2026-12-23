import React, { useMemo, useState } from 'react';
import { Ban, Plus, Search, X } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpCompetitor, CmpEstimate, CmpSample, CmpSampleItem, CmpSettings, CmpWeightMode } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { ALL_COUNTRIES } from '../../data/geoConstants';
import { RunCard } from './RunCard';
import { SamplePreview, WEIGHT_OPTIONS } from './SamplePreview';
import { ExternalSetup } from './ExternalSetup';
import { Card, MoreButton, Notice, Pill, SortTh, SourceBadge, Spinner, Toggle, WeightsBadge, btnGhost, btnPrimary, input, label, num, pct, tdc, thc, usePaged, useSort, weightFootnote, weightMark, weightTitle } from './ui';

const MAX = 10;
const cleanDomain = (v: string) => {
  const h = v.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\d?\./, '');
  return /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(h) ? h : '';
};
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const lines = (s: string) => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);

type Draft = Pick<CmpSettings, 'country' | 'language' | 'device' | 'sampleSize' | 'depth' | 'useTracked' | 'useGsc' | 'includeBrand' | 'gscDays' | 'weightMode'> & { manual: string; excluded: string };
const toDraft = (s: CmpSettings): Draft => ({ country: s.country, language: s.language, device: s.device, sampleSize: s.sampleSize, depth: s.depth, useTracked: s.useTracked, useGsc: s.useGsc, includeBrand: s.includeBrand, gscDays: s.gscDays, weightMode: s.weightMode, manual: s.manualKeywords.join('\n'), excluded: s.excludedKeywords.join('\n') });

export const SetupTab: React.FC<TabProps> = (props: TabProps) => {
  if (props.data.scope === 'external' || props.website.external) return <ExternalSetup {...props} />;
  return <ProjectSetup {...props} />;
};

const ProjectSetup: React.FC<TabProps> = (props: TabProps) => {
  const { data, setData, website, reload, color } = props;
  const s = data.settings;
  const can = data.canRun;
  const [draft, setDraft] = useState<Draft>(() => toDraft(s));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(s));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [sample, setSample] = useState<{ sample: CmpSample; estimate: CmpEstimate | null } | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const [newDomain, setNewDomain] = useState('');
  const [showIgnored, setShowIgnored] = useState(false);
  const up = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }));

  const saveSettings = async (patch: Partial<CmpSettings>) => {
    setSaving(true);
    setErr('');
    try {
      const r = await competitorsApi.saveSettings(website.id, patch);
      setData(d => (d ? { ...d, settings: r.settings, curve: r.curve } : d));
      return r.settings;
    } catch (e) {
      setErr(errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  const saveDraft = async () => {
    const r = await saveSettings({ country: draft.country, language: draft.language, device: draft.device, sampleSize: draft.sampleSize, depth: draft.depth, useTracked: draft.useTracked, useGsc: draft.useGsc, includeBrand: draft.includeBrand, gscDays: draft.gscDays, weightMode: draft.weightMode, manualKeywords: lines(draft.manual), excludedKeywords: lines(draft.excluded) });
    if (r) {
      setDraft(toDraft(r));
      setSample(null);
    }
    return !!r;
  };
  const setCompetitors = async (list: CmpCompetitor[], dismissed?: string[]) => {
    const r = await saveSettings({ competitors: list, ...(dismissed ? { dismissed } : {}) });
    if (r) reload();
  };
  const addDomain = (domain: string, source: CmpCompetitor['source'], name = '') => {
    const d = cleanDomain(domain);
    if (!d) return setErr('Enter a valid domain such as example.com.');
    if (d === data.siteDomain) return setErr('That is your own website.');
    if (s.competitors.some(c => c.domain === d)) return;
    if (s.competitors.length >= MAX) return setErr(`Pick up to ${MAX} competitors. Remove one first.`);
    setCompetitors([...s.competitors, { domain: d, name, source, addedAt: new Date().toISOString() }]);
  };
  const loadSample = async () => {
    setLoadingSample(true);
    setErr('');
    try {
      const r = await competitorsApi.sample(website.id, true);
      setSample(r);
      return r;
    } catch (e) {
      setErr(errorMessage(e));
      return null;
    } finally {
      setLoadingSample(false);
    }
  };
  const beforeRun = async () => {
    return !dirty || saveDraft(); // no paid run with the old settings when saving failed
  };
  const excludeKeyword = (k: string) => {
    const next = Array.from(new Set([...lines(draft.excluded), k]));
    up('excluded', next.join('\n'));
    setSample(x => (x ? { ...x, sample: { ...x.sample, items: x.sample.items.filter(i => i.key !== k) } } : x));
  };

  // Suggestions from the latest run and the business profile.
  const disc = data.analysis?.discovered || [];
  const suggestions = disc.filter(d => !d.isSite && !d.inSet && !d.dismissed && (showIgnored || !d.ignored)).slice(0, 15);
  const business = (website.business?.competitors || []).map(raw => {
    const d = cleanDomain(raw);
    if (d) return { raw, domain: d, guess: false };
    const sl = slug(raw);
    const m = sl.length >= 3 ? disc.find(x => slug(x.domain.split('.')[0]).includes(sl) || sl.includes(slug(x.domain.split('.')[0]))) : undefined;
    return { raw, domain: m?.domain || '', guess: !!m };
  });

  return (
    <div className="space-y-4">
      {!can && <Notice tone="info">Your access level can view the analysis but not change it or start runs (needs the "Sync and rank checks" permission).</Notice>}
      {err && <Notice tone="error">{err}</Notice>}

      <Card title="1. Competitor set" badge={<Pill>{s.competitors.length} of {MAX}</Pill>}>
        <p className="text-xs text-slate-500 mb-3">The domains you compare against. Changing the set recalculates the analysis from the stored results, without new searches. Subdomains count toward their domain.</p>
        {s.competitors.length === 0 ? <p className="text-xs text-slate-500 mb-3">None yet. Add them below{data.analysis ? ' or pick from the domains found in your search results' : ''}.</p> : (
          <ul className="flex flex-wrap gap-2 mb-3">
            {s.competitors.map(c => (
              <li key={c.domain} className="inline-flex items-center gap-1.5 border border-slate-200 rounded-full pl-2.5 pr-1 py-1 text-xs bg-white">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color(c.domain) }} aria-hidden="true" />
                <span className="font-semibold text-slate-900">{c.domain}</span>
                <span className="text-xs text-slate-500">{c.source === 'serp' ? 'from SERPs' : c.source === 'business' ? 'business profile' : 'added'}</span>
                {can && <button type="button" aria-label={`Remove ${c.domain}`} disabled={saving} className="p-0.5 rounded-full hover:bg-slate-100" onClick={() => setCompetitors(s.competitors.filter(x => x.domain !== c.domain))}><X className="w-3.5 h-3.5" /></button>}
              </li>
            ))}
          </ul>
        )}
        {can && (
          <form className="flex flex-col sm:flex-row gap-2 mb-4" onSubmit={e => { e.preventDefault(); addDomain(newDomain, 'manual'); setNewDomain(''); }}>
            <input className={input} placeholder="competitor.com" value={newDomain} onChange={e => setNewDomain(e.target.value)} aria-label="Competitor domain" />
            <button type="submit" className={btnGhost} disabled={!newDomain.trim() || saving || s.competitors.length >= MAX}><Plus className="w-3.5 h-3.5" />Add</button>
          </form>
        )}
        {business.length > 0 && (
          <div className="mb-4">
            <div className="text-xs font-bold text-slate-600 mb-1.5">From the business profile</div>
            <ul className="flex flex-wrap gap-2 text-xs">
              {business.map(b => {
                const inSet = !!b.domain && s.competitors.some(c => c.domain === b.domain);
                return (
                  <li key={b.raw} className="inline-flex items-center gap-1.5 border border-dashed border-slate-300 rounded-full px-2.5 py-1">
                    <span className="font-semibold">{b.raw}</span>
                    {b.domain ? <span className="text-slate-500">{b.guess ? `probably ${b.domain}` : ''}</span> : <span className="text-slate-500">no domain: add it by hand</span>}
                    {b.domain && can && !inSet && <button type="button" className="text-[#101ec5] font-bold underline" onClick={() => addDomain(b.domain, 'business', b.raw === b.domain ? '' : b.raw)}>Add</button>}
                    {inSet && <Pill tone="green">In set</Pill>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {data.analysis && (
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              <span className="text-xs font-bold text-slate-600">Found in your search results</span>
              <SourceBadge tag="third_party" detail={data.analysis.run.providerLabel} />
              <label className="text-xs text-slate-600 inline-flex items-center gap-1 sm:ml-auto"><input type="checkbox" checked={showIgnored} onChange={e => setShowIgnored(e.target.checked)} />Show marketplaces and directories</label>
            </div>
            {suggestions.length === 0 ? <p className="text-xs text-slate-500">No more suggestions.</p> : (
              <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
                <table className="w-full text-xs min-w-[520px]">
                  <thead className="bg-slate-50 border-b border-slate-200"><tr>
                    <th className="px-2.5 py-2 text-left text-xs uppercase text-slate-500">Domain</th>
                    <th className="px-2.5 py-2 text-right text-xs uppercase text-slate-500">Share of voice</th>
                    <th className="px-2.5 py-2 text-right text-xs uppercase text-slate-500">Keywords (top 10)</th>
                    <th className="px-2.5 py-2 text-right text-xs uppercase text-slate-500">Avg. pos.</th>
                    <th />
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {suggestions.map(d => (
                      <tr key={d.domain}>
                        <td className={tdc}><span className="font-semibold text-slate-900">{d.domain}</span>{d.ignored && <span className="ml-1.5"><Pill tone="amber">ignore list</Pill></span>}</td>
                        <td className={`${tdc} text-right font-mono`}>{pct(d.sov)}</td>
                        <td className={`${tdc} text-right font-mono`}>{d.keywords} ({d.top10})</td>
                        <td className={`${tdc} text-right font-mono`}>{num(d.avgPos, 1)}</td>
                        <td className={`${tdc} text-right whitespace-nowrap`}>
                          {can && <>
                            <button type="button" className="text-[#101ec5] font-bold underline mr-3 disabled:opacity-50" disabled={saving || s.competitors.length >= MAX} onClick={() => addDomain(d.domain, 'serp')}>Add</button>
                            <button type="button" className="text-slate-500 underline" disabled={saving} onClick={() => setCompetitors(s.competitors, [...s.dismissed, d.domain])}>Dismiss</button>
                          </>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {s.dismissed.length > 0 && can && <button type="button" className="text-xs text-slate-500 underline mt-2" onClick={() => setCompetitors(s.competitors, [])}>Show {s.dismissed.length} dismissed again</button>}
          </div>
        )}
      </Card>

      <Card title="2. Keyword sample and market">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div>
            <label className={label} htmlFor="cmp-country">Country</label>
            <select id="cmp-country" className={input} disabled={!can} value={draft.country} onChange={e => up('country', e.target.value)}>
              {ALL_COUNTRIES.map(c => <option key={c.code} value={c.code.toLowerCase()}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="cmp-lang">Language</label>
            <input id="cmp-lang" className={input} disabled={!can} value={draft.language} onChange={e => up('language', e.target.value.toLowerCase())} placeholder="en" />
          </div>
          <div>
            <label className={label} htmlFor="cmp-device">Device</label>
            <select id="cmp-device" className={input} disabled={!can} value={draft.device} onChange={e => up('device', e.target.value as any)}><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select>
          </div>
          <div>
            <label className={label} htmlFor="cmp-depth">Results per keyword</label>
            <select id="cmp-depth" className={input} disabled={!can} value={draft.depth} onChange={e => up('depth', Number(e.target.value))}>
              {[10, 20, 30, 50, 100].map(d => <option key={d} value={d}>Top {d}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="cmp-size">Sample size</label>
            <input id="cmp-size" type="number" min={10} max={500} step={10} className={input} disabled={!can} value={draft.sampleSize} onChange={e => up('sampleSize', Math.max(10, Math.min(500, Number(e.target.value) || 100)))} />
          </div>
        </div>
        <p className="text-xs text-slate-500 mt-2">Top 20 is needed to tell "not in the top 20" for gaps. On Serper every 10 results cost one credit per keyword, so top 20 costs 2. Some providers return fewer results than asked; gaps then say how deep the check went.</p>
        <div className="grid md:grid-cols-2 gap-4 mt-4">
          <div className="space-y-3">
            <Toggle checked={draft.useTracked} disabled={!can} onChange={v => up('useTracked', v)} label="Tracked keywords" hint="Active keywords from Keyword tracking." />
            <Toggle checked={draft.useGsc} disabled={!can} onChange={v => up('useGsc', v)} label="Top Search Console queries" hint="Non-brand queries with the most impressions fill the rest of the sample." />
            {draft.useGsc && (
              <div className="pl-9">
                <label className={label} htmlFor="cmp-days">Search Console window</label>
                <select id="cmp-days" className={input} disabled={!can} value={draft.gscDays} onChange={e => up('gscDays', Number(e.target.value))}><option value={28}>Last 28 days</option><option value={90}>Last 90 days</option><option value={180}>Last 180 days</option></select>
              </div>
            )}
            <Toggle checked={draft.includeBrand} disabled={!can} onChange={v => up('includeBrand', v)} label="Include brand keywords" hint="Off by default: your own brand searches inflate your share of voice." />
            <div>
              <label className={label} htmlFor="cmp-weight">Weight keywords by</label>
              <select id="cmp-weight" className={input} disabled={!can} value={draft.weightMode} onChange={e => up('weightMode', e.target.value as CmpWeightMode)}>
                {WEIGHT_OPTIONS.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs text-slate-500"><span>Now used:</span><WeightsBadge w={data.weights} /></div>
              {data.weights?.reason && <p className="text-xs text-slate-500 mt-1">{data.weights.reason}{data.integrations?.volume.source === 'none' && <> <a className="underline font-semibold text-[#101ec5]" href="#/settings?section=integrations">Connect a volume source</a>.</>}</p>}
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <label className={label} htmlFor="cmp-manual">Your own keywords (one per line)</label>
              <textarea id="cmp-manual" rows={4} className={input} disabled={!can} value={draft.manual} onChange={e => up('manual', e.target.value)} placeholder={'control valve manufacturer\nglobe valve price'} />
            </div>
            <div>
              <label className={label} htmlFor="cmp-excl">Never sample (one per line)</label>
              <textarea id="cmp-excl" rows={3} className={input} disabled={!can} value={draft.excluded} onChange={e => up('excluded', e.target.value)} />
            </div>
          </div>
        </div>
        {can && (
          <div className="flex flex-wrap gap-2 mt-4">
            <button type="button" className={btnPrimary} disabled={!dirty || saving} onClick={saveDraft}>{saving ? 'Saving...' : 'Save changes'}</button>
            <button type="button" className={btnGhost} disabled={loadingSample} onClick={async () => { if (await beforeRun()) loadSample(); }}><Search className="w-3.5 h-3.5" />Preview the sample</button>
            {dirty && <span className="text-xs text-amber-700 self-center">Unsaved changes</span>}
          </div>
        )}
        {loadingSample && <div className="mt-3"><Spinner label="Building the sample from your keywords and Search Console..." /></div>}
        {sample && <SamplePreview sample={sample.sample} onExclude={can ? excludeKeyword : undefined} />}
      </Card>

      <RunCard {...props} step={3} beforeRun={beforeRun} />
    </div>
  );
};
