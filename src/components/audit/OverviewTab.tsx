import React from 'react';
import { ArrowRight, Check, ChevronDown, Info } from 'lucide-react';
import type { AuditRunListItem, AuditSummary } from '../../types/audit';
import { AUDIT_SCORE_NOTE } from '../../services/auditReport';
import { JsNotice } from './JsNotice';
import { Spot } from './ArtImage';
import type { SpotName } from './art';
import type { AuditTab } from './AuditView';
import { Badge, ChangeBadge, ExtLink, LineChart, NA, Note, card, depthList, fmtBytes, fmtDate, fmtMs, fmtN, plural, scoreBar, scoreTone, sevDot, shortUrl } from './ui';

/** Good points of an audit in plain words (screen and visual report). */
export function goodPoints(s: AuditSummary): string[] {
  const out: string[] = [];
  const clean = (id: string) => { const c = s.categories.find(x => x.id === id); return !!c && c.error + c.warning === 0; };
  if (s.https && clean('security')) out.push('HTTPS works without security problems');
  if (s.cwv?.origin.phone?.passed) out.push('Real visitors on phones get a fast experience');
  if (s.sitemaps.length && clean('sitemaps')) out.push('The XML sitemap is present and clean');
  if (s.stats.status['5xx'] === 0) out.push('No page answers with a server error');
  if (s.stats.status['4xx'] === 0) out.push('No broken pages were found');
  if (s.links && s.links.extChecked > 0 && s.links.extBroken === 0) out.push('No broken links to other websites');
  const quiet: Record<string, string> = { redirects: 'Redirects are clean', images: 'Images are in order', mobile: 'Mobile settings are correct', structured: 'Structured data has no errors', links: 'Internal links are in order', content: 'Content has no problems', onpage: 'Titles, descriptions and headings are in order', indexing: 'Pages can be indexed without conflicts', international: 'Language versions are set up correctly' };
  s.categories.forEach(c => c.issues === 0 && quiet[c.id] && (c.id !== 'international' || s.stats.hreflangPages > 0) && out.push(quiet[c.id]));
  // Areas with only small points, best first, when there is little else to say.
  if (out.length < 6)
    s.categories
      .filter(c => c.issues > 0 && c.score >= 90)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6 - out.length)
      .forEach(c => out.push(`${c.label}: ${c.score} of 100`));
  return out;
}

const Head: React.FC<{ title: string; text?: React.ReactNode; right?: React.ReactNode }> = ({ title, text, right }) => (
  <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 mb-3">
    <div className="min-w-0">
      <h2 className="font-heading text-lg font-bold text-slate-900">{title}</h2>
      {text && <p className="text-xs text-slate-500 mt-0.5">{text}</p>}
    </div>
    {right}
  </div>
);
const more = 'inline-flex items-center gap-1 text-xs font-semibold text-[#101ec5] hover:underline';

export const OverviewTab: React.FC<{
  summary: AuditSummary;
  runs: AuditRunListItem[];
  onOpenIssue: (id: string) => void;
  onOpenTab: (t: AuditTab) => void;
  onOpenSettings: () => void;
  hasApiKey: boolean;
  gscConnected: boolean;
}> = ({ summary: s, runs, onOpenIssue, onOpenTab, onOpenSettings, hasApiKey, gscConnected }) => {
  const list = s.mode === 'list';
  const trend = runs
    .filter(r => r.score !== undefined && r.score !== null && (r.mode || 'site') === (s.mode || 'site') && (!list || r.id === s.runId || r.label === s.label) && (s.mode !== 'sitemap' || (r.listKey || '') === (s.listKey || '')))
    .slice()
    .reverse();
  const at = trend.findIndex(r => r.id === s.runId);
  const upTo = (at >= 0 ? trend.slice(0, at + 1) : trend).slice(-12);
  const cwv = s.cwv;
  const idx = s.indexing;
  const depth = depthList(s.stats.depth);
  const maxDepthCount = Math.max(1, ...depth);
  const good = goodPoints(s);
  const top = s.top.slice(0, 6);
  const st = s.stats.status;
  const phone = cwv?.origin.phone;
  const dh = s.domainHealth;

  const facts: { art: SpotName; title: string; value: React.ReactNode; tone?: string; text: string; tab: AuditTab }[] = [
    cwv && (cwv.psiMobile !== null || phone)
      ? {
          art: 'speed',
          title: 'Speed on phones',
          value: cwv.psiMobile !== null ? `${cwv.psiMobile} of 100` : phone?.passed ? 'Passed' : 'Not passed',
          tone: cwv.psiMobile !== null ? (cwv.psiMobile >= 90 ? 'text-emerald-700' : cwv.psiMobile >= 50 ? 'text-amber-700' : 'text-rose-700') : phone?.passed ? 'text-emerald-700' : 'text-rose-700',
          text: phone ? `Real visitors: Core Web Vitals ${phone.passed ? 'passed' : 'not passed'}` : `Desktop ${cwv.psiDesktop ?? NA} of 100`,
          tab: 'speed'
        }
      : { art: 'speed', title: 'Server response', value: fmtMs(s.stats.avgTtfb), text: !hasApiKey ? 'Speed tests need a Google API key' : s.speed?.skipped === 'off' ? 'Speed tests are turned off' : s.speed?.error || 'No speed test in this audit', tab: 'speed' },
    idx && idx.inspected > 0
      ? { art: 'google', title: 'In the Google index', value: `${fmtN(idx.indexed)} of ${fmtN(idx.inspected)}`, tone: idx.notIndexed ? 'text-amber-700' : 'text-emerald-700', text: idx.notIndexed ? `${plural(idx.notIndexed, 'inspected page')} not indexed` : 'Every inspected page is indexed', tab: 'indexing' }
      : { art: 'google', title: 'Can appear in Google', value: fmtN(s.stats.indexable), text: s.external ? `of ${plural(s.pages, 'checked page')}` : gscConnected ? 'Index status comes with the next audit' : 'Connect Search Console for the index status', tab: 'pages' },
    { art: 'structure', title: 'Pages that work', value: `${fmtN(st['2xx'])} of ${fmtN(s.pages)}`, tone: st['4xx'] + st['5xx'] ? 'text-amber-700' : undefined, text: `${fmtN(st['3xx'])} redirect, ${fmtN(st['4xx'] + st['5xx'] + st.failed)} broken`, tab: 'pages' },
    {
      art: 'shield',
      title: 'Domain and security',
      value: dh?.tlsDaysLeft != null ? plural(dh.tlsDaysLeft, 'day') : s.https ? 'HTTPS on' : 'No HTTPS',
      tone: s.https && (dh?.tlsDaysLeft == null || dh.tlsDaysLeft > 20) ? 'text-emerald-700' : 'text-rose-700',
      text: dh?.tlsDaysLeft != null ? 'left on the HTTPS certificate' : dh ? `SPF ${dh.spf === null ? NA : dh.spf ? 'set' : 'missing'}, DMARC ${dh.dmarc === null ? NA : dh.dmarc ? 'set' : 'missing'}` : 'Certificate, DNS and registration',
      tab: 'domain'
    }
  ];

  return (
    <div className="space-y-7">
      {s.js && <JsNotice js={s.js} home={s.home} />}
      {!!s.hidden && (
        <Note>
          {fmtN(s.hidden)} {s.hidden === 1 ? 'finding is' : 'findings are'} hidden by your rules and not part of the score.{' '}
          <button type="button" className="underline font-semibold" onClick={() => onOpenSettings()}>
            See the rules
          </button>
        </Note>
      )}
          {s.crawl.limitHit && (
            <Note tone="warn">
              The page limit was reached and {fmtN(s.crawl.notCrawled)} known URLs were not crawled. Raise the maximum pages in Settings for a complete picture (orphan checks and
              sitemap checks are limited until then).
            </Note>
          )}
          {s.crawl.abort && <Note tone="error">The crawl stopped early: {s.crawl.abort}</Note>}
          {s.crawl.slow && <Note tone="warn">The website answered slowly or with errors, so the crawl slowed down to protect it.</Note>}
      <div className="grid lg:grid-cols-[1.65fr_1fr] gap-x-6 gap-y-7">
        <section>
          <Head
            title="Fix these first"
            text="Most severe first. Open one to see the pages and how to fix it."
            right={
              <button type="button" className={more} onClick={() => onOpenTab('issues')}>
                All {fmtN(s.types.error + s.types.warning + s.types.notice)} issues <ArrowRight className="w-3.5 h-3.5" />
              </button>
            }
          />
          {top.length === 0 ? (
            <div className={`${card} p-6 flex items-center gap-5`}>
              <Spot name="look" className="w-32 shrink-0" />
              <p className="text-sm text-slate-700">No scored issues were found. Repeat the audit after bigger changes to the website.</p>
            </div>
          ) : (
            <ol className={`${card} divide-y divide-slate-100 overflow-hidden`}>
              {top.map((t, i) => (
                <li key={t.id}>
                  <button type="button" onClick={() => onOpenIssue(t.id)} className="group w-full text-left px-4 sm:px-5 py-3.5 hover:bg-slate-50 flex items-center gap-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#101ec5]">
                    <span className={`font-heading w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${t.sev === 'error' ? 'bg-rose-100 text-rose-800' : t.sev === 'warning' ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-900'}`}>{i + 1}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-sm font-semibold text-slate-900">{t.title}</span>
                        {t.status === 'new' && s.prevRunId && <ChangeBadge status="new" />}
                      </span>
                      <span className="block text-[12px] text-slate-500 mt-0.5">
                        {plural(t.count, 'place')}
                        {t.status === 'persisting' && t.prevCount !== t.count && <span className={t.count > t.prevCount ? 'text-rose-700' : 'text-emerald-700'}>, was {fmtN(t.prevCount)}</span>}
                      </span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-slate-300 group-hover:text-[#101ec5] shrink-0" />
                  </button>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="flex flex-col">
          <Head title={upTo.length > 1 ? 'Progress' : 'What works well'} text={upTo.length > 1 ? `Health score of the last ${upTo.length} audits` : 'Keep these as they are.'} />
          <div className={`${card} p-4 sm:p-5 flex-1 flex flex-col gap-4 justify-between`}>
            {upTo.length > 1 ? (
              <>
                <LineChart values={upTo.map(r => r.score as number)} labels={upTo.map(r => fmtDate(r.finishedAt || r.startedAt, false))} min={0} max={100} height={272} ariaLabel="Health score per audit" />
                {s.compare && (
                  <div className="grid grid-cols-2 divide-x divide-slate-200 border-t border-slate-100 pt-4">
                    <div className="pr-3">
                      <div className="font-heading text-2xl font-bold text-emerald-700">{fmtN(s.compare.fixedInstances)}</div>
                      <div className="text-[12px] text-slate-600">problems fixed</div>
                    </div>
                    <div className="pl-4">
                      <div className="font-heading text-2xl font-bold text-rose-700">{fmtN(s.compare.newInstances)}</div>
                      <div className="text-[12px] text-slate-600">new problems</div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <>
                <ul className="space-y-2.5">
                  {(good.length ? good.slice(0, 6) : ['Every area has points to improve, so start with the list of issues.']).map(g => (
                    <li key={g} className="flex items-start gap-2.5 text-sm text-slate-800">
                      <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-px">
                        <Check className="w-3 h-3" strokeWidth={3} />
                      </span>
                      {g}
                    </li>
                  ))}
                </ul>
                <div className="flex items-center gap-4 border-t border-slate-100 pt-4">
                  <Spot name="progress" className="w-24 shrink-0" />
                  <p className="text-[12px] text-slate-500 leading-relaxed">Audit again after the fixes to see your progress here.</p>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <section>
        <Head title="Score by area" text="Each area is scored on its own, 100 is best." />
        <div className={`${card} p-4 sm:p-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-9 gap-y-4`}>
          {s.categories.map(c => (
            <div key={c.id} className="min-w-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-semibold text-slate-800 truncate">{c.label}</span>
                <span className={`font-heading text-base font-bold tabular-nums ${scoreTone(c.score)}`}>{c.score}</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-1">
                <div className={`h-full rounded-full ${scoreBar(c.score)}`} style={{ width: c.score + '%' }} />
              </div>
            </div>
          ))}
          <p className={`text-[12px] text-slate-500 self-center flex items-start gap-1.5 ${s.categories.length % 3 === 1 ? 'lg:col-span-2' : ''}`}>
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" /> <span>{plural(s.scoreDetail.pagesWithPenalty, 'page has', 'pages have')} at least one scored issue. {AUDIT_SCORE_NOTE.split('. ').slice(1, 2).join('. ')}.</span>
          </p>
        </div>
      </section>

      <section>
        <Head title="Key facts" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {facts.map(f => (
            <button key={f.title} type="button" onClick={() => onOpenTab(f.tab)} className={`${card} p-4 text-left flex items-center gap-4 hover:border-[#101ec5]/40 hover:shadow-md transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]`}>
              <Spot name={f.art} className="w-20 shrink-0" />
              <span className="min-w-0">
                <span className="block text-[12px] text-slate-500">{f.title}</span>
                <span className={`block font-heading text-xl font-bold leading-snug ${f.tone || 'text-slate-900'}`}>{f.value}</span>
                <span className="block text-[12px] text-slate-600 leading-snug">{f.text}</span>
              </span>
            </button>
          ))}
        </div>
      </section>

      {upTo.length > 1 && (s.fixed.length > 0 || good.length > 0) && (
        <section>
          <Head title={s.fixed.length ? 'Fixed since the last audit' : 'What works well'} />
          <ul className="flex flex-wrap gap-2">
            {(s.fixed.length ? s.fixed.map(f => ({ k: f.id, t: `${f.title} (${fmtN(f.prevCount)})` })) : good.map(g => ({ k: g, t: g }))).map(x => (
              <li key={x.k} className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900">
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" strokeWidth={3} /> {x.t}
              </li>
            ))}
          </ul>
        </section>
      )}

      <details className={`${card} group`}>
        <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden px-4 sm:px-5 py-4 flex items-center justify-between gap-3 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]">
          <span>
            <span className="block font-heading text-base font-bold text-slate-900">Technical details</span>
            <span className="block text-xs text-slate-500 mt-0.5">robots.txt, sitemaps, homepage addresses, click depth and how the score is made</span>
          </span>
          <ChevronDown className="w-5 h-5 text-slate-400 transition-transform group-open:rotate-180 shrink-0" />
        </summary>
        <div className="border-t border-slate-100 px-4 sm:px-5 py-5 grid lg:grid-cols-2 gap-x-10 gap-y-6 items-start">
          <div className="space-y-5 min-w-0">
            <h3 className="font-heading text-sm font-bold text-slate-900">Website</h3>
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
            {depth.length > 0 && (
              <div>
                <h3 className="font-heading text-sm font-bold text-slate-900 mb-2">Clicks from the homepage</h3>
                <div className="flex items-end gap-1.5 h-24" role="img" aria-label="Pages per click depth">
                  {depth.map((n, i) => (
                    <div key={i} className="flex-1 min-w-0 flex flex-col items-center justify-end h-full" title={`Depth ${i}: ${n} pages`}>
                      <div className="text-[11px] font-semibold text-slate-700">{fmtN(n)}</div>
                      <div className={`w-full rounded-t ${i > 4 ? 'bg-amber-400' : 'bg-[#101ec5]'}`} style={{ height: Math.max(2, (n / maxDepthCount) * 60) + '%' }} />
                      <div className="text-[11px] text-slate-500 mt-0.5">{i}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="space-y-4 min-w-0">
            <h3 className="font-heading text-sm font-bold text-slate-900">robots.txt and sitemaps</h3>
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
            <div>
              <h3 className="font-heading text-sm font-bold text-slate-900 mb-1">How the score works</h3>
              <p className="text-[12px] text-slate-600 leading-relaxed">{AUDIT_SCORE_NOTE}</p>
              <p className="text-[12px] text-slate-600 leading-relaxed mt-1">
                This audit: average page penalty {(s.scoreDetail.avgPenalty * 100).toFixed(1)}%, site-wide points {s.scoreDetail.sitePoints}.
              </p>
            </div>
          </div>
        </div>
      </details>

      {s.notes.length > 0 && (
        <div className="space-y-2">
          {s.notes.map(n => (
            <Note key={n}>{n}</Note>
          ))}
        </div>
      )}
      <p className="text-[12px] text-slate-500">
        {s.trigger === 'schedule' ? 'Scheduled audit' : 'Started manually'}, {fmtDate(s.startedAt)} to {fmtDate(s.finishedAt)}. The crawler reads the HTML as the server sends it.
      </p>
    </div>
  );
};
