import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Link2, Loader2, ScanSearch, Search } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditIndexingResponse, AuditIndexingRow } from '../../types/audit';
import { Badge, Empty, NA, Note, Section, SortTh, Stat, card, fmtDate, fmtN, inputCls, selectCls, shortUrl, tdCls, thCls } from './ui';

type Filter = '' | 'indexed' | 'not_indexed' | 'canonical' | 'rich' | 'error';
type SortKey = 'url' | 'verdict' | 'coverage' | 'crawl' | 'why';

const canonMismatch = (r: AuditIndexingRow) => !!r.googleCanonical && r.googleCanonical !== (r.userCanonical || r.url);

export const IndexingTab: React.FC<{ siteId: string; run?: string; version: number; gscConnected: boolean; home?: string; external?: boolean }> = ({ siteId, run, version, gscConnected, home, external }) => {
  const [d, setD] = useState<AuditIndexingResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('');
  const [sort, setSort] = useState<SortKey>('verdict');
  const [dir, setDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    let off = false;
    setError(null);
    auditApi
      .indexing(siteId, run)
      .then(r => !off && setD(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load indexing data.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version]);

  const rows = useMemo(() => {
    if (!d) return [];
    const needle = q.trim().toLowerCase();
    const list = d.rows.filter(r => {
      if (needle && !(r.url + ' ' + (r.coverageState || '') + ' ' + (r.why || '')).toLowerCase().includes(needle)) return false;
      if (filter === 'indexed') return !r.error && r.verdict === 'PASS';
      if (filter === 'not_indexed') return !r.error && r.verdict !== 'PASS';
      if (filter === 'canonical') return !r.error && canonMismatch(r);
      if (filter === 'rich') return !r.error && r.rich?.verdict === 'FAIL';
      if (filter === 'error') return !!r.error;
      return true;
    });
    const key = (r: AuditIndexingRow): string | number =>
      sort === 'url'
        ? r.url
        : sort === 'verdict'
          ? r.error ? 3 : r.verdict === 'PASS' ? 2 : r.verdict === 'NEUTRAL' ? 1 : 0
          : sort === 'coverage'
            ? r.coverageState || 'zzz'
            : sort === 'crawl'
              ? r.lastCrawlTime || ''
              : r.why || '';
    return list.sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'asc' ? 1 : -1) || a.url.localeCompare(b.url);
    });
  }, [d, q, filter, sort, dir]);

  const onSort = (k: SortKey) => {
    if (k === sort) setDir(dir === 'asc' ? 'desc' : 'asc');
    else {
      setSort(k);
      setDir(k === 'crawl' ? 'desc' : 'asc');
    }
  };

  if (error) return <Note tone="error">{error}</Note>;
  if (!d)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading indexing data…
      </div>
    );

  const s = d.summary;
  if (!d.rows.length && (external || d.external || s?.skipped === 'external')) {
    return (
      <Empty icon={ScanSearch} title="Indexing data is only available for your own websites">
        <p>
          Google reports whether pages are indexed, which canonical it chose and when Googlebot last crawled them (URL Inspection) only to the verified owner of the website in Search
          Console. That is not possible for a website you are researching, so this audit skips it.
        </p>
        <p>
          What the audit still shows: which pages are indexable (status, noindex, canonical, robots.txt) on the Pages and Issues tabs. If this website becomes a client, add it as a project
          and connect Search Console to see Google's own view.
        </p>
      </Empty>
    );
  }
  if (!d.rows.length) {
    const notConnected = !s || s.skipped === 'not_connected';
    return (
      <Empty icon={ScanSearch} title={notConnected && !gscConnected ? 'Search Console is not connected' : 'No URL Inspection data in this audit'}>
        {notConnected ? (
          gscConnected || d.connectedNow ? (
            <p>Search Console is connected now. The next audit checks up to the inspection sample size of pages with the URL Inspection API.</p>
          ) : (
            <>
              <p>
                Connect Search Console for this project (API Connection) to see whether Google has indexed your pages, which canonical Google chose, when Googlebot last crawled each page
                and whether rich results are valid.
              </p>
              <p>The audit inspects a prioritised sample: top landing pages, sitemap URLs without impressions, canonicalised and duplicate pages. Google allows 2,000 inspections a day.</p>
            </>
          )
        ) : s?.skipped === 'off' ? (
          <p>The inspection sample is set to 0 in Settings.</p>
        ) : s?.skipped === 'stopped' ? (
          <p>The audit was stopped early, so URL Inspection did not run. Run it again to check indexing.</p>
        ) : (
          <p>{s?.error || 'No URLs were inspected. The audit may have been stopped early.'}</p>
        )}
      </Empty>
    );
  }

  return (
    <div className="space-y-5">
      {s?.error && <Note tone="warn">{s.error}</Note>}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <Stat label="Inspected" value={fmtN(s?.inspected ?? 0)} />
        <Stat label="Indexed" value={fmtN(s?.indexed ?? 0)} tone="text-emerald-700" />
        <Stat label="Not indexed" value={fmtN(s?.notIndexed ?? 0)} tone={s?.notIndexed ? 'text-rose-700' : 'text-slate-900'} />
        <Stat label="Other canonical" value={fmtN(s?.canonicalMismatch ?? 0)} title="Google chose a different canonical than the page declares" />
        <Stat label="Rich result errors" value={fmtN(s?.richIssues ?? 0)} />
        <Stat label="Failed" value={fmtN(s?.errors ?? 0)} />
      </div>

      {s?.coverage && s.coverage.length > 0 && (
        <Section icon={ScanSearch} title="Coverage states" subtitle="As reported by Google for the inspected pages.">
          <ul className="space-y-1.5">
            {s.coverage.map(c => {
              const pct = s.inspected ? (c.count / s.inspected) * 100 : 0;
              return (
                <li key={c.state} className="text-xs">
                  <div className="flex items-center gap-2">
                    <span className="text-slate-800 min-w-0 truncate">{c.state}</span>
                    <span className="text-slate-500 whitespace-nowrap shrink-0">{fmtN(c.count)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-0.5">
                    <div className={`h-full ${/indexed/i.test(c.state) && !/not indexed/i.test(c.state) ? 'bg-emerald-500' : 'bg-amber-500'}`} style={{ width: pct + '%' }} />
                  </div>
                </li>
              );
            })}
          </ul>
        </Section>
      )}

      <div className={`${card} overflow-hidden`}>
        <div className="p-3 sm:p-4 border-b border-slate-100 flex flex-wrap items-center gap-2">
          <div className="relative flex-1 basis-56 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input className={inputCls + ' pl-8'} placeholder="Search URL or state" value={q} onChange={e => setQ(e.target.value)} aria-label="Search inspected URLs" />
          </div>
          <select className={selectCls} value={filter} onChange={e => setFilter(e.target.value as Filter)} aria-label="Filter">
            <option value="">All inspected</option>
            <option value="indexed">Indexed</option>
            <option value="not_indexed">Not indexed</option>
            <option value="canonical">Google chose another canonical</option>
            <option value="rich">Rich result errors</option>
            <option value="error">Inspection failed</option>
          </select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/80 border-b border-slate-200">
              <tr>
                <SortTh k="url" label="URL" sort={sort} dir={dir} onSort={onSort} className="min-w-[240px]" />
                <SortTh k="verdict" label="Google" sort={sort} dir={dir} onSort={onSort} />
                <SortTh k="coverage" label="Coverage" sort={sort} dir={dir} onSort={onSort} />
                <th className={thCls + " min-w-[200px]"}>Canonical</th>
                <SortTh k="crawl" label="Last crawl" sort={sort} dir={dir} onSort={onSort} />
                <th className={thCls}>Rich results</th>
                <SortTh k="why" label="Why checked" sort={sort} dir={dir} onSort={onSort} />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-500">
                    No URLs match.
                  </td>
                </tr>
              )}
              {rows.map(r => (
                <tr key={r.url}>
                  <td className={tdCls + ' max-w-[360px]'}>
                    <div className="flex items-start gap-1.5">
                      <span className="font-mono break-all">{shortUrl(r.url, home)}</span>
                      {r.link && (
                        <a href={r.link} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-slate-700 shrink-0 mt-0.5" aria-label="Open in Search Console" title="Open in Search Console">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </td>
                  <td className={tdCls}>
                    {r.error ? (
                      <Badge className="bg-slate-100 text-slate-600 border-slate-200" title={r.error}>
                        Failed
                      </Badge>
                    ) : (
                      <Badge
                        className={
                          r.verdict === 'PASS'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : r.verdict === 'NEUTRAL'
                              ? 'bg-amber-50 text-amber-900 border-amber-200'
                              : 'bg-rose-50 text-rose-800 border-rose-200'
                        }
                      >
                        {r.verdict === 'PASS' ? 'Indexed' : 'Not indexed'}
                      </Badge>
                    )}
                  </td>
                  <td className={tdCls + ' text-slate-700'}>{r.error ? <span className="text-rose-700">{r.error}</span> : r.coverageState || NA}</td>
                  <td className={tdCls + ' max-w-[260px]'}>
                    {r.error ? (
                      NA
                    ) : canonMismatch(r) ? (
                      <div className="space-y-0.5">
                        <div className="flex items-start gap-1 text-rose-700">
                          <Link2 className="w-3 h-3 shrink-0 mt-0.5" />
                          <span className="font-mono break-all">Google: {shortUrl(r.googleCanonical as string, home)}</span>
                        </div>
                        <div className="font-mono break-all text-slate-500">Yours: {r.userCanonical ? shortUrl(r.userCanonical, home) : 'none'}</div>
                      </div>
                    ) : r.googleCanonical ? (
                      <span className="text-emerald-700">Same</span>
                    ) : (
                      <span className="text-slate-400">{NA}</span>
                    )}
                  </td>
                  <td className={tdCls + ' whitespace-nowrap'}>
                    {r.lastCrawlTime ? fmtDate(r.lastCrawlTime, false) : NA}
                    {r.crawledAs && <div className="text-[10px] text-slate-500">{r.crawledAs === 'MOBILE' ? 'smartphone' : r.crawledAs.toLowerCase()}</div>}
                  </td>
                  <td className={tdCls}>
                    {r.rich ? (
                      <div>
                        <Badge className={r.rich.verdict === 'PASS' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : r.rich.verdict === 'FAIL' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-900 border-amber-200'}>
                          {r.rich.verdict === 'PASS' ? 'Valid' : r.rich.verdict === 'FAIL' ? 'Errors' : 'Warnings'}
                        </Badge>
                        <div className="text-[10px] text-slate-500 mt-0.5">{r.rich.items.map(i => i.type).join(', ')}</div>
                        {r.rich.items.some(i => i.issues.length) && (
                          <div className="text-[10px] text-rose-700 mt-0.5">
                            {r.rich.items
                              .flatMap(i => i.issues.map(x => x.message))
                              .slice(0, 3)
                              .join('; ')}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">none</span>
                    )}
                  </td>
                  <td className={tdCls + ' text-slate-500'}>{r.why || NA}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-[10px] text-slate-400">
        URL Inspection shows Google's indexed version, not a live test. Google allows 2,000 inspections per property per day; the sample size is set in Settings.
      </p>
    </div>
  );
};
