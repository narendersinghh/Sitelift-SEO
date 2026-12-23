import type { CompanyProfile } from '../../types';
import type { AuditIssueItem, AuditOriginCwv, AuditRunListItem, AuditSeverity, AuditSummary } from '../../types/audit';
import { depthList } from './ui';
import { AUDIT_CATEGORY_LABELS } from '../../services/auditReport';
import { REPORT_FONTS, fontLinkHref } from '../reports/themes';

/**
 * Presentation report of a site audit: a designed overview for clients, as one self-contained HTML file that also
 * prints to A4 (portrait or landscape). With `company` it carries the agency's logo, colours and contact details;
 * without it, no company, agency or tool name appears anywhere, the file's metadata included.
 */
export interface AuditPresentationInput {
  domain: string;
  /** Client or website name for "Prepared for". */
  client: string;
  summary: AuditSummary;
  issues: AuditIssueItem[];
  runs: AuditRunListItem[];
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

const trend = (pts: { d: string; s: number }[], color: string) => {
  const W = 340;
  const H = 130;
  const x = (i: number) => 26 + (i / (pts.length - 1)) * (W - 52);
  const y = (s: number) => 24 + (1 - s / 100) * (H - 52);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.s).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Health score over time"><line x1="26" x2="${W - 26}" y1="${y(0)}" y2="${y(0)}" stroke="#dfe3ec"/><path d="${line} L${x(pts.length - 1)} ${y(0)} L${x(0)} ${y(0)}Z" fill="${tint(color, 0.08)}"/><path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>${pts
    .map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p.s).toFixed(1)}" r="4" fill="#fff" stroke="${color}" stroke-width="2.5"/><text x="${x(i).toFixed(1)}" y="${(y(p.s) - 10).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#12162b">${p.s}</text>${i === 0 || i === pts.length - 1 ? `<text x="${x(i).toFixed(1)}" y="${H - 6}" text-anchor="${i ? 'end' : 'start'}" font-size="11" fill="#5d6480">${esc(p.d)}</text>` : ''}`)
    .join('')}</svg>`;
};

export function buildAuditPresentation(o: AuditPresentationInput): string {
  const { summary: s, company: co, domain } = o;
  const br = co?.branding;
  const primary = hex(br?.primaryColor || co?.brandColor, '#101ec5');
  const accent = hex(br?.accentColor, co ? '#f5d708' : '#8ea2ff');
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
  const date = day(s.finishedAt);
  const hasPrev = !!s.prevRunId && !!s.compare && s.prevScore !== null;

  /* Logo: the dark-background version as it is, otherwise the normal logo on a white plate. */
  const dark = safeImg(br?.logoDarkUrl);
  const light = safeImg(br?.logoUrl) || safeImg(co?.logoUrl);
  const coverLogo = !co ? '' : dark ? `<img class="logo" src="${esc(dark)}" alt="${esc(agency)}">` : light ? `<span class="plate"><img class="logo" src="${esc(light)}" alt="${esc(agency)}"></span>` : agency ? `<span class="hf wordmark">${esc(agency)}</span>` : '';

  const pill = (sev: AuditSeverity) => `<span class="pill" style="color:${SEV[sev].color};background:${SEV[sev].bg}">${SEV[sev].one}</span>`;
  const url = (u: string) => {
    try {
      const x = new URL(u);
      return x.origin === new URL(s.home).origin ? x.pathname + x.search : u;
    } catch {
      return u;
    }
  };
  let no = 0;
  const section = (title: string, lead: string, body: string, cls = '') => `<section class="sec ${cls}"><header><span class="no hf">${String(++no).padStart(2, '0')}</span><div><h2>${esc(title)}</h2>${lead ? `<p class="lead">${lead}</p>` : ''}</div></header>${body}</section>`;

  /* ---------------- Cover ---------------- */
  const cover = `<section class="cover"><div class="cover-top">${coverLogo || '<span></span>'}<span class="cover-date">${esc(date)}</span></div>
<div class="cover-mid"><p class="eyebrow">${list ? 'Page audit report' : 'Website audit report'}</p><h1>${esc(shown)}</h1><div class="cover-score">${ring(s.score, 168, 'rgba(255,255,255,.16)', accent, '#ffffff')}<div><p class="verdict hf">${esc(v.t)}</p><p>${esc(v.d)}</p></div></div></div>
<div class="cover-facts"><div><b class="hf">${n(s.pages)}</b><span>URLs checked</span></div>${(['error', 'warning', 'notice'] as const).map(k => `<div><b class="hf">${n(s.counts[k])}</b><span>${SEV[k].many}</span></div>`).join('')}</div>
${co ? `<div class="cover-foot"><div><span>Prepared for</span><b>${esc(o.client || domain)}</b></div><div><span>Prepared by</span><b>${esc([co.preparedBy, agency].filter(Boolean).join(', '))}</b></div></div>` : ''}</section>`;

  /* ---------------- 1. Summary ---------------- */
  const intro = co
    ? `${esc(agency || 'We')} analysed your website <b>${esc(domain)}</b> on ${esc(date)} and created this report. It shows how well search engines and visitors can use the website, what already works, and what to fix first.`
    : `This report summarises an audit of <b>${esc(domain)}</b> made on ${esc(date)}. It shows how well search engines and visitors can use the website, what already works, and what to fix first.`;
  const good: string[] = [];
  if (s.https && !scored.some(i => i.cat === 'security' && i.sev !== 'notice')) good.push('The website uses HTTPS without security problems');
  if (s.cwv?.origin.phone?.passed) good.push('Real visitors on phones get a fast experience (Core Web Vitals passed)');
  if (s.sitemaps.length && !scored.some(i => i.cat === 'sitemaps' && i.sev !== 'notice')) good.push('The XML sitemap is present and clean');
  if (s.stats.status['5xx'] === 0) good.push('No page answers with a server error');
  if (s.stats.status['4xx'] === 0) good.push('No broken pages were found');
  if (s.links && s.links.extChecked > 0 && s.links.extBroken === 0) good.push('No broken links to other websites were found');
  const quiet = s.categories.filter(c => c.issues === 0 && !['sitemaps', 'security', 'performance'].includes(c.id)).map(c => c.label);
  if (quiet.length) good.push(`No issues in: ${quiet.join(', ')}`);
  const pts = o.runs
    .filter(r => (r.mode || 'site') === (s.mode || 'site') && typeof r.score === 'number' && Date.parse(r.finishedAt || r.startedAt) <= Date.parse(s.finishedAt))
    .slice(0, 8)
    .reverse()
    .map(r => ({ d: day(r.finishedAt || r.startedAt), s: r.score as number }));
  const delta = hasPrev ? s.score - (s.prevScore as number) : 0;
  const js = s.js && s.js.pages > 0 ? `<div class="callout"><b>${s.js.pages >= s.js.of / 2 ? 'This website is built with JavaScript.' : `${pl(s.js.pages, 'page is', 'pages are')} built with JavaScript.`}</b> On ${n(s.js.pages)} of ${n(s.js.of)} pages the text is added in the browser and is missing from the HTML. Search engines can read such pages later and less reliably, and this audit could not judge their texts. Server-side rendering or prerendering solves this.</div>` : '';
  const partial = s.partial || s.crawl.limitHit ? `<div class="callout">Not every page was checked: ${s.partial ? 'the audit was stopped early' : `the page limit was reached and ${n(s.crawl.notCrawled)} known URLs were left out`}.</div>` : '';
  const summary = section(
    'Summary',
    '',
    `<p class="intro">${intro}</p>${o.note?.trim() ? `<p class="note">${esc(o.note.trim()).replace(/\n/g, '<br>')}</p>` : ''}
<div class="tiles">${(['error', 'warning', 'notice'] as const).map(k => `<div class="tile" style="border-top-color:${SEV[k].color}"><span>${SEV[k].many}</span><b class="hf">${n(s.counts[k])}</b><small>${pl(s.types[k], 'kind of issue', 'kinds of issues')}</small></div>`).join('')}<div class="tile" style="border-top-color:${strong}"><span>Can appear in Google</span><b class="hf">${n(s.stats.indexable)}</b><small>of ${pl(s.pages, 'checked URL')}</small></div></div>${js}${partial}
<div class="two areas"><div class="box"><h3>Score by area</h3><div class="bars">${s.categories
      .map(c => `<div class="bar"><div><span>${esc(c.label)}</span><b style="color:${scoreColor(c.score)}">${c.score}</b></div><i><em style="width:${c.score}%;background:${scoreColor(c.score)}"></em></i></div>`)
      .join('')}</div></div><div><div class="box good"><h3>What works well</h3>${good.length ? `<ul>${good.map(g => `<li>${esc(g)}</li>`).join('')}</ul>` : '<p>Every area has points to improve. Start with the next section.</p>'}</div>${pts.length > 1 ? `<div class="box"><h3>Health score over time${hasPrev && delta ? ` <span class="pill" style="color:${delta > 0 ? '#0a7048' : SEV.error.color};background:${delta > 0 ? '#e3f6ed' : SEV.error.bg}">${delta > 0 ? '+' : ''}${delta}</span>` : ''}</h3>${trend(pts, strong)}</div>` : ''}</div></div>`
  );

  /* ---------------- 2. What to fix first ---------------- */
  const top = sorted.slice(0, 5);
  const first = top.length
    ? section(
        'What to fix first',
        'The most important findings, most severe first.',
        top
          .map((i, k) => {
            const ex = i.site ? [] : (i.samples || []).slice(0, 3).map(x => url(x[1]));
            return `<article class="issue"><div class="rank hf" style="background:${SEV[i.sev].bg};color:${SEV[i.sev].color}">${k + 1}</div><div><h3>${esc(i.title)} ${pill(i.sev)} <span class="count">${i.site ? 'whole website' : pl(i.count, 'page')}</span></h3><dl><div><dt>Why it matters</dt><dd>${esc(i.why)}</dd></div><div><dt>How to fix it</dt><dd>${esc(i.fix)}</dd></div></dl>${ex.length ? `<p class="ex"><span>For example</span> ${ex.map(u => `<code>${esc(u)}</code>`).join(' ')}</p>` : ''}</div></article>`;
          })
          .join('')
      )
    : section('What to fix first', '', '<div class="callout ok">No scored issues were found. Repeat the audit after bigger changes to the website.</div>');

  /* ---------------- 3. Changes ---------------- */
  let changes = '';
  if (hasPrev && s.compare) {
    const neu = sorted.filter(i => i.status === 'new').slice(0, 8);
    const fx = s.fixed.slice(0, 8);
    const li = (sev: AuditSeverity, t: string, c: number) => `<li><i style="background:${SEV[sev].color}"></i>${esc(t)} <small>${n(c)}</small></li>`;
    changes = section(
      'What changed since the last audit',
      `Compared with the audit of ${esc(day(s.prevFinishedAt as string))}.`,
      `<div class="tiles"><div class="tile" style="border-top-color:${strong}"><span>Health score</span><b class="hf">${s.prevScore} <s>to</s> ${s.score}</b><small>${delta > 0 ? 'better by ' + delta : delta < 0 ? 'lower by ' + -delta : 'no change'}</small></div><div class="tile" style="border-top-color:#0a8f5b"><span>Problems fixed</span><b class="hf">${n(s.compare.fixedInstances)}</b><small>${pl(s.compare.fixedTypes, 'issue')} gone completely</small></div><div class="tile" style="border-top-color:${SEV.error.color}"><span>New problems</span><b class="hf">${n(s.compare.newInstances)}</b><small>${pl(s.compare.newTypes, 'new kind of issue', 'new kinds of issues')}</small></div></div><div class="two">${fx.length ? `<div class="box good"><h3>Fixed</h3><ul class="dots">${fx.map(f => li(f.sev, f.title, f.prevCount)).join('')}</ul></div>` : ''}${neu.length ? `<div class="box"><h3>New</h3><ul class="dots">${neu.map(i => li(i.sev, i.title, i.count)).join('')}</ul></div>` : ''}</div>`
    );
  }

  /* ---------------- 4. Speed, indexing, structure ---------------- */
  const R: Record<string, [string, string]> = { good: ['Good', '#0a7048'], ni: ['Needs work', '#9a5b00'], poor: ['Poor', '#c81e3a'] };
  const metric = (label: string, val: string, r: string | null) => `<div class="metric"><span>${label}</span><b class="hf">${val}</b>${r && R[r] ? `<small style="color:${R[r][1]}">${R[r][0]}</small>` : ''}</div>`;
  const cwv = (label: string, c: AuditOriginCwv | null | undefined) =>
    c ? `<div class="box"><h3>${label} <span class="pill" style="color:${c.passed ? '#0a7048' : SEV.error.color};background:${c.passed ? '#e3f6ed' : SEV.error.bg}">${c.passed ? 'Passed' : 'Not passed'}</span></h3><div class="metrics">${metric('Loading (LCP)', ms(c.lcpMs), c.lcpRating)}${metric('Reaction (INP)', ms(c.inpMs), c.inpRating)}${metric('Stability (CLS)', c.cls === null ? 'n/a' : c.cls.toFixed(2), c.clsRating)}</div></div>` : '';
  const psi = s.cwv && (s.cwv.psiMobile !== null || s.cwv.psiDesktop !== null) ? `<div class="box"><h3>PageSpeed test <small>average of ${pl(s.cwv.psiUrls, 'page')}</small></h3><div class="metrics">${(['psiMobile', 'psiDesktop'] as const).map(k => (s.cwv![k] === null ? '' : `<div class="metric"><span>${k === 'psiMobile' ? 'Mobile' : 'Desktop'}</span><b class="hf" style="color:${scoreColor(s.cwv![k] as number)}">${s.cwv![k]}</b><small>of 100</small></div>`)).join('')}${metric('Server response', ms(s.stats.avgTtfb), null)}</div></div>` : '';
  const ix = s.indexing && s.indexing.inspected > 0 ? `<div class="box"><h3>Google index <small>${pl(s.indexing.inspected, 'page')} inspected</small></h3><div class="metrics">${metric('Indexed', n(s.indexing.indexed), null)}${metric('Not indexed', n(s.indexing.notIndexed), null)}${metric('Other canonical', n(s.indexing.canonicalMismatch), null)}</div></div>` : '';
  const speedBoxes = [cwv('Visitors on phones', s.cwv?.origin.phone), cwv('Visitors on computers', s.cwv?.origin.desktop), psi, ix].filter(Boolean);
  const speed = speedBoxes.length ? section('Speed and Google', 'Real visitor data from Chrome where Google publishes it, and lab tests.', `<div class="two even">${speedBoxes.join('')}</div>`) : '';

  const st = s.stats.status;
  const parts = ([['2xx', 'Work', '#0a8f5b'], ['3xx', 'Redirect', '#2b7cd3'], ['4xx', 'Not found', '#c77700'], ['5xx', 'Server error', '#d3263f'], ['blocked', 'Blocked', '#7a8299'], ['failed', 'No answer', '#3a3f55']] as const).filter(([k]) => st[k] > 0);
  const total = parts.reduce((a, [k]) => a + st[k], 0) || 1;
  const depth = list ? [] : depthList(s.stats.depth).slice(0, 9);
  const maxD = Math.max(1, ...depth);
  const dh = s.domainHealth;
  const facts: [string, string][] = [];
  if (s.links) {
    if (s.links.extChecked) facts.push(['Links to other websites checked', `${n(s.links.extChecked)} (${n(s.links.extBroken)} broken)`]);
    facts.push(['Broken internal links', n(s.links.intBroken)]);
  }
  if (!list) facts.push(['URLs in the sitemap', s.sitemaps.length ? n(s.stats.sitemapUrls) : 'No sitemap found']);
  if (s.stats.images.checked) facts.push(['Images checked', `${n(s.stats.images.checked)} (${n(s.stats.images.broken)} broken, ${n(s.stats.images.large)} too large)`]);
  if (s.lost && s.lost.checked) facts.push(['Old addresses that now lead nowhere', n(s.lost.found)]);
  if (dh?.tlsDaysLeft != null) facts.push(['HTTPS certificate', `valid for ${pl(dh.tlsDaysLeft, 'more day')}`]);
  if (dh?.domainExpiresAt) facts.push(['Domain registered until', day(dh.domainExpiresAt)]);
  if (dh && (dh.spf !== null || dh.dmarc !== null)) facts.push(['Email protection', `SPF ${dh.spf === null ? 'n/a' : dh.spf ? 'set' : 'missing'}, DMARC ${dh.dmarc === null ? 'n/a' : dh.dmarc ? 'set' : 'missing'}`]);
  const structure = section(
    'Pages and structure',
    '',
    `<div class="box"><h3>How the ${n(total)} checked URLs answer</h3><div class="stack">${parts.map(([k, , c]) => `<i style="flex:${st[k]};background:${c}"></i>`).join('')}</div><div class="legend">${parts.map(([k, l, c]) => `<span><i style="background:${c}"></i>${l} <b>${n(st[k])}</b></span>`).join('')}</div></div><div class="two even">${depth.length > 1 ? `<div class="box"><h3>Clicks from the homepage</h3><div class="cols">${depth.map((d, i) => `<div><b>${n(d)}</b><i style="height:${Math.max(3, Math.round((d / maxD) * 84))}px;background:${i > 4 ? '#c77700' : strong}"></i><span>${i}</span></div>`).join('')}</div><small>Important pages should be reachable in 3 to 4 clicks.</small></div>` : ''}<div class="box"><h3>Facts</h3><table class="facts">${facts.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')}</table></div></div>`
  );

  /* ---------------- 5. All issues ---------------- */
  let all = '';
  if (o.allIssues && o.issues.length) {
    const cats = [...new Set([...s.categories.map(c => c.id), ...o.issues.map(i => i.cat)])];
    all = section(
      'All findings',
      `${pl(scored.length, 'kind of issue', 'kinds of issues')}${o.issues.length > scored.length ? ` and ${pl(o.issues.length - scored.length, 'piece', 'pieces')} of information that do not affect the score` : ''}.`,
      `<table class="all"><thead><tr><th>Finding</th><th>Severity</th><th class="r">Pages</th></tr></thead>${cats
        .map(c => {
          const rows = o.issues.filter(i => i.cat === c).sort((a, b) => Number(a.info) - Number(b.info) || rank[a.sev] - rank[b.sev] || b.count - a.count);
          return rows.length
            ? `<tbody><tr class="cat"><td colspan="3">${esc(s.categories.find(x => x.id === c)?.label || AUDIT_CATEGORY_LABELS[c] || c)}</td></tr>${rows.map(i => `<tr><td>${esc(i.title)}</td><td>${i.info ? '<span class="pill" style="color:#4b526b;background:#eef0f5">Info</span>' : pill(i.sev)}</td><td class="r">${i.site ? 'website' : n(i.count)}</td></tr>`).join('')}</tbody>`
            : '';
        })
        .join('')}</table>`
    );
  }

  /* ---------------- 6. Next steps ---------------- */
  const step = (t: string, sub: string, sev: AuditSeverity) => {
    const it = sorted.filter(i => i.sev === sev);
    return it.length ? `<div class="step"><span style="background:${SEV[sev].color}"></span><h3>${t}</h3><small>${sub}</small><ul>${it.slice(0, 6).map(i => `<li>${esc(i.title)}</li>`).join('')}</ul>${it.length > 6 ? `<small>and ${n(it.length - 6)} more</small>` : ''}</div>` : '';
  };
  const steps = [step('Now', 'Errors: they cost visibility or visitors', 'error'), step('Next', 'Warnings: plan them for the coming weeks', 'warning'), step('Later', 'Notices: polish when time allows', 'notice')].join('');
  const contact = co
    ? [
        [agency, ''],
        [co.email, co.email ? `mailto:${co.email}` : ''],
        [co.phone, co.phone ? `tel:${co.phone.replace(/[^\d+]/g, '')}` : ''],
        [co.website.replace(/^https?:\/\//i, '').replace(/\/$/, ''), co.website ? (/^https?:\/\//i.test(co.website) ? co.website : 'https://' + co.website) : ''],
        [co.address, '']
      ].filter(([t]) => (t || '').trim())
    : [];
  const next = section(
    'Recommended next steps',
    'Work from left to right, then repeat the audit to confirm the fixes.',
    `${steps ? `<div class="steps">${steps}</div>` : ''}${contact.length ? `<div class="contact"><div><p class="hf">Questions about this report?</p><span>We are happy to explain the findings and help with the fixes.</span></div><ul>${contact.map(([t, h], i) => `<li>${h ? `<a href="${esc(h)}">${esc(t)}</a>` : i ? esc(t) : `<b>${esc(t)}</b>`}</li>`).join('')}</ul></div>` : ''}`
  );

  const footer = co ? [co.footerText?.trim() || agency, `${domain}, ${date}`].filter(Boolean).join(' | ') : `${domain}, ${date}`;
  const cssText = (t: string) => t.replace(/[\\"\n\r<>]/g, ' ').replace(/\u2014|\u2013/g, '-').slice(0, 120);
  const css = `*{box-sizing:border-box;margin:0}html{-webkit-text-size-adjust:100%}body{font:400 14px/1.6 ${REPORT_FONTS[fonts.bodyFont].css};color:#2b3047;background:#e9ebf2;-webkit-print-color-adjust:exact;print-color-adjust:exact}h1,h2,h3,.hf{font-family:${REPORT_FONTS[fonts.headingFont].css};color:#0b0d1a;letter-spacing:-.01em}img{max-width:100%}a{color:${strong}}small{font-size:12px;color:#5d6480}
.doc{max-width:960px;margin:28px auto;background:#fff;border-radius:20px;overflow:hidden;box-shadow:0 20px 60px rgba(11,13,26,.12)}.toolbar{position:fixed;right:18px;bottom:18px}.toolbar button{font:600 14px/1 ${REPORT_FONTS[fonts.bodyFont].css};padding:13px 18px;border:0;border-radius:12px;background:${primary};color:${onPrimary};cursor:pointer;box-shadow:0 8px 24px rgba(11,13,26,.25)}
.cover{background:#0b0d1a;color:#c9cede;padding:52px 60px 44px;display:flex;flex-direction:column;gap:48px;position:relative;overflow:hidden}.cover:before{content:"";position:absolute;right:-180px;top:-180px;width:520px;height:520px;border-radius:50%;background:${primary};opacity:.85}.cover:after{content:"";position:absolute;right:120px;top:190px;width:88px;height:88px;border-radius:50%;background:${accent}}.cover>*{position:relative;z-index:1}.cover-top{display:flex;justify-content:space-between;align-items:center;gap:20px;min-height:52px}.logo{max-height:48px;max-width:230px;display:block}.plate{background:#fff;border-radius:12px;padding:10px 16px;display:inline-block}.wordmark{color:#fff;font-size:22px;font-weight:700}.cover-date{color:#fff;font-weight:600}.eyebrow{font-weight:600;color:${co ? accent : '#fff'};margin-bottom:10px;font-size:16px}.cover h1{color:#fff;font-size:clamp(${shown.length > 24 ? 24 : 34}px,6vw,${shown.length > 34 ? 32 : shown.length > 24 ? 42 : shown.length > 16 ? 50 : 60}px);line-height:1.05;font-weight:700;overflow-wrap:anywhere;max-width:78%}.cover-score{display:flex;align-items:center;gap:28px;margin-top:44px;max-width:640px}.cover-score svg{flex:none}.verdict{color:#fff;font-size:26px;font-weight:700;line-height:1.2;margin-bottom:6px}.cover-facts{display:grid;grid-template-columns:repeat(4,1fr);gap:20px;border-top:1px solid rgba(255,255,255,.18);padding-top:24px}.cover-facts b{display:block;color:#fff;font-size:30px;line-height:1.1}.cover-foot{display:flex;flex-wrap:wrap;gap:16px 60px}.cover-foot span{display:block;font-size:13px}.cover-foot b{color:#fff;font-size:16px}
.sec{padding:48px 60px 12px}.sec:last-of-type{padding-bottom:44px}.sec>header{display:flex;gap:18px;align-items:baseline;margin-bottom:22px}.no{color:${strong};font-weight:700;font-size:15px}.sec h2{font-size:28px;line-height:1.2;font-weight:700}.lead{color:#5d6480;margin-top:4px}.sec h3{font-size:16px;font-weight:700;line-height:1.35}.intro{font-size:17px;line-height:1.6;color:#12162b;max-width:68ch;margin-bottom:18px}.note{border-left:3px solid ${co ? accent : strong};padding:2px 0 2px 16px;margin-bottom:22px;max-width:68ch}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px;margin:22px 0}.tile{background:#f5f6fa;border-top:4px solid;border-radius:4px 4px 12px 12px;padding:14px 16px}.tile span{display:block;font-size:13px;color:#4b526b}.tile b{font-size:30px;line-height:1.25;font-weight:700}.tile small{display:block}.tile s{text-decoration:none;font-size:15px;color:#5d6480;font-weight:500}
.two{display:grid;grid-template-columns:1.1fr 1fr;gap:20px;align-items:start;margin-top:20px}.two.even{grid-template-columns:1fr 1fr}.box{border:1px solid #dfe3ec;border-radius:14px;padding:18px 20px;margin-bottom:18px;break-inside:avoid}.two>.box{margin-bottom:0}.two>div>.box:last-child{margin-bottom:0}.box h3{margin-bottom:12px}.good{background:#f0faf5;border-color:#c5e8d7}.good ul:not(.dots){list-style:none;padding:0}.good ul:not(.dots) li{padding:5px 0 5px 24px;position:relative}.good ul:not(.dots) li:before{content:"";position:absolute;left:3px;top:10px;width:10px;height:5px;border:solid #0a8f5b;border-width:0 0 2.5px 2.5px;transform:rotate(-45deg)}.bar{margin-bottom:9px}.bar div{display:flex;justify-content:space-between;font-size:13px}.bar i,.stack{display:flex;height:7px;background:#e9ebf2;border-radius:9px;overflow:hidden}.bar em{display:block;border-radius:9px}.stack{height:18px;gap:2px;margin-bottom:12px}.legend{display:flex;flex-wrap:wrap;gap:6px 20px;font-size:13px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:7px}
.pill{display:inline-block;font:600 12px/1 ${REPORT_FONTS[fonts.bodyFont].css};padding:5px 9px;border-radius:99px;white-space:nowrap;vertical-align:2px;letter-spacing:0}.count{font:500 13px/1 ${REPORT_FONTS[fonts.bodyFont].css};color:#5d6480;letter-spacing:0;white-space:nowrap}.callout{background:#fff8e6;border:1px solid #f0dca6;border-radius:12px;padding:14px 18px;margin:16px 0;break-inside:avoid}.callout.ok{background:#f0faf5;border-color:#c5e8d7}
.issue{display:grid;grid-template-columns:40px 1fr;gap:18px;padding:20px 0;border-top:1px solid #dfe3ec;break-inside:avoid}.issue:first-of-type{border-top:0;padding-top:4px}.rank{width:40px;height:40px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:17px}.issue h3{font-size:18px}.issue dl{display:grid;grid-template-columns:1fr 1fr;gap:8px 28px;margin-top:10px}.issue dt{font-weight:600;color:#0b0d1a;font-size:13px}.ex{margin-top:10px;font-size:13px;color:#5d6480}.ex code{font:500 12px/1.7 ui-monospace,Menlo,Consolas,monospace;background:#f0f2f7;color:#2b3047;border-radius:6px;padding:2px 7px;overflow-wrap:anywhere;box-decoration-break:clone;-webkit-box-decoration-break:clone}
.dots{list-style:none;padding:0}.dots li{padding:5px 0 5px 18px;position:relative}.dots i{position:absolute;left:2px;top:12px;width:8px;height:8px;border-radius:50%}.metrics{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}.metric span{display:block;font-size:12px;color:#5d6480}.metric b{font-size:22px;line-height:1.3}.metric small{display:block;font-weight:600}.cols{display:flex;align-items:flex-end;gap:8px;margin-bottom:10px}.cols div{flex:1;text-align:center;font-size:12px;min-width:0}.cols b{display:block;color:#0b0d1a}.cols i{display:block;border-radius:5px 5px 0 0}.cols span{display:block;color:#5d6480;border-top:1px solid #dfe3ec;padding-top:3px}table{width:100%;border-collapse:collapse;font-size:13.5px}td,th{padding:8px 6px;text-align:left;border-bottom:1px solid #e9ebf2;vertical-align:top}.facts td:last-child{text-align:right;font-weight:600;color:#0b0d1a}.facts tr:last-child td{border:0}.r{text-align:right!important;font-variant-numeric:tabular-nums}.all th{font-size:13px;color:#5d6480;border-bottom:2px solid #0b0d1a}.all .cat td{font-weight:700;color:#0b0d1a;padding-top:18px;border-bottom-color:#b9bfd0;break-after:avoid}.all tr{break-inside:avoid}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:18px}.step{background:#f5f6fa;border-radius:14px;padding:20px;position:relative;overflow:hidden;break-inside:avoid}.step>span{position:absolute;left:0;top:0;right:0;height:5px}.step h3{font-size:20px}.step ul{padding-left:18px;margin:12px 0 6px}.step li{padding:3px 0}.contact{margin-top:26px;background:${primary};color:${onPrimary};border-radius:16px;padding:26px 28px;display:flex;flex-wrap:wrap;gap:20px 48px;justify-content:space-between;break-inside:avoid}.contact p{font-size:22px;font-weight:700;color:${onPrimary}}.contact>div{flex:1 1 260px}.contact ul{list-style:none;padding:0;flex:1 1 220px}.contact a{color:${onPrimary}}.foot{padding:18px 60px 26px;font-size:12px;color:#5d6480;border-top:1px solid #e9ebf2}
@media screen and (max-width:720px){.doc{margin:0;border-radius:0}.cover{padding:32px 22px;gap:34px}.cover:before{width:320px;height:320px;right:-150px;top:-150px}.cover:after{display:none}.cover h1{max-width:100%}.cover-score{flex-direction:column;align-items:flex-start}.cover-facts{grid-template-columns:1fr 1fr}.sec{padding:36px 22px 8px}.two,.two.even,.issue dl{grid-template-columns:1fr}.issue{grid-template-columns:1fr;gap:10px}.foot{padding:18px 22px}}
@page{size:A4 ${o.orientation};margin:15mm 0 16mm;@bottom-left{content:"${cssText(footer)}";font:9px ${REPORT_FONTS[fonts.bodyFont].css.replace(/"/g, "'")};color:#5d6480;padding-left:15mm}@bottom-right{content:counter(page);font:9px ${REPORT_FONTS[fonts.bodyFont].css.replace(/"/g, "'")};color:#5d6480;padding-right:15mm}}@page cover{margin:0;@bottom-left{content:none}@bottom-right{content:none}}
@media print{html{font-size:14px}body{background:#fff;font-size:12.5px}.toolbar,.foot{display:none}.doc{max-width:none;margin:0;border-radius:0;box-shadow:none;overflow:visible}.cover{page:cover;height:${o.orientation === 'portrait' ? '296.5mm' : '209.5mm'};justify-content:space-between;padding:${o.orientation === 'portrait' ? '18mm 17mm' : '12mm 17mm'};break-after:page;gap:16px}${o.orientation === 'landscape' ? '.cover-score{margin-top:22px}.areas{grid-template-columns:1.7fr 1fr}.bars{columns:2;column-gap:24px}.bar{break-inside:avoid}' : ''}.sec{padding:0 15mm;margin-bottom:11mm}.sec:last-of-type{padding-bottom:0;margin-bottom:0}.sec>header{break-after:avoid;break-inside:avoid;margin-bottom:14px}.sec h2{font-size:23px}.intro{font-size:15px}.tiles,.steps{break-inside:avoid}.tile b{font-size:25px}.issue{padding:14px 0}.issue h3{font-size:15.5px}.sec h3{font-size:14.5px}.metric b{font-size:19px}table{font-size:12px}td,th{padding:6px}.two{gap:16px}}`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(`${list ? 'Page' : 'Website'} audit ${domain}${co && agency ? `, ${agency}` : ''}`)}</title>${fontHref ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(fontHref)}">` : ''}<style>${css}</style></head><body><main class="doc">${cover}${summary}${first}${changes}${speed}${structure}${all}${next}<p class="foot">${esc(footer)}</p></main><div class="toolbar"><button type="button" onclick="window.print()">Print or save as PDF</button></div></body></html>`;
}
