import React, { useMemo } from 'react';
import { RotateCcw } from 'lucide-react';
import { ReportBranding, ReportDesign } from '../../../types';
import { DEFAULT_REPORT_PDF } from '../../../services/reportGenerator';
import { BUILT_IN_DESIGNS, resolveBranding, resolveDesign } from '../themes';
import { ColorField, DesignPicker, FontSelect, LogoKind, LogoSet, darkSwatch, smallBtn } from '../brandingControls';
import { ReportDraft } from './useReportDraft';

const COLOR_FIELDS: { key: keyof ReportBranding; label: string }[] = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'backgroundColor', label: 'Background' },
  { key: 'surfaceColor', label: 'Surface (cards)' },
  { key: 'textColor', label: 'Text' }
];
const LOGO_KEY: Record<LogoKind, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'> = { light: 'logoUrl', dark: 'logoDarkUrl', icon: 'logoIconUrl' };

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

/** Step 5: design, fonts, colours, the three logos (per-report overrides of the company profile) and the default PDF layout. */
export const StepDesign: React.FC<{ draft: ReportDraft; customDesigns: ReportDesign[] }> = ({ draft, customDesigns }) => {
  const cfg = draft.state.config;
  const company = draft.company;
  const designs = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);
  const design = resolveDesign(cfg.designId || company?.defaultDesignId, customDesigns);
  const override = cfg.branding || {};
  const nOverrides = Object.keys(override).length;
  const base = resolveBranding(design, company);
  const effective = resolveBranding(design, company, override);
  const pdf = cfg.pdf || DEFAULT_REPORT_PDF;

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
          onChange={id => draft.patch({ designId: id })}
          brandingFor={d => resolveBranding(d, company, override)}
          columnsClassName="grid-cols-2"
        />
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
        <LogoSet
          idBase="rb-logo"
          values={{ light: override.logoUrl || '', dark: override.logoDarkUrl || '', icon: override.logoIconUrl || '' }}
          fallbacks={{
            light: { url: base.logoUrl, label: 'Not set: the company profile logo is used' },
            dark: { url: base.logoDarkUrl || base.logoUrl, label: 'Not set: the company profile logo is used' },
            icon: { url: base.logoIconUrl || base.logoUrl, label: 'Not set: the company profile icon is used' }
          }}
          darkBg={darkSwatch(effective.primaryColor)}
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
