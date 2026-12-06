import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Layers } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { OTHER_KEY, toCsv } from '../../services/marketEngine';
import { demandRows, keywordTopics, type KeywordTopic } from '../../services/marketDemand';
import { Sparkline } from './charts';
import { ChangePill, CsvButton, Empty, Pill, Section, SortTh, SourceBadge, downloadCsv, fmtN, sortRows, type SortState } from './ui';
import { fmtBidRange, fmtComp } from './VolumeTab';

type Key = 'label' | 'keywords' | 'volume' | 'yoy' | 'recent';

/**
 * Topics for a website without Search Console: the demand keywords grouped by shared words (the same rules as
 * Search Console topics), with summed volumes, year over year and competition from Google Ads or Bing.
 */
export const KeywordTopicsTab: React.FC<{ m: MarketCtx; onOpenVolume?: () => void }> = ({ m, onOpenVolume }) => {
  const rows = useMemo(() => demandRows(m.demand, m.kwvol), [m.demand, m.kwvol]);
  const brand = useMemo(() => (m.website.brandTerms || []).concat(m.website.domain.replace(/^www\./, '').split('.')[0]), [m.website.brandTerms, m.website.domain]);
  const topics = useMemo(() => keywordTopics(rows, brand), [rows, brand]);
  const hasVol = topics.some(t => t.volume !== null);
  const label = m.kwvol?.label || m.demand?.volume.label || 'n/a';
  const [sort, setSort] = useState<SortState<Key>>({ key: hasVol ? 'volume' : 'keywords', dir: 'desc' });
  const [open, setOpen] = useState<string | null>(null);
  const sorted = useMemo(() => {
    const main = topics.filter(t => t.key !== OTHER_KEY);
    const other = topics.filter(t => t.key === OTHER_KEY);
    const get = (t: KeywordTopic) => (sort.key === 'label' ? t.label : sort.key === 'keywords' ? t.keywords.length : sort.key === 'volume' ? t.volume : sort.key === 'yoy' ? t.yoyPct : t.recentPct);
    return [...sortRows(main, get, sort.dir), ...other];
  }, [topics, sort]);

  if (!rows.length)
    return (
      <Empty icon={Layers} title="No keywords yet">
        <p>Topics group the keywords of a demand run by shared words. Run the demand analysis first.</p>
        {onOpenVolume && (
          <button type="button" onClick={onOpenVolume} className="text-xs font-bold text-[#101ec5] underline underline-offset-2">
            Go to Search volume
          </button>
        )}
      </Empty>
    );

  const exportCsv = () =>
    downloadCsv(
      `${m.website.domain}-market-keyword-topics.csv`,
      toCsv(
        ['topic', 'keywords', 'monthly_volume', 'yoy_pct', 'last_3_months_vs_year_earlier_pct', 'competition_low', 'competition_medium', 'competition_high', 'bid_low', 'bid_high', 'top_keywords', 'source'],
        sorted.map(t => [t.label, t.keywords.length, t.volume, t.yoyPct, t.recentPct, t.competition.low, t.competition.medium, t.competition.high, t.bidLow, t.bidHigh, t.keywords.slice(0, 5).map(k => k.keyword).join('; '), hasVol ? label : 'n/a'])
      )
    );

  return (
    <Section
      icon={Layers}
      title="Topics from keyword demand"
      badge={hasVol ? <SourceBadge kind="third_party" text={label} /> : <SourceBadge kind="estimated" text="Estimated: grouping by shared words" />}
      subtitle={hasVol ? 'Keywords grouped by shared words. Volume is the sum of average monthly searches (overlapping searches count more than once).' : 'Keywords grouped by shared words. Connect Google Ads or Bing in Settings > Integrations to size them.'}
      right={<CsvButton onClick={exportCsv} />}
    >
      <div className="overflow-x-auto -mx-4 sm:mx-0">
        <table className="w-full text-xs min-w-[640px]">
          <thead className="bg-slate-50 border-y border-slate-200">
            <tr>
              <SortTh k="label" sort={sort} onSort={setSort} align="left">
                Topic
              </SortTh>
              <SortTh k="keywords" sort={sort} onSort={setSort}>
                Keywords
              </SortTh>
              <SortTh k="volume" sort={sort} onSort={setSort} title={label}>
                Volume
              </SortTh>
              <SortTh k="yoy" sort={sort} onSort={setSort} title="Last 12 months vs the 12 before (needs 24 months of history)">
                Year over year
              </SortTh>
              <SortTh k="recent" sort={sort} onSort={setSort} title="Last 3 months vs the same 3 months a year earlier">
                Last 3 months
              </SortTh>
              <th className="px-2.5 py-2 text-right text-xs font-bold text-slate-500 uppercase">12 months</th>
              <th className="px-2.5 py-2 text-right text-xs font-bold text-slate-500 uppercase">Competition</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sorted.map(t => {
              const isOpen = open === t.key;
              const comp = t.competition.high + t.competition.medium + t.competition.low;
              return (
                <React.Fragment key={t.key}>
                  <tr className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-1.5">
                      <button type="button" onClick={() => setOpen(isOpen ? null : t.key)} aria-expanded={isOpen} className="flex items-center gap-1.5 text-left font-semibold text-slate-900">
                        {isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0" />}
                        <span className="break-words">{t.label}</span>
                      </button>
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{fmtN(t.keywords.length)}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono">{t.volume !== null ? fmtN(t.volume) : 'n/a'}</td>
                    <td className="px-2.5 py-1.5 text-right">
                      <ChangePill pct={t.yoyPct} />
                    </td>
                    <td className="px-2.5 py-1.5 text-right">
                      <ChangePill pct={t.recentPct} />
                    </td>
                    <td className="px-2.5 py-1.5 text-right">{t.monthly.length > 1 ? <Sparkline values={t.monthly.slice(-12).map(x => x[1])} title={`${t.label}: last 12 months`} /> : <span className="text-slate-400">n/a</span>}</td>
                    <td className="px-2.5 py-1.5 text-right whitespace-nowrap">{comp ? `${t.competition.high} high, ${t.competition.medium} med, ${t.competition.low} low` : 'n/a'}</td>
                  </tr>
                  {isOpen && (
                    <tr className="bg-slate-50/60">
                      <td colSpan={7} className="px-3 py-2">
                        <ul className="space-y-1">
                          {t.keywords.slice(0, 40).map(k => (
                            <li key={k.keyword} className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span className="text-slate-900">{k.keyword}</span>
                              <span className="font-mono text-slate-600">{k.vol ? fmtN(k.vol.volume) : 'n/a'}</span>
                              <span className="text-slate-500">{fmtComp(k.vol?.competition)}</span>
                              <span className="font-mono text-slate-500">{fmtBidRange(k.vol?.lowBid, k.vol?.highBid)}</span>
                            </li>
                          ))}
                        </ul>
                        {t.keywords.length > 40 && <p className="text-xs text-slate-500 mt-1">and {t.keywords.length - 40} more (see Search volume).</p>}
                        {t.bidHigh !== null && (
                          <div className="mt-1">
                            <Pill className="bg-white border-slate-200 text-slate-600">Bid range {fmtBidRange(t.bidLow, t.bidHigh)}</Pill>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );
};
