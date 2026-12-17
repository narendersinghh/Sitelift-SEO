/**
 * Whether a metric really moved between two periods. Small ups and downs are "flat": the change must be at least
 * `minAbs` (3 clicks, 30 impressions) and at least 10% of the previous value.
 */
export type Move = 'up' | 'down' | 'flat';
export const MOVE_MIN = { clicks: 3, impressions: 30 } as const;

export function trafficMove(prev: number, cur: number, metric: keyof typeof MOVE_MIN): Move {
  const d = cur - prev;
  if (Math.abs(d) < MOVE_MIN[metric]) return 'flat';
  if (prev > 0 && Math.abs(d) / prev < 0.1) return 'flat';
  return d > 0 ? 'up' : 'down';
}

/** A search segment declines when its clicks fell, or its impressions fell while clicks did not grow. */
export function segmentTrend(c: { clicks: number; prevClicks: number; imp: number; prevImp: number }): 'declining' | 'growing' | 'stable' {
  const mc = trafficMove(c.prevClicks, c.clicks, 'clicks');
  const mi = trafficMove(c.prevImp, c.imp, 'impressions');
  if (mc === 'down' || (mi === 'down' && mc !== 'up')) return 'declining';
  if (mc === 'up' || mi === 'up') return 'growing';
  return 'stable';
}
