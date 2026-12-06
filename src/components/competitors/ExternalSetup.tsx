import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Plus, Search, Sparkles, X } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpCompetitor, CmpEstimate, CmpSample, CmpSettings, CmpSuggest, CmpSuggestCandidate, CmpSuggestSource, CmpWeightMode } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { ALL_COUNTRIES } from '../../data/geoConstants';
import { RunCard } from './RunCard';
import { SamplePreview, WEIGHT_OPTIONS } from './SamplePreview';
import { Card, MoreButton, Notice, Pill, SourceBadge, Spinner, WeightsBadge, btnGhost, btnPrimary, input, label, num, pct, tdc, thc, usePaged, when } from './ui';

const MAX = 10;
const MAX_KEYWORDS = 200;
const cleanDomain = (v: string) => {
  const h = v.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\d?\./, '');
  return /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/.test(h) ? h : '';
};
const root = (d: string) => d.replace(/^www\d?\./, '').split('.').slice(-2).join('.');
const lines = (s: string) => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
const uniq = (list: string[]) => {
  const seen = new Set<string>();
  return list.filter(k => { const n = norm(k); if (!n || seen.has(n)) return false; seen.add(n); return true; });
};

const SOURCE_LABEL: Record<CmpSuggestSource, string> = { saved: 'Saved', ads: 'Google Ads', title: 'Title', h1: 'H1', h2: 'H2', nav: 'Menu', autocomplete: 'Autocomplete' };

type Draft = Pick<CmpSettings, 'country' | 'language' | 'device' | 'sampleSize' | 'depth' | 'weightMode'> & { manual: string; excluded: string };
const toDraft = (s: CmpSettings): Draft => ({ country: s.country, language: s.language, device: s.device, sampleSize: s.sampleSize, depth: s.depth, weightMode: s.weightMode, manual: s.manualKeywords.join('\n'), excluded: s.excludedKeywords.join('\n') });

/** Setup for a research website ("Any website"): keywords and competitors are saved on the website record. */
export const ExternalSetup: React.FC<TabProps> = (props: TabProps) => {
  const { data, setData, website, reload, color } = props;
  const s = data.settings;
  const can = data.canRun;
  const t = data.target;
  const maxSample = data.limits?.maxSample || 100;
  const [draft, setDraft] = useState<Draft>(() => toDraft(s));
  const dirty = JSON.stringify(draft) !== JSON.stringify(toDraft(s));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [sug, setSug] = useState<CmpSuggest | null>(null);
  const [sugBusy, setSugBusy] = useState(false);
  const [sugErr, setSugErr] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sample, setSample] = useState<{ sample: CmpSample; estimate: CmpEstimate | null } | null>(null);
  const [loadingSample, setLoadingSample] = useState(false);
  const up = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(d => ({ ...d, [k]: v }));
  const list = lines(draft.manual);
  const inList: Set<string> = useMemo(() => new Set(list.map(norm)), [draft.manual]);

  // Stored suggestions (from an earlier visit), without new requests.
  useEffect(() => {
    let live = true;
    competitorsApi.suggestions(website.id).then(r => { if (live && r.suggest) setSug(r.suggest); }).catch(() => undefined);
    return () => { live = false; };
  }, [website.id]);

  const saveSettings = async (patch: Partial<CmpSettings>, msg = '') => {
    setSaving(true);
    setErr('');
    setOk('');
    try {
      const r = await competitorsApi.saveSettings(website.id, patch);
      setData(d => (d ? { ...d, settings: r.settings, curve: r.curve } : d));
      if (msg) setOk(msg);
      return r.settings;
    } catch (e) {
      setErr(errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  const saveDraft = async () => {
    const r = await saveSettings({
      country: draft.country, language: draft.language, device: draft.device, sampleSize: draft.sampleSize, depth: draft.depth, weightMode: draft.weightMode,
      manualKeywords: uniq(list).slice(0, MAX_KEYWORDS), excludedKeywords: lines(draft.excluded)
    }, 'Saved to the research website. Market analysis uses the same keywords and competitors.');
    if (r) {
      setDraft(toDraft(r));
      setSample(null);
      reload();
    }
    return !!r;
  };
  const setCompetitors = async (next: CmpCompetitor[], dismissed?: string[]) => {
    const r = await saveSettings({ competitors: next, ...(dismissed ? { dismissed } : {}) });
    if (r) reload();
  };
  const addDomain = (domain: string, source: CmpCompetitor['source']) => {
    const d = cleanDomain(domain);
    if (!d) return setErr('Enter a valid domain such as example.com.');
    if (root(d) === root(data.siteDomain)) return setErr('That is the website you are analysing.');
    if (s.competitors.some(c => c.domain === d)) return;
    if (s.competitors.length >= MAX) return setErr(`Pick up to ${MAX} competitors. Remove one first.`);
    setCompetitors([...s.competitors, { domain: d, name: '', source, addedAt: new Date().toISOString() }]);
  };
  const runSuggest = async (refresh: boolean) => {
    setSugBusy(true);
    setSugErr('');
    try {
      const r = await competitorsApi.suggest(website.id, refresh);
      setSug(r.suggest);
      setPicked(new Set(r.suggest.candidates.filter(c => c.recommended && !inList.has(c.key)).map(c => c.key)));
    } catch (e) {
      setSugErr(errorMessage(e));
    } finally {
      setSugBusy(false);
    }
  };
  const addPicked = (replace: boolean) => {
    if (!sug) return;
    const chosen = sug.candidates.filter(c => picked.has(c.key)).map(c => c.keyword);
    const next = uniq(replace ? chosen : [...list, ...chosen]).slice(0, MAX_KEYWORDS);
    up('manual', next.join('\n'));
    setPicked(new Set());
  };
  const loadSample = async () => {
    if (dirty && !(await saveDraft())) return;
    setLoadingSample(true);
    setErr('');
    try {
      setSample(await competitorsApi.sample(website.id, true));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setLoadingSample(false);
    }
  };
  const excludeKeyword = (k: string) => {
    up('excluded', Array.from(new Set([...lines(draft.excluded), k])).join('\n'));
    setSample(x => (x ? { ...x, sample: { ...x.sample, items: x.sample.items.filter(i => i.key !== k) } } : x));
  };

  const disc = (data.analysis?.discovered || []).filter(d => !d.isSite && !d.inSet && !d.dismissed && !d.ignored).slice(0, 15);
  const hiddenSaved = Math.max(0, (s.savedCompetitors || 0) - s.competitors.length);
  const willSearch = Math.min(list.length, draft.sampleSize);

  return (
    <div className="space-y-4">
      {!can && <Notice tone="info">{t && !t.canEdit ? 'Only the person who added this research website, or an Administrator, can change it and start runs.' : 'Your access level can view the analysis but not change it or start runs (needs the "Sync and rank checks" permission).'}</Notice>}
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="ok">{ok}</Notice>}

      <Notice tone="info">
        Research website: {t?.domain || data.siteDomain}. There is no Search Console, keyword tracking or scheduler here. The keyword list and competitors below are saved on the website record, so they are the same in Market analysis and for everyone who can open it.
      </Notice>

      <Card title="1. Keywords and market" badge={<Pill>{list.length} of {MAX_KEYWORDS}</Pill>}>
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <div>
            <label className={label} htmlFor="cx-country">Country</label>
            <select id="cx-country" className={input} disabled={!can} value={draft.country} onChange={e => up('country', e.target.value)}>
              {ALL_COUNTRIES.map(c => <option key={c.code} value={c.code.toLowerCase()}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="cx-lang">Language</label>
            <input id="cx-lang" className={input} disabled={!can} value={draft.language} onChange={e => up('language', e.target.value.toLowerCase())} placeholder="en" />
          </div>
          <div>
            <label className={label} htmlFor="cx-device">Device</label>
            <select id="cx-device" className={input} disabled={!can} value={draft.device} onChange={e => up('device', e.target.value as any)}><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select>
          </div>
          <div>
            <label className={label} htmlFor="cx-depth">Results per keyword</label>
            <select id="cx-depth" className={input} disabled={!can} value={draft.depth} onChange={e => up('depth', Number(e.target.value))}>
              {[10, 20, 30, 50, 100].map(d => <option key={d} value={d}>Top {d}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="cx-size">Keywords per run (max {maxSample})</label>
            <input id="cx-size" type="number" min={10} max={maxSample} step={10} className={input} disabled={!can} value={draft.sampleSize} onChange={e => up('sampleSize', Math.max(10, Math.min(maxSample, Number(e.target.value) || 60)))} />
          </div>
        </div>

        <div className="grid lg:grid-cols-2 gap-4 mt-4">
          <div>
            <label className={label} htmlFor="cx-manual">Keyword list (one per line)</label>
            <textarea id="cx-manual" rows={10} className={`${input} font-mono`} disabled={!can} value={draft.manual} onChange={e => up('manual', e.target.value)} placeholder={'industrial valves\nball valve supplier'} />
            <p className="text-xs text-slate-500 mt-1">A run searches the first {draft.sampleSize} keywords of the list ({willSearch} now). Order matters: put the most important first. {list.length > MAX_KEYWORDS && <span className="text-rose-700">Only the first {MAX_KEYWORDS} are kept.</span>}</p>
          </div>
          <div className="space-y-3">
            <div>
              <label className={label} htmlFor="cx-weight">Weight keywords by</label>
              <select id="cx-weight" className={input} disabled={!can} value={draft.weightMode === 'gsc' ? 'auto' : draft.weightMode} onChange={e => up('weightMode', e.target.value as CmpWeightMode)}>
                <option value="auto">Automatic (search volume when connected, else equal)</option>
                {WEIGHT_OPTIONS.filter(o => o.ext).map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-xs text-slate-500"><span>Now used:</span><WeightsBadge w={data.weights} /></div>
              {data.weights?.reason && <p className="text-xs text-slate-500 mt-1">{data.weights.reason}</p>}
              {data.integrations?.volume.source === 'none' && <p className="text-xs text-slate-500 mt-1"><a className="underline font-semibold text-[#101ec5]" href="#/settings?section=integrations">Connect Google Ads or Bing</a> to weight keywords by search volume.</p>}
            </div>
            <div>
              <label className={label} htmlFor="cx-excl">Never sample (one per line)</label>
              <textarea id="cx-excl" rows={3} className={input} disabled={!can} value={draft.excluded} onChange={e => up('excluded', e.target.value)} />
            </div>
          </div>
        </div>
        {can && (
          <div className="flex flex-wrap gap-2 mt-4">
            <button type="button" className={btnPrimary} disabled={!dirty || saving} onClick={saveDraft}>{saving ? 'Saving...' : 'Save to the website'}</button>
            <button type="button" className={btnGhost} disabled={loadingSample || saving} onClick={loadSample}><Search className="w-3.5 h-3.5" />Preview the sample</button>
            {dirty && <span className="text-xs text-amber-700 self-center">Unsaved changes</span>}
          </div>
        )}
        {loadingSample && <div className="mt-3"><Spinner label="Building the sample and looking up volumes..." /></div>}
        {sample && <SamplePreview sample={sample.sample} onExclude={can ? excludeKeyword : undefined} />}

        <div className="mt-5 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-heading font-bold text-sm text-slate-900">Keyword suggestions</h4>
            {sug && <SourceBadge tag={sug.method === 'google_ads' ? 'third_party' : 'measured'} detail={sug.method === 'google_ads' ? 'Google Ads keyword ideas' : 'website pages + Google autocomplete'} />}
            {sug && <span className="text-xs text-slate-500">{when(sug.generatedAt)}</span>}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {data.integrations?.ads
              ? 'Google Ads is connected: suggestions are keyword ideas for this domain, with monthly search volumes. Saved keywords stay first.'
              : 'Read from the home page and up to 5 key pages (titles, H1 and H2 headings, menu labels), then expanded with Google autocomplete. Saved keywords stay first.'}
            {!data.integrations?.ads && <> <a className="underline font-semibold text-[#101ec5]" href="#/settings?section=integrations">Connect Google Ads</a> for keyword ideas with search volumes.</>}
          </p>
          {can && (
            <div className="flex flex-wrap gap-2 mt-2">
              <button type="button" className={sug ? btnGhost : btnPrimary} disabled={sugBusy} onClick={() => runSuggest(!!sug)}><Sparkles className="w-3.5 h-3.5" />{sug ? 'Suggest again' : 'Suggest keywords'}</button>
            </div>
          )}
          {sugBusy && <div className="mt-3"><Spinner label="Reading the website and collecting suggestions (up to a minute)..." /></div>}
          {sugErr && <Notice tone="error" className="mt-3">{sugErr}</Notice>}
          {sug && !sugBusy && <SuggestTable sug={sug} picked={picked} setPicked={setPicked} inList={inList} can={can} onAdd={addPicked} />}
        </div>
      </Card>

      <Card title="2. Competitors" badge={<Pill>{s.competitors.length} of {MAX}</Pill>}>
        <p className="text-xs text-slate-500 mb-3">Domains to compare against, saved on the research website. Changing the set recalculates the analysis from the stored results, without new searches.</p>
        {hiddenSaved > 0 && <Notice tone="info" className="mb-3">The website record lists {s.savedCompetitors} competitors; the first {MAX} are analysed. The others stay saved.</Notice>}
        {s.competitors.length === 0 ? <p className="text-xs text-slate-500 mb-3">None yet. Add them below, or run first: the run lists the domains that rank for these keywords.</p> : (
          <ul className="flex flex-wrap gap-2 mb-3">
            {s.competitors.map(c => (
              <li key={c.domain} className="inline-flex items-center gap-1.5 border border-slate-200 rounded-full pl-2.5 pr-1 py-1 text-xs bg-white max-w-full">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: color(c.domain) }} aria-hidden="true" />
                <span className="font-semibold text-slate-900 truncate">{c.domain}</span>
                <span className="text-xs text-slate-500 whitespace-nowrap shrink-0">{c.source === 'serp' ? 'from SERPs' : 'saved'}</span>
                {can && <button type="button" aria-label={`Remove ${c.domain}`} disabled={saving} className="p-0.5 rounded-full hover:bg-slate-100 shrink-0" onClick={() => setCompetitors(s.competitors.filter(x => x.domain !== c.domain))}><X className="w-3.5 h-3.5" /></button>}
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
        <div className="flex flex-wrap items-center gap-2 mb-1.5">
          <span className="text-xs font-bold text-slate-600">Found in the search results</span>
          {data.analysis && <SourceBadge tag="third_party" detail={data.analysis.run.providerLabel} />}
        </div>
        {!data.analysis ? <p className="text-xs text-slate-500">Domains that rank for these keywords appear here after the first run.</p> : disc.length === 0 ? <p className="text-xs text-slate-500">No more suggestions.</p> : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
            <table className="w-full text-xs min-w-[480px]">
              <thead className="bg-slate-50 border-b border-slate-200"><tr>
                <th className={`${thc} text-left`}>Domain</th>
                <th className={`${thc} text-right`}>Share of voice</th>
                <th className={`${thc} text-right`}>Keywords (top 10)</th>
                <th className={`${thc} text-right`}>Avg. pos.</th>
                <th />
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {disc.map(d => (
                  <tr key={d.domain}>
                    <td className={`${tdc} font-semibold text-slate-900`}>{d.domain}</td>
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
      </Card>

      <RunCard {...props} step={3} beforeRun={async () => (dirty ? saveDraft() : true)} blocked={list.length === 0 && !dirty ? 'Add keywords to the list first (or use the suggestions), then save.' : undefined} />

      {t && <p className="text-xs text-slate-500 flex items-center gap-1"><ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /><a className="underline" href={t.url} target="_blank" rel="noopener noreferrer">{t.url}</a></p>}
    </div>
  );
};

const SuggestTable: React.FC<{ sug: CmpSuggest; picked: Set<string>; setPicked: (s: Set<string>) => void; inList: Set<string>; can: boolean; onAdd: (replace: boolean) => void }> = ({ sug, picked, setPicked, inList, can, onAdd }) => {
  const [q, setQ] = useState('');
  const rows: CmpSuggestCandidate[] = useMemo(() => sug.candidates.filter(c => !q || c.keyword.includes(q.toLowerCase())), [sug, q]);
  const { shown, more, left } = usePaged(rows, 60);
  const toggle = (k: string) => { const n = new Set(picked); n.has(k) ? n.delete(k) : n.add(k); setPicked(n); };
  const volLabel = sug.volume.source !== 'none' ? sug.volume.label : '';
  const okPages = sug.pages.filter(p => p.status === 200).length;
  return (
    <div className="mt-3">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className="font-bold text-slate-900">{sug.candidates.length} suggestions</span>
        {sug.pages.length > 0 && <Pill title={sug.pages.map(p => `${p.url} (${p.status || p.error})`).join('\n')}>{okPages} of {sug.pages.length} pages read</Pill>}
        <span className="inline-flex flex-wrap items-center gap-1">Volume: {volLabel ? <SourceBadge tag="third_party" detail={volLabel.replace(/^Third party:\s*/i, '')} /> : <span>n/a (no volume source connected)</span>}</span>
      </div>
      {sug.notes.map(n => <Notice key={n} tone="info" className="mt-2">{n}</Notice>)}
      {sug.candidates.length > 0 && (
        <>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 mt-3">
            <input className={`${input} sm:max-w-xs`} placeholder="Search the suggestions" value={q} onChange={e => setQ(e.target.value)} aria-label="Search the suggestions" />
            {can && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={btnGhost} onClick={() => setPicked(new Set(sug.candidates.filter(c => c.recommended && !inList.has(c.key)).map(c => c.key)))}>Select recommended</button>
                <button type="button" className={btnGhost} disabled={picked.size === 0} onClick={() => setPicked(new Set())}>Clear</button>
                <button type="button" className={btnPrimary} disabled={picked.size === 0} onClick={() => onAdd(false)}><Plus className="w-3.5 h-3.5" />Add {picked.size} to the list</button>
                <button type="button" className={btnGhost} disabled={picked.size === 0} onClick={() => onAdd(true)}>Replace the list</button>
              </div>
            )}
          </div>
          <div className="overflow-x-auto mt-2 border border-slate-200 rounded-xl max-h-[520px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-[1]"><tr>
                <th className={`${thc} w-8`}><span className="sr-only">Pick</span></th>
                <th className={`${thc} text-left`}>Keyword</th>
                <th className={`${thc} text-right`}>Volume</th>
                <th className={`${thc} text-left`}>Found in</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(c => {
                  const listed = inList.has(c.key);
                  return (
                    <tr key={c.key} className={picked.has(c.key) ? 'bg-blue-50/50' : ''}>
                      <td className={tdc}><input type="checkbox" className="w-4 h-4 accent-[#101ec5]" aria-label={`Pick ${c.keyword}`} disabled={!can || listed} checked={listed || picked.has(c.key)} onChange={() => toggle(c.key)} /></td>
                      <td className={`${tdc} max-w-[260px]`}>
                        <span className="inline-flex items-center gap-1.5 max-w-full">
                          <span className="font-semibold text-slate-900 truncate" title={c.from || c.keyword}>{c.keyword}</span>
                          {listed && <Pill tone="green">In list</Pill>}
                          {!listed && c.recommended && <Pill tone="yellow">Recommended</Pill>}
                        </span>
                      </td>
                      <td className={`${tdc} text-right font-mono`}>{num(c.volume)}</td>
                      <td className={tdc}><span className="flex flex-wrap gap-1">{c.sources.map(x => <Pill key={x}>{SOURCE_LABEL[x] || x}</Pill>)}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreButton onClick={more} left={left} />
          <p className="text-xs text-slate-500 mt-2">{sug.methodLabel}. Recommended: the first {sug.sampleSize} by source and volume. Picked keywords go into the list above; save to keep them.</p>
        </>
      )}
    </div>
  );
};
