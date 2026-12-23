import React, { useCallback, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { Keyword, KeywordIntent, Website } from '../../types';
import { storage } from '../../services/storage';
import { can } from '../../services/permissions';

const norm = (k: string) => k.trim().replace(/\s+/g, ' ').toLowerCase();

export interface KeywordTracker {
  /** Already in the project's keyword list (any country or device). */
  has: (keyword: string) => boolean;
  add: (keyword: string, intent?: string) => void;
  /** The user may add keywords to this project. */
  canAdd: boolean;
  market: string;
}

/** Adds keywords found in an analysis to the project's tracked keywords. Research websites have no keyword list. */
export function useKeywordTracker(website: Website, o: { country?: string; language?: string; device?: 'desktop' | 'mobile'; tag: string; external?: boolean }): KeywordTracker {
  const read = () => new Set(o.external ? [] : storage.getKeywords(website.id).map(k => norm(k.keyword)));
  const [state, setState] = useState(() => ({ id: website.id, keys: read() }));
  const keys = state.id === website.id ? state.keys : read();
  const country = (o.country || website.defaultCountry || 'IN').toUpperCase().replace(/^UK$/, 'GB');
  const device = o.device || website.defaultDevice || 'mobile';
  const add = (text: string, intent?: string) => {
    const now = read();
    if (!now.has(norm(text))) {
      const isBranded = (website.brandTerms || []).some(b => b && text.toLowerCase().includes(b.toLowerCase()));
      const i: KeywordIntent = isBranded ? 'navigational' : intent === 'informational' || intent === 'transactional' || intent === 'navigational' ? intent : 'commercial';
      const kw: Keyword = {
        id: `kw-${o.tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        websiteId: website.id,
        keyword: text.trim().replace(/\s+/g, ' '),
        targetUrl: '',
        priority: 'medium',
        category: isBranded ? 'Brand' : i === 'informational' ? 'Informational' : 'Commercial',
        intent: i,
        tags: [o.tag],
        country,
        language: o.language || 'en',
        device,
        status: 'active',
        isBranded,
        currentRank: null,
        previousRank: null,
        bestRank: null,
        lastTrackedAt: null,
        createdAt: new Date().toISOString()
      };
      storage.saveKeyword(kw);
      now.add(norm(text));
    }
    setState({ id: website.id, keys: now });
  };
  return { has: useCallback((k: string) => keys.has(norm(k)), [keys]), add, canAdd: !o.external && can('keywords'), market: `${country}, ${device}` };
}

/** "Track" button of a keyword row, or a "Tracked" pill when the keyword is in the list. */
export const TrackKeyword: React.FC<{ t: KeywordTracker; keyword: string; intent?: string }> = ({ t, keyword, intent }) =>
  t.has(keyword) ? (
    <span title="In the keyword list of this project" className="inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-700">
      <Check className="w-3 h-3 shrink-0" aria-hidden="true" /> Tracked
    </span>
  ) : t.canAdd ? (
    <button type="button" onClick={() => t.add(keyword, intent)} title={`Add to the tracked keywords (${t.market})`} aria-label={`Track ${keyword}`} className="inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-[#101ec5]/30 bg-white px-1.5 py-0.5 text-[11px] font-semibold text-[#101ec5] hover:bg-[#101ec5]/5">
      <Plus className="w-3 h-3 shrink-0" aria-hidden="true" /> Track
    </button>
  ) : null;
