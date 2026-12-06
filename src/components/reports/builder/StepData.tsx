import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { MonthlyReport, ReportExclusions } from '../../../types';
import { emptyExclusions, exclusionKey } from '../../../services/reportGenerator';
import { CapsuleTabs, capsuleTabPanelProps } from '../../ui/CapsuleTabs';
import { fmt } from '../../ui/metrics';
import { kpiCards, rankText } from '../reportShared';
import { inputCls, smallBtn } from '../brandingControls';
import { ReportDraft } from './useReportDraft';

type Kind = keyof ReportExclusions;

interface CheckItem {
  key: string;
  label: string;
  meta: string;
}

const addItem = (map: Map<string, CheckItem>, kind: Kind, label: string, meta: string) => {
  const key = exclusionKey(kind, label);
  if (key && !map.has(key)) map.set(key, { key, label: label.trim(), meta });
};

/** Everything in the report's data that can be left out, per kind. */
const dataItems = (report: MonthlyReport): Record<Kind, CheckItem[]> => {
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

const KINDS: { id: Kind; label: string; noun: string; empty: string }[] = [
  { id: 'metrics', label: 'Metrics', noun: 'metrics', empty: 'No metrics in this report.' },
  { id: 'keywords', label: 'Keywords', noun: 'keywords', empty: 'No tracked keywords in this report.' },
  { id: 'pages', label: 'Pages', noun: 'pages', empty: 'No pages in this report.' },
  { id: 'queries', label: 'Queries', noun: 'queries', empty: 'No search queries in this report.' }
];

/** Checklist with search: ticked = shown in the report. Unticked keys go to config.exclusions[kind]. */
const Checklist: React.FC<{
  kind: Kind;
  noun: string;
  items: CheckItem[];
  excluded: string[];
  onChange: (excluded: string[]) => void;
  empty: string;
}> = ({ kind, noun, items, excluded, onChange, empty }) => {
  const [q, setQ] = useState('');
  const ex = new Set(excluded);
  const needle = q.trim().toLowerCase();
  const shown = needle ? items.filter(i => i.label.toLowerCase().includes(needle)) : items;
  const included = items.filter(i => !ex.has(i.key)).length;
  const toggle = (k: string, show: boolean) => onChange(show ? excluded.filter(x => x !== k) : [...excluded.filter(x => x !== k), k]);
  const shownKeys = new Set(shown.map(i => i.key));

  if (!items.length) return <p className="text-xs text-slate-500 py-6 text-center border border-dashed border-slate-200 rounded-xl">{empty}</p>;
  return (
    <div className="space-y-2 min-w-0" data-data-list={kind}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-slate-700 whitespace-nowrap" data-testid={`count-${kind}`} aria-live="polite">
          {included} of {items.length} shown
        </span>
        <span className="flex gap-1.5">
          <button type="button" className={smallBtn} disabled={shown.every(i => !ex.has(i.key))} onClick={() => onChange(excluded.filter(k => !shownKeys.has(k)))}>
            Select all{needle ? ' found' : ''}
          </button>
          <button type="button" className={smallBtn} disabled={shown.every(i => ex.has(i.key))} onClick={() => onChange([...new Set([...excluded, ...shown.map(i => i.key)])])}>
            Select none
          </button>
        </span>
      </div>
      {items.length > 6 && (
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
          <input type="search" className={`${inputCls} !pl-8 !bg-white`} value={q} onChange={e => setQ(e.target.value)} placeholder={`Search ${items.length} ${noun}`} aria-label={`Search ${noun}`} />
        </div>
      )}
      <ul className="max-h-[24rem] overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white" aria-label={`${noun} in the report`}>
        {shown.map(i => {
          const on = !ex.has(i.key);
          return (
            <li key={i.key}>
              <label className={`flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer hover:bg-slate-50 min-w-0 ${on ? '' : 'bg-slate-50'}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={e => toggle(i.key, e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
                  {...(kind === 'metrics' ? { 'data-metric': i.key } : {})}
                />
                <span className={`min-w-0 flex-1 truncate ${on ? 'text-slate-800' : 'text-slate-400'}`} title={i.label}>
                  {i.label}
                </span>
                <span className="text-[10px] text-slate-500 whitespace-nowrap shrink-0">{i.meta}</span>
              </label>
            </li>
          );
        })}
        {!shown.length && <li className="px-3 py-3 text-[11px] text-slate-400 text-center">No match for “{q}”.</li>}
      </ul>
    </div>
  );
};

/** Step 3: choose the metrics, keywords, pages and queries that appear (unticked = config.exclusions). */
export const StepData: React.FC<{ draft: ReportDraft }> = ({ draft }) => {
  const [kind, setKind] = useState<Kind>('metrics');
  const report = draft.report;
  const ex = draft.state.config.exclusions || emptyExclusions();
  const items = useMemo(() => (report ? dataItems(report) : null), [report?.snapshotData]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return null;
  const current = KINDS.find(k => k.id === kind) || KINDS[0];
  const countFor = (k: Kind) => {
    const keys = new Set(ex[k]);
    return `${items[k].filter(i => !keys.has(i.key)).length}/${items[k].length}`;
  };

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-slate-500">Untick anything you do not want in the report and its downloads. Totals such as sessions and clicks stay as measured.</p>
      <CapsuleTabs<Kind> tabs={KINDS.map(k => ({ id: k.id, label: k.label, count: countFor(k.id) }))} value={kind} onChange={setKind} ariaLabel="What to show" idBase="rb-data" />
      <div {...capsuleTabPanelProps('rb-data', kind)}>
        <Checklist
          key={kind}
          kind={kind}
          noun={current.noun}
          items={items[kind]}
          excluded={ex[kind]}
          onChange={list => draft.patch({ exclusions: { ...ex, [kind]: list } })}
          empty={current.empty}
        />
      </div>
    </div>
  );
};
