import React, { useState } from 'react';
import { ChevronDown, ChevronUp, GripVertical, MessageSquare } from 'lucide-react';
import { ReportSectionId } from '../../types';
import { REPORT_SECTIONS, defaultReportTitle, normalizeReportConfig } from '../../services/reportGenerator';
import { cleanTitle } from './reportShared';
import { inputCls, labelCls } from './brandingControls';
import { CustomizeSectionProps, rowChoices } from './customizeTypes';

const groupHead = 'text-[11px] font-bold uppercase tracking-wider text-slate-500';

/** Content tab: sections (on/off, order, commentary) first, then the cover text. */
export const CustomizeContent: React.FC<CustomizeSectionProps & { preparedByFallback: string }> = ({ report, website, onChange, preparedByFallback }) => {
  const cfg = report.config;
  const [dragId, setDragId] = useState<ReportSectionId | null>(null);
  const [noteOpen, setNoteOpen] = useState<ReportSectionId | null>(null);
  const shownCount = cfg.sectionOrder.filter(id => cfg.sections[id]).length;

  const moveSection = (id: ReportSectionId, to: number) => {
    const order = cfg.sectionOrder.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
    onChange({ sectionOrder: order });
  };
  const resetSections = () => {
    const d = normalizeReportConfig(null);
    onChange({ sections: d.sections, sectionOrder: d.sectionOrder });
  };

  return (
    <div className="space-y-6">
      <section aria-labelledby="rc-sections-h" className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h3 id="rc-sections-h" className={groupHead}>
            Sections
          </h3>
          <span className="text-[11px] text-slate-500 whitespace-nowrap">
            {shownCount} of {cfg.sectionOrder.length} shown
          </span>
        </div>
        <p className="text-[11px] text-slate-500">Untick to leave a section out. Drag or use the arrows to reorder. Commentary appears under the section heading.</p>
        <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100">
          {cfg.sectionOrder.map((id, idx) => {
            const meta = REPORT_SECTIONS.find(s => s.id === id);
            const label = meta?.label || id;
            const on = cfg.sections[id];
            const note = cfg.notes[id] || '';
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
                  if (dragId && dragId !== id) moveSection(dragId, cfg.sectionOrder.filter(x => x !== dragId).indexOf(id) + (cfg.sectionOrder.indexOf(dragId) < idx ? 1 : 0));
                  setDragId(null);
                }}
                onDragEnd={() => setDragId(null)}
                className={`bg-white first:rounded-t-xl last:rounded-b-xl ${dragId === id ? 'opacity-50' : ''}`}
                data-section={id}
              >
                <div className="flex items-center gap-1.5 px-2 py-2 text-xs">
                  <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0 max-lg:hidden" aria-hidden="true" />
                  <label className={`min-w-0 flex-1 flex items-center gap-2 cursor-pointer ${on ? '' : 'opacity-60'}`}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={e => onChange({ sections: { ...cfg.sections, [id]: e.target.checked } })}
                      className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 truncate">{label}</span>
                      <span className="block text-[10px] text-slate-500 truncate">{note ? 'Has commentary' : meta?.description}</span>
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
                    onClick={() => moveSection(id, idx - 1)}
                    disabled={idx === 0}
                    className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 shrink-0"
                    aria-label={`Move ${label} up`}
                  >
                    <ChevronUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveSection(id, idx + 1)}
                    disabled={idx === cfg.sectionOrder.length - 1}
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
                      onChange={e => onChange({ notes: { [id]: e.target.value } })}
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
        <button type="button" onClick={resetSections} className="text-[11px] font-semibold text-blue-700 hover:underline">
          Reset sections to default
        </button>
      </section>

      <section aria-labelledby="rc-cover-h" className="space-y-3">
        <h3 id="rc-cover-h" className={groupHead}>
          Cover and introduction
        </h3>
        <div>
          <label htmlFor="rc-title" className={labelCls}>
            Report title
          </label>
          <input
            id="rc-title"
            className={inputCls}
            value={cleanTitle(report.title)}
            onChange={e => onChange({}, e.target.value)}
            placeholder={defaultReportTitle(report.month)}
            maxLength={160}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="min-w-0">
            <label htmlFor="rc-client" className={labelCls}>
              Client name
            </label>
            <input
              id="rc-client"
              className={inputCls}
              value={cfg.clientName || ''}
              onChange={e => onChange({ clientName: e.target.value })}
              placeholder={website.name}
              maxLength={160}
            />
          </div>
          <div className="min-w-0">
            <label htmlFor="rc-prepared" className={labelCls}>
              Prepared by
            </label>
            <input
              id="rc-prepared"
              className={inputCls}
              value={cfg.preparedBy || ''}
              onChange={e => onChange({ preparedBy: e.target.value })}
              placeholder={preparedByFallback || 'Name'}
              maxLength={160}
            />
          </div>
        </div>
        <div>
          <label htmlFor="rc-intro" className={labelCls}>
            Introduction
          </label>
          <textarea
            id="rc-intro"
            className={inputCls}
            rows={3}
            value={cfg.customIntro || ''}
            onChange={e => onChange({ customIntro: e.target.value })}
            placeholder="Leave empty for the standard introduction"
            maxLength={2000}
          />
        </div>
        <div>
          <label htmlFor="rc-rows" className={labelCls}>
            Rows per table
          </label>
          <select id="rc-rows" className={inputCls} value={cfg.topLimit} onChange={e => onChange({ topLimit: Number(e.target.value) })}>
            {rowChoices(cfg.topLimit).map(n => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <p className="text-[10px] text-slate-500 mt-1">Applies the next time you regenerate.</p>
        </div>
      </section>
    </div>
  );
};
