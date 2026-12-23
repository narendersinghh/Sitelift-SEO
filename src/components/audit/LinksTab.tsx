import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Link2, Loader2, Search, X } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditLinkRow, AuditLinksQuery, AuditLinksResponse, AuditLinkState } from '../../types/audit';
import { Badge, Empty, Note, Pager, SortTh, btnGhost, card, fmtN, inputCls, selectCls, shortUrl, tdCls, thCls } from './ui';

const LIMIT = 50;
export const LINK_POS = ['Content', 'Menu or header', 'Footer', 'Sidebar'];
const STATES: Record<AuditLinkState, { label: string; cls: string; title: string }> = {
  ok: { label: 'Works', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', title: 'The link leads to a page that answers' },
  redirect: { label: 'Redirects', cls: 'bg-sky-50 text-sky-800 border-sky-200', title: 'Link to the final address instead' },
  broken: { label: 'Broken', cls: 'bg-rose-50 text-rose-800 border-rose-200', title: 'The page is gone or the server fails' },
  blocked: { label: 'Blocked', cls: 'bg-slate-100 text-slate-700 border-slate-200', title: 'robots.txt does not allow this page' },
  unverified: { label: 'Not verifiable', cls: 'bg-amber-50 text-amber-900 border-amber-200', title: 'This website refuses automated checks or did not answer in time. Open the link to see if it works.' },
  unchecked: { label: 'Not checked', cls: 'bg-slate-50 text-slate-500 border-slate-200', title: 'Over the limit of checked links, or a share or sign-in link' }
};
export const LinkStateBadge: React.FC<{ state: AuditLinkState; status?: number | null }> = ({ state, status }) => (
  <Badge className={STATES[state].cls} title={STATES[state].title}>
    {STATES[state].label}{status ? ` ${status}` : ''}
  </Badge>
);

/** Every link of the crawled pages: where it goes, its text, position and whether it works. */
export const LinksTab: React.FC<{ siteId: string; run?: string; version: number; home?: string; onOpenPage: (id: number) => void }> = ({ siteId, run, version, home, onOpenPage }) => {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState<AuditLinksQuery>({ type: '', sort: 'pages', dir: 'desc', offset: 0, limit: LIMIT });
  const [data, setData] = useState<AuditLinksResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const set = (p: Partial<AuditLinksQuery>) => (setOpen(null), setQuery(s => ({ ...s, offset: 0, ...p })));

  useEffect(() => {
    const t = window.setTimeout(() => setQuery(s => ((s.q || '') === q ? s : { ...s, q, offset: 0 })), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  useEffect(() => {
    let off = false;
    setLoading(true);
    setError(null);
    auditApi
      .links(siteId, { ...query, run })
      .then(r => !off && setData(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load the links.')))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [siteId, run, version, query]);

  if (error && !data) return <Note tone="error">{error}</Note>;
  if (!data)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading links…
      </div>
    );
  if (data.missing)
    return (
      <Empty icon={Link2} title="No link list for this audit">
        <p>The link list is stored for the newest audits, starting with this version of the app. Run a new audit to see it.</p>
      </Empty>
    );

  const s = data.summary;
  const quick: { label: string; n: number; q: Partial<AuditLinksQuery>; cls: string }[] = s
    ? [
        { label: 'Broken internal links', n: s.intBroken, q: { type: 'internal', state: 'broken' }, cls: 'text-rose-700' },
        { label: 'Broken external links', n: s.extBroken, q: { type: 'external', state: 'broken' }, cls: 'text-rose-700' },
        { label: 'Links to redirects', n: s.intRedirect, q: { type: 'internal', state: 'redirect' }, cls: 'text-sky-700' },
        { label: 'Not verifiable', n: s.extUnverified, q: { type: 'external', state: 'unverified' }, cls: 'text-amber-700' }
      ]
    : [];
  const onSort = (k: 'pages' | 'url' | 'text' | 'status') => set({ sort: k, dir: query.sort === k ? (query.dir === 'asc' ? 'desc' : 'asc') : k === 'pages' ? 'desc' : 'asc' });
  const sortProps = { sort: query.sort || 'pages', dir: query.dir || 'desc', onSort } as const;
  const filtered = !!(query.type || query.state || query.pos || query.host || q);

  return (
    <div className="space-y-4">
      {quick.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {quick.map(x => {
            const on = query.type === x.q.type && query.state === x.q.state;
            return (
              <button key={x.label} type="button" aria-pressed={on} onClick={() => set(on ? { type: '', state: '' } : { type: '', state: '', pos: '', host: '', ...x.q })} className={`${card} p-3.5 text-left hover:border-slate-300 ${on ? 'ring-2 ring-[#101ec5]' : ''}`}>
                <div className="text-[12px] text-slate-500">{x.label}</div>
                <div className={`font-heading text-xl font-bold ${x.n ? x.cls : 'text-slate-900'}`}>{fmtN(x.n)}</div>
              </button>
            );
          })}
        </div>
      )}
      {s && s.extTotal > s.extChecked && (
        <Note>
          {fmtN(s.extChecked)} of {fmtN(s.extTotal)} links to other websites were checked, the ones used on most pages first. Change the limit in Settings.
        </Note>
      )}
      <div className={`${card} overflow-hidden`}>
        <div className="p-3 sm:p-4 flex flex-wrap items-center gap-2 border-b border-slate-100">
          <div className="relative flex-1 basis-52 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={inputCls + ' pl-8'} placeholder="Search address or link text" value={q} onChange={e => setQ(e.target.value)} aria-label="Search links" />
          </div>
          <select className={selectCls} value={query.type || ''} onChange={e => set({ type: e.target.value as AuditLinksQuery['type'], host: '' })} aria-label="Kind of link">
            <option value="">Internal and external</option>
            <option value="internal">Internal</option>
            <option value="external">To other websites</option>
          </select>
          <select className={selectCls} value={query.state || ''} onChange={e => set({ state: e.target.value as AuditLinksQuery['state'] })} aria-label="Result">
            <option value="">Any result</option>
            {(Object.keys(STATES) as AuditLinkState[]).map(k => (
              <option key={k} value={k}>
                {STATES[k].label}
              </option>
            ))}
            <option value="nofollow">Nofollow</option>
            <option value="empty">Without link text</option>
            <option value="image">Image links</option>
          </select>
          <select className={selectCls} value={query.pos || ''} onChange={e => set({ pos: e.target.value })} aria-label="Position">
            <option value="">Any position</option>
            {LINK_POS.map((p, i) => (
              <option key={p} value={i}>
                {p}
              </option>
            ))}
          </select>
          {data.domains.length > 0 && query.type === 'external' && (
            <select className={selectCls + ' max-w-[190px]'} value={query.host || ''} onChange={e => set({ host: e.target.value })} aria-label="Website linked to">
              <option value="">All websites</option>
              {data.domains.map(d => (
                <option key={d.host} value={d.host}>
                  {d.host} ({fmtN(d.pages)} pages)
                </option>
              ))}
            </select>
          )}
          {filtered && (
            <button type="button" className={btnGhost} onClick={() => (setQ(''), set({ type: '', state: '', pos: '', host: '', q: '' }))}>
              <X className="w-3.5 h-3.5" /> Clear
            </button>
          )}
        </div>
        {error && <div className="p-3"><Note tone="error">{error}</Note></div>}
        <div className="overflow-x-auto">
          <table className={`w-full text-xs ${loading ? 'opacity-60' : ''}`}>
            <thead className="bg-slate-50/80 border-b border-slate-200">
              <tr>
                <SortTh k="url" label="Link to" {...sortProps} className="min-w-[240px]" />
                <SortTh k="text" label="Link text" {...sortProps} className="min-w-[140px]" />
                <th className={thCls}>Position</th>
                <SortTh k="status" label="Result" {...sortProps} />
                <SortTh k="pages" label="On pages" {...sortProps} className="text-right" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-slate-500">
                    No links match these filters.
                  </td>
                </tr>
              )}
              {data.rows.map(r => {
                const key = [r.url, r.text, r.pos, r.nofollow, r.image].join('|');
                const on = open === key;
                return (
                  <React.Fragment key={key}>
                    <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpen(on ? null : key)}>
                      <td className={tdCls + ' max-w-[420px]'}>
                        <span className="flex items-start gap-1.5">
                          <span className="font-mono text-slate-800 break-all">{r.internal ? shortUrl(r.url, home) : r.url}</span>
                          <a href={/^https?:/i.test(r.url) ? r.url : undefined} target="_blank" rel="noopener noreferrer nofollow" onClick={e => e.stopPropagation()} className="text-slate-400 hover:text-slate-700 shrink-0 mt-0.5" aria-label="Open the link in a new tab">
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </span>
                      </td>
                      <td className={tdCls + ' max-w-[260px]'}>
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          {r.text ? <span className="break-words">{r.text}</span> : <span className="text-amber-700">no text</span>}
                          {r.image && <Badge className="bg-slate-50 text-slate-600 border-slate-200" title="The link is an image; its alt text is used">image</Badge>}
                          {r.nofollow && <Badge className="bg-slate-50 text-slate-600 border-slate-200">nofollow</Badge>}
                        </span>
                      </td>
                      <td className={tdCls + ' whitespace-nowrap'}>{LINK_POS[r.pos]}</td>
                      <td className={tdCls}>
                        <LinkStateBadge state={r.state} status={r.state === 'ok' ? null : r.status} />
                      </td>
                      <td className={tdCls + ' text-right tabular-nums'}>
                        <button type="button" aria-expanded={on} className="inline-flex items-center gap-1 text-[#101ec5] font-semibold hover:underline" onClick={e => (e.stopPropagation(), setOpen(on ? null : key))}>
                          {fmtN(r.pages)} {on ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                    </tr>
                    {on && (
                      <tr>
                        <td colSpan={5} className="bg-slate-50/70 px-4 py-3">
                          <Sources siteId={siteId} run={run} row={r} home={home} onOpenPage={onOpenPage} />
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pager offset={query.offset || 0} limit={LIMIT} total={data.total} onChange={o => (setOpen(null), setQuery(x => ({ ...x, offset: o })))} />
        {data.total <= LIMIT && <div className="px-3 py-2 border-t border-slate-100 text-[12px] text-slate-500">{fmtN(data.total)} different links</div>}
      </div>
      {s?.cut && <Note>This website has very many different links. The list holds the first 60,000.</Note>}
    </div>
  );
};

/** Pages that hold the link; asks the server for the full list when there are more than the stored samples. */
const Sources: React.FC<{ siteId: string; run?: string; row: AuditLinkRow; home?: string; onOpenPage: (id: number) => void }> = ({ siteId, run, row, home, onOpenPage }) => {
  const [rows, setRows] = useState(row.from);
  const [loading, setLoading] = useState(row.pages > row.from.length);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (row.pages <= row.from.length) return;
    let off = false;
    auditApi
      .linkSources(siteId, { url: row.url, text: row.text, pos: row.pos, type: row.internal ? 'internal' : 'external', run })
      .then(r => !off && r.rows.length && setRows(r.rows))
      .catch(e => !off && setError(errorMessage(e, 'Could not load all pages.')))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [siteId, run, row]);
  return (
    <div>
      <div className="text-[12px] text-slate-500 mb-1.5 flex items-center gap-1.5">
        {row.pages === 1 ? 'This link is on:' : `This link is on ${fmtN(row.pages)} pages${rows.length < row.pages && !loading ? `, showing ${fmtN(rows.length)}` : ''}:`} {loading && <Loader2 className="w-3 h-3 animate-spin" />}
      </div>
      {error && <Note tone="error">{error}</Note>}
      <ul className="max-h-56 overflow-y-auto columns-1 md:columns-2 gap-6">
        {rows.map(p => (
          <li key={p.id} className="py-0.5 break-inside-avoid">
            <button type="button" className="font-mono text-[12px] text-[#101ec5] hover:underline break-all text-left" onClick={() => onOpenPage(p.id)}>
              {shortUrl(p.url, home)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
};
