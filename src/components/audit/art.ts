/**
 * Illustrations of the site audit as SVG text, used on the audit screens and in the visual report.
 * They are drawn here (no external files), so a downloaded report stays one self-contained file.
 */
export interface ArtColors {
  primary: string;
  accent: string;
}
export const ART: ArtColors = { primary: '#101ec5', accent: '#f5d708' };
const INK = '#0b0d1a';
const LINE = '#d5d9e6';
const SOFT = '#eceff7';

const attr = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const svg = (w: number, h: number, body: string, cls = '') => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false"${cls ? ` class="${cls}"` : ''}>${body}</svg>`;
const r = (x: number, y: number, w: number, h: number, fill: string, rx = 0, more = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"${more ? ' ' + more : ''}/>`;
const c = (x: number, y: number, rad: number, fill: string, more = '') => `<circle cx="${x}" cy="${y}" r="${rad}" fill="${fill}"${more ? ' ' + more : ''}/>`;
const p = (d: string, stroke: string, w = 3, more = '') => `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${more ? ' ' + more : ''}/>`;
const check = (x: number, y: number, s: number, color: string, w = 3) => p(`M${x - s} ${y}l${s * 0.7} ${s * 0.75}l${s * 1.3} ${-s * 1.5}`, color, w);

/** Browser window with simple page blocks. */
const page = (x: number, y: number, w: number, h: number, k: ArtColors) =>
  r(x, y, w, h, '#fff', 9, `stroke="${LINE}" stroke-width="1.5"`) +
  `<path d="M${x} ${y + 18}v-9a9 9 0 0 1 9-9h${w - 18}a9 9 0 0 1 9 9v9z" fill="${INK}"/>` +
  [0, 1, 2].map(i => c(x + 11 + i * 8, y + 9.5, 2.3, i === 0 ? k.accent : '#6b7190')).join('');

let uid = 0;
/** Where the two screens are in the drawing (x, y, width, height). */
export const SCREEN = { box: [420, 262], desktop: [34, 22, 312, 194], mobile: [330, 92, 74, 142] } as const;
/** Laptop and phone showing the website (its real screenshots, or a drawn page when there are none). part: only one of them. */
export function deviceArt(o: { desktop?: string | null; mobile?: string | null; part?: 'laptop' | 'phone' } & Partial<ArtColors> = {}): string {
  const k = { ...ART, ...o };
  const id = `dv${++uid}`;
  const wire = (x: number, y: number, w: number, h: number, phone: boolean) => {
    const m = phone ? 7 : 18;
    const iw = w - m * 2;
    return phone
      ? r(x, y, w, h, '#fff') + r(x, y, w, 62, k.primary) + r(x + m, y + 16, iw * 0.8, 6, '#fff', 3) + r(x + m, y + 27, iw * 0.55, 6, '#fff', 3) + r(x + m, y + 42, iw * 0.5, 10, k.accent, 5) + [0, 1].map(i => r(x + m, y + 71 + i * 38, iw, 22, SOFT, 4) + r(x + m, y + 97 + i * 38, iw * 0.7, 4, LINE, 2)).join('')
      : r(x, y, w, h, '#fff') + r(x + m, y + 11, 34, 7, INK, 3.5) + [0, 1, 2].map(i => r(x + w - m - 30 - i * 38, y + 12, 26, 5, LINE, 2.5)).join('') + r(x, y + 30, w, 96, k.primary) + c(x + w - 66, y + 78, 34, '#fff', 'opacity=".14"') + c(x + w - 38, y + 52, 13, k.accent) + r(x + m, y + 50, 128, 10, '#fff', 5) + r(x + m, y + 67, 92, 10, '#fff', 5) + r(x + m, y + 90, 58, 17, k.accent, 8.5) + [0, 1, 2].map(i => { const cw = (iw - 24) / 3; const cx = x + m + i * (cw + 12); return r(cx, y + 141, cw, 34, SOFT, 5) + r(cx, y + 181, cw * 0.75, 5, LINE, 2.5); }).join('');
  };
  const shot = (href: string, clip: string, x: number, y: number, w: number, h: number) => `<image href="${attr(href)}" xlink:href="${attr(href)}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${clip})"/>`;
  const D = SCREEN.desktop;
  const M = SCREEN.mobile;
  return svg(
    420,
    262,
    `<defs><clipPath id="${id}a"><rect x="${D[0]}" y="${D[1]}" width="${D[2]}" height="${D[3]}" rx="5"/></clipPath><clipPath id="${id}b"><rect x="${M[0]}" y="${M[1]}" width="${M[2]}" height="${M[3]}" rx="9"/></clipPath></defs>` +
      (o.part === 'phone' ? '' : r(24, 12, 332, 214, '#23273d', 13) + r(24.75, 12.75, 330.5, 212.5, 'none', 12.5, 'stroke="#4a5070" stroke-width="1.5"') +
      (o.desktop ? r(D[0], D[1], D[2], D[3], '#fff', 5) + shot(o.desktop, id + 'a', ...D) : `<g clip-path="url(#${id}a)">${wire(...D, false)}</g>`) +
      `<path d="M2 226h376l-9 12a9 9 0 0 1-7 3.5H18a9 9 0 0 1-7-3.5z" fill="#c9cede"/><path d="M158 226h64l-5 6h-54z" fill="#9aa1ba"/>`) +
      (o.part === 'laptop' ? '' : r(322, 80, 90, 166, INK, 16, 'stroke="#5a6080" stroke-width="1.5"') + (o.mobile ? r(M[0], M[1], M[2], M[3], '#fff', 9) + shot(o.mobile, id + 'b', ...M) : `<g clip-path="url(#${id}b)">${wire(...M, true)}</g>`) + r(356, 84.5, 22, 3.5, '#5a6080', 2))
  );
}

export type SpotName = 'look' | 'fix' | 'progress' | 'speed' | 'structure' | 'list' | 'route' | 'google' | 'shield';

/** Small pictures for page headers, cards and empty screens (240 x 160). */
export function spotArt(name: SpotName, colors: Partial<ArtColors> = {}): string {
  const k = { ...ART, ...colors };
  const P = k.primary;
  const A = k.accent;
  const art: Record<SpotName, () => string> = {
    look: () =>
      c(186, 44, 30, A) + page(28, 26, 150, 108, k) + r(42, 56, 66, 8, INK, 4) + r(42, 70, 46, 6, LINE, 3) + r(42, 88, 36, 32, SOFT, 4) + r(84, 88, 36, 32, SOFT, 4) +
      p('M178 122l26 26', INK, 11) + c(156, 98, 33, '#fff', `stroke="${P}" stroke-width="8"`) + check(156, 98, 13, P, 6),
    fix: () => {
      const teeth = Array.from({ length: 8 }, (_, i) => `<rect x="146" y="38" width="20" height="24" rx="4" fill="${P}" transform="rotate(${i * 45} 156 88)"/>`).join('');
      return c(60, 122, 22, A) + page(26, 24, 124, 96, k) + r(40, 54, 60, 8, INK, 4) + r(40, 70, 82, 6, LINE, 3) + r(40, 82, 70, 6, LINE, 3) + r(40, 96, 34, 11, '#f7c7ce', 5) + teeth + c(156, 88, 39, P) + c(156, 88, 24, '#fff') + check(156, 88, 10, P, 6);
    },
    progress: () =>
      c(56, 48, 24, A) + [44, 62, 84, 108].map((h, i) => r(46 + i * 38, 140 - h, 26, h, i === 3 ? P : ['#cfd4f4', '#aeb6ee', '#7f8ae4'][i], 5)).join('') + p('M30 140h176', INK, 4) + p('M59 82L97 66L135 44L166 24', INK, 3.5) + [[59, 82], [97, 66], [135, 44]].map(([x, y]) => c(x, y, 5, '#fff', `stroke="${INK}" stroke-width="3"`)).join('') + p('M173 32V6', INK, 3.5) + `<path d="M173 6h28l-7 8 7 8h-28z" fill="${A}"/>`,
    speed: () => {
      const arc = (a: number, b: number, col: string) => {
        const q = (t: number) => [122 + 72 * Math.cos((t * Math.PI) / 180), 118 + 72 * Math.sin((t * Math.PI) / 180)].map(v => v.toFixed(1)).join(' ');
        return `<path d="M${q(a)}A72 72 0 0 1 ${q(b)}" fill="none" stroke="${col}" stroke-width="17"/>`;
      };
      return r(28, 128, 188, 12, INK, 6) + arc(180, 236, '#cfd4f4') + arc(240, 296, '#7f8ae4') + arc(300, 360, P) + p('M122 118L160 72', INK, 7) + c(122, 118, 12, INK) + c(122, 118, 5, A) + p('M12 60h26M4 78h26M12 96h16', A, 5);
    },
    structure: () =>
      p('M120 50v22M58 94V72h124v22M120 72v22', LINE, 4) + r(88, 18, 64, 34, P, 8) + r(100, 29, 40, 5, '#fff', 2.5) + r(100, 38, 26, 5, '#fff', 2.5, 'opacity=".6"') + [28, 90, 152].map((x, i) => r(x, 92, 60, 34, i === 1 ? A : '#fff', 8, `stroke="${i === 1 ? A : LINE}" stroke-width="2"`) + r(x + 11, 103, 38, 5, INK, 2.5) + r(x + 11, 112, 24, 5, i === 1 ? INK : LINE, 2.5)).join('') + p('M58 126v14M120 126v14M182 126v14', LINE, 4) + [58, 120, 182].map(x => c(x, 144, 6, P)).join(''),
    list: () =>
      c(188, 116, 28, A) + r(62, 20, 118, 126, '#fff', 11, `stroke="${LINE}" stroke-width="1.5"`) + r(94, 11, 54, 20, INK, 7) + ['#d3263f', '#e08a00', P, '#0a8f5b'].map((col, i) => c(82, 54 + i * 23, 7, col) + r(98, 47 + i * 23, i % 2 ? 48 : 64, 6, INK, 3) + r(98, 57 + i * 23, i % 2 ? 62 : 44, 4, LINE, 2)).join(''),
    route: () =>
      p('M26 138C84 138 92 104 68 88S62 46 116 50s76 26 92-14', '#cfd4f4', 15) + p('M26 138C84 138 92 104 68 88S62 46 116 50s76 26 92-14', '#fff', 2.5, 'stroke-dasharray="7 9"') + [[36, 137, '#d3263f'], [70, 90, '#e08a00'], [124, 51, P]].map(([x, y, col]) => c(x as number, y as number, 12, col as string, 'stroke="#fff" stroke-width="4"')).join('') + p('M206 44V4', INK, 4) + `<path d="M206 4h30l-8 9 8 9h-30z" fill="${A}"/>` + r(126, 96, 88, 46, '#fff', 9, `stroke="${LINE}" stroke-width="1.5"`) + check(146, 119, 8, P, 4) + r(162, 111, 40, 5, INK, 2.5) + r(162, 121, 28, 5, LINE, 2.5),
    google: () =>
      c(196, 122, 22, A) + r(26, 22, 178, 34, '#fff', 17, `stroke="${LINE}" stroke-width="1.5"`) + c(47, 38, 6.5, 'none', `stroke="${P}" stroke-width="3.5"`) + p('M52 43l6 6', P, 3.5) + r(68, 36, 74, 6, INK, 3) + [0, 1, 2].map(i => r(36, 72 + i * 27, 14, 14, i === 0 ? P : SOFT, 4) + r(58, 72 + i * 27, i === 0 ? 100 : 82, 6, i === 0 ? P : '#7f8ae4', 3) + r(58, 82 + i * 27, i === 1 ? 118 : 96, 4, LINE, 2)).join(''),
    shield: () =>
      c(176, 52, 26, A) + `<path d="M118 14l54 18v40c0 36-24 60-54 74-30-14-54-38-54-74V32z" fill="${P}"/><path d="M118 14v132c-30-14-54-38-54-74V32z" fill="#fff" opacity=".14"/>` + check(118, 78, 20, '#fff', 10)
  };
  return svg(240, 160, art[name]());
}
