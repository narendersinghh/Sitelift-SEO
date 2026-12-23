import React from 'react';
import { RankSource } from '../../types';
import { dayLabel } from '../../services/comparePeriod';

/** "Est." (Search Console estimate) or "Live" (rank provider SERP check) pill, with the market and date in the tooltip. */
export const RankSourceBadge: React.FC<{ source?: RankSource; scope?: string; asOf?: string | null; className?: string }> = ({ source, scope, asOf, className = '' }) => {
  if (!source) return null;
  const live = source === 'live';
  const when = asOf ? ` Checked ${dayLabel(asOf)}.` : '';
  const title = live
    ? `Live Google result from your rank provider for ${scope || 'this keyword'}.${when}`
    : `Estimate: Search Console average position over 28 days for ${scope || 'this keyword'}. Can differ from a live search by a few positions.${when}`;
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap shrink-0 text-[11px] leading-4 px-1.5 rounded-full font-bold uppercase tracking-wide border ${live ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'} ${className}`}>
      {live ? 'Live' : 'Est.'}
    </span>
  );
};
