import React, { useEffect, useRef, useState } from 'react';
import { ChevronRight, Download, Folder, FolderTree, List, Loader2, Search, X } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditFolderRow, AuditPageRow, AuditPageSort, AuditPagesQuery, AuditPagesResponse, AuditStatusClass } from '../../types/audit';
import { Badge, HttpBadge, NA, Note, Pager, SortTh, btnGhost, card, fmtBytes, fmtMs, fmtN, inputCls, selectCls, shortUrl, tdCls, thCls } from './ui';

const LIMIT = 50;
const STATE_LABEL: Record<AuditPageRow['state'], { label: string; cls: string; title: string }> = {
  ok: { label: 'Indexable', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', title: 'Answers 200, not noindex, canonical to itself' },
  redirect: { label: 'Redirect', cls: 'bg-sky-50 text-sky-800 border-sky-200', title: 'Redirects to another URL' },
  error: { label: 'Error', cls: 'bg-rose-50 text-rose-800 border-rose-200', title: '4xx, 5xx or failed' },
  noindex: { label: 'Noindex', cls: 'bg-slate-100 text-slate-700 border-slate-200', title: 'Has a noindex directive' },
  noncanonical: { label: 'Canonicalised', cls: 'bg-violet-50 text-violet-800 border-violet-200', title: 'Canonical points to another URL' },
  blocked: { label: 'Blocked', cls: 'bg-slate-100 text-slate-700 border-slate-200', title: 'Blocked by robots.txt' }
};

export const PagesTab: React.FC<{
  siteId: string;
  run?: string;
  version: number;
  home?: string;
  initialIssue: { issue?: string; nonce: number };
  onOpenPage: (id: number) => void;
}> = ({ siteId, run, version, home, initialIssue, onOpenPage }) => {
  const [q, setQ] = useState('');
  const [query, setQueryState] = useState<AuditPagesQuery>({ sort: 'issues', dir: 'desc', offset: 0, limit: LIMIT, issue: initialIssue.issue || '' });
  const [data, setData] = useState<AuditPagesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [view, setView] = useState<'list' | 'folders'>('list');
  const timer = useRef<number | undefined>(undefined);
  const set = (p: Partial<AuditPagesQuery>) => setQueryState(s => ({ ...s, offset: 0, ...p }));

  useEffect(() => {
    if (initialIssue.issue) {
      setView('list');
      set({ issue: initialIssue.issue });
    }
  }, [initialIssue.nonce]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setQueryState(s => (s.q === q || (!s.q && !q) ? s : { ...s, q, offset: 0 })), 300);
    return () => window.clearTimeout(timer.current);
  }, [q]);

  useEffect(() => {
    let off = false;
    setLoading(true);
    setError(null);
    auditApi
      .pages(siteId, { ...query, run })
      .then(r => !off && setData(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load the pages.')))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [siteId, run, version, query]);

  const onSort = (k: AuditPageSort) =>
    set({ sort: k, dir: query.sort === k ? (query.dir === 'asc' ? 'desc' : 'asc') : k === 'url' || k === 'title' || k === 'depth' ? 'asc' : 'desc' });
  const sortProps = { sort: (query.sort || 'issues') as AuditPageSort, dir: query.dir || 'desc', onSort };
  const showClicks = !!data?.rows.some(r => r.clicks !== null);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await auditApi.download(siteId, 'pages', { ...query, offset: undefined, limit: undefined, run });
    } catch (e) {
      setError(errorMessage(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  const facets = data?.facets;
  const filtered = !!(query.q || query.cls || query.indexable || query.issue || query.sev || query.sitemap || query.folder);
  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden" role="group" aria-label="View">
        {([['list', 'All URLs', List], ['folders', 'By folder', FolderTree]] as const).map(([k, l, Icon]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold ${view === k ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>
            <Icon className="w-3.5 h-3.5" /> {l}
          </button>
        ))}
      </div>
      {view === 'folders' ? (
        <Folders siteId={siteId} run={run} version={version} onOpen={f => (setView('list'), set({ folder: f }))} />
      ) : (
      <>
      <div className={`${card} p-3 sm:p-4 space-y-3`}>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 basis-56 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={inputCls + ' pl-8'} placeholder="Search URL or title" value={q} onChange={e => setQ(e.target.value)} aria-label="Search pages" />
          </div>
          <select className={selectCls} value={query.cls || ''} onChange={e => set({ cls: e.target.value as AuditStatusClass | '' })} aria-label="Status">
            <option value="">All statuses</option>
            {(['2xx', '3xx', '4xx', '5xx', 'blocked', 'failed'] as AuditStatusClass[]).map(c => (
              <option key={c} value={c}>
                {c === 'blocked' ? 'Blocked by robots.txt' : c === 'failed' ? 'Failed to load' : c} {facets ? `(${fmtN(facets[c])})` : ''}
              </option>
            ))}
          </select>
          <select className={selectCls} value={query.indexable || ''} onChange={e => set({ indexable: e.target.value as 'yes' | 'no' | '' })} aria-label="Indexable">
            <option value="">Indexable or not</option>
            <option value="yes">Indexable</option>
            <option value="no">Not indexable</option>
          </select>
          <select className={selectCls} value={query.sev || ''} onChange={e => set({ sev: e.target.value as AuditPagesQuery['sev'] })} aria-label="Issues">
            <option value="">Any issues</option>
            <option value="error">With errors</option>
            <option value="warning">With warnings</option>
            <option value="notice">With notices</option>
            <option value="clean">No errors or warnings</option>
          </select>
          <select className={selectCls} value={query.sitemap || ''} onChange={e => set({ sitemap: e.target.value as 'yes' | 'no' | '' })} aria-label="In sitemap">
            <option value="">In sitemap or not</option>
            <option value="yes">In sitemap</option>
            <option value="no">Not in sitemap</option>
          </select>
          <button type="button" className={btnGhost} onClick={exportCsv} disabled={exporting || !data?.total} title={filtered ? `Download the ${fmtN(data?.total ?? 0)} pages that match the filters` : 'Download all pages'}>
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            CSV
          </button>
        </div>
        {query.folder && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">In folder</span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#101ec5]/30 bg-[#101ec5]/5 px-2 py-0.5 font-mono text-[12px] text-[#101ec5] break-all">
              {query.folder}
              <button type="button" onClick={() => set({ folder: '' })} aria-label="Remove folder filter" className="hover:text-slate-900">
                <X className="w-3 h-3" />
              </button>
            </span>
          </div>
        )}
        {query.issue && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500">Filtered to issue</span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[#101ec5]/30 bg-[#101ec5]/5 px-2 py-0.5 font-mono text-[12px] text-[#101ec5]">
              {query.issue}
              <button type="button" onClick={() => set({ issue: '' })} aria-label="Remove issue filter" className="hover:text-slate-900">
                <X className="w-3 h-3" />
              </button>
            </span>
          </div>
        )}
      </div>

      {error && <Note tone="error">{error}</Note>}

      <div className={`${card} overflow-hidden`}>
        <div className="overflow-x-auto">
          <table className={`w-full text-xs ${loading ? 'opacity-60' : ''}`}>
            <thead className="bg-slate-50/80 border-b border-slate-200">
              <tr>
                <SortTh k="url" label="URL" {...sortProps} className="min-w-[260px]" />
                <SortTh k="status" label="Status" {...sortProps} />
                <th className={thCls}>State</th>
                <SortTh k="issues" label="Issues" {...sortProps} title="Errors, warnings, notices" />
                <SortTh k="words" label="Words" {...sortProps} className="text-right" />
                <SortTh k="depth" label="Depth" {...sortProps} className="text-right" />
                <SortTh k="inlinks" label="Inlinks" {...sortProps} className="text-right" />
                <SortTh k="ls" label="Link score" {...sortProps} className="text-right" title="1 to 100: how strongly the internal links of the website point to this page" />
                <SortTh k="ttfb" label="TTFB" {...sortProps} className="text-right" />
                <SortTh k="bytes" label="Size" {...sortProps} className="text-right" />
                {showClicks && <SortTh k="clicks" label="Clicks" {...sortProps} className="text-right" title="Search Console clicks, last 28 days" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!data && loading && (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin inline mr-2" /> Loading pages…
                  </td>
                </tr>
              )}
              {data && data.rows.length === 0 && (
                <tr>
                  <td colSpan={11} className="p-8 text-center text-slate-500">
                    No pages match these filters.
                  </td>
                </tr>
              )}
              {data?.rows.map(r => {
                const st = STATE_LABEL[r.state] || STATE_LABEL.ok;
                return (
                  <tr key={r.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => onOpenPage(r.id)}>
                    <td className={tdCls + ' max-w-[420px]'}>
                      <button type="button" className="font-mono text-[#101ec5] hover:underline text-left break-all" onClick={e => (e.stopPropagation(), onOpenPage(r.id))}>
                        {shortUrl(r.url, home)}
                      </button>
                      <div className="text-[12px] text-slate-500 truncate" title={r.title || ''}>
                        {r.title || (r.ct && !r.ct.includes('html') ? r.ct : r.state === 'redirect' && r.final ? 'to ' + shortUrl(r.final, home) : '')}
                      </div>
                    </td>
                    <td className={tdCls}>
                      <HttpBadge status={r.status} cls={r.cls} />
                    </td>
                    <td className={tdCls}>
                      <Badge className={st.cls} title={st.title}>
                        {st.label}
                      </Badge>
                    </td>
                    <td className={tdCls + ' whitespace-nowrap'}>
                      <span className="inline-flex items-center gap-1">
                        {r.e > 0 && <Badge className="bg-rose-50 text-rose-800 border-rose-200">{r.e}</Badge>}
                        {r.w > 0 && <Badge className="bg-amber-50 text-amber-900 border-amber-200">{r.w}</Badge>}
                        {r.n > 0 && <Badge className="bg-sky-50 text-sky-800 border-sky-200">{r.n}</Badge>}
                        {r.e + r.w + r.n === 0 && <span className="text-slate-400">0</span>}
                      </span>
                    </td>
                    <td className={tdCls + ' text-right tabular-nums'}>{fmtN(r.words)}</td>
                    <td className={tdCls + ' text-right tabular-nums'}>{r.depth ?? NA}</td>
                    <td className={tdCls + ' text-right tabular-nums'}>{fmtN(r.inlinks)}</td>
                    <td className={tdCls + ' text-right tabular-nums'}>{r.ls ?? NA}</td>
                    <td className={tdCls + ' text-right tabular-nums whitespace-nowrap'}>{fmtMs(r.ttfb)}</td>
                    <td className={tdCls + ' text-right tabular-nums whitespace-nowrap'}>{fmtBytes(r.bytes)}</td>
                    {showClicks && <td className={tdCls + ' text-right tabular-nums'}>{fmtN(r.clicks)}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {data && <Pager offset={query.offset || 0} limit={LIMIT} total={data.total} onChange={o => setQueryState(s => ({ ...s, offset: o }))} />}
        {data && data.total <= LIMIT && (
          <div className="px-3 py-2 border-t border-slate-100 text-[12px] text-slate-500">
            {fmtN(data.total)} {data.total === 1 ? 'URL' : 'URLs'}
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
};

/** The website as folders: how many pages each one holds, how healthy they are, how well linked. */
const Folders: React.FC<{ siteId: string; run?: string; version: number; onOpen: (folder: string) => void }> = ({ siteId, run, version, onOpen }) => {
  const [rows, setRows] = useState<AuditFolderRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set(['/']));
  useEffect(() => {
    let off = false;
    setError(null);
    auditApi
      .structure(siteId, run)
      .then(r => !off && setRows(r.rows))
      .catch(e => !off && setError(errorMessage(e, 'Could not load the folders.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version]);
  if (error) return <Note tone="error">{error}</Note>;
  if (!rows)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading folders…
      </div>
    );
  // A folder shows when every listed folder above it is open.
  const listed = new Set(rows.map(r => r.path));
  const parents = (p: string) => {
    const out: string[] = [];
    for (let x = p.replace(/[^/]+\/$/, ''); x && x !== p; p = x, x = x.replace(/[^/]+\/$/, '')) if (listed.has(x)) out.push(x);
    return out;
  };
  const visible = rows.filter(r => r.path === '/' || parents(r.path).every(p => open.has(p)));
  const total = Math.max(1, rows[0]?.pages || 1);
  const clicks = rows.some(r => r.clicks !== null);
  const toggle = (p: string) =>
    setOpen(s => {
      const x = new Set(s);
      if (!x.delete(p)) x.add(p);
      return x;
    });
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="bg-slate-50/80 border-b border-slate-200">
            <tr>
              <th className={thCls + ' min-w-[240px]'}>Folder</th>
              <th className={thCls + ' min-w-[130px]'}>URLs</th>
              <th className={thCls + ' text-right'}>Indexable</th>
              <th className={thCls + ' text-right'}>With errors</th>
              <th className={thCls + ' text-right'}>With warnings</th>
              <th className={thCls + ' text-right'} title="Average link score of the pages, 1 to 100">
                Link score
              </th>
              {clicks && <th className={thCls + ' text-right'}>Clicks (28 days)</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visible.map(r => (
              <tr key={r.path} className="hover:bg-slate-50">
                <td className={tdCls}>
                  <div className="flex items-center gap-1" style={{ paddingLeft: parents(r.path).length * 18 }}>
                    {r.kids > 0 && r.path !== '/' ? (
                      <button type="button" onClick={() => toggle(r.path)} aria-expanded={open.has(r.path)} aria-label={`Folders in ${r.path}`} className="p-0.5 text-slate-400 hover:text-slate-800">
                        <ChevronRight className={`w-3.5 h-3.5 transition-transform ${open.has(r.path) ? 'rotate-90' : ''}`} />
                      </button>
                    ) : (
                      <span className="w-[18px] shrink-0" />
                    )}
                    <Folder className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <button type="button" className="font-mono text-[#101ec5] hover:underline text-left break-all" onClick={() => onOpen(r.path === '/' ? '' : r.path)}>
                      {r.path === '/' ? '/ (whole website)' : r.path}
                    </button>
                  </div>
                </td>
                <td className={tdCls}>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums w-10 text-right">{fmtN(r.pages)}</span>
                    <span className="h-1.5 rounded-full bg-slate-100 flex-1 overflow-hidden">
                      <span className="block h-full bg-[#101ec5]" style={{ width: Math.max(2, (r.pages / total) * 100) + '%' }} />
                    </span>
                  </div>
                </td>
                <td className={tdCls + ' text-right tabular-nums'}>{fmtN(r.indexable)}</td>
                <td className={tdCls + ` text-right tabular-nums ${r.e ? 'text-rose-700 font-semibold' : 'text-slate-400'}`}>{fmtN(r.e)}</td>
                <td className={tdCls + ` text-right tabular-nums ${r.w ? 'text-amber-700 font-semibold' : 'text-slate-400'}`}>{fmtN(r.w)}</td>
                <td className={tdCls + ' text-right tabular-nums'}>{r.ls || NA}</td>
                {clicks && <td className={tdCls + ' text-right tabular-nums'}>{fmtN(r.clicks)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="px-3 py-2 border-t border-slate-100 text-[12px] text-slate-500">Folders with one page are counted in the folder above. Click a folder to list its URLs.</p>
    </div>
  );
};
