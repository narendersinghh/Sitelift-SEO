import React from 'react';
import { Check, FileBarChart2, FlaskConical, Smile, Zap } from 'lucide-react';
import { REPORT_PRESETS, ReportPresetId, activePreset, researchAvailable } from './presets';
import { ReportDraft } from './useReportDraft';

const ICONS: Record<ReportPresetId, React.ElementType> = { full: FileBarChart2, executive: Zap, positive: Smile, research: FlaskConical };

/**
 * One-click presets (sections and tone). The current match is marked "In use"; any preset can be undone.
 * Research report is offered only when a research module has data for this report.
 */
export const PresetPicker: React.FC<{ draft: ReportDraft; compact?: boolean }> = ({ draft, compact }) => {
  const current = activePreset(draft.state.config);
  const presets = REPORT_PRESETS.filter(p => p.id !== 'research' || researchAvailable(draft.state.snapshot));
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-bold text-slate-800" id={compact ? 'rb-presets-h-setup' : 'rb-presets-h'}>
        Start from a preset
      </p>
      <ul className={`grid gap-2 ${compact ? 'grid-cols-2' : 'grid-cols-1 sm:grid-cols-2'}`} aria-labelledby={compact ? 'rb-presets-h-setup' : 'rb-presets-h'}>
        {presets.map(p => {
          const on = current === p.id;
          const Icon = ICONS[p.id];
          const research = p.id === 'research';
          return (
            <li key={p.id} className="min-w-0" data-preset={p.id} data-testid={research ? 'research-preset' : undefined}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => !on && draft.applyPreset(p.id)}
                data-testid={research ? 'research-preset-apply' : `preset-${p.id}`}
                className={`w-full h-full text-left rounded-xl border p-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  on ? 'border-[#101ec5] bg-blue-50/70 ring-1 ring-[#101ec5]/30' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 min-w-0">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${on ? 'text-[#101ec5]' : 'text-slate-500'}`} aria-hidden="true" />
                  <span className="text-xs font-bold text-slate-900 min-w-0 break-words">{p.label}</span>
                  {on && (
                    <span className="inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 rounded-full border border-[#f5d708] bg-[#f5d708]/30 px-1.5 text-[11px] font-semibold leading-4 text-slate-900">
                      <Check className="w-3 h-3" aria-hidden="true" />
                      In use
                    </span>
                  )}
                </span>
                {!compact && <span className="block mt-0.5 text-xs text-slate-500">{p.text}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      {compact && <p className="text-xs text-slate-500">Presets set the sections and tone. Undo takes a preset back.</p>}
    </div>
  );
};
