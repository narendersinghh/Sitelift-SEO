import React, { useEffect, useRef, useState } from 'react';
import { Upload, X, AlertCircle, AlertTriangle, Check, Image as ImageIcon, RotateCcw } from 'lucide-react';
import { CompanyProfile, ReportBranding, ReportDesign, ReportFont, ReportTheme } from '../../types';
import { safeLogoUrl } from './reportShared';
import { REPORT_FONTS, SurfaceLogo, SurfaceTone, designPreviewSvg, isDarkHex, logoOnSurface, pageTone, reportPalettes } from './themes';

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

/** Colours of the logo previews, taken from a design and its branding: a light page and a dark cover. */
export interface LogoSwatchColors {
  light: string;
  dark: string;
  accent: string;
  text: string;
}
export const logoSwatchColors = (design: ReportDesign, branding: ReportBranding): LogoSwatchColors => {
  const p = reportPalettes(design, branding);
  return { light: p.light.bg, dark: p.dark.bg, accent: p.light.accent, text: p.light.heading };
};

/* ------------------------------------------------------------------ */
/* Logo brightness check                                               */
/* ------------------------------------------------------------------ */
export type LogoTone = 'light' | 'dark';
const toneCache = new Map<string, LogoTone | null>();

/**
 * Average brightness of the visible pixels of a logo: 'light', 'dark', or null when it is mixed, has a solid
 * background (readable anywhere), or cannot be read. Only same-origin, data: and CORS-allowed images can be
 * read; anything else is skipped silently (null).
 */
export const measureLogoTone = (src: string): Promise<LogoTone | null> => {
  if (toneCache.has(src)) return Promise.resolve(toneCache.get(src) ?? null);
  return new Promise(resolve => {
    const done = (t: LogoTone | null) => {
      toneCache.set(src, t);
      resolve(t);
    };
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.onerror = () => done(null);
    img.onload = () => {
      try {
        const nw = img.naturalWidth || 64;
        const nh = img.naturalHeight || 64;
        const w = 96;
        const h = Math.max(1, Math.min(384, Math.round((w * nh) / nw)));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return done(null);
        ctx.drawImage(img, 0, 0, w, h);
        const d = ctx.getImageData(0, 0, w, h).data; // throws on a cross-origin (tainted) canvas
        let sum = 0;
        let weight = 0;
        let opaque = 0;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i + 3] / 255;
          if (a < 0.1) continue;
          if (a > 0.9) opaque++;
          sum += ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255) * a;
          weight += a;
        }
        const n = w * h;
        if (weight < n * 0.01 || opaque > n * 0.92) return done(null);
        const avg = sum / weight;
        done(avg >= 0.78 ? 'light' : avg <= 0.3 ? 'dark' : null);
      } catch {
        done(null);
      }
    };
    img.src = src;
  });
};

/** Brightness of a logo (see measureLogoTone); null while it is measured or when it cannot be read. */
export const useLogoTone = (src: string) => {
  const [res, setRes] = useState<{ src: string; tone: LogoTone | null }>({ src: '', tone: null });
  useEffect(() => {
    if (!src) return;
    let live = true;
    void measureLogoTone(src).then(tone => live && setRes({ src, tone }));
    return () => {
      live = false;
    };
  }, [src]);
  return res.src === src ? res.tone : null;
};

/* ------------------------------------------------------------------ */
/* Logo fields                                                         */
/* ------------------------------------------------------------------ */
export type LogoKind = 'light' | 'dark' | 'icon';
export const LOGO_LABELS: Record<LogoKind, { label: string; hint: string }> = {
  light: { label: 'Logo for light backgrounds', hint: 'Used on white pages, light covers (Minimal, Editorial) and the closing block.' },
  dark: { label: 'Logo for dark backgrounds', hint: 'Used on dark covers (Classic, Modern, Bold) and the Executive dark design.' },
  icon: { label: 'Icon (small spaces)', hint: 'A square mark used next to every section heading.' }
};
const USED_ON: Record<LogoKind, SurfaceTone[]> = { light: ['light'], dark: ['dark'], icon: ['light', 'dark'] };
const LOGO_KEY: Record<LogoKind, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'> = { light: 'logoUrl', dark: 'logoDarkUrl', icon: 'logoIconUrl' };

/** Effective logos of a profile or report (after its fallbacks), used to show what replaces a missing logo. */
export type LogoContext = Partial<Record<LogoKind, string>> & { companyName?: string };

const missingText = (kind: LogoKind, ctx: LogoContext) => {
  const light = safeLogoUrl(ctx.light);
  if (kind === 'light') return 'Missing: light pages and covers show the company name in text instead.';
  if (kind === 'dark') return light ? 'Missing: dark covers show the light-background logo on a small white chip instead.' : 'Missing: dark covers show the company name in light text instead.';
  return light || safeLogoUrl(ctx.dark) ? 'Missing: section headings show the full logo instead.' : 'Missing: section headings show no logo.';
};

/** A logo as the report draws it on a surface (on a white chip when `chip`). */
const SwatchLogo: React.FC<{ logo: SurfaceLogo; icon?: boolean; faded?: boolean }> = ({ logo, icon, faded }) => {
  const img = <img src={logo.src} alt="" className={`${icon ? 'h-8 w-8' : logo.chip ? 'h-6 w-auto max-w-full' : 'h-9 w-auto max-w-full'} object-contain object-left block min-w-0`} />;
  return (
    <span className={`min-w-0 max-w-[150px] inline-flex ${faded ? 'opacity-35' : ''}`}>
      {logo.chip ? <span className="inline-flex items-center min-w-0 max-w-full bg-white rounded-md px-2 py-1 shadow-sm">{img}</span> : img}
    </span>
  );
};

/**
 * A mini page header (light) or cover strip (dark) in the design's colours with a logo on it.
 * `content` null = nothing is drawn there (the slot is not used on this surface).
 */
const LogoSwatch: React.FC<{ tone: SurfaceTone; colors: LogoSwatchColors; caption: string; children: React.ReactNode }> = ({ tone, colors, caption, children }) => {
  const dark = tone === 'dark';
  const bg = dark ? colors.dark : colors.light;
  const ink = dark ? '#ffffff' : colors.text;
  return (
    <figure className="min-w-0 m-0">
      <div
        className="relative h-[72px] rounded-lg border border-slate-200 overflow-hidden flex items-center gap-2 px-3"
        style={{ background: bg, color: ink }}
        data-swatch={dark ? 'on dark' : 'on light'}
      >
        <div className="min-w-0 flex-1 flex items-center overflow-hidden">{children}</div>
        {dark ? (
          <div className="shrink-0 flex flex-col items-end gap-1.5" aria-hidden="true">
            <span className="block h-2 w-8 rounded-full" style={{ background: colors.accent }} />
            <span className="block h-1.5 w-10 rounded-full bg-current opacity-40" />
          </div>
        ) : (
          <div className="shrink-0 flex flex-col items-end gap-1.5" aria-hidden="true">
            <span className="block h-1.5 w-10 rounded-full bg-current opacity-30" />
            <span className="block h-1.5 w-6 rounded-full bg-current opacity-20" />
          </div>
        )}
        <span className={`absolute left-0 right-0 bottom-0 h-px ${dark ? '' : 'bg-current opacity-15'}`} aria-hidden="true" />
      </div>
      <figcaption className="text-[11px] text-slate-500 mt-1 truncate">{caption}</figcaption>
    </figure>
  );
};

const pill = (tone: 'ok' | 'warn' | 'info') =>
  `inline-flex items-center text-[11px] font-bold rounded-full px-2 py-0.5 border whitespace-nowrap shrink-0 ${
    tone === 'ok' ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : tone === 'warn' ? 'text-amber-800 bg-amber-50 border-amber-200' : 'text-slate-600 bg-slate-50 border-slate-200'
  }`;

/**
 * One logo slot: where it is used, previews on a light page header and a dark cover strip in the design's
 * colours, a clear missing state (what is shown instead), a brightness warning, and URL / Upload / Replace / Remove.
 * `value` empty = not set here; `inherited` is used instead (for example the company profile's logo in a report).
 */
export const LogoField: React.FC<{
  id: string;
  kind: LogoKind;
  value: string;
  onChange: (url: string) => void;
  /** Used when `value` is empty (e.g. the company profile's logo), with a short label for it. */
  inherited?: { url?: string; label: string };
  /** Effective logos of the whole set (to show what the report draws instead of a missing logo). */
  context: LogoContext;
  colors: LogoSwatchColors;
}> = ({ id, kind, value, onChange, inherited, context, colors }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { label, hint } = LOGO_LABELS[kind];
  const isData = value.startsWith('data:');
  const own = safeLogoUrl(value);
  const inh = safeLogoUrl(inherited?.url);
  const shown = own || inh;
  const invalid = !!value.trim() && !own;
  const hintId = `${id}-hint`;
  const tone = useLogoTone(shown);
  const warning =
    kind === 'dark' && tone === 'dark'
      ? 'This logo looks dark, so it may be hard to see on dark covers. Use a white or light version here.'
      : kind === 'light' && tone === 'light'
        ? 'This logo looks light, so it may be hard to see on white pages. Use a dark version here, and put the light one under dark backgrounds.'
        : '';
  const ctx = { logoUrl: context.light, logoDarkUrl: context.dark, logoIconUrl: context.icon };
  const size = kind === 'icon' ? 'icon' : 'full';

  const swatch = (t: SurfaceTone) => {
    const used = USED_ON[kind].includes(t);
    const pickNow = logoOnSurface(ctx, t, size);
    const where = t === 'dark' ? 'Dark cover' : 'Light page header';
    if (shown) {
      const drawn = used || pickNow.src === shown;
      const l: SurfaceLogo = drawn && pickNow.src === shown ? pickNow : { src: shown, chip: false };
      return (
        <LogoSwatch key={t} tone={t} colors={colors} caption={drawn ? (l.chip ? `${where}, on a white chip` : where) : `${where} (not used here)`}>
          <SwatchLogo logo={l} icon={kind === 'icon'} faded={!drawn} />
        </LogoSwatch>
      );
    }
    if (!used) {
      return (
        <LogoSwatch key={t} tone={t} colors={colors} caption={`${where} (not used here)`}>
          <ImageIcon className="w-4 h-4 opacity-40" aria-hidden="true" />
        </LogoSwatch>
      );
    }
    return (
      <LogoSwatch key={t} tone={t} colors={colors} caption={`${where}, shown instead`}>
        {pickNow.src ? (
          <SwatchLogo logo={pickNow} icon={kind === 'icon' && !!safeLogoUrl(context.icon)} />
        ) : kind === 'icon' ? (
          <span className="text-[11px] opacity-60">No logo</span>
        ) : (
          <span className="text-xs font-extrabold truncate" style={{ fontFamily: '"Inter Tight", Inter, sans-serif' }}>
            {context.companyName?.trim() || 'Company name'}
          </span>
        )}
      </LogoSwatch>
    );
  };

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      onChange(await logoFileToDataUrl(file, kind === 'icon'));
    } catch (err: unknown) {
      setError((err as Error)?.message || 'Could not use that image.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="@container min-w-0 rounded-xl border border-slate-200 bg-white p-3" data-logo-field={id} data-logo-state={own ? 'set' : inh ? 'inherited' : 'missing'}>
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)] items-start">
        <div className="min-w-0 space-y-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <label htmlFor={id} className="text-xs font-bold text-slate-800">
                {label}
              </label>
              {own ? <span className={pill('ok')}>Set</span> : inh ? <span className={pill('info')}>{inherited?.label || 'Inherited'}</span> : <span className={pill('warn')}>Missing</span>}
            </div>
            <p id={hintId} className="text-[11px] text-slate-500 mt-0.5">
              {hint}
            </p>
            {!shown && <p className="text-[11px] text-amber-800 mt-1">{missingText(kind, context)}</p>}
          </div>
          <input
            id={id}
            className={inputCls}
            value={isData ? '' : value}
            onChange={e => onChange(e.target.value)}
            placeholder={isData ? 'Uploaded image in use' : inh ? 'Paste a URL to use another logo here' : 'https://... or upload'}
            aria-describedby={hintId}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} className={smallBtn}>
              <Upload className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              {busy ? 'Reading...' : own ? 'Replace' : 'Upload'}
            </button>
            {value && (
              <button type="button" onClick={() => onChange('')} className={smallBtn} aria-label={`Remove ${label.toLowerCase()}`}>
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                Remove
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" className="hidden" onChange={onFile} aria-label={`Upload ${label.toLowerCase()}`} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 min-w-0">{(['light', 'dark'] as SurfaceTone[]).map(swatch)}</div>
      </div>
      {warning && (
        <p className="mt-2 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5 flex items-start gap-1.5" data-testid="logo-tone-warning">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
          {warning}
        </p>
      )}
      {(error || invalid) && (
        <p className="mt-2 text-[11px] text-rose-700 flex items-center gap-1" role="alert">
          <AlertCircle className="w-3 h-3 shrink-0" aria-hidden="true" />
          {error || 'The logo URL must start with https:// or http://.'}
        </p>
      )}
    </div>
  );
};

/**
 * The three logo slots, each with where it is used, previews in the design's colours and its missing state.
 * `inherited` is what each slot uses when it is empty (for example the company profile's logos in a report).
 */
export const LogoSet: React.FC<{
  idBase: string;
  values: Record<LogoKind, string>;
  inherited?: Partial<Record<LogoKind, { url?: string; label: string }>>;
  /** Company name, shown where a report draws the name instead of a logo. */
  companyName?: string;
  colors: LogoSwatchColors;
  onChange: (kind: LogoKind, url: string) => void;
  className?: string;
}> = ({ idBase, values, inherited = {}, companyName, colors, onChange, className = 'grid grid-cols-1 gap-3' }) => {
  const eff = (k: LogoKind) => safeLogoUrl(values[k]) || safeLogoUrl(inherited[k]?.url);
  const context: LogoContext = { light: eff('light'), dark: eff('dark'), icon: eff('icon'), companyName };
  return (
    <div className={className}>
      {(['light', 'dark', 'icon'] as LogoKind[]).map(k => (
        <LogoField key={k} id={`${idBase}-${k}`} kind={k} value={values[k]} onChange={v => onChange(k, v)} inherited={inherited[k]} context={context} colors={colors} />
      ))}
    </div>
  );
};
export { LOGO_KEY };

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
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 shrink-0 w-12 text-center leading-tight">{inheritedLabel}</span>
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
  /** Theme the thumbnails are drawn in (default Mix: dark cover, light content). */
  theme?: ReportTheme;
}> = ({ designs, value, onChange, brandingFor, name, columnsClassName = 'grid-cols-2 sm:grid-cols-3', theme = 'mix' as ReportTheme }) => (
  <div role="radiogroup" aria-label={name} className={`grid gap-2 ${columnsClassName}`}>
    {designs.map(d => {
      const on = d.id === value;
      let thumb = '';
      try {
        thumb = svgDataUrl(designPreviewSvg(d, brandingFor(d), theme));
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
            {!d.builtIn && <span className="text-[10px] font-bold uppercase text-violet-700 bg-violet-50 rounded-full px-1.5 whitespace-nowrap shrink-0">Custom</span>}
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

/**
 * A small sample of a report cover and the first content page with the resolved design, branding and theme
 * (fonts, colours, logo variations). The cover is dark in the Mix and Dark themes, like the report.
 */
export const CoverPreview: React.FC<{
  design: ReportDesign;
  branding: ReportBranding;
  company: CompanyProfile;
  clientName?: string;
  title?: string;
  period?: string;
  theme?: ReportTheme;
}> = ({ design, branding, company, clientName = 'Client website', title = 'SEO Performance Report', period = 'Monthly report', theme = 'mix' as ReportTheme }) => {
  useReportFonts([branding.headingFont, branding.bodyFont]);
  const logos = { logoUrl: safeLogoUrl(branding.logoUrl) || safeLogoUrl(company.logoUrl), logoDarkUrl: branding.logoDarkUrl, logoIconUrl: branding.logoIconUrl };
  const pals = reportPalettes(design, branding);
  const coverTone = pageTone(theme, 'cover');
  const bodyTone = pageTone(theme, 'section');
  const c = pals[coverTone];
  const b = pals[bodyTone];
  const layout = design.coverLayout;
  const fullDark = layout === 'full-bleed' && coverTone === 'dark' && c.primaryDark;
  const coverBg = fullDark ? c.primary : c.bg;
  const radius = Math.min(16, Math.max(0, design.radius || 0));
  const heading: React.CSSProperties = { fontFamily: fontCss(branding.headingFont) };
  const contact = [company.website, company.email, company.phone].map(s => (s || '').trim()).filter(Boolean);
  const logoEl = (tone: SurfaceTone) => {
    const l = logoOnSurface(logos, tone);
    if (!l.src) return <span className="text-[11px] font-bold" style={{ ...heading, color: pals[tone].heading }}>{company.name || 'Company name'}</span>;
    const img = <img src={l.src} alt="" className={`${l.chip ? 'max-h-5 max-w-[100px]' : 'max-h-7 max-w-[120px]'} object-contain`} />;
    return l.chip ? <span className="inline-flex items-center bg-white rounded-md px-1.5 py-1 shadow-sm" data-logo-chip="">{img}</span> : img;
  };
  const centered = layout === 'centered';
  const split = layout === 'split';
  const headInk = fullDark ? c.onPrimary : c.heading;
  const subInk = fullDark ? c.onPrimary : c.muted;

  return (
    <div
      className="overflow-hidden border border-slate-200 shadow-xs text-left"
      style={{ background: b.bg, color: b.text, fontFamily: fontCss(branding.bodyFont), borderRadius: radius + 4 }}
      data-testid="cover-preview"
      data-theme={theme}
    >
      <div className={split ? 'grid grid-cols-[36%_1fr]' : ''} style={{ background: coverBg, color: c.text }} data-cover-tone={coverTone}>
        {split && (
          <div className="p-3 flex flex-col justify-between min-h-[150px]" style={{ background: c.primary, color: c.onPrimary }}>
            <div className="text-[9px] font-bold uppercase tracking-widest opacity-80">Period</div>
            <div className="text-[13px] font-bold leading-tight" style={heading}>
              {period}
            </div>
            <div className="text-[9px] opacity-80 break-words">{contact[0] || ''}</div>
          </div>
        )}
        <div className={`p-4 space-y-3 ${centered ? 'text-center' : ''}`}>
          <div className={`flex items-center gap-2 ${centered ? 'justify-center' : 'justify-between'}`}>
            {logoEl(coverTone)}
            {!centered && !split && (
              <span className="text-[9px] font-bold rounded-full px-2 py-0.5 whitespace-nowrap shrink-0" style={{ background: c.accent, color: c.onAccent }}>
                {period}
              </span>
            )}
          </div>
          <div className="pt-3">
            <div className="text-[9px] font-bold uppercase tracking-widest" style={{ color: fullDark ? c.onPrimary : c.accentInk }}>
              Monthly SEO report
            </div>
            <div className={`text-base font-bold leading-tight mt-1 ${design.headingStyle === 'caps' ? 'uppercase tracking-wide' : ''}`} style={{ ...heading, color: headInk }}>
              {title}
            </div>
            <div className="text-[11px] font-semibold mt-1" style={{ color: subInk }}>
              {clientName}
            </div>
          </div>
        </div>
        {layout === 'band' && <div className="h-3" style={{ background: c.primary }} />}
      </div>
      <div className="p-3 space-y-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[9px] font-bold" style={{ color: b.primaryInk }}>
            01
          </span>
          <span className="text-[12px] font-bold" style={{ ...heading, color: b.heading }}>
            Executive summary
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1.5">
          {['Sessions', 'Clicks', 'CTR'].map((k, i) => (
            <div
              key={k}
              className="p-1.5"
              style={{
                background: design.cardStyle === 'filled' ? (i === 0 ? b.accent : b.primary) : design.cardStyle === 'flat' ? b.surface2 : b.surface,
                color: design.cardStyle === 'filled' ? (i === 0 ? b.onAccent : b.onPrimary) : b.text,
                border: design.cardStyle === 'outline' ? `1px solid ${b.border}` : 'none',
                boxShadow: design.cardStyle === 'shadow' ? '0 1px 4px rgba(15,23,42,0.15)' : 'none',
                borderRadius: radius
              }}
            >
              <div className="text-[8px] uppercase tracking-wider opacity-80 truncate">{k}</div>
              <div className="text-[12px] font-bold" style={heading}>
                {['12.4k', '3,210', '2.8%'][i]}
              </div>
            </div>
          ))}
        </div>
        <div className={`text-[9px] pt-2 border-t ${centered ? '' : 'flex justify-between gap-2'}`} style={{ borderColor: b.border, color: b.muted }}>
          <span className="truncate block">Prepared by {[company.preparedBy, company.name].filter(Boolean).join(', ') || 'n/a'}</span>
          {!centered && <span className="whitespace-nowrap shrink-0">{design.name}</span>}
        </div>
      </div>
    </div>
  );
};
