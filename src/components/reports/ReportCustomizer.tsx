import React, { useMemo, useState } from 'react';
import {
  Sliders,
  X,
  ChevronUp,
  ChevronDown,
  GripVertical,
  MessageSquare,
  Palette,
  Type,
  Image as ImageIcon,
  EyeOff,
  FileDown,
  Search,
  Info,
  RotateCcw,
  Building2,
  LayoutTemplate,
  FileText
} from 'lucide-react';
import { MonthlyReport, ReportBranding, ReportConfig, ReportDesign, ReportExclusions, ReportPdfOptions, ReportSectionId, Website } from '../../types';
import { StoredCompanyProfile } from '../../services/storage';
import { REPORT_SECTIONS, normalizeReportConfig, defaultReportTitle, exclusionKey, emptyExclusions, DEFAULT_REPORT_PDF } from '../../services/reportGenerator';
import { CapsuleTabs, capsuleTabPanelProps } from '../ui/CapsuleTabs';
import { BUILT_IN_DESIGNS, resolveDesign, resolveBranding } from './themes';
import { kpiCards, rankText, cleanTitle } from './reportShared';
import { ColorField, CoverPreview, DesignPicker, FontSelect, LogoField, inputCls, labelCls, smallBtn } from './brandingControls';
import { profileLabel } from './CompanyProfileSettings';
import { fmt } from '../ui/metrics';

export type CustomizerTab = 'content' | 'design' | 'exclude' | 'pdf';

const COLOR_FIELDS: { key: keyof ReportBranding; label: string }[] = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'backgroundColor', label: 'Background' },
  { key: 'surfaceColor', label: 'Surface (cards)' },
  { key: 'textColor', label: 'Text' }
];

const subHead = 'text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5';

/* ------------------------------------------------------------------ */
/* Exclusion candidates from the report snapshot                        */
/* ------------------------------------------------------------------ */
interface CheckItem {
  key: string;
  label: string;
  meta: string;
}

const addItem = (map: Map<string, CheckItem>, kind: keyof ReportExclusions, label: string, meta: string) => {
  const key = exclusionKey(kind, label);
  if (key && !map.has(key)) map.set(key, { key, label: label.trim(), meta });
};

export const exclusionCandidates = (report: MonthlyReport) => {
  const s = report.snapshotData;
  const keywords = new Map<string, CheckItem>();
  [...(s.keywords?.all || []), ...(s.keywords?.gainers || []), ...(s.keywords?.losers || [])].forEach(k => addItem(keywords, 'keywords', k.keyword, rankText(k.rank, k.checked)));
  const pages = new Map<string, CheckItem>();
  (s.topPages || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} sessions`));
  (s.declining || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} sessions, declining`));
  (s.pipelineWins || []).forEach(p => addItem(pages, 'pages', p.path, p.outcomeLabel || 'Optimised page'));
  (s.aiVisibility?.referrals?.pages || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} AI referral sessions`));
  const queries = new Map<string, CheckItem>();
  [...(s.topQueries || []), ...(s.topNonBrandedQueries || []), ...(s.topBrandedQueries || [])].forEach(q =>
    addItem(queries, 'queries', q.query, `${fmt(q.clicks)} clicks${q.isBranded ? ', branded' : ''}`)
  );
  return { keywords: [...keywords.values()], pages: [...pages.values()], queries: [...queries.values()] };
};

/** Searchable checklist: ticked = left out of the report. */
const ExclusionList: React.FC<{
  id: string;
  title: string;
  items: CheckItem[];
  excluded: string[];
  onChange: (next: string[]) => void;
  empty: string;
}> = ({ id, title, items, excluded, onChange, empty }) => {
  const [q, setQ] = useState('');
  const ex = new Set(excluded);
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter(i => i.label.toLowerCase().includes(needle)) : items;
  const known = new Set(items.map(i => i.key));
  const stale = excluded.filter(k => !known.has(k));
  const nEx = items.filter(i => ex.has(i.key)).length;
  const toggle = (k: string, on: boolean) => onChange(on ? [...excluded.filter(x => x !== k), k] : excluded.filter(x => x !== k));

  return (
    <div className="border border-slate-200 rounded-xl p-3 space-y-2 min-w-0" data-exclude-list={id}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-xs font-bold text-slate-800">
          {title}{' '}
          <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">
            {nEx} of {items.length} excluded
          </span>
        </div>
        <div className="flex gap-1.5 flex-wrap">
          <button
            type="button"
            className={smallBtn}
            disabled={!shown.length || shown.every(i => ex.has(i.key))}
            onClick={() => onChange([...new Set([...excluded, ...shown.map(i => i.key)])])}
          >
            Exclude all shown
          </button>
          <button type="button" className={smallBtn} disabled={!excluded.length} onClick={() => onChange([])}>
            Include all
          </button>
        </div>
      </div>
      {items.length > 0 ? (
        <>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input className={`${inputCls} !pl-8 !py-1.5`} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${items.length} ${title.toLowerCase()}`} aria-label={`Search ${title.toLowerCase()}`} />
          </div>
          <ul className="max-h-56 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded-lg">
            {shown.map(i => {
              const on = ex.has(i.key);
              return (
                <li key={i.key}>
                  <label className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer hover:bg-slate-50 min-w-0 ${on ? 'bg-rose-50/60' : ''}`}>
                    <input type="checkbox" checked={on} onChange={e => toggle(i.key, e.target.checked)} className="w-4 h-4 rounded border-slate-300 accent-rose-600 shrink-0" />
                    <span className={`min-w-0 flex-1 truncate ${on ? 'line-through text-slate-400' : 'text-slate-800'}`} title={i.label}>
                      {i.label}
                    </span>
                    <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">{i.meta}</span>
                  </label>
                </li>
              );
            })}
            {!shown.length && <li className="px-3 py-3 text-[11px] text-slate-400 text-center">No match for “{q}”.</li>}
          </ul>
        </>
      ) : (
        <p className="text-[11px] text-slate-400">{empty}</p>
      )}
      {stale.length > 0 && (
        <p className="text-[10px] text-slate-500">
          {stale.length} more excluded {stale.length === 1 ? 'item is' : 'items are'} not in this snapshot (kept for when you regenerate).{' '}
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => onChange(excluded.filter(k => known.has(k)))}>
            Clear
          </button>
        </p>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Customizer                                                          */
/* ------------------------------------------------------------------ */
export const ReportCustomizer: React.FC<{
  report: MonthlyReport;
  website: Website;
  profiles: StoredCompanyProfile[];
  customDesigns: ReportDesign[];
  onChange: (patch: Partial<ReportConfig>, title?: string) => void;
  onPdf: (opts: ReportPdfOptions) => void;
  onClose: () => void;
  tab: CustomizerTab;
  onTabChange: (t: CustomizerTab) => void;
}> = ({ report, website, profiles, customDesigns, onChange, onPdf, onClose, tab, onTabChange }) => {
  const cfg = report.config;
  const [dragId, setDragId] = useState<ReportSectionId | null>(null);
  const [noteOpen, setNoteOpen] = useState<ReportSectionId | null>(null);

  const designs = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);
  const company = profiles.find(p => p.id === cfg.companyProfileId) || profiles.find(p => p.isDefault) || profiles[0];
  const design = resolveDesign(cfg.designId || company.defaultDesignId, customDesigns);
  const override = cfg.branding || {};
  const base = resolveBranding(design, company);
  const effective = resolveBranding(design, company, override);
  const ex = cfg.exclusions || emptyExclusions();
  const pdf = cfg.pdf || DEFAULT_REPORT_PDF;
  const cards = useMemo(() => kpiCards(report), [report]);
  const candidates = useMemo(() => exclusionCandidates(report), [report]);
  const nExcluded = ex.metrics.length + ex.keywords.length + ex.pages.length + ex.queries.length;

  const setOverride = <K extends keyof ReportBranding>(k: K, v: ReportBranding[K] | undefined) => {
    const next: Partial<ReportBranding> = { ...override };
    if (v === undefined || v === '') delete next[k];
    else next[k] = v;
    onChange({ branding: next });
  };
  const setEx = (kind: keyof ReportExclusions, list: string[]) => onChange({ exclusions: { ...ex, [kind]: list } });

  const moveSection = (id: ReportSectionId, to: number) => {
    const order = cfg.sectionOrder.filter(x => x !== id);
    order.splice(Math.max(0, Math.min(order.length, to)), 0, id);
    onChange({ sectionOrder: order });
  };

  const idBase = 'rc';
  const tabs = [
    { id: 'content' as const, label: 'Content', icon: FileText },
    { id: 'design' as const, label: 'Design & branding', icon: Palette },
    { id: 'exclude' as const, label: 'Exclude', icon: EyeOff, count: nExcluded || undefined },
    { id: 'pdf' as const, label: 'PDF', icon: FileDown }
  ];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4 min-w-0" data-testid="report-customizer">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2">
          <Sliders className="w-4 h-4 text-blue-600" /> Customize report
        </div>
        <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500" aria-label="Close customizer">
          <X className="w-4 h-4" />
        </button>
      </div>
      <CapsuleTabs tabs={tabs} value={tab} onChange={onTabChange} ariaLabel="Customize report" idBase={idBase} />

      {/* ---------- Content ---------- */}
      {tab === 'content' && (
        <div {...capsuleTabPanelProps(idBase, 'content')} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="rc-title" className={labelCls}>Report title</label>
              <input id="rc-title" className={inputCls} value={cleanTitle(report.title)} onChange={e => onChange({}, e.target.value)} placeholder={defaultReportTitle(report.month)} maxLength={160} />
            </div>
            <div>
              <label htmlFor="rc-client" className={labelCls}>Client name</label>
              <input id="rc-client" className={inputCls} value={cfg.clientName || ''} onChange={e => onChange({ clientName: e.target.value })} placeholder={website.name} maxLength={160} />
            </div>
            <div>
              <label htmlFor="rc-prepared" className={labelCls}>Prepared by</label>
              <input id="rc-prepared" className={inputCls} value={cfg.preparedBy || ''} onChange={e => onChange({ preparedBy: e.target.value })} placeholder={company.preparedBy || 'Name'} maxLength={160} />
            </div>
            <div>
              <label htmlFor="rc-rows" className={labelCls}>Rows per table</label>
              <select id="rc-rows" className={inputCls} value={cfg.topLimit} onChange={e => onChange({ topLimit: Number(e.target.value) })}>
                {[5, 10, 15, 20, 25].map(n => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1">Applies the next time you regenerate.</p>
            </div>
          </div>
          <div>
            <label htmlFor="rc-intro" className={labelCls}>Introduction</label>
            <textarea id="rc-intro" className={inputCls} rows={2} value={cfg.customIntro || ''} onChange={e => onChange({ customIntro: e.target.value })} placeholder="Leave empty to use the default introduction" maxLength={2000} />
          </div>
          <div>
            <div className="text-slate-700 font-bold mb-1 text-xs">Sections, order and commentary</div>
            <p className="text-[11px] text-slate-500 mb-2">Drag to reorder (or use the arrows); untick to leave a section out. Commentary is printed under the section heading.</p>
            <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100">
              {cfg.sectionOrder.map((id, idx) => {
                const meta = REPORT_SECTIONS.find(s => s.id === id);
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
                    className={`bg-white ${dragId === id ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-center gap-1.5 px-2 py-2 text-xs">
                      <GripVertical className="w-3.5 h-3.5 text-slate-400 cursor-grab shrink-0 hidden sm:block" />
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={e => onChange({ sections: { ...cfg.sections, [id]: e.target.checked } })}
                        className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
                        aria-label={`Include ${meta?.label}`}
                      />
                      <div className={`min-w-0 flex-1 ${on ? '' : 'opacity-50'}`}>
                        <div className="font-bold text-slate-900 truncate">{meta?.label}</div>
                        <div className="text-[10px] text-slate-500 truncate">{meta?.description}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setNoteOpen(noteOpen === id ? null : id)}
                        className={`p-1 rounded-lg hover:bg-slate-100 shrink-0 ${note ? 'text-blue-700' : 'text-slate-400'}`}
                        aria-label={`Commentary for ${meta?.label}`}
                        aria-expanded={noteOpen === id}
                        title={note ? 'Edit commentary' : 'Add commentary'}
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                      </button>
                      <button type="button" onClick={() => moveSection(id, idx - 1)} disabled={idx === 0} className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 shrink-0" aria-label="Move up">
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveSection(id, idx + 1)}
                        disabled={idx === cfg.sectionOrder.length - 1}
                        className="p-1 rounded-lg hover:bg-slate-100 disabled:opacity-30 shrink-0"
                        aria-label="Move down"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>
                    {noteOpen === id && (
                      <div className="px-2 pb-2">
                        <textarea
                          className={inputCls}
                          rows={3}
                          value={note}
                          onChange={e => onChange({ notes: { [id]: e.target.value } })}
                          placeholder={`Commentary for ${meta?.label || 'this section'}`}
                          maxLength={4000}
                          aria-label={`Commentary for ${meta?.label}`}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={() => onChange({ sections: normalizeReportConfig(null).sections, sectionOrder: normalizeReportConfig(null).sectionOrder })}
              className="mt-2 text-[11px] font-semibold text-blue-700 hover:underline"
            >
              Reset sections to default
            </button>
          </div>
        </div>
      )}

      {/* ---------- Design & branding ---------- */}
      {tab === 'design' && (
        <div {...capsuleTabPanelProps(idBase, 'design')} className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_260px] gap-5 min-w-0">
          <div className="space-y-5 min-w-0">
            <div>
              <label htmlFor="rc-profile" className={`${labelCls} flex items-center gap-1.5`}>
                <Building2 className="w-3.5 h-3.5 text-blue-600" /> Company profile
              </label>
              <select id="rc-profile" className={inputCls} value={company.id} onChange={e => onChange({ companyProfileId: e.target.value })}>
                {profiles.map(p => (
                  <option key={p.id} value={p.id}>
                    {profileLabel(p)}
                    {p.isDefault ? ' (default)' : ''}
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 mt-1">
                Name, logos, contact details and footer.{' '}
                <a href={`#/settings?site=${encodeURIComponent(website.id)}&section=company`} className="font-semibold text-blue-700 hover:underline">
                  Manage profiles
                </a>
              </p>
            </div>
            <div>
              <div className={subHead}>
                <LayoutTemplate className="w-3.5 h-3.5" /> Design
              </div>
              <DesignPicker name="Report design" designs={designs} value={design.id} onChange={id => onChange({ designId: id })} brandingFor={d => resolveBranding(d, company, override)} />
            </div>
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs font-bold text-slate-800">Branding for this report only</div>
                <button type="button" onClick={() => onChange({ branding: {} })} disabled={!Object.keys(override).length} className={smallBtn}>
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset to profile
                </button>
              </div>
              <div>
                <div className={subHead}>
                  <Type className="w-3.5 h-3.5" /> Fonts
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <FontSelect id="rc-heading-font" label="Heading font" value={override.headingFont} effective={base.headingFont} inheritedLabel="Profile" onChange={v => setOverride('headingFont', v)} />
                  <FontSelect id="rc-body-font" label="Body font" value={override.bodyFont} effective={base.bodyFont} inheritedLabel="Profile" onChange={v => setOverride('bodyFont', v)} />
                </div>
              </div>
              <div>
                <div className={subHead}>
                  <Palette className="w-3.5 h-3.5" /> Colours
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {COLOR_FIELDS.map(f => (
                    <ColorField
                      key={f.key}
                      id={`rc-color-${f.key}`}
                      label={f.label}
                      value={override[f.key] as string | undefined}
                      effective={base[f.key] as string}
                      inheritedLabel="profile"
                      onChange={v => setOverride(f.key, v)}
                    />
                  ))}
                </div>
              </div>
              <div>
                <div className={subHead}>
                  <ImageIcon className="w-3.5 h-3.5" /> Logos
                </div>
                <div className="space-y-3">
                  <LogoField id="rc-logo" label="Main logo" value={override.logoUrl || ''} onChange={v => setOverride('logoUrl', v)} fallback={base.logoUrl} fallbackLabel="Using the profile logo" />
                  <LogoField
                    id="rc-logo-dark"
                    label="Logo for dark backgrounds"
                    value={override.logoDarkUrl || ''}
                    onChange={v => setOverride('logoDarkUrl', v)}
                    fallback={base.logoDarkUrl || base.logoUrl}
                    fallbackLabel="Using the profile logo"
                    previewBg={effective.primaryColor}
                  />
                  <LogoField
                    id="rc-logo-icon"
                    label="Square icon"
                    value={override.logoIconUrl || ''}
                    onChange={v => setOverride('logoIconUrl', v)}
                    fallback={base.logoIconUrl || base.logoUrl}
                    fallbackLabel="Using the profile icon"
                    square
                  />
                </div>
              </div>
            </div>
          </div>
          <div className="min-w-0">
            <div className="lg:sticky lg:top-4 space-y-2">
              <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Cover preview</div>
              <CoverPreview design={design} branding={effective} company={company} clientName={cfg.clientName?.trim() || website.name} title={cleanTitle(report.title)} period={report.snapshotData.period.label} />
              <p className="text-[10px] text-slate-500">The full report below updates as you change settings.</p>
            </div>
          </div>
        </div>
      )}

      {/* ---------- Exclusions ---------- */}
      {tab === 'exclude' && (
        <div {...capsuleTabPanelProps(idBase, 'exclude')} className="space-y-4">
          <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl text-[11px] text-blue-900 flex gap-2">
            <Info className="w-4 h-4 shrink-0 text-blue-600" />
            <span>Tick items to leave them out. Exclusions hide rows and cards in the report and its exports; they don’t change the site totals (sessions, clicks and other KPIs stay as measured).</span>
          </div>
          <div>
            <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
              <div className="text-xs font-bold text-slate-800">
                Metrics{' '}
                <span className="text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                  {cards.filter(c => ex.metrics.includes(c.key)).length} of {cards.length} hidden
                </span>
              </div>
              <button type="button" className={smallBtn} disabled={!ex.metrics.length} onClick={() => setEx('metrics', [])}>
                Show all
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2" data-exclude-list="metrics">
              {cards.map(c => {
                const off = ex.metrics.includes(c.key);
                return (
                  <label key={c.key} className={`flex items-center gap-2 p-2 rounded-xl border text-xs cursor-pointer min-w-0 ${off ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
                    <input
                      type="checkbox"
                      checked={off}
                      onChange={e => setEx('metrics', e.target.checked ? [...ex.metrics, c.key] : ex.metrics.filter(k => k !== c.key))}
                      className="w-4 h-4 rounded border-slate-300 accent-rose-600 shrink-0"
                      data-metric={c.key}
                    />
                    <span className="min-w-0 flex-1">
                      <span className={`block font-semibold truncate ${off ? 'line-through text-slate-400' : 'text-slate-800'}`}>{c.label}</span>
                      <span className="block text-[10px] text-slate-500 truncate">{c.value || 'n/a'}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-3 min-w-0">
            <ExclusionList id="keywords" title="Keywords" items={candidates.keywords} excluded={ex.keywords} onChange={l => setEx('keywords', l)} empty="No tracked keywords in this report." />
            <ExclusionList id="pages" title="Pages" items={candidates.pages} excluded={ex.pages} onChange={l => setEx('pages', l)} empty="No pages in this report." />
            <ExclusionList id="queries" title="Queries" items={candidates.queries} excluded={ex.queries} onChange={l => setEx('queries', l)} empty="No search queries in this report." />
          </div>
        </div>
      )}

      {/* ---------- PDF ---------- */}
      {tab === 'pdf' && (
        <div {...capsuleTabPanelProps(idBase, 'pdf')} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <fieldset>
              <legend className={labelCls}>Orientation</legend>
              <div className="flex gap-2 flex-wrap">
                {(['portrait', 'landscape'] as const).map(o => (
                  <label key={o} className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${pdf.orientation === o ? 'border-[#101ec5] bg-blue-50 text-[#101ec5]' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                    <input type="radio" name="rc-orientation" checked={pdf.orientation === o} onChange={() => onChange({ pdf: { ...pdf, orientation: o } })} className="accent-blue-600" />
                    <span className={`inline-block border-2 border-current rounded-sm ${o === 'portrait' ? 'w-2.5 h-3.5' : 'w-3.5 h-2.5'}`} aria-hidden="true" />
                    {o === 'portrait' ? 'Portrait' : 'Landscape'}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className={labelCls}>Pages</legend>
              <div className="flex gap-2 flex-wrap">
                {[
                  { v: true, label: 'A4 pages' },
                  { v: false, label: 'Continuous (no page breaks)' }
                ].map(o => (
                  <label key={String(o.v)} className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${pdf.pageBreaks === o.v ? 'border-[#101ec5] bg-blue-50 text-[#101ec5]' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
                    <input type="radio" name="rc-pagebreaks" checked={pdf.pageBreaks === o.v} onChange={() => onChange({ pdf: { ...pdf, pageBreaks: o.v } })} className="accent-blue-600" />
                    {o.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <p className="text-[11px] text-slate-500">
            These are this report’s defaults. Download PDF opens your browser’s print dialog with this page setup; choose “Save as PDF” as the destination. Continuous mode makes one long page with no breaks, which reads well on screen.
          </p>
          <button type="button" onClick={() => onPdf(pdf)} className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#101ec5] hover:bg-blue-800 rounded-xl text-xs font-bold text-white whitespace-nowrap" title="Opens the print dialog; choose “Save as PDF”">
            <FileDown className="w-3.5 h-3.5" />
            Download PDF ({pdf.orientation === 'portrait' ? 'portrait' : 'landscape'}
            {pdf.pageBreaks ? '' : ', continuous'})
          </button>
        </div>
      )}
    </div>
  );
};
