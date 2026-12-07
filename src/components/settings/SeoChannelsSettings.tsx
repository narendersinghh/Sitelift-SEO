import React from 'react';
import { BarChart3 } from 'lucide-react';
import { storage } from '../../services/storage';
import { DEFAULT_SEO_CHANNELS, GA4_CHANNELS, seoChannelSet } from '../../services/channels';
import type { GlobalSettings } from '../../types';

/** Which GA4 channels count as organic (SEO) sessions. Saved as soon as a box is ticked. */
export function SeoChannelsSettings({ canEdit, onSaved }: { canEdit: boolean; onSaved: (s: GlobalSettings) => void }) {
  const cur = seoChannelSet(storage.getSettings().seoChannels);
  const save = (list: string[]) => {
    const s = storage.getSettings();
    const next = { ...s, seoChannels: list.length ? list : [...DEFAULT_SEO_CHANNELS] };
    storage.saveSettings(next);
    onSaved(next);
  };
  const toggle = (c: string) => {
    const set = new Set(cur);
    if (set.has(c)) set.delete(c);
    else set.add(c);
    if (!set.size) return;
    save(GA4_CHANNELS.filter(x => set.has(x)));
  };
  const isDefault = cur.size === DEFAULT_SEO_CHANNELS.length && DEFAULT_SEO_CHANNELS.every(c => cur.has(c));
  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3 shadow-xs" id="seo-channels">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2"><BarChart3 className="w-4 h-4 text-[#101ec5]" />Organic sessions: GA4 channels counted</div>
        {canEdit && !isDefault && <button type="button" onClick={() => save([])} className="px-3 py-1.5 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-xl text-xs font-bold text-slate-700">Reset to default</button>}
      </div>
      <p className="text-xs text-slate-600 leading-relaxed">Every sessions number in Sitelift (dashboard, pages, declining pages, reports) counts only the sessions from these GA4 default channel groups, by the session's channel. The default is traffic that SEO work earns: Organic Search, Organic Video, Organic Shopping, Referral and AI Assistant. Saved as soon as you tick a box.</p>
      <fieldset disabled={!canEdit} className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1.5 min-w-0">
        <legend className="sr-only">Channels counted as organic</legend>
        {GA4_CHANNELS.map(c => (
          <label key={c} className="flex items-center gap-2 text-[12px] text-slate-800 font-medium cursor-pointer">
            <input type="checkbox" checked={cur.has(c)} onChange={() => toggle(c)} className="accent-[#101ec5]" />
            {c}
          </label>
        ))}
      </fieldset>
    </div>
  );
}
