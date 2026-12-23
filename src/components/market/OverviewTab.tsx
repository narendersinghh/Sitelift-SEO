import React, { useMemo, useState } from 'react';
import { Activity, Tag } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { chartSeries, MEASUREMENT_BREAKS, sumRange, type Metric } from '../../services/marketEngine';
import { storage } from '../../services/storage';
import { C, Legend, SplitBar, TrendChart } from './charts';
import { ChangePill, Kpi, Note, Section, Select, SourceBadge, fmtN, fmtPct, fmtRange, fmtSigned } from './ui';
import { compact } from '../ui/metrics';

type Segment = 'nonBrand' | 'brand' | 'total';
const RANGES = [
  { id: '90', label: 'Last 90 days' },
  { id: '180', label: 'Last 6 months' },
  { id: '365', label: 'Last 12 months' },
  { id: 'all', label: 'All history' }
];

export const OverviewTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const a = m.analysis!;
  const hasBrand = !!a.series.brand && !!a.series.nonBrand;
  const [metric, setMetric] = useState<Metric>('impressions');
  const [segment, setSegment] = useState<Segment>(hasBrand ? 'nonBrand' : 'total');
  const [range, setRange] = useState(a.historyDays > 365 ? '365' : 'all');
  const [lastYear, setLastYear] = useState(true);
  const seg = segment === 'brand' && !hasBrand ? 'total' : segment;
  const base = (seg === 'nonBrand' ? a.series.nonBrand : seg === 'brand' ? a.series.brand : a.series.total) || [];
  const chart = useMemo(() => {
    const all = chartSeries(base, metric);
    const n = range === 'all' ? all.length : Math.min(all.length, +range);
    return all.slice(all.length - n);
  }, [base, metric, range]);
  const dates = chart.map(p => p.date);
  const hasLy = chart.some(p => p.lastYear7 !== null);
  const annotations = MEASUREMENT_BREAKS.filter(b => dates.length && b.date >= dates[0] && b.date <= dates[dates.length - 1]).map(b => ({ date: b.date, label: b.label, detail: b.detail }));
  const segLabel = seg === 'nonBrand' ? 'Non-brand' : seg === 'brand' ? 'Brand' : 'All queries';
  const ti = a.trend.impressions;
  const tc = a.trend.clicks;
  const demandLabel = a.demandKey === 'nonBrand' ? 'Non-brand' : 'All';
  const extras = storage.getSearchExtras(m.website.id)?.branded;
  const gscBrand = useMemo(() => {
    if (!extras?.eligible || !a.data.windows.cur) return null;
    const w = a.data.windows.cur;
    const sum = (l: { date: string; clicks: number }[]) => l.reduce((s, r) => (r.date >= w.start && r.date <= w.end ? s + r.clicks : s), 0);
    const b = sum(extras.branded || []);
    const nb = sum(extras.nonBranded || []);
    return b + nb > 0 ? (b / (b + nb)) * 100 : null;
  }, [extras, a.data.windows.cur]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <Kpi
          label={`${demandLabel} impressions`}
          source="measured"
          value={ti ? compact(ti.last.total) : 'n/a'}
          pill={ti && ti.levelChangePct !== null ? <ChangePill pct={ti.levelChangePct} title={`Last ${ti.days} days vs the ${ti.days} days before`} /> : null}
          sub={ti ? `${fmtRange(ti.last.from, ti.last.to)}${ti.prev ? ` vs ${compact(ti.prev.total)} before` : ''}` : 'n/a'}
        />
        <Kpi label={`${demandLabel} clicks`} source="measured" value={tc ? compact(tc.last.total) : 'n/a'} pill={tc && tc.levelChangePct !== null ? <ChangePill pct={tc.levelChangePct} /> : null} sub={tc ? `Last ${tc.days} days` : 'n/a'} />
        <Kpi
          label="Year over year"
          source="measured"
          value={fmtSigned(a.yoy.impressions90?.changePct, 1)}
          sub={a.yoy.impressions90 ? `Impressions, ${Math.round(a.yoy.impressions90.coverage * 90)} days vs same weekdays last year${a.yoy.impressions90.crossesNum100 ? '. Not like for like: the year before had the num=100 inflation' : ''}` : 'Needs 13 months of history'}
        />
        <Kpi
          label="Trend (90 days)"
          source="measured"
          value={fmtSigned(ti?.last.slopePctPer30d, 1)}
          sub={ti?.last.slopePctPer30d !== null && ti?.last.slopePctPer30d !== undefined ? `Impressions per 30 days, ${ti.direction}${ti.prev?.slopePctPer30d !== null && ti.prev?.slopePctPer30d !== undefined ? `; ${fmtSigned(ti.prev.slopePctPer30d, 1)} in the 90 days before` : ''}` : 'n/a'}
        />
        <Kpi
          className="col-span-2 lg:col-span-1"
          label="Brand share"
          source="measured"
          value={fmtPct(a.brand?.brandShareClicks, 1)}
          sub={a.brand ? `of clicks${a.brand.prevBrandShareClicks !== null ? `, was ${fmtPct(a.brand.prevBrandShareClicks, 1)}` : ''}` : m.website.brandTerms?.length ? 'n/a' : 'Add brand terms to the project'}
        />
      </div>

      <Section
        icon={Activity}
        title="Search demand over time"
        badge={<SourceBadge kind="measured" text="Measured: Search Console" />}
        subtitle={`${segLabel} ${metric} per day with trailing 7-day and 28-day averages${hasLy && lastYear ? ', and the same weekdays one year earlier (7-day average)' : ''}.`}
      >
        <div className="flex flex-wrap gap-2 items-center">
          <Select label="Metric" value={metric} onChange={v => setMetric(v as Metric)} options={[{ id: 'impressions', label: 'Impressions' }, { id: 'clicks', label: 'Clicks' }]} />
          <Select
            label="Queries"
            value={seg}
            onChange={v => setSegment(v as Segment)}
            options={[...(hasBrand ? [{ id: 'nonBrand', label: 'Non-brand' }, { id: 'brand', label: 'Brand' }] : []), { id: 'total', label: a.data.totalIncludesAnonymised ? 'All (incl. anonymised)' : 'All' }]}
          />
          <Select label="Range" value={range} onChange={setRange} options={RANGES.filter(r => r.id === 'all' || +r.id < a.historyDays)} />
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={lastYear} onChange={e => setLastYear(e.target.checked)} disabled={!hasLy} className="accent-[#101ec5]" />
            Last year
          </label>
        </div>
        <TrendChart
          dates={dates}
          unit={`${segLabel} ${metric} per day`}
          ariaLabel={`${segLabel} ${metric} per day from ${dates[0] || 'n/a'} to ${dates[dates.length - 1] || 'n/a'}`}
          annotations={annotations}
          series={[
            { id: 'd', label: 'Daily', color: C.bars, values: chart.map(p => p.value), kind: 'bars' },
            { id: 'ma7', label: '7-day average', color: C.primary, values: chart.map(p => p.ma7), width: 2 },
            { id: 'ma28', label: '28-day average', color: C.third, values: chart.map(p => p.ma28), width: 2.5 },
            ...(hasLy && lastYear ? [{ id: 'ly', label: 'Last year (7-day)', color: C.second, values: chart.map(p => p.lastYear7), dash: '5 4', width: 1.75 }] : [])
          ]}
        />
        <Legend
          items={[
            { label: 'Daily', color: C.bars, bar: true },
            { label: '7-day average', color: C.primary },
            { label: '28-day average', color: C.third },
            ...(hasLy && lastYear ? [{ label: 'Same weekdays last year', color: C.second, dash: true }] : [])
          ]}
        />
        {annotations.length > 0 && (
          <Note tone="warn">
            {annotations.map(x => (
              <span key={x.date} className="block">
                <strong>{x.label}</strong> ({fmtRange(x.date, x.date).split(' to ')[0]}): {x.detail}
              </span>
            ))}
          </Note>
        )}
        {a.data.source === 'local' && <Note>These are the Search Console rows synced into this browser (query rows only, so anonymised queries are not included). Fetch 16 months from Search Console for the full totals, year over year and seasonality.</Note>}
      </Section>

      <Section icon={Tag} title="Brand vs non-brand" badge={<SourceBadge kind="measured" />} subtitle={`Brand queries contain one of the project's brand terms: ${(a.data.brandTerms || []).join(', ') || 'none set'}. Non-brand demand is the market you compete for.`}>
        {!a.brand ? (
          <Note tone="warn">This project has no brand terms, so every query counts as non-brand. Add brand terms in the project settings, then refresh, to separate searches for your name from market demand.</Note>
        ) : (
          <>
            <SplitBar
              ariaLabel="Clicks: brand vs non-brand"
              parts={[
                { label: 'Non-brand clicks', value: a.brand.nonBrandClicks, color: C.primary },
                { label: 'Brand clicks', value: a.brand.brandClicks, color: C.second }
              ]}
            />
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-xs uppercase text-slate-500 tracking-wider">
                    <th className="text-left py-1.5 pr-3">Last {a.windowDays} days</th>
                    <th className="text-right px-3">Impressions</th>
                    <th className="text-right px-3">Clicks</th>
                    <th className="text-right pl-3">Share of clicks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-1.5 pr-3 font-semibold">
                      <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: C.primary }} />
                      Non-brand
                    </td>
                    <td className="text-right font-mono px-3">{fmtN(a.brand.nonBrandImpressions)}</td>
                    <td className="text-right font-mono px-3">{fmtN(a.brand.nonBrandClicks)}</td>
                    <td className="text-right font-mono pl-3">{fmtPct(a.brand.brandShareClicks === null ? null : 100 - a.brand.brandShareClicks)}</td>
                  </tr>
                  <tr>
                    <td className="py-1.5 pr-3 font-semibold">
                      <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: C.second }} />
                      Brand
                    </td>
                    <td className="text-right font-mono px-3">{fmtN(a.brand.brandImpressions)}</td>
                    <td className="text-right font-mono px-3">{fmtN(a.brand.brandClicks)}</td>
                    <td className="text-right font-mono pl-3">{fmtPct(a.brand.brandShareClicks)}</td>
                  </tr>
                  {a.brand.anonymisedImpressions !== null && m.analysis?.windowDays ? (
                    <tr className="text-slate-500">
                      <td className="py-1.5 pr-3">Anonymised (no query shown)</td>
                      <td className="text-right font-mono px-3">{fmtN(a.brand.anonymisedImpressions)}</td>
                      <td className="text-right font-mono px-3">
                        {fmtN(Math.max(0, sumRange(a.series.total, a.data.windows.cur!.start, a.data.windows.cur!.end, 'clicks') - a.brand.brandClicks - a.brand.nonBrandClicks))}
                      </td>
                      <td className="text-right font-mono pl-3">n/a</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            {gscBrand !== null && (
              <p className="text-xs text-slate-500">
                Cross-check: Search Console's own branded classification puts brand at {fmtPct(gscBrand)} of clicks for the same days (it also recognises misspellings and products, so it can differ).
              </p>
            )}
          </>
        )}
      </Section>
    </div>
  );
};
