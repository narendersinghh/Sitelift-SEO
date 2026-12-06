import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import type { CmpSerpDetail } from '../../types/competitors';
import { FEATURE_LABEL, Notice, Pill, SourceBadge, Spinner, day } from './ui';

const hostOf = (u: string) => {
  try { return new URL(u).hostname.replace(/^www\d?\./, ''); } catch { return u; }
};
const belongs = (h: string, d: string) => h === d || h.endsWith('.' + d);

/** The stored Google result page for one keyword of the latest run. */
export const SerpModal: React.FC<{ siteId: string; keyword: string; domains: string[]; site: string; color: (d: string) => string; onClose: () => void }> = ({ siteId, keyword, domains, site, color, onClose }: { siteId: string; keyword: string; domains: string[]; site: string; color: (d: string) => string; onClose: () => void }) => {
  const [d, setD] = useState<CmpSerpDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    competitorsApi.serp(siteId, keyword).then(setD).catch(e => setErr(errorMessage(e)));
  }, [siteId, keyword]);
  return (
    <Modal onClose={onClose} ariaLabel={`Google results for ${keyword}`} className="bg-white rounded-2xl shadow-xl w-full max-w-2xl" bodyClassName="p-5">
      <h2 className="font-heading font-bold text-slate-900 pr-8 flex flex-wrap items-center gap-2"><span>{keyword}</span>{d && <SourceBadge tag="third_party" detail={`${d.market.country.toUpperCase()}, ${d.market.device}, ${day(d.fetchedAt)}`} />}</h2>
      {!d && !err && <div className="mt-4"><Spinner label="Loading..." /></div>}
      {err && <Notice tone="error" className="mt-3">{err}</Notice>}
      {d && (
        <div className="mt-3 space-y-3 text-xs">
          {d.error && <Notice tone="error">This search failed: {d.error}</Notice>}
          {d.features.length > 0 && <div className="flex flex-wrap gap-1.5">{d.features.map(f => <Pill key={f}>{FEATURE_LABEL[f] || f}</Pill>)}</div>}
          {d.snippetUrl && <div className="text-slate-600">Featured snippet: <span className="font-semibold text-slate-900 break-all">{d.snippetUrl}</span></div>}
          <ol className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {d.organic.map(([p, url, title]) => {
              const h = hostOf(url);
              const dom = domains.find(x => belongs(h, x));
              return (
                <li key={p + url} className={`flex gap-2 px-3 py-2 ${dom === site ? 'bg-blue-50/60' : ''}`}>
                  <span className="font-mono font-bold text-slate-500 w-6 text-right shrink-0">{p}</span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      {dom && <span className="w-2 h-2 rounded-full shrink-0" style={{ background: color(dom) }} aria-hidden="true" />}
                      <span className="font-semibold text-slate-900 truncate">{title || h}</span>
                    </span>
                    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className="text-[#101ec5] break-all inline-flex items-center gap-1">{url}<ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" /></a>
                  </span>
                </li>
              );
            })}
            {d.organic.length === 0 && <li className="px-3 py-2 text-slate-500">No organic results stored.</li>}
          </ol>
          {d.paa.length > 0 && <div><div className="font-bold text-slate-700 mb-1">People also ask</div><ul className="list-disc pl-5 text-slate-600">{d.paa.map(q => <li key={q}>{q}</li>)}</ul></div>}
          {d.related.length > 0 && <div><div className="font-bold text-slate-700 mb-1">Related searches</div><div className="flex flex-wrap gap-1.5">{d.related.map(q => <Pill key={q}>{q}</Pill>)}</div></div>}
        </div>
      )}
    </Modal>
  );
};
