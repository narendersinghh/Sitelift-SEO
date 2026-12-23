import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, Check, ChevronRight, Download, Eye, FileDown, History, List, Loader2, Pencil, Search, Trash2, X } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditChangeKind, AuditCompareIssue, AuditCompareResponse, AuditCompareSide, AuditRunListItem, AuditStatus } from '../../types/audit';
import { Badge, NA, Note, Pager, Section, SevBadge, btnDanger, btnGhost, btnPrimary, card, fmtDate, fmtMs, fmtN, inputCls, plural, scoreBar, scoreTone, selectCls, shortUrl, sevDot, tdCls, thCls } from './ui';

export const runName = (r: { label?: string; finishedAt?: string | null; startedAt?: string }) => r.label || fmtDate(r.finishedAt || r.startedAt);

/** What an audit covered when it was not the whole website, for badges and lists. */
export const scopeName = (r: { mode?: string; listKey?: string }) => (r.mode === 'list' ? 'URL list' : r.mode === 'sitemap' ? (r.listKey ? 'One sitemap' : 'Sitemap') : '');

/** All audits of one website: view, name, compare any two, download and delete. */
export const RunsTab: React.FC<{
  siteId: string;
  status: AuditStatus;
  runs: AuditRunListItem[];
  viewing: string;
  home?: string;
  /** A pair to compare right away (from the "Compare" button in the header). */
  pair: [string, string] | null;
  onPair: (p: [string, string] | null) => void;
  onView: (id: string) => void;
  onDownload: (id: string) => void;
  onStatus: (s: AuditStatus) => void;
}> = ({ siteId, status, runs, viewing, home, pair, onPair, onView, onDownload, onStatus }) => {
  const [sel, setSel] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [confirm, setConfirm] = useState<string[] | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<string | null>(null);
  const ids = runs.map(r => r.id).join();
  useEffect(() => setSel(s => s.filter(x => ids.includes(x))), [ids]);

  if (pair)
    return (
      <CompareView siteId={siteId} runs={runs} a={pair[0]} b={pair[1]} home={home} onBack={() => onPair(null)} onPick={(a, b) => onPair([a, b])} onView={onView} />
    );

  const canEdit = status.canRun;
  const toggle = (id: string) => setSel(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id]));
  /** The audit to compare with: the next older one of the same kind. */
  const previousOf = (r: AuditRunListItem) => runs.slice(runs.indexOf(r) + 1).find(x => (x.mode || 'site') === (r.mode || 'site') && (x.listKey || '') === (r.listKey || ''));
  const comparePair = () => {
    const [x, y] = sel.map(id => runs.findIndex(r => r.id === id)).sort((m, n) => n - m);
    onPair([runs[x].id, runs[y].id]);
  };

  const run = async (key: string, fn: () => Promise<AuditStatus>, fail: string) => {
    setBusy(key);
    setError(null);
    try {
      onStatus(await fn());
      return true;
    } catch (e) {
      setError(errorMessage(e, fail));
      return false;
    } finally {
      setBusy('');
    }
  };
  const remove = async () => {
    if (!confirm) return;
    if (await run('delete', () => auditApi.deleteRuns(siteId, confirm), 'Could not delete.')) setSel([]);
    setConfirm(null);
  };
  const rename = async () => {
    if (editing && (await run('rename', () => auditApi.renameRun(siteId, editing.id, editing.text.trim()), 'Could not save the name.'))) setEditing(null);
  };

  return (
    <div className="space-y-4">
      <Section
        icon={History}
        title="All audits of this website"
        subtitle={`Open, compare, download or delete any audit. The last ${status.keep?.runs ?? 30} are kept, the newest ${status.keep?.detail ?? 3} with every link and page detail.`}
        right={
          sel.length > 0 && (
            <>
              <button type="button" className={btnPrimary} disabled={sel.length !== 2} onClick={comparePair} title={sel.length === 2 ? undefined : 'Select exactly two audits'}>
                <ArrowLeftRight className="w-3.5 h-3.5" /> Compare {sel.length === 2 ? 'the two' : `(${sel.length} of 2)`}
              </button>
              {canEdit && (
                <button type="button" className={btnDanger} onClick={() => setConfirm(sel)}>
                  <Trash2 className="w-3.5 h-3.5" /> Delete {sel.length}
                </button>
              )}
              <button type="button" className={btnGhost} onClick={() => setSel([])}>
                Clear
              </button>
            </>
          )
        }
        bodyClassName="p-0"
      >
        {runs.length > 1 && sel.length === 0 && <p className="px-4 sm:px-5 py-3 border-b border-slate-100 text-[12px] text-slate-500">Tick two audits to compare them, or use "Compare" in a row to compare it with the audit before it.</p>}
        <ul className="divide-y divide-slate-100">
          {runs.map(r => {
            const prev = previousOf(r);
            const d = prev && r.score != null && prev.score != null ? r.score - prev.score : null;
            const ed = editing?.id === r.id ? editing : null;
            const asking = confirm?.length === 1 && confirm[0] === r.id;
            return (
              <li key={r.id} className={`px-4 sm:px-5 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 ${viewing === r.id ? 'bg-[#101ec5]/[0.03]' : ''}`}>
                <input type="checkbox" className="accent-[#101ec5] w-4 h-4 shrink-0" checked={sel.includes(r.id)} onChange={() => toggle(r.id)} aria-label={`Select the audit ${runName(r)}`} />
                <div className={`font-heading text-2xl font-bold w-11 text-center shrink-0 ${scoreTone(r.score)}`} title="Health score">
                  {r.score ?? NA}
                </div>
                <div className="min-w-0 flex-1 basis-56">
                  {ed ? (
                    <form className="flex items-center gap-1.5" onSubmit={e => (e.preventDefault(), rename())}>
                      <input autoFocus className={inputCls + ' max-w-xs'} maxLength={80} value={ed.text} onChange={e => setEditing({ id: r.id, text: e.target.value })} placeholder="Name, e.g. Before the relaunch" aria-label="Audit name" onKeyDown={e => e.key === 'Escape' && setEditing(null)} />
                      <button type="submit" className={btnGhost + ' !px-2'} aria-label="Save name" disabled={!!busy}>
                        {busy === 'rename' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      </button>
                      <button type="button" className={btnGhost + ' !px-2'} aria-label="Cancel" onClick={() => setEditing(null)}>
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <button type="button" className="text-sm font-semibold text-slate-900 hover:text-[#101ec5] hover:underline text-left break-words" onClick={() => onView(r.id)}>
                        {runName(r)}
                      </button>
                      {d !== null && d !== 0 && <Badge className={d > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}>{d > 0 ? '+' : ''}{d}</Badge>}
                      {status.latest?.runId === r.id && <Badge className="bg-[#101ec5]/10 text-[#101ec5] border-[#101ec5]/20">Latest</Badge>}
                      {scopeName(r) && <Badge className="bg-violet-50 text-violet-800 border-violet-200" title={r.mode === 'list' ? 'Only a pasted list of URLs was checked' : 'Only the pages in the sitemap were checked'}><List className="w-3 h-3" /> {scopeName(r)}</Badge>}
                      {r.partial && <Badge className="bg-amber-50 text-amber-900 border-amber-200">Stopped early</Badge>}
                      {canEdit && (
                        <button type="button" className="text-slate-400 hover:text-slate-700 p-0.5" aria-label={`Rename ${runName(r)}`} title="Give this audit a name" onClick={() => setEditing({ id: r.id, text: r.label || '' })}>
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                  <div className="text-[12px] text-slate-500 mt-0.5 flex flex-wrap gap-x-3">
                    {r.label && <span>{fmtDate(r.finishedAt || r.startedAt)}</span>}
                    <span>{plural(r.pages, 'URL')}</span>
                    <span className="text-rose-700">{plural(r.errors, 'error')}</span>
                    <span className="text-amber-700">{plural(r.warnings, 'warning')}</span>
                    <span>{plural(r.notices, 'notice')}</span>
                    <span>{r.trigger === 'schedule' ? 'Scheduled' : r.startedBy ? `By ${r.startedBy}` : 'Started manually'}</span>
                  </div>
                </div>
                {asking ? (
                  <div className="flex items-center gap-2 text-xs" role="alertdialog" aria-label="Confirm delete">
                    <span className="text-slate-700">Delete this audit for good?</span>
                    <button type="button" className={btnDanger} onClick={remove} disabled={!!busy} autoFocus>
                      {busy === 'delete' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Delete
                    </button>
                    <button type="button" className={btnGhost} onClick={() => setConfirm(null)}>
                      Keep
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button type="button" className={btnGhost} onClick={() => onView(r.id)}>
                      <Eye className="w-3.5 h-3.5" /> View
                    </button>
                    {prev && (
                      <button type="button" className={btnGhost} onClick={() => onPair([prev.id, r.id])} title={`Compare with ${runName(prev)}`}>
                        <ArrowLeftRight className="w-3.5 h-3.5" /> Compare
                      </button>
                    )}
                    <button type="button" className={btnGhost} onClick={() => onDownload(r.id)}>
                      <FileDown className="w-3.5 h-3.5" /> Report
                    </button>
                    {canEdit && (
                      <button type="button" className={btnGhost + ' !px-2 text-rose-700'} onClick={() => setConfirm([r.id])} aria-label={`Delete the audit ${runName(r)}`} title="Delete">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {confirm && confirm.length > 1 && (
          <div className="p-4 border-t border-slate-100 flex flex-wrap items-center gap-2 text-xs bg-rose-50/50" role="alertdialog" aria-label="Confirm delete">
            <span className="text-slate-800 font-semibold">Delete {confirm.length} audits for good?</span>
            <button type="button" className={btnDanger} onClick={remove} disabled={!!busy}>
              {busy === 'delete' && <Loader2 className="w-3.5 h-3.5 animate-spin" />} Delete {confirm.length} audits
            </button>
            <button type="button" className={btnGhost} onClick={() => setConfirm(null)}>
              Keep them
            </button>
          </div>
        )}
      </Section>
      {error && <Note tone="error">{error}</Note>}
    </div>
  );
};

/* --------------------------------- Compare --------------------------------- */

const KINDS: { id: AuditChangeKind; label: string }[] = [
  { id: 'added', label: 'New pages' }, { id: 'removed', label: 'Pages gone' }, { id: 'status', label: 'Status code' }, { id: 'indexable', label: 'Indexability' }, { id: 'title', label: 'Title' },
  { id: 'desc', label: 'Description' }, { id: 'h1', label: 'H1' }, { id: 'canonical', label: 'Canonical' }, { id: 'words', label: 'Word count' }, { id: 'new_issue', label: 'New issues' }, { id: 'fixed_issue', label: 'Fixed issues' }
];
const KIND_LABEL = Object.fromEntries(KINDS.map(k => [k.id, k.label])) as Record<AuditChangeKind, string>;
const STATE: Record<AuditCompareIssue['state'], { label: string; cls: string }> = {
  new: { label: 'New', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  worse: { label: 'More', cls: 'bg-rose-50 text-rose-800 border-rose-200' },
  fixed: { label: 'Fixed', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  better: { label: 'Fewer', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200' },
  moved: { label: 'Other pages', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
  same: { label: 'Same', cls: 'bg-slate-50 text-slate-600 border-slate-200' },
  unknown: { label: 'Not compared', cls: 'bg-slate-50 text-slate-600 border-slate-200' }
};
const LIMIT = 50;

const Delta: React.FC<{ a: number | null; b: number | null; goodUp?: boolean; neutral?: boolean; fmt?: (n: number) => string }> = ({ a, b, goodUp, neutral, fmt = n => fmtN(Math.abs(n)) }) => {
  if (a === null || b === null || a === undefined || b === undefined) return <span className="text-slate-400">{NA}</span>;
  const d = b - a;
  if (!d) return <span className="text-slate-500">No change</span>;
  const good = goodUp ? d > 0 : d < 0;
  return <span className={neutral ? 'text-slate-600' : good ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'}>{d > 0 ? '+' : '-'}{fmt(d)}</span>;
};

const CompareView: React.FC<{
  siteId: string;
  runs: AuditRunListItem[];
  a: string;
  b: string;
  home?: string;
  onBack: () => void;
  onPick: (a: string, b: string) => void;
  onView: (id: string) => void;
}> = ({ siteId, runs, a, b, home, onBack, onPick, onView }) => {
  const [data, setData] = useState<AuditCompareResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [kind, setKind] = useState<AuditChangeKind | ''>('');
  const [issue, setIssue] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [allIssues, setAllIssues] = useState(false);
  const [exporting, setExporting] = useState(false);
  const rowsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = window.setTimeout(() => (setQuery(q), setOffset(0)), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  useEffect(() => {
    setData(null);
    setKind('');
    setIssue('');
    setOffset(0);
  }, [a, b]);
  useEffect(() => {
    let off = false;
    setLoading(true);
    setError(null);
    auditApi
      .compare(siteId, a, b, { kind, issue, q: query, offset, limit: LIMIT })
      .then(r => !off && setData(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not compare these audits.')))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [siteId, a, b, kind, issue, query, offset]);

  const changed = useMemo(() => (data ? data.issues.filter(i => i.state !== 'same') : []), [data]);
  const options = (skip: string) =>
    runs.filter(r => r.id !== skip).map(r => (
      <option key={r.id} value={r.id}>
        {r.label ? `${r.label}, ` : ''}{fmtDate(r.finishedAt || r.startedAt)} (score {r.score ?? NA})
      </option>
    ));
  const order = (x: string, y: string) => {
    const [i, j] = [runs.findIndex(r => r.id === x), runs.findIndex(r => r.id === y)];
    onPick(i > j ? x : y, i > j ? y : x); // runs are newest first: the older audit goes left
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      await auditApi.downloadCompare(siteId, a, b);
    } catch (e) {
      setError(errorMessage(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };
  const showIssue = (i: AuditCompareIssue, k: 'new_issue' | 'fixed_issue') => {
    setIssue(i.id);
    setKind(k);
    setOffset(0);
    rowsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const metrics: { label: string; get: (s: AuditCompareSide) => number | null; goodUp?: boolean; neutral?: boolean; f?: (n: number | null) => string }[] = [
    { label: 'Errors', get: s => s.errors },
    { label: 'Warnings', get: s => s.warnings },
    { label: 'Notices', get: s => s.notices },
    { label: 'URLs checked', get: s => s.pages, neutral: true },
    { label: 'Indexable pages', get: s => s.indexable, goodUp: true },
    { label: 'Broken external links', get: s => s.extBroken },
    { label: 'Response time', get: s => s.avgTtfb, f: fmtMs },
    { label: 'PageSpeed mobile', get: s => s.psiMobile, goodUp: true }
  ];

  return (
    <div className="space-y-5">
      <div className={`${card} p-4 sm:p-5 space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={btnGhost} onClick={onBack}>
            <ArrowLeft className="w-3.5 h-3.5" /> All audits
          </button>
          <h2 className="font-heading text-base font-bold text-slate-900 flex-1 basis-44 order-first sm:order-none">Compare two audits</h2>
          <button type="button" className={btnGhost} onClick={exportCsv} disabled={exporting || !data}>
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} All changes (CSV)
          </button>
        </div>
        <div className="grid sm:grid-cols-[1fr_auto_1fr] items-end gap-2">
          <label className="text-[12px] text-slate-500 min-w-0">
            Before
            <select className={selectCls + ' w-full mt-1'} value={a} onChange={e => order(e.target.value, b)}>
              {options(b)}
            </select>
          </label>
          <ArrowLeftRight className="w-4 h-4 text-slate-400 mb-2.5 hidden sm:block" />
          <label className="text-[12px] text-slate-500 min-w-0">
            After
            <select className={selectCls + ' w-full mt-1'} value={b} onChange={e => order(a, e.target.value)}>
              {options(a)}
            </select>
          </label>
        </div>
      </div>

      {error && <Note tone="error">{error}</Note>}
      {!data && !error && (
        <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
          <Loader2 className="w-4 h-4 animate-spin" /> Comparing…
        </div>
      )}
      {data && (
        <>
          <div className="grid lg:grid-cols-3 gap-5">
            <section className={`${card} p-4 sm:p-5 flex flex-col justify-center`}>
              <h3 className="text-[11px] uppercase font-bold tracking-wider text-slate-500">Health score</h3>
              <div className="flex items-center gap-3 mt-1">
                <button type="button" className={`font-heading text-3xl font-bold hover:underline ${scoreTone(data.a.score)}`} onClick={() => onView(data.a.id)} title="View this audit">
                  {data.a.score}
                </button>
                <ChevronRight className="w-5 h-5 text-slate-300" />
                <button type="button" className={`font-heading text-5xl font-bold hover:underline ${scoreTone(data.b.score)}`} onClick={() => onView(data.b.id)} title="View this audit">
                  {data.b.score}
                </button>
                <span className="text-sm">
                  <Delta a={data.a.score} b={data.b.score} goodUp />
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-3 leading-relaxed">
                {fmtN(data.counts.fixed_issue)} problems fixed, {fmtN(data.counts.new_issue)} new. {fmtN(data.counts.added)} new pages, {fmtN(data.counts.removed)} gone.
              </p>
            </section>
            <section className={`${card} overflow-hidden lg:col-span-2`}>
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 border-b border-slate-200">
                  <tr>
                    <th className={thCls}>Figure</th>
                    <th className={thCls + ' text-right'}>Before</th>
                    <th className={thCls + ' text-right'}>After</th>
                    <th className={thCls + ' text-right'}>Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics
                    .filter(m => m.get(data.a) !== null || m.get(data.b) !== null)
                    .map(m => {
                      const f = m.f || ((n: number | null) => fmtN(n));
                      return (
                        <tr key={m.label}>
                          <td className={tdCls}>{m.label}</td>
                          <td className={tdCls + ' text-right tabular-nums'}>{f(m.get(data.a))}</td>
                          <td className={tdCls + ' text-right tabular-nums font-semibold'}>{f(m.get(data.b))}</td>
                          <td className={tdCls + ' text-right tabular-nums whitespace-nowrap'}>
                            <Delta a={m.get(data.a)} b={m.get(data.b)} goodUp={m.goodUp} neutral={m.neutral} fmt={n => f(Math.abs(n))} />
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </section>
          </div>
          {data.notes.map(n => (
            <Note key={n}>{n}</Note>
          ))}

          <Section title="Issues" subtitle="Affected URLs before and after. Click a number to list the pages." bodyClassName="p-0" right={
            <label className="flex items-center gap-1.5 text-xs text-slate-600">
              <input type="checkbox" className="accent-[#101ec5]" checked={allIssues} onChange={e => setAllIssues(e.target.checked)} /> Show unchanged
            </label>
          }>
            {(allIssues ? data.issues : changed).length === 0 ? (
              <p className="p-5 text-xs text-slate-500">No issue changed between these two audits.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50/80 border-b border-slate-200">
                    <tr>
                      <th className={thCls}>Issue</th>
                      <th className={thCls + ' text-right'}>Before</th>
                      <th className={thCls + ' text-right'}>After</th>
                      <th className={thCls + ' text-right'}>New</th>
                      <th className={thCls + ' text-right'}>Fixed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(allIssues ? data.issues : changed).map(i => (
                      <tr key={i.id}>
                        <td className={tdCls + ' min-w-[220px]'}>
                          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-semibold text-slate-800">
                              <span className={`inline-block w-2 h-2 rounded-full mr-2 ${i.info ? 'bg-slate-300' : sevDot(i.sev)}`} />
                              {i.title}
                            </span>
                            <SevBadge sev={i.sev} info={i.info} />
                            <Badge className={STATE[i.state].cls} title={i.state === 'unknown' ? 'One of the two audits did not have this check, or did not look at these pages' : undefined}>{STATE[i.state].label}</Badge>
                          </span>
                        </td>
                        <td className={tdCls + ' text-right tabular-nums'}>{i.a === null ? NA : fmtN(i.a)}</td>
                        <td className={tdCls + ' text-right tabular-nums font-semibold'}>{i.b === null ? NA : fmtN(i.b)}</td>
                        <td className={tdCls + ' text-right tabular-nums'}>
                          {i.new ? <button type="button" className="text-rose-700 font-semibold hover:underline" onClick={() => showIssue(i, 'new_issue')}>+{fmtN(i.new)}</button> : <span className="text-slate-400">0</span>}
                        </td>
                        <td className={tdCls + ' text-right tabular-nums'}>
                          {i.fixed ? <button type="button" className="text-emerald-700 font-semibold hover:underline" onClick={() => showIssue(i, 'fixed_issue')}>{fmtN(i.fixed)}</button> : <span className="text-slate-400">0</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Score by area" bodyClassName="p-4 sm:p-5 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-3">
            {data.categories.map(c => (
              <div key={c.id} className="text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-700 truncate">{c.label}</span>
                  <span className="tabular-nums whitespace-nowrap">
                    <span className="text-slate-500">{c.a ?? NA}</span> <span className="text-slate-300">to</span> <span className={`font-bold ${scoreTone(c.b)}`}>{c.b}</span>
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1">
                  <div className={`h-full ${scoreBar(c.b)}`} style={{ width: c.b + '%' }} />
                </div>
              </div>
            ))}
          </Section>

          <div ref={rowsRef} className="scroll-mt-4">
            <Section title="Changed pages" bodyClassName="p-0">
              <div className="p-3 sm:p-4 flex flex-wrap items-center gap-1.5 border-b border-slate-100">
                {[{ id: '' as const, label: 'All page changes', n: KINDS.filter(k => !k.id.endsWith('_issue')).reduce((x, k) => x + data.counts[k.id], 0) }, ...KINDS.map(k => ({ ...k, n: data.counts[k.id] }))]
                  .filter(k => k.id === '' || k.n > 0)
                  .map(k => (
                    <button
                      key={k.id}
                      type="button"
                      aria-pressed={kind === k.id}
                      onClick={() => (setKind(k.id), setIssue(''), setOffset(0))}
                      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[12px] font-semibold ${kind === k.id ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
                    >
                      {k.label} <span className={kind === k.id ? 'text-slate-300' : 'text-slate-500'}>{fmtN(k.n)}</span>
                    </button>
                  ))}
                <div className="relative flex-1 basis-44 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input className={inputCls + ' pl-8'} placeholder="Search URL or text" value={q} onChange={e => setQ(e.target.value)} aria-label="Search changes" />
                </div>
              </div>
              {issue && (
                <div className="px-4 py-2 text-xs text-slate-600 border-b border-slate-100 flex items-center gap-2">
                  {KIND_LABEL[kind as AuditChangeKind]}: <strong>{data.issues.find(i => i.id === issue)?.title}</strong>
                  <button type="button" onClick={() => (setIssue(''), setOffset(0))} aria-label="Remove issue filter" className="text-slate-400 hover:text-slate-800">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {data.rows.length === 0 ? (
                <p className="p-5 text-xs text-slate-500">Nothing changed here.</p>
              ) : (
                <ul className={`divide-y divide-slate-100 ${loading ? 'opacity-60' : ''}`}>
                  {data.rows.map((r, i) => (
                    <li key={r.kind + r.url + (r.issue || '') + i} className="px-4 sm:px-5 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="font-mono text-slate-800 break-all">{shortUrl(r.url, home)}</span>
                        <Badge className={r.kind === 'fixed_issue' ? STATE.fixed.cls : r.kind === 'new_issue' || r.kind === 'removed' ? STATE.new.cls : 'bg-slate-50 text-slate-600 border-slate-200'}>{KIND_LABEL[r.kind]}</Badge>
                      </div>
                      <div className="mt-0.5 text-slate-600 break-words">
                        {r.from !== null && <span className={r.to !== null ? 'line-through decoration-slate-300 text-slate-500' : ''}>{r.from === '' ? '(empty)' : r.from}</span>}
                        {r.from !== null && r.to !== null && <ChevronRight className="w-3 h-3 inline mx-1 text-slate-400" />}
                        {r.to !== null && <span className="text-slate-900">{r.to === '' ? '(empty)' : r.to}</span>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <Pager offset={offset} limit={LIMIT} total={data.total} onChange={setOffset} />
            </Section>
          </div>
        </>
      )}
    </div>
  );
};
