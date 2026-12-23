import type { CompanyProfile } from '../../types';
import type { AuditIssueItem, AuditOriginCwv, AuditRunListItem, AuditSeverity, AuditSummary } from '../../types/audit';
import { depthList } from './ui';
import { goodPoints } from './OverviewTab';
import { deviceArt, spotArt } from './art';
import type { SpotName } from './art';
import { AUDIT_CATEGORY_LABELS } from '../../services/auditReport';
import { REPORT_FONTS, fontLinkHref } from '../reports/themes';

/**
 * Visual report of a site audit: a designed overview for clients, as one self-contained HTML file made of A4 pages
 * (portrait or landscape) that look the same on screen and in print. Every page is laid out to be full: the text
 * amounts are limited and measured, and charts, row heights and pictures take the space that is left.
 * With `company` it carries the agency's logo, colours and contact details;
 * without it, no company, agency or tool name appears anywhere, the file's metadata included.
 */
export interface AuditPresentationInput {
  domain: string;
  /** Client or website name for "Prepared for". */
  client: string;
  summary: AuditSummary;
  issues: AuditIssueItem[];
  runs: AuditRunListItem[];
  /** Homepage screenshots as data addresses. */
  shots?: { desktop?: string; mobile?: string };
  company: CompanyProfile | null;
  /** Short personal note under the introduction. */
  note?: string;
  allIssues: boolean;
  orientation: 'portrait' | 'landscape';
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/\s*\u2014\s*/g, ', ')
    .replace(/\u2013/g, '-')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
const n = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? 'n/a' : v.toLocaleString('en-US'));
const pl = (v: number, one: string, many = one + 's') => `${n(v)} ${v === 1 ? one : many}`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const ms = (v: number | null | undefined) => (v === null || v === undefined ? 'n/a' : v >= 1000 ? (v / 1000).toFixed(1) + ' s' : Math.round(v) + ' ms');
const hex = (v: string | undefined, d: string) => (v && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : d);
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map(v => ((v /= 255) <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const tint = (h: string, a: number) => `rgba(${rgb(h).join(',')},${a})`;
const safeImg = (u?: string) => (u && /^(https?:\/\/|data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,])/i.test(u.trim()) ? u.trim() : '');

const SEV: Record<AuditSeverity, { one: string; many: string; color: string; bg: string }> = {
  error: { one: 'Error', many: 'Errors', color: '#c81e3a', bg: '#fdecef' },
  warning: { one: 'Warning', many: 'Warnings', color: '#9a5b00', bg: '#fff3dc' },
  notice: { one: 'Notice', many: 'Notices', color: '#0b66a8', bg: '#e6f2fb' }
};
const LEVEL: Record<AuditSeverity, string> = {
  error: 'Costs visibility, traffic or trust now. Fix these first.',
  warning: 'Weakens pages or wastes crawl time. Plan these next.',
  notice: 'Small improvements that add up. Do these when time allows.'
};
const scoreColor = (s: number) => (s >= 90 ? '#0a8f5b' : s >= 70 ? '#3f7d20' : s >= 50 ? '#c77700' : '#d3263f');
const verdict = (s: number) =>
  s >= 90
    ? { t: 'In very good shape', d: 'The technical basis is strong. Fix the remaining points to keep it that way.' }
    : s >= 70
      ? { t: 'Good, with points to improve', d: 'The basis is sound. The issues in this report hold back pages that could do better in search.' }
      : s >= 50
        ? { t: 'Needs work', d: 'Several problems make it harder for search engines and visitors to use this website. Most can be fixed with a clear plan.' }
        : { t: 'Needs urgent attention', d: 'Important problems keep pages from being found or used properly. Start with the errors in this report.' };

const ring = (score: number, size: number, track: string, color: string, text: string) => {
  const c = 2 * Math.PI * 52;
  return `<svg width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="Health score ${score} of 100"><circle cx="60" cy="60" r="52" fill="none" stroke="${track}" stroke-width="9"/><circle cx="60" cy="60" r="52" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${((score / 100) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 60 60)"/><text x="60" y="67" text-anchor="middle" font-size="38" font-weight="700" fill="${text}" class="hf">${score}</text><text x="60" y="85" text-anchor="middle" font-size="10.5" fill="${text}" opacity=".7">of 100</text></svg>`;
};

/** Score history, drawn at the size it is shown. */
const trend = (pts: { d: string; s: number }[], color: string, W: number, H: number) => {
  const x = (i: number) => 34 + (i / (pts.length - 1)) * (W - 68);
  const y = (v: number) => 30 + (1 - v / 100) * (H - 64);
  const line = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(q.s).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" class="trend" role="img" aria-label="Health score over time"><defs><linearGradient id="tg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".22"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>${[0, 50, 100].map(v => `<line x1="34" x2="${W - 34}" y1="${y(v)}" y2="${y(v)}" stroke="#dfe3ec"/><text x="26" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="#5d6480">${v}</text>`).join('')}<path d="${line} L${x(pts.length - 1)} ${y(0)} L${x(0)} ${y(0)}Z" fill="url(#tg)"/><path d="${line}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>${pts
    .map((q, i) => {
      const last = i === pts.length - 1;
      return `<circle cx="${x(i).toFixed(1)}" cy="${y(q.s).toFixed(1)}" r="${last ? 7 : 5}" fill="${last ? color : '#fff'}" stroke="${color}" stroke-width="3"/><text x="${x(i).toFixed(1)}" y="${(y(q.s) - 14).toFixed(1)}" text-anchor="middle" font-size="${last ? 18 : 13}" font-weight="700" fill="#12162b" class="hf">${q.s}</text>${pts.length <= 6 || i === 0 || last ? `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i === 0 ? 'start' : last ? 'end' : 'middle'}" font-size="11.5" fill="#5d6480">${esc(i === 0 || last ? q.d : q.d.replace(/ \d{4}$/, ''))}</text>` : ''}`;
    })
    .join('')}</svg>`;
};

/** Half-circle gauge for a 0 to 100 value. */
const gauge = (v: number, label: string) => {
  const len = Math.PI * 50;
  return `<div class="gauge"><svg viewBox="0 0 120 70" role="img" aria-label="${label}: ${v} of 100"><path d="M10 62a50 50 0 0 1 100 0" fill="none" stroke="#e4e8f2" stroke-width="12" stroke-linecap="round"/><path d="M10 62a50 50 0 0 1 100 0" fill="none" stroke="${scoreColor(v)}" stroke-width="12" stroke-linecap="round" stroke-dasharray="${((v / 100) * len).toFixed(1)} ${len.toFixed(1)}"/><text x="60" y="60" text-anchor="middle" font-size="30" font-weight="700" fill="#0b0d1a" class="hf">${v}</text></svg><span>${label}</span></div>`;
};

export function buildAuditPresentation(o: AuditPresentationInput): string {
  const { summary: s, company: co, domain } = o;
  const wide = o.orientation === 'landscape';
  const br = co?.branding;
  const primary = hex(br?.primaryColor || co?.brandColor, '#101ec5');
  const accent = hex(br?.accentColor, co ? '#f5d708' : '#ffc247');
  const art = { primary, accent };
  const onPrimary = lum(primary) > 0.45 ? '#0b0d1a' : '#ffffff';
  const strong = lum(primary) > 0.45 ? '#0b0d1a' : primary; // readable on white
  const fonts = { headingFont: br?.headingFont && REPORT_FONTS[br.headingFont] ? br.headingFont : ('inter-tight' as const), bodyFont: br?.bodyFont && REPORT_FONTS[br.bodyFont] ? br.bodyFont : ('inter' as const) };
  const fontHref = fontLinkHref(fonts as never);
  const agency = (co?.name || '').trim();
  const list = s.mode === 'list';
  const shown = domain.replace(/^www\./i, '');
  const v = verdict(s.score);
  const scored = o.issues.filter(i => !i.info);
  const rank: Record<AuditSeverity, number> = { error: 0, warning: 1, notice: 2 };
  const sorted = scored.slice().sort((a, b) => rank[a.sev] - rank[b.sev] || b.count - a.count);
  const top = sorted.slice(0, 5);
  const date = day(s.finishedAt);
  const hasPrev = !!s.prevRunId && !!s.compare && s.prevScore !== null;
  /** Height left for the content of a page: page minus header band, footer and margins (px at 96 dpi). */
  const ROOM = wide ? 582 : 879;
  const footText = co ? [co.footerText?.trim() || agency, domain, date].filter(Boolean).join('  |  ') : `${domain}  |  ${date}`;

  const pill = (sev: AuditSeverity) => `<span class="pill" style="color:${SEV[sev].color};background:${SEV[sev].bg}">${SEV[sev].one}</span>`;
  const path = (u: string) => {
    try {
      const x = new URL(u);
      return x.origin === new URL(s.home).origin ? x.pathname + x.search : u;
    } catch {
      return u;
    }
  };
  const cut = (t: string, max: number) => (t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : t);
  /** Whole sentences up to a length, so nothing ends in the middle of a thought. */
  const brief = (t: string, max: number) => {
    if (t.length <= max) return t;
    const end = Math.max(...['. ', '; '].map(q => t.lastIndexOf(q, max - 1)));
    return end > 30 ? t.slice(0, end) + '.' : cut(t, max);
  };
  const pages: string[] = [];
  const page = (spot: SpotName, title: string, lead: string, body: string, cls = '') => {
    pages.push(`<section class="pg"><header class="band"><div><h2>${esc(title)}</h2>${lead ? `<p>${lead}</p>` : ''}</div>${spotArt(spot, art)}</header><div class="body ${cls}">${body}</div><footer class="pf"><span>${esc(footText)}</span><b>${pages.length + 2}</b></footer></section>`);
  };

  /* ---------------- Cover ---------------- */
  // The logo for dark backgrounds as it is, otherwise the normal logo on a white plate.
  const dark = safeImg(br?.logoDarkUrl);
  const light = safeImg(br?.logoUrl) || safeImg(co?.logoUrl);
  const logo = !co ? '' : dark ? `<img class="logo" src="${esc(dark)}" alt="${esc(agency)}">` : light ? `<span class="plate"><img class="logo" src="${esc(light)}" alt="${esc(agency)}"></span>` : agency ? `<span class="hf wordmark">${esc(agency)}</span>` : '';
  const h1 = shown.length > 34 ? 27 : shown.length > 24 ? 36 : shown.length > 16 ? 46 : 56;
  const cover = `<section class="pg cover"><div class="c-top">${logo || `<b class="hf wordmark">${list ? 'Page audit' : 'Website audit'}</b>`}<span>${esc(date)}</span></div>
<div class="c-title"><p>${list ? 'Page audit report' : 'Website audit report'}</p><h1 style="font-size:${h1}px">${esc(shown)}</h1></div>
<div class="c-art">${deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}</div>
<div class="c-score">${ring(s.score, 138, 'rgba(255,255,255,.18)', accent, '#ffffff')}<div><h2>${esc(v.t)}</h2><p>${esc(top.length ? v.d : 'No scored issues were found. Check it again after bigger changes.')}</p></div></div>
<div class="c-facts"><div><b class="hf">${n(s.pages)}</b><span>pages checked</span></div>${(['error', 'warning', 'notice'] as const).map(k => `<div><b class="hf">${n(s.counts[k])}</b><span>${(s.counts[k] === 1 ? SEV[k].one : SEV[k].many).toLowerCase()}</span></div>`).join('')}</div>
${co ? `<div class="c-foot"><div><span>Prepared for</span><b>${esc(o.client || domain)}</b></div><div><span>Prepared by</span><b>${esc([co.preparedBy, agency].filter(Boolean).join(', '))}</b></div></div>` : ''}</section>`;

  /* ---------------- At a glance ---------------- */
  const intro = co
    ? `${esc(agency || 'We')} analysed your website <b>${esc(domain)}</b> on ${esc(date)} and created this report. It shows how well search engines and visitors can use the website, what already works, and what to fix first.`
    : `This report summarises an audit of <b>${esc(domain)}</b> made on ${esc(date)}. It shows how well search engines and visitors can use the website, what already works, and what to fix first.`;
  const noteText = (o.note || '').trim();
  const js = s.js && s.js.pages > 0 ? `<p class="callout"><b>${s.js.pages >= s.js.of / 2 ? 'This website is built with JavaScript.' : `${pl(s.js.pages, 'page is', 'pages are')} built with JavaScript.`}</b> On ${n(s.js.pages)} of ${n(s.js.of)} pages the text is added in the browser and is missing from the HTML, so it could not be judged here. Search engines read such pages later and less reliably. Server-side rendering or prerendering solves this.</p>` : '';
  const partial = s.partial || s.crawl.limitHit ? `<p class="callout">Not every page was checked: ${s.partial ? 'the audit was stopped early' : `the page limit was reached and ${n(s.crawl.notCrawled)} known pages were left out`}.</p>` : '';
  const tiles = `<div class="tiles">${(['error', 'warning', 'notice'] as const)
    .map(k => `<div style="--c:${SEV[k].color};--b:${SEV[k].bg}"><span>${SEV[k].many}</span><b class="hf">${n(s.counts[k])}</b><small>${pl(s.types[k], 'kind of issue', 'kinds of issues')}</small></div>`)
    .join('')}<div style="--c:${strong};--b:${tint(primary, 0.08)}"><span>Can appear in Google</span><b class="hf">${n(s.stats.indexable)}</b><small>of ${pl(s.pages, 'checked page')}</small></div></div>`;
  const areas = [...s.categories.map(c => [c.label, c.score] as const), ...(s.categories.length % 2 ? [['Whole website', s.score] as const] : [])];
  const bars = `<div class="bars" style="--rows:${Math.ceil(areas.length / 2)}">${areas.map(([l, sc]) => `<div><span>${esc(l)}</span><b class="hf" style="color:${scoreColor(sc)}">${sc}</b><i><em style="width:${sc}%;background:${scoreColor(sc)}"></em></i></div>`).join('')}</div>`;
  const good = goodPoints(s);
  const goods = (max: number) => (good.length ? `<div><h3>What works well</h3><ul class="good${good.length < 2 ? ' one' : ''}">${good.slice(0, good.length > 1 ? Math.min(max, good.length - (good.length % 2)) : 1).map(g => `<li>${esc(g)}</li>`).join('')}</ul></div>` : '');
  const note = noteText ? `<div class="note"><b>${co ? 'Our note' : 'Note'}</b><p>${esc(noteText).replace(/\n/g, '<br>')}</p></div>` : '';
  const perLine = wide ? 72 : 100;
  const extra = (note ? noteText.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(l.length / perLine)), 0) * 21 + 58 : 0) + (js ? (wide ? 116 : 88) : 0) + (partial ? 52 : 0);
  const head = `<p class="intro">${intro}</p>${note}${js}${partial}`;
  if (extra > (wide ? 105 : 210)) {
    page('look', 'At a glance', '', `${head}${tiles.replace('"tiles"', '"tiles four"')}<div class="legend3">${(['error', 'warning', 'notice'] as const).map(k => `<p>${pill(k)} ${LEVEL[k]}</p>`).join('')}</div>`);
    page('list', 'Score by area', 'Each area is scored on its own. 100 is best.', `${bars}${goods(10)}`);
  } else if (wide) page('look', 'At a glance', '', `<div class="col">${head}${tiles}${goods(6)}</div><div class="col"><h3>Score by area</h3>${bars}</div>`, 'split');
  else page('look', 'At a glance', '', `${head}${tiles}<div class="grow"><h3>Score by area</h3>${bars}</div>${goods(extra ? 6 : 8)}`);

  /* ---------------- What to fix first ---------------- */
  const levels = `<div class="levels"><h3>What the levels mean</h3>${(['error', 'warning', 'notice'] as const).map(k => `<p>${pill(k)} ${LEVEL[k]}</p>`).join('')}</div>`;
  if (top.length)
    page(
      'fix',
      'What to fix first',
      'The most important findings, most severe first.',
      top
        .map((i, k) => {
          const ex = i.site ? [] : (i.samples || []).map(x => path(x[1])).filter(u => u.length < 70).slice(0, wide ? 1 : 2);
          return `<article class="issue"><span class="rank hf" style="background:${SEV[i.sev].color}">${k + 1}</span><div><h3>${esc(i.title)} ${pill(i.sev)} <small>${i.site ? 'whole website' : pl(i.count, 'page')}</small></h3><div class="wf"><p><b>Why it matters</b>${esc(brief(i.why, wide ? 170 : 270))}</p><p><b>How to fix it</b>${esc(brief(i.fix, wide ? 170 : 270))}</p></div>${ex.length ? `<p class="ex">For example ${ex.map(u => `<code>${esc(u)}</code>`).join(' ')}</p>` : ''}</div></article>`;
        })
        .join('') + (wide || top.length < 5 ? levels : ''),
      wide ? `grid2${top.length % 2 ? '' : ' even'}` : 'rows'
    );

  /* ---------------- Progress ---------------- */
  const pts = o.runs
    .filter(r => (r.mode || 'site') === (s.mode || 'site') && (r.listKey || '') === (o.runs.find(x => x.id === s.runId)?.listKey || '') && typeof r.score === 'number' && Date.parse(r.finishedAt || r.startedAt) <= Date.parse(s.finishedAt))
    .slice(0, 8)
    .reverse()
    .map(r => ({ d: new Date(r.finishedAt || r.startedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), s: r.score as number }));
  if (hasPrev && s.compare) {
    const delta = s.score - (s.prevScore as number);
    const max = wide ? 5 : 7;
    const neu = sorted.filter(i => i.status === 'new');
    const moved = sorted.filter(i => i.prevCount && i.prevCount !== i.count && i.status !== 'new').sort((x, y) => Math.abs(y.count - y.prevCount!) - Math.abs(x.count - x.prevCount!));
    const li = (t: string, c: string, up: boolean) => `<li class="${up ? 'up' : 'dn'}"><span>${esc(cut(t, 48))}</span><b>${c}</b></li>`;
    const col = (h: string, rows: string[], none: string) => `<div><h3>${h}</h3>${rows.length ? `<ul class="chg">${rows.slice(0, max).join('')}</ul>${rows.length > max ? `<small>and ${n(rows.length - max)} more</small>` : ''}` : `<p class="muted">${none}</p>`}</div>`;
    const rows = Math.min(max, Math.max(s.fixed.length, neu.length, 1));
    const lists = `<div class="two">${col('Fixed completely', s.fixed.map(f => li(f.title, n(f.prevCount), true)), 'No issue is completely gone yet.')}${col('New issues', neu.map(i => li(i.title, n(i.count), false)), 'No new kinds of issues. Well done.')}</div>`;
    const maxM = wide ? Math.max(0, Math.min(7, Math.floor((ROOM - 130 - (Math.min(max, s.fixed.length || 1) + Math.min(max, neu.length || 1)) * 31) / 31) - 1)) : 10;
    const mv = moved.slice(0, wide ? maxM : Math.min(maxM, moved.length - (moved.length > 1 ? moved.length % 2 : 0)));
    const change = mv.length ? `<div><h3>Better or worse <small>affected pages before and now</small></h3><ul class="chg${wide || mv.length < 2 ? '' : ' duo'}">${mv.map(i => li(i.title, `${n(i.prevCount!)} to ${n(i.count)}`, i.count < i.prevCount!)).join('')}</ul></div>` : '';
    const facts = `<div class="big3"><div><b class="hf" style="color:${delta >= 0 ? '#0a7048' : SEV.error.color}">${delta > 0 ? '+' : ''}${delta}</b><span>${s.prevScore} to ${s.score} points</span></div><div><b class="hf" style="color:#0a7048">${n(s.compare.fixedInstances)}</b><span>problems fixed</span></div><div><b class="hf" style="color:${SEV.error.color}">${n(s.compare.newInstances)}</b><span>new problems</span></div></div>`;
    const lead = `Compared with the audit of ${esc(day(s.prevFinishedAt as string))}.`;
    const listH = 30 + rows * 31 + (Math.max(s.fixed.length, neu.length) > max ? 20 : 0);
    const changeH = change ? 30 + Math.ceil(mv.length / 2) * 31 : 0;
    const chartH = pts.length > 1 ? (wide ? 440 : Math.max(200, Math.min(500, ROOM - 90 - listH - changeH - (change ? 3 : 2) * 28))) : 0;
    if (wide) page('progress', 'Progress since the last audit', lead, `<div class="col">${chartH ? trend(pts, strong, 481, chartH) : deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}${facts}</div><div class="col">${lists.replace('class="two"', 'class="stackd"')}${change}</div>`, 'split');
    else page('progress', 'Progress since the last audit', lead, `${chartH ? trend(pts, strong, 690, chartH) : ''}${facts}${lists}${change}`);
  }

  /* ---------------- Speed, Google and structure ---------------- */
  const R: Record<string, [string, string]> = { good: ['Good', '#0a7048'], ni: ['Needs work', '#9a5b00'], poor: ['Poor', '#c81e3a'] };
  const metric = (label: string, val: string, r: string | null) => `<div><span>${label}</span><b class="hf">${val}</b>${r && R[r] ? `<small style="color:${R[r][1]}">${R[r][0]}</small>` : ''}</div>`;
  const cwv = (label: string, c: AuditOriginCwv | null | undefined) =>
    c ? `<div class="cwv"><h3>${label} <span class="pill" style="color:${c.passed ? '#0a7048' : SEV.error.color};background:${c.passed ? '#e3f6ed' : SEV.error.bg}">${c.passed ? 'Passed' : 'Not passed'}</span></h3><div class="metrics">${metric('Loading (LCP)', ms(c.lcpMs), c.lcpRating)}${metric('Reaction (INP)', ms(c.inpMs), c.inpRating)}${metric('Stability (CLS)', c.cls === null ? 'n/a' : c.cls.toFixed(2), c.clsRating)}</div></div>` : '';
  const phone = cwv('Real visitors on phones', s.cwv?.origin.phone);
  const desk = cwv('Real visitors on computers', s.cwv?.origin.desktop);
  const hasPsi = !!s.cwv && (s.cwv.psiMobile !== null || s.cwv.psiDesktop !== null);
  const ix = s.indexing && s.indexing.inspected > 0 ? s.indexing : null;
  const psi = hasPsi || ix
    ? `<div class="lab">${hasPsi ? `<div><h3>PageSpeed test <small>average of ${pl(s.cwv!.psiUrls, 'page')}</small></h3><div class="gauges">${s.cwv!.psiMobile !== null ? gauge(s.cwv!.psiMobile, 'Phones') : ''}${s.cwv!.psiDesktop !== null ? gauge(s.cwv!.psiDesktop, 'Computers') : ''}</div></div>` : ''}${ix ? `<div><h3>Google index <small>${pl(ix.inspected, 'page')} looked up</small></h3><div class="ixbar"><i style="flex:${Math.max(ix.indexed, 0.001)};background:#0a8f5b"></i><i style="flex:${Math.max(ix.notIndexed, 0.001)};background:#d3263f"></i></div><p class="ixt"><b>${n(ix.indexed)}</b> in the index, <b>${n(ix.notIndexed)}</b> not. ${ix.canonicalMismatch ? `For ${pl(ix.canonicalMismatch, 'page')} Google chose another address.` : ''}</p></div>` : ''}</div>`
    : '';
  const st = s.stats.status;
  const parts = ([['2xx', 'Work', '#0a8f5b'], ['3xx', 'Redirect', '#2b7cd3'], ['4xx', 'Not found', '#e08a00'], ['5xx', 'Server error', '#d3263f'], ['blocked', 'Blocked', '#7a8299'], ['failed', 'No answer', '#3a3f55']] as const).filter(([k]) => st[k] > 0);
  const total = parts.reduce((a, [k]) => a + st[k], 0) || 1;
  const answers = `<div><h3>How the ${n(total)} checked pages answer</h3><div class="stack">${parts.map(([k, , c]) => `<i style="flex:${Math.max(st[k], total * 0.012)};background:${c}"></i>`).join('')}</div><div class="legend">${parts.map(([k, l, c]) => `<span><i style="background:${c}"></i>${l} <b>${n(st[k])}</b></span>`).join('')}</div></div>`;
  const dh = s.domainHealth;
  const facts: [string, string][] = [];
  if (s.links) {
    if (s.links.extChecked) facts.push(['Links to other websites', `${n(s.links.extChecked)} checked, ${n(s.links.extBroken)} broken`]);
    facts.push(['Broken internal links', n(s.links.intBroken)]);
  }
  if (!list) facts.push(['Pages in the sitemap', s.sitemaps.length ? n(s.stats.sitemapUrls) : 'No sitemap found']);
  if (s.stats.images.checked) facts.push(['Images', `${n(s.stats.images.checked)} checked, ${n(s.stats.images.broken + s.stats.images.large)} with a problem`]);
  facts.push(['Server response', ms(s.stats.avgTtfb)]);
  if (s.lost && s.lost.checked) facts.push(['Old addresses that lead nowhere', n(s.lost.found)]);
  if (dh?.tlsDaysLeft != null) facts.push(['HTTPS certificate', `${pl(dh.tlsDaysLeft, 'day')} left`]);
  else facts.push(['HTTPS', s.https ? 'Yes' : 'No']);
  if (dh?.domainExpiresAt) facts.push(['Domain registered until', day(dh.domainExpiresAt)]);
  if (dh && (dh.spf !== null || dh.dmarc !== null)) facts.push(['Email protection', `SPF ${dh.spf === null ? 'n/a' : dh.spf ? 'set' : 'missing'}, DMARC ${dh.dmarc === null ? 'n/a' : dh.dmarc ? 'set' : 'missing'}`]);
  const table = (f: [string, string][]) => `<table class="facts">${f.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table>`;
  const depth = list ? [] : depthList(s.stats.depth).slice(0, 8);
  const maxD = Math.max(1, ...depth);
  const speedH = (phone || desk ? 122 : 0) + (psi ? 132 : 0);
  const blocks = 2 + (phone || desk ? 1 : 0) + (psi ? 1 : 0);
  const depthH = wide ? (speedH ? Math.max(40, Math.min(190, ROOM - 86 - 122 - 34 - facts.length * 28 - 34)) : 330) : Math.max(110, Math.min(speedH ? 320 : 380, ROOM - speedH - 86 - 122 - (blocks - 1) * 30 - (speedH ? 0 : 150)));
  const steps = (h: number) => (depth.length > 1 ? `<div><h3>Clicks from the homepage</h3><div class="cols">${depth.map((d, i) => `<div><b>${n(d)}</b><i style="height:${Math.max(3, Math.round((d / maxD) * h))}px;background:${i > 4 ? '#e08a00' : strong}"></i><span>${i}</span></div>`).join('')}</div><p class="muted">Important pages should be 3 to 4 clicks away at most.</p></div>` : '');
  const factBlock = `<div class="fb"><h3>Good to know</h3>${table(facts)}</div>`;
  const speedTitle = phone || desk || hasPsi ? (ix ? 'Speed, Google and structure' : 'Speed and structure') : ix ? 'Google and structure' : 'Pages and structure';
  const speedLead = phone || desk ? 'How fast the website is for visitors, and how its pages are connected.' : 'How the pages answer and how they are connected.';
  if (wide) {
    if (speedH) page('speed', speedTitle, speedLead, `<div class="col">${phone}${desk}${psi}</div><div class="col">${answers}${depth.length > 1 ? steps(depthH) : ''}${factBlock}</div>`, 'split');
    else page('structure', speedTitle, speedLead, `<div class="col">${answers}${steps(depthH) || deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}</div><div class="col">${factBlock}${top.length ? levels : ''}</div>`, 'split');
  } else {
    const lower = depth.length > 1 ? `<div class="two">${steps(Math.max(depthH, facts.length * 31 - 92))}${factBlock}</div>` : factBlock;
    page(speedH ? 'speed' : 'structure', speedTitle, speedLead, `${phone && desk ? `<div class="two">${phone}${desk}</div>` : phone || desk}${psi}${answers}${lower}${speedH ? '' : top.length ? levels : `<div class="mid">${deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}</div>`}`);
  }

  /* ---------------- All findings ---------------- */
  // Skipped when every issue is on the page "What to fix first" already.
  if (o.allIssues && o.issues.length > top.length) {
    type Line = { h: number; html: string; head?: string };
    const cats = [...new Set([...s.categories.map(c => c.id), ...o.issues.map(i => i.cat)])];
    const perCol = wide ? 62 : 41;
    const lines = (t: string, w: number) => Math.ceil((t.length + 3) / w);
    /** 0 = titles only, 1 = with the fix, 2 = with reason and fix. */
    const build = (detail: 0 | 1 | 2): Line[] =>
      cats.flatMap(c => {
        const rows = o.issues.filter(i => i.cat === c).sort((a, b) => Number(a.info) - Number(b.info) || rank[a.sev] - rank[b.sev] || b.count - a.count);
        const label = s.categories.find(x => x.id === c)?.label || AUDIT_CATEGORY_LABELS[c] || c;
        return rows.map((i, k) => {
          const sub = [detail === 2 ? brief(i.why, 140) : '', detail ? brief(i.fix, 125) : ''].filter(Boolean);
          return {
            h: 10 + lines(i.title, perCol) * 17 + sub.reduce((a, t) => a + lines(t, perCol + 4) * 16.2, 0),
            head: k === 0 ? label : undefined,
            html: `<li><i style="background:${i.info ? '#a3aac0' : SEV[i.sev].color}"></i><span>${esc(i.title)}${sub.map(t => `<small>${esc(t)}</small>`).join('')}</span><b>${i.site ? 'site' : n(i.count)}</b></li>`
          };
        });
      });
    const HEAD = 40;
    const cap = ROOM - 36;
    const plan = (detail: 0 | 1 | 2) => {
      const l = build(detail);
      // Fill column after column up to a limit, then lower the limit as far as the same number of pages allows: even columns.
      const split = (limit: number) => {
        const cols: Line[][] = [[]];
        let used = 0;
        for (const x of l) {
          const need = x.h + (x.head || !cols[cols.length - 1].length ? HEAD : 0);
          if (cols[cols.length - 1].length && used + need > limit) {
            cols.push([]);
            used = 0;
          }
          used += x.h + (x.head || !cols[cols.length - 1].length ? HEAD : 0);
          cols[cols.length - 1].push(x);
        }
        return cols;
      };
      const sheets = Math.ceil(split(cap).length / 2);
      let limit = cap;
      while (limit > 80 && split(limit - 8).length <= sheets * 2) limit -= 8;
      return { cols: split(limit), sheets, fill: limit / cap };
    };
    const plans = ([0, 1, 2] as const).map(plan);
    const best = plans.slice(1).reduce((x, y) => (y.sheets <= Math.max(2, plans[0].sheets + 1) && y.fill > x.fill + 0.03 ? y : x), plans[1].sheets <= Math.max(3, plans[0].sheets + 1) ? plans[1] : plans[0]);
    let label = '';
    const columns = best.cols.map(c => `<ul class="find">${c.map((x, k) => {
      if (x.head) label = x.head;
      return `${x.head || !k ? `<li class="h"><h3>${esc(label)}${x.head ? '' : ' <small>continued</small>'}</h3></li>` : ''}${x.html}`;
    }).join('')}</ul>`);
    for (let k = 0; k < columns.length; k += 2)
      page(
        'list',
        k ? 'All findings, continued' : 'All findings',
        k ? 'More findings by area.' : `${pl(scored.length, 'kind of issue', 'kinds of issues')}${o.issues.length > scored.length ? ` and ${pl(o.issues.length - scored.length, 'note')} that ${o.issues.length - scored.length === 1 ? 'does' : 'do'} not affect the score` : ''}.`,
        `<div class="legend">${(['error', 'warning', 'notice'] as const).map(q => `<span><i style="background:${SEV[q].color}"></i>${SEV[q].one}</span>`).join('')}<span><i style="background:#a3aac0"></i>Information</span><span class="muted">The number shows how many pages are affected.</span></div><div class="two grow">${columns[k]}${columns[k + 1] || ''}</div>`,
        'top'
      );
  }

  /* ---------------- Next steps ---------------- */
  const kinds = (['error', 'warning', 'notice'] as const).filter(k => sorted.some(i => i.sev === k)).length;
  const step = (t: string, sub: string, sev: AuditSeverity) => {
    const it = sorted.filter(i => i.sev === sev);
    const max = wide ? (kinds > 2 ? 6 : 10) : kinds > 2 ? 8 : 14;
    return it.length ? `<div class="step" style="--c:${SEV[sev].color};--b:${SEV[sev].bg}"><div><h3>${t}</h3><p>${sub}</p></div><ul>${it.slice(0, max).map((i, k) => `<li>${esc(cut(k === max - 1 && it.length > max ? `and ${n(it.length - max + 1)} more` : i.title, 50))}</li>`).join('')}</ul></div>` : '';
  };
  const plan = [step('Now', 'Errors cost visibility or visitors.', 'error'), step('Next', 'Plan warnings for the coming weeks.', 'warning'), step('Later', 'Notices are polish.', 'notice')].filter(Boolean);
  if (kinds < 3 || (!wide && !co))
    plan.push(`<div class="step" style="--c:${lum(primary) > 0.45 ? '#0b0d1a' : primary};--b:${tint(primary, 0.08)}"><div><h3>Then</h3><p>Check the result.</p></div><ul><li>Repeat the audit after the fixes</li><li>Compare the new score with ${s.score} of 100</li><li>Look for new problems</li><li>Ask Google to crawl the fixed pages again</li></ul></div>`);
  const site = (co?.website || '').trim();
  const contact = co
    ? (
        [
          ['Email', co.email, co.email ? `mailto:${co.email}` : ''],
          ['Phone', co.phone, co.phone ? `tel:${co.phone.replace(/[^\d+]/g, '')}` : ''],
          ['Website', site.replace(/^https?:\/\//i, '').replace(/\/$/, ''), site ? (/^https?:\/\//i.test(site) ? site : 'https://' + site) : ''],
          ['Address', co.address, '']
        ] as [string, string, string][]
      ).filter(([, t]) => (t || '').trim())
    : [];
  const panel = co
    ? `<div class="end"><div><h2>Questions about this report?</h2><p>We are happy to explain the findings and help with the fixes.</p><dl>${agency ? `<div class="wide"><dt>${esc(co.preparedBy || 'Your contact')}</dt><dd>${esc(agency)}</dd></div>` : ''}${contact.map(([l, t, h]) => `<div${l === 'Address' ? ' class="wide"' : ''}><dt>${l}</dt><dd>${h ? `<a href="${esc(h)}">${esc(t)}</a>` : esc(t)}</dd></div>`).join('')}</dl></div>${deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}</div>`
    : `<div class="end"><div><h2>Repeat the audit after the fixes</h2><p>A new audit shows which problems are gone, whether new ones appeared and how the score moved. Once a month is a good rhythm for most websites, and right after every relaunch.</p></div>${deviceArt({ desktop: o.shots?.desktop, mobile: o.shots?.mobile, ...art })}</div>`;
  page('route', 'Recommended next steps', 'Work from top to bottom, then repeat the audit.', `${kinds ? '' : '<div class="allgood"><h3>Nothing urgent to do</h3><p>No scored issues were found. Check the website again after bigger changes, for example a relaunch or a new shop system.</p></div>'}${plan.join('')}${panel}`, 'steps');

  const bf = REPORT_FONTS[fonts.bodyFont].css;
  const hf = REPORT_FONTS[fonts.headingFont].css;
  const W = wide ? '297mm' : '210mm';
  const H = wide ? '210mm' : '297mm';
  const css = `*{box-sizing:border-box;margin:0;padding:0}html{-webkit-text-size-adjust:100%}body{font:400 13px/1.55 ${bf};color:#2b3047;background:#e4e7f0;-webkit-print-color-adjust:exact;print-color-adjust:exact}h1,h2,h3,.hf{font-family:${hf};color:#0b0d1a;letter-spacing:0;word-spacing:.07em;font-weight:700}h3{font-size:16px;line-height:1.35}h3 small{font:500 12px/1 ${bf};color:#5d6480;white-space:nowrap}ul{list-style:none}img,svg{display:block;max-width:100%}a{color:inherit}.muted{color:#5d6480;font-size:12px}
.pg{width:${W};min-height:${H};margin:0 auto;background:#fff;display:flex;flex-direction:column;position:relative;overflow:hidden}.band{background:${tint(primary, 0.075)};padding:${wide ? '18px' : '26px'} 52px;display:flex;align-items:center;justify-content:space-between;gap:30px;flex:none}.band h2{font-size:${wide ? 29 : 31}px;line-height:1.15}.band p{font-size:14px;margin-top:7px;color:#3d4460;max-width:66ch}.band svg{width:${wide ? 132 : 156}px;flex:none}.body{flex:1;padding:26px 52px 18px;display:flex;flex-direction:column;justify-content:space-between;gap:${wide ? 14 : 20}px}.body.top{justify-content:flex-start;gap:14px}.grow{flex:1;display:flex;flex-direction:column}.two.grow{display:grid}.split{display:grid;grid-template-columns:1fr 1fr;gap:0 56px;align-items:stretch}.col{display:flex;flex-direction:column;justify-content:space-between;gap:16px;min-width:0}.col+.col{position:relative}.col+.col:before{content:"";position:absolute;left:-28px;top:0;bottom:0;border-left:1px solid #dfe3ec}.stackd{display:flex;flex-direction:column;justify-content:space-around;gap:20px;flex:1}.two{display:grid;grid-template-columns:1fr 1fr;gap:0 44px}.pf{flex:none;margin:0 52px;padding:11px 0 15px;border-top:1px solid #dfe3ec;display:flex;justify-content:space-between;font-size:11px;color:#5d6480;white-space:pre-wrap}.pf b{color:#0b0d1a}
.cover{background:#0b0d1a;color:#d3d7e6;padding:44px 52px 40px;display:grid;${wide ? `grid-template:auto 1fr auto auto auto/1fr 1.05fr;grid-template-areas:"top top" "title art" "score art" "facts facts" "foot foot";gap:18px 40px` : 'grid-template:auto auto 1fr auto auto auto/1fr;gap:26px'}}.cover:before{content:"";position:absolute;${wide ? 'right:-150px;top:-190px;width:720px;height:720px' : 'right:-190px;top:120px;width:640px;height:640px'};border-radius:50%;background:${primary}}.cover>*{position:relative;z-index:1}.c-top{${wide ? 'grid-area:top;' : ''}display:flex;justify-content:space-between;align-items:center;gap:20px;min-height:52px;color:#fff;font-weight:600;font-size:14px}.logo{max-height:46px;max-width:220px}.plate{background:#fff;border-radius:12px;padding:10px 16px}.wordmark{color:#fff;font-size:21px}.c-title{${wide ? 'grid-area:title;align-self:end' : 'padding-top:20px'}}.c-title p{color:${accent};font-weight:600;font-size:17px;margin-bottom:8px}.c-title h1{color:#fff;line-height:1.08;overflow-wrap:anywhere;max-width:620px}.c-art{${wide ? 'grid-area:art' : ''};align-self:center;justify-self:${wide ? 'end' : 'center'};width:${wide ? 520 : 590}px;max-width:100%}.c-score{${wide ? 'grid-area:score;' : ''}display:flex;align-items:center;gap:26px;max-width:600px}.c-score svg{flex:none}.c-score h2{color:#fff;font-size:25px;line-height:1.2;margin-bottom:6px}.c-score p{font-size:14px}.c-facts{${wide ? 'grid-area:facts;' : ''}display:grid;grid-template-columns:repeat(4,1fr);border-top:1px solid rgba(255,255,255,.2);padding-top:18px}.c-facts b{display:block;color:#fff;font-size:30px;line-height:1.1}.c-foot{${wide ? 'grid-area:foot;' : ''}display:grid;grid-template-columns:repeat(4,1fr)}.c-foot div{grid-column:span 2}.c-foot span{display:block;font-size:12px}.c-foot b{color:#fff;font-size:15px}
.intro{font-size:${wide ? 14.5 : 16}px;line-height:1.6;color:#12162b}.note{background:${tint(accent, 0.18)};border-radius:14px;padding:14px 18px}.note b{color:#0b0d1a}.callout{background:#f4f6fb;border-radius:14px;padding:13px 18px}.tiles{display:grid;grid-template-columns:repeat(${wide ? 2 : 4},1fr);gap:12px}.tiles.four{grid-template-columns:repeat(4,1fr)}.tiles div{background:var(--b);border-radius:14px;padding:${wide ? '11px 16px' : '15px 16px'}}.tiles span{display:block;font-weight:600;color:var(--c);font-size:12.5px}.tiles b{display:block;font-size:${wide ? 27 : 32}px;line-height:1.2}.tiles small{font-size:12px;color:#4b526b}.legend3{display:grid;gap:${wide ? 8 : 14}px;font-size:14px}.levels p,.legend3 p{line-height:1.6}
.bars{display:grid;grid-template-columns:1fr 1fr;grid-auto-flow:column;grid-template-rows:repeat(var(--rows),1fr);gap:${wide ? '6px 28px' : '8px 44px'};flex:1;margin-top:10px}.bars>div{display:grid;grid-template-columns:1fr auto;align-content:center;gap:0 10px;min-height:33px}.bars span{font-size:${wide ? 12 : 13}px;color:#12162b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bars b{font-size:15px;line-height:1.3}.bars i{grid-column:1/-1;height:8px;background:#e9ecf4;border-radius:9px;overflow:hidden;margin-top:3px}.bars em{display:block;height:100%;border-radius:9px}.good{display:grid;grid-template-columns:1fr 1fr;gap:${wide ? '6px 20px' : '9px 44px'};margin-top:10px}.good.one{grid-template-columns:1fr}.good li{position:relative;padding-left:26px;line-height:1.4}.good li:before{content:"";position:absolute;left:0;top:0;width:18px;height:18px;border-radius:50%;background:#0a8f5b}.good li:after{content:"";position:absolute;left:5px;top:5px;width:7px;height:4px;border:solid #fff;border-width:0 0 2px 2px;transform:rotate(-45deg)}
.pill{display:inline-block;font:600 11.5px/1 ${bf};padding:4px 9px;border-radius:99px;white-space:nowrap;vertical-align:1.5px}.rows{gap:0;padding-top:12px;padding-bottom:6px}.issue{display:grid;grid-template-columns:38px 1fr;gap:18px;align-content:center}.rows .issue{flex:1 1 0;border-bottom:1px solid #dfe3ec;padding:8px 0}.rows .issue:last-child{border:0}.rank{width:38px;height:38px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:17px;color:#fff}.issue h3{font-size:${wide ? 15.5 : 17}px}.wf{display:grid;grid-template-columns:1fr 1fr;gap:6px 26px;margin-top:6px}.wf p{font-size:${top.length < 5 ? 14 : wide ? 12 : 12.5}px;line-height:1.5}.wf b{display:block;color:#0b0d1a}.ex{font-size:12px;color:#5d6480;margin-top:7px}code{font:500 11.5px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#eef1f7;color:#2b3047;border-radius:6px;padding:2px 7px;overflow-wrap:anywhere}.grid2{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:1fr;gap:10px 48px}.grid2 .issue,.grid2 .levels{align-content:start;border-top:1px solid #dfe3ec;padding-top:14px}.grid2>:nth-child(-n+2){border-top:0}.levels{display:grid;gap:10px;align-content:center}.rows .levels{flex:1;font-size:14px}.grid2:not(.even) .levels{grid-column:auto}.grid2.even .levels{grid-column:1/-1}.allgood{background:#e9f7f0;border-radius:18px;padding:34px 36px}.allgood h3{font-size:24px;margin-bottom:6px}.allgood p{font-size:15px}
.big3{display:grid;grid-template-columns:repeat(3,1fr);background:#f4f6fb;border-radius:16px;padding:16px 0}.big3 div{padding:0 22px}.big3 div+div{border-left:1px solid #d5dae8}.big3 b{display:block;font-size:${wide ? 28 : 34}px;line-height:1.15}.chg{margin-top:6px}.duo{display:grid;grid-template-columns:1fr 1fr;gap:0 44px}.chg li{display:flex;gap:10px;align-items:baseline;padding:5px 0;border-bottom:1px solid #eceff6}.chg li:before{content:"";width:9px;height:9px;border-radius:50%;flex:none}.chg .up:before{background:#0a8f5b}.chg .dn:before{background:#d3263f}.chg span{flex:1}.chg b{color:#0b0d1a;white-space:nowrap}
.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-top:10px;background:#f4f6fb;border-radius:14px;padding:13px 16px}.metrics span{display:block;font-size:11.5px;color:#4b526b;white-space:nowrap}.metrics b{display:block;font-size:21px;line-height:1.3}.metrics small{font-weight:600;font-size:12px}.lab{display:flex;gap:44px;align-items:flex-start}.lab>div{flex:1}.gauges{display:flex;gap:26px;margin-top:10px}.gauge{width:140px;text-align:center;font-size:12px;color:#4b526b}.ixbar,.stack{display:flex;gap:3px;height:22px;border-radius:11px;overflow:hidden;margin:12px 0 10px}.ixt{font-size:13px}.legend{display:flex;flex-wrap:wrap;gap:4px 20px;font-size:12.5px}.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:7px}.legend b{color:#0b0d1a}.cols{display:flex;align-items:flex-end;gap:10px;margin:10px 0 8px}.cols div{flex:1;text-align:center;font-size:12px;min-width:0}.cols b{display:block;color:#0b0d1a}.cols i{display:block;border-radius:6px 6px 0 0}.cols span{display:block;color:#5d6480;border-top:1px solid #cfd5e4;padding-top:3px}.fb{display:flex;flex-direction:column}.two>.fb .facts,.split .fb .facts{flex:1}.split .fb{flex:1}.facts{width:100%;border-collapse:collapse;margin-top:6px}.mid{width:560px;max-width:100%;align-self:center}.facts td{padding:${wide ? 4 : 6}px 0;border-bottom:1px solid #eceff6;font-size:12.5px}.facts td:last-child{text-align:right;font-weight:600;color:#0b0d1a}.facts tr:last-child td{border:0}
.top h3{font-size:14.5px;line-height:1.3}.find{display:flex;flex-direction:column;min-width:0}.find li{flex:1 1 auto;max-height:104px;display:grid;grid-template-columns:9px 1fr auto;gap:10px;align-content:center;border-bottom:1px solid #eceff6;font-size:12.5px;line-height:1.35;padding:4px 0}.find .h{flex:none;display:block;padding:14px 0 4px;border-bottom:2px solid #0b0d1a}.find .h:first-child{padding-top:0}.find i{width:9px;height:9px;border-radius:50%;margin-top:4px}.find b{color:#0b0d1a;font-weight:600}.find h3 small{display:inline;font-size:12px}.find span small{display:block;color:#5d6480;font-size:11.5px;line-height:1.4}
.steps{gap:${wide ? 9 : 12}px;${wide ? 'padding-top:18px;' : ''}justify-content:flex-start}.step{display:grid;grid-template-columns:${wide ? 190 : 170}px 1fr;background:var(--b);border-radius:16px;overflow:hidden}.step>div{background:var(--c);padding:16px 20px;display:flex;flex-direction:column;justify-content:center}.step h3{color:#fff;font-size:23px}.step p{color:#fff;font-size:12.5px;line-height:1.4}.step ul{columns:2;column-gap:26px;padding:${wide ? 9 : 15}px 22px}.step li{padding:3px 0 3px 15px;position:relative;break-inside:avoid;font-size:12.5px;line-height:1.4;color:#12162b}.step li:before{content:"";position:absolute;left:0;top:10px;width:6px;height:6px;border-radius:50%;background:var(--c)}.end{flex:1;margin:${wide ? 4 : 10}px -52px -18px;background:#0b0d1a;color:#d3d7e6;padding:${wide ? '14px' : '30px'} 52px;display:grid;grid-template-columns:1fr ${wide ? 250 : 270}px;gap:36px;align-items:center;position:relative;overflow:hidden}.end:before{content:"";position:absolute;right:-110px;top:50%;width:470px;height:470px;margin-top:-235px;border-radius:50%;background:${primary}}.end>*{position:relative}.end h2{color:#fff;font-size:${wide ? 23 : 27}px;line-height:1.2;margin-bottom:6px}.end dl{display:grid;grid-template-columns:auto auto;justify-content:start;gap:${wide ? '7px 40px' : '12px 40px'};margin-top:${wide ? 11 : 20}px}.end .wide{grid-column:1/-1}.end dt{font-size:11.5px;color:#aab1c8}.end dd{color:#fff;font-weight:600;overflow-wrap:anywhere}.steps+.pf{border:0;margin:0;padding:11px 52px 15px;background:#0b0d1a;color:#aab1c8}.steps+.pf b{color:#fff}
.toolbar{position:fixed;right:18px;bottom:18px;z-index:9}.toolbar button{font:600 14px/1 ${bf};padding:14px 20px;border:0;border-radius:12px;background:${accent};color:${lum(accent) > 0.35 ? '#0b0d1a' : '#fff'};cursor:pointer;box-shadow:0 8px 24px rgba(11,13,26,.3)}
@page{size:A4 ${o.orientation};margin:0}@media print{body{background:#fff}.toolbar{display:none}.pg{break-after:page;break-inside:avoid}.pg:last-of-type{break-after:auto}}
@media screen{main{padding:26px 0;display:grid;gap:26px;justify-content:center}.pg{border-radius:6px;box-shadow:0 14px 44px rgba(11,13,26,.16)}}@media screen and (min-width:${wide ? 1300 : 990}px){main{zoom:${wide ? 1.12 : 1.18}}}${wide ? '@media screen and (min-width:821px) and (max-width:1160px){main{zoom:.8}}' : ''}
@media screen and (max-width:820px){main{display:block;padding:0}.pg{width:auto;min-height:0;border-radius:0;box-shadow:none}.band{padding:22px 20px;gap:14px}.band h2{font-size:25px}.band svg{width:96px}.body{padding:22px 20px;gap:22px}.split,.two,.grid2,.wf,.good,.lab,.bars,.step,.end,.cover{grid-template-columns:minmax(0,1fr)}.split,.two,.grid2{gap:24px}.col+.col:before{display:none}.lab{flex-direction:column;gap:24px}.lab>div{width:100%}.bars{grid-auto-flow:row;grid-template-rows:none}.tiles{grid-template-columns:1fr 1fr}.rows .issue{max-height:none;flex:none;padding:18px 0}.issue{grid-template-columns:32px minmax(0,1fr);gap:12px}.rank{width:32px;height:32px}.grid2{grid-auto-rows:auto}.step ul{columns:1}.end{margin:0 -20px -22px;padding:30px 20px}.end svg{max-width:300px}.pf,.steps+.pf{margin:0;padding:12px 20px}.trend text{font-size:19px}.trend .hf{font-size:24px}.cover:before{width:420px;height:420px;right:-190px;top:90px}.cover{display:flex;padding:26px 20px 30px;gap:24px}.c-title h1{font-size:${Math.min(h1, 34)}px!important}.c-foot div,.c-foot{display:block}.c-foot div+div{margin-top:10px}.c-facts{grid-template-columns:1fr 1fr;gap:14px 0}.c-score{align-items:flex-start;gap:16px}.c-score svg{width:96px;height:96px}.big3 div{padding:0 12px}.big3 b{font-size:24px}.duo,.tiles.four{grid-template-columns:minmax(0,1fr)}.tiles.four{grid-template-columns:1fr 1fr}.find li{max-height:none}.find+.find{margin-top:14px}.metrics{padding:12px;gap:8px}.metrics span{white-space:normal}.c-art{width:100%}}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(`${list ? 'Page' : 'Website'} audit ${domain}${co && agency ? `, ${agency}` : ''}`)}</title>${fontHref ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(fontHref)}">` : ''}<style>${css}</style></head><body><main>${cover}${pages.join('')}</main><div class="toolbar"><button type="button" onclick="window.print()">Print or save as PDF</button></div></body></html>`;
}
