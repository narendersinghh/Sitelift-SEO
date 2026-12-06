import React, { useMemo, useState } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { CompanyProfile, ReportBranding, ReportDesign } from '../../types';
import { StoredCompanyProfile } from '../../services/storage';
import { BUILT_IN_DESIGNS, resolveBranding, resolveDesign } from './themes';
import { cleanTitle } from './reportShared';
import { ColorField, CoverPreview, DesignPicker, FontSelect, LogoField, inputCls, labelCls, smallBtn } from './brandingControls';
import { profileLabel } from './CompanyProfileSettings';
import { CustomizeSectionProps } from './customizeTypes';

const COLOR_FIELDS: { key: keyof ReportBranding; label: string }[] = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'backgroundColor', label: 'Background' },
  { key: 'surfaceColor', label: 'Surface (cards)' },
  { key: 'textColor', label: 'Text' }
];
const groupHead = 'text-[11px] font-bold uppercase tracking-wider text-slate-500';

/** Design tab: company profile and design first; per-report brand overrides (fonts, colours, logos) tucked below. */
export const CustomizeDesign: React.FC<
  CustomizeSectionProps & {
    profiles: StoredCompanyProfile[];
    customDesigns: ReportDesign[];
    /** The report's company profile (or the default one). */
    company: CompanyProfile & { id: string };
  }
> = ({ report, website, onChange, profiles, customDesigns, company }) => {
  const cfg = report.config;
  const designs = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);
  const design = resolveDesign(cfg.designId || company.defaultDesignId, customDesigns);
  const override = cfg.branding || {};
  const nOverrides = Object.keys(override).length;
  const [overridesOpen, setOverridesOpen] = useState(nOverrides > 0);
  const base = resolveBranding(design, company);
  const effective = resolveBranding(design, company, override);

  const setOverride = <K extends keyof ReportBranding>(k: K, v: ReportBranding[K] | undefined) => {
    const next: Partial<ReportBranding> = { ...override };
    if (v === undefined || v === '') delete next[k];
    else next[k] = v;
    onChange({ branding: next });
  };

  return (
    <div className="space-y-6">
      <section className="space-y-2" aria-labelledby="rc-design-h">
        <h3 id="rc-design-h" className={groupHead}>
          Design
        </h3>
        <DesignPicker
          name="Report design"
          designs={designs}
          value={design.id}
          onChange={id => onChange({ designId: id })}
          brandingFor={d => resolveBranding(d, company, override)}
          columnsClassName="grid-cols-2"
        />
      </section>

      <div className="lg:hidden space-y-1.5">
        <div className={groupHead}>Cover preview</div>
        <CoverPreview
          design={design}
          branding={effective}
          company={company}
          clientName={cfg.clientName?.trim() || website.name}
          title={cleanTitle(report.title)}
          period={report.snapshotData.period.label}
        />
      </div>

      <section className="space-y-2">
        <label htmlFor="rc-profile" className={labelCls}>
          Company profile
        </label>
        <select id="rc-profile" className={inputCls} value={company.id} onChange={e => onChange({ companyProfileId: e.target.value })}>
          {profiles.map(p => (
            <option key={p.id} value={p.id}>
              {profileLabel(p)}
              {p.isDefault ? ' (default)' : ''}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-slate-500">
          Name, logos, contact details and footer.{' '}
          <a href={`#/settings?site=${encodeURIComponent(website.id)}&section=company`} className="font-semibold text-blue-700 hover:underline">
            Manage profiles
          </a>
        </p>
      </section>

      <section className="rounded-xl border border-slate-200">
        <button
          type="button"
          onClick={() => setOverridesOpen(v => !v)}
          aria-expanded={overridesOpen}
          aria-controls="rc-overrides"
          className="w-full flex items-center gap-2 p-3 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
        >
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-slate-900">Brand overrides for this report</span>
            <span className="block text-[11px] text-slate-500">{nOverrides ? `${nOverrides} changed from the profile` : 'Fonts, colours and logos from the profile'}</span>
          </span>
          <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${overridesOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {overridesOpen && (
          <div id="rc-overrides" className="p-3 pt-0 space-y-5">
            <button type="button" onClick={() => onChange({ branding: {} })} disabled={!nOverrides} className={smallBtn}>
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset to profile
            </button>
            <div className="space-y-3">
              <div className={groupHead}>Fonts</div>
              <FontSelect
                id="rc-heading-font"
                label="Heading font"
                value={override.headingFont}
                effective={base.headingFont}
                inheritedLabel="Profile"
                onChange={v => setOverride('headingFont', v)}
              />
              <FontSelect
                id="rc-body-font"
                label="Body font"
                value={override.bodyFont}
                effective={base.bodyFont}
                inheritedLabel="Profile"
                onChange={v => setOverride('bodyFont', v)}
              />
            </div>
            <div className="space-y-3">
              <div className={groupHead}>Colours</div>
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
            <div className="space-y-3">
              <div className={groupHead}>Logos</div>
              <LogoField
                id="rc-logo"
                label="Main logo"
                value={override.logoUrl || ''}
                onChange={v => setOverride('logoUrl', v)}
                fallback={base.logoUrl}
                fallbackLabel="Using the profile logo"
              />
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
        )}
      </section>
    </div>
  );
};
