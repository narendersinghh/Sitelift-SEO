import React, { useState } from 'react';
import { CalendarRange, GitCompare, Scale, TrendingUp } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { MONTHS, monthLabel, type Metric } from '../../services/marketEngine';
import { IndexBars } from './charts';
import { ChangePill, Note, Section, Select, SourceBadge, fmtN, fmtRange, fmtSigned, Pill } from './ui';

export const DemandTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const a = m.analysis!;
  const [metric, setMetric] = useState<Metric>('impressions');
  const t = a.trend[metric];
  const s = a.seasonality[metric];
  const segLabel = a.demandKey === 'nonBrand' ? 'non-brand' : 'all';
  const yoyRows = [
    { label: 'Last 28 days', imp: a.yoy.impressions28, clk: a.yoy.clicks28 },
    { label: 'Last 90 days', imp: a.yoy.impressions90, clk: a.yoy.clicks90 }
  ];
  const monthly = a.monthlyYoy[metric];
  const split = a.split;
  const peaks = s ? s.months.filter(x => x.index !== null && x.index >= 1.1).sort((x, y) => y.index! - x.index!) : [];
  const lows = s ? s.months.filter(x => x.index !== null && x.index <= 0.9).sort((x, y) => x.index! - y.index!) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <Select label="Metric" value={metric} onChange={v => setMetric(v as Metric)} options={[{ id: 'impressions', label: 'Impressions (demand)' }, { id: 'clicks', label: 'Clicks' }]} />
        <span className="text-[11px] text-slate-500">All tables on this tab use {segLabel} queries.</span>
      </div>

      <Section icon={TrendingUp} title="90 days vs the 90 days before" badge={<SourceBadge kind="measured" />} subtitle="Slope = least-squares line through the 7-day average, shown as % of the window's daily mean per 30 days. Level = total vs total.">
        {!t ? (
          <Note>Needs at least 28 days of data.</Note>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[480px]">
                <thead>
                  <tr className="text-[10px] uppercase text-slate-500 tracking-wider">
                    <th className="text-left py-1.5 pr-3">Window</th>
                    <th className="text-right px-3">Total</th>
                    <th className="text-right px-3">Per day</th>
                    <th className="text-right pl-3">Slope per 30 days</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[t.last, t.prev].map((w, i) =>
                    w ? (
                      <tr key={i}>
                        <td className="py-1.5 pr-3">
                          <div className="font-semibold">{i === 0 ? `Last ${t.days} days` : `${t.days} days before`}</div>
                          <div className="text-[10px] text-slate-500">{fmtRange(w.from, w.to)}</div>
                        </td>
                        <td className="text-right font-mono px-3">{fmtN(w.total)}</td>
                        <td className="text-right font-mono px-3">{fmtN(w.mean, 1)}</td>
                        <td className="text-right font-mono pl-3">{fmtSigned(w.slopePctPer30d, 1)}</td>
                      </tr>
                    ) : (
                      <tr key={i}>
                        <td className="py-1.5 pr-3 text-slate-500" colSpan={4}>
                          {t.days} days before: n/a (needs {t.days * 2} days of history)
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
              <span>Level change</span>
              <ChangePill pct={t.levelChangePct} />
              <span className="text-slate-300">|</span>
              <span>Latest direction:</span>
              <strong>{t.direction}</strong>
              {t.prev && t.last.slopePctPer30d !== null && t.prev.slopePctPer30d !== null && (
                <span className="text-slate-500">({t.last.slopePctPer30d > t.prev.slopePctPer30d ? 'accelerating' : 'slowing'} vs the window before)</span>
              )}
            </div>
            {t.crossesNum100 && metric === 'impressions' && <Note tone="warn">The earlier window includes days before the Sept 2025 num=100 break, so impressions are not like for like. Clicks are a safer comparison.</Note>}
          </>
        )}
      </Section>

      <Section icon={CalendarRange} title="Year over year" badge={<SourceBadge kind="measured" />} subtitle="Same weekdays 364 days earlier, so weekday mix is identical. Calendar months below compare whole months.">
        {!yoyRows.some(r => r.imp) ? (
          <Note>Year over year needs at least 13 months of data. {a.data.source === 'local' ? 'Fetch 16 months from Search Console on the Overview tab.' : `You have ${a.historyDays} days.`}</Note>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[520px]">
              <thead>
                <tr className="text-[10px] uppercase text-slate-500 tracking-wider">
                  <th className="text-left py-1.5 pr-3">Window</th>
                  <th className="text-right px-3">Impressions</th>
                  <th className="text-right px-3">Change</th>
                  <th className="text-right px-3">Clicks</th>
                  <th className="text-right pl-3">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {yoyRows.map(r => (
                  <tr key={r.label}>
                    <td className="py-1.5 pr-3">
                      <div className="font-semibold">{r.label}</div>
                      <div className="text-[10px] text-slate-500">{r.imp ? `${fmtRange(r.imp.from, r.imp.to)} vs ${fmtRange(r.imp.prevFrom, r.imp.prevTo)}${r.imp.coverage < 1 ? ` (${Math.round(r.imp.coverage * 100)}% overlap)` : ''}` : 'n/a'}</div>
                    </td>
                    <td className="text-right font-mono px-3">{r.imp ? `${fmtN(r.imp.cur)} / ${fmtN(r.imp.prev)}` : 'n/a'}</td>
                    <td className="text-right px-3">
                      <span className="inline-flex items-center gap-1 justify-end">
                        <ChangePill pct={r.imp?.changePct} />
                        {r.imp?.crossesNum100 && <Pill className="bg-amber-50 border-amber-200 text-amber-900" title="The year-earlier window includes days before the Sept 2025 num=100 break">num=100</Pill>}
                      </span>
                    </td>
                    <td className="text-right font-mono px-3">{r.clk ? `${fmtN(r.clk.cur)} / ${fmtN(r.clk.prev)}` : 'n/a'}</td>
                    <td className="text-right pl-3">
                      <ChangePill pct={r.clk?.changePct} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {monthly.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[420px]">
              <thead>
                <tr className="text-[10px] uppercase text-slate-500 tracking-wider">
                  <th className="text-left py-1.5 pr-3">Month</th>
                  <th className="text-right px-3">This year</th>
                  <th className="text-right px-3">Year before</th>
                  <th className="text-right pl-3">Change</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {monthly.map(x => (
                  <tr key={x.month}>
                    <td className="py-1.5 pr-3 font-semibold">{monthLabel(x.month)}</td>
                    <td className="text-right font-mono px-3">{fmtN(x.cur)}</td>
                    <td className="text-right font-mono px-3">{fmtN(x.prev)}</td>
                    <td className="text-right pl-3">
                      <span className="inline-flex items-center gap-1 justify-end">
                        <ChangePill pct={x.changePct} />
                        {x.crossesNum100 && metric === 'impressions' && <Pill className="bg-amber-50 border-amber-200 text-amber-900" title="One of the months is on the other side of the Sept 2025 num=100 break">num=100</Pill>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        icon={CalendarRange}
        title="Seasonality by month"
        badge={
          <>
            <SourceBadge kind="measured" />
            {s?.provisional && <Pill className="bg-amber-50 border-amber-200 text-amber-900" title="Under 24 months of data: each month is seen once or twice">Provisional</Pill>}
          </>
        }
        subtitle={s ? s.method : 'Index 1.00 = an average month after removing the trend.'}
      >
        {!s ? (
          <Note>Seasonality needs at least 4 months of daily data with 3 complete calendar months. {a.data.source === 'local' ? 'Fetch 16 months from Search Console on the Overview tab.' : `You have ${a.historyDays} days.`}</Note>
        ) : (
          <>
            <IndexBars
              ariaLabel={`Seasonality index by month for ${segLabel} ${metric}`}
              items={s.months.map(x => ({ label: MONTHS[x.month - 1], value: x.index, sub: x.n ? `based on ${x.n} month${x.n > 1 ? 's' : ''} (${x.years.join(', ')})` : 'no complete month' }))}
            />
            <div className="text-xs text-slate-700 space-y-1">
              <div>
                <strong>Peaks:</strong> {peaks.length ? peaks.map(x => `${MONTHS[x.month - 1]} ${x.index!.toFixed(2)}`).join(', ') : 'no month 10% above trend'}
              </div>
              <div>
                <strong>Low months:</strong> {lows.length ? lows.map(x => `${MONTHS[x.month - 1]} ${x.index!.toFixed(2)}`).join(', ') : 'no month 10% below trend'}
              </div>
            </div>
            {s.provisional && (
              <Note tone="warn">
                Provisional: {s.spanDays} days of data, so most months are seen once and a one-off event looks like a seasonal pattern. The index firms up after 24 months; Sitelift keeps the daily totals beyond Search Console's 16 months so history keeps growing with each refresh.
              </Note>
            )}
            {s.num100Unadjusted && <Note tone="warn">The data spans the Sept 2025 num=100 break, but there were too few clicks to measure its size, so months before it may look too high.</Note>}
          </>
        )}
      </Section>

      <Section icon={Scale} title="Demand vs performance" badge={<SourceBadge kind="measured" />} subtitle="Splits the change between the two query windows into market demand (queries whose position held steady) and your own performance (rankings and CTR).">
        {!split ? (
          <Note>Needs two query windows. {a.data.source === 'local' ? 'The synced rows are too short; fetch 16 months from Search Console.' : 'Not enough history yet.'}</Note>
        ) : (
          <>
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-slate-200">
                <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Demand signal</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-lg font-extrabold font-mono">{fmtSigned(split.stable.changePct, 1)}</span>
                  <span className="text-[11px] text-slate-500">impressions on {fmtN(split.stable.queries)} queries with steady position (moved under 1 place)</span>
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200">
                <div className="text-[10px] uppercase font-bold text-slate-500 tracking-wider">Ranking-driven</div>
                <div className="mt-1 flex items-center gap-2">
                  <span className="text-lg font-extrabold font-mono">{fmtSigned(split.moved.changePct, 1)}</span>
                  <span className="text-[11px] text-slate-500">impressions on {fmtN(split.moved.queries)} queries whose position moved 1 place or more</span>
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs min-w-[420px]">
                <thead>
                  <tr className="text-[10px] uppercase text-slate-500 tracking-wider">
                    <th className="text-left py-1.5 pr-3">Click change explained</th>
                    <th className="text-right pl-3">Clicks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-1.5 pr-3">Demand: impression change × previous CTR</td>
                    <td className="text-right font-mono pl-3">{fmtSigned(split.clicks.demand, 0, '')}</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 pr-3">Performance: current impressions × CTR change</td>
                    <td className="text-right font-mono pl-3">{fmtSigned(split.clicks.performance, 0, '')}</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 pr-3">
                      New queries ({fmtN(split.newQueries.queries)}) minus lost queries ({fmtN(split.lostQueries.queries)})
                    </td>
                    <td className="text-right font-mono pl-3">{fmtSigned(split.clicks.newLost, 0, '')}</td>
                  </tr>
                  <tr className="font-bold">
                    <td className="py-1.5 pr-3">Total change in query-row clicks</td>
                    <td className="text-right font-mono pl-3">{fmtSigned(split.clicks.change, 0, '')}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500 flex items-start gap-1.5">
              <GitCompare className="w-3.5 h-3.5 shrink-0 mt-px" />
              {fmtRange(a.data.windows.cur?.start, a.data.windows.cur?.end)} vs {fmtRange(a.data.windows.prev?.start, a.data.windows.prev?.end)}. The three parts add up exactly. Anonymised queries are not in query rows.
            </p>
          </>
        )}
      </Section>
    </div>
  );
};
