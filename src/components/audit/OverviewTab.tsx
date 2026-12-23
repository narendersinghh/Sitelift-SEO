import React from 'react';
import { BarChart3, CheckCircle2, Gauge, Globe, Info, ListChecks, Map as MapIcon, ScanSearch, TrendingUp } from 'lucide-react';
import type { AuditRunListItem, AuditSummary } from '../../types/audit';
import { AUDIT_SCORE_NOTE } from '../../services/auditReport';
import { JsNotice } from './JsNotice';
import {
  Badge, ChangeBadge, ExtLink, LineChart, NA, Note, RatingBadge, ScoreRing, Section, SevBadge, Stat, depthList, fmtBytes, fmtCls, fmtDate, fmtMs, fmtN, plural, psiTone, scoreBar, scoreTone, sevDot, shortUrl
} from './ui';

export const OverviewTab: React.FC<{
  summary: AuditSummary;
  runs: AuditRunListItem[];
  onOpenIssue: (id: string) => void;
  onOpenTab: (t: 'issues' | 'pages' | 'speed' | 'indexing' | 'settings') => void;
  hasApiKey: boolean;
  gscConnected: boolean;
}> = ({ summary: s, runs, onOpenIssue, onOpenTab, hasApiKey, gscConnected }) => {
  const list = s.mode === 'list';
  const delta = s.prevScore !== null && s.prevScore !== undefined ? s.score - s.prevScore : null;
  const trend = runs
    .filter(r => r.score !== undefined && r.score !== null && (r.mode || 'site') === (s.mode || 'site') && (!list || r.id === s.runId || r.label === s.label))
    .slice()
    .reverse();
  const idxSel = trend.findIndex(r => r.id === s.runId);
  const trendUpTo = idxSel >= 0 ? trend.slice(0, idxSel + 1) : trend;
  const cwv = s.cwv;
  const idx = s.indexing;
  const depth = depthList(s.stats.depth);
  const maxDepthCount = Math.max(1, ...depth);

  return (
    <div className="space-y-5">
      {s.js && <JsNotice js={s.js} home={s.home} />}
      {!!s.hidden && (
        <Note>
          {fmtN(s.hidden)} {s.hidden === 1 ? 'finding is' : 'findings are'} hidden by your rules and not part of the score.{' '}
          <button type="button" className="underline font-semibold" onClick={() => onOpenTab('settings')}>
            See the rules
          </button>
        </Note>
      )}
      <div className="grid lg:grid-cols-3 gap-5">
        <section className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 lg:col-span-2">
          <div className="flex flex-col sm:flex-row gap-5 sm:items-center">
            <ScoreRing score={s.score} />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-heading text-base font-bold text-slate-900">Health score</h2>
                {delta !== null && (
                  <Badge className={delta > 0 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : delta < 0 ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-slate-50 text-slate-600 border-slate-200'} title={`Previous audit: ${s.prevScore}`}>
                    {delta > 0 ? '+' : ''}
                    {delta} vs previous
                  </Badge>
                )}
                {s.partial && <Badge className="bg-amber-50 text-amber-900 border-amber-200">Partial crawl</Badge>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(['error', 'warning', 'notice'] as const).map(k => (
                  <button key={k} type="button" onClick={() => onOpenTab('issues')} className="text-left p-2.5 rounded-xl border border-slate-200 hover:border-slate-300 hover:bg-slate-50">
                    <div className="flex items-center gap-1.5 text-[11px] uppercase font-bold tracking-wider text-slate-500">
                      <span className={`w-2 h-2 rounded-full ${sevDot(k)}`} />
                      {k === 'error' ? 'Errors' : k === 'warning' ? 'Warnings' : 'Notices'}
                    </div>
                    <div className="font-heading text-lg font-bold text-slate-900">{fmtN(s.counts[k])}</div>
                    <div className="text-[11px] text-slate-500">{plural(s.types[k], 'issue type')}</div>
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-600">
                <span>
                  <span className="font-semibold text-slate-800">{fmtN(s.pages)}</span> URLs checked
                </span>
                <span>
                  <span className="font-semibold text-slate-800">{fmtN(s.stats.indexable)}</span> indexable
                </span>
                <span>
                  <span className="font-semibold text-slate-800">{fmtN(s.scoreDetail.pagesWithPenalty)}</span> with scored issues
                </span>
                {s.scoreDetail.sitePoints > 0 && (
                  <span>
                    <span className="font-semibold text-slate-800">-{s.scoreDetail.sitePoints}</span> site-wide points
                  </span>
                )}
              </div>
              <details className="text-[12px] text-slate-500 leading-relaxed">
                <summary className="cursor-pointer font-semibold text-slate-600 inline-flex items-center gap-1">
                  <Info className="w-3 h-3" /> How the score works
                </summary>
                <p className="mt-1">{AUDIT_SCORE_NOTE}</p>
                <p className="mt-1">
                  This audit: average page penalty {(s.scoreDetail.avgPenalty * 100).toFixed(1)}% over {fmtN(s.pages)} URLs ({fmtN(s.scoreDetail.pagesWithPenalty)} with at least one scored
                  issue), site-wide points {s.scoreDetail.sitePoints}.
                </p>
              </details>
            </div>
          </div>
        </section>

        <Section icon={TrendingUp} title="Score trend" subtitle={trend.length > 1 ? `Last ${trend.length} audits` : undefined}>
          {trendUpTo.length > 1 ? (
            <LineChart
              values={trendUpTo.map(r => r.score as number)}
              labels={trendUpTo.map(r => fmtDate(r.finishedAt || r.startedAt, false))}
              min={0}
              max={100}
              height={130}
              ariaLabel="Health score per audit"
            />
          ) : (
            <p className="text-xs text-slate-500">The trend appears after the second audit.{s.external ? '' : ' Turn on a weekly or monthly schedule in Settings to track it automatically.'}</p>
          )}
          {s.compare && (
            <div className="grid grid-cols-2 gap-2 text-[12px]">
              <div className="p-2 rounded-lg bg-[#f5d708]/15 border border-[#f5d708]/60">
                <div className="font-bold text-slate-900">{fmtN(s.compare.newTypes)} new</div>
                <div className="text-slate-600">{fmtN(s.compare.newInstances)} new instances</div>
              </div>
              <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                <div className="font-bold text-emerald-900">{fmtN(s.compare.fixedTypes)} fixed</div>
                <div className="text-emerald-800">{fmtN(s.compare.fixedInstances)} fixed instances</div>
              </div>
            </div>
          )}
          {s.prevFinishedAt && <p className="text-[11px] text-slate-400">Compared with the audit of {fmtDate(s.prevFinishedAt)}.</p>}
        </Section>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Section icon={ListChecks} title="Top issues" subtitle="Ordered by severity, then by the number of affected URLs." bodyClassName="p-0">
          {s.top.length === 0 ? (
            <div className="p-5">
              <Note tone="ok">No scored issues found. Well done.</Note>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {s.top.map(t => (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpenIssue(t.id)} className="w-full text-left px-4 sm:px-5 py-2.5 hover:bg-slate-50 flex items-start gap-2">
                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${sevDot(t.sev)}`} />
                    <span className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-xs font-semibold text-slate-800">{t.title}</span>
                      <Badge className="bg-slate-100 text-slate-700 border-slate-200">{fmtN(t.count)}</Badge>
                      {t.status === 'new' && s.prevRunId && <ChangeBadge status="new" />}
                      {t.status === 'persisting' && t.prevCount !== t.count && (
                        <span className={`text-[11px] whitespace-nowrap shrink-0 ${t.count > t.prevCount ? 'text-rose-700' : 'text-emerald-700'}`}>was {fmtN(t.prevCount)}</span>
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section icon={BarChart3} title="Categories" subtitle="Score per category uses the same formula with that category's issues only.">
          <div className="grid sm:grid-cols-2 gap-x-5 gap-y-3">
            {s.categories.map(c => (
              <div key={c.id} className="min-w-0">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-800 truncate">{c.label}</span>
                  <span className={`font-bold ${scoreTone(c.score)}`}>{c.score}</span>
                </div>
                <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden mt-1">
                  <div className={`h-full ${scoreBar(c.score)}`} style={{ width: c.score + '%' }} />
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {c.issues === 0 ? 'No issues' : `${plural(c.error, 'error')}, ${plural(c.warning, 'warning')}, ${plural(c.notice, 'notice')}`}
                </div>
              </div>
            ))}
          </div>
        </Section>
      </div>

      {s.fixed.length > 0 && (
        <Section icon={CheckCircle2} title="Fixed since the previous audit" badge={<ChangeBadge status="fixed" />}>
          <ul className="flex flex-wrap gap-2">
            {s.fixed.map(f => (
              <li key={f.id} className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-emerald-200 bg-emerald-50 text-emerald-900">
                <span className={`w-1.5 h-1.5 rounded-full ${sevDot(f.sev)}`} />
                {f.title}
                <span className="text-emerald-700">({fmtN(f.prevCount)})</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="grid lg:grid-cols-2 gap-5">
        <Section icon={Gauge} title="Speed" right={<button type="button" className="text-xs font-semibold text-[#101ec5] hover:underline" onClick={() => onOpenTab('speed')}>Details</button>}>
          {cwv ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(['phone', 'desktop'] as const).map(ff => {
                  const o = cwv.origin[ff];
                  return (
                    <div key={ff} className="p-3 rounded-xl border border-slate-200 space-y-1.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                        {ff === 'phone' ? 'Mobile' : 'Desktop'} field data
                        {o && (
                          <Badge className={o.passed ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}>
                            {o.passed ? 'CWV passed' : 'CWV failed'}
                          </Badge>
                        )}
                      </div>
                      {o ? (
                        <dl className="grid grid-cols-3 gap-1 text-[12px]">
                          <div>
                            <dt className="text-slate-500">LCP</dt>
                            <dd className="font-semibold">{fmtMs(o.lcpMs)}</dd>
                            <RatingBadge r={o.lcpRating} />
                          </div>
                          <div>
                            <dt className="text-slate-500">INP</dt>
                            <dd className="font-semibold">{fmtMs(o.inpMs)}</dd>
                            <RatingBadge r={o.inpRating} />
                          </div>
                          <div>
                            <dt className="text-slate-500">CLS</dt>
                            <dd className="font-semibold">{fmtCls(o.cls)}</dd>
                            <RatingBadge r={o.clsRating} />
                          </div>
                        </dl>
                      ) : (
                        <p className="text-[12px] text-slate-500">{cwv.origin[ff === 'phone' ? 'phoneError' : 'desktopError'] || 'No Chrome UX Report data.'}</p>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span>PageSpeed (lab, {fmtN(cwv.psiUrls)} URLs):</span>
                <Badge className={psiTone(cwv.psiMobile)}>Mobile {cwv.psiMobile ?? NA}</Badge>
                <Badge className={psiTone(cwv.psiDesktop)}>Desktop {cwv.psiDesktop ?? NA}</Badge>
              </div>
            </div>
          ) : (
            <Note tone={hasApiKey ? 'info' : 'warn'}>
              {s.speed?.skipped === 'no_key' || (!hasApiKey && s.speed?.skipped !== 'stopped')
                ? 'Speed checks need a Google API key with PageSpeed Insights and Chrome UX Report enabled. An administrator adds it in Settings > Google & Search APIs.'
                : s.speed?.skipped === 'off'
                  ? 'PageSpeed checks are turned off (PageSpeed sample is 0 in Settings).'
                  : s.speed?.skipped === 'stopped'
                    ? 'The audit was stopped early, so speed checks did not run.'
                  : s.speed?.error || 'No speed data in this audit.'}
            </Note>
          )}
          <p className="text-[12px] text-slate-500">Average server response time (TTFB) while crawling: {fmtMs(s.stats.avgTtfb)}.</p>
        </Section>

        <Section icon={ScanSearch} title="Indexing in Google" right={<button type="button" className="text-xs font-semibold text-[#101ec5] hover:underline" onClick={() => onOpenTab('indexing')}>Details</button>}>
          {idx && idx.inspected > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Stat label="Inspected" value={fmtN(idx.inspected)} />
              <Stat label="Indexed" value={fmtN(idx.indexed)} tone="text-emerald-700" />
              <Stat label="Not indexed" value={fmtN(idx.notIndexed)} tone={idx.notIndexed ? 'text-rose-700' : 'text-slate-900'} />
              <Stat label="Other canonical" value={fmtN(idx.canonicalMismatch)} title="Google chose a different canonical than the page declares" />
            </div>
          ) : s.external || idx?.skipped === 'external' ? (
            <Note>
              Google only shares indexing data (URL Inspection) with the verified owner of a website, so it is not available when auditing another website. The crawl still shows
              which pages are indexable.
            </Note>
          ) : (
            <Note tone={gscConnected ? 'info' : 'warn'}>
              {!idx || idx.skipped === 'not_connected'
                ? gscConnected
                  ? 'Search Console is connected now. The next audit checks indexing with URL Inspection.'
                  : 'Connect Search Console for this project to check indexing, Google canonicals and rich results with URL Inspection.'
                : idx.skipped === 'off'
                  ? 'URL Inspection is turned off (inspection sample is 0 in Settings).'
                  : idx.skipped === 'stopped'
                    ? 'The audit was stopped early, so URL Inspection did not run.'
                  : idx.error || 'No URLs were inspected.'}
            </Note>
          )}
          {s.gsc?.connected && <p className="text-[12px] text-slate-500">Search Console pages with impressions (last 30 days): {fmtN(s.gsc.pages ?? null)}.{s.gsc.error ? ` Error: ${s.gsc.error}` : ''}</p>}
        </Section>
      </div>

      <div className="grid lg:grid-cols-2 gap-5">
        <Section icon={Globe} title="Crawl">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Stat label="URLs" value={fmtN(s.pages)} sub={`${fmtN(s.stats.indexable)} indexable`} />
            <Stat label="2xx" value={fmtN(s.stats.status['2xx'])} />
            <Stat label="3xx" value={fmtN(s.stats.status['3xx'])} />
            <Stat
              label="4xx / 5xx"
              value={`${fmtN(s.stats.status['4xx'])} / ${fmtN(s.stats.status['5xx'])}`}
              sub={`${fmtN(s.stats.status.blocked)} blocked, ${fmtN(s.stats.status.failed)} failed`}
            />
          </div>
          {s.crawl.limitHit && (
            <Note tone="warn">
              The page limit was reached and {fmtN(s.crawl.notCrawled)} known URLs were not crawled. Raise the maximum pages in Settings for a complete picture (orphan checks and
              sitemap checks are limited until then).
            </Note>
          )}
          {s.crawl.abort && <Note tone="error">The crawl stopped early: {s.crawl.abort}</Note>}
          {s.crawl.slow && <Note tone="warn">The website answered slowly or with errors, so the crawl slowed down to protect it.</Note>}
          {depth.length > 0 && (
            <div>
              <div className="text-[11px] uppercase font-bold tracking-wider text-slate-500 mb-1.5">Click depth from the homepage</div>
              <div className="flex items-end gap-1 h-16" role="img" aria-label="Pages per click depth">
                {depth.map((n, i) => (
                  <div key={i} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full" title={`Depth ${i}: ${n} pages`}>
                    <div className={`w-full rounded-t ${i > 4 ? 'bg-amber-400' : 'bg-[#101ec5]/70'}`} style={{ height: Math.max(2, (n / maxDepthCount) * 100) + '%' }} />
                    <div className="text-[10px] text-slate-500 mt-0.5">{i}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          <dl className="text-xs grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
            <dt className="text-slate-500">Homepage</dt>
            <dd className="min-w-0">
              <ExtLink href={s.home} />
            </dd>
            <dt className="text-slate-500">HTTPS</dt>
            <dd>{s.https ? 'Yes' : 'No'}</dd>
            {s.probe404 && (
              <>
                <dt className="text-slate-500">Missing page test</dt>
                <dd>
                  {s.probe404.status === 404 || s.probe404.status === 410 ? (
                    <span className="text-emerald-700">Answers {s.probe404.status} (correct)</span>
                  ) : (
                    <span className="text-rose-700">
                      Answers {s.probe404.status || 'no response'}
                      {s.probe404.final !== s.probe404.url ? ` after redirecting to ${shortUrl(s.probe404.final, s.home)}` : ''} (should be 404)
                    </span>
                  )}
                </dd>
              </>
            )}
            <dt className="text-slate-500">Crawl delay</dt>
            <dd>{s.crawl.delay ? `${s.crawl.delay} s` : 'None'}</dd>
          </dl>
          {s.variants.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <caption className="text-left text-[11px] uppercase font-bold tracking-wider text-slate-500 pb-1">Homepage variants</caption>
                <tbody className="divide-y divide-slate-100">
                  {s.variants.map(v => (
                    <tr key={v.url}>
                      <td className="py-1 pr-2 font-mono whitespace-nowrap">{v.url}</td>
                      <td className="py-1 pr-2">{v.error ? <span className="text-rose-700 break-words">{v.error.length > 90 ? v.error.slice(0, 90) + '…' : v.error}</span> : v.codes.join(' > ')}</td>
                      <td className="py-1 font-mono text-slate-500 whitespace-nowrap">{!v.error && v.final !== v.url ? shortUrl(v.final) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section icon={MapIcon} title="robots.txt and sitemaps">
          {s.robots.map(r => (
            <div key={r.origin} className="text-xs space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <ExtLink href={r.origin + '/robots.txt'} className="font-mono" />
                <Badge className={r.status === 200 ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : r.status >= 500 || !r.status ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-amber-50 text-amber-900 border-amber-200'}>
                  {r.status || 'failed'}
                </Badge>
              </div>
              <p className="text-slate-600">
                {r.mode === 'allow_all'
                  ? 'No rules apply, so everything may be crawled.'
                  : r.mode === 'disallow_all'
                    ? 'The server failed to answer, so search engines treat the whole site as blocked.'
                    : `${r.rules} rules for "${r.group}"${r.googleGroup && r.googleGroup !== r.group ? `, Googlebot uses the "${r.googleGroup}" group` : ''}${r.delay ? `, crawl delay ${r.delay} s` : ''}.`}
                {r.error ? ` ${r.error}` : ''}
              </p>
            </div>
          ))}
          {list ? (
            <Note>Sitemaps are not read when only a list of URLs is checked.</Note>
          ) : s.sitemaps.length === 0 ? (
            <Note tone="warn">No XML sitemap found in robots.txt or at /sitemap.xml.</Note>
          ) : (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="text-slate-500 text-left">
                    <th className="px-1 py-1 font-semibold">Sitemap</th>
                    <th className="px-1 py-1 font-semibold">Status</th>
                    <th className="px-1 py-1 font-semibold text-right">URLs</th>
                    <th className="px-1 py-1 font-semibold text-right">Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {s.sitemaps.slice(0, 30).map(m => (
                    <tr key={m.url}>
                      <td className="px-1 py-1 min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <ExtLink href={m.url} className="font-mono">
                            {shortUrl(m.url, s.home)}
                          </ExtLink>
                          {m.kind === 'index' && <Badge className="bg-slate-50 text-slate-600 border-slate-200">index</Badge>}
                          {m.gz && <Badge className="bg-slate-50 text-slate-600 border-slate-200">gzip</Badge>}
                        </div>
                        {m.errors.length > 0 && <div className="text-rose-700 mt-0.5">{m.errors.slice(0, 3).join('; ')}</div>}
                        {!!m.warnings?.length && <div className="text-amber-800 mt-0.5">{m.warnings.slice(0, 3).join('; ')}</div>}
                      </td>
                      <td className="px-1 py-1">{m.status || 'failed'}</td>
                      <td className="px-1 py-1 text-right">{m.kind === 'index' ? `${fmtN(m.sitemaps)} maps` : m.kind === 'redirect' ? NA : fmtN(m.urls)}</td>
                      <td className="px-1 py-1 text-right whitespace-nowrap">{fmtBytes(m.bytes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {s.sitemaps.length > 30 && <p className="text-[11px] text-slate-500 mt-1">And {fmtN(s.sitemaps.length - 30)} more sitemap files.</p>}
            </div>
          )}
          <p className="text-[12px] text-slate-500">
            {fmtN(s.stats.sitemapUrls)} URLs listed in {fmtN(s.stats.sitemapFiles)} sitemap files.
            {s.stats.sitemapNotChecked > 0 ? ` ${fmtN(s.stats.sitemapNotChecked)} sitemap URLs were not crawled because of the page limit.` : ''}
          </p>
        </Section>
      </div>

      {s.notes.length > 0 && (
        <div className="space-y-2">
          {s.notes.map(n => (
            <Note key={n}>{n}</Note>
          ))}
        </div>
      )}
      <p className="text-[11px] text-slate-400">
        Audit {s.runId}, {s.trigger === 'schedule' ? 'scheduled' : 'started manually'}, {fmtDate(s.startedAt)} to {fmtDate(s.finishedAt)}. The crawler reads the HTML as served.
      </p>
    </div>
  );
};
