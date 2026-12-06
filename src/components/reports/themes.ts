import { CompanyProfile, ReportBranding, ReportDesign, ReportFont } from '../../types';
import { safeLogoUrl } from './reportShared';

/* ------------------------------------------------------------------ */
/* Fonts                                                               */
/* ------------------------------------------------------------------ */
const SANS = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const SERIF = 'Georgia, Cambria, "Times New Roman", Times, serif';

/** Fonts offered for reports. `google` is the Google Fonts css2 family query; 'system' needs no download. */
export const REPORT_FONTS: Record<ReportFont, { label: string; css: string; google?: string }> = {
  inter: { label: 'Inter', css: `"Inter", ${SANS}`, google: 'Inter:wght@400;500;600;700;800' },
  'inter-tight': { label: 'Inter Tight', css: `"Inter Tight", "Inter", ${SANS}`, google: 'Inter+Tight:wght@400;500;600;700;800' },
  poppins: { label: 'Poppins', css: `"Poppins", ${SANS}`, google: 'Poppins:wght@400;500;600;700;800' },
  montserrat: { label: 'Montserrat', css: `"Montserrat", ${SANS}`, google: 'Montserrat:wght@400;500;600;700;800' },
  roboto: { label: 'Roboto', css: `"Roboto", ${SANS}`, google: 'Roboto:wght@400;500;700;900' },
  lato: { label: 'Lato', css: `"Lato", ${SANS}`, google: 'Lato:wght@400;700;900' },
  'open-sans': { label: 'Open Sans', css: `"Open Sans", ${SANS}`, google: 'Open+Sans:wght@400;600;700;800' },
  merriweather: { label: 'Merriweather (serif)', css: `"Merriweather", ${SERIF}`, google: 'Merriweather:wght@400;700;900' },
  playfair: { label: 'Playfair Display (serif)', css: `"Playfair Display", ${SERIF}`, google: 'Playfair+Display:wght@500;600;700;800' },
  'source-serif': { label: 'Source Serif (serif)', css: `"Source Serif 4", ${SERIF}`, google: 'Source+Serif+4:wght@400;600;700' },
  system: { label: 'System default', css: SANS }
};
const isFont = (f: unknown): f is ReportFont => typeof f === 'string' && Object.prototype.hasOwnProperty.call(REPORT_FONTS, f);

/** Google Fonts stylesheet URL for the heading and body fonts, or null when both are system fonts. */
export const fontLinkHref = (branding: ReportBranding): string | null => {
  const fams = [...new Set([branding.headingFont, branding.bodyFont])]
    .map(f => (isFont(f) ? REPORT_FONTS[f].google : undefined))
    .filter((g): g is string => !!g);
  return fams.length ? `https://fonts.googleapis.com/css2?${fams.map(f => `family=${f}`).join('&')}&display=swap` : null;
};

/* ------------------------------------------------------------------ */
/* Colour helpers                                                      */
/* ------------------------------------------------------------------ */
const HEX = /^#[0-9a-f]{6}$/i;
export const isHex = (c: unknown): c is string => typeof c === 'string' && HEX.test(c.trim());
const rgbOf = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** Mix colour `a` towards `b` by `t` (0 = a, 1 = b). */
export const mixHex = (a: string, b: string, t: number) => {
  const x = rgbOf(a);
  const y = rgbOf(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * t));
};
export const luminance = (hex: string) => {
  const [r, g, b] = rgbOf(hex).map(v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
/** True when white text reads better than near-black text on this colour. */
export const isDarkHex = (hex: string) => contrast(hex, '#ffffff') >= contrast(hex, '#0b0b0f');
/** Text colour for a filled background. */
export const readableOn = (bg: string) => (isDarkHex(bg) ? '#ffffff' : '#0b0b0f');
/** `color` adjusted (towards white on dark backgrounds, black on light) until it reaches `min` contrast on `bg`. */
export const inkOn = (color: string, bg: string, min = 4.5) => {
  const target = isDarkHex(bg) ? '#ffffff' : '#000000';
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const c = mixHex(color, target, t);
    if (contrast(c, bg) >= min) return c;
  }
  return target;
};

/* ------------------------------------------------------------------ */
/* Built-in designs                                                    */
/* ------------------------------------------------------------------ */
const BRAND = { primary: '#101ec5', accent: '#f5d708', ink: '#0b0b0f' };

export const BUILT_IN_DESIGNS: ReportDesign[] = [
  {
    id: 'classic',
    name: 'Classic',
    description: 'Clean and familiar: a colour band across the cover, outlined cards and numbered sections.',
    defaults: { headingFont: 'inter-tight', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#f5f6fa', textColor: BRAND.ink },
    coverLayout: 'band',
    cardStyle: 'outline',
    tableStyle: 'lines',
    headingStyle: 'numbered',
    radius: 10,
    density: 'comfortable',
    builtIn: true
  },
  {
    id: 'modern',
    name: 'Modern',
    description: 'Big type, a split cover with a colour panel, soft shadows and zebra tables.',
    defaults: { headingFont: 'poppins', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#f2f4f9', textColor: '#101114' },
    coverLayout: 'split',
    cardStyle: 'shadow',
    tableStyle: 'zebra',
    headingStyle: 'bar',
    radius: 16,
    density: 'spacious',
    builtIn: true
  },
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Lots of white space, thin lines and quiet colour. Lets the numbers speak.',
    defaults: { headingFont: 'inter-tight', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#fafafa', textColor: '#16171a' },
    coverLayout: 'minimal',
    cardStyle: 'flat',
    tableStyle: 'minimal',
    headingStyle: 'caps',
    radius: 2,
    density: 'spacious',
    builtIn: true
  },
  {
    id: 'bold',
    name: 'Bold',
    description: 'Strong colour blocks: a full-colour cover, filled metric cards and boxed tables.',
    defaults: { headingFont: 'montserrat', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#eef0fb', textColor: BRAND.ink },
    coverLayout: 'full-bleed',
    cardStyle: 'filled',
    tableStyle: 'boxed',
    headingStyle: 'bar',
    radius: 12,
    density: 'comfortable',
    builtIn: true
  },
  {
    id: 'executive-dark',
    name: 'Executive dark',
    description: 'Dark background with light text and bright highlights, for a premium look on screen and in print.',
    defaults: { headingFont: 'inter-tight', bodyFont: 'inter', primaryColor: '#5865ff', accentColor: BRAND.accent, backgroundColor: '#0c0e1a', surfaceColor: '#161a2e', textColor: '#e9ebf5' },
    coverLayout: 'full-bleed',
    cardStyle: 'outline',
    tableStyle: 'zebra',
    headingStyle: 'underline',
    radius: 12,
    density: 'comfortable',
    dark: true,
    builtIn: true
  },
  {
    id: 'editorial',
    name: 'Editorial',
    description: 'Magazine style: a centred cover, serif headlines and elegant underlined sections.',
    defaults: { headingFont: 'playfair', bodyFont: 'lato', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#fffdf8', surfaceColor: '#f6f2e9', textColor: '#1b1a17' },
    coverLayout: 'centered',
    cardStyle: 'flat',
    tableStyle: 'lines',
    headingStyle: 'underline',
    radius: 6,
    density: 'comfortable',
    builtIn: true
  }
];

/** Design by id from the built-in list plus any custom (e.g. AI-generated) designs; unknown ids give 'classic'. */
export const resolveDesign = (id?: string, custom?: ReportDesign[]): ReportDesign => {
  const all = [...(custom || []), ...BUILT_IN_DESIGNS];
  return all.find(d => d && d.id === id) || BUILT_IN_DESIGNS[0];
};

/* ------------------------------------------------------------------ */
/* Branding                                                            */
/* ------------------------------------------------------------------ */
const COLOR_KEYS = ['primaryColor', 'accentColor', 'backgroundColor', 'surfaceColor', 'textColor'] as const;

/**
 * Effective branding for a report. Precedence (later wins):
 * design defaults < company.brandColor (legacy, as primary) < company.branding < per-report override.
 * Logos: override > company.branding > company.logoUrl; the dark and icon variants fall back to the main logo.
 * Invalid colours, unknown fonts and unsafe logo URLs are ignored.
 */
export const resolveBranding = (design: ReportDesign, company: CompanyProfile, override?: Partial<ReportBranding>): ReportBranding => {
  const d = design.defaults;
  const out: ReportBranding = {
    headingFont: isFont(d.headingFont) ? d.headingFont : 'inter-tight',
    bodyFont: isFont(d.bodyFont) ? d.bodyFont : 'inter',
    primaryColor: isHex(d.primaryColor) ? d.primaryColor : BRAND.primary,
    accentColor: isHex(d.accentColor) ? d.accentColor : BRAND.accent,
    backgroundColor: isHex(d.backgroundColor) ? d.backgroundColor : '#ffffff',
    surfaceColor: isHex(d.surfaceColor) ? d.surfaceColor : '#f5f6fa',
    textColor: isHex(d.textColor) ? d.textColor : BRAND.ink,
    logoUrl: ''
  };
  if (isHex(company?.brandColor)) out.primaryColor = company.brandColor.trim();
  for (const layer of [company?.branding, override]) {
    if (!layer || typeof layer !== 'object') continue;
    if (isFont(layer.headingFont)) out.headingFont = layer.headingFont;
    if (isFont(layer.bodyFont)) out.bodyFont = layer.bodyFont;
    for (const k of COLOR_KEYS) if (isHex(layer[k])) out[k] = (layer[k] as string).trim();
  }
  const logo = (...c: (string | undefined)[]) => c.map(u => safeLogoUrl(u)).find(Boolean) || '';
  out.logoUrl = logo(override?.logoUrl, company?.branding?.logoUrl, company?.logoUrl);
  out.logoDarkUrl = logo(override?.logoDarkUrl, company?.branding?.logoDarkUrl) || out.logoUrl;
  out.logoIconUrl = logo(override?.logoIconUrl, company?.branding?.logoIconUrl) || out.logoUrl;
  return out;
};

/* ------------------------------------------------------------------ */
/* Palette derived from design + branding                              */
/* ------------------------------------------------------------------ */
export interface ReportPalette {
  dark: boolean;
  bg: string;
  surface: string;
  text: string;
  heading: string;
  muted: string;
  faint: string;
  border: string;
  hair: string;
  primary: string;
  onPrimary: string;
  primaryDark: boolean;
  /** primary adjusted for text / lines on the page background */
  primaryInk: string;
  primarySoft: string;
  accent: string;
  onAccent: string;
  accentInk: string;
  accentSoft: string;
  good: string;
  bad: string;
  flat: string;
  goodSoft: string;
  badSoft: string;
  warnBg: string;
  warnBorder: string;
  warnText: string;
  /** screen background behind the paper cards */
  backdrop: string;
}

export const reportPalette = (design: ReportDesign, b: ReportBranding): ReportPalette => {
  const bg = isHex(b.backgroundColor) ? b.backgroundColor : '#ffffff';
  const text = isHex(b.textColor) ? b.textColor : BRAND.ink;
  const primary = isHex(b.primaryColor) ? b.primaryColor : BRAND.primary;
  const accent = isHex(b.accentColor) ? b.accentColor : BRAND.accent;
  const dark = isDarkHex(bg);
  // keep surfaces visibly different from the page but on the same side of light / dark
  const surface0 = isHex(b.surfaceColor) ? b.surfaceColor : mixHex(bg, text, 0.04);
  const surface = isDarkHex(surface0) === dark ? surface0 : mixHex(bg, text, 0.05);
  const good = dark ? '#34d399' : '#047857';
  const bad = dark ? '#fb7185' : '#be123c';
  return {
    dark,
    bg,
    surface,
    text: contrast(text, bg) >= 4.5 ? text : readableOn(bg),
    heading: contrast(text, bg) >= 4.5 ? (dark ? mixHex(text, '#ffffff', 0.5) : mixHex(text, '#000000', 0.3)) : readableOn(bg),
    muted: inkOn(mixHex(text, bg, 0.4), bg, 4.6),
    faint: mixHex(text, bg, 0.62),
    border: mixHex(text, bg, dark ? 0.8 : 0.86),
    hair: mixHex(text, bg, dark ? 0.88 : 0.93),
    primary,
    onPrimary: readableOn(primary),
    primaryDark: isDarkHex(primary),
    primaryInk: inkOn(primary, bg, 4.5),
    primarySoft: mixHex(primary, bg, dark ? 0.8 : 0.91),
    accent,
    onAccent: readableOn(accent),
    accentInk: inkOn(accent, bg, 3),
    accentSoft: mixHex(accent, bg, dark ? 0.8 : 0.8),
    good,
    bad,
    flat: mixHex(text, bg, 0.45),
    goodSoft: mixHex(good, bg, dark ? 0.82 : 0.9),
    badSoft: mixHex(bad, bg, dark ? 0.82 : 0.9),
    warnBg: dark ? mixHex('#f59e0b', bg, 0.85) : '#fffbeb',
    warnBorder: dark ? mixHex('#f59e0b', bg, 0.6) : '#fde68a',
    warnText: dark ? '#fcd34d' : '#92400e',
    backdrop: dark ? mixHex(bg, '#000000', 0.35) : mixHex(bg, design.id === 'editorial' ? '#8a7a5a' : '#5a6a8a', 0.1)
  };
};

/* ------------------------------------------------------------------ */
/* Logo variants                                                       */
/* ------------------------------------------------------------------ */
export type SurfaceTone = 'light' | 'dark';
/** Whether a background colour is light or dark (decides which logo variant sits on it). */
export const surfaceTone = (hex: string): SurfaceTone => (isDarkHex(hex) ? 'dark' : 'light');

/**
 * Logo to draw on a light or dark background.
 * - full, light: logoUrl only (a logo made for dark backgrounds is usually white and would vanish), '' = show the company name;
 * - full, dark: logoDarkUrl, else logoUrl;
 * - icon (small page headers): logoIconUrl, else the full logo for that background. On dark backgrounds a
 *   dedicated icon is used only when it differs from the light logo; otherwise the dark logo is used.
 * Unsafe URLs are ignored, so raw (unresolved) branding can be passed for previews.
 */
export const logoForBackground = (b: Partial<Pick<ReportBranding, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'>>, bg: SurfaceTone, size: 'full' | 'icon' = 'full'): string => {
  const light = safeLogoUrl(b.logoUrl);
  const dark = safeLogoUrl(b.logoDarkUrl) || light;
  const icon = safeLogoUrl(b.logoIconUrl);
  if (size === 'icon') return bg === 'dark' ? (icon && icon !== light ? icon : dark) : icon || light;
  return bg === 'dark' ? dark : light;
};

/** Colour behind the cover logo for a cover layout (kept in step with the cover CSS in reportHtml). */
export const coverLogoSurface = (layout: ReportDesign['coverLayout'], p: ReportPalette): string => {
  switch (layout) {
    case 'band':
    case 'split':
      return p.primary;
    case 'full-bleed':
      return p.dark ? coverDarkStart(p) : p.primary;
    case 'centered':
      return mixHex(p.primarySoft, p.bg, 0.5);
    default:
      return p.bg;
  }
};
/** Top-left colour of the full-bleed cover gradient on dark designs. */
export const coverDarkStart = (p: ReportPalette) => mixHex(p.primary, p.bg, 0.45);

/* ------------------------------------------------------------------ */
/* Picker thumbnail                                                    */
/* ------------------------------------------------------------------ */
/** A small (160 x 110) SVG suggesting the cover and the cards of a design, for design pickers. */
export const designPreviewSvg = (design: ReportDesign, branding: ReportBranding): string => {
  const p = reportPalette(design, branding);
  const r = Math.min(design.radius, 8) / 2;
  const fontH = (isFont(branding.headingFont) ? REPORT_FONTS[branding.headingFont] : REPORT_FONTS.inter).css.replace(/"/g, "'");
  const line = (x: number, y: number, w: number, c: string, h = 3) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${c}"/>`;
  const title = (x: number, y: number, c: string, anchor = 'start', size = 11) =>
    `<text x="${x}" y="${y}" font-family="${fontH}" font-size="${size}" font-weight="700" fill="${c}" text-anchor="${anchor}">Aa</text>`;
  let cover = '';
  switch (design.coverLayout) {
    case 'band':
      cover = `<rect x="0" y="0" width="160" height="40" fill="${p.primary}"/><rect x="0" y="40" width="160" height="3" fill="${p.accent}"/>${title(10, 30, p.onPrimary)}${line(10, 10, 22, p.onPrimary)}${line(118, 9, 32, p.onPrimary, 5)}${line(10, 50, 60, p.heading)}${line(10, 57, 38, p.muted)}`;
      break;
    case 'split':
      cover = `<rect x="0" y="0" width="58" height="64" fill="${p.primary}"/><rect x="10" y="44" width="16" height="4" fill="${p.accent}"/>${line(10, 10, 20, p.onPrimary)}${title(68, 30, p.heading, 'start', 13)}${line(68, 38, 70, p.muted)}${line(68, 45, 48, p.muted)}`;
      break;
    case 'full-bleed':
      cover = `<rect x="0" y="0" width="160" height="64" fill="${p.primary}"/><circle cx="148" cy="58" r="26" fill="${p.accent}"/><circle cx="148" cy="58" r="38" fill="none" stroke="${p.onPrimary}" stroke-opacity=".25"/>${line(10, 10, 22, p.onPrimary)}${title(10, 40, p.onPrimary, 'start', 15)}${line(10, 48, 54, p.onPrimary)}`;
      break;
    case 'minimal':
      cover = `<rect x="10" y="10" width="140" height="0.8" fill="${p.border}"/><rect x="10" y="16" width="6" height="6" fill="${p.accent}"/>${title(10, 42, p.heading, 'start', 15)}${line(10, 49, 50, p.muted, 2)}<rect x="10" y="58" width="140" height="0.8" fill="${p.border}"/>`;
      break;
    case 'centered':
    default:
      cover = `${line(68, 9, 24, p.primaryInk)}${title(80, 36, p.heading, 'middle', 15)}<rect x="62" y="42" width="36" height="1" fill="${p.primaryInk}"/><rect x="78" y="40" width="4" height="4" transform="rotate(45 80 42)" fill="${p.accent}"/>${line(52, 50, 56, p.muted, 2)}`;
  }
  const head = (() => {
    const y = 72;
    switch (design.headingStyle) {
      case 'bar':
        return `<rect x="10" y="${y}" width="3" height="8" fill="${p.primary}"/>${line(17, y + 2.5, 44, p.heading)}`;
      case 'numbered':
        return `<rect x="10" y="${y}" width="9" height="9" rx="2" fill="${p.primary}"/>${line(23, y + 3, 44, p.heading)}`;
      case 'underline':
        return `${line(10, y + 1, 48, p.heading)}<rect x="10" y="${y + 7}" width="140" height="1" fill="${p.primaryInk}"/>`;
      case 'caps':
        return `${line(10, y + 2, 36, p.muted, 2)}<rect x="10" y="${y + 7}" width="140" height="0.6" fill="${p.border}"/>`;
      default:
        return line(10, y + 2, 50, p.heading);
    }
  })();
  const cards = [0, 1, 2]
    .map(i => {
      const x = 10 + i * 48;
      const y = 86;
      const w = 44;
      const h = 17;
      const filled = design.cardStyle === 'filled';
      const fill = filled ? (i === 0 ? p.accent : p.primary) : design.cardStyle === 'flat' ? p.surface : p.bg;
      const stroke = design.cardStyle === 'outline' ? `stroke="${p.border}" stroke-width="0.8"` : '';
      const shadow = design.cardStyle === 'shadow' ? `<rect x="${x + 0.5}" y="${y + 1.5}" width="${w}" height="${h}" rx="${r}" fill="${p.text}" fill-opacity=".08"/>` : '';
      const ink = filled ? (i === 0 ? p.onAccent : p.onPrimary) : p.heading;
      return `${shadow}<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${stroke}/>${line(x + 5, y + 4, 16, filled ? ink : p.muted, 2)}${line(x + 5, y + 10, 24, ink, 3.5)}`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 110" width="160" height="110" role="img" aria-label="${design.name.replace(/[<>&"']/g, '')} design preview"><rect width="160" height="110" fill="${p.bg}"/>${cover}${head}${cards}<rect x="0.5" y="0.5" width="159" height="109" fill="none" stroke="${p.border}"/></svg>`;
};
