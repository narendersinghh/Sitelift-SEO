import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { MonthlyReport, ReportExclusions } from '../../types';
import { emptyExclusions, exclusionKey } from '../../services/reportGenerator';
import { CapsuleTabs, capsuleTabPanelProps } from '../ui/CapsuleTabs';
import { fmt } from '../ui/metrics';
import { kpiCards, rankText } from './reportShared';
import { inputCls, smallBtn } from './brandingControls';
import { CustomizeSectionProps } from './customizeTypes';

/* ------------------------------------------------------------------ */
/* Exclusion candidates from the report snapshot                        */
/* ------------------------------------------------------------------ */
interface CheckItem {
  key: string;
  label: string;
  meta: string;
}

const addItem = (map: Map<string, CheckItem>, kind: keyof ReportExclusions, label: string, meta: string) => {
  const key = exclusionKey(kind, label);
  if (key && !map.has(key)) map.set(key, { key, label: label.trim(), meta });
};

const exclusionCandidates = (report: MonthlyReport): Record<'metrics' | 'keywords' | 'pages' | 'queries', CheckItem[]> => {
  const s = report.snapshotData;
  const keywords = new Map<string, CheckItem>();
  [...(s.keywords?.all || []), ...(s.keywords?.gainers || []), ...(s.keywords?.losers || [])].forEach(k => addItem(keywords, 'keywords', k.keyword, rankText(k.rank, k.checked)));
  const pages = new Map<string, CheckItem>();
  (s.topPages || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} sessions`));
  (s.declining || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} sessions, declining`));
  (s.pipelineWins || []).forEach(p => addItem(pages, 'pages', p.path, p.outcomeLabel || 'Optimised page'));
  (s.aiVisibility?.referrals?.pages || []).forEach(p => addItem(pages, 'pages', p.path, `${fmt(p.sessions)} AI referral sessions`));
  const queries = new Map<string, CheckItem>();
  [...(s.topQueries || []), ...(s.topNonBrandedQueries || []), ...(s.topBrandedQueries || [])].forEach(q =>
    addItem(queries, 'queries', q.query, `${fmt(q.clicks)} clicks${q.isBranded ? ', branded' : ''}`)
  );
  const metrics = kpiCards(report).map(c => ({ key: c.key, label: c.label, meta: c.value || 'n/a' }));
  return { metrics, keywords: [...keywords.values()], pages: [...pages.values()], queries: [...queries.values()] };
};

/** Searchable checklist: ticked = left out of the report. */
const ExclusionList: React.FC<{
  kind: keyof ReportExclusions;
  noun: string;
  items: CheckItem[];
  excluded: string[];
  onChange: (next: string[]) => void;
  empty: string;
}> = ({ kind, noun, items, excluded, onChange, empty }) => {
  const [q, setQ] = useState('');
  const ex = new Set(excluded);
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter(i => i.label.toLowerCase().includes(needle)) : items;
  const known = new Set(items.map(i => i.key));
  const stale = excluded.filter(k => !known.has(k));
  const toggle = (k: string, on: boolean) => onChange(on ? [...excluded.filter(x => x !== k), k] : excluded.filter(x => x !== k));

  if (!items.length) return <p className="text-xs text-slate-500 py-4 text-center">{empty}</p>;
  return (
    <div className="space-y-2 min-w-0" data-exclude-list={kind}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
          {items.filter(i => ex.has(i.key)).length} of {items.length} hidden
        </span>
        <div className="flex gap-1.5">
          {items.length > 8 && (
            <button
              type="button"
              className={smallBtn}
              disabled={!shown.length || shown.every(i => ex.has(i.key))}
              onClick={() => onChange([...new Set([...excluded, ...shown.map(i => i.key)])])}
            >
              Hide all shown
            </button>
          )}
          <button type="button" className={smallBtn} disabled={!excluded.length} onClick={() => onChange([])}>
            Show all
          </button>
        </div>
      </div>
      {items.length > 8 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            className={`${inputCls} !pl-8 !py-1.5`}
            value={q}
            onChange={e => setQ(e.target.value)}
            placeholder={`Search ${items.length} ${noun}`}
            aria-label={`Search ${noun}`}
          />
        </div>
      )}
      <ul className="max-h-[22rem] overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
        {shown.map(i => {
          const on = ex.has(i.key);
          return (
            <li key={i.key}>
              <label className={`flex items-center gap-2 px-2.5 py-2 text-xs cursor-pointer hover:bg-slate-50 min-w-0 ${on ? 'bg-rose-50/60' : ''}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={e => toggle(i.key, e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-rose-600 shrink-0"
                  aria-label={`Hide ${i.label}`}
                  {...(kind === 'metrics' ? { 'data-metric': i.key } : {})}
                />
                <span className={`min-w-0 flex-1 truncate ${on ? 'line-through text-slate-400' : 'text-slate-800'}`} title={i.label}>
                  {i.label}
                </span>
                <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">{i.meta}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="px-3 py-3 text-[11px] text-slate-400 text-center">No match for “{q}”.</li>}
      </ul>
      {stale.length > 0 && (
        <p className="text-[10px] text-slate-500">
          {stale.length} more hidden {stale.length === 1 ? 'item is' : 'items are'} not in this month’s data (kept for when you regenerate).{' '}
          <button type="button" className="font-semibold text-blue-700 hover:underline" onClick={() => onChange(excluded.filter(k => known.has(k)))}>
            Clear
          </button>
        </p>
      )}
    </div>
  );
};

const KINDS: { id: keyof ReportExclusions; label: string; noun: string; empty: string }[] = [
  { id: 'metrics', label: 'Metrics', noun: 'metrics', empty: 'No metrics in this report.' },
  { id: 'keywords', label: 'Keywords', noun: 'keywords', empty: 'No tracked keywords in this report.' },
  { id: 'pages', label: 'Pages', noun: 'pages', empty: 'No pages in this report.' },
  { id: 'queries', label: 'Queries', noun: 'queries', empty: 'No search queries in this report.' }
];

/** Exclude tab: hide metric cards, keywords, pages and queries from the report and its exports. */
export const CustomizeExclude: React.FC<CustomizeSectionProps> = ({ report, onChange }) => {
  const [kind, setKind] = useState<keyof ReportExclusions>('metrics');
  const ex = report.config.exclusions || emptyExclusions();
  const candidates = useMemo(() => exclusionCandidates(report), [report]);
  const current = KINDS.find(k => k.id === kind) || KINDS[0];

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-500">Tick items to hide them from the report and its downloads. Site totals (sessions, clicks and other KPIs) stay as measured.</p>
      <CapsuleTabs
        tabs={KINDS.map(k => ({ id: k.id, label: k.label, count: ex[k.id].length || undefined }))}
        value={kind}
        onChange={setKind}
        ariaLabel="What to hide"
        idBase="rc-ex"
      />
      <div {...capsuleTabPanelProps('rc-ex', kind)}>
        <ExclusionList
          key={kind}
          kind={kind}
          noun={current.noun}
          items={candidates[kind]}
          excluded={ex[kind]}
          onChange={list => onChange({ exclusions: { ...ex, [kind]: list } })}
          empty={current.empty}
        />
      </div>
    </div>
  );
};
