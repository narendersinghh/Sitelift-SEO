import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, AlertCircle, Check, Image as ImageIcon, RotateCcw } from 'lucide-react';
import { CompanyProfile, ReportBranding, ReportDesign, ReportFont } from '../../types';
import { safeLogoUrl } from './reportShared';
import { REPORT_FONTS, designPreviewSvg, isDarkHex, readableOn } from './themes';

/* ------------------------------------------------------------------ */
/* Shared form styles                                                  */
/* ------------------------------------------------------------------ */
export const inputCls = 'w-full min-w-0 px-3 py-2 bg-slate-50 border border-slate-300 rounded-xl text-slate-900 text-xs focus:bg-white focus:border-blue-500 focus:outline-none';
export const labelCls = 'block text-slate-700 font-bold mb-1 text-xs';
export const smallBtn =
  'inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-[11px] font-semibold text-slate-700 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed';

const HEX = /^#[0-9a-f]{6}$/i;

/* ------------------------------------------------------------------ */
/* Logo upload (size-capped data URLs, same rules as before)           */
/* ------------------------------------------------------------------ */
/** Max size of an uploaded logo once stored as a data URL (bytes of the data URL string). */
export const MAX_LOGO_BYTES = 300 * 1024;
const RASTER = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(blob);
  });

/** Downscale a raster logo so it fits in ~300 KB (logos are printed small anyway). */
const shrinkImage = async (dataUrl: string, type: string, square = false): Promise<string> => {
  const img = new Image();
  await new Promise<void>((res, rej) => {
    img.onload = () => res();
    img.onerror = () => rej(new Error('That file is not a readable image.'));
    img.src = dataUrl;
  });
  for (const maxW of [800, 600, 400, 300]) {
    const maxH = square ? maxW : maxW / 2.5;
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL(type === 'image/jpeg' ? 'image/jpeg' : 'image/png', 0.88);
    if (out.length <= MAX_LOGO_BYTES) return out;
  }
  throw new Error('The logo is too large. Use an image under 300 KB (a PNG or SVG around 400×150 px works well).');
};

/** Read an uploaded image file into a safe, size-capped data URL. */
export const logoFileToDataUrl = async (file: File, square = false): Promise<string> => {
  if (!RASTER.includes(file.type) && file.type !== 'image/svg+xml') throw new Error('Upload a PNG, JPG, WebP, GIF or SVG image.');
  let url = await readAsDataUrl(file);
  if (url.length > MAX_LOGO_BYTES) {
    if (file.type === 'image/svg+xml') throw new Error('The SVG is larger than 300 KB. Simplify it or use a hosted logo URL.');
    url = await shrinkImage(url, file.type, square);
  }
  if (!safeLogoUrl(url)) throw new Error('That image format is not supported.');
  return url;
};

/** Background of the "on dark" logo preview: the brand colour when it is dark, else near-black. */
export const darkSwatch = (primary?: string) => (primary && HEX.test(primary) && isDarkHex(primary) ? primary : '#0b0b0f');

const Swatch: React.FC<{ bg: string; caption: string; src: string; faded: boolean; square?: boolean }> = ({ bg, caption, src, faded, square }) => (
  <figure className="min-w-0 m-0">
    <div
      className="h-14 rounded-lg border border-slate-200 flex items-center justify-center overflow-hidden px-2"
      style={{ background: bg }}
      data-swatch={caption.toLowerCase()}
    >
      {src ? (
        <img src={src} alt="" className={`${square ? 'h-8 w-8' : 'max-h-9 max-w-full'} object-contain ${faded ? 'opacity-40' : ''}`} />
      ) : (
        <ImageIcon className={`w-4 h-4 ${readableOn(bg) === '#ffffff' ? 'text-white/50' : 'text-slate-400'}`} aria-hidden="true" />
      )}
    </div>
    <figcaption className="text-[10px] text-slate-500 mt-1">{caption}</figcaption>
  </figure>
);

/**
 * One logo slot: preview on a light and a dark swatch, then a URL field with Upload and Remove.
 * `value` empty = not set; `fallback` is what is used instead (shown faded, with `fallbackLabel`).
 */
export const LogoField: React.FC<{
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (url: string) => void;
  fallback?: string;
  fallbackLabel?: string;
  /** Background of the dark preview swatch. */
  darkBg?: string;
  square?: boolean;
}> = ({ id, label, hint, value, onChange, fallback, fallbackLabel, darkBg = '#0b0b0f', square }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const isData = value.startsWith('data:');
  const logo = safeLogoUrl(value);
  const fb = safeLogoUrl(fallback);
  const shown = logo || fb;
  const invalid = !!value.trim() && !logo;
  const hintId = `${id}-hint`;

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      onChange(await logoFileToDataUrl(file, square));
    } catch (err: unknown) {
      setError((err as Error)?.message || 'Could not use that image.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-3 space-y-2" data-logo-field={id}>
      <div className="min-w-0">
        <label htmlFor={id} className="text-xs font-bold text-slate-800">
          {label}
        </label>
        <p id={hintId} className="text-[11px] text-slate-500">
          {hint}
          {!logo && fb ? <span className="text-slate-600"> {fallbackLabel || 'Using the fallback logo'}.</span> : null}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Swatch bg="#ffffff" caption="On light" src={shown || ''} faded={!logo} square={square} />
        <Swatch bg={darkBg} caption="On dark" src={shown || ''} faded={!logo} square={square} />
      </div>
      <input
        id={id}
        className={inputCls}
        value={isData ? '' : value}
        onChange={e => onChange(e.target.value)}
        placeholder={isData ? 'Uploaded image in use' : 'https://... or upload'}
        aria-describedby={hintId}
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className={smallBtn}>
          <Upload className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
          {busy ? 'Reading...' : 'Upload'}
        </button>
        {value && (
          <button type="button" onClick={() => onChange('')} className={smallBtn} aria-label={`Remove ${label.toLowerCase()}`}>
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Remove
          </button>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="hidden" onChange={onFile} aria-label={`Upload ${label.toLowerCase()}`} />
      </div>
      {(error || invalid) && (
        <p className="text-[11px] text-rose-700 flex items-center gap-1" role="alert">
          <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
          {error || 'The logo URL must start with https:// or http://.'}
        </p>
      )}
    </div>
  );
};

export type LogoKind = 'light' | 'dark' | 'icon';
export const LOGO_LABELS: Record<LogoKind, { label: string; hint: string }> = {
  light: { label: 'Logo for light backgrounds', hint: 'Used on white and light pages and covers.' },
  dark: { label: 'Logo for dark backgrounds', hint: 'Used on dark cover bands and dark designs.' },
  icon: { label: 'Icon (small spaces)', hint: 'A square mark for page headers and small spaces.' }
};

/**
 * The three logo slots, clearly labelled, each with a light and a dark preview.
 * `fallbacks` are what each slot uses when it is empty (for example the company profile's logos).
 */
export const LogoSet: React.FC<{
  idBase: string;
  values: Record<LogoKind, string>;
  fallbacks?: Partial<Record<LogoKind, { url?: string; label: string }>>;
  onChange: (kind: LogoKind, url: string) => void;
  darkBg?: string;
  className?: string;
}> = ({ idBase, values, fallbacks = {}, onChange, darkBg, className = 'grid grid-cols-1 gap-3' }) => (
  <div className={className}>
    {(['light', 'dark', 'icon'] as LogoKind[]).map(k => (
      <LogoField
        key={k}
        id={`${idBase}-${k}`}
        label={LOGO_LABELS[k].label}
        hint={LOGO_LABELS[k].hint}
        value={values[k]}
        onChange={v => onChange(k, v)}
        fallback={fallbacks[k]?.url}
        fallbackLabel={fallbacks[k]?.label}
        darkBg={darkBg}
        square={k === 'icon'}
      />
    ))}
  </div>
);

/* ------------------------------------------------------------------ */
/* Colour and font fields                                              */
/* ------------------------------------------------------------------ */
/**
 * Colour input + hex text. `value` undefined = not set here (the `effective` colour, from the design or
 * profile, is shown instead and marked as inherited).
 */
export const ColorField: React.FC<{
  id: string;
  label: string;
  value?: string;
  effective: string;
  inheritedLabel?: string;
  onChange: (v: string | undefined) => void;
}> = ({ id, label, value, effective, inheritedLabel = 'default', onChange }) => {
  const [text, setText] = useState(value || '');
  useEffect(() => setText(value || ''), [value]);
  const shown = value && HEX.test(value) ? value : HEX.test(effective) ? effective : '#000000';
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={labelCls}>
        {label}
      </label>
      <div className="flex gap-1.5 items-center min-w-0">
        <input
          type="color"
          value={shown}
          onChange={e => onChange(e.target.value)}
          className="w-9 h-8 shrink-0 bg-slate-50 border border-slate-300 rounded-lg cursor-pointer p-0.5"
          aria-label={`Pick ${label.toLowerCase()}`}
        />
        <input
          id={id}
          className={`${inputCls} font-mono !py-1.5`}
          value={text}
          placeholder={HEX.test(effective) ? effective : '#rrggbb'}
          maxLength={7}
          onChange={e => {
            const v = e.target.value.trim();
            setText(v);
            if (!v) onChange(undefined);
            else if (HEX.test(v)) onChange(v.toLowerCase());
          }}
          onBlur={() => setText(value || '')}
        />
        {value ? (
          <button type="button" onClick={() => onChange(undefined)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 shrink-0" title={`Use the ${inheritedLabel} colour`} aria-label={`Reset ${label}`}>
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        ) : (
          <span className="text-[9px] font-bold uppercase tracking-wider text-slate-400 shrink-0 w-12 text-center leading-tight">{inheritedLabel}</span>
        )}
      </div>
    </div>
  );
};

export const fontCss = (f?: ReportFont) => (f && REPORT_FONTS[f] ? REPORT_FONTS[f].css : REPORT_FONTS.system?.css || 'system-ui, sans-serif');
export const fontLabel = (f?: ReportFont) => (f && REPORT_FONTS[f] ? REPORT_FONTS[f].label : 'n/a');

export const FontSelect: React.FC<{
  id: string;
  label: string;
  value?: ReportFont;
  effective: ReportFont;
  inheritedLabel?: string;
  onChange: (v: ReportFont | undefined) => void;
}> = ({ id, label, value, effective, inheritedLabel = 'Default', onChange }) => (
  <div className="min-w-0">
    <label htmlFor={id} className={labelCls}>
      {label}
    </label>
    <select id={id} className={inputCls} value={value || ''} onChange={e => onChange((e.target.value || undefined) as ReportFont | undefined)} style={{ fontFamily: fontCss(value || effective) }}>
      <option value="">
        {inheritedLabel} ({fontLabel(effective)})
      </option>
      {(Object.keys(REPORT_FONTS) as ReportFont[]).map(f => (
        <option key={f} value={f} style={{ fontFamily: REPORT_FONTS[f].css }}>
          {REPORT_FONTS[f].label}
        </option>
      ))}
    </select>
  </div>
);

/** Load the Google Fonts used by a preview into the app (once per font). */
export const useReportFonts = (fonts: (ReportFont | undefined)[]) => {
  const key = fonts.filter(Boolean).join(',');
  useEffect(() => {
    key.split(',').filter(Boolean).forEach(f => {
      const g = REPORT_FONTS[f as ReportFont]?.google;
      if (!g) return;
      const id = `rf-font-${f}`;
      if (document.getElementById(id)) return;
      const link = document.createElement('link');
      link.id = id;
      link.rel = 'stylesheet';
      link.href = /^https:\/\//.test(g) ? g : `https://fonts.googleapis.com/css2?family=${g}&display=swap`;
      document.head.appendChild(link);
    });
  }, [key]);
};

/* ------------------------------------------------------------------ */
/* Design picker                                                       */
/* ------------------------------------------------------------------ */
const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export const DesignPicker: React.FC<{
  designs: ReportDesign[];
  value?: string;
  onChange: (id: string) => void;
  brandingFor: (d: ReportDesign) => ReportBranding;
  name: string;
  /** Grid columns (default: 2, 3 from the sm breakpoint). */
  columnsClassName?: string;
}> = ({ designs, value, onChange, brandingFor, name, columnsClassName = 'grid-cols-2 sm:grid-cols-3' }) => (
  <div role="radiogroup" aria-label={name} className={`grid gap-2 ${columnsClassName}`}>
    {designs.map(d => {
      const on = d.id === value;
      let thumb = '';
      try {
        thumb = svgDataUrl(designPreviewSvg(d, brandingFor(d)));
      } catch {
        thumb = '';
      }
      return (
        <button
          key={d.id}
          type="button"
          role="radio"
          aria-checked={on}
          data-design={d.id}
          onClick={() => onChange(d.id)}
          title={d.description}
          className={`relative text-left rounded-xl border p-1.5 transition-all min-w-0 ${on ? 'border-[#101ec5] ring-2 ring-[#101ec5]/30 bg-blue-50/50' : 'border-slate-200 bg-white hover:border-slate-300'}`}
        >
          <div className="aspect-[4/3] w-full rounded-lg overflow-hidden bg-slate-100 border border-slate-100">
            {thumb ? <img src={thumb} alt="" className="w-full h-full object-cover" /> : null}
          </div>
          <div className="flex items-center gap-1 mt-1 min-w-0">
            <span className="text-[11px] font-bold text-slate-900 truncate">{d.name}</span>
            {!d.builtIn && <span className="text-[9px] font-bold uppercase text-violet-700 bg-violet-50 rounded-full px-1.5 whitespace-nowrap shrink-0">Custom</span>}
          </div>
          {on && (
            <span className="absolute top-2.5 right-2.5 w-5 h-5 rounded-full bg-[#101ec5] text-white flex items-center justify-center shadow">
              <Check className="w-3 h-3" />
            </span>
          )}
        </button>
      );
    })}
  </div>
);

/* ------------------------------------------------------------------ */
/* Mini cover preview                                                  */
/* ------------------------------------------------------------------ */
const isDarkColor = (hex: string) => HEX.test(hex) && isDarkHex(hex);

/** A small sample of a report cover with the resolved design and branding (fonts, colours, logo variations). */
export const CoverPreview: React.FC<{
  design: ReportDesign;
  branding: ReportBranding;
  company: CompanyProfile;
  clientName?: string;
  title?: string;
  period?: string;
}> = ({ design, branding, company, clientName = 'Client website', title = 'SEO Performance Report', period = 'Monthly report' }) => {
  useReportFonts([branding.headingFont, branding.bodyFont]);
  const light = safeLogoUrl(branding.logoUrl) || safeLogoUrl(company.logoUrl);
  const dark = safeLogoUrl(branding.logoDarkUrl) || light;
  const icon = safeLogoUrl(branding.logoIconUrl) || light;
  const banded = design.coverLayout === 'band' || design.coverLayout === 'full-bleed';
  const split = design.coverLayout === 'split';
  const centered = design.coverLayout === 'centered';
  const bandDark = isDarkColor(branding.primaryColor);
  const pageDark = !!design.dark || isDarkColor(branding.backgroundColor);
  const radius = Math.min(16, Math.max(0, design.radius || 0));
  const heading: React.CSSProperties = { fontFamily: fontCss(branding.headingFont) };
  const contact = [company.website, company.email, company.phone].map(s => (s || '').trim()).filter(Boolean);
  const logoEl = (src: string, cls = 'max-h-7 max-w-[120px]') =>
    src ? <img src={src} alt="" className={`${cls} object-contain`} /> : <span className="text-[11px] font-bold" style={heading}>{company.name || 'Company name'}</span>;

  return (
    <div
      className="overflow-hidden border border-slate-200 shadow-xs text-left"
      style={{ background: branding.backgroundColor, color: branding.textColor, fontFamily: fontCss(branding.bodyFont), borderRadius: radius + 4 }}
      data-testid="cover-preview"
    >
      <div className={split ? 'grid grid-cols-[38%_1fr]' : ''}>
        {(banded || split) && (
          <div
            className={`${split ? 'p-3 flex flex-col justify-between min-h-[170px]' : design.coverLayout === 'full-bleed' ? 'p-4 pb-8' : 'px-4 py-3'}`}
            style={{ background: branding.primaryColor, color: readableOn(branding.primaryColor) }}
          >
            <div className="flex items-center justify-between gap-2">
              {logoEl(bandDark ? dark : light)}
              {!split && (
                <span className="text-[9px] font-bold rounded-full px-2 py-0.5 whitespace-nowrap shrink-0" style={{ background: branding.accentColor, color: readableOn(branding.accentColor) }}>
                  {period}
                </span>
              )}
            </div>
            {split && <div className="text-[9px] opacity-80 break-words">{contact[0] || ''}</div>}
          </div>
        )}
        <div className={`p-4 space-y-3 ${centered ? 'text-center' : ''}`}>
          {!banded && !split && (
            <div className={`flex items-center gap-2 ${centered ? 'justify-center' : 'justify-between'}`}>
              {logoEl(pageDark ? dark : light)}
              {!centered && icon && <img src={icon} alt="" className="w-6 h-6 object-contain rounded" />}
            </div>
          )}
          <div>
            <div className="text-[9px] font-bold uppercase tracking-widest" style={{ color: branding.accentColor }}>
              {design.headingStyle === 'numbered' ? '01 ' : ''}Monthly SEO report
            </div>
            <div
              className={`text-base font-bold leading-tight mt-1 ${design.headingStyle === 'caps' ? 'uppercase tracking-wide' : ''}`}
              style={{ ...heading, color: pageDark ? branding.textColor : branding.primaryColor }}
            >
              {title}
            </div>
            {design.headingStyle === 'underline' && <div className={`h-0.5 w-10 mt-1 ${centered ? 'mx-auto' : ''}`} style={{ background: branding.accentColor }} />}
            {design.headingStyle === 'bar' && <div className={`h-1 w-full mt-1.5 rounded-full`} style={{ background: branding.primaryColor, opacity: 0.25 }} />}
            <div className="text-[11px] font-semibold mt-1 opacity-80">{clientName}</div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {['Sessions', 'Clicks', 'CTR'].map((k, i) => (
              <div
                key={k}
                className="p-1.5"
                style={{
                  background: design.cardStyle === 'flat' ? 'transparent' : branding.surfaceColor,
                  border: design.cardStyle === 'outline' ? `1px solid ${branding.primaryColor}33` : 'none',
                  boxShadow: design.cardStyle === 'shadow' ? '0 1px 4px rgba(15,23,42,0.15)' : 'none',
                  borderRadius: radius
                }}
              >
                <div className="text-[8px] uppercase tracking-wider opacity-70 truncate">{k}</div>
                <div className="text-[12px] font-bold" style={{ ...heading, color: i === 0 ? branding.primaryColor : branding.textColor }}>
                  {['12.4k', '3,210', '2.8%'][i]}
                </div>
              </div>
            ))}
          </div>
          <div className={`text-[9px] opacity-70 pt-2 border-t ${centered ? '' : 'flex justify-between gap-2'}`} style={{ borderColor: `${branding.textColor}22` }}>
            <span className="truncate block">Prepared by {[company.preparedBy, company.name].filter(Boolean).join(', ') || 'n/a'}</span>
            {!centered && <span className="whitespace-nowrap shrink-0">{design.name}</span>}
          </div>
        </div>
      </div>
    </div>
  );
};
