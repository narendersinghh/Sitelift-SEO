/** Small date helpers working on local YYYY-MM-DD strings. */
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => ymd(new Date());
export const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return ymd(d);
};
/** First / last day of the month `offset` months from now (0 = this month, -1 = last month). */
export const monthStart = (offset = 0) => {
  const d = new Date();
  return ymd(new Date(d.getFullYear(), d.getMonth() + offset, 1));
};
export const monthEnd = (offset = 0) => {
  const d = new Date();
  return ymd(new Date(d.getFullYear(), d.getMonth() + offset + 1, 0));
};
export const currentMonth = () => today().slice(0, 7);
export const prevMonth = () => monthStart(-1).slice(0, 7);
export const monthLabel = (ym: string) => new Date(ym + '-01T12:00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
/** The last `n` months as YYYY-MM, newest first. */
export const recentMonths = (n = 12) => Array.from({ length: n }, (_, i) => monthStart(-i).slice(0, 7));
/** Latest date with data (Google data lags ~2 days), used as the end of analysis windows. */
export const dataEndDate = (dates: string[]) => (dates.length ? dates.reduce((m, d) => (d > m ? d : m), '') : addDays(today(), -3));
/** [start, end, compStart, compEnd] for a rolling window ending at `end`. */
export const rollingWindow = (days: number, end: string): [string, string, string, string] => {
  const start = addDays(end, -(days - 1));
  const compEnd = addDays(start, -1);
  return [start, end, addDays(compEnd, -(days - 1)), compEnd];
};
/** "Dec 23, 2026" for a YYYY-MM-DD day or an ISO time; "n/a" when missing. */
export const dateText = (v?: string | null) => {
  const d = v ? new Date(v.length === 10 ? v + 'T12:00:00' : v) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'n/a';
};
/** "Dec 23, 2026, 2:05 PM"; "n/a" when missing. */
export const dateTimeText = (v?: string | null) => {
  const d = v ? new Date(v) : null;
  return d && !isNaN(d.getTime()) ? d.toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'n/a';
};
