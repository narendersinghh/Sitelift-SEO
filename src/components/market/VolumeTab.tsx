import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, BookOpen, CalendarRange, ExternalLink, Loader2, Play, Plug, Square } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { MONTHS, buildSeeds, normalizeQuery, toCsv } from '../../services/marketEngine';
import { DEMAND_CHAIN, activeDemandSource, defaultTrendTerms, demandRows, type DemandKeywordRow, demandSummary, wikiSeasonality, type MonthlySeasonality } from '../../services/marketDemand';
import { TrendsEmbed } from '../integrations/TrendsEmbed';
import { IndexBars, MonthBars, Sparkline } from './charts';
import { ChangePill, CsvButton, Kpi, Note, Pill, Section, SortTh, SourceBadge, btnGhost, btnPrimary, downloadCsv, fmtDateTime, fmtN, fmtSigned, inputCls, sortRows, type SortState } from './ui';
import { compact } from '../ui/metrics';

const FROM_LABEL: Record<string, string> = { seed: 'Seed', autocomplete: 'Autocomplete', ideas: 'Google Ads idea' };
const PHASE_LABEL: Record<string, string> = { expand: 'Expanding seeds', volumes: 'Looking up search volumes', wiki: 'Reading Wikipedia interest', done: 'Done' };
type Key = 'keyword' | 'volume' | 'competition' | 'bid' | 'trend';
const COMP_RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3 };

export const fmtComp = (c: string | null | undefined) => (c ? c.charAt(0) + c.slice(1).toLowerCase() : 'n/a');
export const fmtBidRange = (lo: number | null | undefined, hi: number | null | undefined) =>
  lo === null || lo === undefined || hi === null || hi === undefined ? 'n/a' : `${lo.toFixed(2)} to ${hi.toFixed(2)}`;

/** Seasonality bars with peaks and lows. */
export const SeasonBlock: React.FC<{ s: MonthlySeasonality; aria: string }> = ({ s, aria }) => (
  <div className="space-y-2">
    <IndexBars ariaLabel={aria} items={s.months.map(x => ({ label: MONTHS[x.month - 1], value: x.index, sub: x.n ? `based on ${x.n} month${x.n > 1 ? 's' : ''}` : 'no data' }))} />
    <div className="text-xs text-slate-700 space-y-0.5">
      <div>
        <strong>Peaks:</strong> {s.peaks.length ? s.peaks.map(x => `${MONTHS[x.month - 1]} ${x.index.toFixed(2)}`).join(', ') : 'no month 10% above average'}
      </div>
      <div>
        <strong>Low months:</strong> {s.lows.length ? s.lows.map(x => `${MONTHS[x.month - 1]} ${x.index.toFixed(2)}`).join(', ') : 'no month 10% below average'}
      </div>
    </div>
    <p className="text-xs text-slate-500">{s.method}</p>
  </div>
);

/** Demand source chain: Google Ads, else Bing, else Wikipedia, else Google Trends. */
export const SourceChain: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const active = activeDemandSource(m.integrations);
  const avail: Record<string, boolean> = {
    google_ads: m.integrations?.volumeSource === 'google_ads',
    bing: m.integrations?.volumeSource === 'bing',
    wikipedia: !!m.integrations?.wikipedia,
    trends: true
  };
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Demand source, in fallback order">
      {DEMAND_CHAIN.map((d, i) => (
        <li key={d.id} className="flex items-center gap-1.5">
          <span
            title={`${d.label}: ${d.what}`}
            className={`inline-flex items-center gap-1 rounded-xl border px-2 py-1 font-semibold ${d.id === active ? 'bg-[#101ec5] border-[#101ec5] text-white' : avail[d.id] ? 'bg-white border-slate-300 text-slate-700' : 'bg-slate-50 border-slate-200 text-slate-400'}`}
          >
            {d.name}
            {d.id === active && <span className="text-[11px] font-bold opacity-90">in use</span>}
          </span>
          {i < DEMAND_CHAIN.length - 1 && <span className="text-slate-400" aria-hidden="true">then</span>}
        </li>
      ))}
    </ol>
  );
};

/** Search volume tab: seeds, expansion, Google Ads or Bing volumes, seasonality and Wikipedia topic interest. */
export const VolumeTab: React.FC<{ m: MarketCtx; onEditSeeds?: () => void }> = ({ m, onEditSeeds }) => {
  const d = m.demand;
  const integ = m.integrations;
  const src = activeDemandSource(integ);
  const ext = m.external;
  const set = m.settings;
  // Brand terms are left out: their volume is navigation to the site, not market demand.
  const projectSeeds = useMemo(() => {
    const label = m.website.domain.replace(/^www\./, '').split('.')[0];
    const brand = [...(m.website.brandTerms || []), m.website.name || '', label].map(normalizeQuery).filter(b => b.length >= 3);
    return buildSeeds(m.website.business, m.analysis?.topics || [], 12)
      .filter(x => !brand.some(b => normalizeQuery(x).includes(b)))
      .slice(0, 10);
  }, [m.website.business, m.website.brandTerms, m.website.name, m.website.domain, m.analysis?.topics]);
  const savedSeeds = m.server?.target?.keywords || [];
  const [seedText, setSeedText] = useState('');
  useEffect(() => setSeedText((d && !ext ? d.seeds : projectSeeds).join('\n')), [projectSeeds.join('|'), d?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [expand, setExpand] = useState(true);
  const [ideas, setIdeas] = useState(true);
  const [wiki, setWiki] = useState(true);
  const seeds = ext ? savedSeeds.slice(0, 25) : Array.from(new Set(seedText.split('\n').map(normalizeQuery).filter(s => s.length >= 2))).slice(0, 25);
  const running = m.demandRunning || d?.status === 'running';

  const rows = useMemo(() => demandRows(d, m.kwvol), [d, m.kwvol]);
  const sum = useMemo(() => demandSummary(rows), [rows]);
  const wikiItems = d?.wiki.items || [];
  const wikiSeason = useMemo(() => wikiSeasonality(wikiItems), [wikiItems]);
  const volLabel = m.kwvol?.label || d?.volume.label || integ?.volumeLabel || 'n/a';
  const hasVol = sum.withVolume > 0;
  const peak = sum.season?.peaks[0];

  const [sort, setSort] = useState<SortState<Key>>({ key: 'volume', dir: 'desc' });
  const [limit, setLimit] = useState(50);
  const sorted = useMemo(
    () =>
      sortRows(
        rows,
        (r: DemandKeywordRow) => (sort.key === 'keyword' ? r.keyword : sort.key === 'volume' ? r.vol?.volume ?? null : sort.key === 'competition' ? COMP_RANK[r.vol?.competition || ''] ?? null : sort.key === 'bid' ? r.vol?.highBid ?? null : seasonalityTrend(r.vol?.monthly || [])),
        sort.dir
      ),
    [rows, sort]
  );
  const exportCsv = () =>
    downloadCsv(
      `${m.website.domain}-market-search-volume.csv`,
      toCsv(
        ['keyword', 'from', 'seed', 'monthly_volume', 'competition', 'competition_index', 'low_top_of_page_bid', 'high_top_of_page_bid', 'last_12_months', 'source'],
        sorted.map(r => [r.keyword, r.from.map(f => FROM_LABEL[f] || f).join('; '), r.seed, r.vol?.volume ?? null, r.vol?.competition ?? null, r.vol?.competitionIndex ?? null, r.vol?.lowBid ?? null, r.vol?.highBid ?? null, r.last12.join(' '), hasVol ? volLabel : 'n/a'])
      )
    );
  const trendTerms = useMemo(() => defaultTrendTerms(d?.seeds || seeds, []), [d?.seeds, seeds.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-5">
      <Section
        icon={Plug}
        title="Where demand comes from"
        subtitle="Market uses the best source connected in Settings > Integrations, in this order. Every figure below names its source."
      >
        <SourceChain m={m} />
        {src === 'google_ads' && <p className="text-xs text-slate-600">Google Ads gives monthly searches for each keyword (rounded by Google), up to 48 months of history, competition and the top-of-page bid range.</p>}
        {src === 'bing' && <p className="text-xs text-slate-600">Bing counts Bing searches only, so numbers are much lower than Google's. Use them to compare keywords and see seasonality, not as market size.</p>}
        {src === 'wikipedia' && (
          <Note tone="warn">No search volume source is connected, so demand size is shown as Wikipedia pageviews of the matching topics: an interest proxy, not search counts. Connect Google Ads or Bing in Settings &gt; Integrations for absolute demand.</Note>
        )}
        {src === 'trends' && (
          <Note tone="warn">
            No search volume source is connected and Wikipedia is switched off, so only Google Trends charts are available: relative interest from 0 to 100, not search counts. Absolute demand needs Google Ads or Bing (Settings &gt; Integrations).
          </Note>
        )}
      </Section>

      <Section
        icon={Play}
        title="Demand run"
        subtitle={
          ext
            ? 'Uses the saved seed keywords, expands them with Google autocomplete and Google Ads keyword ideas (when connected), then looks up volumes and topic interest. Answers are cached, so repeat runs are quick.'
            : 'Seeds from the business profile and your largest topics. They are expanded with Google autocomplete and Google Ads keyword ideas (when connected), then volumes and Wikipedia interest are looked up.'
        }
      >
        {ext ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-slate-600">Seeds ({savedSeeds.length}):</span>
            {savedSeeds.length ? (
              savedSeeds.slice(0, 25).map(s => (
                <Pill key={s} className="bg-white border-slate-200 text-slate-700">
                  {s}
                </Pill>
              ))
            ) : (
              <span className="text-xs text-slate-500">none saved yet</span>
            )}
            {onEditSeeds && (
              <button type="button" onClick={onEditSeeds} className="text-xs font-bold text-[#101ec5] underline underline-offset-2">
                Edit seeds
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            <label htmlFor="mk-demand-seeds" className="block text-xs font-bold text-slate-600">
              Seed terms (one per line, up to 25)
            </label>
            <textarea id="mk-demand-seeds" value={seedText} onChange={e => setSeedText(e.target.value)} rows={4} disabled={!m.canRun || running} className={`${inputCls} w-full font-mono`} />
          </div>
        )}
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
          <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
            <input type="checkbox" checked={expand} onChange={e => setExpand(e.target.checked)} className="accent-[#101ec5]" /> Expand with Google autocomplete (1 request per seed)
          </label>
          <label className={`inline-flex items-center gap-1.5 font-semibold ${integ?.ideas ? 'text-slate-700' : 'text-slate-400'}`} title={integ?.ideas ? '' : 'Needs Google Ads in Settings > Integrations'}>
            <input type="checkbox" checked={ideas && !!integ?.ideas} disabled={!integ?.ideas} onChange={e => setIdeas(e.target.checked)} className="accent-[#101ec5]" /> Google Ads keyword ideas
          </label>
          <label className={`inline-flex items-center gap-1.5 font-semibold ${integ?.wikipedia ? 'text-slate-700' : 'text-slate-400'}`} title={integ?.wikipedia ? '' : 'Switched off in Settings > Integrations'}>
            <input type="checkbox" checked={wiki && !!integ?.wikipedia} disabled={!integ?.wikipedia} onChange={e => setWiki(e.target.checked)} className="accent-[#101ec5]" /> Wikipedia topic interest (5 main seeds)
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Up to {set?.demandMaxKeywords ?? 100} keywords per run (Settings).{' '}
          {integ?.volumeSource === 'bing' ? 'Bing answers about one keyword per second, so a long list takes a few minutes; you can leave the tab open.' : ''}
        </p>
        {m.canRun ? (
          <div className="flex flex-wrap items-center gap-2">
            {!running ? (
              <button type="button" onClick={() => m.runDemand({ ...(ext ? {} : { seeds }), expand, ideas: ideas && !!integ?.ideas, wiki: wiki && !!integ?.wikipedia })} disabled={!seeds.length} className={btnPrimary}>
                <Play className="w-3.5 h-3.5" /> {d ? 'Run again' : 'Run demand analysis'}
              </button>
            ) : (
              <button type="button" onClick={m.stopDemand} className={btnGhost}>
                <Square className="w-3.5 h-3.5" /> Stop
              </button>
            )}
            {!m.demandRunning && d?.status === 'running' && (
              <button type="button" onClick={m.continueDemand} className={btnGhost}>
                <Play className="w-3.5 h-3.5" /> Continue
              </button>
            )}
            {!seeds.length && <span className="text-xs text-slate-500">{ext ? 'Save seed keywords first.' : 'Add at least one seed.'}</span>}
          </div>
        ) : (
          <Note>Your access level can view results but not run lookups.</Note>
        )}
        {d && running && (
          <div className="text-xs text-slate-600 flex items-center gap-1.5" aria-live="polite">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> {PHASE_LABEL[d.phase]}: {fmtN(d.keywords.length)} keywords{d.phase === 'volumes' && d.pendingCount ? `, ${fmtN(d.pendingCount)} still to look up` : ''}.
          </div>
        )}
        {m.demandError && <Note tone="error">{m.demandError}</Note>}
        {d && !running && (
          <p className="text-xs text-slate-500">
            Last run {fmtDateTime(d.finishedAt || d.updatedAt)} by {d.by || 'a user'}
            {d.status !== 'done' ? ` (${d.status})` : ''}: {fmtN(d.seeds.length)} seeds, {fmtN(d.keywords.length)} keywords, {fmtN(d.requests)} new requests. Country {d.country.toUpperCase()}, language {d.language}.
          </p>
        )}
        {d?.volume.fallbackFrom && <Note tone="warn">Google Ads did not answer ({d.volume.fallbackReason}), so Bing was used.</Note>}
        {d && d.errors.length > 0 && !running && <Note tone="warn">{d.errors.slice(-3).join(' ')}</Note>}
      </Section>

      {d && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Kpi label="Keywords" source="measured" value={fmtN(rows.length)} sub={`${fmtN(d.seeds.length)} seeds, ${fmtN(rows.filter(r => r.from.includes('autocomplete')).length)} from autocomplete, ${fmtN(rows.filter(r => r.from.includes('ideas')).length)} Google Ads ideas`} />
            <Kpi
              label="Monthly searches"
              source="third_party"
              value={sum.totalVolume !== null ? compact(sum.totalVolume) : 'n/a'}
              sub={hasVol ? `${volLabel}. Sum over ${fmtN(sum.withVolume)} keywords; overlapping searches count more than once.` : 'Needs Google Ads or Bing'}
            />
            <Kpi
              label="Year over year"
              source="third_party"
              value={fmtSigned(sum.yoy.yoyPct, 1)}
              pill={sum.yoy.recentPct !== null ? <ChangePill pct={sum.yoy.recentPct} title="Last 3 months vs the same 3 months a year earlier" /> : undefined}
              sub={sum.yoy.yoyPct !== null ? `Last 12 months vs the 12 before (${volLabel})` : sum.yoy.recentPct !== null ? 'Pill: last 3 months vs a year earlier. 12 month comparison needs 24 months of history.' : 'Needs 24 months of history (Google Ads setting)'}
            />
            <Kpi label="Peak month" source="third_party" value={peak ? MONTHS[peak.month - 1] : 'n/a'} sub={peak ? `Index ${peak.index.toFixed(2)} (1.00 = average month)` : hasVol ? 'No month 10% above average' : 'Needs monthly volumes'} />
          </div>

          {hasVol && sum.monthly.length > 1 && (
            <Section icon={BarChart3} title="Searches per month" badge={<SourceBadge kind="third_party" text={volLabel} />} subtitle={`Sum over the keywords that have history for most months (${sum.monthly.length} months).`}>
              <MonthBars points={sum.monthly} unit="Searches" ariaLabel={`Monthly searches from ${sum.monthly[0][0]} to ${sum.monthly[sum.monthly.length - 1][0]}`} />
            </Section>
          )}

          {sum.season && (
            <Section
              icon={CalendarRange}
              title="Seasonality from search volumes"
              badge={
                <>
                  <SourceBadge kind="third_party" text={volLabel} />
                  {sum.season.provisional && <Pill className="bg-amber-50 border-amber-200 text-amber-900" title="Under 24 months: each calendar month is seen once">Provisional</Pill>}
                </>
              }
              subtitle="Index 1.00 = an average month."
            >
              <SeasonBlock s={sum.season} aria="Seasonality index by month from search volumes" />
            </Section>
          )}

          <Section
            icon={BarChart3}
            title="Keywords"
            badge={hasVol ? <SourceBadge kind="third_party" text={volLabel} /> : undefined}
            subtitle={hasVol ? 'Volume = average monthly searches; competition and bids are for search ads in the chosen country.' : 'No volumes: connect Google Ads or Bing in Settings > Integrations. The keyword list is still useful for Topics, Trends and questions.'}
            right={<CsvButton onClick={exportCsv} disabled={!rows.length} />}
          >
            <div className="overflow-x-auto -mx-4 sm:mx-0">
              <table className="w-full text-xs min-w-[680px]">
                <thead className="bg-slate-50 border-y border-slate-200">
                  <tr>
                    <SortTh k="keyword" sort={sort} onSort={setSort} align="left">
                      Keyword
                    </SortTh>
                    <SortTh k="volume" sort={sort} onSort={setSort} title={volLabel}>
                      Volume
                    </SortTh>
                    <SortTh k="trend" sort={sort} onSort={setSort} title="Last 12 months; sorted by the change of the last 3 months vs the 3 before">
                      12 months
                    </SortTh>
                    <SortTh k="competition" sort={sort} onSort={setSort} title="Google Ads competition for search ads">
                      Competition
                    </SortTh>
                    <SortTh k="bid" sort={sort} onSort={setSort} title="Google Ads top-of-page bid range, in the Ads account currency">
                      Bid range
                    </SortTh>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sorted.slice(0, limit).map(r => (
                    <tr key={r.keyword} className="hover:bg-slate-50/70">
                      <td className="px-2.5 py-1.5 min-w-[180px] max-w-[320px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-slate-900 break-words">{r.keyword}</span>
                          {r.from.map(f => (
                            <Pill key={f} className={f === 'ideas' ? 'bg-violet-50 border-violet-200 text-violet-800' : f === 'seed' ? 'bg-[#101ec5]/10 border-[#101ec5]/30 text-[#101ec5]' : 'bg-white border-slate-200 text-slate-600'}>
                              {FROM_LABEL[f] || f}
                            </Pill>
                          ))}
                        </div>
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono">{r.vol ? fmtN(r.vol.volume) : 'n/a'}</td>
                      <td className="px-2.5 py-1.5 text-right">{r.last12.length > 1 ? <Sparkline values={r.last12} title={`${r.keyword}: ${(r.vol?.monthly || []).slice(-12).map(x => `${x[0]} ${x[1] ?? 'n/a'}`).join(', ')}`} /> : <span className="text-slate-400">n/a</span>}</td>
                      <td className="px-2.5 py-1.5 text-right">{fmtComp(r.vol?.competition)}</td>
                      <td className="px-2.5 py-1.5 text-right font-mono whitespace-nowrap">{fmtBidRange(r.vol?.lowBid, r.vol?.highBid)}</td>
                    </tr>
                  ))}
                  {!rows.length && (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                        No keywords yet. Start the demand run above to collect them.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {rows.length > limit && (
              <button type="button" onClick={() => setLimit(l => l + 100)} className={btnGhost}>
                Show {Math.min(100, rows.length - limit)} more
              </button>
            )}
          </Section>

          {(d.options.wiki || wikiItems.length > 0) && (
            <Section
              icon={BookOpen}
              title="Topic interest on Wikipedia"
              badge={<SourceBadge kind="measured" text="Measured: Wikipedia pageviews (proxy for interest)" />}
              subtitle="Pageviews of the Wikipedia article that best matches each main seed (people, all devices). A proxy for interest in the topic, not search counts; check that the article fits."
            >
              {!wikiItems.length ? (
                <p className="text-xs text-slate-500">{running ? 'Reading Wikipedia...' : 'n/a'}</p>
              ) : (
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <table className="w-full text-xs min-w-[600px]">
                    <thead className="bg-slate-50 border-y border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="text-left px-2.5 py-2">Topic</th>
                        <th className="text-right px-2.5">Views per day</th>
                        <th className="text-right px-2.5">Year over year</th>
                        <th className="text-right px-2.5">Peak month</th>
                        <th className="text-right px-2.5">36 months</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {wikiItems.map(w => (
                        <tr key={w.topic}>
                          <td className="px-2.5 py-1.5">
                            <div className="font-medium text-slate-900">{w.topic}</div>
                            {w.ok && w.url ? (
                              <a href={w.url} target="_blank" rel="noopener noreferrer" className="text-xs text-[#101ec5] inline-flex items-center gap-1">
                                {w.article} <ExternalLink className="w-3 h-3" />
                              </a>
                            ) : (
                              <div className="text-xs text-slate-500">{w.error || 'No article found'}</div>
                            )}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-mono">{w.ok ? fmtN(w.avgDaily, w.avgDaily !== null && w.avgDaily < 10 ? 1 : 0) : 'n/a'}</td>
                          <td className="px-2.5 py-1.5 text-right">
                            <ChangePill pct={w.yoyChangePct} title="Last 12 complete months vs the 12 before" />
                          </td>
                          <td className="px-2.5 py-1.5 text-right">{w.peakMonth ? MONTHS[w.peakMonth - 1] : 'n/a'}</td>
                          <td className="px-2.5 py-1.5 text-right">{w.monthly.length > 1 ? <Sparkline values={w.monthly.map(x => x[1])} title={`${w.article}: monthly views`} /> : <span className="text-slate-400">n/a</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {wikiSeason && (
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-600">Seasonality of interest across these topics</div>
                  <SeasonBlock s={wikiSeason} aria="Seasonality index by month from Wikipedia pageviews" />
                </div>
              )}
            </Section>
          )}
        </>
      )}

      {src === 'trends' && trendTerms.length > 0 && (
        <Section icon={CalendarRange} title="Relative interest (Google Trends)" badge={<SourceBadge kind="third_party" text="Third party: Google Trends (relative 0-100)" />} subtitle="Shown in your browser from Google. Relative interest only: absolute demand needs Google Ads or Bing.">
          <TrendsEmbed terms={trendTerms} geo={(set?.country || 'us').toUpperCase()} hl={set?.language || 'en'} showRelated={false} />
        </Section>
      )}
    </div>
  );
};

/** Change of the last 3 months vs the 3 before (for sorting the 12-month column); null without data. */
function seasonalityTrend(monthly: [string, number | null][]): number | null {
  const v = monthly.slice(-6).map(x => x[1] ?? 0);
  if (v.length < 6) return null;
  const a = v[3] + v[4] + v[5];
  const b = v[0] + v[1] + v[2];
  return b > 0 ? (a - b) / b : null;
}

