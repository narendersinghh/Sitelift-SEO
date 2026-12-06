import { CompanyProfile, ReportBranding, ReportDesign, ReportFont, ReportLogoSize, ReportLook, ReportTheme } from '../../types';
import { safeLogoUrl } from './reportShared';
import { normalizeReportLook } from '../../services/reportGenerator';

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
const COLOR_KEYS = ['primaryColor', 'accentColor', 'backgroundColor', 'surfaceColor', 'textColor'] as const;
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
export const inkOn = (color: string, bg: string, min = 4.5) => inkOnAll(color, [bg], min);
/** `color` adjusted until it reaches `min` contrast on every background in `bgs` (all on the same light / dark side). */
export const inkOnAll = (color: string, bgs: string[], min = 4.5) => {
  const target = isDarkHex(bgs[0]) ? '#ffffff' : '#000000';
  for (let t = 0; t <= 1.0001; t += 0.04) {
    const c = mixHex(color, target, Math.min(1, t));
    if (bgs.every(b => contrast(c, b) >= min)) return c;
  }
  return target;
};

/* ------------------------------------------------------------------ */
/* Built-in designs                                                    */
/* ------------------------------------------------------------------ */
const BRAND = { primary: '#101ec5', accent: '#f5d708', ink: '#0b0b0f' };

/**
 * Built-in designs. The ids are kept from earlier versions (saved reports and custom designs refer to them);
 * 'classic' is shown as "Corporate". The theme (mix, light, dark) is chosen separately (ReportLook).
 */
export const BUILT_IN_DESIGNS: ReportDesign[] = [
  {
    id: 'classic',
    name: 'Corporate',
    description: 'Consulting-deck style: a cover with a brand band, numbered section titles, outlined cards and hairline tables.',
    defaults: { headingFont: 'inter-tight', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#f4f6fa', textColor: '#151821' },
    coverLayout: 'band',
    cardStyle: 'outline',
    tableStyle: 'lines',
    headingStyle: 'numbered',
    radius: 8,
    density: 'comfortable',
    builtIn: true
  },
  {
    id: 'modern',
    name: 'Modern',
    description: 'Dashboard style: a split cover with a brand panel, soft rounded cards, pill labels and zebra tables.',
    defaults: { headingFont: 'poppins', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#f3f5fb', textColor: '#14161f' },
    coverLayout: 'split',
    cardStyle: 'shadow',
    tableStyle: 'zebra',
    headingStyle: 'bar',
    radius: 16,
    density: 'comfortable',
    builtIn: true
  },
  {
    id: 'bold',
    name: 'Bold',
    description: 'Brand colour first: a full-colour cover, filled metric cards and tables with a colour header row.',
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
    id: 'editorial',
    name: 'Editorial',
    description: 'Magazine style: a centred cover, serif headlines, warm paper and fine rules.',
    defaults: { headingFont: 'playfair', bodyFont: 'lato', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#fffdf8', surfaceColor: '#f6f2e9', textColor: '#1b1a17' },
    coverLayout: 'centered',
    cardStyle: 'flat',
    tableStyle: 'lines',
    headingStyle: 'underline',
    radius: 4,
    density: 'comfortable',
    builtIn: true
  },
  {
    id: 'minimal',
    name: 'Minimal',
    description: 'Swiss style: generous white space, small capitals, thin lines and quiet colour. Lets the numbers speak.',
    defaults: { headingFont: 'inter-tight', bodyFont: 'inter', primaryColor: BRAND.primary, accentColor: BRAND.accent, backgroundColor: '#ffffff', surfaceColor: '#f7f7f8', textColor: '#16171a' },
    coverLayout: 'minimal',
    cardStyle: 'flat',
    tableStyle: 'minimal',
    headingStyle: 'caps',
    radius: 0,
    density: 'spacious',
    builtIn: true
  }
];

/** Built-in designs that were removed, and the design that now draws them (their old look comes back with the Dark theme). */
export const LEGACY_DESIGN_IDS: Record<string, { id: string; theme: ReportTheme }> = {
  'executive-dark': { id: 'classic', theme: 'dark' }
};
const builtInById = (id?: string) => BUILT_IN_DESIGNS.find(d => d.id === id) || (id && LEGACY_DESIGN_IDS[id] ? BUILT_IN_DESIGNS.find(d => d.id === LEGACY_DESIGN_IDS[id].id) : undefined);

/** Dark page colour of each built-in design (from the brand colour), used by the Mix and Dark themes. */
const DARK_BASE: Record<string, (primary: string) => string> = {
  classic: p => mixHex(p, '#070b18', 0.88),
  modern: p => mixHex(p, '#0c0e16', 0.9),
  bold: p => (isDarkHex(p) && luminance(p) < 0.08 ? mixHex(p, '#04050b', 0.7) : mixHex(p, '#06070d', 0.86)),
  editorial: () => '#1b1915',
  minimal: () => '#111214'
};

const LAYOUTS: ReportDesign['coverLayout'][] = ['band', 'split', 'full-bleed', 'minimal', 'centered'];
const CARDS: ReportDesign['cardStyle'][] = ['outline', 'shadow', 'filled', 'flat'];
const TABLES: ReportDesign['tableStyle'][] = ['lines', 'zebra', 'boxed', 'minimal'];
const HEADINGS: ReportDesign['headingStyle'][] = ['plain', 'underline', 'bar', 'numbered', 'caps'];
const DENSITIES: ReportDesign['density'][] = ['compact', 'comfortable', 'spacious'];
const pick = <T,>(v: unknown, list: T[], fb: T): T => (list.includes(v as T) ? (v as T) : fb);

/**
 * The built-in design closest to a custom one: the design it was based on (removed designs map to their
 * replacement), else the first built-in with the same cover layout, else Corporate ('classic').
 */
export const closestBuiltInDesign = (d?: Partial<ReportDesign> | null): ReportDesign => {
  if (!d || typeof d !== 'object') return BUILT_IN_DESIGNS[0];
  const based = builtInById(typeof d.basedOn === 'string' ? d.basedOn : undefined) || (typeof d.id === 'string' && LEGACY_DESIGN_IDS[d.id] ? builtInById(d.id) : undefined);
  if (based) return based;
  return BUILT_IN_DESIGNS.find(b => b.coverLayout === d.coverLayout) || BUILT_IN_DESIGNS[0];
};

/** A custom design with every field valid (missing or unknown values come from the closest built-in design). */
export const sanitizeDesign = (raw: unknown): ReportDesign | null => {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<ReportDesign>;
  if (typeof d.id !== 'string' || !d.id.trim()) return null;
  const base = closestBuiltInDesign(d);
  const def = (d.defaults && typeof d.defaults === 'object' ? d.defaults : {}) as Partial<ReportDesign['defaults']>;
  const defaults = { ...base.defaults };
  if (isFont(def.headingFont)) defaults.headingFont = def.headingFont;
  if (isFont(def.bodyFont)) defaults.bodyFont = def.bodyFont;
  for (const k of COLOR_KEYS) if (isHex(def[k])) defaults[k] = (def[k] as string).trim();
  const radius = Number(d.radius);
  const look = d.look && typeof d.look === 'object' ? normalizeReportLook(d.look) : null;
  return {
    id: d.id,
    name: typeof d.name === 'string' && d.name.trim() ? d.name.trim().slice(0, 60) : 'Custom design',
    description: typeof d.description === 'string' ? d.description : '',
    defaults,
    coverLayout: pick(d.coverLayout, LAYOUTS, base.coverLayout),
    cardStyle: pick(d.cardStyle, CARDS, base.cardStyle),
    tableStyle: pick(d.tableStyle, TABLES, base.tableStyle),
    headingStyle: pick(d.headingStyle, HEADINGS, base.headingStyle),
    radius: Number.isFinite(radius) ? Math.max(0, Math.min(28, Math.round(radius))) : base.radius,
    density: pick(d.density, DENSITIES, base.density),
    ...(isDarkHex(defaults.backgroundColor) ? { dark: true } : {}),
    basedOn: base.id,
    ...(typeof d.createdAt === 'string' && d.createdAt ? { createdAt: d.createdAt } : {}),
    ...(look && Object.keys(look).length ? { look } : {}),
    builtIn: false
  };
};

/** Saved custom designs, checked and completed, oldest first (built-in and removed built-in ids are left out). */
export const customDesignList = (list: unknown): ReportDesign[] =>
  (Array.isArray(list) ? list : [])
    .map(sanitizeDesign)
    .filter((d): d is ReportDesign => !!d && !builtInById(d.id))
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (a.d.createdAt || '').localeCompare(b.d.createdAt || '') || a.i - b.i)
    .map(x => x.d);

/**
 * Design by id from the built-in list plus any custom designs. Removed built-in ids ('executive-dark') draw
 * with their replacement; a custom design that was deleted is drawn from `saved` (the copy kept in the report
 * config) when its id matches, else with the closest built-in design; unknown ids give Corporate ('classic').
 * Never throws.
 */
export const resolveDesign = (id?: string, custom?: ReportDesign[], saved?: ReportDesign | null): ReportDesign => {
  const builtIn = builtInById(id);
  if (builtIn) return builtIn;
  const own = Array.isArray(custom) ? custom.find(d => d && d.id === id) : undefined;
  const clean = sanitizeDesign(own) || (saved && saved.id === id ? sanitizeDesign(saved) : null);
  if (clean) return clean;
  return saved && saved.id === id ? closestBuiltInDesign(saved) : BUILT_IN_DESIGNS[0];
};

/** New id for a custom design. */
export const newDesignId = () => `custom-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * A custom design from a design and the branding shown with it (fonts and colours; logos are not part of a design),
 * plus the look (theme, header / footer, logo and text size) when given.
 * `basedOn` keeps the closest built-in design, used if the custom design is ever deleted.
 */
export const designFrom = (design: ReportDesign, branding: ReportBranding, name: string, id = newDesignId(), look?: ReportLook | null): ReportDesign => {
  const base = design.builtIn ? design : closestBuiltInDesign(design);
  const defaults = { ...design.defaults, headingFont: branding.headingFont, bodyFont: branding.bodyFont };
  for (const k of COLOR_KEYS) if (isHex(branding[k])) defaults[k] = branding[k];
  const l = look ? normalizeReportLook(look) : null;
  return {
    id,
    name: name.trim().slice(0, 60) || 'Custom design',
    description: `Custom design based on ${base.name}.`,
    defaults,
    coverLayout: design.coverLayout,
    cardStyle: design.cardStyle,
    tableStyle: design.tableStyle,
    headingStyle: design.headingStyle,
    radius: design.radius,
    density: design.density,
    ...(isDarkHex(defaults.backgroundColor) ? { dark: true } : {}),
    basedOn: base.id,
    createdAt: new Date().toISOString(),
    ...(l && Object.keys(l).length ? { look: l } : {}),
    builtIn: false
  };
};

/* ------------------------------------------------------------------ */
/* Look: theme, header / footer, logo size, text size                  */
/* ------------------------------------------------------------------ */
export const REPORT_THEMES: { id: ReportTheme; label: string; description: string }[] = [
  { id: 'mix', label: 'Mix', description: 'Cover, introduction, summary and closing pages dark; content pages light.' },
  { id: 'light', label: 'Light', description: 'Every page light. Easy on printers.' },
  { id: 'dark', label: 'Dark', description: 'Every page dark, for screens and presentations.' }
];
/** Logo heights in px: cover and closing page, and the running page header. */
export const LOGO_SIZES: Record<ReportLogoSize, { label: string; cover: number; header: number }> = {
  s: { label: 'S', cover: 28, header: 16 },
  m: { label: 'M', cover: 40, header: 20 },
  l: { label: 'L', cover: 56, header: 26 },
  xl: { label: 'XL', cover: 72, header: 32 }
};
export const FONT_SCALES = [90, 95, 100, 105, 110, 115, 120, 125];
export type ResolvedLook = Required<ReportLook>;
export const DEFAULT_LOOK: ResolvedLook = { theme: 'mix', showHeader: true, showFooter: true, logoSize: 'm', fontScale: 100 };

/**
 * Theme for a report saved before themes existed: what it looked like then. Dark when it used the removed
 * Executive dark design or its page colour is dark, light otherwise.
 */
export const legacyTheme = (requestedId: string | undefined, branding: Pick<ReportBranding, 'backgroundColor'>): ReportTheme => {
  const mapped = requestedId ? LEGACY_DESIGN_IDS[requestedId]?.theme : undefined;
  if (mapped) return mapped;
  return isHex(branding.backgroundColor) && isDarkHex(branding.backgroundColor) ? 'dark' : 'light';
};

/**
 * Effective look. Precedence (later wins): defaults < the custom design's saved look < the report's own look.
 * A report without a theme keeps its look from before themes (`legacy`).
 */
export const resolveLook = (reportLook: ReportLook | undefined, design: ReportDesign, legacy: ReportTheme): ResolvedLook => {
  const d = design.look ? normalizeReportLook(design.look) : {};
  const r = reportLook ? normalizeReportLook(reportLook) : {};
  return { ...DEFAULT_LOOK, theme: legacy, ...d, ...r };
};

/** Tone of every page kind for a theme. Mix: cover, introduction, summary (highlight) and closing pages dark. */
export type PageKind = 'cover' | 'overview' | 'section' | 'highlight' | 'end';
export const pageTone = (theme: ReportTheme, kind: PageKind): SurfaceTone => (theme === 'dark' ? 'dark' : theme === 'light' ? 'light' : kind === 'section' ? 'light' : 'dark');
/** Sections drawn as highlight pages (dark in the Mix theme). */
export const HIGHLIGHT_SECTIONS = ['summary'];

/* ------------------------------------------------------------------ */
/* Branding                                                            */
/* ------------------------------------------------------------------ */
/**
 * Effective branding for a report. Precedence (later wins):
 * design defaults < company.brandColor (legacy, as primary) < company.branding < per-report override.
 * Logos: override > company.branding > company.logoUrl. The dark and icon variants stay empty when they are not
 * set anywhere (they do not copy the main logo), so renderers can tell a real dark-background logo from a fallback.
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
  out.logoDarkUrl = logo(override?.logoDarkUrl, company?.branding?.logoDarkUrl);
  out.logoIconUrl = logo(override?.logoIconUrl, company?.branding?.logoIconUrl);
  return out;
};

/* ------------------------------------------------------------------ */
/* Palettes (one light, one dark) derived from design + branding       */
/* ------------------------------------------------------------------ */
export interface ReportPalette {
  dark: boolean;
  bg: string;
  surface: string;
  /** a second, stronger surface (table header rows, tracks) */
  surface2: string;
  text: string;
  heading: string;
  muted: string;
  faint: string;
  border: string;
  hair: string;
  primary: string;
  onPrimary: string;
  primaryDark: boolean;
  /** primary adjusted for text on the page and its surfaces (AA) */
  primaryInk: string;
  /** primary adjusted for lines, bars and chart marks on the page (3:1) */
  primaryFill: string;
  primarySoft: string;
  accent: string;
  onAccent: string;
  /** accent adjusted for lines and large marks on the page (3:1) */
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
  /** previous-period line in charts */
  chartPrev: string;
  /** screen background behind the paper pages */
  backdrop: string;
}

const tonePalette = (dark: boolean, bg: string, surface0: string | undefined, text0: string | undefined, primary: string, accent: string, backdropTint: string): ReportPalette => {
  const fallbackText = dark ? '#eceef5' : '#151821';
  const text = text0 && isHex(text0) && isDarkHex(text0) !== dark && contrast(text0, bg) >= 7 ? text0 : fallbackText;
  const surface = surface0 && isHex(surface0) && isDarkHex(surface0) === dark && surface0.toLowerCase() !== bg.toLowerCase() && contrast(surface0, bg) < 1.35 ? surface0 : mixHex(bg, text, dark ? 0.065 : 0.035);
  const surface2 = mixHex(bg, text, dark ? 0.12 : 0.07);
  const heading = dark ? mixHex(text, '#ffffff', 0.55) : mixHex(text, '#000000', 0.25);
  const primarySoft = mixHex(primary, bg, dark ? 0.78 : 0.9);
  const accentSoft = mixHex(accent, bg, dark ? 0.9 : 0.82);
  const goodBase = dark ? '#4ade80' : '#047857';
  const badBase = dark ? '#fb7185' : '#be123c';
  const goodSoft = mixHex(goodBase, bg, dark ? 0.84 : 0.9);
  const badSoft = mixHex(badBase, bg, dark ? 0.84 : 0.9);
  const warnBg = dark ? mixHex('#f59e0b', bg, 0.84) : '#fff8e6';
  return {
    dark,
    bg,
    surface,
    surface2,
    text: inkOnAll(text, [bg, surface, surface2], 7),
    heading: inkOnAll(heading, [bg, surface, surface2], 7),
    muted: inkOnAll(mixHex(text, bg, 0.36), [bg, surface, surface2, primarySoft], 4.6),
    faint: mixHex(text, bg, 0.62),
    border: mixHex(text, bg, dark ? 0.78 : 0.84),
    hair: mixHex(text, bg, dark ? 0.87 : 0.92),
    primary,
    onPrimary: readableOn(primary),
    primaryDark: isDarkHex(primary),
    primaryInk: inkOnAll(primary, [bg, surface, surface2, primarySoft], 4.6),
    primaryFill: inkOnAll(primary, [bg, surface], 3),
    primarySoft,
    accent,
    onAccent: readableOn(accent),
    accentInk: inkOnAll(accent, [bg], 3),
    accentSoft,
    good: inkOnAll(goodBase, [bg, surface, goodSoft], 4.6),
    bad: inkOnAll(badBase, [bg, surface, badSoft], 4.6),
    flat: inkOnAll(mixHex(text, bg, 0.4), [bg, surface], 4.6),
    goodSoft,
    badSoft,
    warnBg,
    warnBorder: dark ? mixHex('#f59e0b', bg, 0.55) : '#f6d78b',
    warnText: inkOnAll(dark ? '#fcd34d' : '#8a3c04', [warnBg, bg], 4.6),
    chartPrev: mixHex(text, bg, dark ? 0.5 : 0.55),
    backdrop: dark ? mixHex(bg, '#000000', 0.4) : mixHex(bg, backdropTint, 0.1)
  };
};

export interface ReportPalettes {
  light: ReportPalette;
  dark: ReportPalette;
}

/**
 * The light and the dark palette of a design with its branding. Light pages use the branding's page, card and
 * text colours when they are light (else white with near-black text); dark pages use them when they are dark
 * (else the design's dark colour, made from the brand colour). Text colours always reach WCAG AA on their pages.
 */
export const reportPalettes = (design: ReportDesign, b: ReportBranding): ReportPalettes => {
  const primary = isHex(b.primaryColor) ? b.primaryColor : BRAND.primary;
  const accent = isHex(b.accentColor) ? b.accentColor : BRAND.accent;
  const bg = isHex(b.backgroundColor) ? b.backgroundColor : '#ffffff';
  const bgDark = isDarkHex(bg);
  const base = design.builtIn ? design : closestBuiltInDesign(design);
  const darkBg = bgDark ? bg : (DARK_BASE[base.id] || DARK_BASE.classic)(primary);
  const lightBg = bgDark ? '#ffffff' : bg;
  const tint = base.id === 'editorial' ? '#8a7a5a' : '#5a6a8a';
  return {
    light: tonePalette(false, lightBg, bgDark ? undefined : b.surfaceColor, bgDark ? undefined : b.textColor, primary, accent, tint),
    dark: tonePalette(true, darkBg, bgDark ? b.surfaceColor : undefined, bgDark ? b.textColor : undefined, primary, accent, tint)
  };
};

/** The palette of the design's own page colour (light, or dark for a dark page colour). */
export const reportPalette = (design: ReportDesign, b: ReportBranding): ReportPalette => {
  const p = reportPalettes(design, b);
  return isHex(b.backgroundColor) && isDarkHex(b.backgroundColor) ? p.dark : p.light;
};

/* ------------------------------------------------------------------ */
/* Logo variants                                                       */
/* ------------------------------------------------------------------ */
export type SurfaceTone = 'light' | 'dark';
/** Whether a background colour is light or dark (decides which logo variant sits on it). */
export const surfaceTone = (hex: string): SurfaceTone => (isDarkHex(hex) ? 'dark' : 'light');

/** A logo picked for a surface. `chip`: draw it on a small white rounded chip (a light-background logo on a dark surface). */
export interface SurfaceLogo {
  src: string;
  chip: boolean;
}

/**
 * Logo to draw on a light or dark background.
 * - full, light: logoUrl only (a logo made for dark backgrounds is usually white and would vanish); '' = show the company name;
 * - full, dark: logoDarkUrl; without one, logoUrl on a white chip so a dark logo stays readable;
 * - icon (small page headers): logoIconUrl, else the full logo for that background. On dark backgrounds a
 *   dedicated icon is used only when it differs from the light logo; otherwise the dark logo (or the light one on a chip).
 * Unsafe URLs are ignored, so raw (unresolved) branding can be passed for previews.
 */
export const logoOnSurface = (b: Partial<Pick<ReportBranding, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'>>, bg: SurfaceTone, size: 'full' | 'icon' = 'full'): SurfaceLogo => {
  const light = safeLogoUrl(b.logoUrl);
  const dark = safeLogoUrl(b.logoDarkUrl);
  const icon = safeLogoUrl(b.logoIconUrl);
  if (bg === 'light') return { src: (size === 'icon' && icon) || light, chip: false };
  if (size === 'icon' && icon && icon !== light) return { src: icon, chip: false };
  if (dark) return { src: dark, chip: false };
  return { src: light, chip: !!light };
};
/** URL of the logo for a background (see logoOnSurface; whether it needs a chip is not reported). */
export const logoForBackground = (b: Partial<Pick<ReportBranding, 'logoUrl' | 'logoDarkUrl' | 'logoIconUrl'>>, bg: SurfaceTone, size: 'full' | 'icon' = 'full'): string =>
  logoOnSurface(b, bg, size).src;

/**
 * Colour behind the cover logo. The logo always sits on the cover's page colour: the dark palette's for the Mix
 * and Dark themes, the light one's for Light. (`layout` is kept for callers of the earlier API.)
 */
export const coverLogoSurface = (_layout: ReportDesign['coverLayout'], p: ReportPalette): string => p.bg;

/* ------------------------------------------------------------------ */
/* Picker thumbnail                                                    */
/* ------------------------------------------------------------------ */
/** A small (160 x 110) SVG suggesting the cover and a content page of a design in a theme, for design pickers. */
export const designPreviewSvg = (design: ReportDesign, branding: ReportBranding, theme: ReportTheme = 'mix'): string => {
  const pals = reportPalettes(design, branding);
  const cv = pageTone(theme, 'cover') === 'dark' ? pals.dark : pals.light;
  const pg = pageTone(theme, 'section') === 'dark' ? pals.dark : pals.light;
  const r = Math.min(design.radius, 8) / 2;
  const fontH = (isFont(branding.headingFont) ? REPORT_FONTS[branding.headingFont] : REPORT_FONTS.inter).css.replace(/"/g, "'");
  const line = (x: number, y: number, w: number, c: string, h = 3) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="${c}"/>`;
  const title = (x: number, y: number, c: string, anchor = 'start', size = 11) =>
    `<text x="${x}" y="${y}" font-family="${fontH}" font-size="${size}" font-weight="700" fill="${c}" text-anchor="${anchor}">Aa</text>`;
  const H = 62;
  let cover = `<rect x="0" y="0" width="160" height="${H}" fill="${cv.bg}"/>`;
  switch (design.coverLayout) {
    case 'band':
      cover += `${line(10, 9, 20, cv.heading)}<rect x="122" y="7" width="28" height="7" rx="3.5" fill="${cv.accent}"/>${title(10, 36, cv.heading, 'start', 14)}${line(10, 41, 44, cv.muted, 2)}<rect x="0" y="${H - 12}" width="160" height="12" fill="${cv.primary}"/>${line(10, H - 7.5, 26, cv.onPrimary, 2)}${line(44, H - 7.5, 26, cv.onPrimary, 2)}`;
      break;
    case 'split':
      cover += `<rect x="0" y="0" width="54" height="${H}" fill="${cv.primary}"/><rect x="9" y="${H - 14}" width="16" height="4" rx="2" fill="${cv.accent}"/>${line(9, 10, 26, cv.onPrimary, 5)}${line(64, 10, 20, cv.heading)}${title(64, 34, cv.heading, 'start', 13)}${line(64, 42, 70, cv.muted, 2)}${line(64, 48, 48, cv.muted, 2)}`;
      break;
    case 'full-bleed': {
      const bg = pageTone(theme, 'cover') === 'dark' && cv.primaryDark ? cv.primary : cv.bg;
      const ink = bg === cv.bg ? cv.heading : cv.onPrimary;
      cover += `<rect x="0" y="0" width="160" height="${H}" fill="${bg}"/><circle cx="146" cy="56" r="30" fill="${cv.accent}"/><circle cx="146" cy="56" r="42" fill="none" stroke="${ink}" stroke-opacity=".25"/>${line(10, 9, 22, ink)}${title(10, 38, ink, 'start', 16)}${line(10, 46, 54, ink, 2)}`;
      break;
    }
    case 'minimal':
      cover += `<rect x="10" y="12" width="140" height="0.8" fill="${cv.border}"/>${line(10, 6, 18, cv.heading, 2)}<rect x="10" y="20" width="6" height="6" fill="${cv.accent}"/>${title(10, 42, cv.heading, 'start', 16)}${line(10, 48, 50, cv.muted, 2)}<rect x="10" y="${H - 6}" width="140" height="0.8" fill="${cv.border}"/>`;
      break;
    case 'centered':
    default:
      cover += `${line(68, 9, 24, cv.primaryInk)}${title(80, 36, cv.heading, 'middle', 15)}<rect x="62" y="42" width="36" height="1" fill="${cv.primaryInk}"/><rect x="78" y="40" width="4" height="4" transform="rotate(45 80 42)" fill="${cv.accent}"/>${line(52, 50, 56, cv.muted, 2)}`;
  }
  const y = H + 7;
  const head = (() => {
    switch (design.headingStyle) {
      case 'bar':
        return `<rect x="10" y="${y}" width="3" height="9" fill="${pg.primaryFill}"/>${line(17, y + 3, 44, pg.heading)}`;
      case 'numbered':
        return `<rect x="10" y="${y}" width="10" height="10" rx="2" fill="${pg.primary}"/>${line(24, y + 3.5, 44, pg.heading)}`;
      case 'underline':
        return `${line(10, y + 2, 48, pg.heading)}<rect x="10" y="${y + 8}" width="140" height="0.8" fill="${pg.primaryInk}"/>`;
      case 'caps':
        return `${line(10, y + 2, 36, pg.muted, 2)}<rect x="10" y="${y + 8}" width="140" height="0.6" fill="${pg.border}"/>`;
      default:
        return line(10, y + 3, 50, pg.heading);
    }
  })();
  const cards = [0, 1, 2]
    .map(i => {
      const x = 10 + i * 48;
      const cy = y + 15;
      const w = 44;
      const h = 17;
      const filled = design.cardStyle === 'filled';
      const fill = filled ? (i === 0 ? pg.accent : pg.primary) : design.cardStyle === 'flat' ? pg.surface : pg.bg;
      const stroke = design.cardStyle === 'outline' ? `stroke="${pg.border}" stroke-width="0.8"` : '';
      const shadow = design.cardStyle === 'shadow' ? `<rect x="${x + 0.5}" y="${cy + 1.5}" width="${w}" height="${h}" rx="${r}" fill="#000" fill-opacity="${pg.dark ? '.35' : '.08'}"/>` : '';
      const ink = filled ? (i === 0 ? pg.onAccent : pg.onPrimary) : pg.heading;
      return `${shadow}<rect x="${x}" y="${cy}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${stroke}/>${line(x + 5, cy + 4, 16, filled ? ink : pg.muted, 2)}${line(x + 5, cy + 10, 24, ink, 3.5)}`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 110" width="160" height="110" role="img" aria-label="${design.name.replace(/[<>&"']/g, '')} design preview"><rect width="160" height="110" fill="${pg.bg}"/>${cover}${head}${cards}<rect x="0.5" y="0.5" width="159" height="109" fill="none" stroke="${pg.border}"/></svg>`;
};
