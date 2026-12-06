import React, { useState } from 'react';
import { ChevronDown, ChevronUp, FlaskConical, GripVertical, Loader2, MessageSquare, RefreshCw } from 'lucide-react';
import { ReportSectionId } from '../../../types';
import { REPORT_SECTIONS, RESEARCH_PRESET_SECTIONS, RESEARCH_SECTIONS, normalizeReportConfig, researchPresetSections, sectionLabel } from '../../../services/reportGenerator';
import { hasResearchData, sectionUnavailable } from '../reportShared';
import { inputCls, labelCls } from '../brandingControls';
import { Callout, btn } from '../reportUi';
import { ReportDraft } from './useReportDraft';

/** "Rows per table" choices, including a stored value that is not one of the presets. */
const rowChoices = (current?: number) => [...new Set([5, 10, 15, 20, 25, ...(current ? [current] : [])])].sort((a, b) => a - b);

/** Step 2: switch sections on and off, reorder them (drag or arrows), commentary per section, rows per table. */
export const StepSections: React.FC<{ draft: ReportDraft }> = ({ draft }) => {
  const cfg = draft.state.config;
  const [dragId, setDragId] = useState<ReportSectionId | null>(null);
  const [noteOpen, setNoteOpen] = useState<ReportSectionId | null>(null);
  const snap = draft.state.snapshot;
  // Sections whose module is off, and research sections without data, are left out of the list (with a note below it).
  const hidden = cfg.sectionOrder.map(id => ({ id, why: sectionUnavailable(id, snap) })).filter(x => x.why);
  const hiddenIds = new Set(hidden.map(x => x.id));
  const listed = cfg.sectionOrder.filter(id => !hiddenIds.has(id));
  const shownCount = listed.filter(id => cfg.sections[id]).length;
  // "Research report": offered when at least one research module has data in this report.
  const researchReady = RESEARCH_SECTIONS.some(id => !hiddenIds.has(id) && hasResearchData(id, snap));
  const presetOn = cfg.sectionOrder.every(id => !!cfg.sections[id] === RESEARCH_PRESET_SECTIONS.includes(id));

  const moveSection = (id: ReportSectionId, to: number) => {
    const order = cfg.sectionOrder.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
    draft.patch({ sectionOrder: order });
  };
  /** Move one place up or down among the listed sections (hidden ones are skipped). */
  const step = (id: ReportSectionId, dir: -1 | 1) => {
    const at = listed.indexOf(id);
    const target = listed[at + dir];
    if (!target) return;
    const order = cfg.sectionOrder.filter(x => x !== id);
    order.splice(order.indexOf(target) + (dir > 0 ? 1 : 0), 0, id);
    draft.patch({ sectionOrder: order });
  };
  const resetSections = () => {
    const d = normalizeReportConfig(null);
    draft.patch({ sections: d.sections, sectionOrder: d.sectionOrder });
  };

  return (
    <div className="space-y-5">
      {researchReady && (
        <div className="rounded-xl border border-slate-200 bg-white p-3 flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="research-preset">
          <FlaskConical className="w-4 h-4 text-[#101ec5] shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 basis-56">
            <p className="text-xs font-bold text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>Research report</span>
              {presetOn && <span className="inline-flex items-center whitespace-nowrap shrink-0 rounded-full border border-[#f5d708] bg-[#f5d708]/30 px-1.5 text-[10px] font-semibold leading-4 text-slate-900">In use</span>}
            </p>
            <p className="text-[11px] text-slate-500">{RESEARCH_PRESET_SECTIONS.map(sectionLabel).join(', ')} only. Every other section is switched off.</p>
          </div>
          <button type="button" className={btn('secondary', 'sm')} onClick={() => draft.patch({ sections: researchPresetSections() })} disabled={presetOn} data-testid="research-preset-apply">
            Use research report
          </button>
        </div>
      )}
      <div className="space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h3 className="text-xs font-bold text-slate-800">Sections</h3>
          <span className="text-[11px] text-slate-500 whitespace-nowrap">
            {shownCount} of {listed.length} shown
          </span>
        </div>
        <p className="text-[11px] text-slate-500">Untick to leave a section out. Drag or use the arrows to reorder. Commentary appears under the section heading.</p>
        <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white" aria-label="Report sections">
          {listed.map((id, idx) => {
            const meta = REPORT_SECTIONS.find(s => s.id === id);
            const label = meta?.label || id;
            const on = cfg.sections[id];
            const note = cfg.notes[id] || '';
            // the Business & market context section needs a business profile in the report data
            const unavailable =
              id === 'market'
                ? cfg.useBusiness === false
                  ? 'Hidden: this report is set not to use the business profile (Setup step).'
                  : draft.state.snapshot && !draft.state.snapshot.business
                    ? 'Hidden: the project has no business profile. Add one in the Setup step or the project, then refresh the data.'
                    : ''
                : '';
            return (
              <li
                key={id}
                draggable
                onDragStart={e => {
                  setDragId(id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={e => {
                  if (dragId) e.preventDefault();
                }}
                onDrop={e => {
                  e.preventDefault();
                  if (dragId && dragId !== id) moveSection(dragId, cfg.sectionOrder.filter(x => x !== dragId).indexOf(id) + (cfg.sectionOrder.indexOf(dragId) < cfg.sectionOrder.indexOf(id) ? 1 : 0));
                  setDragId(null);
                }}
                onDragEnd={() => setDragId(null)}
                className={`first:rounded-t-xl last:rounded-b-xl ${dragId === id ? 'opacity-50' : ''}`}
                data-section={id}
              >
                <div className="flex items-center gap-1.5 px-2 py-2 text-xs">
                  <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0 max-lg:hidden" aria-hidden="true" />
                  <label className={`min-w-0 flex-1 flex items-center gap-2 cursor-pointer ${on ? '' : 'opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={e => draft.patch({ sections: { ...cfg.sections, [id]: e.target.checked } })}
                      className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 truncate">{label}</span>
                      <span className="block text-[10px] text-slate-500 truncate">{note ? 'Has commentary' : meta?.description}</span>
                      {unavailable && (
                        <span className="block text-[10px] text-amber-800 whitespace-normal" data-testid="market-note">
                          {unavailable}
                        </span>
                      )}
                    </span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setNoteOpen(noteOpen === id ? null : id)}
                    className={`p-1.5 rounded-lg hover:bg-slate-100 shrink-0 ${note ? 'text-blue-700' : 'text-slate-400'}`}
                    aria-label={`Commentary for ${label}`}
                    aria-expanded={noteOpen === id}
                    title={note ? 'Edit commentary' : 'Add commentary'}
                  >
                    <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => step(id, -1)}
                    disabled={idx === 0}
                    className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 shrink-0"
                    aria-label={`Move ${label} up`}
                  >
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => step(id, 1)}
                    disabled={idx === listed.length - 1}
                    className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 shrink-0"
                    aria-label={`Move ${label} down`}
                  >
                    <ChevronDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
                {noteOpen === id && (
                  <div className="px-2 pb-2">
                    <textarea
                      className={inputCls}
                      rows={3}
                      value={note}
                      onChange={e => draft.setNote(id, e.target.value)}
                      placeholder={`Commentary for ${label}`}
                      maxLength={4000}
                      aria-label={`Commentary for ${label}`}
                      autoFocus
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {hidden.length > 0 && (
          <ul className="space-y-1 text-[11px] text-amber-800" aria-label="Hidden sections" data-testid="hidden-sections">
            {hidden.map(x => (
              <li key={x.id} data-hidden-section={x.id}>
                <span className="font-semibold">{sectionLabel(x.id)}.</span> {x.why}
              </li>
            ))}
          </ul>
        )}
        <button type="button" onClick={resetSections} className="text-[11px] font-semibold text-blue-700 hover:underline">
          Reset sections to default
        </button>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="rb-rows" className={labelCls}>
          Rows per table
        </label>
        <select id="rb-rows" className={inputCls} value={cfg.topLimit} onChange={e => draft.patch({ topLimit: Number(e.target.value) })}>
          {rowChoices(cfg.topLimit).map(n => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
        {draft.rowsStale ? (
          <Callout
            tone="info"
            actions={
              <button type="button" className={btn('secondary', 'sm')} onClick={() => void draft.generate()} disabled={!!draft.busy}>
                {draft.busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
                Refresh data now
              </button>
            }
          >
            The tables show {draft.state.snapshotTopLimit} rows until the data is refreshed.
          </Callout>
        ) : (
          <p className="text-[11px] text-slate-500">Top pages, queries and keyword tables.</p>
        )}
      </div>
    </div>
  );
};
