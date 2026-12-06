import { ReportDesign } from '../../types';
import { LOGO_SIZES, ReportPalette, ReportPalettes, ResolvedLook, mixHex } from './themes';

/*
 * Component CSS of the report renderer (reportHtml). Everything is scoped to a selector (".rpt" in exports,
 * a unique class in the in-app viewer). Pages carry a tone class: .pg-light or .pg-dark set the colour
 * variables, so every component below works on light and dark pages alike. Font sizes scale with the
 * report's text size (look.fontScale); spacing follows the design's density.
 */

export interface StyleInput {
  design: ReportDesign;
  pals: ReportPalettes;
  look: ResolvedLook;
  fontH: string;
  fontB: string;
}

const vars = (p: ReportPalette) =>
  `--bg: ${p.bg}; --surface: ${p.surface}; --surface-2: ${p.surface2}; --text: ${p.text}; --heading: ${p.heading}; --muted: ${p.muted}; --faint: ${p.faint};
  --border: ${p.border}; --hair: ${p.hair}; --primary: ${p.primary}; --on-primary: ${p.onPrimary}; --primary-ink: ${p.primaryInk}; --primary-fill: ${p.primaryFill};
  --primary-soft: ${p.primarySoft}; --accent: ${p.accent}; --on-accent: ${p.onAccent}; --accent-ink: ${p.accentInk}; --accent-soft: ${p.accentSoft};
  --good: ${p.good}; --bad: ${p.bad}; --flat: ${p.flat}; --good-soft: ${p.goodSoft}; --bad-soft: ${p.badSoft};
  --warn-bg: ${p.warnBg}; --warn-bd: ${p.warnBorder}; --warn-tx: ${p.warnText}; --chart-prev: ${p.chartPrev};
  --shadow: ${p.dark ? '0 1px 2px rgba(0,0,0,.45), 0 12px 28px -14px rgba(0,0,0,.7)' : '0 1px 2px rgba(16,24,40,.06), 0 12px 28px -14px rgba(16,24,40,.18)'};
  --card-shadow: ${p.dark ? '0 1px 2px rgba(0,0,0,.35)' : '0 1px 2px rgba(16,24,40,.05), 0 6px 16px -8px rgba(16,24,40,.14)'};
  color-scheme: ${p.dark ? 'dark' : 'light'};`;

export const componentCss = (S: string, x: StyleInput): string => {
  const { design, pals, look } = x;
  const L = pals.light;
  const D = pals.dark;
  const rad = Math.max(0, Math.min(28, Number(design.radius) || 0));
  const sp = design.density === 'compact' ? 0.82 : design.density === 'spacious' ? 1.2 : 1;
  const z = Math.max(0.9, Math.min(1.25, (look.fontScale || 100) / 100));
  /** font size scaled by the report's text size */
  const f = (n: number) => `${+(n * z).toFixed(2)}px`;
  /** spacing scaled by density */
  const v = (n: number) => `${Math.round(n * sp)}px`;
  const logo = LOGO_SIZES[look.logoSize] || LOGO_SIZES.m;
  const grad = (c: string) => `linear-gradient(145deg, ${c} 0%, ${mixHex(c, '#000000', 0.32)} 100%)`;
  // Bold cover on a dark page: the brand colour itself when white text reads on it, else the dark page colour.
  const boldDarkBg = D.primaryDark ? grad(D.primary) : `linear-gradient(150deg, ${mixHex(D.primary, D.bg, 0.55)} 0%, ${D.bg} 70%)`;
  const boldDarkInk = D.primaryDark ? D.onPrimary : D.heading;
  return `
${S} { ${vars(L)}
  --r: ${rad}px; --r-sm: ${Math.round(rad * 0.6)}px; --r-lg: ${Math.min(Math.round(rad * 1.4), 22)}px;
  --font-h: ${x.fontH}; --font-b: ${x.fontB};
  container-type: inline-size;
  color: var(--text); font-family: var(--font-b); font-size: ${f(13)}; line-height: 1.55;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; text-align: left;
  font-feature-settings: "kern" 1; -webkit-font-smoothing: antialiased;
}
${S} .pg-light { ${vars(L)} }
${S} .pg-dark { ${vars(D)} }
${S} *, ${S} *::before, ${S} *::after { box-sizing: border-box; }
${S} h1, ${S} h2, ${S} h3 { font-family: var(--font-h); color: var(--heading); margin: 0; font-weight: 700; letter-spacing: -0.015em; line-height: 1.15; }
${S} p { margin: 0 0 ${v(10)}; }
${S} a { color: inherit; text-decoration: none; }
${S} img { max-width: 100%; }
${S} ul, ${S} ol { margin: 0; padding: 0; }
${S} b, ${S} strong { font-weight: 700; }
${S} .eyebrow { font-size: ${f(11)}; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--primary-ink); margin-bottom: ${v(12)}; }

/* ---------------- pages (screen) ---------------- */
${S} .pg { background: var(--bg); color: var(--text); border-radius: var(--r-lg); margin: 0 0 22px; border: 1px solid var(--hair); box-shadow: var(--shadow); position: relative; }
${S} .overview, ${S} .sec { padding: ${v(40)} ${v(46)} ${v(30)}; }
${S} .doc-end { padding: ${v(48)} ${v(46)} ${v(36)}; }

/* running page header and footer (screen and one-page PDFs; paged PDFs use the page margins instead) */
${S} .pg-hd { display: flex; align-items: center; gap: 16px; min-height: ${logo.header + 4}px; padding-bottom: 12px; margin-bottom: ${v(26)}; border-bottom: 1px solid var(--hair); font-size: ${f(11)}; color: var(--muted); }
${S} .pg-hd-b { display: flex; align-items: center; min-width: 0; flex: 0 1 auto; }
${S} .pg-hd-name { font-family: var(--font-h); font-weight: 700; color: var(--heading); font-size: ${f(12)}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${S} .pg-hd-t { margin-left: auto; text-align: right; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
${S} .sec-logo { display: block; height: ${logo.header}px; width: auto; max-width: ${logo.header * 6}px; object-fit: contain; object-position: left center; }
${S} .pg-hd .logo-chip { padding: 4px 7px; border-radius: 6px; }
${S} .pg-hd .logo-chip .sec-logo { height: ${Math.max(12, logo.header - 6)}px; }
${S} .pg-ft { display: flex; align-items: baseline; gap: 6px 18px; flex-wrap: wrap; margin-top: ${v(30)}; padding-top: 12px; border-top: 1px solid var(--hair); font-size: ${f(11)}; color: var(--muted); }
${S} .pg-ft-a { font-weight: 600; color: var(--text); }
${S} .pg-ft-c { flex: 1 1 200px; min-width: 0; }
${S} .pg-ft-n { margin-left: auto; font-variant-numeric: lining-nums tabular-nums; font-weight: 600; }

/* ---------------- cover ---------------- */
${S} .cover { overflow: hidden; min-height: 780px; display: flex; flex-direction: column; padding: 0; }
${S} .cv-brand { display: flex; align-items: center; min-width: 0; }
${S} .cv-logo { display: block; height: ${logo.cover}px; width: auto; max-width: ${Math.round(logo.cover * 6.5)}px; object-fit: contain; object-position: left center; }
${S} .logo-chip { display: inline-flex; align-items: center; background: #ffffff; border-radius: 10px; padding: ${Math.round(logo.cover * 0.2)}px ${Math.round(logo.cover * 0.3)}px; line-height: 0; box-shadow: 0 1px 2px rgba(0,0,0,.3); }
${S} .logo-chip .cv-logo { height: ${Math.max(20, logo.cover - 10)}px; }
${S} .cv-coname { font-family: var(--font-h); font-weight: 800; font-size: ${f(19)}; letter-spacing: -0.01em; color: var(--heading); }
${S} .cv-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; position: relative; z-index: 1; }
${S} .cv-chip { font-size: ${f(12)}; font-weight: 700; border-radius: 999px; padding: 7px 15px; white-space: nowrap; background: var(--accent); color: var(--on-accent); }
${S} .cv-eyebrow { font-size: ${f(12)}; font-weight: 700; letter-spacing: .18em; text-transform: uppercase; color: var(--primary-ink); display: flex; align-items: center; gap: 12px; }
${S} .cv-eyebrow::before { content: ""; width: 28px; height: 3px; border-radius: 2px; background: var(--accent); flex: 0 0 auto; }
${S} .cv-title { font-size: ${f(50)}; line-height: 1.04; letter-spacing: -0.03em; margin: 18px 0 18px; color: var(--heading); overflow-wrap: anywhere; text-wrap: balance; }
${S} .cv-client { font-family: var(--font-h); font-size: ${f(22)}; font-weight: 600; color: var(--heading); }
${S} .cv-domain { font-size: ${f(13)}; color: var(--muted); margin-top: 3px; }
${S} .cv-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px 22px; font-size: ${f(12)}; position: relative; z-index: 1; }
${S} .cv-meta .k { display: block; font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); margin-bottom: 4px; }
${S} .cv-meta .v { display: block; font-weight: 600; color: var(--heading); overflow-wrap: anywhere; }
${S} .cv-contact { font-size: ${f(11)}; color: var(--muted); margin-top: 16px; position: relative; z-index: 1; }
${S} .cv-contact .dot { margin: 0 8px; }
${S} .cv-deco { position: absolute; pointer-events: none; }
${S} .cv-glance { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: ${v(40)}; border-top: 1px solid var(--border); position: relative; z-index: 1; }
${S} .cv-glance > div { padding: 18px 18px 6px 0; min-width: 0; }
${S} .cv-glance > div + div { border-left: 1px solid var(--border); padding-left: 20px; }
${S} .cv-glance .g-l { display: block; font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); }
${S} .cv-glance .g-v { display: block; font-family: var(--font-h); font-size: ${f(34)}; font-weight: 700; color: var(--heading); letter-spacing: -0.025em; line-height: 1.1; margin: 6px 0 6px; font-variant-numeric: lining-nums tabular-nums; }
${S} .cv-glance .g-d { display: inline-block; font-size: ${f(12)}; font-weight: 700; border-radius: 999px; padding: 2px 9px; font-variant-numeric: tabular-nums; }
${S} .cv-glance .g-d.good { background: var(--good-soft); } ${S} .cv-glance .g-d.bad { background: var(--bad-soft); } ${S} .cv-glance .g-d.flat { background: var(--surface-2); }

/* band (Corporate): logo row, headline, key figures, a brand-colour band with the details */
${S} .cv-band-l .cv-top { padding: 44px 52px 0; }
${S} .cv-band-l .cv-head { padding: 0 52px; margin-top: auto; padding-top: 90px; position: relative; z-index: 1; max-width: 88%; }
${S} .cv-band-l .cv-glance { margin: ${v(44)} 52px 48px; }
${S} .cv-band-l .cv-band { background: var(--primary); color: var(--on-primary); padding: 30px 52px 32px; position: relative; overflow: hidden; }
${S} .cv-band-l .cv-band::before { content: ""; position: absolute; left: 0; top: 0; width: 120px; height: 5px; background: var(--accent); }
${S} .cv-band-l .cv-band .cv-meta .k { color: inherit; opacity: .78; }
${S} .cv-band-l .cv-band .cv-meta .v, ${S} .cv-band-l .cv-band .cv-contact { color: inherit; }
${S} .cv-band-l .cv-band .cv-contact { opacity: .85; }
${S} .cv-band-l .cv-deco { right: -260px; top: 40px; width: 520px; height: 520px; }

/* split (Modern): brand panel with the period, content on the right */
${S} .cv-split-l { flex-direction: row; }
${S} .cv-split-l .cv-side { flex: 0 0 36%; background: ${grad(L.primary)}; color: var(--on-primary); padding: 44px 36px; display: flex; flex-direction: column; justify-content: flex-end; gap: 22px; position: relative; overflow: hidden; container-type: inline-size; }
${S} .cv-split-l .cv-side .cv-deco { left: -60px; top: -60px; width: 360px; height: 360px; }
${S} .cv-split-l .cv-big { font-family: var(--font-h); font-weight: 800; font-size: min(${f(44)}, 16cqi); line-height: .98; letter-spacing: -0.03em; display: flex; flex-direction: column; gap: 8px; overflow-wrap: normal; word-break: normal; hyphens: none; position: relative; z-index: 1; }
${S} .cv-split-l .cv-big .y { opacity: .6; font-weight: 600; }
${S} .cv-split-l .cv-side-l { font-size: ${f(12)}; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; opacity: .85; position: relative; z-index: 1; }
${S} .cv-split-l .cv-accent { width: 56px; height: 8px; background: var(--accent); border-radius: 99px; position: relative; z-index: 1; }
${S} .cv-split-l .cv-main { flex: 1; padding: 44px 46px 40px; display: flex; flex-direction: column; min-width: 0; }
${S} .cv-split-l .cv-head { margin-top: 110px; }
${S} .cv-split-l .cv-title { font-size: ${f(44)}; }
${S} .cv-split-l .cv-spacer { flex: 1; min-height: 36px; }
${S} .cv-split-l .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 24px; border-top: 1px solid var(--border); padding-top: 22px; }

/* full-bleed (Bold): the whole cover in brand colour, big circles */
${S} .cv-full-l { padding: 48px 52px 46px; justify-content: space-between; }
${S} .cv-full-l.pg-dark { background: ${boldDarkBg}; --heading: ${boldDarkInk}; --muted: ${D.primaryDark ? mixHex(D.onPrimary, D.primary, 0.22) : D.muted}; --border: ${D.primaryDark ? mixHex(D.onPrimary, D.primary, 0.6) : D.border}; --primary-ink: ${D.primaryDark ? D.onPrimary : D.primaryInk}; }
${S} .cv-full-l .cv-deco { right: -300px; bottom: -330px; width: 680px; height: 680px; }
${S} .cv-full-l .cv-head { position: relative; z-index: 1; margin: auto 0; padding: 70px 0; max-width: 80%; }
${S} .cv-full-l .cv-title { font-size: ${f(62)}; font-weight: 800; }
${S} .cv-full-l .cv-meta { border-top: 1px solid var(--border); padding-top: 20px; max-width: 58%; grid-template-columns: repeat(2, minmax(0, 1fr)); }

/* minimal: hairlines, an accent square, a large quiet title */
${S} .cv-min-l { padding: 52px 60px; justify-content: space-between; }
${S} .cv-min-l .cv-row { border-bottom: 1px solid var(--border); padding-bottom: 20px; }
${S} .cv-min-l .cv-period { font-size: ${f(12)}; color: var(--muted); letter-spacing: .1em; text-transform: uppercase; font-weight: 600; }
${S} .cv-min-l .cv-head { margin: auto 0; padding: 70px 0; }
${S} .cv-min-l .cv-mark { display: block; width: 16px; height: 16px; background: var(--accent); margin-bottom: 34px; }
${S} .cv-min-l .cv-eyebrow { color: var(--muted); font-weight: 600; }
${S} .cv-min-l .cv-eyebrow::before { display: none; }
${S} .cv-min-l .cv-title { font-size: ${f(56)}; font-weight: 600; letter-spacing: -0.04em; }
${S} .cv-min-l .cv-client { font-weight: 500; }
${S} .cv-min-l .cv-meta { border-top: 1px solid var(--border); padding-top: 18px; }

/* centered (Editorial): an ornament and a centred serif title */
${S} .cv-center-l { padding: 60px 52px 46px; text-align: center; justify-content: space-between; background: radial-gradient(120% 65% at 50% 0%, var(--primary-soft) 0%, var(--bg) 72%); }
${S} .cv-center-l .cv-center { margin: auto 0; display: flex; flex-direction: column; align-items: center; padding: 50px 0; }
${S} .cv-center-l .cv-brand { justify-content: center; margin-bottom: 40px; }
${S} .cv-center-l .cv-logo { object-position: center; }
${S} .cv-center-l .cv-orn { display: flex; align-items: center; gap: 12px; margin-bottom: 26px; }
${S} .cv-center-l .cv-orn span { display: block; width: 80px; height: 1px; background: var(--primary-ink); }
${S} .cv-center-l .cv-orn i { display: block; width: 9px; height: 9px; background: var(--accent); transform: rotate(45deg); }
${S} .cv-center-l .cv-eyebrow { justify-content: center; }
${S} .cv-center-l .cv-eyebrow::before { display: none; }
${S} .cv-center-l .cv-title { font-size: ${f(54)}; max-width: 88%; font-weight: 700; }
${S} .cv-center-l .cv-period { margin-top: 26px; font-size: ${f(12)}; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
${S} .cv-center-l .cv-meta { border-top: 1px solid var(--border); padding-top: 18px; text-align: center; }

/* ---------------- about this report / contents ---------------- */
${S} .ov-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: ${v(48)}; align-items: start; }
${S} .ov-h { font-size: ${f(30)}; margin-bottom: 16px; letter-spacing: -0.02em; }
${S} .ov-h span { display: block; font-family: var(--font-b); font-size: ${f(13)}; font-weight: 500; color: var(--muted); letter-spacing: 0; margin-top: 8px; line-height: 1.4; }
${S} .prose { font-size: ${f(13.5)}; line-height: 1.7; }
${S} .ov-facts { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 20px; margin-top: ${v(26)}; padding-top: ${v(18)}; border-top: 1px solid var(--hair); }
${S} .ov-facts .k { display: block; font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); margin-bottom: 3px; }
${S} .ov-facts .v { display: block; font-weight: 600; color: var(--heading); overflow-wrap: anywhere; }
${S} .toc { background: var(--surface); border-radius: var(--r); padding: ${v(22)} ${v(24)}; }
${S} .toc ol { list-style: none; }
${S} .toc li { border-bottom: 1px solid var(--hair); break-inside: avoid; }
${S} .toc li:last-child { border-bottom: 0; }
${S} .toc a { display: flex; gap: 14px; align-items: baseline; padding: ${v(8)} 0; font-size: ${f(13)}; }
${S} .toc-n { font-family: var(--font-h); font-weight: 700; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; min-width: 24px; }
${S} .toc-t { font-weight: 600; color: var(--heading); }

/* ---------------- section title band ---------------- */
${S} .sec-h { margin-bottom: ${v(26)}; }
${S} .sec-t { display: flex; align-items: center; gap: 16px; }
${S} .sec-t h2 { font-size: ${f(28)}; flex: 1; min-width: 0; letter-spacing: -0.022em; overflow-wrap: anywhere; }
${S} .sec-n { font-family: var(--font-h); font-weight: 800; font-size: ${f(13)}; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; white-space: nowrap; }
${S} .sec-k { display: none; }
${S}.h-numbered .sec-n { background: var(--primary); color: var(--on-primary); min-width: 44px; height: 44px; padding: 0 8px; border-radius: var(--r-sm); display: inline-grid; place-items: center; font-size: ${f(16)}; }
${S}.h-numbered .sec-t { padding-bottom: ${v(18)}; border-bottom: 1px solid var(--border); }
${S}.h-underline .sec-t { display: block; padding-bottom: ${v(16)}; border-bottom: 1px solid var(--heading); box-shadow: 0 3px 0 -2px var(--heading); }
${S}.h-underline .sec-n { display: block; font-size: ${f(12)}; letter-spacing: .16em; text-transform: uppercase; margin-bottom: 8px; font-weight: 700; }
${S}.h-underline .sec-t h2 { font-size: ${f(32)}; font-weight: 700; letter-spacing: -0.01em; }
${S}.h-bar .sec-t { display: block; border-left: 5px solid var(--primary-fill); padding: 2px 0 2px 18px; }
${S}.h-bar .sec-n { display: inline-block; font-size: ${f(11)}; letter-spacing: .12em; text-transform: uppercase; color: var(--primary-ink); background: var(--primary-soft); border-radius: 999px; padding: 3px 10px; margin-bottom: 8px; }
${S}.h-bar .sec-k, ${S}.h-caps .sec-k, ${S}.h-underline .sec-k { display: inline; }
${S}.h-caps .sec-t { display: block; padding-bottom: ${v(18)}; border-bottom: 1px solid var(--border); }
${S}.h-caps .sec-n { display: block; font-size: ${f(11)}; letter-spacing: .18em; text-transform: uppercase; color: var(--muted); font-weight: 600; margin-bottom: 10px; }
${S}.h-caps .sec-t h2 { font-size: ${f(30)}; font-weight: 600; letter-spacing: -0.03em; }
${S}.h-plain .sec-n { color: var(--muted); }
/* dark title band on light pages (Mix theme) */
${S} .sec-h.band { background: var(--bg); color: var(--text); margin: -${v(40)} -${v(46)} ${v(30)}; padding: ${v(26)} ${v(46)} ${v(30)}; border-radius: var(--r-lg) var(--r-lg) 0 0; position: relative; overflow: hidden; }
${S} .sec-h.band::after { content: ""; position: absolute; right: -60px; top: -90px; width: 260px; height: 260px; border-radius: 50%; border: 36px solid var(--primary); opacity: .22; pointer-events: none; }
${S} .sec-h.band .pg-hd { border-bottom-color: var(--border); }
${S} .sec-h.band .sec-t { border-bottom: 0; padding-bottom: 0; box-shadow: none; position: relative; z-index: 1; }
${S}.h-numbered .sec-h.band .sec-n { background: var(--accent); color: var(--on-accent); }
${S} .sec h3 { font-family: var(--font-b); font-size: ${f(12)}; text-transform: uppercase; letter-spacing: .1em; color: var(--heading); margin: ${v(30)} 0 ${v(12)}; font-weight: 700; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
${S} .sec h3::before { content: ""; width: 10px; height: 10px; border-radius: 2px; background: var(--accent); flex: 0 0 auto; }
${S}.h-caps .sec h3::before { width: 6px; height: 6px; border-radius: 0; }
${S}.h-underline .sec h3 { font-family: var(--font-h); text-transform: none; letter-spacing: 0; font-size: ${f(17)}; }
${S}.h-underline .sec h3::before { display: none; }
${S} .sec-h + * h3:first-child, ${S} .chart h3, ${S} .mk-card h3 { margin-top: 0; }

/* ---------------- cards and KPIs ---------------- */
${S} .card { border-radius: var(--r); padding: ${v(16)} ${v(18)}; min-width: 0; background: var(--bg); }
${S}.card-outline .card { border: 1px solid var(--border); }
${S}.card-outline .kpi { border-top: 3px solid var(--primary-fill); }
${S}.card-shadow .card { box-shadow: var(--card-shadow); border: 1px solid var(--hair); }
${S}.card-shadow .pg-dark .card { background: var(--surface); }
${S}.card-flat .card { background: var(--surface); }
${S}.card-filled .card { background: var(--surface); }
${S}.card-filled .kpi { background: var(--primary); color: var(--on-primary); }
${S}.card-filled .kpi:first-child { background: var(--accent); color: var(--on-accent); }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-v, ${S}.card-filled .kpi .kpi-s { color: inherit; }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-s { opacity: .88; }
${S}.card-filled .kpi .kpi-d { background: #ffffff; }
${S}.card-filled .kpi .kpi-d.good { color: #047857; } ${S}.card-filled .kpi .kpi-d.bad { color: #be123c; } ${S}.card-filled .kpi .kpi-d.flat { color: #475569; }
${S}.card-filled .rs-kpi .stag { color: inherit; background: transparent; border-color: currentColor; }
${S} .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: ${v(14)}; }
${S} .kpis.k3 { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom: 8px; }
${S} .kpi { display: flex; flex-direction: column; }
${S} .kpi-l { font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; color: var(--muted); line-height: 1.3; overflow-wrap: anywhere; text-wrap: balance; }
${S} .kpi-v { font-family: var(--font-h); font-size: ${f(30)}; font-weight: 700; color: var(--heading); margin: 8px 0 8px; font-variant-numeric: lining-nums tabular-nums; letter-spacing: -0.025em; line-height: 1.05; overflow-wrap: anywhere; }
${S} .kpi-f { display: flex; flex-direction: column; align-items: flex-start; gap: 5px; margin-top: auto; }
${S} .kpi-d { display: inline-block; font-size: ${f(12)}; font-weight: 700; white-space: nowrap; border-radius: 999px; padding: 2px 9px; font-variant-numeric: lining-nums tabular-nums; }
${S} .kpi-d.good { background: var(--good-soft); } ${S} .kpi-d.bad { background: var(--bad-soft); } ${S} .kpi-d.flat { background: var(--surface-2); }
${S} .kpi-s { font-size: ${f(11)}; color: var(--muted); line-height: 1.4; }
${S} .split { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(14)}; margin-bottom: 6px; }
${S} .caption { font-size: ${f(11.5)}; color: var(--muted); margin-top: 12px; line-height: 1.5; }
${S} .bullets { padding-left: 20px; list-style: disc; }
${S} .bullets li { margin-bottom: 8px; padding-left: 2px; }
${S} .bullets li::marker { color: var(--primary-ink); }
${S} .good { color: var(--good); } ${S} .bad { color: var(--bad); } ${S} .flat { color: var(--flat); } ${S} .muted { color: var(--muted); }
${S} .src { display: inline-block; margin-left: 4px; padding: 0 6px; border: 1px solid currentColor; border-radius: 999px; font-size: ${f(11)}; font-weight: 600; letter-spacing: .02em; line-height: 16px; vertical-align: 1px; white-space: nowrap; color: var(--muted); }
${S} .note { border-radius: var(--r-sm); padding: 11px 14px; font-size: ${f(12)}; margin: 8px 0 12px; }
${S} .note.warn { background: var(--warn-bg); border: 1px solid var(--warn-bd); color: var(--warn-tx); }
${S} .note.info { background: var(--surface); border: 1px solid var(--hair); color: var(--muted); }
/* callouts: team commentary and the analyst summary */
${S} .comment, ${S} .callout { background: var(--accent-soft); border-left: 4px solid var(--accent-ink); border-radius: var(--r-sm); padding: ${v(16)} ${v(20)}; margin-bottom: ${v(22)}; color: var(--text); }
${S} .callout { background: var(--primary-soft); border-left-color: var(--primary-fill); margin: ${v(18)} 0 ${v(6)}; }
${S} .comment-h, ${S} .callout-h { font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .12em; font-weight: 800; color: var(--heading); margin-bottom: 6px; }
${S} .comment p, ${S} .callout p { margin: 0; }
${S} .callout .prose { font-size: ${f(13.5)}; color: var(--heading); }

/* ---------------- charts, bars ---------------- */
${S} .charts { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(16)}; }
${S} .chart { display: flex; flex-direction: column; }
${S} .chart-svg { display: block; width: 100%; height: auto; margin-top: 6px; overflow: visible; }
${S} .ch-grid { stroke: var(--hair); stroke-width: 1; }
${S} .ch-base { stroke: var(--border); stroke-width: 1; }
${S} .ch-ax { fill: var(--muted); font-family: var(--font-b); font-size: 11.5px; font-variant-numeric: tabular-nums; }
${S} .ch-area { fill: var(--primary-fill); fill-opacity: .12; stroke: none; }
${S} .ch-cur { fill: none; stroke: var(--primary-fill); stroke-width: 2.4; stroke-linejoin: round; stroke-linecap: round; }
${S} .ch-prev { fill: none; stroke: var(--chart-prev); stroke-width: 1.6; stroke-dasharray: 4 3; stroke-linejoin: round; }
${S} .ch-dot { fill: var(--primary-fill); stroke: var(--bg); stroke-width: 2; }
${S} .legend { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: ${f(11.5)}; color: var(--muted); margin-top: 10px; }
${S} .legend b { color: var(--heading); font-variant-numeric: tabular-nums; }
${S} .legend i { display: inline-block; width: 18px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 7px; background: var(--primary-fill); }
${S} .legend i.dash { background: repeating-linear-gradient(90deg, var(--chart-prev) 0 4px, transparent 4px 7px); }
${S} .two { display: grid; grid-template-columns: 3fr 2fr; gap: ${v(26)}; }
${S} .two.even { grid-template-columns: 1fr 1fr; }
${S} .two > div { min-width: 0; }
${S} .bars { display: grid; gap: 9px; }
${S} .bar { display: grid; grid-template-columns: 96px 1fr 76px; gap: 12px; align-items: center; font-size: ${f(12)}; }
${S} .bl { color: var(--text); font-weight: 600; }
${S} .bt { background: var(--surface-2); border-radius: 999px; height: 10px; overflow: hidden; display: block; }
${S} .bt span { display: block; height: 100%; border-radius: 999px; background: var(--primary-fill); }
${S} .bt span.b-none { background: var(--faint); } ${S} .bt span.b-good { background: var(--good); } ${S} .bt span.b-bad { background: var(--bad); }
${S} .bv { text-align: right; font-weight: 700; font-variant-numeric: lining-nums tabular-nums; color: var(--heading); }
${S} .bv small { font-size: ${f(11)}; margin-left: 3px; }
${S} .mini { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
${S} .mini .card { font-size: ${f(12)}; color: var(--muted); padding: ${v(12)} ${v(14)}; }
${S} .mini b { display: block; font-family: var(--font-h); font-size: ${f(24)}; line-height: 1.15; font-variant-numeric: lining-nums tabular-nums; color: var(--heading); }
${S} .mini b.good { color: var(--good); } ${S} .mini b.bad { color: var(--bad); }

/* ---------------- tables ---------------- */
${S} .tbl { overflow-x: auto; }
${S} table { width: 100%; border-collapse: collapse; font-size: ${f(12.5)}; font-variant-numeric: lining-nums tabular-nums; }
${S} thead { display: table-header-group; }
${S} th { text-align: left; font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); padding: ${v(10)} ${v(12)}; font-weight: 700; vertical-align: bottom; }
${S} td { padding: ${v(10)} ${v(12)}; vertical-align: top; }
${S} .r { text-align: right; white-space: nowrap; }
${S} .main { font-weight: 600; color: var(--heading); overflow-wrap: anywhere; }
${S} .num { font-weight: 700; color: var(--heading); font-variant-numeric: lining-nums tabular-nums; }
${S} .sub { font-size: ${f(11)}; color: var(--muted); font-variant-numeric: lining-nums tabular-nums; margin-top: 2px; }
${S} td.r .plan, ${S} .plan { text-align: left; white-space: normal; min-width: 170px; }
${S} .plan ul { padding-left: 14px; list-style: disc; }
${S} .plan li { margin-bottom: 3px; }
${S}.tbl-lines th { border-bottom: 1.5px solid var(--heading); color: var(--heading); }
${S}.tbl-lines td { border-bottom: 1px solid var(--hair); }
${S}.tbl-zebra .tbl { border-radius: var(--r-sm); }
${S}.tbl-zebra th { background: var(--primary-soft); color: var(--primary-ink); }
${S}.tbl-zebra th:first-child { border-radius: var(--r-sm) 0 0 var(--r-sm); } ${S}.tbl-zebra th:last-child { border-radius: 0 var(--r-sm) var(--r-sm) 0; }
${S}.tbl-zebra tbody tr:nth-child(even) td { background: var(--surface); }
${S}.tbl-boxed .tbl { border: 1px solid var(--border); border-radius: var(--r-sm); }
${S}.tbl-boxed th { background: var(--primary); color: var(--on-primary); }
${S}.tbl-boxed td { border-top: 1px solid var(--hair); }
${S}.tbl-boxed td + td, ${S}.tbl-boxed th + th { border-left: 1px solid var(--hair); }
${S}.tbl-boxed th .stag { color: inherit; background: transparent; border-color: currentColor; }
${S}.tbl-minimal th { border-bottom: 1px solid var(--border); font-weight: 600; }
${S}.tbl-minimal td { border-bottom: 1px solid var(--hair); }
${S}.tbl-minimal th:first-child, ${S}.tbl-minimal td:first-child { padding-left: 0; }
${S}.tbl-minimal th:last-child, ${S}.tbl-minimal td:last-child { padding-right: 0; }
${S} tbody tr:last-child td { border-bottom: 0; }
${S} .pill { display: inline-block; font-size: ${f(11)}; font-weight: 700; border-radius: 999px; padding: 1px 9px; background: var(--surface); color: var(--muted); border: 1px solid var(--hair); white-space: nowrap; line-height: 1.5; }
${S} .pill.win { background: var(--good-soft); color: var(--good); border-color: transparent; }
${S} .pill.loss { background: var(--bad-soft); color: var(--bad); border-color: transparent; }
${S} .tasks { list-style: none; border: 1px solid var(--hair); border-radius: var(--r-sm); }
${S} .tasks li { padding: ${v(11)} ${v(14)}; border-bottom: 1px solid var(--hair); }
${S} .tasks li:last-child { border-bottom: 0; }
${S} .recs { list-style: none; display: grid; gap: 12px; }
${S} .recs li { display: flex; gap: 16px; align-items: flex-start; }
${S} .rec-n { flex: 0 0 auto; width: 30px; height: 30px; border-radius: 999px; background: var(--primary); color: var(--on-primary); display: grid; place-items: center; font-weight: 800; font-size: ${f(13)}; font-family: var(--font-h); font-variant-numeric: tabular-nums; }
${S}.card-filled .recs li { background: var(--surface); }
${S} .mk-sum { font-size: ${f(15)}; color: var(--heading); max-width: 68ch; line-height: 1.6; }
${S} .mk-facts { display: flex; flex-wrap: wrap; gap: 12px 36px; margin: 0 0 ${v(18)}; }
${S} .mk-facts .k { display: block; font-size: ${f(11)}; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); }
${S} .mk-facts .v { display: block; font-weight: 600; color: var(--heading); }
${S} .mk-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: ${v(10)}; }
${S} .mk-card { min-width: 0; }
${S} .mk-card .bullets li { margin-bottom: 5px; }
/* research sections: source labels, highlighted rows, small print */
${S} .stag { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; white-space: nowrap; padding: 0 7px; border: 1px solid currentColor; border-radius: 999px; font-family: var(--font-b); font-size: ${f(11)}; font-weight: 600; letter-spacing: .02em; text-transform: none; line-height: 17px; vertical-align: 1px; }
${S} .stag i { font-style: normal; font-weight: 500; opacity: .9; }
${S} .stag.st-measured { color: var(--good); }
${S} .stag.st-third_party { color: var(--primary-ink); }
${S} .stag.st-estimated { color: var(--warn-tx); background: var(--warn-bg); border-color: var(--warn-bd); }
${S} .stag.st-ai { color: var(--heading); background: var(--accent-soft); border-color: var(--accent-ink); }
${S} .sec h3 .stag { letter-spacing: .02em; }
${S} th .stag { display: flex; width: max-content; margin: 4px 0 0 auto; }
${S} th:first-child .stag { margin-left: 0; }
${S} .rs-kpi .kpi-l { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; white-space: normal; overflow: visible; }
${S} .rs-kpi .kpi-l > span:first-child { min-width: 0; }
${S} .tbl tbody tr.hl td { background: var(--primary-soft); }
${S} .tbl tbody tr.hl .main { color: var(--primary-ink); }
${S} .pill.site { background: var(--primary); color: var(--on-primary); border-color: transparent; }
${S} .pill.warn { background: var(--warn-bg); color: var(--warn-tx); border-color: var(--warn-bd); }
${S} .pill.sev-error { background: var(--bad-soft); color: var(--bad); border-color: transparent; }
${S} .pill.sev-warning { background: var(--warn-bg); color: var(--warn-tx); border-color: var(--warn-bd); }
${S} .rs-bars .bar { grid-template-columns: minmax(0, 200px) 1fr 96px; }
${S} .rs-bars .bl { overflow-wrap: anywhere; line-height: 1.3; }
${S} .rs-bars .bv small { display: block; font-size: ${f(11)}; font-weight: 600; color: var(--muted); margin: 0; }
${S} .rs-mini { grid-template-columns: repeat(5, minmax(0, 1fr)); }
${S} .rs-list .main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
${S} .rs-months { font-family: var(--font-h); font-weight: 700; color: var(--heading); font-size: ${f(16)}; margin-top: 6px; overflow-wrap: anywhere; }
${S} .rs-brief .two { margin-top: 8px; }
${S} .rs-brief .kpi-l { margin: 10px 0 6px; }
${S} .fine, ${S} .caption.fine { font-size: ${f(11)}; line-height: 1.55; color: var(--muted); margin-top: 16px; }
${S} .fine { border-top: 1px solid var(--hair); padding-top: 12px; }
${S} .fine-list { list-style: disc; padding-left: 16px; margin-top: 6px; }
${S} .fine-list li { margin-bottom: 2px; }

/* ---------------- closing page ---------------- */
${S} .doc-end { overflow: hidden; }
${S} .doc-end .cv-deco { right: -180px; top: -180px; width: 520px; height: 520px; }
${S} .end-main { position: relative; z-index: 1; max-width: 620px; }
${S} .end-h { font-size: ${f(46)}; letter-spacing: -0.03em; margin: 0 0 12px; }
${S} .end-lede { font-size: ${f(15)}; color: var(--text); max-width: 54ch; line-height: 1.6; }
${S} .end-steps { list-style: none; display: grid; gap: 10px; margin: ${v(24)} 0 0; counter-reset: step; }
${S} .end-steps li { display: flex; gap: 14px; align-items: flex-start; padding: ${v(12)} ${v(16)}; border-radius: var(--r); background: var(--surface); border: 1px solid var(--hair); }
${S} .end-steps .rec-n { width: 26px; height: 26px; font-size: ${f(12)}; background: var(--accent); color: var(--on-accent); }
${S} .end-row { display: flex; justify-content: space-between; gap: 24px; align-items: flex-end; flex-wrap: wrap; margin-top: ${v(44)}; padding-top: ${v(22)}; border-top: 1px solid var(--border); position: relative; z-index: 1; }
${S} .end-logo { display: block; height: ${logo.cover}px; width: auto; max-width: ${Math.round(logo.cover * 6)}px; object-fit: contain; object-position: left center; margin-bottom: 10px; }
${S} .end-brand .logo-chip { margin-bottom: 10px; }
${S} .end-brand .logo-chip .end-logo { height: ${Math.max(20, logo.cover - 10)}px; margin-bottom: 0; }
${S} .end-name { font-family: var(--font-h); font-weight: 700; color: var(--heading); font-size: ${f(15)}; }
${S} .end-contact, ${S} .end-meta { font-size: ${f(12)}; color: var(--muted); line-height: 1.6; }
${S} .end-meta { text-align: right; }
${S} .end-note { margin-top: ${v(18)}; padding-top: 14px; border-top: 1px solid var(--hair); font-size: ${f(11)}; color: var(--muted); position: relative; z-index: 1; }

/* ---------------- narrow containers (phones, side panels) ---------------- */
@container (max-width: 640px) {
  ${S} .kpis, ${S} .kpis.k3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .charts, ${S} .two, ${S} .two.even, ${S} .split, ${S} .ov-grid, ${S} .mk-grid, ${S} .ov-facts { grid-template-columns: 1fr; }
  ${S} .rs-mini { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .rs-bars .bar { grid-template-columns: minmax(0, 130px) 1fr 84px; }
  ${S} .overview, ${S} .sec { padding: 24px 18px 18px; }
  ${S} .sec-h.band { margin: -24px -18px 22px; padding: 18px 18px 20px; }
  ${S} .doc-end { padding: 30px 18px 22px; }
  ${S} .pg { margin-bottom: 14px; }
  ${S} .cover { min-height: 0; }
  ${S} .cv-band-l .cv-top, ${S} .cv-band-l .cv-head { padding-left: 22px; padding-right: 22px; }
  ${S} .cv-band-l .cv-top { padding-top: 26px; }
  ${S} .cv-band-l .cv-head { padding-top: 56px; max-width: none; }
  ${S} .cv-band-l .cv-glance { margin: 28px 22px 30px; }
  ${S} .cv-band-l .cv-band { padding: 22px; }
  ${S} .cv-full-l, ${S} .cv-min-l, ${S} .cv-center-l { padding: 28px 22px; }
  ${S} .cv-split-l { flex-direction: column; }
  ${S} .cv-split-l .cv-side { padding: 24px 22px; gap: 14px; flex-basis: auto; }
  ${S} .cv-split-l .cv-big { font-size: ${f(30)}; flex-direction: row; gap: 10px; }
  ${S} .cv-split-l .cv-main { padding: 26px 22px; }
  ${S} .cv-split-l .cv-head { margin-top: 30px; }
  ${S} .cv-title, ${S} .cv-split-l .cv-title, ${S} .cv-full-l .cv-title, ${S} .cv-min-l .cv-title, ${S} .cv-center-l .cv-title { font-size: ${f(32)}; max-width: none; }
  ${S} .cv-full-l .cv-head, ${S} .cv-min-l .cv-head { padding: 40px 0; max-width: none; }
  ${S} .cv-center-l .cv-center { padding: 30px 0; }
  ${S} .cv-full-l .cv-meta { max-width: none; }
  ${S} .cv-full-l .cv-deco, ${S} .cv-band-l .cv-deco { display: none; }
  ${S} .cv-logo { height: ${Math.min(logo.cover, 44)}px; max-width: 220px; }
  ${S} .logo-chip .cv-logo { height: ${Math.min(logo.cover - 10, 34)}px; }
  ${S} .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .cv-glance { grid-template-columns: 1fr; }
  ${S} .cv-glance > div + div { border-left: 0; border-top: 1px solid var(--border); padding-left: 0; }
  ${S} .cv-glance > div { padding: 12px 0; }
  ${S} .cv-glance .g-v { font-size: ${f(28)}; }
  ${S} .cv-row { flex-wrap: wrap; }
  ${S} .sec-t h2 { font-size: ${f(22)}; }
  ${S}.h-numbered .sec-n { min-width: 36px; height: 36px; font-size: ${f(14)}; }
  ${S} .pg-hd-t { display: none; }
  ${S} .end-h { font-size: ${f(34)}; }
  ${S} .end-meta { text-align: left; }
  ${S} .toc { padding: 16px; }
}
@container (max-width: 480px) {
  ${S} .opt { display: none; }
  ${S} .rs-bars .bar { grid-template-columns: 100px 1fr 70px; }
  ${S} .kpis, ${S} .kpis.k3 { gap: 10px; }
  ${S} .card { padding: 13px 14px; }
  ${S} .kpi-v { font-size: ${f(23)}; }
  ${S} th, ${S} td { padding-left: 7px; padding-right: 7px; }
  ${S} .bar { grid-template-columns: 76px 1fr 60px; gap: 8px; }
  ${S} .plan { min-width: 0; }
}
`;
};
