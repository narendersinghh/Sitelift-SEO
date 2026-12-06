import React from 'react';
import { Check, Scale, Sparkles } from 'lucide-react';
import { ReportPositiveOptions, ReportTone } from '../../../types';
import { DEFAULT_POSITIVE } from '../reportStatus';
import { ReportDraft } from './useReportDraft';

const TONES: { id: ReportTone; title: string; text: string; icon: React.ElementType }[] = [
  { id: 'standard', title: 'Standard', text: 'Everything as measured: gains and drops, gainers and losers.', icon: Scale },
  { id: 'positive', title: 'Positive', text: 'Focus on progress. Negative points are left out of the report.', icon: Sparkles }
];

const OPTIONS: { key: keyof ReportPositiveOptions; label: string; hint: string }[] = [
  { key: 'hideDeclines', label: 'Leave out declines', hint: 'Keyword losers, lost keywords and the declining pages section.' },
  { key: 'hideNegativeChanges', label: 'Hide negative changes', hint: 'No red arrows or minus changes on metric cards and tables.' },
  { key: 'hideNegativeHighlights', label: 'Leave out negative highlights', hint: 'Summary points about drops are not shown.' }
];

/** Step 4: Standard or Positive tone; Positive has three switches. */
export const StepTone: React.FC<{ draft: ReportDraft }> = ({ draft }) => {
  const cfg = draft.state.config;
  const tone: ReportTone = cfg.tone === 'positive' ? 'positive' : 'standard';
  const positive = { ...DEFAULT_POSITIVE, ...(cfg.positive || {}) };

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Report tone" className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {TONES.map(t => {
          const on = tone === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-tone={t.id}
              onClick={() => draft.patch({ tone: t.id, positive })}
              className={`relative text-left rounded-2xl border p-4 transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                on ? 'border-blue-600 ring-2 ring-blue-600/20 bg-blue-50/60' : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <span className={`w-9 h-9 rounded-xl flex items-center justify-center ${t.id === 'positive' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-600'}`}>
                <t.icon className="w-4.5 h-4.5" aria-hidden="true" />
              </span>
              <span className="block mt-3 font-heading text-sm font-bold text-slate-900">{t.title}</span>
              <span className="block mt-0.5 text-[11px] text-slate-600">{t.text}</span>
              {on && (
                <span className="absolute top-3 right-3 w-5 h-5 rounded-full bg-blue-600 text-white flex items-center justify-center" aria-hidden="true">
                  <Check className="w-3 h-3" />
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tone === 'positive' && (
        <fieldset className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <legend className="sr-only">What the positive tone leaves out</legend>
          <p className="text-[11px] text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">
            Positive tone only leaves negative points out. It never changes a number: every figure shown is the measured one.
          </p>
          {OPTIONS.map(o => (
            <label key={o.key} className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                role="switch"
                checked={positive[o.key]}
                onChange={e => draft.patch({ positive: { ...positive, [o.key]: e.target.checked } })}
                className="peer sr-only"
                data-positive={o.key}
              />
              <span
                aria-hidden="true"
                className="mt-0.5 w-8 h-[18px] rounded-full bg-slate-300 relative shrink-0 transition-colors peer-checked:bg-blue-600 peer-focus-visible:ring-2 peer-focus-visible:ring-blue-600 peer-focus-visible:ring-offset-2 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:w-[14px] after:h-[14px] after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-[14px]"
              />
              <span className="min-w-0">
                <span className="block text-xs font-semibold text-slate-900">{o.label}</span>
                <span className="block text-[11px] text-slate-500">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
};
