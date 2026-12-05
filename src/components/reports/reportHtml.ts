import { CompanyProfile, MonthlyReport, ReportQueryRow, ReportSectionId, Website } from '../../types';
import { fmt, signed, compact } from '../ui/metrics';
import { sectionLabel } from '../../services/reportGenerator';
import {
  esc,
  cleanReport,
  resolveMeta,
  kpiCards,
  dataNotes,
  sectionEmptyNote,
  trendChartSvg,
  trendTotals,
  positionChangeText,
  rankText,
  rankMove,
  tint,
  visibleSections,
  aiVisibilityCards,
  brandedShare,
  countChange,
  AI_SECTION_MISSING,
  KpiCard,
  Tone
} from './reportShared';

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
const table = (head: string[], rows: string[][], numericFrom = 1) =>
  `<div class="tbl"><table><thead><tr>${head.map((h, i) => `<th${i >= numericFrom ? ' class="r"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows
    .map(r => `<tr>${r.map((c, i) => `<td${i >= numericFrom ? ' class="r"' : ''}>${c}</td>`).join('')}</tr>`)
    .join('')}</tbody></table></div>`;
const cell = (main: string, sub?: string) => `<div class="main">${esc(main)}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}`;
const multiline = (t: string) => esc(t).replace(/\r?\n/g, '<br>');
const kpiGrid = (cards: KpiCard[], cls = 'kpis') =>
  `<div class="${cls}">${cards
    .map(
      k => `<div class="kpi"><div class="kpi-l">${esc(k.label)}</div><div class="kpi-v">${esc(k.value)}</div>${
        k.delta ? `<div class="kpi-d ${toneCls(k.tone)}">${esc(k.delta)}</div>` : ''
      }<div class="kpi-s">${esc(k.sub)}</div></div>`
    )
    .join('')}</div>`;
const countCell = (cur: number, prev: number | null) => {
  const c = countChange(cur, prev);
  return `<div class="num">${fmt(cur)}</div><div class="sub">${prev === null ? 'prev n/a' : `${fmt(prev)} → <b class="${toneCls(c.tone)}">${esc(c.text)}</b>`}</div>`;
};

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
    ])
  );

const sectionBody = (id: ReportSectionId, r: MonthlyReport, color: string): string => {
  const s = r.snapshotData;
  const n = dataNotes(r);
  const empty = sectionEmptyNote(id, r);
  switch (id) {
    case 'summary': {
      const cards = kpiCards(r)
        .map(
          k => `<div class="kpi"><div class="kpi-l">${esc(k.label)}</div><div class="kpi-v">${esc(k.value)}</div>${
            k.delta ? `<div class="kpi-d ${toneCls(k.tone)}">${esc(k.delta)}</div>` : ''
          }<div class="kpi-s">${esc(k.sub)}</div></div>`
        )
        .join('');
      return `<div class="kpis">${cards}</div>
        <p class="caption">${esc(s.period.label)} compared with ${esc(s.period.prevLabel)}. Clicks, impressions, CTR and position from Google Search Console; sessions from Google Analytics 4; positions of tracked keywords from rank checks. Avg position: ▲ = moved up.</p>
        <h3>Highlights</h3><ul class="bullets">${s.narrative.map(b => `<li>${esc(b)}</li>`).join('')}</ul>
        ${s.aiSummary ? `<h3>Analyst summary</h3><p>${multiline(s.aiSummary)}</p>` : ''}`;
    }
    case 'traffic': {
      if (empty) return note(empty);
      const chart = (pick: 'sessions' | 'clicks', title: string, missing: string) => {
        const c = trendTotals(s.trend.cur, pick);
        const p = trendTotals(s.trend.prev, pick);
        if (c === null) return `<div class="chart"><h3>${title}</h3>${note(missing)}</div>`;
        return `<div class="chart"><h3>${title}</h3>${trendChartSvg({ cur: s.trend.cur, prev: s.trend.prev, pick, color, ariaLabel: `${title} by day` })}
          <div class="legend"><span><i style="background:${color}"></i>${esc(s.period.label)}: <b>${fmt(c)}</b></span><span><i class="dash"></i>${esc(s.period.prevLabel)}: <b>${p === null ? 'no data' : fmt(p)}</b></span></div></div>`;
      };
      return `<div class="charts">${chart('sessions', 'Sessions per day', n.ga)}${chart('clicks', 'Organic clicks per day', n.gsc)}</div>
        <p class="caption">Day of month on the horizontal axis. Solid line: this month; dashed: previous month.</p>
        ${
          s.channels.length
            ? `<h3>Sessions by channel</h3>${table(
                ['Channel', 'Sessions', 'Share'],
                s.channels.map(c => [cell(c.channel), change(c.sessions, c.prevSessions, 0, { pct: true }), `<div class="num">${fmt(c.sharePct, 1)}%</div>`])
              )}`
            : ''
        }`;
    }
    case 'topPages':
      if (empty) return note(empty);
      return `${n.ga ? note(n.ga, 'info') : ''}${n.gsc ? note(n.gsc, 'info') : ''}${table(
        ['Page', 'Clicks', 'Sessions', 'Position'],
        s.topPages.map(p => [cell(p.path, p.category), change(p.clicks, p.prevClicks), change(p.sessions, p.prevSessions), position(p.position, p.prevPosition)])
      )}`;
    case 'topQueries': {
      if (empty) return note(empty);
      const b = s.brandSplit;
      const total = b ? b.branded.clicks + b.nonBranded.clicks : 0;
      const split =
        b && total > 0
          ? `<div class="split"><div><div class="kpi-l">Non-branded clicks</div><div class="kpi-v">${fmt(b.nonBranded.clicks)}</div><div class="kpi-s">${fmt((b.nonBranded.clicks / total) * 100, 0)}% of clicks · was ${fmt(b.nonBranded.prevClicks)}</div></div><div><div class="kpi-l">Branded clicks</div><div class="kpi-v">${fmt(b.branded.clicks)}</div><div class="kpi-s">${fmt((b.branded.clicks / total) * 100, 0)}% of clicks · was ${fmt(b.branded.prevClicks)}</div></div></div>
             <p class="caption">Branded = the query contains ${(s.dataStatus.brandTerms || []).map(t => `“${esc(t)}”`).join(', ') || 'a brand term'}.</p>`
          : '';
      const hasBrand = s.topBrandedQueries.length > 0;
      return hasBrand
        ? `${split}<h3>Non-branded queries</h3>${s.topNonBrandedQueries.length ? queryTable(s.topNonBrandedQueries) : note('No non-branded queries received impressions.', 'info')}<h3>Branded queries</h3>${queryTable(s.topBrandedQueries)}`
        : `${split}${queryTable(s.topQueries)}`;
    }
    case 'keywords': {
      if (empty) return note(empty);
      const k = s.keywords;
      const maxB = Math.max(1, ...k.buckets.map(b => b.count));
      const bars = k.buckets
        .map(
          b => `<div class="bar"><span class="bl">${esc(b.label)}</span><span class="bt"><span style="width:${((b.count / maxB) * 100).toFixed(1)}%;background:${b.key === 'none' ? '#cbd5e1' : color}"></span></span><span class="bv">${fmt(b.count)}${
            b.prevCount !== null ? ` <small class="${toneCls(b.key === 'none' ? toneOf(b.count - b.prevCount, false) : toneOf(b.count - b.prevCount))}">${signed(b.count - b.prevCount)}</small>` : ''
          }</span></div>`
        )
        .join('');
      const kwTable = (rows: typeof k.gainers) =>
        table(
          ['Keyword', 'Now', 'Before', 'Change'],
          rows.map(w => {
            const m = rankMove(w.rank, w.prevRank, w.checked, w.prevChecked);
            return [cell(w.keyword, w.url ? w.url.replace(/^https?:\/\/[^/]+/, '') : ''), esc(rankText(w.rank, w.checked)), esc(rankText(w.prevRank, w.prevChecked)), `<b class="${toneCls(m.tone)}">${esc(m.text)}</b>`];
          })
        );
      return `${note(n.rankInfo, 'info')}${note(n.prevRanks, 'info')}
        <div class="two"><div><h3>Ranking distribution (${fmt(k.checked)} of ${fmt(k.tracked)} checked)</h3><div class="bars">${bars}</div></div>
        <div><h3>Movement</h3><div class="mini"><div><b class="good">${fmt(k.improved)}</b> improved</div><div><b class="bad">${fmt(k.declined)}</b> declined</div><div><b class="good">${fmt(k.newlyRanking)}</b> newly ranking</div><div><b class="bad">${fmt(k.lost)}</b> dropped out</div></div></div></div>
        <h3>Biggest gainers</h3>${k.gainers.length ? kwTable(k.gainers) : note('No keyword moved up compared with the previous rank check.', 'info')}
        <h3>Biggest losers</h3>${k.losers.length ? kwTable(k.losers) : note('No keyword moved down compared with the previous rank check.', 'info')}`;
    }
    case 'declining':
      if (empty) return note(empty, s.dataStatus.ga4Rows ? 'info' : 'warn');
      return table(
        ['Page', 'Sessions', 'Clicks', 'Recovery plan'],
        s.declining.map(d => [
          cell(d.path, `${d.category} · ${d.priority} priority`),
          `<div class="num">${fmt(d.sessions)}</div><div class="sub">${fmt(d.prevSessions)} → <b class="bad">${signed(-Math.abs(d.loss))} (${signed(-Math.abs(d.dropPct), 1, '%')})</b></div>`,
          change(d.clicks, d.prevClicks),
          `<div class="plan">${
            d.actions.length ? `<ul>${d.actions.map(a => `<li>${esc(a.title)} <span class="pill">${esc(a.status)}</span></li>`).join('')}</ul>` : `<div class="sub">Suggested: ${esc(d.suggestedAction)}</div>`
          }</div>`
        ]),
        1
      );
    case 'work': {
      const w = s.work;
      const list = (rows: typeof w.completed, empty: string, dateLabel: string) =>
        rows.length
          ? `<ul class="tasks">${rows
              .map(
                a => `<li><div class="main">${esc(a.title)}${a.carryOver ? ' <span class="pill">carried over</span>' : ''}</div><div class="sub">${esc(
                  [a.typeLabel, a.page || a.keyword, a.date ? `${dateLabel} ${a.date}` : '', a.assignee].filter(Boolean).join(' · ')
                )}</div></li>`
              )
              .join('')}</ul>`
          : note(empty, 'info');
      return `<h3>Completed this month (${w.completed.length})</h3>${list(w.completed, 'No activities were marked completed in this month.', 'done')}
        <h3>In progress (${w.inProgress.length})</h3>${list(w.inProgress, 'Nothing is in progress right now.', 'started')}
        <h3>Next month plan (${w.nextMonth.length})</h3>${list(w.nextMonth, 'No activities are planned for next month yet. Plan them in the Activity Planner.', 'planned')}`;
    }
    case 'pipeline':
      if (empty) return note(empty, 'info');
      return `<p class="caption">Before = the 28 days before the work was completed; after = the latest 28 days of data.</p>${table(
        ['Page', 'Result', 'Sessions', 'Clicks', 'Position'],
        s.pipelineWins.map(p => [
          cell(p.path, p.workDone.join(' · ') || p.category),
          `<span class="pill ${p.outcome === 'positive_win' ? 'win' : p.outcome === 'negative_regression' ? 'loss' : ''}">${esc(p.outcomeLabel)}</span>`,
          change(p.after.sessions, p.before.sessions, 0, { pct: true }),
          change(p.after.clicks, p.before.clicks, 0, { pct: true }),
          position(p.after.position, p.before.position)
        ])
      )}`;
    case 'aiVisibility': {
      const a = s.aiVisibility;
      if (!a) return note(AI_SECTION_MISSING, 'info');
      const cards = aiVisibilityCards(r);
      const share = brandedShare(r);
      const b = a.branded;
      const ref = a.referrals;
      const overview = `<h3>AI Overviews and AI Mode (Google Search)</h3>${cards.overview.length ? kpiGrid(cards.overview, 'kpis k3') : ''}${note(a.aiOverview.note, 'info')}`;
      const refTables =
        ref.sources.length || ref.pages.length
          ? `<div class="two even"><div><h3>Top assistants</h3>${table(
              ['Assistant', 'Sessions', 'Key events'],
              ref.sources.map(x => [cell(x.label, `${fmt(x.engagedSessions)} engaged`), change(x.sessions, x.prevSessions, 0, { pct: true }), `<div class="num">${fmt(x.keyEvents)}</div>`])
            )}</div><div><h3>Top landing pages from AI</h3>${table(
              ['Page', 'Sessions', 'Key events'],
              ref.pages.map(x => [cell(x.path, x.topSource ? `mostly ${x.topSource}` : ''), change(x.sessions, x.prevSessions, 0, { pct: true }), `<div class="num">${fmt(x.keyEvents)}</div>`])
            )}</div></div>`
          : '';
      const referrals = `<h3>Visits from AI assistants (Google Analytics)</h3>${cards.referrals.length ? kpiGrid(cards.referrals, 'kpis k3') : ''}${
        ref.status === 'ok' && ref.sessions.cur ? `<p class="caption">${esc(ref.note)}</p>` : note(ref.note, 'info')
      }${refTables}`;
      const brandBox = (label: string, v: typeof b.branded, sh: number | null, psh: number | null) =>
        `<div><div class="kpi-l">${esc(label)}</div><div class="kpi-v">${fmt(v.clicks)}</div><div class="kpi-s">${sh === null ? 'n/a' : `${fmt(sh, 0)}% of clicks`}${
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
      return `<ol class="bullets">${s.recommendations.map(t => `<li>${esc(t)}</li>`).join('')}</ol>`;
    case 'appendix': {
      if (empty) return note(empty);
      return `${note(n.rankInfo, 'info')}${table(
        ['Keyword', 'Rank', 'Previous', 'Change'],
        s.keywords.all.map(k => {
          const m = rankMove(k.rank, k.prevRank, k.checked, k.prevChecked);
          return [cell(k.keyword, [k.category, k.isBranded ? 'brand' : ''].filter(Boolean).join(' · ')), esc(rankText(k.rank, k.checked)), esc(rankText(k.prevRank, k.prevChecked)), `<b class="${toneCls(m.tone)}">${esc(m.text)}</b>`];
        })
      )}`;
    }
  }
  return '';
};

/* ------------------------------------------------------------------ */
/* Full document                                                       */
/* ------------------------------------------------------------------ */
export const buildReportHtml = (raw: MonthlyReport, website: Website, company: CompanyProfile): string => {
  const report = cleanReport(raw);
  const m = resolveMeta(report, website, company);
  const c = m.color;
  const s = report.snapshotData;
  const order = visibleSections(report);
  const toc = order.map((id, i) => `<li><span>${i + 1}.</span> ${esc(sectionLabel(id))}</li>`).join('');
  const sections = order
    .map((id, i) => {
      const comment = report.config.notes[id]?.trim();
      return `<section class="sec"><div class="sec-h"><span class="sec-n">${String(i + 1).padStart(2, '0')}</span><h2>${esc(sectionLabel(id))}</h2></div>
        ${comment ? `<div class="comment"><div class="comment-h">Commentary</div><p>${multiline(comment)}</p></div>` : ''}
        ${sectionBody(id, report, c)}</section>`;
    })
    .join('');
  const companyBlock = `${m.logo ? `<img class="logo" src="${esc(m.logo)}" alt="${esc(company.name || 'Logo')}">` : ''}${company.name ? `<div class="co-name">${esc(company.name)}</div>` : ''}${
    m.contactLines.length ? `<div class="co-contact">${m.contactLines.map(esc).join('<br>')}</div>` : ''
  }`;
  const footer = company.footerText.trim();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(`${m.clientName}: ${report.title}`)}</title>
<style>
  :root { --brand: ${c}; --brand-soft: ${tint(c, 0.92)}; --brand-mid: ${tint(c, 0.75)}; }
  * { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; background: #eef1f6; color: #1e293b; font: 13px/1.5 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
  h1, h2, h3 { font-family: "Inter Tight", Inter, -apple-system, "Segoe UI", Roboto, sans-serif; letter-spacing: -0.01em; color: #0f172a; margin: 0; }
  h2 { font-size: 20px; }
  h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: #475569; margin: 22px 0 8px; }
  p { margin: 0 0 10px; }
  .doc { max-width: 860px; margin: 24px auto; }
  .cover, .sec { background: #fff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 36px 40px; margin-bottom: 18px; }
  .toolbar { max-width: 860px; margin: 16px auto 0; text-align: right; }
  .toolbar button { font: inherit; font-weight: 700; font-size: 12px; background: var(--brand); color: #fff; border: 0; border-radius: 10px; padding: 9px 16px; cursor: pointer; }
  /* cover */
  .cover { position: relative; overflow: hidden; min-height: 640px; display: flex; flex-direction: column; }
  .cover:before { content: ""; position: absolute; inset: 0 0 auto 0; height: 8px; background: var(--brand); }
  .cover-top { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; }
  .logo { max-height: 56px; max-width: 220px; object-fit: contain; display: block; margin-bottom: 8px; }
  .co-name { font-weight: 700; font-size: 15px; color: #0f172a; }
  .co-contact { font-size: 11px; color: #64748b; margin-top: 4px; }
  .month-chip { background: var(--brand-soft); color: var(--brand); font-weight: 700; border-radius: 999px; padding: 6px 14px; font-size: 12px; white-space: nowrap; }
  .cover-main { margin: auto 0; padding: 48px 0 32px; }
  .eyebrow { font-size: 12px; font-weight: 700; color: var(--brand); text-transform: uppercase; letter-spacing: .12em; }
  .cover h1 { font-size: 40px; line-height: 1.1; margin: 10px 0 8px; }
  .client { font-size: 20px; font-weight: 600; color: #334155; }
  .domain { color: #64748b; font-size: 14px; margin-top: 2px; }
  .intro { margin-top: 24px; font-size: 14px; color: #334155; max-width: 620px; border-left: 3px solid var(--brand); padding-left: 14px; }
  .cover-meta { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; border-top: 1px solid #e2e8f0; padding-top: 18px; font-size: 12px; }
  .cover-meta .k { color: #64748b; font-size: 10px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }
  .cover-meta .v { font-weight: 600; color: #0f172a; }
  .toc { margin: 18px 0 0; padding: 0; list-style: none; columns: 2; font-size: 12px; color: #475569; }
  .toc span { color: var(--brand); font-weight: 700; }
  /* sections */
  .sec-h { display: flex; align-items: baseline; gap: 12px; border-bottom: 2px solid var(--brand); padding-bottom: 10px; margin-bottom: 16px; }
  .sec-n { font-weight: 800; color: var(--brand); font-size: 14px; }
  .comment { background: var(--brand-soft); border-left: 3px solid var(--brand); border-radius: 8px; padding: 10px 14px; margin-bottom: 14px; }
  .comment-h { font-size: 10px; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; color: var(--brand); margin-bottom: 2px; }
  .comment p { margin: 0; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  .kpi, .split > div { border: 1px solid #e2e8f0; border-radius: 12px; padding: 12px 14px; background: #f8fafc; }
  .kpi-l { font-size: 10px; text-transform: uppercase; letter-spacing: .06em; font-weight: 700; color: #64748b; }
  .kpi-v { font-size: 22px; font-weight: 800; color: #0f172a; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .kpi-d { font-size: 12px; font-weight: 700; }
  .kpi-s { font-size: 11px; color: #64748b; }
  .split { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-bottom: 6px; }
  .caption { font-size: 11px; color: #64748b; margin-top: 8px; }
  .bullets { margin: 0; padding-left: 18px; }
  .bullets li { margin-bottom: 6px; }
  .good { color: #047857; } .bad { color: #be123c; } .flat { color: #64748b; } .muted { color: #94a3b8; }
  .note { border-radius: 10px; padding: 10px 12px; font-size: 12px; margin: 6px 0 10px; }
  .note.warn { background: #fffbeb; border: 1px solid #fde68a; color: #92400e; }
  .note.info { background: #f8fafc; border: 1px solid #e2e8f0; color: #475569; }
  .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .chart h3 { margin-top: 4px; }
  .legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 11px; color: #475569; margin-top: 4px; }
  .legend i { display: inline-block; width: 14px; height: 3px; border-radius: 2px; vertical-align: middle; margin-right: 5px; }
  .legend i.dash { background: repeating-linear-gradient(90deg, #94a3b8 0 4px, transparent 4px 7px); }
  .tbl { overflow-x: auto; border: 1px solid #e2e8f0; border-radius: 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 12px; }
  thead { display: table-header-group; }
  th { background: #f8fafc; color: #64748b; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; white-space: nowrap; }
  td { padding: 8px 10px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  tbody tr:last-child td { border-bottom: 0; }
  .r { text-align: right; white-space: nowrap; }
  .main { font-weight: 600; color: #0f172a; word-break: break-word; }
  .num { font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; }
  .sub { font-size: 10.5px; color: #64748b; font-variant-numeric: tabular-nums; }
  td.r .plan, .plan { text-align: left; white-space: normal; min-width: 160px; }
  .plan ul { margin: 0; padding-left: 14px; }
  .pill { display: inline-block; font-size: 10px; font-weight: 700; border-radius: 999px; padding: 1px 8px; background: #f1f5f9; color: #475569; white-space: nowrap; }
  .pill.win { background: #d1fae5; color: #065f46; } .pill.loss { background: #ffe4e6; color: #9f1239; }
  .two { display: grid; grid-template-columns: 3fr 2fr; gap: 18px; }
  .two.even { grid-template-columns: 1fr 1fr; }
  .kpis.k3 { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-bottom: 6px; }
  .bars { display: grid; gap: 6px; }
  .bar { display: grid; grid-template-columns: 84px 1fr 70px; gap: 8px; align-items: center; font-size: 12px; }
  .bt { background: #f1f5f9; border-radius: 6px; height: 14px; overflow: hidden; display: block; }
  .bt span { display: block; height: 100%; border-radius: 6px; }
  .bv { text-align: right; font-weight: 700; font-variant-numeric: tabular-nums; }
  .mini { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .mini > div { border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px; font-size: 12px; color: #475569; }
  .mini b { display: block; font-size: 20px; }
  .tasks { list-style: none; margin: 0; padding: 0; border: 1px solid #e2e8f0; border-radius: 10px; }
  .tasks li { padding: 8px 12px; border-bottom: 1px solid #f1f5f9; break-inside: avoid; }
  .tasks li:last-child { border-bottom: 0; }
  .doc-footer { text-align: center; font-size: 11px; color: #64748b; padding: 10px 20px 28px; }
  @media (max-width: 640px) {
    .cover, .sec { padding: 22px 18px; border-radius: 12px; }
    .cover h1 { font-size: 28px; }
    .kpis, .kpis.k3 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .charts, .two, .two.even, .split { grid-template-columns: 1fr; }
    .cover-meta { grid-template-columns: 1fr; }
    .toc { columns: 1; }
    .doc { margin: 12px; }
  }
  @page { size: A4; margin: 14mm 12mm 16mm; }
  @media print {
    body { background: #fff; font-size: 11.5px; }
    .toolbar { display: none; }
    .doc { max-width: none; margin: 0; }
    .cover, .sec { border: 0; border-radius: 0; padding: 0; margin: 0; }
    .cover { min-height: 255mm; break-after: page; page-break-after: always; }
    .sec { break-before: page; page-break-before: always; }
    .sec-h, h3 { break-after: avoid; page-break-after: avoid; }
    .kpi, .chart, .bar, .mini > div, .comment { break-inside: avoid; page-break-inside: avoid; }
    .tbl { overflow: visible; border: 1px solid #e2e8f0; }
    .doc-footer { padding: 18px 0 0; }
  }
</style>
</head>
<body>
<div class="toolbar"><button type="button" onclick="window.print()">Print / Save as PDF</button></div>
<div class="doc">
<section class="cover">
  <div class="cover-top"><div>${companyBlock}</div><div class="month-chip">${esc(s.period.label)}</div></div>
  <div class="cover-main">
    <div class="eyebrow">Monthly SEO report</div>
    <h1>${esc(report.title)}</h1>
    <div class="client">${esc(m.clientName)}</div>
    <div class="domain">${esc(m.domain)}</div>
    <div class="intro">${multiline(m.intro)}</div>
    ${order.length ? `<ul class="toc">${toc}</ul>` : ''}
  </div>
  <div class="cover-meta">
    <div><div class="k">Prepared for</div><div class="v">${esc(m.clientName)}</div></div>
    <div><div class="k">Prepared by</div><div class="v">${esc([m.preparedBy, company.name].filter(Boolean).join(', ') || 'Not set')}</div></div>
    <div><div class="k">Generated</div><div class="v">${esc(m.generated)}</div></div>
  </div>
</section>
${sections}
<div class="doc-footer">${footer ? multiline(footer) + '<br>' : ''}${esc(m.clientName)} · ${esc(s.period.label)}${company.name ? ' · ' + esc(company.name) : ''}</div>
</div>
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
  const report = cleanReport(raw);
  const s = report.snapshotData;
  const out: unknown[][] = [];
  const block = (title: string, head: string[], rows: unknown[][]) => {
    out.push([title], head, ...rows, []);
  };
  out.push(['Report', report.title], ['Website', website.domain], ['Period', s.period.label], ['Compared with', s.period.prevLabel], ['Generated', report.createdAt], []);
  const k = s.kpis;
  block('Key metrics', ['Metric', 'This period', 'Previous period'], [
    ['Sessions', k.sessions.cur, k.sessions.prev],
    ['Organic sessions', k.organicSessions.cur, k.organicSessions.prev],
    ['Organic clicks', k.clicks.cur, k.clicks.prev],
    ['Impressions', k.impressions.cur, k.impressions.prev],
    ['CTR %', k.ctr.cur, k.ctr.prev],
    ['Avg position', k.position.cur, k.position.prev],
    ['Keywords in top 3', k.top3.cur, k.top3.prev],
    ['Keywords in top 10', k.top10.cur, k.top10.prev],
    ['Conversions', k.conversions.cur, k.conversions.prev]
  ]);
  block('Top pages', ['Page', 'Category', 'Clicks', 'Prev clicks', 'Sessions', 'Prev sessions', 'Impressions', 'Position', 'Prev position'],
    s.topPages.map(p => [p.path, p.category, p.clicks, p.prevClicks, p.sessions, p.prevSessions, p.impressions, p.position || null, p.prevPosition || null]));
  block('Top queries', ['Query', 'Branded', 'Clicks', 'Prev clicks', 'Impressions', 'Prev impressions', 'CTR %', 'Position', 'Prev position'],
    [...s.topNonBrandedQueries, ...s.topBrandedQueries].map(q => [q.query, q.isBranded ? 'yes' : 'no', q.clicks, q.prevClicks, q.impressions, q.prevImpressions, q.ctr, q.position || null, q.prevPosition || null]));
  block('Keyword rankings', ['Keyword', 'Rank', 'Previous rank', 'Checked this month', 'Category', 'URL'],
    s.keywords.all.map(r => [r.keyword, r.rank, r.prevRank, r.checked ? 'yes' : 'no', r.category, r.url]));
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
  return '﻿' + out.map(r => r.map(csvCell).join(',')).join('\r\n');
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
