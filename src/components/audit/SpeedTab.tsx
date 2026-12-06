import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Gauge, KeyRound, Loader2, Smartphone, TrendingUp } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditCruxRecord, AuditOriginCwv, AuditSpeedResponse, CwvRating } from '../../types/audit';
import { PsiCard } from './PageDetailModal';
import { Badge, Empty, LineChart, NA, Note, RatingBadge, Section, card, fmtCls, fmtMs, fmtN, psiTone, shortUrl, tdCls, thCls } from './ui';

const rate = (metric: 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb', v: number | null | undefined): CwvRating => {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const t = { lcp: [2500, 4000], inp: [200, 500], cls: [0.1, 0.25], fcp: [1800, 3000], ttfb: [800, 1800] }[metric];
  return v <= t[0] ? 'good' : v <= t[1] ? 'ni' : 'poor';
};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const OriginCard: React.FC<{ label: string; o: AuditOriginCwv | null; error?: string | null }> = ({ label, o, error }) => (
  <div className="p-3.5 rounded-xl border border-slate-200 space-y-2 min-w-0">
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-xs font-semibold text-slate-800">{label}</span>
      {o && (
        <Badge className={o.passed ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}>
          {o.passed ? 'Core Web Vitals passed' : 'Core Web Vitals failed'}
        </Badge>
      )}
    </div>
    {o ? (
      <dl className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-[12px]">
        {[
          ['LCP', fmtMs(o.lcpMs), o.lcpRating],
          ['INP', fmtMs(o.inpMs), o.inpRating],
          ['CLS', fmtCls(o.cls), o.clsRating],
          ['FCP', fmtMs(o.fcpMs), rate('fcp', o.fcpMs)],
          ['TTFB', fmtMs(o.ttfbMs), rate('ttfb', o.ttfbMs)]
        ].map(([k, v, r]) => (
          <div key={k as string} className="min-w-0">
            <dt className="text-slate-500">{k}</dt>
            <dd className="font-heading font-bold text-sm text-slate-900">{v}</dd>
            <RatingBadge r={r as CwvRating} />
          </div>
        ))}
      </dl>
    ) : (
      <p className="text-[12px] text-slate-500">{error || 'Not enough Chrome traffic for field data.'}</p>
    )}
  </div>
);

export const SpeedTab: React.FC<{ siteId: string; run?: string; version: number; hasApiKey: boolean }> = ({ siteId, run, version, hasApiKey }) => {
  const [d, setD] = useState<AuditSpeedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setError(null);
    auditApi
      .speed(siteId, run)
      .then(r => !off && setD(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load speed data.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version]);

  if (error) return <Note tone="error">{error}</Note>;
  if (!d)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading speed data…
      </div>
    );

  const st = d.status;
  if (!d.data) {
    if (st?.skipped === 'no_key' || (!hasApiKey && st?.skipped !== 'stopped'))
      return (
        <Empty icon={KeyRound} title="Add a Google API key for speed checks">
          <p>
            Speed checks use the PageSpeed Insights API (lab tests on a sample of {fmtN(st?.sample ?? d.sample.length)} pages: the homepage and one page per template) and the Chrome UX
            Report (real visitor data for the whole site and for each sampled page).
          </p>
          <p>An administrator adds the key in Settings &gt; Google & Search APIs. Enable both APIs on the same Google Cloud project. Both are free within Google's quotas.</p>
          <p>The crawl measured an average server response time (TTFB) of {fmtMs(d.avgTtfb)}.</p>
        </Empty>
      );
    return (
      <Empty icon={Gauge} title="No speed data in this audit">
        <p>
          {st?.skipped === 'off'
            ? 'The PageSpeed sample is set to 0 in Settings, so no speed tests ran.'
            : st?.skipped === 'stopped'
              ? 'The audit was stopped early, so speed checks did not run. Run it again to test speed.'
              : st?.error || 'The audit finished before speed checks ran.'}
        </p>
        <p>The crawl measured an average server response time (TTFB) of {fmtMs(d.avgTtfb)}.</p>
      </Empty>
    );
  }

  const sum = d.summary;
  const hist = d.data.origin?.history;
  const periods = hist?.ok ? hist.periods || [] : [];
  const labels = periods.map(p => (p?.lastDate ? `${p.lastDate.year}-${String(p.lastDate.month).padStart(2, '0')}-${String(p.lastDate.day).padStart(2, '0')}` : ''));
  const series = (k: string) => {
    const v = hist?.ok ? hist.metrics?.[k] : null;
    return Array.isArray(v) ? v.map(x => num(x)) : [];
  };
  const lcpS = series('largest_contentful_paint');
  const inpS = series('interaction_to_next_paint');
  const clsS = series('cumulative_layout_shift');
  const rows = d.sample.map(u => ({ url: u, psi: d.data!.psi[u], crux: d.data!.crux[u] as AuditCruxRecord | undefined }));
  const home = d.sample[0];

  return (
    <div className="space-y-5">
      {st?.error && <Note tone="warn">{st.error}</Note>}
      <Section icon={Smartphone} title="Real visitors (Chrome UX Report)" subtitle="75th percentile over the last 28 days for the whole website. Core Web Vitals pass when LCP, INP and CLS are all good.">
        {sum ? (
          <div className="grid md:grid-cols-2 gap-3">
            <OriginCard label="Mobile" o={sum.origin.phone} error={sum.origin.phoneError} />
            <OriginCard label="Desktop" o={sum.origin.desktop} error={sum.origin.desktopError} />
          </div>
        ) : (
          <p className="text-xs text-slate-500">{NA}</p>
        )}
        <p className="text-[12px] text-slate-500">Good: LCP up to 2.5 s, INP up to 200 ms, CLS up to 0.1. Poor: LCP over 4 s, INP over 500 ms, CLS over 0.25.</p>
      </Section>

      {(lcpS.some(v => v !== null) || inpS.some(v => v !== null) || clsS.some(v => v !== null)) && (
        <Section icon={TrendingUp} title="Mobile trend, 40 weeks" subtitle="Weekly 75th percentile for the whole website. Green: good range; red: poor range.">
          <div className="grid lg:grid-cols-3 gap-4">
            {[
              { t: 'LCP', v: lcpS, good: 2500, poor: 4000, f: (x: number) => fmtMs(x) },
              { t: 'INP', v: inpS, good: 200, poor: 500, f: (x: number) => fmtMs(x) },
              { t: 'CLS', v: clsS, good: 0.1, poor: 0.25, f: (x: number) => x.toFixed(2) }
            ].map(m => {
              const vals = m.v.filter((x): x is number => x !== null);
              const hi = Math.max(m.poor * 1.15, ...(vals.length ? vals : [0]));
              return (
                <div key={m.t}>
                  <div className="text-[12px] font-semibold text-slate-700 mb-1">{m.t}</div>
                  <LineChart
                    values={m.v}
                    labels={labels}
                    min={0}
                    max={hi}
                    height={110}
                    format={m.f}
                    ariaLabel={`${m.t} weekly 75th percentile`}
                    bands={[
                      { from: 0, to: m.good, cls: 'fill-emerald-50' },
                      { from: m.poor, to: hi, cls: 'fill-rose-50' }
                    ]}
                  />
                </div>
              );
            })}
          </div>
        </Section>
      )}

      <Section
        icon={Gauge}
        title="PageSpeed Insights sample"
        subtitle={`Lab tests (Lighthouse) on ${fmtN(d.sample.length)} pages: the homepage and the most linked page of each URL template. Average performance: mobile ${sum?.psiMobile ?? NA}, desktop ${sum?.psiDesktop ?? NA}.`}
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/80 border-b border-slate-200">
              <tr>
                <th className={thCls}>Page</th>
                <th className={thCls}>Mobile</th>
                <th className={thCls}>Desktop</th>
                <th className={thCls + ' text-right'}>LCP lab</th>
                <th className={thCls + ' text-right'}>TBT lab</th>
                <th className={thCls + ' text-right'}>CLS lab</th>
                <th className={thCls}>Field (URL)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(r => {
                const m = r.psi?.mobile;
                const dk = r.psi?.desktop;
                const cx = r.crux;
                const fl = cx?.ok ? num(cx.metrics?.largest_contentful_paint) : null;
                const fi = cx?.ok ? num(cx.metrics?.interaction_to_next_paint) : null;
                const fc = cx?.ok ? num(cx.metrics?.cumulative_layout_shift) : null;
                const isOpen = open === r.url;
                return (
                  <React.Fragment key={r.url}>
                    <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.url)}>
                      <td className={tdCls + ' max-w-[320px]'}>
                        <button type="button" className="flex items-start gap-1 text-left font-mono text-[#101ec5] break-all" aria-expanded={isOpen}>
                          {isOpen ? <ChevronDown className="w-3.5 h-3.5 shrink-0 mt-px" /> : <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-px" />}
                          {shortUrl(r.url, home)}
                        </button>
                      </td>
                      <td className={tdCls}>{!r.psi ? <span className="text-slate-400">not run</span> : <Badge className={psiTone(m?.ok ? m.scores?.performance : null)}>{m?.ok ? m.scores?.performance ?? NA : 'failed'}</Badge>}</td>
                      <td className={tdCls}>{!r.psi ? <span className="text-slate-400">not run</span> : <Badge className={psiTone(dk?.ok ? dk.scores?.performance : null)}>{dk?.ok ? dk.scores?.performance ?? NA : 'failed'}</Badge>}</td>
                      <td className={tdCls + ' text-right whitespace-nowrap'}>{fmtMs(m?.lab?.lcpMs)}</td>
                      <td className={tdCls + ' text-right whitespace-nowrap'}>{fmtMs(m?.lab?.tbtMs)}</td>
                      <td className={tdCls + ' text-right'}>{fmtCls(m?.lab?.cls)}</td>
                      <td className={tdCls + ' whitespace-nowrap'}>
                        {cx?.ok ? (
                          <span className="inline-flex items-center gap-1">
                            <RatingBadge r={rate('lcp', fl)} />
                            <span className="text-[12px] text-slate-500">
                              LCP {fmtMs(fl)}, INP {fmtMs(fi)}, CLS {fmtCls(fc)}
                            </span>
                          </span>
                        ) : (
                          <span className="text-[12px] text-slate-400" title={cx?.error || ''}>
                            {cx ? 'not enough traffic' : NA}
                          </span>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50/50">
                        <td colSpan={7} className="px-3 py-3">
                          {r.psi ? (
                            <div className="grid md:grid-cols-2 gap-3">
                              <PsiCard label="Mobile" r={m} />
                              <PsiCard label="Desktop" r={dk} />
                            </div>
                          ) : (
                            <p className="text-xs text-slate-500">This page was not tested in this audit.</p>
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
        {Object.keys(d.templates).length > 0 && (
          <div className="px-4 sm:px-5 py-3 border-t border-slate-100 text-[12px] text-slate-500">
            <span className="font-semibold text-slate-600">URL templates found: </span>
            {(Object.entries(d.templates) as [string, number][])
              .sort((a, b) => b[1] - a[1])
              .slice(0, 20)
              .map(([t, n]) => `${t} (${fmtN(n)})`)
              .join(', ')}
          </div>
        )}
      </Section>
      <p className="text-[11px] text-slate-400">
        Lab scores come from one Lighthouse run on Google's servers and vary between runs by a few points. Field data is what real Chrome users experienced and is what Google uses for
        ranking.
      </p>
    </div>
  );
};
