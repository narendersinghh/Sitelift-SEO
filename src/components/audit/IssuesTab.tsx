import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, ChevronDown, ChevronRight, Copy, Download, ExternalLink, EyeOff, Loader2, Search, Table2 } from 'lucide-react';
import Modal from '../ui/Modal';
import { DropdownMenu } from '../reports/reportUi';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import { AUDIT_CATEGORY_LABELS } from '../../services/auditReport';
import type { AuditCategoryId, AuditIssueDetailResponse, AuditHiddenRule, AuditIssueItem, AuditIssuesResponse, AuditSeverity, AuditStatus } from '../../types/audit';
import { Badge, ChangeBadge, Empty, ExtLink, Note, Pager, Section, SevBadge, WhyFix, btnGhost, card, fmtN, inputCls, plural, selectCls, sevDot, shortUrl } from './ui';

const SEV_ORDER: Record<AuditSeverity, number> = { error: 0, warning: 1, notice: 2 };
type SevFilter = '' | AuditSeverity | 'info';
type ChangeFilter = '' | 'new' | 'persisting' | 'changed';
type Group = 'category' | 'severity' | 'none';

export const IssuesTab: React.FC<{
  siteId: string;
  run?: string;
  version: number;
  home?: string;
  openIssue: { id: string; nonce: number } | null;
  onOpenPage: (id: number) => void;
  onShowPages: (issueId: string) => void;
  /** The user may hide issues. */
  canHide: boolean;
  onStatus: (s: AuditStatus) => void;
}> = ({ siteId, run, version, home, openIssue, onOpenPage, onShowPages, canHide, onStatus }) => {
  const [undo, setUndo] = useState<{ rules: AuditHiddenRule[]; text: string } | null>(null);
  const [hiding, setHiding] = useState(false);
  /** The rules as last saved: the server takes the whole list, and `data` is only read again after a save. */
  const rules = useRef<AuditHiddenRule[]>([]);
  const [data, setData] = useState<AuditIssuesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [sev, setSev] = useState<SevFilter>('');
  const [cat, setCat] = useState<'' | AuditCategoryId>('');
  const [change, setChange] = useState<ChangeFilter>('');
  const [group, setGroup] = useState<Group>('category');
  const [open, setOpen] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setError(null);
    auditApi
      .issues(siteId, run)
      .then(r => {
        if (off) return;
        rules.current = r.hidden || [];
        setData(r);
      })
      .catch(e => !off && setError(errorMessage(e, 'Could not load the issues.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version]);

  useEffect(() => {
    if (openIssue) setOpen(openIssue.id);
  }, [openIssue]);

  const hasPrev = !!data?.prevFinishedAt;
  const items = useMemo(() => {
    if (!data) return [];
    const needle = q.trim().toLowerCase();
    return data.items.filter(i => {
      if (needle && !(i.title + ' ' + i.why + ' ' + i.id).toLowerCase().includes(needle)) return false;
      if (sev === 'info' ? !i.info : sev && (i.info || i.sev !== sev)) return false;
      if (cat && i.cat !== cat) return false;
      if (change === 'new' && !(i.status === 'new' || i.newCount > 0)) return false;
      if (change === 'persisting' && i.status !== 'persisting') return false;
      if (change === 'changed' && !(i.newCount > 0 || i.fixedCount > 0)) return false;
      return true;
    });
  }, [data, q, sev, cat, change]);

  const groups = useMemo(() => {
    const sorted = items.slice().sort((a, b) => Number(a.info) - Number(b.info) || SEV_ORDER[a.sev] - SEV_ORDER[b.sev] || b.count - a.count || a.title.localeCompare(b.title));
    if (group === 'none') return [{ key: 'all', label: '', items: sorted }];
    const out: { key: string; label: string; items: AuditIssueItem[] }[] = [];
    const keyOf = (i: AuditIssueItem) => (group === 'category' ? i.cat : i.info ? 'info' : i.sev);
    const labelOf = (k: string) =>
      group === 'category' ? AUDIT_CATEGORY_LABELS[k as AuditCategoryId] || k : k === 'info' ? 'Information only' : k === 'error' ? 'Errors' : k === 'warning' ? 'Warnings' : 'Notices';
    const order = group === 'category' ? (Object.keys(AUDIT_CATEGORY_LABELS) as string[]) : ['error', 'warning', 'notice', 'info'];
    order.forEach(k => {
      const list = sorted.filter(i => keyOf(i) === k);
      if (list.length) out.push({ key: k, label: labelOf(k), items: list });
    });
    return out;
  }, [items, group]);

  const saveHidden = async (next: AuditHiddenRule[], text: string | null) => {
    if (hiding) return;
    const before = rules.current;
    setHiding(true);
    setExportError(null);
    try {
      const s = await auditApi.saveHidden(siteId, next);
      rules.current = next;
      onStatus(s);
      setUndo(text ? { rules: before, text } : null);
    } catch (e) {
      setExportError(errorMessage(e, 'Could not hide this.'));
    } finally {
      setHiding(false);
    }
  };
  const hide = (issue: AuditIssueItem, url: string) => {
    if (rules.current.some(r => r.issue === issue.id && r.url === url)) return;
    if (!url || issue.count <= 1) setOpen(null);
    saveHidden([...rules.current, { issue: issue.id, url }], url ? `"${issue.title}" is hidden for ${shortUrl(url, home)}.` : `"${issue.title}" is hidden on this website.`);
  };

  const exportAll = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await auditApi.download(siteId, 'issues', { run });
    } catch (e) {
      setExportError(errorMessage(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  if (error) return <Note tone="error">{error}</Note>;
  if (!data)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading issues…
      </div>
    );

  const openItem = open ? data.items.find(i => i.id === open) || null : null;

  return (
    <div className="space-y-5">
      <div className={`${card} p-3 sm:p-4 flex flex-wrap items-center gap-2`}>
        <div className="relative flex-1 basis-56 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input className={inputCls + ' pl-8'} placeholder="Search issues" value={q} onChange={e => setQ(e.target.value)} aria-label="Search issues" />
        </div>
        <select className={selectCls} value={sev} onChange={e => setSev(e.target.value as SevFilter)} aria-label="Severity">
          <option value="">All severities</option>
          <option value="error">Errors</option>
          <option value="warning">Warnings</option>
          <option value="notice">Notices</option>
          <option value="info">Information only</option>
        </select>
        <select className={selectCls} value={cat} onChange={e => setCat(e.target.value as AuditCategoryId | '')} aria-label="Category">
          <option value="">All categories</option>
          {(data.categories.length ? data.categories : (Object.keys(AUDIT_CATEGORY_LABELS) as AuditCategoryId[]).map(id => ({ id, label: AUDIT_CATEGORY_LABELS[id] }))).map(c => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        {hasPrev && (
          <select className={selectCls} value={change} onChange={e => setChange(e.target.value as ChangeFilter)} aria-label="Change since previous audit">
            <option value="">New and persisting</option>
            <option value="new">New issues or new URLs</option>
            <option value="persisting">Persisting issues</option>
            <option value="changed">Changed since previous</option>
          </select>
        )}
        <select className={selectCls} value={group} onChange={e => setGroup(e.target.value as Group)} aria-label="Group by">
          <option value="category">Group by category</option>
          <option value="severity">Group by severity</option>
          <option value="none">No grouping</option>
        </select>
        <button type="button" className={btnGhost} onClick={exportAll} disabled={exporting}>
          {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
          CSV
        </button>
      </div>
      {exportError && <Note tone="error">{exportError}</Note>}
      {undo && (
        <Note tone="ok">
          {undo.text} {data.canRebuild === false ? 'It applies to the newest audits and all coming ones, not to this older one. ' : ''}
          <button type="button" className="underline font-semibold" disabled={hiding} onClick={() => saveHidden(undo.rules, null)}>
            Undo
          </button>
        </Note>
      )}
      {!undo && !!data.hiddenCount && <p className="text-[12px] text-slate-500">{fmtN(data.hiddenCount)} hidden by your rules (Settings, Hidden issues).</p>}

      {data.items.length === 0 ? (
        <Empty icon={CheckCircle2} title="No issues found">
          <p>The crawl did not find any problem. Run the audit again after big changes to the website.</p>
        </Empty>
      ) : items.length === 0 ? (
        <Note>No issues match these filters.</Note>
      ) : (
        groups.map(g => (
          <section key={g.key} className={`${card} overflow-hidden`}>
            {g.label && (
              <div className="px-4 sm:px-5 py-2.5 border-b border-slate-100 bg-slate-50/60 flex items-center gap-2">
                <h3 className="font-heading text-xs font-bold text-slate-800 uppercase tracking-wide">{g.label}</h3>
                <span className="text-[12px] text-slate-500">{g.items.length}</span>
              </div>
            )}
            <ul className="divide-y divide-slate-100">
              {g.items.map(i => (
                <li key={i.id}>
                  <button type="button" onClick={() => setOpen(i.id)} className="w-full text-left px-4 sm:px-5 py-2.5 hover:bg-slate-50 flex items-start gap-3 group">
                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${i.info ? 'bg-slate-300' : sevDot(i.sev)}`} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-xs font-semibold text-slate-800">{i.title}</span>
                        <SevBadge sev={i.sev} info={i.info} />
                        <Badge className="bg-slate-100 text-slate-700 border-slate-200" title={i.site ? 'Site-wide finding' : 'Affected URLs'}>
                          {i.site ? 'site-wide' : plural(i.count, 'URL')}
                        </Badge>
                        {hasPrev && i.status === 'new' && <ChangeBadge status="new" />}
                        {hasPrev && i.status === 'persisting' && (i.newCount > 0 || i.fixedCount > 0) && (
                          <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                            {i.newCount > 0 && <span className="text-rose-700">+{fmtN(i.newCount)} new</span>}
                            {i.newCount > 0 && i.fixedCount > 0 && ', '}
                            {i.fixedCount > 0 && <span className="text-emerald-700">{fmtN(i.fixedCount)} fixed</span>}
                          </span>
                        )}
                      </span>
                      {i.samples && i.samples.length > 0 && (
                        <span className="block text-[12px] text-slate-500 truncate mt-0.5 font-mono">
                          {i.samples
                            .slice(0, 2)
                            .map(s => shortUrl(s[1], home))
                            .join('   ')}
                        </span>
                      )}
                    </span>
                    <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-slate-500 shrink-0 mt-0.5" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}

      {data.fixed.length > 0 && (
        <Section icon={CheckCircle2} title="Fixed since the previous audit" badge={<ChangeBadge status="fixed" />}>
          <ul className="divide-y divide-slate-100 -my-2">
            {data.fixed.map(f => (
              <li key={f.id} className="py-2 flex flex-wrap items-center gap-2 text-xs">
                <span className={`w-2 h-2 rounded-full ${sevDot(f.sev)}`} />
                <span className="text-slate-800">{f.title}</span>
                <span className="text-slate-500">was on {fmtN(f.prevCount)} URLs</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {openItem && (
        <IssueDrawer
          siteId={siteId}
          run={run}
          item={openItem}
          hasPrev={hasPrev}
          home={home}
          onClose={() => setOpen(null)}
          onOpenPage={onOpenPage}
          onShowPages={() => onShowPages(openItem.id)}
          onHide={canHide ? url => hide(openItem, url) : undefined}
          hiding={hiding}
          version={version}
        />
      )}
    </div>
  );
};

const LIMIT = 50;
const COPY_MAX = 20000;

const IssueDrawer: React.FC<{
  siteId: string;
  run?: string;
  item: AuditIssueItem;
  hasPrev: boolean;
  home?: string;
  onClose: () => void;
  onOpenPage: (id: number) => void;
  onShowPages: () => void;
  onHide?: (url: string) => void;
  /** A hide is being saved: no second one until it is done. */
  hiding: boolean;
  version: number;
}> = ({ siteId, run, item, hasPrev, home, onClose, onOpenPage, onShowPages, onHide, hiding, version }) => {
  const [copied, setCopied] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [data, setData] = useState<AuditIssueDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      setQuery(q);
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(timer.current);
  }, [q]);

  useEffect(() => {
    let off = false;
    setLoading(true);
    setError(null);
    auditApi
      .issue(siteId, item.id, { q: query, offset, limit: LIMIT, run })
      .then(r => !off && setData(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load the affected URLs.')))
      .finally(() => !off && setLoading(false));
    return () => {
      off = true;
    };
  }, [siteId, item.id, query, offset, run, version]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      await auditApi.download(siteId, 'issues', { issue: item.id, run });
    } catch (e) {
      setError(errorMessage(e, 'Export failed.'));
    } finally {
      setExporting(false);
    }
  };

  /** Copy the affected URLs (those that match the filter), one per line. */
  const copyUrls = async () => {
    setCopied('…');
    try {
      const urls = new Set<string>();
      for (let off = 0, total = 1; off < total && off < COPY_MAX; off += 500) {
        const r = await auditApi.issue(siteId, item.id, { q: query, offset: off, limit: 500, run });
        total = r.total;
        r.rows.forEach(x => urls.add(x.url));
      }
      await navigator.clipboard.writeText([...urls].join('\n'));
      setCopied(`Copied ${fmtN(urls.size)}`);
      window.setTimeout(() => setCopied(''), 2500);
    } catch (e) {
      setCopied('');
      setError(errorMessage(e, 'Could not copy the URLs.'));
    }
  };

  const titleId = 'audit-issue-title';
  return (
    <Modal
      onClose={onClose}
      labelledBy={titleId}
      layout="custom"
      className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-3xl sm:ml-auto sm:self-stretch sm:max-h-none"
    >
      <div className="px-4 sm:px-6 pt-5 pb-4 border-b border-slate-100 pr-12">
        <div className="flex items-center gap-2 flex-wrap">
          <SevBadge sev={item.sev} info={item.info} />
          <Badge className="bg-slate-50 text-slate-600 border-slate-200">{AUDIT_CATEGORY_LABELS[item.cat] || item.cat}</Badge>
          {hasPrev && item.status && <ChangeBadge status={item.status} />}
        </div>
        <h2 id={titleId} className="font-heading text-base font-bold text-slate-900 mt-2">
          {item.title}
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          {item.site ? 'Site-wide finding.' : `${plural(item.count, 'affected URL')}.`}
          {hasPrev && item.status === 'persisting' ? ` Previous audit: ${fmtN(item.prevCount)}.` : ''}
          {item.info ? ' Information only, not counted in the score.' : ''}
        </p>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-4">
        <WhyFix why={item.why} fix={item.fix} />
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 basis-48 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={inputCls + ' pl-8'} placeholder="Filter URLs" value={q} onChange={e => setQ(e.target.value)} aria-label="Filter affected URLs" data-autofocus />
          </div>
          {!item.site && (
            <button type="button" className={btnGhost} onClick={onShowPages} title="Open the pages table filtered to this issue">
              <Table2 className="w-3.5 h-3.5" /> Pages table
            </button>
          )}
          <button type="button" className={btnGhost} onClick={exportCsv} disabled={exporting}>
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            CSV
          </button>
          <button type="button" className={btnGhost} onClick={copyUrls} disabled={!!copied || !data?.total} title={query ? 'Copy the URLs that match the filter, one per line' : 'Copy all affected URLs, one per line'}>
            {copied === '…' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied && copied !== '…' ? copied : 'Copy URLs'}
          </button>
          {onHide && hiding && (
            <span className={btnGhost + ' opacity-50'} role="status">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Hiding
            </span>
          )}
          {onHide && !hiding && (
            <DropdownMenu
              label="Hide this issue"
              triggerClassName={btnGhost}
              trigger={
                <>
                  <EyeOff className="w-3.5 h-3.5" /> Hide <ChevronDown className="w-3.5 h-3.5" />
                </>
              }
              entries={[
                { key: 'all', label: 'On the whole website', hint: 'Leave this issue out of results and score', icon: EyeOff, onSelect: () => onHide('') },
                {
                  key: 'pattern',
                  label: 'For some pages…',
                  hint: 'By folder or pattern, for example /tag/*',
                  icon: EyeOff,
                  onSelect: () => {
                    const p = window.prompt('Hide this issue for pages matching (use * for anything):', '/tag/*');
                    if (p && p.trim()) onHide(p.trim());
                  }
                }
              ]}
            />
          )}
        </div>
        {error && <Note tone="error">{error}</Note>}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          {!data && loading ? (
            <div className="p-6 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading…
            </div>
          ) : data && data.rows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No URLs match.</div>
          ) : (
            <ul className={`divide-y divide-slate-100 ${loading ? 'opacity-60' : ''}`}>
              {data?.rows.map((r, i) => (
                <li key={r.url + i} className="px-3 py-2 text-xs">
                  <div className="flex items-start gap-2 min-w-0">
                    {r.pageId !== null ? (
                      <button type="button" className="font-mono text-[#101ec5] hover:underline text-left break-all min-w-0" onClick={() => onOpenPage(r.pageId as number)} title="Open page details">
                        {shortUrl(r.url, home)}
                      </button>
                    ) : (
                      <span className="font-mono text-slate-800 break-all min-w-0">{r.url}</span>
                    )}
                    {r.isNew === true && <ChangeBadge status="new" title="Not affected in the previous audit" />}
                    {/^https?:\/\//.test(r.url) && (
                      <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="text-slate-400 hover:text-slate-700 shrink-0 mt-0.5" aria-label="Open URL in a new tab">
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {onHide && !item.site && (
                      <button type="button" disabled={hiding} className="ml-auto text-slate-300 hover:text-slate-700 shrink-0 mt-0.5 disabled:opacity-40" onClick={() => onHide(r.url)} aria-label={`Hide this issue for ${r.url}`} title="Hide this issue for this URL">
                        <EyeOff className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {r.detail && <div className="text-slate-600 mt-0.5 break-words">{r.detail}</div>}
                </li>
              ))}
            </ul>
          )}
          {data && <Pager offset={offset} limit={LIMIT} total={data.total} onChange={setOffset} />}
        </div>
        {item.site && home && (
          <p className="text-[12px] text-slate-500">
            Checked on <ExtLink href={home} />.
          </p>
        )}
      </div>
    </Modal>
  );
};
