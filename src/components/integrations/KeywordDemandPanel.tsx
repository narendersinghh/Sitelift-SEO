import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Lightbulb, LineChart, BookOpen, RefreshCw, Plug } from 'lucide-react';
import { Keyword } from '../../types';
import { storage } from '../../services/storage';
import { can } from '../../services/permissions';
import { errorMessage } from '../../services/api';
import {
  integrationsApi, IntegrationsStatus, VolumeRow, AutocompleteResult, WikiResult, IdeasResult,
  toKeywordVolume, fmtVolume, fmtCompetition, fmtBid, NOT_CONNECTED_HINT, AutocompleteSource,
} from '../../services/integrationsApi';
import { MiniTrend, SourcePill } from './VolumeBits';
import { TrendsEmbed } from './TrendsEmbed';

/*
 * Keyword research window, Overview tab: search volume, competition and bids for the keyword
 * (Google Ads or Bing), volumes for suggested keywords, extra autocomplete chips, Google Trends
 * and Wikipedia interest. Everything here is optional and comes from Settings > Integrations.
 */

const SOURCE_NAMES: Record<string, string> = { google: 'Google', youtube: 'YouTube', bing: 'Bing', duckduckgo: 'DuckDuckGo', amazon: 'Amazon' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STALE_MS = 30 * 86400_000;
type AcSource = AutocompleteResult['sources'][string];
const acEntries = (r: AutocompleteResult) => Object.keys(r.sources).map(k => [k, r.sources[k]] as [string, AcSource]);

const btn = 'px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-[#101ec5] border border-blue-200 rounded-lg text-[12px] font-bold transition flex items-center gap-1.5 disabled:opacity-50';

export const KeywordDemandPanel: React.FC<{ keyword: Keyword }> = ({ keyword }) => {
  const [status, setStatus] = useState<IntegrationsStatus | null>(null);
  const [row, setRow] = useState<VolumeRow | null>(null);
  const [volErr, setVolErr] = useState('');
  const [volBusy, setVolBusy] = useState(false);
  const [ac, setAc] = useState<AutocompleteResult | null>(null);
  const [acErr, setAcErr] = useState('');
  const [acFilter, setAcFilter] = useState('all');
  const [sugVol, setSugVol] = useState<Record<string, VolumeRow>>({});
  const [sugBusy, setSugBusy] = useState(false);
  const [sugErr, setSugErr] = useState('');
  const [ideas, setIdeas] = useState<IdeasResult | null>(null);
  const [ideasBusy, setIdeasBusy] = useState(false);
  const [ideasErr, setIdeasErr] = useState('');
  const [showTrends, setShowTrends] = useState(false);
  const [wiki, setWiki] = useState<WikiResult | null>(null);
  const [wikiBusy, setWikiBusy] = useState(false);
  const [wikiErr, setWikiErr] = useState('');

  const country = (keyword.country || 'US').toUpperCase();
  const language = keyword.language || 'en';
  const stored = keyword.volume;
  const storedFresh = !!stored && stored.country === country && Date.now() - new Date(stored.fetchedAt).getTime() < STALE_MS;

  useEffect(() => {
    let live = true;
    integrationsApi.status().then(s => { if (live) setStatus(s); }).catch(() => { if (live) setStatus(null); });
    const f = () => integrationsApi.status(true).then(s => { if (live) setStatus(s); }).catch(() => {});
    window.addEventListener('sitelift:integrations', f);
    return () => { live = false; window.removeEventListener('sitelift:integrations', f); };
  }, []);

  const fetchVolume = async () => {
    setVolBusy(true);
    setVolErr('');
    try {
      const r = await integrationsApi.volumes([keyword.keyword], country, language);
      const first = r.rows[0] || null;
      if (r.error && !first) setVolErr(r.error);
      setRow(first);
      if (first && can('keywords')) {
        const v = toKeywordVolume(first, r);
        if (v) storage.saveKeyword({ ...(storage.getKeywords(keyword.websiteId).find(x => x.id === keyword.id) || keyword), volume: v }); // the rank may have changed since the panel opened
      }
    } catch (e) {
      setVolErr(errorMessage(e, 'Could not get the volume.'));
    } finally {
      setVolBusy(false);
    }
  };

  // Volume for this keyword: stored value when fresh, otherwise one lookup (cached 30 days on the server).
  useEffect(() => {
    if (!status || status.volumeSource === 'none' || storedFresh) return;
    fetchVolume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.volumeSource, keyword.id]);

  // Autocomplete chips: Google plus the extra sources switched on in Settings.
  useEffect(() => {
    if (!status) return;
    let live = true;
    const sources: AutocompleteSource[] = ['google'];
    if (status.autocomplete.enabled) {
      (['youtube', 'bing', 'duckduckgo', 'amazon'] as const).forEach(s => { if (status.autocomplete.sources[s]) sources.push(s); });
    }
    setAcErr('');
    integrationsApi.autocomplete(keyword.keyword.slice(0, 80), sources, country, language)
      .then(r => { if (live) setAc(r); })
      .catch(e => { if (live) setAcErr(errorMessage(e, 'Could not load suggestions.')); });
    return () => { live = false; };
  }, [status, keyword.id]);

  const chips = useMemo(() => {
    if (!ac) return [];
    const kw = keyword.keyword.toLowerCase();
    return ac.merged.filter(m => m.text.toLowerCase() !== kw && (acFilter === 'all' || m.sources.includes(acFilter))).slice(0, 40);
  }, [ac, acFilter, keyword.keyword]);

  const sourceCounts = useMemo(() => {
    if (!ac) return [] as [string, number][];
    return acEntries(ac).filter(([, v]) => v.ok && v.items.length).map(([k, v]) => [k, v.items.length] as [string, number]);
  }, [ac]);

  const getSuggestionVolumes = async () => {
    if (!ac) return;
    setSugBusy(true);
    setSugErr('');
    try {
      const list = ac.merged.map(m => m.text).filter(t => t.length <= 80).slice(0, 100);
      const r = await integrationsApi.volumes(list, country, language);
      const map: Record<string, VolumeRow> = {};
      r.rows.forEach(x => { map[x.keyword.toLowerCase()] = x; });
      setSugVol(map);
      if (r.error) setSugErr(r.error);
      else if (r.pending.length) setSugErr(`${r.pending.length} still to look up. Press again to continue.`);
    } catch (e) {
      setSugErr(errorMessage(e, 'Could not get volumes.'));
    } finally {
      setSugBusy(false);
    }
  };

  const getIdeas = async () => {
    setIdeasBusy(true);
    setIdeasErr('');
    try {
      const r = await integrationsApi.ideas({ keywords: [keyword.keyword], country, language, limit: 30 });
      setIdeas(r);
      if (r.error) setIdeasErr(r.error);
    } catch (e) {
      setIdeasErr(errorMessage(e, 'Could not get keyword ideas.'));
    } finally {
      setIdeasBusy(false);
    }
  };

  const getWiki = async () => {
    setWikiBusy(true);
    setWikiErr('');
    try {
      const r = await integrationsApi.wiki(keyword.keyword, language);
      setWiki(r);
      if (r.error) setWikiErr(r.error);
    } catch (e) {
      setWikiErr(errorMessage(e, 'Could not load Wikipedia data.'));
    } finally {
      setWikiBusy(false);
    }
  };

  if (!status) return null;
  const connected = status.volumeSource !== 'none';

  // Prefer the live row; fall back to what is stored on the keyword.
  const vol = row
    ? { value: row.volume, label: row.label, competition: row.competition, low: row.lowTopOfPageBid, high: row.highTopOfPageBid, monthly: row.monthly, fetchedAt: row.fetchedAt }
    : stored && storedFresh
      ? { value: stored.value, label: stored.label, competition: stored.competition ?? null, low: stored.lowTopOfPageBid ?? null, high: stored.highTopOfPageBid ?? null, monthly: stored.monthly || [], fetchedAt: stored.fetchedAt }
      : null;

  return (
    <div className="p-4 sm:p-5 bg-white border border-slate-200 rounded-2xl space-y-4 shadow-xs min-w-0">
      <h4 className="font-heading text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
        <BarChart3 className="w-4 h-4 text-[#101ec5]" />Search demand
      </h4>

      {/* Volume for the keyword */}
      {connected ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="col-span-2 sm:col-span-1 min-w-0">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Monthly searches</div>
            <div className="flex items-center gap-2 flex-wrap mt-1">
              <span className="text-2xl font-bold text-slate-900">{volBusy && !vol ? '...' : fmtVolume(vol?.value)}</span>
              <SourcePill label={vol?.label || status.volumeLabel} />
            </div>
            {volErr && <p className="text-[12px] text-rose-700 mt-1 break-words">{volErr}</p>}
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Competition</div>
            <div className="text-sm font-bold text-slate-900 mt-1.5">{fmtCompetition(vol?.competition)}</div>
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Top of page bid</div>
            <div className="text-sm font-bold text-slate-900 mt-1.5">{vol && (vol.low !== null || vol.high !== null) ? `${fmtBid(vol.low)} to ${fmtBid(vol.high)}` : 'n/a'}</div>
            <div className="text-[11px] text-slate-500">Ads account currency</div>
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Monthly trend</div>
            <div className="mt-1.5 flex items-center gap-2">
              {vol && vol.monthly.length ? <MiniTrend values={vol.monthly.slice(-12).map(m => m.searches)} label="Monthly searches, last 12 months" /> : <span className="text-sm font-bold text-slate-900">n/a</span>}
              <button type="button" onClick={fetchVolume} disabled={volBusy} aria-label="Refresh volume" title="Refresh volume" className="p-1 rounded-md hover:bg-slate-100 text-slate-500 disabled:opacity-50"><RefreshCw className={`w-3.5 h-3.5 ${volBusy ? 'animate-spin' : ''}`} /></button>
            </div>
          </div>
        </div>
      ) : (
        <p className="text-xs text-slate-600 flex items-center gap-1.5"><Plug className="w-3.5 h-3.5 text-slate-400 shrink-0" />{NOT_CONNECTED_HINT}</p>
      )}

      {/* Autocomplete chips */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[12px] font-bold text-slate-700 flex items-center gap-1"><Lightbulb className="w-3.5 h-3.5 text-amber-500" />Suggested keywords</span>
          <span className="whitespace-nowrap shrink-0 text-[11px] font-semibold text-slate-500">Third party: autocomplete</span>
          {connected && ac && ac.merged.length > 0 && (
            <button type="button" onClick={getSuggestionVolumes} disabled={sugBusy} className={btn}><RefreshCw className={`w-3 h-3 ${sugBusy ? 'animate-spin' : ''}`} />{sugBusy ? 'Getting volumes...' : 'Get volumes'}</button>
          )}
        </div>
        {sourceCounts.length > 1 && (
          <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Suggestion source">
            {[['all', ac?.merged.length || 0] as [string, number], ...sourceCounts].map(([k, n]) => (
              <button key={k} type="button" onClick={() => setAcFilter(k)} aria-pressed={acFilter === k} className={`px-2 py-0.5 rounded-lg text-[12px] font-semibold border ${acFilter === k ? 'bg-[#101ec5] text-white border-[#101ec5]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>
                {k === 'all' ? 'All' : SOURCE_NAMES[k] || k} {n}
              </button>
            ))}
          </div>
        )}
        {acErr && <p className="text-[12px] text-rose-700">{acErr}</p>}
        {ac && chips.length === 0 && !acErr && <p className="text-[12px] text-slate-500">No suggestions for this keyword.</p>}
        {!ac && !acErr && <p className="text-[12px] text-slate-500">Loading suggestions...</p>}
        {chips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {chips.map(c => {
              const v = sugVol[c.text.toLowerCase()];
              return (
                <span key={c.text} title={`From ${c.sources.map(s => SOURCE_NAMES[s] || s).join(', ')}${v ? `. ${v.label}` : ''}`} className="inline-flex items-center gap-1.5 max-w-full px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-[12px] text-slate-800">
                  <span className="truncate">{c.text}</span>
                  {v && <span className="whitespace-nowrap shrink-0 font-bold text-[#101ec5]">{fmtVolume(v.volume)}</span>}
                </span>
              );
            })}
          </div>
        )}
        {sugErr && <p className="text-[12px] text-rose-700 break-words">{sugErr}</p>}
        {ac && acEntries(ac).some(([, v]) => !v.ok && v.error) && (
          <p className="text-[12px] text-slate-500 break-words">Not available: {acEntries(ac).filter(([, v]) => !v.ok && v.error).map(([k]) => SOURCE_NAMES[k] || k).join(', ')}.</p>
        )}
        {!status.autocomplete.enabled && <p className="text-[12px] text-slate-500">Only Google suggestions. Turn on Extra autocomplete in Settings &gt; Integrations for YouTube, Bing and more.</p>}
      </div>

      {/* Keyword ideas (Google Ads) */}
      {status.ideas && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12px] font-bold text-slate-700">Keyword ideas</span>
            <SourcePill label={status.labels.google_ads?.label || 'Third party: Google Ads (rounded)'} />
            {!ideas && <button type="button" onClick={getIdeas} disabled={ideasBusy} className={btn}><RefreshCw className={`w-3 h-3 ${ideasBusy ? 'animate-spin' : ''}`} />{ideasBusy ? 'Loading...' : 'Get ideas'}</button>}
          </div>
          {ideasErr && <p className="text-[12px] text-rose-700 break-words">{ideasErr}</p>}
          {ideas && ideas.rows.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr><th className="text-left px-2 sm:px-3 py-2 font-bold">Keyword</th><th className="text-right px-2 sm:px-3 py-2 font-bold whitespace-nowrap"><span className="sm:hidden">Searches</span><span className="hidden sm:inline">Monthly searches</span></th><th className="text-left px-2 sm:px-3 py-2 font-bold"><span className="sm:hidden">Comp.</span><span className="hidden sm:inline">Competition</span></th></tr>
                </thead>
                <tbody>
                  {ideas.rows.slice(0, 30).map(r => (
                    <tr key={r.keyword} className="border-t border-slate-100">
                      <td className="px-2 sm:px-3 py-1.5 text-slate-800 break-words">{r.keyword}</td>
                      <td className="px-2 sm:px-3 py-1.5 text-right font-semibold text-slate-900 whitespace-nowrap">{fmtVolume(r.volume)}</td>
                      <td className="px-2 sm:px-3 py-1.5 text-slate-700">{fmtCompetition(r.competition)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {ideas && ideas.rows.length === 0 && !ideasErr && <p className="text-[12px] text-slate-500">Google Ads returned no ideas for this keyword.</p>}
        </div>
      )}

      {/* Google Trends and Wikipedia */}
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" onClick={() => setShowTrends(v => !v)} aria-expanded={showTrends} className={btn}><LineChart className="w-3 h-3" />{showTrends ? 'Hide Google Trends' : 'Show Google Trends'}</button>
        {status.wikipedia && !wiki && <button type="button" onClick={getWiki} disabled={wikiBusy} className={btn}><BookOpen className="w-3 h-3" />{wikiBusy ? 'Loading...' : 'Wikipedia interest'}</button>}
      </div>
      {showTrends && <TrendsEmbed terms={[keyword.keyword]} geo={country} hl={language} />}
      {wikiErr && <p className="text-[12px] text-rose-700 break-words">{wikiErr}</p>}
      {wiki && wiki.ok && (
        <div className="rounded-xl border border-slate-200 p-3 space-y-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[12px] font-bold text-slate-700">Wikipedia interest</span>
            <SourcePill label={wiki.label} />
            {wiki.url && <a href={wiki.url} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold text-[#101ec5] break-all">{wiki.article}</a>}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div><div className="text-[11px] font-bold text-slate-500 uppercase">Views a day</div><div className="font-bold text-slate-900">{wiki.avgDaily !== null ? Math.round(wiki.avgDaily).toLocaleString('en-US') : 'n/a'}</div></div>
            <div><div className="text-[11px] font-bold text-slate-500 uppercase">Year on year</div><div className="font-bold text-slate-900">{wiki.yoyChangePct !== null ? `${wiki.yoyChangePct > 0 ? '+' : ''}${wiki.yoyChangePct.toFixed(0)}%` : 'n/a'}</div></div>
            <div><div className="text-[11px] font-bold text-slate-500 uppercase">Peak month</div><div className="font-bold text-slate-900">{wiki.peakMonth ? MONTHS[wiki.peakMonth - 1] : 'n/a'}</div></div>
            <div><div className="text-[11px] font-bold text-slate-500 uppercase">36 months</div><MiniTrend values={wiki.monthly.map(m => m.views)} label="Wikipedia views per month" /></div>
          </div>
        </div>
      )}
    </div>
  );
};
