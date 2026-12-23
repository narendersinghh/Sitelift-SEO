import React from 'react';
import { Loader2, Square, X } from 'lucide-react';
import type { AuditRunProgress } from '../../types/audit';
import type { UseAudit } from './useAudit';
import { Note, ago, btnDanger, btnGhost, card, fmtN } from './ui';
import { Spot } from './ArtImage';

/** Progress of a running audit with "Stop and report" and "Cancel". */
export const RunProgress: React.FC<{ a: UseAudit; cur: AuditRunProgress; canRun: boolean; external: boolean }> = ({ a, cur, canRun, external }) => {
  const k = cur.counts;
  const facts: [string, string][] = [['Pages crawled', `${fmtN(k.fetched)} of max ${fmtN(k.maxPages)}`]];
  if (k.queued) facts.push(['Waiting', fmtN(k.queued)]);
  if (k.sitemapFiles > 0) facts.push(['Sitemap URLs', fmtN(k.sitemapUrls)]);
  if (k.extTotal) facts.push(['Links to other websites', `${fmtN(k.extDone)} of ${fmtN(k.extTotal)}`]);
  if (k.psiTotal > 0) facts.push(['Speed tests', `${k.psiDone} of ${k.psiTotal}`]);
  if (k.inspectDone + k.inspectLeft > 0) facts.push(['Google index checks', `${k.inspectDone} of ${k.inspectDone + k.inspectLeft}`]);
  return (
    <section className={`${card} p-5 sm:p-6 flex flex-col sm:flex-row gap-5 sm:gap-8 sm:items-center`} aria-live="polite">
      <Spot name="look" className="w-40 sm:w-52 shrink-0 mx-auto" />
      <div className="min-w-0 flex-1 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-heading text-lg font-bold text-slate-900 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-[#101ec5] shrink-0" />
              {cur.stopping ? 'Finishing with the pages found so far' : cur.phaseLabel}
            </h2>
            <p className="text-[12px] text-slate-500 mt-0.5">
              Started {ago(cur.startedAt)}
              {cur.startedBy ? ` by ${cur.startedBy}` : ''}
            </p>
          </div>
          {canRun && (
            <div className="flex items-center gap-2">
              <button type="button" className={btnGhost} onClick={a.stop} disabled={!!a.acting || cur.stopping} title="Stop crawling and build the report from the pages found so far">
                {a.acting === 'stop' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />} Stop and report
              </button>
              <button type="button" className={btnDanger} disabled={!!a.acting} onClick={() => window.confirm('Cancel this audit and delete what it collected so far?') && a.cancel()}>
                {a.acting === 'cancel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />} Cancel
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-3">
          <div className="h-2.5 flex-1 rounded-full bg-slate-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={cur.progress} aria-label="Audit progress">
            <div className="h-full rounded-full bg-[#101ec5] transition-all duration-700" style={{ width: Math.max(2, cur.progress) + '%' }} />
          </div>
          <span className="font-heading text-lg font-bold text-slate-900 tabular-nums">{cur.progress}%</span>
        </div>
        <dl className="flex flex-wrap gap-x-7 gap-y-2">
          {facts.map(([l, v]) => (
            <div key={l}>
              <dt className="text-[12px] text-slate-500">{l}</dt>
              <dd className="text-sm font-semibold text-slate-900">{v}</dd>
            </div>
          ))}
        </dl>
        {cur.pausedUntil && cur.pausedUntil * 1000 > Date.now() && (
          <Note tone="warn">The website asked us to slow down (HTTP 429 or 503). The crawl waits and continues at {new Date(cur.pausedUntil * 1000).toLocaleTimeString()}.</Note>
        )}
        {cur.note && <Note>{cur.note}</Note>}
        {canRun && a.stalled ? (
          <Note tone="error">
            The audit stopped making progress: {a.stalled}{' '}
            <button type="button" className="underline font-semibold" onClick={a.resume}>
              Try again
            </button>
          </Note>
        ) : (
          <p className="text-[12px] text-slate-500">
            {!canRun
              ? 'Someone with permission to run audits started this. The progress updates every few seconds.'
              : external
                ? 'Keep Sitelift open on the Site audit page. If you leave, the audit pauses and continues when you come back.'
                : 'Keep Sitelift open on the Site audit page for the fastest result. If you leave, it continues with the hourly scheduler.'}
          </p>
        )}
      </div>
    </section>
  );
};
