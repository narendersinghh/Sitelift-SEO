import { CompanyProfile, MonthlyReport, ReportBranding, ReportDesign, ReportPdfOptions, ReportQueryRow, ReportSectionId, Website } from '../../types';
import { fmt, signed, compact } from '../ui/metrics';
import { sectionLabel } from '../../services/reportGenerator';
import {
  esc,
  noDash,
  cleanReport,
  resolveMeta,
  reportKpiCards,
  dataNotes,
  sectionEmptyNote,
  trendChartSvg,
  trendTotals,
  positionChangeText,
  rankText,
  rankMove,
  visibleSections,
  aiVisibilityCards,
  brandedShare,
  countChange,
  applyExclusions,
  exclusionSets,
  HiddenCounts,
  AI_SECTION_MISSING,
  KpiCard,
  Tone,
  rankSourceTag
} from './reportShared';
import { reportPdfFileName } from './pdf';
import { resolveDesign, resolveBranding, reportPalette, fontLinkHref, REPORT_FONTS, ReportPalette, isDarkHex, mixHex } from './themes';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */
export interface ReportRenderOptions {
  /** Custom (e.g. AI-generated) designs, searched before the built-in ones. */
  designs?: ReportDesign[];
  /** PDF layout; defaults to report.config.pdf, then A4 portrait with page breaks. */
  pdf?: ReportPdfOptions;
}
export const DEFAULT_PDF_OPTIONS: ReportPdfOptions = { orientation: 'portrait', pageBreaks: true };
export const resolvePdfOptions = (report: MonthlyReport, pdf?: ReportPdfOptions): ReportPdfOptions => {
  const p = pdf || report.config.pdf;
  return { orientation: p?.orientation === 'landscape' ? 'landscape' : 'portrait', pageBreaks: p?.pageBreaks !== false };
};
/** A4 page size in mm for an orientation. */
export const pageSizeMm = (o: ReportPdfOptions['orientation']) => (o === 'landscape' ? { w: 297, h: 210 } : { w: 210, h: 297 });

/* ------------------------------------------------------------------ */
/* Small HTML helpers                                                  */
/* ------------------------------------------------------------------ */
const toneCls = (t: Tone) => (t === 'good' ? 'good' : t === 'bad' ? 'bad' : 'flat');
const toneOf = (diff: number, higherIsBetter = true): Tone => (Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 === higherIsBetter ? 'good' : 'bad');
const change = (cur: number, prev: number, d = 0, opts: { pct?: boolean; suffix?: string } = {}) => {
  const diff = cur - prev;
  const delta = opts.pct && prev ? signed((diff / prev) * 100, 1, '%') : signed(diff, d, opts.suffix || '');
  return `<div class="num">${fmt(cur, d)}${opts.suffix || ''}</div><div class="sub">${fmt(prev, d)}${opts.suffix || ''} → <b class="${toneCls(toneOf(diff))}">${delta}</b></div>`;
};
const position = (cur: number, prev: number) => {
  if (!cur) return '<div class="num muted">n/a</div>';
  const t = positionChangeText(cur, prev);
  const g = prev ? prev - cur : 0;
  return `<div class="num">${fmt(cur, 1)}</div>${prev ? `<div class="sub">was ${fmt(prev, 1)} <b class="${toneCls(toneOf(g))}">${t}</b></div>` : '<div class="sub">new</div>'}`;
};
const note = (text: string, kind: 'info' | 'warn' = 'warn') => (text ? `<div class="note ${kind}">${esc(text)}</div>` : '');
/** Table; columns from `numericFrom` are right aligned, columns in `opt` are hidden on narrow screens. */
const table = (head: string[], rows: string[][], o: { numericFrom?: number; opt?: number[]; cls?: string } = {}) => {
  const nf = o.numericFrom ?? 1;
  const cls = (i: number) => [i >= nf ? 'r' : '', o.opt?.includes(i) ? 'opt' : ''].filter(Boolean).join(' ');
  const attr = (i: number) => (cls(i) ? ` class="${cls(i)}"` : '');
  return `<div class="tbl${o.cls ? ' ' + o.cls : ''}"><table><thead><tr>${head.map((h, i) => `<th${attr(i)}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map(r => `<tr>${r.map((c, i) => `<td${attr(i)}>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
};
const cell = (main: string, sub?: string) => `<div class="main">${esc(main)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;
const multiline = (t: string) => esc(t).replace(/\r?\n/g, '<br>');
const kpiGrid = (cards: KpiCard[], cls = 'kpis') =>
  cards.length
    ? `<div class="${cls}">${cards
        .map(
          k => `<div class="card kpi"><div class="kpi-l">${esc(k.label)}</div><div class="kpi-v">${esc(k.value)}</div><div class="kpi-f">${
            k.delta ? `<span class="kpi-d ${toneCls(k.tone)}">${esc(k.delta)}</span>` : ''
          }<span class="kpi-s">${esc(k.sub)}</span></div></div>`
        )
        .join('')}</div>`
    : '';
const countCell = (cur: number, prev: number | null) => {
  const c = countChange(cur, prev);
  return `<div class="num">${fmt(cur)}</div><div class="sub">${prev === null ? 'prev n/a' : `${fmt(prev)} → <b class="${toneCls(c.tone)}">${esc(c.text)}</b>`}</div>`;
};
const ALL_EXCLUDED = 'Every row of this table is excluded from this report.';
/** Note shown instead of a table whose rows were all excluded. */
const excludedAll = (before: number, after: number) => (before > 0 && after === 0 ? note(ALL_EXCLUDED, 'info') : '');
/** CSS string literal (for @page margin boxes). */
const cssStr = (s: string) => `"${noDash(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ').replace(/</g, '\\3c ')}"`;

/* ------------------------------------------------------------------ */
/* Render context                                                      */
/* ------------------------------------------------------------------ */
interface Ctx {
  /** report with exclusions applied */
  r: MonthlyReport;
  /** report before exclusions (still cleaned) */
  orig: MonthlyReport;
  p: ReportPalette;
  design: ReportDesign;
  branding: ReportBranding;
  fontB: string;
}

/* ------------------------------------------------------------------ */
/* Section bodies                                                      */
/* ------------------------------------------------------------------ */
const queryTable = (rows: ReportQueryRow[]) =>
  table(
    ['Query', 'Clicks', 'Impressions', 'CTR', 'Position'],
    rows.map(q => [
      `<div class="main">${esc(q.query)}${q.isBranded ? ' <span class="pill">brand</span>' : ''}</div>`,
      change(q.clicks, q.prevClicks),
      `<div class="num">${fmt(q.impressions)}</div>`,
      `<div class="num">${fmt(q.ctr, 1)}%</div>`,
      position(q.position, q.prevPosition)
    ]),
    { opt: [2, 3] }
  );

const sectionBody = (id: ReportSectionId, c: Ctx): string => {
  const r = c.r;
  const s = r.snapshotData;
  const o = c.orig.snapshotData;
  const n = dataNotes(c.orig);
  const empty = sectionEmptyNote(id, c.orig);
  const p = c.p;
  switch (id) {
    case 'summary': {
      return `${kpiGrid(reportKpiCards(r))}
        <p class="caption">${esc(s.period.label)} compared with ${esc(s.period.prevLabel)}. Clicks, impressions, CTR and position from Google Search Console; sessions from Google Analytics 4; positions of tracked keywords from rank checks. Avg position: ▲ = moved up.</p>
        ${s.narrative.length ? `<h3>Highlights</h3><ul class="bullets">${s.narrative.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
        ${s.aiSummary ? `<h3>Analyst summary</h3><p class="prose">${multiline(s.aiSummary)}</p>` : ''}`;
    }
    case 'traffic': {
      if (empty) return note(empty);
      const chart = (pick: 'sessions' | 'clicks', title: string, missing: string) => {
        const cur = trendTotals(s.trend.cur, pick);
        const prev = trendTotals(s.trend.prev, pick);
        if (cur === null) return `<div class="card chart"><h3>${title}</h3>${note(missing)}</div>`;
        return `<div class="card chart"><h3>${title}</h3>${trendChartSvg({
          cur: s.trend.cur,
          prev: s.trend.prev,
          pick,
          color: p.primaryInk,
          gridColor: p.hair,
          textColor: p.muted,
          prevColor: p.faint,
          fontFamily: c.fontB,
          ariaLabel: `${title} by day`
        })}
          <div class="legend"><span><i style="background:${p.primaryInk}"></i>${esc(s.period.label)}: <b>${fmt(cur)}</b></span><span><i class="dash"></i>${esc(s.period.prevLabel)}: <b>${prev === null ? 'no data' : fmt(prev)}</b></span></div></div>`;
      };
      return `<div class="charts">${chart('sessions', 'Sessions per day', n.ga)}${chart('clicks', 'Organic clicks per day', n.gsc)}</div>
        <p class="caption">Day of month on the horizontal axis. Solid line: this month; dashed: previous month.</p>
        ${
          s.channels.length
            ? `<h3>Sessions by channel</h3>${table(
                ['Channel', 'Sessions', 'Share'],
                s.channels.map(ch => [cell(ch.channel), change(ch.sessions, ch.prevSessions, 0, { pct: true }), `<div class="num">${fmt(ch.sharePct, 1)}%</div>`])
              )}`
            : ''
        }`;
    }
    case 'topPages':
      if (empty) return note(empty);
      return `${n.ga ? note(n.ga, 'info') : ''}${n.gsc ? note(n.gsc, 'info') : ''}${
        excludedAll(o.topPages.length, s.topPages.length) ||
        table(
          ['Page', 'Clicks', 'Sessions', 'Position'],
          s.topPages.map(pg => [cell(pg.path, pg.category), change(pg.clicks, pg.prevClicks), change(pg.sessions, pg.prevSessions), position(pg.position, pg.prevPosition)]),
          { opt: [3] }
        )
      }`;
    case 'topQueries': {
      if (empty) return note(empty);
      const b = s.brandSplit;
      const total = b ? b.branded.clicks + b.nonBranded.clicks : 0;
      const split =
        b && total > 0
          ? `<div class="split"><div class="card"><div class="kpi-l">Non-branded clicks</div><div class="kpi-v">${fmt(b.nonBranded.clicks)}</div><div class="kpi-s">${fmt((b.nonBranded.clicks / total) * 100, 0)}% of clicks · was ${fmt(b.nonBranded.prevClicks)}</div></div><div class="card"><div class="kpi-l">Branded clicks</div><div class="kpi-v">${fmt(b.branded.clicks)}</div><div class="kpi-s">${fmt((b.branded.clicks / total) * 100, 0)}% of clicks · was ${fmt(b.branded.prevClicks)}</div></div></div>
             <p class="caption">Branded = the query contains ${(s.dataStatus.brandTerms || []).map(t => `“${esc(t)}”`).join(', ') || 'a brand term'}.</p>`
          : '';
      const hasBrand = o.topBrandedQueries.length > 0;
      return hasBrand
        ? `${split}<h3>Non-branded queries</h3>${
            s.topNonBrandedQueries.length ? queryTable(s.topNonBrandedQueries) : excludedAll(o.topNonBrandedQueries.length, 0) || note('No non-branded queries received impressions.', 'info')
          }<h3>Branded queries</h3>${s.topBrandedQueries.length ? queryTable(s.topBrandedQueries) : excludedAll(o.topBrandedQueries.length, 0)}`
        : `${split}${excludedAll(o.topQueries.length, s.topQueries.length) || queryTable(s.topQueries)}`;
    }
    case 'keywords': {
      if (empty) return note(empty);
      const k = s.keywords;
      const maxB = Math.max(1, ...k.buckets.map(bk => bk.count));
      const bars = k.buckets
        .map(
          bk => `<div class="bar"><span class="bl">${esc(bk.label)}</span><span class="bt"><span style="width:${((bk.count / maxB) * 100).toFixed(1)}%;background:${bk.key === 'none' ? p.faint : p.primaryInk}"></span></span><span class="bv">${fmt(bk.count)}${
            bk.prevCount !== null ? ` <small class="${toneCls(bk.key === 'none' ? toneOf(bk.count - bk.prevCount, false) : toneOf(bk.count - bk.prevCount))}">${signed(bk.count - bk.prevCount)}</small>` : ''
          }</span></div>`
        )
        .join('');
      const kwTable = (rows: typeof k.gainers) =>
        table(
          ['Keyword', 'Now', 'Before', 'Change'],
          rows.map(w => {
            const m = rankMove(w.rank, w.prevRank, w.checked, w.prevChecked);
            return [cell(w.keyword, w.url ? w.url.replace(/^https?:\/\/[^/]+/, '') : ''), esc(rankText(w.rank, w.checked)) + rankSourceTag(w), esc(rankText(w.prevRank, w.prevChecked)), `<b class="${toneCls(m.tone)}">${esc(m.text)}</b>`];
          }),
          { opt: [2] }
        );
      const list = (rows: typeof k.gainers, before: number, none: string) => (rows.length ? kwTable(rows) : excludedAll(before, 0) || note(none, 'info'));
      return `${note(n.rankInfo, 'info')}${note(n.prevRanks, 'info')}${n.rankLegend ? `<p class="caption">${esc(n.rankLegend)}</p>` : ''}
        <div class="two"><div><h3>Ranking distribution (${fmt(k.checked)} of ${fmt(k.tracked)} checked)</h3><div class="bars">${bars}</div></div>
        <div><h3>Movement</h3><div class="mini"><div class="card"><b class="good">${fmt(k.improved)}</b> improved</div><div class="card"><b class="bad">${fmt(k.declined)}</b> declined</div><div class="card"><b class="good">${fmt(k.newlyRanking)}</b> newly ranking</div><div class="card"><b class="bad">${fmt(k.lost)}</b> dropped out</div></div></div></div>
        <h3>Biggest gainers</h3>${list(k.gainers, o.keywords.gainers.length, 'No keyword moved up compared with the previous rank check.')}
        <h3>Biggest losers</h3>${list(k.losers, o.keywords.losers.length, 'No keyword moved down compared with the previous rank check.')}`;
    }
    case 'declining':
      if (empty) return note(empty, s.dataStatus.ga4Rows ? 'info' : 'warn');
      return (
        excludedAll(o.declining.length, s.declining.length) ||
        table(
          ['Page', 'Sessions', 'Clicks', 'Recovery plan'],
          s.declining.map(d => [
            cell(d.path, `${d.category} · ${d.priority} priority`),
            `<div class="num">${fmt(d.sessions)}</div><div class="sub">${fmt(d.prevSessions)} → <b class="bad">${signed(-Math.abs(d.loss))} (${signed(-Math.abs(d.dropPct), 1, '%')})</b></div>`,
            change(d.clicks, d.prevClicks),
            `<div class="plan">${
              d.actions.length ? `<ul>${d.actions.map(a => `<li>${esc(a.title)} <span class="pill">${esc(a.status)}</span></li>`).join('')}</ul>` : `<div class="sub">Suggested: ${esc(d.suggestedAction)}</div>`
            }</div>`
          ]),
          { numericFrom: 1, opt: [2] }
        )
      );
    case 'work': {
      const w = s.work;
      const list = (rows: typeof w.completed, none: string, dateLabel: string) =>
        rows.length
          ? `<ul class="tasks">${rows
              .map(
                a => `<li><div class="main">${esc(a.title)}${a.carryOver ? ' <span class="pill">carried over</span>' : ''}</div><div class="sub">${esc(
                  [a.typeLabel, a.page || a.keyword, a.date ? `${dateLabel} ${a.date}` : '', a.assignee].filter(Boolean).join(' · ')
                )}</div></li>`
              )
              .join('')}</ul>`
          : note(none, 'info');
      return `<h3>Completed this month (${w.completed.length})</h3>${list(w.completed, 'No activities were marked completed in this month.', 'done')}
        <h3>In progress (${w.inProgress.length})</h3>${list(w.inProgress, 'Nothing is in progress right now.', 'started')}
        <h3>Next month plan (${w.nextMonth.length})</h3>${list(w.nextMonth, 'No activities are planned for next month yet. Plan them in the Activity Planner.', 'planned')}`;
    }
    case 'pipeline':
      if (empty) return note(empty, 'info');
      return `<p class="caption">Before = the 28 days before the work was completed; after = the latest 28 days of data.</p>${
        excludedAll(o.pipelineWins.length, s.pipelineWins.length) ||
        table(
          ['Page', 'Result', 'Sessions', 'Clicks', 'Position'],
          s.pipelineWins.map(pw => [
            cell(pw.path, pw.workDone.join(' · ') || pw.category),
            `<span class="pill ${pw.outcome === 'positive_win' ? 'win' : pw.outcome === 'negative_regression' ? 'loss' : ''}">${esc(pw.outcomeLabel)}</span>`,
            change(pw.after.sessions, pw.before.sessions, 0, { pct: true }),
            change(pw.after.clicks, pw.before.clicks, 0, { pct: true }),
            position(pw.after.position, pw.before.position)
          ]),
          { numericFrom: 2, opt: [3, 4] }
        )
      }`;
    case 'aiVisibility': {
      const a = s.aiVisibility;
      if (!a) return note(AI_SECTION_MISSING, 'info');
      const ex = exclusionSets(r.config.exclusions);
      const cardsAll = aiVisibilityCards(r);
      const cards = { overview: cardsAll.overview.filter(k => !ex.metrics.has(k.key)), referrals: cardsAll.referrals.filter(k => !ex.metrics.has(k.key)) };
      const share = brandedShare(r);
      const b = a.branded;
      const ref = a.referrals;
      const overview = `<h3>AI Overviews and AI Mode (Google Search)</h3>${kpiGrid(cards.overview, 'kpis k3')}${note(a.aiOverview.note, 'info')}`;
      const origPages = o.aiVisibility?.referrals.pages.length || 0;
      const refTables =
        ref.sources.length || origPages
          ? `<div class="two even"><div><h3>Top assistants</h3>${
              ref.sources.length
                ? table(
                    ['Assistant', 'Sessions', 'Key events'],
                    ref.sources.map(x => [cell(x.label, `${fmt(x.engagedSessions)} engaged`), change(x.sessions, x.prevSessions, 0, { pct: true }), `<div class="num">${fmt(x.keyEvents)}</div>`]),
                    { opt: [2] }
                  )
                : note('No assistant sessions in this period.', 'info')
            }</div><div><h3>Top landing pages from AI</h3>${
              excludedAll(origPages, ref.pages.length) ||
              (ref.pages.length
                ? table(
                    ['Page', 'Sessions', 'Key events'],
                    ref.pages.map(x => [cell(x.path, x.topSource ? `mostly ${x.topSource}` : ''), change(x.sessions, x.prevSessions, 0, { pct: true }), `<div class="num">${fmt(x.keyEvents)}</div>`]),
                    { opt: [2] }
                  )
                : note('No landing pages from AI assistants in this period.', 'info'))
            }</div></div>`
          : '';
      const referrals = `<h3>Visits from AI assistants (Google Analytics)</h3>${kpiGrid(cards.referrals, 'kpis k3')}${
        ref.status === 'ok' && ref.sessions.cur ? `<p class="caption">${esc(ref.note)}</p>` : note(ref.note, 'info')
      }${refTables}`;
      const brandBox = (label: string, v: typeof b.branded, sh: number | null, psh: number | null) =>
        `<div class="card"><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${fmt(v.clicks)}</div><div class="kpi-s">${sh === null ? 'n/a' : `${fmt(sh, 0)}% of clicks`}${
          sh !== null && psh !== null ? ` (${esc(signed(sh - psh, 1, ' pp'))})` : ''
        }${v.prevClicks !== null ? `, <b class="${toneCls(toneOf(v.clicks - v.prevClicks))}">${signed(v.clicks - v.prevClicks)}</b> clicks` : ''}</div></div>`;
      const brand = `<h3>Branded vs non-branded (Google classification)</h3>${
        b.status === 'ok' && share
          ? `<div class="split">${brandBox('Non-branded clicks', b.nonBranded, share.nonShare, share.prevNonShare)}${brandBox('Branded clicks', b.branded, share.share, share.prevShare)}</div><p class="caption">${esc(b.note)}</p>`
          : note(b.note, 'info')
      }`;
      const surfaces = `<h3>Other Google surfaces</h3>${
        a.searchTypes.length
          ? `${note(a.searchTypesNote, 'info')}${table(
              ['Surface', 'Clicks', 'Impressions'],
              a.searchTypes.map(t => [cell(t.label), countCell(t.clicks, t.prevClicks), countCell(t.impressions, t.prevImpressions)])
            )}`
          : note(a.searchTypesNote, 'info')
      }`;
      return overview + referrals + brand + surfaces;
    }
    case 'recommendations':
      return s.recommendations.length
        ? `<ol class="recs">${s.recommendations.map((t, i) => `<li class="card"><span class="rec-n">${i + 1}</span><span>${esc(t)}</span></li>`).join('')}</ol>`
        : note('No recommendations for this period.', 'info');
    case 'appendix': {
      if (empty) return note(empty);
      return `${note(n.rankInfo, 'info')}${n.rankLegend ? `<p class="caption">${esc(n.rankLegend)}</p>` : ''}${
        excludedAll(o.keywords.all.length, s.keywords.all.length) ||
        table(
          ['Keyword', 'Rank', 'Previous', 'Change'],
          s.keywords.all.map(k => {
            const m = rankMove(k.rank, k.prevRank, k.checked, k.prevChecked);
            return [cell(k.keyword, [k.category, k.isBranded ? 'brand' : ''].filter(Boolean).join(' · ')), esc(rankText(k.rank, k.checked)) + rankSourceTag(k), esc(rankText(k.prevRank, k.prevChecked)), `<b class="${toneCls(m.tone)}">${esc(m.text)}</b>`];
          }),
          { opt: [2] }
        )
      }`;
    }
  }
  return '';
};

/* ------------------------------------------------------------------ */
/* Report parts (shared by the export and the on-screen viewer)        */
/* ------------------------------------------------------------------ */
export interface ReportSectionPart {
  id: ReportSectionId;
  /** section heading (number, title, small logo) */
  head: string;
  /** team commentary block ('' when none) */
  comment: string;
  body: string;
}
export interface ReportParts {
  design: ReportDesign;
  branding: ReportBranding;
  palette: ReportPalette;
  pdf: ReportPdfOptions;
  /** modifier classes for the `.rpt` root (design tokens that need selectors) */
  rootClass: string;
  fontHref: string | null;
  /** Component CSS scoped to `scope` (e.g. ".rpt"). Screen styles + responsive rules; no page / print rules. */
  css: (scope: string) => string;
  cover: string;
  overview: string;
  sections: ReportSectionPart[];
  end: string;
  hidden: HiddenCounts;
  clientName: string;
  periodLabel: string;
  docTitle: string;
}

const coverHtml = (c: Ctx, meta: ReturnType<typeof resolveMeta>, company: CompanyProfile) => {
  const { design, branding: b, p } = c;
  const s = c.r.snapshotData;
  const layout = design.coverLayout;
  // background behind the logo decides the logo variant
  const coverFill = layout === 'band' || layout === 'split' || layout === 'full-bleed' ? (p.dark && layout === 'full-bleed' ? p.bg : p.primary) : p.bg;
  const logoOn = (bgc: string) => (isDarkHex(bgc) ? b.logoDarkUrl || b.logoUrl : b.logoUrl);
  const brand = (bgc: string) => {
    const logo = logoOn(bgc);
    return `<div class="cv-brand">${logo ? `<img class="cv-logo" src="${esc(logo)}" alt="${esc(company.name || 'Logo')}">` : company.name ? `<span class="cv-coname">${esc(company.name)}</span>` : ''}</div>`;
  };
  const chip = `<div class="cv-chip">${esc(s.period.label)}</div>`;
  const eyebrow = `<div class="cv-eyebrow">Monthly SEO report</div>`;
  const title = `<h1 class="cv-title">${esc(c.r.title)}</h1>`;
  const client = `<div class="cv-client">${esc(meta.clientName)}</div>${meta.domain ? `<div class="cv-domain">${esc(meta.domain)}</div>` : ''}`;
  const by = [meta.preparedBy, company.name].filter(Boolean).join(', ') || 'Not set';
  const metaGrid = `<div class="cv-meta">
    <div><span class="k">Prepared for</span><span class="v">${esc(meta.clientName)}</span></div>
    <div><span class="k">Prepared by</span><span class="v">${esc(by)}</span></div>
    <div><span class="k">Reporting period</span><span class="v">${esc(s.period.label)}${s.period.isPartial ? ' (partial)' : ''}</span></div>
    <div><span class="k">Generated</span><span class="v">${esc(meta.generated)}</span></div>
  </div>`;
  const contact = meta.contactLines.length ? `<div class="cv-contact">${meta.contactLines.map(esc).join('<span class="dot">·</span>')}</div>` : '';
  const [periodA, periodB] = (() => {
    const m = /^(.*\S)\s+(\d{4})$/.exec(s.period.label);
    return m ? [m[1], m[2]] : [s.period.label, ''];
  })();
  const on = p.onPrimary;
  const glanceCards = reportKpiCards(c.r)
    .filter(k => k.value !== 'n/a' && k.key !== 'tasks')
    .slice(0, 3);
  const glance = glanceCards.length
    ? `<div class="cv-glance">${glanceCards
        .map(k => `<div><span class="g-l">${esc(k.label)}</span><span class="g-v">${esc(k.value)}</span>${k.delta ? `<span class="g-d ${toneCls(k.tone)}">${esc(k.delta)}</span>` : ''}</div>`)
        .join('')}</div>`
    : '';
  switch (layout) {
    case 'band':
      return `<section class="cover cv-band-l"><div class="cv-band">
        <svg class="cv-deco" viewBox="0 0 400 400" aria-hidden="true"><circle cx="300" cy="120" r="190" fill="none" stroke="${on}" stroke-opacity=".10" stroke-width="2"/><circle cx="300" cy="120" r="130" fill="none" stroke="${on}" stroke-opacity=".10" stroke-width="2"/><circle cx="300" cy="120" r="70" fill="${p.accent}" fill-opacity=".9"/></svg>
        <div class="cv-row">${brand(p.primary)}${chip}</div><div class="cv-head">${eyebrow}${title}</div></div>
        <div class="cv-rule"></div>
        <div class="cv-body">${client}${glance}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'split':
      return `<section class="cover cv-split-l"><div class="cv-side">${brand(p.primary)}
        <div class="cv-big"><span>${esc(periodA)}</span>${periodB ? `<span class="y">${esc(periodB)}</span>` : ''}</div><div class="cv-accent"></div></div>
        <div class="cv-main">${eyebrow}${title}${client}${glance}<div class="cv-spacer"></div>${metaGrid}${contact}</div></section>`;
    case 'full-bleed':
      return `<section class="cover cv-full-l">
        <svg class="cv-deco" viewBox="0 0 600 600" aria-hidden="true"><circle cx="470" cy="470" r="210" fill="${p.accent}"/><circle cx="470" cy="470" r="290" fill="none" stroke="${p.dark ? p.text : on}" stroke-opacity=".18" stroke-width="2"/><circle cx="470" cy="470" r="370" fill="none" stroke="${p.dark ? p.text : on}" stroke-opacity=".10" stroke-width="2"/></svg>
        <div class="cv-row">${brand(coverFill)}${chip}</div>
        <div class="cv-head">${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'minimal':
      return `<section class="cover cv-min-l"><div class="cv-row">${brand(p.bg)}<div class="cv-period">${esc(s.period.label)}</div></div>
        <div class="cv-head"><span class="cv-mark"></span>${eyebrow}${title}${client}</div>
        <div class="cv-foot">${metaGrid}${contact}</div></section>`;
    case 'centered':
    default:
      return `<section class="cover cv-center-l"><div class="cv-center">${brand(p.bg)}<div class="cv-orn"><span></span><i></i><span></span></div>${eyebrow}${title}${client}<div class="cv-period">${esc(
        s.period.label
      )}</div></div><div class="cv-foot">${metaGrid}${contact}</div></section>`;
  }
};

/** Build every piece of a report (cover, contents, sections, end matter, CSS) from its design and branding. */
export const buildReportParts = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): ReportParts => {
  const orig = cleanReport(raw);
  const { report, hidden } = applyExclusions(orig);
  const meta = resolveMeta(report, website, company);
  const design = resolveDesign(report.config.designId || company.defaultDesignId, opts.designs);
  const branding = resolveBranding(design, company, report.config.branding);
  const p = reportPalette(design, branding);
  const pdf = resolvePdfOptions(report, opts.pdf);
  const fontH = REPORT_FONTS[branding.headingFont]?.css || REPORT_FONTS.inter.css;
  const fontB = REPORT_FONTS[branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const c: Ctx = { r: report, orig, p, design, branding, fontB };
  const s = report.snapshotData;
  const order = visibleSections(report);

  const iconLogo = p.dark ? (branding.logoIconUrl !== branding.logoUrl ? branding.logoIconUrl : branding.logoDarkUrl) : branding.logoIconUrl;
  const sections: ReportSectionPart[] = order.map((id, i) => {
    const num = String(i + 1).padStart(2, '0');
    const comment = report.config.notes[id]?.trim();
    return {
      id,
      head: `<header class="sec-h"><span class="sec-n"><span class="sec-k">Section </span>${num}</span><h2>${esc(sectionLabel(id))}</h2>${
        iconLogo ? `<img class="sec-logo" src="${esc(iconLogo)}" alt="">` : ''
      }</header>`,
      comment: comment ? `<div class="comment"><div class="comment-h">Commentary</div><p>${multiline(comment)}</p></div>` : '',
      body: sectionBody(id, c)
    };
  });

  const toc = order
    .map((id, i) => `<li><a href="#sec-${id}"><span class="toc-n">${String(i + 1).padStart(2, '0')}</span><span class="toc-t">${esc(sectionLabel(id))}</span></a></li>`)
    .join('');
  const overview = `<section class="overview"><div class="ov-grid"><div class="ov-intro"><div class="eyebrow">About this report</div><h2 class="ov-h">${esc(meta.clientName)}<span>${esc(
    s.period.label
  )} compared with ${esc(s.period.prevLabel)}</span></h2><p class="prose">${multiline(meta.intro)}</p></div>${
    order.length ? `<nav class="toc"><div class="eyebrow">Contents</div><ol>${toc}</ol></nav>` : ''
  }</div></section>`;

  const footer = company.footerText.trim();
  const endLogo = p.dark ? branding.logoDarkUrl || branding.logoUrl : branding.logoUrl;
  const end = `<footer class="doc-end"><div class="end-row"><div class="end-brand">${endLogo ? `<img class="end-logo" src="${esc(endLogo)}" alt="${esc(company.name || 'Logo')}">` : ''}${
    company.name ? `<div class="end-name">${esc(company.name)}</div>` : ''
  }${meta.contactLines.length ? `<div class="end-contact">${meta.contactLines.map(esc).join('<br>')}</div>` : ''}</div><div class="end-meta">Prepared ${
    meta.preparedBy ? `by ${esc(meta.preparedBy)} ` : ''
  }for ${esc(meta.clientName)}<br>${esc(s.period.label)} · generated ${esc(meta.generated)}</div></div>${footer ? `<div class="end-note">${multiline(footer)}</div>` : ''}</footer>`;

  const rootClass = ['rpt', `d-${design.id.replace(/[^a-z0-9-]/gi, '')}`, `cv-${design.coverLayout}`, `card-${design.cardStyle}`, `tbl-${design.tableStyle}`, `h-${design.headingStyle}`, `dens-${design.density}`, p.dark ? 'is-dark' : '']
    .filter(Boolean)
    .join(' ');

  return {
    design,
    branding,
    palette: p,
    pdf,
    rootClass,
    fontHref: fontLinkHref(branding),
    css: (scope: string) => componentCss(scope, c, fontH, fontB),
    cover: coverHtml(c, meta, company),
    overview,
    sections,
    end,
    hidden,
    clientName: meta.clientName,
    periodLabel: s.period.label,
    docTitle: `${meta.clientName}: ${report.title}`
  };
};

/* ------------------------------------------------------------------ */
/* CSS                                                                 */
/* ------------------------------------------------------------------ */
const componentCss = (S: string, c: Ctx, fontH: string, fontB: string): string => {
  const { p, design } = c;
  const rad = Math.max(0, Math.min(28, Number(design.radius) || 0));
  const sp = design.density === 'compact' ? 0.8 : design.density === 'spacious' ? 1.22 : 1;
  const fs = design.density === 'compact' ? 12.5 : 13;
  const shadow = p.dark ? '0 1px 2px rgba(0,0,0,.4), 0 10px 24px -12px rgba(0,0,0,.6)' : '0 1px 2px rgba(16,24,40,.05), 0 10px 26px -12px rgba(16,24,40,.16)';
  const coverDarkGrad = `linear-gradient(155deg, ${mixHex(p.primary, p.bg, 0.45)} 0%, ${mixHex(p.primary, p.bg, 0.82)} 45%, ${p.bg} 100%)`;
  const primaryGrad = `linear-gradient(140deg, ${p.primary} 0%, ${mixHex(p.primary, '#000000', 0.38)} 100%)`;
  const v = (n: number) => `${Math.round(n * sp)}px`;
  return `
${S} {
  --bg: ${p.bg}; --surface: ${p.surface}; --text: ${p.text}; --heading: ${p.heading}; --muted: ${p.muted}; --faint: ${p.faint};
  --border: ${p.border}; --hair: ${p.hair}; --primary: ${p.primary}; --on-primary: ${p.onPrimary}; --primary-ink: ${p.primaryInk};
  --primary-soft: ${p.primarySoft}; --accent: ${p.accent}; --on-accent: ${p.onAccent}; --accent-ink: ${p.accentInk}; --accent-soft: ${p.accentSoft};
  --good: ${p.good}; --bad: ${p.bad}; --flat: ${p.flat}; --good-soft: ${p.goodSoft}; --bad-soft: ${p.badSoft};
  --warn-bg: ${p.warnBg}; --warn-bd: ${p.warnBorder}; --warn-tx: ${p.warnText};
  --r: ${rad}px; --r-sm: ${Math.round(rad * 0.6)}px; --r-lg: ${Math.min(Math.round(rad * 1.5), 24)}px;
  --font-h: ${fontH}; --font-b: ${fontB}; --shadow: ${shadow};
  container-type: inline-size;
  color: var(--text); font-family: var(--font-b); font-size: ${fs}px; line-height: 1.55;
  -webkit-print-color-adjust: exact; print-color-adjust: exact; text-align: left;
}
${S} *, ${S} *::before, ${S} *::after { box-sizing: border-box; }
${S} h1, ${S} h2, ${S} h3 { font-family: var(--font-h); color: var(--heading); margin: 0; font-weight: 700; letter-spacing: -0.015em; line-height: 1.15; }
${S} p { margin: 0 0 ${v(10)}; }
${S} a { color: inherit; text-decoration: none; }
${S} img { max-width: 100%; }
${S} ul, ${S} ol { margin: 0; padding: 0; }
${S} b, ${S} strong { font-weight: 700; }
${S} .eyebrow { font-size: 10.5px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: var(--primary-ink); margin-bottom: 10px; }

/* paper blocks (screen) */
${S} .cover, ${S} .overview, ${S} .sec, ${S} .doc-end { background: var(--bg); border-radius: var(--r-lg); margin: 0 0 18px; border: 1px solid var(--hair); box-shadow: var(--shadow); }
${S} .overview, ${S} .sec { padding: ${v(34)} ${v(38)}; }
${S} .doc-end { padding: ${v(24)} ${v(38)}; }

/* ---------------- cover ---------------- */
${S} .cover { position: relative; overflow: hidden; min-height: 680px; display: flex; flex-direction: column; color: var(--text); }
${S} .cv-logo { display: block; max-height: 52px; max-width: 210px; object-fit: contain; object-position: left center; }
${S} .cv-coname { font-family: var(--font-h); font-weight: 800; font-size: 18px; letter-spacing: -0.01em; }
${S} .cv-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; position: relative; z-index: 1; }
${S} .cv-chip { font-size: 12px; font-weight: 700; border-radius: 999px; padding: 6px 14px; white-space: nowrap; background: var(--accent); color: var(--on-accent); }
${S} .cv-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: .16em; text-transform: uppercase; }
${S} .cv-title { font-size: 44px; line-height: 1.05; letter-spacing: -0.025em; margin: 12px 0 14px; color: inherit; overflow-wrap: anywhere; }
${S} .cv-client { font-family: var(--font-h); font-size: 22px; font-weight: 700; }
${S} .cv-domain { font-size: 14px; opacity: .75; margin-top: 2px; }
${S} .cv-meta { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; font-size: 12px; position: relative; z-index: 1; }
${S} .cv-meta .k { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; opacity: .7; margin-bottom: 3px; }
${S} .cv-meta .v { display: block; font-weight: 600; overflow-wrap: anywhere; }
${S} .cv-contact { font-size: 11px; opacity: .75; margin-top: 14px; position: relative; z-index: 1; }
${S} .cv-contact .dot { margin: 0 8px; }
${S} .cv-deco { position: absolute; pointer-events: none; }
${S} .cv-glance { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0; margin-top: 34px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
${S} .cv-glance > div { padding: 16px 16px 16px 0; min-width: 0; }
${S} .cv-glance > div + div { border-left: 1px solid var(--border); padding-left: 18px; }
${S} .cv-glance .g-l { display: block; font-size: 9.5px; text-transform: uppercase; letter-spacing: .1em; font-weight: 700; color: var(--muted); }
${S} .cv-glance .g-v { display: block; font-family: var(--font-h); font-size: 30px; font-weight: 700; color: var(--heading); letter-spacing: -0.02em; line-height: 1.15; margin: 4px 0 2px; font-variant-numeric: lining-nums tabular-nums; }
${S} .cv-glance .g-d { font-size: 12px; font-weight: 700; }

/* band */
${S} .cv-band-l .cv-band { background: var(--primary); color: var(--on-primary); padding: 40px 44px 48px; min-height: 52%; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; flex: 0 0 auto; }
${S} .cv-band-l .cv-band .cv-head { margin-top: 90px; position: relative; z-index: 1; max-width: 80%; }
${S} .cv-band-l .cv-deco { right: -90px; top: -60px; width: 420px; height: 420px; }
${S} .cv-band-l .cv-rule { height: 8px; background: var(--accent); }
${S} .cv-band-l .cv-body { padding: 36px 44px; flex: 1; }
${S} .cv-band-l .cv-foot { padding: 0 44px 40px; }
${S} .cv-band-l .cv-foot .cv-meta { border-top: 1px solid var(--border); padding-top: 18px; }
${S} .cv-band-l .cv-eyebrow { opacity: .85; }

/* split */
${S} .cv-split-l { flex-direction: row; }
${S} .cv-split-l .cv-side { flex: 0 0 38%; background: ${primaryGrad}; color: var(--on-primary); padding: 40px 34px; display: flex; flex-direction: column; justify-content: space-between; position: relative; }
${S} .cv-split-l .cv-big { font-family: var(--font-h); font-weight: 800; font-size: 40px; line-height: 1; letter-spacing: -0.03em; display: flex; flex-direction: column; gap: 6px; overflow-wrap: anywhere; }
${S} .cv-split-l .cv-big .y { opacity: .55; }
${S} .cv-split-l .cv-accent { width: 64px; height: 10px; background: var(--accent); border-radius: 99px; }
${S} .cv-split-l .cv-main { flex: 1; padding: 64px 44px 40px; display: flex; flex-direction: column; min-width: 0; }
${S} .cv-split-l .cv-eyebrow { color: var(--primary-ink); }
${S} .cv-split-l .cv-title { font-size: 46px; color: var(--heading); }
${S} .cv-split-l .cv-spacer { flex: 1; min-height: 40px; }
${S} .cv-split-l .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px 24px; border-top: 1px solid var(--border); padding-top: 20px; }

/* full-bleed */
${S} .cv-full-l { background: ${p.dark ? coverDarkGrad : primaryGrad}; color: ${p.dark ? 'var(--text)' : 'var(--on-primary)'}; padding: 44px 48px 44px; justify-content: space-between; }
${S} .cv-full-l .cv-deco { right: -260px; bottom: -260px; width: 760px; height: 760px; }
${S} .cv-full-l .cv-head { position: relative; z-index: 1; margin: auto 0; padding: 60px 0; max-width: 78%; }
${S} .cv-full-l .cv-title { font-size: 58px; }
${S} .cv-full-l .cv-eyebrow { color: var(--accent); }
${S} .cv-full-l .cv-meta { border-top: 1px solid ${p.dark ? 'var(--border)' : 'rgba(255,255,255,.28)'}; padding-top: 18px; max-width: 72%; grid-template-columns: repeat(2, minmax(0, 1fr)); }

/* minimal */
${S} .cv-min-l { padding: 48px 56px; justify-content: space-between; border-top: 1px solid var(--border); }
${S} .cv-min-l .cv-row { border-bottom: 1px solid var(--border); padding-bottom: 18px; }
${S} .cv-min-l .cv-period { font-size: 12px; color: var(--muted); letter-spacing: .08em; text-transform: uppercase; }
${S} .cv-min-l .cv-head { margin: auto 0; padding: 60px 0; }
${S} .cv-min-l .cv-mark { display: block; width: 14px; height: 14px; background: var(--accent); margin-bottom: 28px; }
${S} .cv-min-l .cv-eyebrow { color: var(--muted); font-weight: 600; }
${S} .cv-min-l .cv-title { font-size: 52px; font-weight: 600; color: var(--heading); letter-spacing: -0.035em; }
${S} .cv-min-l .cv-client { font-weight: 500; }
${S} .cv-min-l .cv-meta { border-top: 1px solid var(--border); padding-top: 16px; }
${S} .cv-min-l .cv-meta .k { color: var(--muted); opacity: 1; }

/* centered */
${S} .cv-center-l { padding: 56px 48px 44px; text-align: center; justify-content: space-between; background: radial-gradient(120% 60% at 50% 0%, var(--primary-soft) 0%, var(--bg) 70%); }
${S} .cv-center-l .cv-center { margin: auto 0; display: flex; flex-direction: column; align-items: center; padding: 40px 0; }
${S} .cv-center-l .cv-logo { object-position: center; max-height: 60px; margin-bottom: 36px; }
${S} .cv-center-l .cv-coname { display: block; margin-bottom: 36px; font-size: 20px; }
${S} .cv-center-l .cv-orn { display: flex; align-items: center; gap: 10px; margin-bottom: 22px; }
${S} .cv-center-l .cv-orn span { display: block; width: 70px; height: 1px; background: var(--primary-ink); }
${S} .cv-center-l .cv-orn i { display: block; width: 9px; height: 9px; background: var(--accent); transform: rotate(45deg); }
${S} .cv-center-l .cv-eyebrow { color: var(--primary-ink); }
${S} .cv-center-l .cv-title { font-size: 50px; max-width: 86%; color: var(--heading); }
${S} .cv-center-l .cv-period { margin-top: 22px; font-size: 12px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
${S} .cv-center-l .cv-meta { border-top: 1px solid var(--border); padding-top: 16px; text-align: center; }
${S} .cv-center-l .cv-meta .k { color: var(--muted); opacity: 1; }

/* ---------------- overview / contents ---------------- */
${S} .ov-grid { display: grid; grid-template-columns: 1.25fr 1fr; gap: ${v(36)}; }
${S} .ov-h { font-size: 26px; margin-bottom: 12px; }
${S} .ov-h span { display: block; font-family: var(--font-b); font-size: 13px; font-weight: 500; color: var(--muted); letter-spacing: 0; margin-top: 6px; }
${S} .prose { font-size: 1.04em; line-height: 1.65; }
${S} .toc ol { list-style: none; }
${S} .toc li { border-bottom: 1px solid var(--hair); break-inside: avoid; }
${S} .toc li:first-child { border-top: 1px solid var(--hair); }
${S} .toc a { display: flex; gap: 12px; align-items: baseline; padding: 4px 0; font-size: 12.5px; }
${S} .toc-n { font-family: var(--font-h); font-weight: 700; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; min-width: 22px; }
${S} .toc-t { font-weight: 600; color: var(--heading); }

/* ---------------- section headings ---------------- */
${S} .sec-h { display: flex; align-items: center; gap: 14px; margin-bottom: ${v(20)}; }
${S} .sec-h h2 { font-size: 24px; flex: 1; min-width: 0; }
${S} .sec-n { font-family: var(--font-h); font-weight: 800; font-size: 13px; color: var(--primary-ink); font-variant-numeric: lining-nums tabular-nums; white-space: nowrap; }
${S} .sec-k { display: none; }
${S} .sec-logo { max-height: 22px; max-width: 90px; object-fit: contain; opacity: .9; margin-left: auto; }
${S}.h-numbered .sec-n { background: var(--primary); color: var(--on-primary); min-width: 36px; height: 36px; padding: 0 6px; border-radius: var(--r-sm); display: inline-grid; place-items: center; font-size: 14px; }
${S}.h-underline .sec-h { border-bottom: 2px solid var(--primary-ink); padding-bottom: 12px; }
${S}.h-bar .sec-h { display: grid; grid-template-columns: 1fr auto; gap: 2px 14px; border-left: 6px solid var(--primary); padding: 2px 0 2px 16px; }
${S}.h-bar .sec-h .sec-n { grid-column: 1; font-size: 10.5px; letter-spacing: .14em; text-transform: uppercase; color: var(--muted); }
${S}.h-bar .sec-h h2 { grid-column: 1; }
${S}.h-bar .sec-h .sec-logo { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
${S}.h-bar .sec-k, ${S}.h-caps .sec-k { display: inline; }
${S}.h-caps .sec-h { display: grid; grid-template-columns: 1fr auto; gap: 6px 14px; border-bottom: 1px solid var(--border); padding-bottom: 14px; }
${S}.h-caps .sec-h .sec-n { grid-column: 1; font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: var(--muted); font-weight: 600; }
${S}.h-caps .sec-h h2 { grid-column: 1; font-size: 15px; text-transform: uppercase; letter-spacing: .14em; font-weight: 700; }
${S}.h-caps .sec-h .sec-logo { grid-column: 2; grid-row: 1 / span 2; align-self: center; }
${S}.h-plain .sec-n { color: var(--muted); }
${S} .sec h3 { font-family: var(--font-b); font-size: 11px; text-transform: uppercase; letter-spacing: .09em; color: var(--muted); margin: ${v(24)} 0 ${v(10)}; font-weight: 700; display: flex; align-items: center; gap: 8px; }
${S} .sec h3::before { content: ""; width: 8px; height: 8px; border-radius: 2px; background: var(--accent); flex: 0 0 auto; }
${S}.h-caps .sec h3::before { display: none; }
${S} .chart h3 { margin-top: 0; }

/* ---------------- cards ---------------- */
${S} .card { border-radius: var(--r); padding: ${v(14)} ${v(16)}; min-width: 0; background: var(--bg); }
${S}.card-outline .card { border: 1px solid var(--border); }
${S}.card-outline .kpi { border-top: 3px solid var(--primary-ink); }
${S}.card-shadow .card { box-shadow: var(--shadow); border: 1px solid var(--hair); }
${S}.card-flat .card { background: var(--surface); }
${S}.card-filled .card { background: var(--surface); }
${S}.card-filled .kpi { background: var(--primary); color: var(--on-primary); }
${S}.card-filled .kpi:first-child { background: var(--accent); color: var(--on-accent); }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-v, ${S}.card-filled .kpi .kpi-s { color: inherit; }
${S}.card-filled .kpi .kpi-l, ${S}.card-filled .kpi .kpi-s { opacity: .8; }
${S}.card-filled .kpi .kpi-d { background: #ffffff; border-radius: 999px; padding: 1px 8px; }
${S}.card-filled .kpi .kpi-d.good { color: #047857; } ${S}.card-filled .kpi .kpi-d.bad { color: #be123c; } ${S}.card-filled .kpi .kpi-d.flat { color: #475569; }
${S} .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: ${v(12)}; }
${S} .kpis.k3 { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom: 8px; }
${S} .kpi-l { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
${S} .kpi-v { font-family: var(--font-h); font-size: 26px; font-weight: 700; color: var(--heading); margin: 4px 0 2px; font-variant-numeric: lining-nums tabular-nums; letter-spacing: -0.02em; line-height: 1.1; }
${S} .kpi-f { display: flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; }
${S} .kpi-d { font-size: 12px; font-weight: 700; white-space: nowrap; }
${S} .kpi-s { font-size: 11px; color: var(--muted); }
${S} .split { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(12)}; margin-bottom: 6px; }
${S} .caption { font-size: 11px; color: var(--muted); margin-top: 10px; }
${S} .bullets { padding-left: 20px; list-style: disc; }
${S} .bullets li { margin-bottom: 7px; }
${S} .bullets li::marker { color: var(--primary-ink); }
${S} .good { color: var(--good); } ${S} .bad { color: var(--bad); } ${S} .flat { color: var(--flat); } ${S} .muted { color: var(--faint); }
${S} .src { display: inline-block; margin-left: 4px; padding: 0 5px; border: 1px solid currentColor; border-radius: 999px; font-size: 9px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; line-height: 14px; vertical-align: 1px; white-space: nowrap; opacity: .7; }
${S} .note { border-radius: var(--r-sm); padding: 10px 13px; font-size: 12px; margin: 6px 0 10px; }
${S} .note.warn { background: var(--warn-bg); border: 1px solid var(--warn-bd); color: var(--warn-tx); }
${S} .note.info { background: var(--surface); border: 1px solid var(--hair); color: var(--muted); }
${S} .comment { background: var(--accent-soft); border-left: 4px solid var(--accent); border-radius: var(--r-sm); padding: 12px 16px; margin-bottom: ${v(18)}; }
${S} .comment-h { font-size: 10px; text-transform: uppercase; letter-spacing: .1em; font-weight: 800; color: var(--heading); margin-bottom: 3px; }
${S} .comment p { margin: 0; }

/* ---------------- charts, bars ---------------- */
${S} .charts { display: grid; grid-template-columns: 1fr 1fr; gap: ${v(14)}; }
${S} .chart svg { margin-top: 4px; }
${S} .legend { display: flex; flex-wrap: wrap; gap: 6px 16px; font-size: 11px; color: var(--muted); margin-top: 6px; }
${S} .legend b { color: var(--heading); }
${S} .legend i { display: inline-block; width: 16px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 6px; }
${S} .legend i.dash { background: repeating-linear-gradient(90deg, var(--faint) 0 4px, transparent 4px 7px); }
${S} .two { display: grid; grid-template-columns: 3fr 2fr; gap: ${v(22)}; }
${S} .two.even { grid-template-columns: 1fr 1fr; }
${S} .two > div { min-width: 0; }
${S} .bars { display: grid; gap: 7px; }
${S} .bar { display: grid; grid-template-columns: 86px 1fr 72px; gap: 10px; align-items: center; font-size: 12px; }
${S} .bl { color: var(--muted); font-weight: 600; }
${S} .bt { background: var(--surface); border-radius: var(--r-sm); height: 14px; overflow: hidden; display: block; }
${S} .bt span { display: block; height: 100%; border-radius: var(--r-sm); }
${S} .bv { text-align: right; font-weight: 700; font-variant-numeric: lining-nums tabular-nums; color: var(--heading); }
${S} .mini { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
${S} .mini .card { font-size: 12px; color: var(--muted); padding: ${v(10)} ${v(12)}; }
${S} .mini b { display: block; font-family: var(--font-h); font-size: 22px; line-height: 1.2; }

/* ---------------- tables ---------------- */
${S} .tbl { overflow-x: auto; }
${S} table { width: 100%; border-collapse: collapse; font-size: 12px; }
${S} thead { display: table-header-group; }
${S} th { text-align: left; font-size: 9.5px; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); padding: ${v(9)} ${v(12)}; white-space: nowrap; font-weight: 700; }
${S} td { padding: ${v(9)} ${v(12)}; vertical-align: top; }
${S} .r { text-align: right; white-space: nowrap; }
${S} .main { font-weight: 600; color: var(--heading); overflow-wrap: anywhere; }
${S} .num { font-weight: 700; color: var(--heading); font-variant-numeric: lining-nums tabular-nums; }
${S} .sub { font-size: 10.5px; color: var(--muted); font-variant-numeric: lining-nums tabular-nums; }
${S} td.r .plan, ${S} .plan { text-align: left; white-space: normal; min-width: 160px; }
${S} .plan ul { padding-left: 14px; list-style: disc; }
${S}.tbl-lines th { border-bottom: 1.5px solid var(--heading); }
${S}.tbl-lines td { border-bottom: 1px solid var(--hair); }
${S}.tbl-zebra .tbl { border-radius: var(--r-sm); }
${S}.tbl-zebra th { background: var(--primary-soft); color: var(--primary-ink); }
${S}.tbl-zebra tbody tr:nth-child(even) td { background: var(--surface); }
${S}.tbl-boxed .tbl { border: 1px solid var(--border); border-radius: var(--r-sm); }
${S}.tbl-boxed th { background: var(--primary); color: var(--on-primary); }
${S}.tbl-boxed td { border-top: 1px solid var(--border); }
${S}.tbl-boxed td + td, ${S}.tbl-boxed th + th { border-left: 1px solid var(--hair); }
${S}.tbl-minimal th { border-bottom: 1px solid var(--border); font-weight: 600; }
${S}.tbl-minimal td { border-bottom: 1px solid var(--hair); }
${S}.tbl-minimal th:first-child, ${S}.tbl-minimal td:first-child { padding-left: 0; }
${S}.tbl-minimal th:last-child, ${S}.tbl-minimal td:last-child { padding-right: 0; }
${S} tbody tr:last-child td { border-bottom: 0; }
${S} .pill { display: inline-block; font-size: 10px; font-weight: 700; border-radius: 999px; padding: 1px 8px; background: var(--surface); color: var(--muted); border: 1px solid var(--hair); white-space: nowrap; }
${S} .pill.win { background: var(--good-soft); color: var(--good); border-color: transparent; }
${S} .pill.loss { background: var(--bad-soft); color: var(--bad); border-color: transparent; }
${S} .tasks { list-style: none; border: 1px solid var(--hair); border-radius: var(--r-sm); }
${S} .tasks li { padding: ${v(9)} ${v(13)}; border-bottom: 1px solid var(--hair); }
${S} .tasks li:last-child { border-bottom: 0; }
${S} .recs { list-style: none; display: grid; gap: 10px; }
${S} .recs li { display: flex; gap: 14px; align-items: flex-start; }
${S} .rec-n { flex: 0 0 auto; width: 26px; height: 26px; border-radius: 999px; background: var(--primary); color: var(--on-primary); display: grid; place-items: center; font-weight: 800; font-size: 12px; font-family: var(--font-h); }
${S}.card-filled .recs li { background: var(--surface); }

/* ---------------- end matter ---------------- */
${S} .end-row { display: flex; justify-content: space-between; gap: 24px; align-items: flex-end; flex-wrap: wrap; }
${S} .end-logo { display: block; max-height: 38px; max-width: 170px; object-fit: contain; margin-bottom: 6px; }
${S} .end-name { font-family: var(--font-h); font-weight: 700; color: var(--heading); }
${S} .end-contact, ${S} .end-meta { font-size: 11px; color: var(--muted); }
${S} .end-meta { text-align: right; }
${S} .doc-end { border-top: 3px solid var(--primary); }
${S} .end-note { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--hair); font-size: 10.5px; color: var(--muted); }

/* ---------------- narrow containers (phones, side panels) ---------------- */
@container (max-width: 600px) {
  ${S} .kpis, ${S} .kpis.k3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .charts, ${S} .two, ${S} .two.even, ${S} .split, ${S} .ov-grid { grid-template-columns: 1fr; }
  ${S} .overview, ${S} .sec { padding: 22px 18px; }
  ${S} .doc-end { padding: 18px; }
  ${S} .cover { min-height: 0; }
  ${S} .cv-band-l .cv-band, ${S} .cv-full-l, ${S} .cv-min-l, ${S} .cv-center-l { padding-left: 22px; padding-right: 22px; }
  ${S} .cv-band-l .cv-body, ${S} .cv-band-l .cv-foot { padding-left: 22px; padding-right: 22px; }
  ${S} .cv-band-l .cv-band .cv-head { margin-top: 48px; max-width: none; }
  ${S} .cv-split-l { flex-direction: column; }
  ${S} .cv-split-l .cv-side { padding: 24px 22px; gap: 24px; }
  ${S} .cv-split-l .cv-big { font-size: 30px; flex-direction: row; gap: 10px; }
  ${S} .cv-split-l .cv-main { padding: 28px 22px; }
  ${S} .cv-title, ${S} .cv-split-l .cv-title, ${S} .cv-full-l .cv-title, ${S} .cv-min-l .cv-title, ${S} .cv-center-l .cv-title { font-size: 30px; max-width: none; }
  ${S} .cv-full-l .cv-head, ${S} .cv-min-l .cv-head { padding: 36px 0; max-width: none; }
  ${S} .cv-full-l .cv-meta { max-width: none; }
  ${S} .cv-full-l .cv-deco { width: 420px; height: 420px; right: -250px; bottom: -250px; opacity: .85; }
  ${S} .cv-full-l .cv-foot { padding-right: 70px; }
  ${S} .cv-meta { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  ${S} .cv-glance .g-v { font-size: 22px; }
  ${S} .cv-glance > div + div { padding-left: 10px; }
  ${S} .cv-row { flex-wrap: wrap; }
  ${S} .sec-h h2 { font-size: 20px; }
  ${S} .end-meta { text-align: left; }
}
@container (max-width: 480px) {
  ${S} .opt { display: none; }
  ${S} .kpi-v { font-size: 21px; }
  ${S} th, ${S} td { padding-left: 8px; padding-right: 8px; }
  ${S} .bar { grid-template-columns: 70px 1fr 56px; gap: 6px; }
  ${S} .plan { min-width: 0; }
}
`;
};

/** Page / print rules for the standalone document. `P` is the selector prefix for print-layout rules. */
const printRules = (P: string, parts: ReportParts) => {
  const { pdf } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const paged = pdf.pageBreaks;
  return `
${P}html, ${P}body { background: ${parts.palette.bg} !important; }
${P}body { margin: 0; }
${P}.toolbar { display: none !important; }
${P}.rpt { max-width: none; margin: 0; padding: 0; }
${P}.rpt .cover, ${P}.rpt .overview, ${P}.rpt .sec, ${P}.rpt .doc-end { border: 0; border-radius: 0; box-shadow: none; margin: 0; }
${P}.rpt .overview, ${P}.rpt .sec { padding: 0 0 9mm; }
${P}.rpt .overview { padding-bottom: 6mm; }
${P}.rpt .doc-end { padding: 5mm 0 0; margin-top: 4mm; }
${P}.rpt .cover { height: calc(${sz.h}mm - 2px); min-height: 0; ${paged ? 'page: cover; break-after: page; page-break-after: always;' : ''} }
${P}.rpt .tbl { overflow: visible; }
${P}.rpt .sec-h, ${P}.rpt .sec h3, ${P}.rpt .eyebrow { break-after: avoid; page-break-after: avoid; }
${P}.rpt .card, ${P}.rpt .chart, ${P}.rpt tr, ${P}.rpt .comment, ${P}.rpt .note, ${P}.rpt .tasks li, ${P}.rpt .bar, ${P}.rpt .recs li, ${P}.rpt .split, ${P}.rpt .kpis, ${P}.rpt .doc-end { break-inside: avoid; page-break-inside: avoid; }
${paged ? `${P}.rpt .sec + .sec { break-before: page; page-break-before: always; }${pdf.orientation === 'landscape' ? ` ${P}.rpt .overview { break-after: page; page-break-after: always; }` : ''}` : `${P}.rpt { width: ${sz.w}mm; } ${P}.rpt .rpt-body { padding: 12mm 13mm 10mm; }`}
`;
};

const pageCss = (parts: ReportParts & { footerLine: string }) => {
  const { pdf, palette: p } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const fontB = REPORT_FONTS[parts.branding.bodyFont]?.css || REPORT_FONTS.inter.css;
  const box = `font-family: ${fontB}; font-size: 8px; color: ${p.muted};`;
  if (!pdf.pageBreaks) {
    // One continuous page: the height is replaced at print time (pdf.ts, or the script below in the standalone file).
    return `@page { size: ${sz.w}mm ${sz.h}mm; margin: 0; background: ${p.bg}; }`;
  }
  return `@page { size: A4 ${pdf.orientation}; margin: 15mm 14mm 17mm; background: ${p.bg};
  @top-left { content: ${cssStr(parts.clientName)}; ${box} vertical-align: bottom; padding-bottom: 3mm; }
  @top-right { content: ${cssStr(`Monthly SEO report · ${parts.periodLabel}`)}; ${box} vertical-align: bottom; padding-bottom: 3mm; }
  @bottom-left { content: ${cssStr(parts.footerLine)}; ${box} vertical-align: top; padding-top: 3mm; }
  @bottom-right { content: "Page " counter(page) " of " counter(pages); ${box} vertical-align: top; padding-top: 3mm; }
}
@page cover { margin: 0; @top-left { content: none; } @top-right { content: none; } @bottom-left { content: none; } @bottom-right { content: none; } }`;
};

/* ------------------------------------------------------------------ */
/* Full document                                                       */
/* ------------------------------------------------------------------ */
export const buildReportHtml = (raw: MonthlyReport, website: Website, company: CompanyProfile, opts: ReportRenderOptions = {}): string => {
  const base = buildReportParts(raw, website, company, opts);
  const parts = { ...base, footerLine: [company.name, company.website].map(x => (x || '').trim()).filter(Boolean).join(' · ') || base.clientName };
  const { palette: p, pdf } = parts;
  const sz = pageSizeMm(pdf.orientation);
  const sections = parts.sections.map(sec => `<section class="sec" id="sec-${sec.id}">${sec.head}${sec.comment}${sec.body}</section>`).join('\n');
  const fontLink = parts.fontHref
    ? `<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="${esc(parts.fontHref)}">`
    : '';
  const continuousScript = pdf.pageBreaks
    ? ''
    : `<script>(function(){function fit(){var h=document.documentElement;h.classList.add('as-print');var mm=Math.ceil(h.scrollHeight*25.4/96)+2;var s=document.getElementById('page-fit')||document.head.appendChild(document.createElement('style'));s.id='page-fit';s.textContent='@page{size:${sz.w}mm '+mm+'mm;margin:0}';}window.addEventListener('beforeprint',fit);window.addEventListener('afterprint',function(){document.documentElement.classList.remove('as-print');});})();</script>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(parts.docTitle)}</title>
<meta name="sitelift-pdf-title" content="${esc(reportPdfFileName(raw, website, pdf).replace(/\.pdf$/, ''))}">
${fontLink}
<style>
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: ${p.backdrop}; }
  body { margin: 0; background: ${p.backdrop}; }
  .rpt { max-width: 920px; margin: 0 auto; padding: 24px 16px 40px; }
  .toolbar { max-width: 920px; margin: 0 auto; padding: 16px 16px 0; display: flex; justify-content: flex-end; }
  .toolbar button { font: 700 12px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: ${p.primary}; color: ${p.onPrimary}; border: 0; border-radius: 10px; padding: 11px 18px; cursor: pointer; }
  @media (max-width: 640px) { .rpt { padding: 12px 10px 28px; } }
${parts.css('.rpt')}
${pageCss(parts)}
@media print {
${printRules('', parts)}
}
${printRules('html.as-print ', parts)}
</style>
${continuousScript}
</head>
<body>
<div class="toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<main class="${parts.rootClass}" data-orientation="${pdf.orientation}" data-page-breaks="${pdf.pageBreaks ? 'on' : 'off'}">
${parts.cover}
<div class="rpt-body">
${parts.overview}
${sections}
${parts.end}
</div>
</main>
</body>
</html>`;
};

/* ------------------------------------------------------------------ */
/* CSV of the key tables                                               */
/* ------------------------------------------------------------------ */
const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const buildReportCsv = (raw: MonthlyReport, website: Website): string => {
  const { report, sets } = applyExclusions(cleanReport(raw));
  const s = report.snapshotData;
  const out: unknown[][] = [];
  const block = (title: string, head: string[], rows: unknown[][]) => {
    out.push([title], head, ...rows, []);
  };
  out.push(['Report', report.title], ['Website', website.domain], ['Period', s.period.label], ['Compared with', s.period.prevLabel], ['Generated', report.createdAt], []);
  const k = s.kpis;
  const metricRows: [string, string, number | null, number | null][] = [
    ['sessions', 'Sessions', k.sessions.cur, k.sessions.prev],
    ['organicSessions', 'Organic sessions', k.organicSessions.cur, k.organicSessions.prev],
    ['clicks', 'Organic clicks', k.clicks.cur, k.clicks.prev],
    ['impressions', 'Impressions', k.impressions.cur, k.impressions.prev],
    ['ctr', 'CTR %', k.ctr.cur, k.ctr.prev],
    ['position', 'Avg position', k.position.cur, k.position.prev],
    ['top3', 'Keywords in top 3', k.top3.cur, k.top3.prev],
    ['top10', 'Keywords in top 10', k.top10.cur, k.top10.prev],
    ['conversions', 'Conversions', k.conversions.cur, k.conversions.prev],
    ['tasks', 'Tasks completed', k.completedTasks, null]
  ];
  block('Key metrics', ['Metric', 'This period', 'Previous period'], metricRows.filter(([key]) => !sets.metrics.has(key)).map(([, label, cur, prev]) => [label, cur, prev]));
  block('Top pages', ['Page', 'Category', 'Clicks', 'Prev clicks', 'Sessions', 'Prev sessions', 'Impressions', 'Position', 'Prev position'],
    s.topPages.map(p => [p.path, p.category, p.clicks, p.prevClicks, p.sessions, p.prevSessions, p.impressions, p.position || null, p.prevPosition || null]));
  block('Top queries', ['Query', 'Branded', 'Clicks', 'Prev clicks', 'Impressions', 'Prev impressions', 'CTR %', 'Position', 'Prev position'],
    [...s.topNonBrandedQueries, ...s.topBrandedQueries].map(q => [q.query, q.isBranded ? 'yes' : 'no', q.clicks, q.prevClicks, q.impressions, q.prevImpressions, q.ctr, q.position || null, q.prevPosition || null]));
  block('Keyword rankings', ['Keyword', 'Rank', 'Previous rank', 'Checked this month', 'Rank source', 'Market', 'Category', 'URL'],
    s.keywords.all.map(r => [r.keyword, r.rank, r.prevRank, r.checked ? 'yes' : 'no', r.checked && r.source ? (r.source === 'live' ? 'Live' : 'Estimate') : '', r.checked ? r.scope || '' : '', r.category, r.url]));
  block('Declining pages', ['Page', 'Category', 'Sessions', 'Prev sessions', 'Loss', 'Drop %', 'Clicks', 'Prev clicks', 'Priority', 'Planned actions'],
    s.declining.map(d => [d.path, d.category, d.sessions, d.prevSessions, d.loss, d.dropPct, d.clicks, d.prevClicks, d.priority, d.actions.map(a => `${a.title} (${a.status})`).join('; ')]));
  block('Work', ['Status', 'Task', 'Type', 'Date', 'Page / keyword', 'Priority'], [
    ...s.work.completed.map(a => ['Completed', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.inProgress.map(a => ['In progress', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority]),
    ...s.work.nextMonth.map(a => ['Next month', a.title, a.typeLabel, a.date, a.page || a.keyword, a.priority])
  ]);
  block('Optimization results', ['Page', 'Result', 'Sessions before', 'Sessions after', 'Clicks before', 'Clicks after', 'Position before', 'Position after'],
    s.pipelineWins.map(p => [p.path, p.outcomeLabel, p.before.sessions, p.after.sessions, p.before.clicks, p.after.clicks, p.before.position || null, p.after.position || null]));
  const a = s.aiVisibility;
  if (a) {
    const o = a.aiOverview;
    const ref = a.referrals;
    const b = a.branded;
    block('AI & search visibility', ['Metric', 'This period', 'Previous period', 'Note'], [
      ['AI Overviews & AI Mode clicks', o.cur?.clicks ?? 'n/a', o.prev?.clicks ?? 'n/a', o.note],
      ['AI Overviews & AI Mode impressions', o.cur?.impressions ?? 'n/a', o.prev?.impressions ?? 'n/a', ''],
      ['AI Overviews & AI Mode CTR %', o.cur?.ctr ?? 'n/a', o.prev?.ctr ?? 'n/a', ''],
      ['AI assistant sessions', ref.sessions.cur ?? 'n/a', ref.sessions.prev ?? 'n/a', ref.note],
      ['AI assistant engaged sessions', ref.engagedSessions.cur ?? 'n/a', ref.engagedSessions.prev ?? 'n/a', ''],
      ['AI assistant key events', ref.keyEvents.cur ?? 'n/a', ref.keyEvents.prev ?? 'n/a', ''],
      ...(b.status === 'ok'
        ? [
            ['Branded clicks (Google classification)', b.branded.clicks, b.branded.prevClicks ?? 'n/a', b.note],
            ['Non-branded clicks (Google classification)', b.nonBranded.clicks, b.nonBranded.prevClicks ?? 'n/a', '']
          ]
        : [['Branded vs non-branded (Google classification)', 'n/a', 'n/a', b.note]]),
      ...(a.searchTypes.length
        ? a.searchTypes.flatMap(t => [
            [`${t.label} clicks`, t.clicks, t.prevClicks ?? 'n/a', ''],
            [`${t.label} impressions`, t.impressions, t.prevImpressions ?? 'n/a', '']
          ])
        : [['Other Google surfaces', 'n/a', 'n/a', a.searchTypesNote]])
    ]);
    if (ref.sources.length)
      block('AI assistants', ['Assistant', 'Sessions', 'Prev sessions', 'Engaged sessions', 'Key events'], ref.sources.map(x => [x.label, x.sessions, x.prevSessions, x.engagedSessions, x.keyEvents]));
    if (ref.pages.length)
      block('Landing pages from AI assistants', ['Page', 'Sessions', 'Prev sessions', 'Key events', 'Main assistant'], ref.pages.map(x => [x.path, x.sessions, x.prevSessions, x.keyEvents, x.topSource]));
  }
  return '\ufeff' + out.map(r => r.map(csvCell).join(',')).join('\r\n');
};

export const reportFileBase = (report: MonthlyReport, website: Website) =>
  `seo-report-${website.domain.replace(/[^a-z0-9.-]+/gi, '-')}-${report.month}`.toLowerCase();

/** Short summary of figures in the subject line, e.g. for list items. */
export const reportHeadline = (report: MonthlyReport) => {
  const k = report.snapshotData.kpis;
  const parts: string[] = [];
  if (k.clicks.cur !== null) parts.push(`${compact(k.clicks.cur)} clicks`);
  if (k.sessions.cur !== null) parts.push(`${compact(k.sessions.cur)} sessions`);
  return parts.join(' · ') || 'No Google data';
};
