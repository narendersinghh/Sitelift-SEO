import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, Download, RefreshCw, Loader2, History, Info, AlertTriangle } from 'lucide-react';
import { api, errorMessage } from '../../services/api';
import { storage } from '../../services/storage';
import { th, td } from '../ui/metrics';
import {
  ActivityEntry,
  actionIcon,
  actionLabel,
  btnPrimary,
  btnSecondary,
  downloadFromApi,
  exactTime,
  relativeTime,
  selectCls,
  today
} from './logsShared';

interface ActivityResponse {
  items: ActivityEntry[];
  total: number;
  offset: number;
  limit: number;
  days: number;
  retentionDays: number;
  users: { id: string; name: string; email: string }[];
  actions: Record<string, number>;
}

const PAGE = 50;

interface Props {
  onOpenSettings?: () => void;
}

export const ActivityLogView: React.FC<Props> = ({ onOpenSettings }) => {
  const [days, setDays] = useState<number>(90);
  const [user, setUser] = useState('');
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [items, setItems] = useState<ActivityEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const reqId = useRef(0);

  const siteNames = useMemo(() => {
    const m: Record<string, string> = {};
    storage.getWebsites().forEach(w => (m[w.id] = w.name || (w as any).domain || w.id));
    return m;
  }, []);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const query = useCallback(
    (offset: number) => {
      const p = new URLSearchParams({ days: String(days), limit: String(PAGE), offset: String(offset) });
      if (user) p.set('user', user);
      if (action) p.set('action', action);
      if (q) p.set('q', q);
      return p.toString();
    },
    [days, user, action, q]
  );

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    setError('');
    try {
      const res = await api<ActivityResponse>('logs/activity?' + query(0));
      if (id !== reqId.current) return;
      setData(res);
      setItems(res.items);
    } catch (e) {
      if (id === reqId.current) setError(errorMessage(e, 'Could not load the activity log.'));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await api<ActivityResponse>('logs/activity?' + query(items.length));
      setItems(prev => [...prev, ...res.items.filter(i => !prev.some(p => p.id === i.id))]);
      setData(res);
    } catch (e) {
      setError(errorMessage(e, 'Could not load more entries.'));
    }
    setLoadingMore(false);
  };

  const download = async () => {
    setDownloading(true);
    try {
      // the same filters as the list on screen
      await downloadFromApi('logs/activity/export?' + query(0), `sitelift-activity-${today()}.txt`);
    } catch (e) {
      setError(errorMessage(e, 'Download failed.'));
    }
    setDownloading(false);
  };

  const retention = data?.retentionDays ?? 90;
  const periodOptions = useMemo(() => {
    const opts = [7, 30, 90, 180, 365, 730].filter(d => d < retention);
    return [...opts, retention];
  }, [retention]);

  useEffect(() => {
    if (days > retention) setDays(retention);
  }, [retention, days]);

  const actionOptions = useMemo(
    () => Object.keys(data?.actions || {}).sort((a, b) => actionLabel(a).localeCompare(actionLabel(b))),
    [data?.actions]
  );
  const filtered = !!(user || action || q);

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="act-period">Period</label>
          <select id="act-period" value={days} onChange={e => setDays(Number(e.target.value))} className={selectCls}>
            {periodOptions.map(d => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="act-user">User</label>
          <select id="act-user" value={user} onChange={e => setUser(e.target.value)} className={`${selectCls} sm:max-w-[200px]`}>
            <option value="">All users</option>
            {(data?.users || []).map(u => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="act-action">Action</label>
          <select id="act-action" value={action} onChange={e => setAction(e.target.value)} className={`${selectCls} col-span-2 sm:col-span-1 sm:max-w-[220px]`}>
            <option value="">All actions</option>
            {actionOptions.map(a => (
              <option key={a} value={a}>
                {actionLabel(a)} ({data?.actions[a]})
              </option>
            ))}
          </select>
          <div className="relative col-span-2 sm:flex-1 sm:min-w-[180px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search details, users, IP..."
              aria-label="Search the activity log"
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-900 focus:bg-white focus:border-[#101ec5] focus:outline-none"
            />
            {search && (
              <button type="button" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600" aria-label="Clear search">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div className="col-span-2 sm:col-span-1 flex gap-2 sm:ml-auto">
            <button type="button" onClick={load} className={`${btnSecondary} flex-1 sm:flex-none`} title="Refresh">
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh</span>
            </button>
            <button type="button" onClick={download} disabled={downloading} className={`${btnPrimary} flex-1 sm:flex-none`} title={filtered ? 'Downloads only the entries that match the filters' : 'Downloads every entry of this period'}>
              {downloading ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Download className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>Download .txt</span>
            </button>
          </div>
        </div>
        <p className="text-[12px] text-slate-500 flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0 mt-px text-slate-400" aria-hidden="true" />
          <span>
            Activity is kept for {retention} days.{' '}
            {onOpenSettings && (
              <button type="button" onClick={onOpenSettings} className="font-semibold text-[#101ec5] hover:underline">
                Change in Settings
              </button>
            )}
          </span>
        </p>
      </div>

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
              <th className={th}>Time</th>
              <th className={`${th} hidden sm:table-cell`}>User</th>
              <th className={`${th} w-full md:w-[220px]`}>Action</th>
              <th className={`${th} hidden md:table-cell md:w-full`}>Details</th>
              <th className={`${th} hidden lg:table-cell`}>Project</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-14 text-center text-slate-400">
                  <Loader2 className="w-5 h-5 animate-spin inline-block" aria-label="Loading" />
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-14 text-center">
                  <div className="flex flex-col items-center gap-2 px-4">
                    <History className="w-8 h-8 text-slate-300" aria-hidden="true" />
                    <p className="font-semibold text-slate-700">{filtered ? 'No activity matches these filters' : 'No activity yet'}</p>
                    <p className="text-xs text-slate-400 max-w-sm">
                      {filtered ? 'Try another user, action or search term, or a longer period.' : 'Sign-ins, changes and other actions will appear here.'}
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              items.map(e => {
                const { Icon, tone } = actionIcon(e.action);
                const who = e.userName || e.userEmail || 'Not signed in';
                const project = e.websiteId ? siteNames[e.websiteId] || e.websiteId : '';
                return (
                  <tr key={e.id} className="hover:bg-slate-50/70 align-top">
                    <td className={`${td} whitespace-nowrap text-slate-600`}>
                      <time dateTime={e.at} title={exactTime(e.at)} className="font-medium">
                        {relativeTime(e.at)}
                      </time>
                    </td>
                    <td className={`${td} hidden sm:table-cell max-w-[160px]`}>
                      <div className="font-semibold text-slate-800 truncate" title={e.userEmail || who}>{who}</div>
                      {e.ip && <div className="text-[11px] text-slate-400 truncate" title={e.userAgent || ''}>{e.ip}</div>}
                    </td>
                    <td className={`${td} max-w-0 w-full md:w-[220px] md:min-w-[220px]`}>
                      <div className="flex items-start gap-2 min-w-0">
                        <span className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${tone}`}>
                          <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                            <span className="truncate">{actionLabel(e.action)}</span>
                            {(e.count || 1) > 1 && (
                              <span className="whitespace-nowrap shrink-0 px-1.5 py-px rounded-full bg-slate-100 text-slate-600 text-[11px] font-bold" title={`${e.count} times within a few minutes`}>
                                x{e.count}
                              </span>
                            )}
                          </div>
                          {/* Small screens: details, user and project under the action. */}
                          {e.details && <div className="md:hidden text-[12px] text-slate-600 [overflow-wrap:anywhere] mt-0.5">{e.details}</div>}
                          <div className="sm:hidden text-[11px] text-slate-400 truncate mt-0.5">{who}</div>
                          {project && <div className="lg:hidden text-[11px] text-slate-400 truncate">{project}</div>}
                        </div>
                      </div>
                    </td>
                    <td className={`${td} hidden md:table-cell max-w-0 md:w-full text-slate-600 [overflow-wrap:anywhere]`}>{e.details || <span className="text-slate-300">n/a</span>}</td>
                    <td className={`${td} hidden lg:table-cell max-w-[150px] text-slate-600`}>
                      <div className="truncate" title={project}>{project || <span className="text-slate-300">Workspace</span>}</div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
        {items.length > 0 && (
          <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500">
            <span>
              Showing {items.length} of {data?.total ?? items.length}
            </span>
            {data && items.length < data.total && (
              <button type="button" onClick={loadMore} disabled={loadingMore} className={btnSecondary}>
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                Load more
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default ActivityLogView;
