import React, { useState } from 'react';
import { Sparkles, Loader2, ChevronDown } from 'lucide-react';
import type { BusinessProfile } from '../../types';
import { BUSINESS_FIELDS, analyzeBusiness, businessAiAvailable, emptyBusiness, hasBusiness } from '../../services/businessAi';

interface Props {
  value?: BusinessProfile;
  onChange: (b: BusinessProfile) => void;
  name: string;
  domain: string;
  websiteId?: string;
}

/** Business profile of a project: "Analyze with AI" reads the website and fills it; every field stays editable. */
export const BusinessProfileEditor: React.FC<Props> = ({ value, onChange, name, domain, websiteId }) => {
  const b = value || emptyBusiness();
  const [open, setOpen] = useState(hasBusiness(value));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ai = businessAiAvailable();

  const set = (key: keyof BusinessProfile, raw: string, list?: boolean) =>
    onChange({ ...b, [key]: list ? raw.split('\n').map(s => s.trim()).filter(Boolean) : raw, updatedAt: new Date().toISOString() } as BusinessProfile);

  const analyze = async () => {
    setError('');
    setBusy(true);
    try {
      const next = await analyzeBusiness({ name, domain, websiteId, current: hasBusiness(value) ? value : undefined });
      onChange(next);
      setOpen(true);
    } catch (e: any) {
      setError(e?.message || 'Could not analyze the website.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border border-slate-200 rounded-xl">
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-3">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 text-left min-w-0">
          <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? '' : '-rotate-90'}`} />
          <span className="font-bold text-slate-800">Business profile</span>
          {hasBusiness(value) && <span className="whitespace-nowrap shrink-0 text-[10px] px-1.5 py-0.5 rounded-full font-bold border bg-emerald-50 text-emerald-700 border-emerald-200">{value?.source === 'ai' ? 'AI filled' : 'Filled'}</span>}
        </button>
        <button type="button" onClick={analyze} disabled={busy || !ai || !domain.trim()} title={!ai ? 'Set up AI in Settings, AI first' : !domain.trim() ? 'Enter the domain first' : ''} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101ec5] hover:bg-[#0c169a] text-white text-[11px] font-bold disabled:opacity-50">
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {busy ? 'Reading the website…' : hasBusiness(value) ? 'Analyze again with AI' : 'Analyze with AI'}
        </button>
      </div>
      <p className="px-3.5 -mt-1.5 pb-3 text-[10px] text-slate-500 leading-relaxed">
        Industry, offering, target audience, markets, competitors and goals. Reports use this to write commentary that fits the business.
        {!ai && <> <a href="#/settings?section=ai" className="text-[#101ec5] font-semibold hover:underline">Set up AI</a> to fill it automatically, or type it in.</>}
      </p>
      {error && <p className="mx-3.5 mb-3 p-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">{error}</p>}
      {open && (
        <div className="px-3.5 pb-3.5 grid sm:grid-cols-2 gap-2.5 border-t border-slate-100 pt-3">
          {value?.analyzedAt && <p className="sm:col-span-2 text-[10px] text-slate-500">AI analysis from {new Date(value.analyzedAt).toLocaleDateString()}. Please check it; competitors and market insights are AI suggestions.</p>}
          {BUSINESS_FIELDS.map(f => {
            const v = (b as any)[f.key];
            const text = Array.isArray(v) ? v.join('\n') : String(v || '');
            const wide = f.key === 'summary' || f.key === 'marketInsights';
            return (
              <label key={f.key} className={`block ${wide ? 'sm:col-span-2' : ''}`}>
                <span className="block text-[11px] font-bold text-slate-700 mb-0.5">{f.label}{f.list && <span className="font-normal text-slate-400"> (one per line)</span>}</span>
                {f.list || wide ? (
                  <textarea rows={f.list ? Math.min(5, Math.max(2, text.split('\n').length)) : 3} value={text} onChange={e => set(f.key, e.target.value, f.list)} placeholder={f.hint} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none resize-y" />
                ) : (
                  <input value={text} onChange={e => set(f.key, e.target.value)} placeholder={f.hint} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none" />
                )}
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
};
