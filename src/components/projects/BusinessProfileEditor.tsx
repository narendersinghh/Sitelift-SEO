import React, { useState } from 'react';
import { Sparkles, Loader2, ChevronDown } from 'lucide-react';
import type { BusinessProfile } from '../../types';
import { dateText } from '../../utils/dates';
import { BUSINESS_FIELDS, businessAiProblem, emptyBusiness, hasBusiness } from '../../services/businessAi';
import { AI_SETTINGS_HREF } from '../../services/aiService';
import { BusinessAnalysisFeedback, analyzeLabel, useBusinessAnalysis } from './businessAnalysis';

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
  const analysis = useBusinessAnalysis();
  const busy = analysis.busy;
  const aiProblem = businessAiProblem();
  const noDomain = !domain.trim();

  // The list being typed keeps its raw text (spaces and new lines) until the field loses focus.
  const [typing, setTyping] = useState<{ key: string; raw: string } | null>(null);
  const set = (key: keyof BusinessProfile, raw: string, list?: boolean) =>
    onChange({ ...b, [key]: list ? raw.split('\n').map(s => s.trim()).filter(Boolean) : raw, updatedAt: new Date().toISOString() } as BusinessProfile);

  // Always clickable: a missing AI setup or domain is explained under the button instead of a silent disabled state.
  const analyze = () =>
    void analysis.run({ name, domain, websiteId, current: hasBusiness(value) ? value : undefined }, next => {
      onChange(next);
      setOpen(true);
    });

  return (
    <div className="border border-slate-200 rounded-xl">
      <div className="flex flex-wrap items-center gap-2 px-3.5 py-3">
        <button type="button" onClick={() => setOpen(o => !o)} className="flex items-center gap-1.5 text-left min-w-0">
          <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? '' : '-rotate-90'}`} />
          <span className="font-bold text-slate-800">Business profile</span>
          {hasBusiness(value) && <span className="whitespace-nowrap shrink-0 text-[11px] px-1.5 py-0.5 rounded-full font-bold border bg-emerald-50 text-emerald-700 border-emerald-200">{value?.source === 'ai' ? 'AI filled' : 'Filled'}</span>}
        </button>
        <button
          type="button"
          onClick={analyze}
          disabled={busy}
          aria-describedby={aiProblem || noDomain ? 'bp-ai-why' : undefined}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#101ec5] hover:bg-[#0c169a] text-white text-xs font-bold disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5] focus-visible:ring-offset-2"
          data-testid="business-analyze"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />}
          {analyzeLabel(analysis, hasBusiness(value))}
        </button>
      </div>
      <p className="px-3.5 -mt-1.5 pb-3 text-xs text-slate-500 leading-relaxed">
        Industry, offering, target audience, markets, competitors and goals. Reports use this to write commentary that fits the business.
      </p>
      {(aiProblem || noDomain) && !analysis.error && (
        <p id="bp-ai-why" className="mx-3.5 mb-3 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2" data-testid="business-analyze-why">
          {aiProblem ? (
            <>
              {aiProblem}{' '}
              <a href={AI_SETTINGS_HREF} className="font-bold text-[#101ec5] underline underline-offset-2">
                Open Settings, AI
              </a>{' '}
              or type the profile in below.
            </>
          ) : (
            'Enter the domain above so the AI can read the website.'
          )}
        </p>
      )}
      <BusinessAnalysisFeedback state={analysis} onDismiss={analysis.clear} onRetry={analyze} className="mx-3.5 mb-3" />
      {open && (
        <div className="px-3.5 pb-3.5 grid sm:grid-cols-2 gap-2.5 border-t border-slate-100 pt-3">
          {value?.analyzedAt && <p className="sm:col-span-2 text-xs text-slate-500">AI analysis from {dateText(value.analyzedAt)}. Please check it; competitors and market insights are AI suggestions.</p>}
          {BUSINESS_FIELDS.map(f => {
            const v = (b as any)[f.key];
            const text = typing?.key === f.key ? typing.raw : Array.isArray(v) ? v.join('\n') : String(v || '');
            const wide = f.key === 'summary' || f.key === 'marketInsights';
            return (
              <label key={f.key} className={`block ${wide ? 'sm:col-span-2' : ''}`}>
                <span className="block text-xs font-bold text-slate-700 mb-0.5">{f.label}{f.list && <span className="font-normal text-slate-400"> (one per line)</span>}</span>
                {f.list || wide ? (
                  <textarea rows={f.list ? Math.min(5, Math.max(2, text.split('\n').length)) : 3} value={text} onChange={e => { if (f.list) setTyping({ key: f.key, raw: e.target.value }); set(f.key, e.target.value, f.list); }} onBlur={() => setTyping(null)} placeholder={f.hint} className="w-full px-2.5 py-2 bg-slate-50 border border-slate-300 rounded-lg text-slate-900 focus:bg-white focus:border-blue-500 focus:outline-none resize-y" />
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
