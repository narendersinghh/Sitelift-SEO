import React, { useMemo, useState } from 'react';
import { Building2, FileText, Plus, Copy, Trash2, Star, Palette, Type, Image as ImageIcon, LayoutTemplate, CheckCircle2 } from 'lucide-react';
import { CompanyProfile, ReportBranding } from '../../types';
import { storage, StoredCompanyProfile } from '../../services/storage';
import { can } from '../../services/permissions';
import { BUILT_IN_DESIGNS, resolveDesign, resolveBranding } from './themes';
import { ColorField, CoverPreview, DesignPicker, FontSelect, LogoSet, darkSwatch, inputCls as input, labelCls, smallBtn } from './brandingControls';

const newId = () => `cp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const profileLabel = (p: CompanyProfile) => (p.label || '').trim() || p.name.trim() || 'Untitled profile';

const COLOR_FIELDS: { key: keyof ReportBranding; label: string }[] = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'backgroundColor', label: 'Background' },
  { key: 'surfaceColor', label: 'Surface (cards)' },
  { key: 'textColor', label: 'Text' }
];

/**
 * Settings → Company: several company / agency profiles, each with contact details, branding
 * (fonts, colours, three logo variations) and a default report design. Profiles save as you type;
 * `onChange` receives the current default profile so the page's own Save keeps the same data.
 */
export const CompanyProfileSettings: React.FC<{
  value: CompanyProfile;
  onChange: (next: CompanyProfile) => void;
}> = ({ value, onChange }) => {
  const [profiles, setProfiles] = useState<StoredCompanyProfile[]>(() => storage.getCompanyProfiles());
  const [selId, setSelId] = useState<string>(() => {
    const list = storage.getCompanyProfiles();
    return (value.id && list.some(p => p.id === value.id) ? value.id : list.find(p => p.isDefault)?.id) || list[0].id;
  });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const customDesigns = useMemo(() => storage.getReportDesigns(), []);
  const designs = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);

  /** Saving company profiles needs the 'settings' permission; others see them read-only. */
  const canEdit = can('settings');
  const sel = profiles.find(p => p.id === selId) || profiles[0];
  const design = resolveDesign(sel.defaultDesignId, customDesigns);
  const effective = resolveBranding(design, sel);
  const b = sel.branding || {};

  const refresh = (nextSel?: string) => {
    const list = storage.getCompanyProfiles();
    setProfiles(list);
    if (nextSel) setSelId(nextSel);
    onChange(storage.getCompanyProfile());
  };

  const update = (patch: Partial<StoredCompanyProfile>) => {
    if (!canEdit) return;
    storage.saveCompanyProfile({ ...sel, ...patch });
    refresh();
  };
  const set = <K extends keyof CompanyProfile>(k: K, v: CompanyProfile[K]) => update({ [k]: v } as Partial<StoredCompanyProfile>);
  const setBranding = <K extends keyof ReportBranding>(k: K, v: ReportBranding[K] | undefined) => {
    const next: Partial<ReportBranding> = { ...b };
    if (v === undefined || v === '') delete next[k];
    else next[k] = v;
    // brandColor (legacy) mirrors the primary colour; empty means "use the design's colour".
    update({ branding: next, brandColor: next.primaryColor || '' });
  };

  const add = () => {
    if (!canEdit) return;
    const id = newId();
    storage.saveCompanyProfile({
      id,
      label: `Profile ${profiles.length + 1}`,
      name: '',
      logoUrl: '',
      website: '',
      email: '',
      phone: '',
      address: '',
      brandColor: '',
      footerText: '',
      preparedBy: '',
      branding: {},
      isDefault: false
    });
    setConfirmDelete(false);
    refresh(id);
  };
  const duplicate = () => {
    if (!canEdit) return;
    const id = newId();
    const { isDefault: _d, updatedAt: _u, ...rest } = sel;
    storage.saveCompanyProfile({ ...structuredClone(rest), id, label: `${profileLabel(sel)} (copy)`, isDefault: false });
    setConfirmDelete(false);
    refresh(id);
  };
  const remove = () => {
    if (!canEdit) return;
    if (!storage.deleteCompanyProfile(sel.id)) return;
    setConfirmDelete(false);
    refresh(storage.getCompanyProfile().id);
  };
  const makeDefault = () => {
    if (!canEdit) return;
    storage.setDefaultCompanyProfile(sel.id);
    refresh();
  };

  const card = 'bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 space-y-4 shadow-xs min-w-0';
  const heading = 'text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-2';

  return (
    <div className="grid grid-cols-1 xl:grid-cols-5 gap-6 min-w-0">
      <div className="xl:col-span-3 space-y-6 min-w-0">
        {/* Profiles list */}
        <div className={card}>
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className={heading}>
                <Building2 className="w-4 h-4 text-blue-600" />
                Company profiles
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Save one profile per brand or agency you report as. Pick a profile when you generate a report; the default is used otherwise.
              </p>
            </div>
            {canEdit && (
            <button type="button" onClick={add} className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#101ec5] hover:bg-blue-800 rounded-xl text-xs font-bold text-white whitespace-nowrap shrink-0">
              <Plus className="w-3.5 h-3.5" />
              Add profile
            </button>
            )}
          </div>
          <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-72 overflow-y-auto" aria-label="Company profiles">
            {profiles.map(p => {
              const on = p.id === sel.id;
              const pd = resolveDesign(p.defaultDesignId, customDesigns);
              const pb = resolveBranding(pd, p);
              return (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelId(p.id);
                      setConfirmDelete(false);
                    }}
                    aria-current={on ? 'true' : undefined}
                    data-profile={p.id}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 text-left text-xs ${on ? 'bg-blue-50' : 'bg-white hover:bg-slate-50'}`}
                  >
                    <span className="w-3 h-8 rounded-full shrink-0" style={{ background: `linear-gradient(${pb.primaryColor} 60%, ${pb.accentColor} 60%)` }} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block font-bold text-slate-900 truncate">{profileLabel(p)}</span>
                      <span className="block text-[10px] text-slate-500 truncate">
                        {p.name.trim() || 'No company name'} · {pd.name}
                      </span>
                    </span>
                    {p.isDefault && (
                      <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-full px-2 py-0.5 whitespace-nowrap shrink-0">
                        <Star className="w-3 h-3" />
                        Default
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-500 min-w-0 truncate">
              Selected: <strong className="text-slate-800">{profileLabel(sel)}</strong>
            </span>
            {canEdit && !sel.isDefault && (
              <button type="button" onClick={makeDefault} className={smallBtn}>
                <Star className="w-3.5 h-3.5 text-amber-500" />
                Set default
              </button>
            )}
            {canEdit && (
            <button type="button" onClick={duplicate} className={smallBtn}>
              <Copy className="w-3.5 h-3.5 text-blue-600" />
              Duplicate
            </button>
            )}
            {!canEdit ? null : confirmDelete ? (
              <>
                <button type="button" onClick={remove} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-600 hover:bg-rose-700 rounded-xl text-[11px] font-bold text-white whitespace-nowrap shrink-0">
                  Delete “{profileLabel(sel).slice(0, 24)}”
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className={smallBtn}>
                  Keep
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={profiles.length <= 1}
                className={`${smallBtn} hover:!bg-rose-50 hover:text-rose-700`}
                title={profiles.length <= 1 ? 'At least one profile is needed' : 'Delete this profile'}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete
              </button>
            )}
          </div>
          {confirmDelete && <p className="text-[11px] text-rose-700">Reports that use this profile will switch to the default profile.</p>}
          {!canEdit && (
            <p className="text-[11px] text-slate-400" data-testid="profiles-view-only">
              View only: your access level cannot change company profiles.
            </p>
          )}
        </div>

        {/* Everything below is read-only without the settings permission. */}
        <fieldset disabled={!canEdit} className="contents">

        {/* Details */}
        <div className={card} key={`details-${sel.id}`}>
          <div className={heading}>
            <FileText className="w-4 h-4 text-blue-600" />
            Details
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="cp-label" className={labelCls}>Profile label</label>
              <input id="cp-label" className={input} value={sel.label || ''} onChange={e => set('label', e.target.value)} placeholder={sel.name || 'e.g. Agency (main)'} maxLength={80} />
            </div>
            <div>
              <label htmlFor="cp-company-name" className={labelCls}>Company name</label>
              <input id="cp-company-name" className={input} value={sel.name} onChange={e => set('name', e.target.value)} placeholder="Your agency name" maxLength={120} />
            </div>
            <div>
              <label htmlFor="cp-prepared-by-default" className={labelCls}>Prepared by (default)</label>
              <input id="cp-prepared-by-default" className={input} value={sel.preparedBy} onChange={e => set('preparedBy', e.target.value)} placeholder="e.g. account manager name" maxLength={120} />
            </div>
            <div>
              <label htmlFor="cp-website" className={labelCls}>Website</label>
              <input id="cp-website" className={input} value={sel.website} onChange={e => set('website', e.target.value)} placeholder="www.example.com" maxLength={200} />
            </div>
            <div>
              <label htmlFor="cp-email" className={labelCls}>Email</label>
              <input id="cp-email" className={input} type="email" value={sel.email} onChange={e => set('email', e.target.value)} placeholder="hello@example.com" maxLength={200} />
            </div>
            <div>
              <label htmlFor="cp-phone" className={labelCls}>Phone</label>
              <input id="cp-phone" className={input} value={sel.phone} onChange={e => set('phone', e.target.value)} placeholder="+1 555 0100" maxLength={60} />
            </div>
          </div>
          <div>
            <label htmlFor="cp-address" className={labelCls}>Address</label>
            <textarea id="cp-address" className={input} rows={2} value={sel.address} onChange={e => set('address', e.target.value)} placeholder="Street, city, country" maxLength={300} />
          </div>
          <div>
            <label htmlFor="cp-report-footer-disclaimer" className={labelCls}>Report footer / disclaimer</label>
            <textarea
              id="cp-report-footer-disclaimer"
              className={input}
              rows={3}
              value={sel.footerText}
              onChange={e => set('footerText', e.target.value)}
              placeholder="e.g. Confidential. Data from Google Search Console and Google Analytics 4; figures may differ slightly from the Google interfaces."
              maxLength={1000}
            />
          </div>
        </div>

        {/* Branding */}
        <div className={card} key={`brand-${sel.id}`}>
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div className={heading}>
              <Palette className="w-4 h-4 text-blue-600" />
              Branding
            </div>
            {Object.keys(b).length > 0 && (
              <button type="button" onClick={() => update({ branding: {}, brandColor: '' })} className="text-[11px] font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0">
                Use design defaults
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 -mt-2">Empty fields use the colours and fonts of the design. A single report can still override them.</p>
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5" /> Fonts
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FontSelect id="cp-heading-font" label="Heading font" value={b.headingFont} effective={effective.headingFont} inheritedLabel="Design default" onChange={v => setBranding('headingFont', v)} />
              <FontSelect id="cp-body-font" label="Body font" value={b.bodyFont} effective={effective.bodyFont} inheritedLabel="Design default" onChange={v => setBranding('bodyFont', v)} />
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5" /> Colours
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {COLOR_FIELDS.map(f => (
                <ColorField
                  key={f.key}
                  id={`cp-color-${f.key}`}
                  label={f.label}
                  value={b[f.key] as string | undefined}
                  effective={effective[f.key] as string}
                  inheritedLabel="design"
                  onChange={v => setBranding(f.key, v)}
                />
              ))}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2 flex items-center gap-1.5">
              <ImageIcon className="w-3.5 h-3.5" /> Logos
            </div>
            <p className="text-[11px] text-slate-500 mb-3">
              Reports pick the right logo for each background. Each logo is previewed on a light and a dark background so you can check it reads well on both.
            </p>
            <LogoSet
              idBase="cp-logo"
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
              values={{ light: sel.logoUrl, dark: b.logoDarkUrl || '', icon: b.logoIconUrl || '' }}
              fallbacks={{
                dark: { url: sel.logoUrl, label: 'Not set: the logo for light backgrounds is used' },
                icon: { url: sel.logoUrl, label: 'Not set: the logo for light backgrounds is used' }
              }}
              darkBg={darkSwatch(effective.primaryColor)}
              onChange={(kind, url) => (kind === 'light' ? set('logoUrl', url) : setBranding(kind === 'dark' ? 'logoDarkUrl' : 'logoIconUrl', url))}
            />
            <p className="text-[11px] text-slate-500 mt-2">PNG, JPG, WebP, GIF or SVG, by https:// URL or upload. Uploads are stored inside the workspace (max ~300 KB each; large images are scaled down).</p>
          </div>
        </div>

        {/* Default design */}
        <div className={card}>
          <div className={heading}>
            <LayoutTemplate className="w-4 h-4 text-blue-600" />
            Default report design
          </div>
          <DesignPicker
            name="Default report design"
            designs={designs}
            value={design.id}
            onChange={id => set('defaultDesignId', id)}
            brandingFor={d => resolveBranding(d, sel)}
          />
        </div>
        </fieldset>
      </div>

      {/* Live preview */}
      <div className="xl:col-span-2 min-w-0">
        <div className="xl:sticky xl:top-4 space-y-2">
          <div className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-2">
            <FileText className="w-4 h-4" /> Cover preview
          </div>
          <CoverPreview design={design} branding={effective} company={sel} />
          <div className="text-[11px] text-slate-500 space-y-1">
            <p className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              {canEdit ? 'Profiles save automatically.' : 'Read only for your access level.'}
            </p>
            <p>Changes apply to every report that uses this profile, including ones generated earlier.</p>
          </div>
        </div>
      </div>
    </div>
  );
};
