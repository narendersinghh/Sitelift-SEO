import React from 'react';
import type { TabProps } from './CompetitorsView';
import { NeedsRun } from './OverviewTab';
import { Card, FEATURE_LABEL, Notice, Pill, PosCell, SourceBadge, num, pct, tdc, thc } from './ui';

export const FeaturesTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, color } = props;
  const a = data.analysis;
  if (!a) return <NeedsRun {...props} />;
  const prov = a.run.providerLabel;
  const total = Math.max(1, a.keywordsCounted);
  const feats = Object.entries(a.features.counts).sort((x, y) => y[1] - x[1]);
  const fsTotal = a.features.counts.featured_snippet || 0;
  const tracked = new Set(a.domains.map(d => d.domain));
  return (
    <div className="space-y-4">
      {!a.run.aioDetection && <Notice tone="info">{prov} does not report AI Overviews, so AI Overview counts are unknown (not zero) and the AI Overview factor in share of voice was not applied. SerpApi, DataForSEO and Bright Data report them.</Notice>}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="SERP features in the sample" badge={<SourceBadge tag="third_party" detail={prov} />}>
          {feats.length === 0 ? <p className="text-xs text-slate-500">No SERP features were reported.</p> : (
            <ul className="space-y-2 text-xs">
              {feats.map(([f, n]) => (
                <li key={f} className="grid grid-cols-[140px_1fr_80px] items-center gap-2">
                  <span className="font-semibold text-slate-800 truncate">{FEATURE_LABEL[f] || f}</span>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true"><div className="h-full rounded-full bg-[#101ec5]" style={{ width: `${(n / total) * 100}%` }} /></div>
                  <span className="text-right font-mono text-slate-700">{n} · {pct(n / total, 0)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-slate-500 mt-3">Share of the {a.keywordsCounted} sampled keywords whose result page shows the feature.</p>
        </Card>
        <Card title="Who owns the featured snippets" badge={<SourceBadge tag="third_party" detail={prov} />}>
          {fsTotal === 0 ? <p className="text-xs text-slate-500">No featured snippets in this sample.</p> : (
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200"><th className={`${thc} text-left`}>Domain</th><th className={`${thc} text-right`}>Snippets</th><th className={`${thc} text-right`}>Share</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {a.features.snippetOwners.map(o => (
                  <tr key={o.domain} className={o.isSite ? 'bg-blue-50/40' : ''}>
                    <td className={tdc}>
                      <span className="inline-flex items-center gap-1.5">
                        {tracked.has(o.domain) && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(o.domain) }} aria-hidden="true" />}
                        <span className="font-semibold text-slate-900">{o.domain}</span>
                        {o.isSite && <Pill tone="blue">You</Pill>}
                        {o.isCompetitor && <Pill>Competitor</Pill>}
                      </span>
                    </td>
                    <td className={`${tdc} text-right font-mono`}>{o.count}</td>
                    <td className={`${tdc} text-right font-mono`}>{pct(o.count / fsTotal, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card title="Snippet opportunities" badge={<SourceBadge tag="third_party" detail={prov} />}>
        <p className="text-xs text-slate-500 mb-3">Another site holds the featured snippet while you already rank in the top 10. Snippets are usually taken from top 10 pages, so these are the closest to win: answer the question directly under a matching heading.</p>
        {a.features.snippetOpportunities.length === 0 ? <p className="text-xs text-slate-500">None in this sample.</p> : (
          <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200"><tr><th className={`${thc} text-left`}>Keyword</th><th className={`${thc} text-right`}>You</th><th className={`${thc} text-left`}>Snippet owner</th><th className={`${thc} text-right`}>Weight</th></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {a.features.snippetOpportunities.map(o => (
                  <tr key={o.keyword}>
                    <td className={`${tdc} min-w-[150px] font-semibold text-slate-900`}>{o.keyword}</td>
                    <td className={`${tdc} text-right`}><PosCell p={o.sitePos} /></td>
                    <td className={tdc}>{o.owner || 'n/a'}</td>
                    <td className={`${tdc} text-right font-mono`}>{num(o.weight)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
