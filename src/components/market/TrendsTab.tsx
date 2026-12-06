import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Flame, LineChart, Loader2, Plus, RefreshCw, X } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { buildSeeds, normalizeQuery } from '../../services/marketEngine';
import { defaultTrendTerms, demandRows, keywordTopics, relatedTrending } from '../../services/marketDemand';
import { integrationsApi, type TrendingResult } from '../../services/integrationsApi';
import { errorMessage } from '../../services/api';
import { ALL_COUNTRIES } from '../../data/geoConstants';
import { TrendsEmbed } from '../integrations/TrendsEmbed';
import { Note, Pill, Section, SourceBadge, btnGhost, fmtDateTime, inputCls } from './ui';

const MAX_TERMS = 5;

/**
 * Google Trends: the official embed charts (loaded in the browser from Google, relative 0-100) for up to five
 * terms, and "Trending now" from the Google Trends RSS feed filtered to topics that relate to the business.
 */
export const TrendsTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const set = m.settings;
  const integ = m.integrations;
  const country = (set?.country || 'us').toUpperCase();
  const lang = set?.language || 'en';

  // Candidate terms: seeds, saved target keywords, largest keyword topics and Search Console topics.
  const candidates = useMemo(() => {
    const seeds = m.demand?.seeds || m.server?.target?.keywords || [];
    // Topic labels whose words all appear in a seed add nothing to compare (e.g. "steel check" next to "stainless steel check valves").
    const seedWords = seeds.map(x => new Set(normalizeQuery(x).split(' ')));
    const kwTopics = keywordTopics(demandRows(m.demand, m.kwvol))
      .filter(t => !t.key.startsWith('__'))
      .map(t => t.label)
      .filter(l => !seedWords.some(w => normalizeQuery(l).split(' ').every(x => w.has(x))))
      .slice(0, 6);
    const gscTopics = m.analysis ? buildSeeds(m.website.business, m.analysis.topics, 8) : [];
    return Array.from(new Set([...seeds, ...kwTopics, ...gscTopics].map(normalizeQuery).filter(s => s.length >= 2 && s.split(' ').length <= 4))).slice(0, 16);
  }, [m.demand, m.kwvol, m.server?.target?.keywords, m.analysis, m.website.business]);

  const [terms, setTerms] = useState<string[]>(() => defaultTrendTerms(candidates, []).slice(0, 3));
  useEffect(() => {
    if (!terms.length && candidates.length) setTerms(defaultTrendTerms(candidates, []).slice(0, 3));
  }, [candidates.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  const [geo, setGeo] = useState(country);
  const [custom, setCustom] = useState('');
  const toggle = (t: string) => setTerms(l => (l.includes(t) ? l.filter(x => x !== t) : l.length >= MAX_TERMS ? l : [...l, t]));
  const addCustom = () => {
    const t = normalizeQuery(custom.replace(/,/g, ' '));
    if (t.length >= 2 && !terms.includes(t) && terms.length < MAX_TERMS) setTerms(l => [...l, t]);
    setCustom('');
  };
  const chips = Array.from(new Set([...terms, ...candidates]));

  // Trending now (server reads the Google Trends RSS feed, cached; 60 lookups per hour per user).
  const [trendGeo, setTrendGeo] = useState(country);
  const [trending, setTrending] = useState<TrendingResult | null>(null);
  const [tBusy, setTBusy] = useState(false);
  const [tErr, setTErr] = useState<string | null>(null);
  const [relatedOnly, setRelatedOnly] = useState(true);
  const loadTrending = async (g: string) => {
    setTBusy(true);
    setTErr(null);
    try {
      setTrending(await integrationsApi.trending(g));
    } catch (e) {
      setTErr(errorMessage(e, 'Could not read Trending now.'));
    } finally {
      setTBusy(false);
    }
  };
  useEffect(() => {
    if (integ?.trendsRss) void loadTrending(trendGeo);
  }, [trendGeo, integ?.trendsRss]); // eslint-disable-line react-hooks/exhaustive-deps
  const vocab = useMemo(() => [...candidates, ...(m.website.business?.offerings || []), ...(m.website.business?.keyTopics || [])], [candidates, m.website.business]);
  const marked = useMemo(() => relatedTrending(trending?.items || [], vocab), [trending, vocab]);
  const relatedCount = marked.filter(x => x.related).length;
  const shown = relatedOnly ? marked.filter(x => x.related) : marked;

  const geoOptions = (
    <>
      {ALL_COUNTRIES.map(c => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </>
  );

  return (
    <div className="space-y-5">
      <Section
        icon={LineChart}
        title="Interest over time"
        badge={<SourceBadge kind="third_party" text="Third party: Google Trends (relative 0-100)" />}
        subtitle="Compare up to 5 terms. The charts load in your browser straight from Google Trends; 100 is the peak for the chosen terms, place and time, not a search count."
      >
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Terms to compare">
          {chips.map(t => {
            const on = terms.includes(t);
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggle(t)}
                aria-pressed={on}
                disabled={!on && terms.length >= MAX_TERMS}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-xs font-semibold disabled:opacity-40 ${on ? 'bg-[#101ec5] border-[#101ec5] text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}
              >
                {t}
                {on && <X className="w-3 h-3" aria-hidden="true" />}
              </button>
            );
          })}
          {!chips.length && <span className="text-xs text-slate-500">No terms yet: add one below{m.external ? ' or save seed keywords' : ''}.</span>}
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex gap-2 items-center flex-1 min-w-0 basis-60">
            <input
              value={custom}
              onChange={e => setCustom(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addCustom();
                }
              }}
              placeholder="Add a term"
              aria-label="Add a term to compare"
              className={`${inputCls} flex-1 min-w-0`}
            />
            <button type="button" onClick={addCustom} disabled={!custom.trim() || terms.length >= MAX_TERMS} className={btnGhost}>
              <Plus className="w-3.5 h-3.5" /> Add
            </button>
          </div>
          <label className="flex flex-col gap-1 text-xs font-bold text-slate-600">
            Where
            <select value={geo} onChange={e => setGeo(e.target.value)} className={`${inputCls} max-w-[220px]`}>
              <option value="">Worldwide</option>
              {geoOptions}
            </select>
          </label>
        </div>
        <p className="text-xs text-slate-500">
          {terms.length}/{MAX_TERMS} terms. Short, general terms work best; very specific phrases often have too little data.
        </p>
        {terms.length ? <TrendsEmbed terms={terms} geo={geo} hl={lang} /> : <Note>Pick at least one term.</Note>}
      </Section>

      <Section
        icon={Flame}
        title={`Trending now in ${ALL_COUNTRIES.find(c => c.code === trendGeo)?.name || trendGeo}`}
        badge={<SourceBadge kind="third_party" text="Third party: Google Trends RSS" />}
        subtitle="Searches rising fast right now. Business-related keeps the ones that share a word with your seeds, topics and offerings."
        right={
          integ?.trendsRss ? (
            <button type="button" onClick={() => loadTrending(trendGeo)} disabled={tBusy} className={btnGhost} aria-label="Reload trending searches">
              {tBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />} Reload
            </button>
          ) : undefined
        }
      >
        {!integ?.trendsRss ? (
          <Note>Google Trends RSS is switched off in Settings &gt; Integrations.</Note>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
                Country
                <select value={trendGeo} onChange={e => setTrendGeo(e.target.value)} className={`${inputCls} max-w-[200px]`}>
                  {geoOptions}
                </select>
              </label>
              <div className="inline-flex rounded-xl border border-slate-300 overflow-hidden text-xs font-semibold" role="group" aria-label="Filter">
                <button type="button" onClick={() => setRelatedOnly(true)} aria-pressed={relatedOnly} className={`px-2.5 py-1 ${relatedOnly ? 'bg-[#101ec5] text-white' : 'bg-white text-slate-700'}`}>
                  Business-related ({relatedCount})
                </button>
                <button type="button" onClick={() => setRelatedOnly(false)} aria-pressed={!relatedOnly} className={`px-2.5 py-1 border-l border-slate-300 ${!relatedOnly ? 'bg-[#101ec5] text-white' : 'bg-white text-slate-700'}`}>
                  All ({marked.length})
                </button>
              </div>
            </div>
            {tErr && <Note tone="error">{tErr}</Note>}
            {trending?.error && <Note tone="warn">{trending.error}</Note>}
            {tBusy && !trending && (
              <p className="text-xs text-slate-500 flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Reading Google Trends...
              </p>
            )}
            {trending && !shown.length && !trending.error && (
              <p className="text-xs text-slate-500">
                {relatedOnly ? `None of the ${marked.length} trending searches relate to this business right now. That is normal: most trends are news, sport and people.` : 'No trending searches.'}
              </p>
            )}
            {shown.length > 0 && (
              <ul className="divide-y divide-slate-100 border-y border-slate-100">
                {shown.slice(0, 25).map(it => (
                  <li key={it.title} className="py-2 flex flex-col gap-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <a href={`https://www.google.com/search?q=${encodeURIComponent(it.title)}`} target="_blank" rel="noopener noreferrer" className="text-sm font-semibold text-slate-900 hover:text-[#101ec5]">
                        {it.title}
                      </a>
                      {it.traffic && <Pill className="bg-amber-50 border-amber-200 text-amber-900" title="Approximate searches, from Google Trends">{it.traffic} searches</Pill>}
                      {it.matched.length > 0 && <Pill className="bg-[#101ec5]/10 border-[#101ec5]/30 text-[#101ec5]" title="Shared words with your terms">{it.matched.slice(0, 3).join(', ')}</Pill>}
                    </div>
                    {it.news.slice(0, 2).map(n => (
                      <a key={n.url} href={n.url} target="_blank" rel="noopener noreferrer" className="text-xs text-slate-600 hover:text-[#101ec5] inline-flex items-start gap-1">
                        <ExternalLink className="w-3 h-3 mt-0.5 shrink-0" />
                        <span className="min-w-0 break-words">
                          {n.title}
                          {n.source ? ` (${n.source})` : ''}
                        </span>
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            )}
            {trending?.fetchedAt && <p className="text-xs text-slate-500">Read {fmtDateTime(trending.fetchedAt)}{trending.cached ? ' (cached)' : ''}.</p>}
          </>
        )}
      </Section>
    </div>
  );
};
