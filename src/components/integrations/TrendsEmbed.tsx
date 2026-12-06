import React, { useMemo, useState } from 'react';
import { ExternalLink } from 'lucide-react';

/*
 * Google Trends charts using Google's own embed pages (trends.google.com/trends/embed/explore/...).
 * The iframe is created only when this component renders, so nothing loads from Google until shown.
 * CSP: public/.htaccess allows frame-src https://trends.google.com (no third-party script is loaded).
 */

export type TrendsTime = 'now 7-d' | 'today 3-m' | 'today 12-m' | 'today 5-y';
export const TRENDS_TIMES: { id: TrendsTime; label: string }[] = [
  { id: 'now 7-d', label: '7 days' },
  { id: 'today 3-m', label: '3 months' },
  { id: 'today 12-m', label: '12 months' },
  { id: 'today 5-y', label: '5 years' },
];

const cleanTerms = (terms: string[]) =>
  Array.from(new Set(terms.map(t => t.replace(/,/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean))).slice(0, 5);

/** Google's embed URL for one widget (TIMESERIES or RELATED_QUERIES). geo '' = worldwide. */
export function trendsEmbedUrl(widget: 'TIMESERIES' | 'RELATED_QUERIES', terms: string[], geo: string, time: TrendsTime, hl = 'en'): string {
  const t = cleanTerms(terms);
  const g = (geo || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
  const req = { comparisonItem: t.map(keyword => ({ keyword, geo: g, time })), category: 0, property: '' };
  const eq = new URLSearchParams({ q: t.join(','), ...(g ? { geo: g } : {}), date: time }).toString();
  const tz = String(new Date().getTimezoneOffset());
  return `https://trends.google.com/trends/embed/explore/${widget}?` + new URLSearchParams({ req: JSON.stringify(req), tz, eq, hl }).toString();
}

/** Link to the same comparison on trends.google.com. */
export function trendsExploreUrl(terms: string[], geo: string, time: TrendsTime, hl = 'en'): string {
  const g = (geo || '').toUpperCase().slice(0, 2);
  return 'https://trends.google.com/trends/explore?' + new URLSearchParams({ q: cleanTerms(terms).join(','), ...(g ? { geo: g } : {}), date: time, hl }).toString();
}

interface Props {
  terms: string[];
  /** ISO2 country, '' for worldwide. */
  geo: string;
  hl?: string;
  initialTime?: TrendsTime;
  showRelated?: boolean;
}

export const TrendsEmbed: React.FC<Props> = ({ terms, geo, hl = 'en', initialTime = 'today 12-m', showRelated = true }) => {
  const [time, setTime] = useState<TrendsTime>(initialTime);
  const t = useMemo(() => cleanTerms(terms), [terms]);
  if (!t.length) return null;
  const frame = (widget: 'TIMESERIES' | 'RELATED_QUERIES', h: number, title: string) => (
    <iframe
      key={widget + time + t.join('|') + geo}
      title={title}
      src={trendsEmbedUrl(widget, t, geo, time, hl)}
      loading="lazy"
      className="w-full rounded-xl border border-slate-200 bg-white"
      style={{ height: h }}
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
    />
  );
  return (
    <div className="space-y-2 min-w-0">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-bold text-slate-700">Third party: Google Trends (relative 0-100)</span>
        <div className="flex items-center gap-1 flex-wrap" role="group" aria-label="Time range">
          {TRENDS_TIMES.map(o => (
            <button key={o.id} type="button" onClick={() => setTime(o.id)} aria-pressed={time === o.id} className={`px-2 py-0.5 rounded-lg text-[11px] font-semibold border ${time === o.id ? 'bg-[#101ec5] text-white border-[#101ec5]' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'}`}>{o.label}</button>
          ))}
        </div>
        <a href={trendsExploreUrl(t, geo, time, hl)} target="_blank" rel="noopener noreferrer" className="text-[11px] font-bold text-[#101ec5] flex items-center gap-1 whitespace-nowrap">Open in Google Trends<ExternalLink className="w-3 h-3" /></a>
      </div>
      {frame('TIMESERIES', 360, 'Google Trends interest over time')}
      {showRelated && frame('RELATED_QUERIES', 420, 'Google Trends related queries')}
      <p className="text-[11px] text-slate-500">100 is the peak for the chosen terms, place and time. It is not a search count.</p>
    </div>
  );
};
