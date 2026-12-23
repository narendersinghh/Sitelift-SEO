import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  X,
  Download,
  RefreshCw,
  Loader2,
  CheckCircle2,
  RotateCcw,
  Trash2,
  ChevronRight,
  Bug,
  AlertTriangle,
  ShieldCheck
} from 'lucide-react';
import { api, errorMessage } from '../../services/api';
import { th, td } from '../ui/metrics';
import { Modal } from '../ui/Modal';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import {
  ErrorEntry,
  SOURCE_LABELS,
  SOURCE_TONES,
  btnPrimary,
  btnSecondary,
  downloadFromApi,
  exactTime,
  pill,
  relativeTime,
  selectCls,
  today
} from './logsShared';

interface ErrorsResponse {
  items: ErrorEntry[];
  counts: { open: number; resolved: number; all: number };
  sources: string[];
}

type StatusFilter = 'open' | 'resolved' | 'all';
const PAGE = 50;

interface Props {
  /** Reports the open/resolved totals (for the tab badge). */
  onCounts?: (counts: ErrorsResponse['counts']) => void;
}

export const ErrorLogView: React.FC<Props> = ({ onCounts }) => {
  const [status, setStatus] = useState<StatusFilter>('open');
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState<ErrorsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'' | 'resolve' | 'reopen' | 'delete' | 'download' | 'download-all'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [page, setPage] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const p = new URLSearchParams({ status });
      if (source) p.set('source', source);
      if (q) p.set('q', q);
      const res = await api<ErrorsResponse>('logs/errors?' + p.toString());
      if (id !== reqId.current) return;
      setData(res);
      onCounts?.(res.counts);
      // Keep only selections that are still listed.
      setSelected(prev => new Set([...prev].filter(x => res.items.some(i => i.id === x))));
    } catch (e) {
      if (id === reqId.current) setError(errorMessage(e, 'Could not load the error log.'));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [status, source, q, onCounts]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => setPage(0), [status, source, q]);

  const items = data?.items || [];
  const pages = Math.max(1, Math.ceil(items.length / PAGE));
  useEffect(() => setPage(p => Math.min(p, pages - 1)), [pages]); // the last page may empty after a delete
  const pageItems = useMemo(() => items.slice(page * PAGE, page * PAGE + PAGE), [items, page]);
  const allOnPage = pageItems.length > 0 && pageItems.every(i => selected.has(i.id));
  const someOnPage = pageItems.some(i => selected.has(i.id));
  const selectedIds = [...selected];
  const selectedItems = items.filter(i => selected.has(i.id));
  const anyOpenSelected = selectedItems.some(i => i.status === 'open');
  const anyResolvedSelected = selectedItems.some(i => i.status === 'resolved');

  const toggle = (id: string) =>
    setSelected(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const togglePage = () =>
    setSelected(prev => {
      const n = new Set(prev);
      pageItems.forEach(i => (allOnPage ? n.delete(i.id) : n.add(i.id)));
      return n;
    });
  const toggleExpand = (id: string) =>
    setExpanded(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const mutate = async (kind: 'resolve' | 'reopen' | 'delete') => {
    if (!selectedIds.length) return;
    setBusy(kind);
    setError('');
    try {
      const res = await api<{ changed: number }>(kind === 'delete' ? 'logs/errors/delete' : 'logs/errors/resolve', {
        body: kind === 'delete' ? { ids: selectedIds } : { ids: selectedIds, resolved: kind === 'resolve' }
      });
      const n = res.changed;
      flash(`${n} ${n === 1 ? 'error' : 'errors'} ${kind === 'delete' ? 'deleted' : kind === 'resolve' ? 'marked as resolved' : 'reopened'}.`);
      setSelected(new Set());
      await load();
    } catch (e) {
      setError(errorMessage(e, 'Could not update the selected errors.'));
    }
    setBusy('');
    setConfirmDelete(false);
  };

  const download = async (which: 'selected' | 'all') => {
    setBusy(which === 'all' ? 'download-all' : 'download');
    setError('');
    try {
      // Long selections would make the URL too long: fall back to "all" in that rare case.
      const ids = which === 'selected' && selectedIds.length <= 150 ? selectedIds.join(',') : '';
      await downloadFromApi(`logs/errors/export${ids ? '?ids=' + encodeURIComponent(ids) : ''}`, `sitelift-errors-${today()}.txt`);
    } catch (e) {
      setError(errorMessage(e, 'Download failed.'));
    }
    setBusy('');
  };

  const filtered = !!(source || q);
  const counts = data?.counts;

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-2 justify-between">
          <CapsuleTabs<StatusFilter>
            ariaLabel="Error status"
            value={status}
            onChange={setStatus}
            tabs={[
              { id: 'open', label: 'Open', count: counts?.open ?? undefined, dotClassName: 'bg-rose-500' },
              { id: 'resolved', label: 'Resolved', count: counts?.resolved ?? undefined, dotClassName: 'bg-emerald-500' },
              { id: 'all', label: 'All', count: counts?.all ?? undefined }
            ]}
          />
          <div className="flex gap-2 w-full sm:w-auto">
            <button type="button" onClick={load} className={`${btnSecondary} flex-1 sm:flex-none`}>
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </button>
            <button type="button" onClick={() => download('all')} disabled={busy !== '' || !counts?.all} className={`${btnPrimary} flex-1 sm:flex-none`}>
              {busy === 'download-all' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Download className="w-3.5 h-3.5" aria-hidden="true" />}
              Download all (.txt)
            </button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="err-source">Source</label>
          <select id="err-source" value={source} onChange={e => setSource(e.target.value)} className={selectCls}>
            <option value="">All sources</option>
            {Object.keys(SOURCE_LABELS).map(s => (
              <option key={s} value={s}>
                {SOURCE_LABELS[s]}
              </option>
            ))}
          </select>
          <div className="relative sm:flex-1 sm:min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search messages, stack traces, URLs..."
              aria-label="Search the error log"
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-[#101ec5] focus:outline-none"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Clear search">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bulk actions */}
      {selectedIds.length > 0 && (
        <div className="sticky top-2 z-20 bg-[#101ec5] text-white rounded-2xl px-4 py-3 shadow-lg flex flex-wrap items-center gap-2" role="region" aria-label="Bulk actions">
          <span className="text-xs font-bold mr-auto whitespace-nowrap">{selectedIds.length} selected</span>
          {anyOpenSelected && (
            <button type="button" onClick={() => mutate('resolve')} disabled={busy !== ''} className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-white text-[#101ec5] text-xs font-bold disabled:opacity-60">
              {busy === 'resolve' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />}
              Mark resolved
            </button>
          )}
          {anyResolvedSelected && (
            <button type="button" onClick={() => mutate('reopen')} disabled={busy !== ''} className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold disabled:opacity-60">
              {busy === 'reopen' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />}
              Reopen
            </button>
          )}
          <button type="button" onClick={() => download('selected')} disabled={busy !== ''} className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold disabled:opacity-60">
            {busy === 'download' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Download className="w-3.5 h-3.5" aria-hidden="true" />}
            Download selected
          </button>
          <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy !== ''} className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-bold disabled:opacity-60">
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Delete
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className="p-1.5 rounded-lg hover:bg-white/15" aria-label="Clear selection" title="Clear selection">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {notice && (
        <div role="status" className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
          {notice}
        </div>
      )}
      {error && (
        <div role="alert" className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className={`${th} w-10`}>
                <input
                  type="checkbox"
                  aria-label="Select all errors on this page"
                  checked={allOnPage}
                  ref={el => {
                    if (el) el.indeterminate = !allOnPage && someOnPage;
                  }}
                  onChange={togglePage}
                  disabled={pageItems.length === 0}
                  className="w-4 h-4 rounded border-slate-300 accent-[#101ec5] cursor-pointer"
                />
              </th>
              <th className={`${th} w-full`}>Message</th>
              <th className={`${th} hidden sm:table-cell`}>Source</th>
              <th className={`${th} hidden md:table-cell text-right`}>Count</th>
              <th className={`${th} hidden md:table-cell`}>Last seen</th>
              <th className={`${th} hidden sm:table-cell`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {loading && !data ? (
              <tr>
                <td colSpan={6} className="py-14 text-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin inline-block" aria-label="Loading" />
                </td>
              </tr>
            ) : pageItems.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-14 text-center">
                  <div className="flex flex-col items-center gap-2 px-4">
                    {status === 'open' && !filtered ? (
                      <ShieldCheck className="w-9 h-9 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <Bug className="w-8 h-8 text-slate-300" aria-hidden="true" />
                    )}
                    <p className="font-semibold text-slate-700">
                      {filtered ? 'No errors match these filters' : status === 'open' ? 'No open errors' : status === 'resolved' ? 'No resolved errors' : 'No errors recorded'}
                    </p>
                    <p className="text-xs text-slate-400 max-w-sm">
                      {filtered
                        ? 'Try another source or search term.'
                        : 'Frontend crashes, failed API calls, save conflicts and server errors are recorded here automatically.'}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              pageItems.map(e => {
                const open = expanded.has(e.id);
                const isSel = selected.has(e.id);
                const sourcePill = (
                  <span className={`${pill} ${SOURCE_TONES[e.source] || 'bg-slate-50 text-slate-600 border-slate-200'}`}>{SOURCE_LABELS[e.source] || e.source}</span>
                );
                const statusPill =
                  e.status === 'resolved' ? (
                    <span className={`${pill} bg-emerald-50 text-emerald-700 border-emerald-200`}>Resolved</span>
                  ) : (
                    <span className={`${pill} bg-rose-50 text-rose-700 border-rose-200`}>Open</span>
                  );
                return (
                  <React.Fragment key={e.id}>
                    <tr className={`border-t border-slate-100 ${isSel ? 'bg-blue-50/60' : 'hover:bg-slate-50/70'}`}>
                      <td className={`${td} align-top`}>
                        <input
                          type="checkbox"
                          aria-label={`Select error: ${e.message.slice(0, 80)}`}
                          checked={isSel}
                          onChange={() => toggle(e.id)}
                          className="w-4 h-4 mt-0.5 rounded border-slate-300 accent-[#101ec5] cursor-pointer"
                        />
                      </td>
                      <td className={`${td} max-w-0 w-full align-top`}>
                        <button
                          type="button"
                          onClick={() => toggleExpand(e.id)}
                          aria-expanded={open}
                          aria-controls={`err-detail-${e.id}`}
                          className="w-full text-left flex items-start gap-1.5 min-w-0 group"
                        >
                          <ChevronRight className={`w-4 h-4 shrink-0 mt-px text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className={`block font-semibold text-slate-900 group-hover:text-[#101ec5] ${open ? '[overflow-wrap:anywhere]' : 'truncate'}`} title={e.message}>
                              {e.level === 'warning' && <span className="text-amber-600 font-bold">Warning: </span>}
                              {e.message}
                            </span>
                            {/* Small screens: source, status, count and last seen under the message. */}
                            <span className="flex flex-wrap items-center gap-1.5 mt-1 md:hidden">
                              <span className="sm:hidden contents">
                                {sourcePill}
                                {statusPill}
                              </span>
                              <span className="text-[11px] text-slate-500 whitespace-nowrap">
                                {e.count}x · {relativeTime(e.lastSeen)}
                              </span>
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className={`${td} hidden sm:table-cell align-top`}>{sourcePill}</td>
                      <td className={`${td} hidden md:table-cell text-right font-mono font-bold text-slate-800 align-top`}>{e.count}</td>
                      <td className={`${td} hidden md:table-cell whitespace-nowrap text-slate-600 align-top`}>
                        <time dateTime={e.lastSeen} title={exactTime(e.lastSeen)}>
                          {relativeTime(e.lastSeen)}
                        </time>
                      </td>
                      <td className={`${td} hidden sm:table-cell align-top`}>{statusPill}</td>
                    </tr>
                    {open && (
                      <tr id={`err-detail-${e.id}`} className={isSel ? 'bg-blue-50/60' : 'bg-slate-50/60'}>
                        <td colSpan={6} className="max-w-0 px-3 sm:pl-[52px] pb-4 pt-1">
                          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[12px] mb-3">
                            {[
                              ['URL / route', e.url],
                              ['User', e.userName || (e.userId ? e.userId : '')],
                              ['First seen', exactTime(e.firstSeen)],
                              ['Last seen', exactTime(e.lastSeen)],
                              ['Occurrences', String(e.count)],
                              ['App version', e.appVersion],
                              ['User agent', e.userAgent],
                              ['Level', e.level === 'warning' ? 'Warning' : 'Error'],
                              ...(e.status === 'resolved' && e.resolvedAt ? [['Resolved', `${exactTime(e.resolvedAt)}${e.resolvedBy ? ' by ' + e.resolvedBy : ''}`]] : []),
                              ...(e.reopenedAt ? [['Reopened', exactTime(e.reopenedAt)]] : [])
                            ]
                              .filter(([, v]) => v)
                              .map(([k, v]) => (
                                <div key={k} className="flex gap-2 min-w-0">
                                  <dt className="text-slate-500 font-semibold shrink-0 w-24">{k}</dt>
                                  <dd className="text-slate-800 min-w-0 [overflow-wrap:anywhere]">{v}</dd>
                                </div>
                              ))}
                          </dl>
                          {e.detail ? (
                            <pre className="text-[12px] leading-relaxed bg-white border border-slate-200 rounded-xl p-3 max-h-72 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-slate-700 font-mono">
                              {e.detail}
                            </pre>
                          ) : (
                            <p className="text-[12px] text-slate-400">No stack trace or extra detail was recorded.</p>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
        {items.length > PAGE && (
          <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
            <span>
              {page * PAGE + 1} to {Math.min(items.length, (page + 1) * PAGE)} of {items.length}
            </span>
            <div className="flex gap-2">
              <button type="button" className={btnSecondary} disabled={page === 0} onClick={() => setPage(p => p - 1)}>
                Previous
              </button>
              <button type="button" className={btnSecondary} disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)}>
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {confirmDelete && (
        <Modal onClose={() => setConfirmDelete(false)} labelledBy="err-del-title" className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full" bodyClassName="p-6 space-y-4">
          <h2 id="err-del-title" className="text-base font-bold text-slate-900 pr-8">
            Delete {selectedIds.length} {selectedIds.length === 1 ? 'error' : 'errors'}?
          </h2>
          <p className="text-sm text-slate-600">
            The selected entries are removed from the log for good. If the same problem happens again, it is recorded as a new error. To keep a record, mark them as resolved instead.
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" onClick={() => setConfirmDelete(false)} className={btnSecondary} data-autofocus>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => mutate('delete')}
              disabled={busy !== ''}
              className="inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-60"
            >
              {busy === 'delete' ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
              Delete
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
};

export default ErrorLogView;
