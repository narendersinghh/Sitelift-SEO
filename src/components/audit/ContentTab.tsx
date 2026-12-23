import React, { useEffect, useMemo, useState } from 'react';
import { Activity, CheckCircle2, Download, Loader2, MinusCircle, Quote, Search, ShieldCheck, TextSearch } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditContentResponse } from '../../types/audit';
import { JsNotice } from './JsNotice';
import { Badge, Empty, ExtLink, Note, Section, btnGhost, card, fmtN, inputCls, plural, shortUrl, tdCls, thCls } from './ui';

/** What the pages say: common phrases, trust checklist, tracking tags and extracted data. */
export const ContentTab: React.FC<{
  siteId: string;
  run?: string;
  version: number;
  home?: string;
  canRun: boolean;
  onOpenPage: (id: number) => void;
  onOpenSettings: () => void;
  onOpenIssue: (id: string) => void;
}> = ({ siteId, run, version, home, canRun, onOpenPage, onOpenSettings, onOpenIssue }) => {
  const [data, setData] = useState<AuditContentResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState('2');
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState('');

  useEffect(() => {
    let off = false;
    setError(null);
    setData(null);
    auditApi
      .content(siteId, run)
      .then(r => !off && setData(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load the content insights.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version]);

  const phrases = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.phrases?.n[n] || []).filter(p => !needle || p[0].includes(needle));
  }, [data, n, q]);

  const download = async (t: string) => {
    setBusy(t);
    try {
      await auditApi.download(siteId, t, { run });
    } catch (e) {
      setError(errorMessage(e, 'Export failed.'));
    } finally {
      setBusy('');
    }
  };
  const csvBtn = (t: string) => (
    <button type="button" className={btnGhost} onClick={() => download(t)} disabled={!!busy}>
      {busy === t ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} CSV
    </button>
  );

  if (error && !data) return <Note tone="error">{error}</Note>;
  if (!data)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading content insights…
      </div>
    );
  if (!data.ready)
    return (
      <Empty icon={TextSearch} title="No content insights for this audit">
        <p>Phrases, trust signals and tracking tags are collected from this version of the app on. Run a new audit to see them.</p>
      </Empty>
    );

  const okCount = data.trust.filter(t => t.ok).length;
  const shown = all ? phrases : phrases.slice(0, 25);
  return (
    <div className="space-y-5">
      {error && <Note tone="error">{error}</Note>}
      {data.js && <JsNotice js={data.js} home={home} />}

      <Section
        icon={Quote}
        title="Most used phrases"
        subtitle={data.phrases ? `What ${plural(data.phrases.pages, 'page')} talk about, without menus, footers and filler words. A topic you want to rank for should also appear in titles, H1s and link texts.` : undefined}
        right={data.phrases ? csvBtn('phrases') : undefined}
        bodyClassName="p-0"
      >
        {!data.phrases || !Object.keys(data.phrases.n).some(k => data.phrases!.n[k].length) ? (
          <p className="p-5 text-xs text-slate-500">Not enough text was found to count phrases.</p>
        ) : (
          <>
            <div className="p-3 sm:p-4 flex flex-wrap items-center gap-2 border-b border-slate-100">
              <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden" role="group" aria-label="Phrase length">
                {['1', '2', '3', '4'].map(k => (
                  <button key={k} type="button" aria-pressed={n === k} onClick={() => (setN(k), setAll(false))} className={`px-3 py-1.5 text-xs font-semibold ${n === k ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}>
                    {k} {k === '1' ? 'word' : 'words'}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 basis-44 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input className={inputCls + ' pl-8'} placeholder="Find a phrase" value={q} onChange={e => setQ(e.target.value)} aria-label="Find a phrase" />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 border-b border-slate-200">
                  <tr>
                    <th className={thCls + ' min-w-[180px]'}>Phrase</th>
                    {['Uses', 'Pages', 'In titles', 'In H1s', 'In link texts'].map(h => (
                      <th key={h} className={thCls + ' text-right'}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={6} className="p-6 text-center text-slate-500">
                        No phrase of this length is used more than once.
                      </td>
                    </tr>
                  )}
                  {shown.map(p => (
                    <tr key={p[0]}>
                      <td className={tdCls + ' font-semibold text-slate-800'}>{p[0]}</td>
                      {p.slice(1).map((v, i) => (
                        <td key={i} className={tdCls + ` text-right tabular-nums ${v ? '' : 'text-slate-400'}`}>
                          {fmtN(v as number)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {phrases.length > 25 && (
              <button type="button" className="w-full py-2.5 text-xs font-semibold text-[#101ec5] hover:bg-slate-50 border-t border-slate-100" onClick={() => setAll(a => !a)}>
                {all ? 'Show fewer' : `Show all ${fmtN(phrases.length)}`}
              </button>
            )}
          </>
        )}
      </Section>

      <div className="grid lg:grid-cols-2 gap-5">
        <Section icon={ShieldCheck} title="Trust checklist" subtitle="Signals visitors and Google's quality raters look for. Facts only, not part of the score." badge={<Badge className="bg-slate-50 text-slate-600 border-slate-200">{okCount} of {data.trust.length}</Badge>} bodyClassName="p-0">
          <ul className="divide-y divide-slate-100">
            {data.trust.map(t => (
              <li key={t.id} className="px-4 sm:px-5 py-2.5 flex items-start gap-2.5 text-xs">
                {t.ok ? <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-label="Found" /> : <MinusCircle className="w-4 h-4 text-amber-600 shrink-0" aria-label="Not found" />}
                <div className="min-w-0">
                  <div className="font-semibold text-slate-800">{t.label}</div>
                  <div className="text-slate-500 break-words">{t.url ? <ExtLink href={t.url}>{shortUrl(t.url, home)}</ExtLink> : t.detail}</div>
                  {!t.ok && <div className="text-slate-600 mt-0.5">{t.tip}</div>}
                </div>
              </li>
            ))}
          </ul>
        </Section>

        <Section icon={Activity} title="Tracking and marketing tags" subtitle="Found in the HTML of the pages. Tags loaded through Google Tag Manager are not visible here." bodyClassName="p-0">
          {data.trackers.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">No analytics or marketing tag was found in the HTML.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {data.trackers.map(t => (
                <li key={t.name} className="px-4 sm:px-5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <span className="font-semibold text-slate-800 break-all">{t.name}</span>
                  <span className="text-slate-500 whitespace-nowrap">{plural(t.pages, 'page')}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="px-4 sm:px-5 py-2.5 border-t border-slate-100 text-[12px]">
            <button type="button" className="text-[#101ec5] font-semibold hover:underline" onClick={() => onOpenIssue('tracking_missing')}>
              Pages without the main tag
            </button>
          </div>
        </Section>
      </div>

      <Section icon={TextSearch} title="Extracted data" subtitle="Prices, authors, dates or anything else read from every page with your own rules." right={data.extract && data.extract.total > 0 ? csvBtn('extracted') : undefined} bodyClassName="p-0">
        {!data.extract ? (
          <div className="p-5 text-xs text-slate-500 space-y-2">
            <p>No rules were set for this audit.</p>
            {canRun && (
              <button type="button" className={btnGhost} onClick={onOpenSettings}>
                Set up data to extract
              </button>
            )}
          </div>
        ) : data.extract.total === 0 ? (
          <p className="p-5 text-xs text-slate-500">The rules did not find anything on the crawled pages.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50/80 border-b border-slate-200">
                <tr>
                  <th className={thCls + ' min-w-[200px]'}>Page</th>
                  {data.extract.rules.map((r, i) => (
                    <th key={i} className={thCls} title={r.sel}>
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.extract.rows.map(([id, url, vals]) => (
                  <tr key={id}>
                    <td className={tdCls}>
                      <button type="button" className="font-mono text-[#101ec5] hover:underline text-left break-all" onClick={() => onOpenPage(id)}>
                        {shortUrl(url, home)}
                      </button>
                    </td>
                    {vals.map((v, i) => (
                      <td key={i} className={tdCls + ' max-w-[280px] break-words'}>
                        {v.length ? v.join(' | ') : <span className="text-slate-400">none</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {data.extract.total > data.extract.rows.length && <p className="px-4 py-2 text-[12px] text-slate-500 border-t border-slate-100">Showing {fmtN(data.extract.rows.length)} of {fmtN(data.extract.total)} pages. The CSV has all of them.</p>}
          </div>
        )}
      </Section>
    </div>
  );
};
