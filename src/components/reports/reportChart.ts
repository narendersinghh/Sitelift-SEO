import { ReportTrendPoint } from '../../types';
import { compact } from '../ui/metrics';
import { esc } from './reportShared';

/*
 * Charts for the report renderer. Colours come from CSS classes (ch-*) that use the page's CSS variables, so the
 * same markup is right on light and dark pages. The view box is sized like the rendered chart (about 340 px wide
 * in a two-column card), so axis labels stay at about 11 to 13 px on screen and in print.
 */

const niceStep = (max: number, ticks: number) => {
  const raw = Math.max(1, max) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s * ticks >= max) || mag * 10) as number;
};

/**
 * Daily line chart: this period (solid line with a soft area) against the previous period (dashed), with
 * horizontal gridlines, value labels on the left and day-of-month labels below.
 */
export const trendLineSvg = (o: { cur: ReportTrendPoint[]; prev: ReportTrendPoint[]; pick: 'sessions' | 'clicks'; ariaLabel: string }): string => {
  const W = 340;
  const H = 176;
  const L = 38;
  const R = 8;
  const T = 10;
  const B = 24;
  const cur = o.cur.map(p => p[o.pick]);
  const prev = o.prev.map(p => p[o.pick]);
  const n = Math.max(cur.length, prev.length, 2);
  const vals = [...cur, ...prev].filter((v): v is number => v !== null && Number.isFinite(v));
  const step = niceStep(Math.max(1, ...vals), 4);
  const max = step * 4;
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const path = (series: (number | null)[]) => {
    let d = '';
    let pen = false;
    series.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const idx = cur.map((v, i) => (v === null ? -1 : i)).filter(i => i >= 0);
  const area = (() => {
    if (idx.length < 2) return '';
    const first = idx[0];
    let last = first;
    while (last + 1 < cur.length && cur[last + 1] !== null) last++;
    let d = `M${x(first).toFixed(1)},${y(0).toFixed(1)}`;
    for (let i = first; i <= last; i++) d += `L${x(i).toFixed(1)},${y(cur[i] as number).toFixed(1)}`;
    return d + `L${x(last).toFixed(1)},${y(0).toFixed(1)}Z`;
  })();
  const grid = [0, 1, 2, 3, 4]
    .map(g => {
      const v = step * g;
      const yy = y(v).toFixed(1);
      return `<line class="${g === 0 ? 'ch-base' : 'ch-grid'}" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text class="ch-ax" x="${L - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(compact(v))}</text>`;
    })
    .join('');
  const ticks = [1, 8, 15, 22, 29]
    .filter(d => d <= n)
    .map(d => `<text class="ch-ax" x="${x(d - 1).toFixed(1)}" y="${H - 6}" text-anchor="middle">${d}</text>`)
    .join('');
  const lastI = idx.length ? idx[idx.length - 1] : -1;
  const dot = lastI >= 0 ? `<circle class="ch-dot" cx="${x(lastI).toFixed(1)}" cy="${y(cur[lastI] as number).toFixed(1)}" r="3.5"/>` : '';
  return `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(o.ariaLabel)}" xmlns="http://www.w3.org/2000/svg" preserveAspectRatio="xMidYMid meet">${grid}${ticks}${
    area ? `<path class="ch-area" d="${area}"/>` : ''
  }<path class="ch-prev" d="${path(prev)}"/><path class="ch-cur" d="${path(cur)}"/>${dot}</svg>`;
};
