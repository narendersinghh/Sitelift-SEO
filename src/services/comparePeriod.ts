import { useSyncExternalStore } from 'react';
import { addDays, monthEnd, monthStart, rollingWindow, today } from '../utils/dates';
import type { DecliningPagesFilterOptions } from './decliningPagesEngine';

export type ComparePreset = 'last_month' | 'mtd' | 'last_28' | 'last_90' | 'custom';
export type CompareWith = 'previous' | 'yoy' | 'custom';
export interface CompareSetting { preset: ComparePreset; from?: string; to?: string; cmp?: CompareWith; cmpFrom?: string; cmpTo?: string }

export const COMPARE_PRESETS: { id: ComparePreset; label: string }[] = [
  { id: 'last_month', label: 'Last month vs previous month' },
  { id: 'mtd', label: 'This month so far vs same days last month' },
  { id: 'last_28', label: 'Last 28 days vs previous 28 days' },
  { id: 'last_90', label: 'Last 90 days vs previous 90 days' },
  { id: 'custom', label: 'Custom comparison' }
];

export interface ResolvedPeriod { from: string; to: string; prevFrom: string; prevTo: string; label: string; prevLabel: string; short: string }

const d = (s: string) => new Date(s + 'T12:00:00');
const mon = (s: string) => d(s).toLocaleDateString('en-US', { month: 'short' });
const yr = (s: string) => s.slice(0, 4);
const days = (f: string, t: string) => Math.round((d(t).getTime() - d(f).getTime()) / 864e5) + 1;
const shiftYear = (s: string, n: number) => {
  const [y, m, dd] = s.split('-').map(Number);
  const last = new Date(y + n, m, 0).getDate();
  return `${y + n}-${String(m).padStart(2, '0')}-${String(Math.min(dd, last)).padStart(2, '0')}`;
};
const isMonth = (f: string, t: string) => f.endsWith('-01') && addDays(t, 1).endsWith('-01') && f.slice(0, 7) === t.slice(0, 7);

/** "Nov 2026", "Nov 1 to 28, 2026", "Oct 15, 2026 to Jan 12, 2027" */
export function rangeLabel(f: string, t: string): string {
  if (isMonth(f, t)) return `${mon(f)} ${yr(f)}`;
  if (f === t) return `${mon(f)} ${Number(f.slice(8))}, ${yr(f)}`;
  if (f.slice(0, 7) === t.slice(0, 7)) return `${mon(f)} ${Number(f.slice(8))} to ${Number(t.slice(8))}, ${yr(f)}`;
  if (yr(f) === yr(t)) return `${mon(f)} ${Number(f.slice(8))} to ${mon(t)} ${Number(t.slice(8))}, ${yr(f)}`;
  return `${mon(f)} ${Number(f.slice(8))}, ${yr(f)} to ${mon(t)} ${Number(t.slice(8))}, ${yr(t)}`;
}

/** "Dec 5, 2026" from a date or a timestamp ("n/a" when there is none). */
export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return 'n/a';
  const x = iso.length > 10 ? new Date(iso) : d(iso);
  return Number.isNaN(x.getTime()) ? 'n/a' : x.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Turn the setting into dates. lastData = the latest day Google has data for (it lags 2 to 3 days). */
export function resolvePeriod(s: CompareSetting, lastData: string): ResolvedPeriod {
  const end = lastData && lastData < today() ? lastData : addDays(today(), -1);
  let from: string, to: string, prevFrom: string, prevTo: string;
  if (s.preset === 'mtd') {
    from = monthStart(0);
    to = end < from ? from : end;
    prevFrom = monthStart(-1);
    const span = days(from, to);
    prevTo = addDays(prevFrom, span - 1) > monthEnd(-1) ? monthEnd(-1) : addDays(prevFrom, span - 1);
  } else if (s.preset === 'last_28' || s.preset === 'last_90') {
    [from, to, prevFrom, prevTo] = rollingWindow(s.preset === 'last_28' ? 28 : 90, end);
  } else if (s.preset === 'custom' && s.from && s.to && s.from <= s.to) {
    from = s.from;
    to = s.to;
    if (s.cmp === 'custom' && s.cmpFrom && s.cmpTo && s.cmpFrom <= s.cmpTo) {
      prevFrom = s.cmpFrom;
      prevTo = s.cmpTo;
    } else if (s.cmp === 'yoy') {
      prevFrom = shiftYear(from, -1);
      prevTo = shiftYear(to, -1);
    } else if (isMonth(from, to)) {
      prevFrom = addDays(from, -1).slice(0, 8) + '01';
      prevTo = addDays(from, -1);
    } else {
      prevTo = addDays(from, -1);
      prevFrom = addDays(prevTo, -(days(from, to) - 1));
    }
  } else {
    // Last full calendar month vs the month before (in December: November vs October).
    from = monthStart(-1);
    to = monthEnd(-1);
    prevFrom = monthStart(-2);
    prevTo = monthEnd(-2);
  }
  const label = rangeLabel(from, to);
  return { from, to, prevFrom, prevTo, label, prevLabel: rangeLabel(prevFrom, prevTo), short: label };
}

/** Declining-pages options for exactly these windows. */
export const declineOptions = (p: ResolvedPeriod): DecliningPagesFilterOptions => ({ period: 'custom', customStartDate: p.from, customEndDate: p.to, comparisonMode: 'custom', comparisonStartDate: p.prevFrom, comparisonEndDate: p.prevTo });

const KEY = 'sl-dash-compare';
let current: CompareSetting | null = null;
const subs = new Set<() => void>();
/** The comparison chosen anywhere in the app (one setting for every screen, kept in this browser). */
export function loadCompare(): CompareSetting {
  if (current) return current;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (v && COMPARE_PRESETS.some(p => p.id === v.preset)) return (current = v);
  } catch { /* ignore */ }
  return (current = { preset: 'last_month' });
}
export function saveCompare(s: CompareSetting) {
  current = s;
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
  subs.forEach(l => l());
}
export const subscribeCompare = (l: () => void) => { subs.add(l); return () => { subs.delete(l); }; };
if (typeof window !== 'undefined') window.addEventListener('storage', e => { if (e.key === KEY) { current = null; subs.forEach(l => l()); } });

/** The shared comparison, resolved for a project (the end follows the latest day with data). */
export function useCompare(lastData: string): { cmp: CompareSetting; setCmp: (s: CompareSetting) => void; period: ResolvedPeriod } {
  const cmp = useSyncExternalStore(subscribeCompare, loadCompare, loadCompare);
  return { cmp, setCmp: saveCompare, period: resolvePeriod(cmp, lastData) };
}

/** The current period for code outside React (insights, activities, reports). */
export const currentPeriod = (lastData: string) => resolvePeriod(loadCompare(), lastData);
