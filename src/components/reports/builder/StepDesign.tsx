import React, { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { ReportBranding, ReportDesign, ReportLogoSize, ReportLook } from '../../../types';
import { DEFAULT_REPORT_PDF } from '../../../services/reportGenerator';
import { BUILT_IN_DESIGNS, FONT_SCALES, LOGO_SIZES, REPORT_THEMES, customDesignList, legacyTheme, resolveBranding, resolveDesign, resolveLook } from '../themes';
import { ColorField, DesignPicker, FontSelect, LOGO_KEY, LogoSet, logoSwatchColors, smallBtn } from '../brandingControls';
import { DesignActions } from '../DesignLibrary';
import { can } from '../../../services/permissions';
import { ReportDraft } from './useReportDraft';

const COLOR_FIELDS: { key: keyof ReportBranding; label: string }[] = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'backgroundColor', label: 'Background' },
  { key: 'surfaceColor', label: 'Surface (cards)' },
  { key: 'textColor', label: 'Text' }
];

const Group: React.FC<{ title: string; children: React.ReactNode; aside?: React.ReactNode }> = ({ title, children, aside }) => (
  <section className="space-y-2.5">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="text-xs font-bold text-slate-800">{title}</h3>
      {aside}
    </div>
    {children}
  </section>
);

const choice = (on: boolean) =>
  `flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
    on ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
  }`;

/** On / off switch (a checkbox with role="switch"). */
const Switch: React.FC<{ id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }> = ({ id, label, hint, checked, onChange }) => (
  <label htmlFor={id} className="relative flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 cursor-pointer hover:bg-slate-50 min-w-0">
    <input id={id} type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
    <span
      aria-hidden="true"
      className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-1 ${
        checked ? 'bg-blue-600' : 'bg-slate-300'
      }`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </span>
    <span className="min-w-0">
      <span className="block text-xs font-semibold text-slate-800">{label}</span>
      <span className="block text-[11px] text-slate-500">{hint}</span>
    </span>
  </label>
);

/**
 * Step 5: design (with saving, duplicating, renaming and deleting custom designs), theme (Mix, Light, Dark), page
 * header and footer switches, logo and text size, fonts, colours, the three logos (per-report overrides of the
 * company profile) and the default PDF layout. Theme and display settings are kept in config.look.
 */
export const StepDesign: React.FC<{ draft: ReportDraft; customDesigns: ReportDesign[]; onDesignsChanged: () => void }> = ({ draft, customDesigns, onDesignsChanged }) => {
  const cfg = draft.state.config;
  const company = draft.company;
  const custom = useMemo(() => customDesignList(customDesigns), [customDesigns]);
  const design = cfg.designId ? resolveDesign(cfg.designId, custom, cfg.designSnapshot) : resolveDesign(company?.defaultDesignId, custom);
  // a deleted custom design still drawn from the copy kept in the report is listed too, so the selection shows
  const designs = useMemo(() => {
    const all = [...BUILT_IN_DESIGNS, ...custom];
    return all.some(d => d.id === design.id) ? all : [...all, design];
  }, [custom, design]);
  /** Choose a design; a custom one is also copied into the config (kept if the design is deleted later). */
  const choose = (d: ReportDesign) =>
    draft.patch({ designId: d.id, designSnapshot: d.builtIn ? undefined : { ...d }, ...(d.look ? { look: { ...(cfg.look || {}), ...d.look } } : {}) });
  const override = cfg.branding || {};
  const nOverrides = Object.keys(override).length;
  const base = resolveBranding(design, company);
  const effective = resolveBranding(design, company, override);
  const pdf = cfg.pdf || DEFAULT_REPORT_PDF;
  // theme, header / footer, logo and text size: the report's own settings over the custom design's saved ones
  const look = resolveLook(cfg.look, design, legacyTheme(cfg.designId || company?.defaultDesignId, effective));
  const setLook = (p: ReportLook) => draft.patch({ look: { ...(cfg.look || {}), theme: look.theme, ...p } });

  const setOverride = <K extends keyof ReportBranding>(k: K, v: ReportBranding[K] | undefined) => {
    const next: Partial<ReportBranding> = { ...override };
    if (v === undefined || v === '') delete next[k];
    else next[k] = v;
    draft.patch({ branding: next });
  };

  return (
    <div className="space-y-6">
      <Group title="Design">
        <DesignPicker
          name="Report design"
          designs={designs}
          value={design.id}
          onChange={id => {
            const d = designs.find(x => x.id === id);
            if (d) choose(d);
          }}
          brandingFor={d => resolveBranding(d, company, override)}
          columnsClassName="grid-cols-2 sm:grid-cols-3"
          theme={look.theme}
        />
        <DesignActions
          idBase="rb-design"
          design={design}
          branding={effective}
          look={look}
          custom={custom}
          canManage={can('reports', 'settings')}
          onCreated={d => {
            onDesignsChanged();
            choose(d);
          }}
          onRenamed={d => {
            onDesignsChanged();
            if (cfg.designId === d.id) choose(d);
          }}
          onDeleted={(_d, fallback) => {
            onDesignsChanged();
            choose(fallback);
          }}
        />
      </Group>

      <Group title="Theme">
        <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label="Theme">
          {REPORT_THEMES.map(t => {
            const on = look.theme === t.id;
            return (
              <label key={t.id} className={`flex items-start gap-2 rounded-xl border px-3 py-2 cursor-pointer min-w-0 ${on ? 'border-blue-600 bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`} data-theme-option={t.id}>
                <input type="radio" name="rb-theme" value={t.id} checked={on} onChange={() => setLook({ theme: t.id })} className="accent-blue-600 mt-0.5" />
                <span className="min-w-0">
                  <span className={`block text-xs font-semibold ${on ? 'text-blue-700' : 'text-slate-800'}`}>
                    {t.label}
                    {t.id === 'mix' && <span className="ml-1.5 text-[11px] font-bold uppercase text-slate-500">Default</span>}
                  </span>
                  <span className="block text-[11px] text-slate-500">{t.description}</span>
                </span>
              </label>
            );
          })}
        </div>
      </Group>

      <Group title="Header and footer">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <Switch id="rb-show-header" label="Page header" hint="Logo, report title and period at the top of each page." checked={look.showHeader} onChange={v => setLook({ showHeader: v })} />
          <Switch
            id="rb-show-footer"
            label="Page footer"
            hint="Agency name, confidentiality line and page numbers (in print)."
            checked={look.showFooter}
            onChange={v => setLook({ showFooter: v })}
          />
        </div>
      </Group>

      <Group title="Sizes">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 min-w-0">
            <div className="text-[11px] font-semibold text-slate-600" id="rb-logo-size-label">
              Logo size
            </div>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-labelledby="rb-logo-size-label">
              {(Object.keys(LOGO_SIZES) as ReportLogoSize[]).map(k => {
                const z = LOGO_SIZES[k];
                const on = look.logoSize === k;
                return (
                  <label key={k} className={choice(on)} title={`Cover ${z.cover} px, page header ${z.header} px`}>
                    <input type="radio" name="rb-logo-size" value={k} checked={on} onChange={() => setLook({ logoSize: k })} className="accent-blue-600" />
                    {z.label}
                    <span className="font-normal text-slate-500">{z.cover} px</span>
                  </label>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500">
              Cover and closing page {LOGO_SIZES[look.logoSize].cover} px high; page header {LOGO_SIZES[look.logoSize].header} px.
            </p>
          </div>
          <div className="space-y-1.5 min-w-0">
            <label htmlFor="rb-font-scale" className="block text-[11px] font-semibold text-slate-600">
              Text size
            </label>
            <div className="flex items-center gap-2">
              <input
                id="rb-font-scale"
                type="range"
                min={FONT_SCALES[0]}
                max={FONT_SCALES[FONT_SCALES.length - 1]}
                step={5}
                value={look.fontScale}
                onChange={e => setLook({ fontScale: Number(e.target.value) })}
                className="flex-1 min-w-0 accent-blue-600"
                aria-valuetext={`${look.fontScale}%`}
              />
              <span className="text-xs font-bold text-slate-800 tabular-nums w-11 text-right" data-testid="rb-font-scale-value">
                {look.fontScale}%
              </span>
              <button type="button" onClick={() => setLook({ fontScale: 100 })} disabled={look.fontScale === 100} className={smallBtn}>
                Reset
              </button>
            </div>
            <p className="text-[11px] text-slate-500">Scales every text in the report, on screen and in the PDF (90% to 125%).</p>
          </div>
        </div>
      </Group>

      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2">
        <span className="text-[11px] text-slate-600 min-w-0">
          {nOverrides ? `${nOverrides} ${nOverrides === 1 ? 'setting differs' : 'settings differ'} from the company profile.` : 'Fonts, colours and logos come from the company profile.'}
        </span>
        <button type="button" onClick={() => draft.patch({ branding: {} })} disabled={!nOverrides} className={smallBtn}>
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset to profile
        </button>
      </div>

      <Group title="Fonts">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <FontSelect id="rb-heading-font" label="Headings" value={override.headingFont} effective={base.headingFont} inheritedLabel="Profile" onChange={v => setOverride('headingFont', v)} />
          <FontSelect id="rb-body-font" label="Body text" value={override.bodyFont} effective={base.bodyFont} inheritedLabel="Profile" onChange={v => setOverride('bodyFont', v)} />
        </div>
      </Group>

      <Group title="Colours">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {COLOR_FIELDS.map(f => (
            <ColorField
              key={f.key}
              id={`rb-color-${f.key}`}
              label={f.label}
              value={override[f.key] as string | undefined}
              effective={base[f.key] as string}
              inheritedLabel="profile"
              onChange={v => setOverride(f.key, v)}
            />
          ))}
        </div>
      </Group>

      <Group title="Logos">
        <p className="text-[11px] text-slate-500 -mt-1">Empty slots use the company profile logos. Previews use this design's colours.</p>
        <LogoSet
          idBase="rb-logo"
          values={{ light: override.logoUrl || '', dark: override.logoDarkUrl || '', icon: override.logoIconUrl || '' }}
          inherited={{
            light: { url: base.logoUrl, label: 'From profile' },
            dark: { url: base.logoDarkUrl, label: 'From profile' },
            icon: { url: base.logoIconUrl, label: 'From profile' }
          }}
          companyName={company?.name}
          colors={logoSwatchColors(design, effective)}
          onChange={(kind, url) => setOverride(LOGO_KEY[kind], url)}
        />
      </Group>

      <Group title="Default PDF layout">
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Default PDF layout">
          {(
            [
              { key: 'portrait', label: 'Portrait', v: { orientation: 'portrait', pageBreaks: true } },
              { key: 'landscape', label: 'Landscape', v: { orientation: 'landscape', pageBreaks: true } },
              { key: 'continuous', label: 'Continuous', v: { orientation: pdf.orientation, pageBreaks: false } }
            ] as const
          ).map(o => {
            const on = o.key === 'continuous' ? !pdf.pageBreaks : pdf.pageBreaks && pdf.orientation === o.key;
            return (
              <label key={o.key} className={choice(on)}>
                <input type="radio" name="rb-pdf" checked={on} onChange={() => draft.patch({ pdf: { ...o.v } })} className="accent-blue-600" />
                {o.label}
              </label>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-500">Marked as the default in the Download menu. Continuous is one long page with no breaks.</p>
      </Group>
    </div>
  );
};
