import React, { useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, Loader2 } from 'lucide-react';
import Modal from '../ui/Modal';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditPageDetail, AuditPsiResult, AuditSeverity } from '../../types/audit';
import { Badge, ExtLink, HttpBadge, LimitBar, NA, Note, RatingBadge, SevBadge, WhyFix, fmtBytes, fmtCls, fmtDate, fmtMs, fmtN, psiTone, sevDot } from './ui';

import { LINK_POS, LinkStateBadge } from './LinksTab';

const SEV_ORDER: Record<AuditSeverity, number> = { error: 0, warning: 1, notice: 2 };

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <>
    <dt className="text-slate-500 text-[12px] pt-px">{label}</dt>
    <dd className="text-xs text-slate-800 min-w-0 break-words">{children}</dd>
  </>
);

const Block: React.FC<{ title: string; children: React.ReactNode; right?: React.ReactNode }> = ({ title, children, right }) => (
  <section className="space-y-2">
    <div className="flex items-center gap-2">
      <h3 className="font-heading text-xs font-bold text-slate-900 uppercase tracking-wide">{title}</h3>
      {right}
    </div>
    {children}
  </section>
);

export const PageDetailModal: React.FC<{ siteId: string; run?: string; pageId: number; onClose: () => void; onOpenPage: (id: number) => void }> = ({ siteId, run, pageId, onClose, onOpenPage }) => {
  const [d, setD] = useState<AuditPageDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    setD(null);
    setError(null);
    auditApi
      .page(siteId, pageId, run)
      .then(r => !off && setD(r))
      .catch(e => !off && setError(errorMessage(e, 'Could not load this page.')));
    return () => {
      off = true;
    };
  }, [siteId, pageId, run]);

  const titleId = 'audit-page-title';
  const p = d?.page;
  const rec = d?.record;
  const h = rec?.html;
  const issues = (d?.issues || []).slice().sort((a, b) => Number(a.info) - Number(b.info) || SEV_ORDER[a.sev] - SEV_ORDER[b.sev]);

  return (
    <Modal onClose={onClose} labelledBy={titleId} layout="custom" className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-4xl">
      <div className="px-4 sm:px-6 pt-5 pb-4 border-b border-slate-100 pr-12">
        <h2 id={titleId} className="font-heading text-base font-bold text-slate-900">
          Page details
        </h2>
        {p && (
          <div className="mt-1.5 space-y-1.5">
            <div className="flex items-start gap-2 min-w-0">
              <span className="font-mono text-xs text-slate-800 break-all">{p.url}</span>
              {/^https?:\/\//.test(p.url) && (
                <a href={p.url} target="_blank" rel="noopener noreferrer nofollow" className="text-slate-400 hover:text-slate-700 shrink-0 mt-0.5" aria-label="Open the page in a new tab">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <HttpBadge status={p.status} cls={p.cls} />
              <Badge className={p.indexable ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-100 text-slate-700 border-slate-200'}>{p.indexable ? 'Indexable' : 'Not indexable'}</Badge>
              {p.sitemap && <Badge className="bg-slate-50 text-slate-600 border-slate-200">In sitemap</Badge>}
              {p.e > 0 && <Badge className="bg-rose-50 text-rose-800 border-rose-200">{p.e} errors</Badge>}
              {p.w > 0 && <Badge className="bg-amber-50 text-amber-900 border-amber-200">{p.w} warnings</Badge>}
              {p.n > 0 && <Badge className="bg-sky-50 text-sky-800 border-sky-200">{p.n} notices</Badge>}
            </div>
          </div>
        )}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-6 py-4 space-y-6">
        {error && <Note tone="error">{error}</Note>}
        {!d && !error && (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" /> Loading…
          </div>
        )}
        {d && p && (
          <>
            {d.detailRemoved && <Note>Detailed crawl data is kept for the last 3 audits only. The issues below are still complete.</Note>}

            {h?.js && <Note tone="warn">This page is built with JavaScript{h.js.fw ? ` (${h.js.fw})` : ''}: its text is not in the HTML, so words, headings and links below are incomplete.</Note>}

            <Block title="Issues on this page" right={<span className="text-[12px] text-slate-500">{issues.length}</span>}>
              {issues.length === 0 ? (
                <Note tone="ok">No issues on this page.</Note>
              ) : (
                <ul className="space-y-2">
                  {issues.map(i => (
                    <li key={i.id} className="border border-slate-200 rounded-xl">
                      <details className="group">
                        <summary className="cursor-pointer list-none px-3 py-2 flex items-start gap-2 [&::-webkit-details-marker]:hidden">
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5 transition-transform group-open:rotate-90" />
                          <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${i.info ? 'bg-slate-300' : sevDot(i.sev)}`} />
                          <span className="min-w-0">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-slate-800">{i.title}</span>
                              <SevBadge sev={i.sev} info={i.info} />
                            </span>
                            {i.detail && <span className="block text-[12px] text-slate-600 mt-0.5 break-words">{i.detail}</span>}
                          </span>
                        </summary>
                        <div className="px-3 pb-3">
                          <WhyFix why={i.why} fix={i.fix} />
                        </div>
                      </details>
                    </li>
                  ))}
                </ul>
              )}
            </Block>

            <div className="grid md:grid-cols-2 gap-6">
              <Block title="Response">
                <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
                  <Row label="Status">{p.status ?? (p.cls === 'blocked' ? 'Not fetched (robots.txt)' : NA)}</Row>
                  {rec?.err && <Row label="Error">{rec.err}</Row>}
                  {rec?.ch && rec.ch.length > 0 && (
                    <Row label="Redirects">
                      <ol className="space-y-0.5">
                        {rec.ch.map(([u, s], i) => (
                          <li key={i} className="font-mono text-[12px] break-all">
                            <span className="text-slate-500">{s ?? (rec.loop ? 'loop' : rec.blocked ? 'blocked' : rec.off ? 'off-site' : NA)}</span> {u}
                          </li>
                        ))}
                      </ol>
                    </Row>
                  )}
                  {rec?.rb && <Row label="robots.txt">Blocked{rec.rbs ? ` by "${rec.rbs}"` : ''}</Row>}
                  {rec?.rbg && <Row label="Googlebot">Blocked by "{rec.rbg}"</Row>}
                  <Row label="Content type">{p.ct || NA}</Row>
                  <Row label="Size">
                    {fmtBytes(p.bytes)}
                    {rec?.bt ? ' (more than 2 MB, only the first 2 MB were read)' : ''}
                  </Row>
                  <Row label="TTFB / total">
                    {fmtMs(p.ttfb)} / {fmtMs(rec?.tt ?? null)}
                  </Row>
                  {rec?.xr && rec.xr.length > 0 && <Row label="X-Robots-Tag">{rec.xr.join(' | ')}</Row>}
                  {rec?.lc && rec.lc.length > 0 && <Row label="Link canonical">{rec.lc.join(' | ')}</Row>}
                  <Row label="Click depth">{p.depth ?? NA}</Row>
                  <Row label="Inlinks">{fmtN(p.inlinks)}</Row>
                  {p.ls != null && <Row label="Link score">{p.ls} of 100</Row>}
                  {(p.clicks !== null || p.impr !== null) && (
                    <Row label="Search (28 days)">
                      {fmtN(p.clicks)} clicks, {fmtN(p.impr)} impressions
                    </Row>
                  )}
                </dl>
              </Block>

              {h ? (
                <Block title="Head and content">
                  <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
                    <Row label={`Title${h.titleCount > 1 ? ` (${h.titleCount})` : ''}`}>
                      <div>{h.title || <span className="text-rose-700">missing</span>}</div>
                      <LimitBar value={h.titlePx} limit={600} label="Title width" />
                    </Row>
                    <Row label={`Description${h.descCount > 1 ? ` (${h.descCount})` : ''}`}>
                      <div>{h.desc || <span className="text-amber-700">missing</span>}</div>
                      <LimitBar value={h.descPx} limit={920} label="Description width" />
                    </Row>
                    <Row label={`H1 (${h.h1Count})`}>{h.h1.length ? h.h1.join(' | ') : <span className="text-amber-700">none</span>}</Row>
                    <Row label="H2">{h.h2Count}</Row>
                    <Row label="Words">
                      {fmtN(h.words)} in main content ({fmtN(h.wordsAll)} with menus and footer)
                    </Row>
                    {h.author && <Row label="Author">{h.author}</Row>}
                    {h.date && <Row label="Date">{/^\d{4}-\d\d-\d\d/.test(h.date) ? fmtDate(h.date) : h.date}</Row>}
                    <Row label="Canonical">
                      {h.canon.length === 0 ? (
                        <span className="text-slate-500">none</span>
                      ) : (
                        h.canon.map((c, i) => (
                          <div key={i} className="font-mono text-[12px] break-all">
                            {c.abs || c.href}
                            {c.where === 'body' && <span className="text-rose-700"> (in body)</span>}
                            {c.relative && <span className="text-amber-700"> (relative)</span>}
                          </div>
                        ))
                      )}
                    </Row>
                    <Row label="Meta robots">{h.metaRobots || 'none'}</Row>
                    <Row label="lang">{h.lang || <span className="text-amber-700">missing</span>}</Row>
                    <Row label="Viewport">{h.viewport || <span className="text-amber-700">missing</span>}</Row>
                    {h.metaRefresh && <Row label="Meta refresh">{h.metaRefresh}</Row>}
                    {h.og !== undefined && <Row label="Share tags">{Object.keys(h.og).length ? Object.entries(h.og).map(([k, v]) => <div key={k} className="break-all"><span className="text-slate-500">{k}:</span> {v}</div>) : <span className="text-amber-700">none</span>}</Row>}
                    {!!h.trk?.length && <Row label="Tracking tags">{h.trk.join(', ')}</Row>}
                    <Row label="Images">
                      {fmtN(h.imgs)} images, {fmtN(h.imgNoAlt)} without alt, {fmtN(h.imgNoDim)} without width and height
                    </Row>
                    {h.mixed && (h.mixed.active > 0 || h.mixed.passive > 0 || h.mixed.forms > 0) && (
                      <Row label="Mixed content">
                        {h.mixed.active} active, {h.mixed.passive} passive, {h.mixed.forms} forms
                      </Row>
                    )}
                    {(rec?.ext || rec?.nf || rec?.ea) && (
                      <Row label="Links out">
                        {fmtN(d.outlinks.length)} internal, {fmtN(rec?.ext ?? 0)} external, {fmtN(rec?.nf ?? 0)} nofollow, {fmtN(rec?.ea ?? 0)} without anchor text
                      </Row>
                    )}
                  </dl>
                </Block>
              ) : (
                !d.detailRemoved && (
                  <Block title="Content">
                    <p className="text-xs text-slate-500">{p.cls === 'blocked' ? 'Not fetched because robots.txt blocks it.' : 'No HTML was parsed for this URL (not HTML, redirect or error).'}</p>
                  </Block>
                )
              )}
            </div>

            {(!!h?.phrases?.length || !!h?.xt?.some(v => v.length)) && (
              <div className="grid md:grid-cols-2 gap-6">
                {!!h?.phrases?.length && (
                  <Block title="Most used phrases">
                    <div className="flex flex-wrap gap-1.5">
                      {h.phrases.slice(0, 20).map(([t, c]) => (
                        <Badge key={t} className="bg-slate-50 text-slate-700 border-slate-200">
                          {t} <span className="text-slate-400">{c}</span>
                        </Badge>
                      ))}
                    </div>
                  </Block>
                )}
                {!!h?.xt?.some(v => v.length) && (
                  <Block title="Extracted data">
                    <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
                      {h.xt.map((v, i) => (
                        <Row key={i} label={d.extractNames?.[i] || `Rule ${i + 1}`}>
                          {v.length ? v.join(' | ') : <span className="text-slate-400">none</span>}
                        </Row>
                      ))}
                    </dl>
                  </Block>
                )}
              </div>
            )}

            {h && ((h.hreflang && h.hreflang.length > 0) || (rec?.lh && rec.lh.length > 0)) && (
              <Block title="hreflang">
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <tbody className="divide-y divide-slate-100">
                      {[...(h.hreflang || []), ...(rec?.lh || [])].map(([code, url, src], i) => (
                        <tr key={i}>
                          <td className="py-1 pr-3 font-mono whitespace-nowrap">{code}</td>
                          <td className="py-1 pr-3 font-mono break-all">{url || NA}</td>
                          <td className="py-1 text-slate-500 whitespace-nowrap">{src === 'header' ? 'HTTP header' : 'HTML'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Block>
            )}

            {h?.sd && (h.sd.types.length > 0 || h.sd.errors.length > 0) && (
              <Block title="Structured data">
                <div className="flex flex-wrap gap-1.5">
                  {h.sd.types.map(t => (
                    <Badge key={t} className={h.sd!.retired.includes(t) ? 'bg-slate-100 text-slate-500 border-slate-200 line-through' : 'bg-slate-50 text-slate-700 border-slate-200'}>
                      {t}
                    </Badge>
                  ))}
                </div>
                {h.sd.errors.length > 0 && <Note tone="error">{h.sd.errors.join('; ')}</Note>}
                {h.sd.items.length > 0 && (
                  <ul className="text-xs space-y-1">
                    {h.sd.items.map((it, i) => (
                      <li key={i}>
                        <span className="font-semibold">{it.type}</span> <span className="text-slate-500">({it.feature})</span>:{' '}
                        {it.missing.length ? <span className="text-rose-700">missing required {it.missing.join(', ')}</span> : <span className="text-emerald-700">required properties present</span>}
                        {it.recommended.length > 0 && <span className="text-slate-500">; recommended {it.recommended.join(', ')}</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {h.sd.retired.length > 0 && <p className="text-[12px] text-slate-500">Crossed out: Google no longer shows rich results for these types.</p>}
              </Block>
            )}

            {d.inspection && (
              <Block title="Google URL Inspection">
                {d.inspection.error ? (
                  <Note tone="error">{d.inspection.error}</Note>
                ) : (
                  <dl className="grid grid-cols-[7.5rem_1fr] gap-x-3 gap-y-1.5">
                    <Row label="Verdict">
                      <Badge className={d.inspection.verdict === 'PASS' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-800 border-rose-200'}>
                        {d.inspection.verdict === 'PASS' ? 'Indexed' : d.inspection.verdict || NA}
                      </Badge>
                    </Row>
                    <Row label="Coverage">{d.inspection.coverageState || NA}</Row>
                    <Row label="Last crawl">
                      {fmtDate(d.inspection.lastCrawlTime)} {d.inspection.crawledAs ? `(${d.inspection.crawledAs.toLowerCase()})` : ''}
                    </Row>
                    <Row label="Google canonical">{d.inspection.googleCanonical || NA}</Row>
                    <Row label="Your canonical">{d.inspection.userCanonical || NA}</Row>
                    <Row label="Fetch / robots">
                      {d.inspection.pageFetchState || NA} / {d.inspection.robotsTxtState || NA}
                    </Row>
                    {d.inspection.rich && (
                      <Row label="Rich results">
                        {d.inspection.rich.verdict}:{' '}
                        {d.inspection.rich.items.map(it => `${it.type}${it.issues.length ? ` (${it.issues.map(x => x.message).join('; ')})` : ''}`).join(', ')}
                      </Row>
                    )}
                    {d.inspection.link && (
                      <Row label="Search Console">
                        <ExtLink href={d.inspection.link}>Open the report</ExtLink>
                      </Row>
                    )}
                  </dl>
                )}
              </Block>
            )}

            {d.psi && (
              <Block title="PageSpeed Insights">
                <div className="grid sm:grid-cols-2 gap-3">
                  <PsiCard label="Mobile" r={d.psi.mobile} />
                  <PsiCard label="Desktop" r={d.psi.desktop} />
                </div>
              </Block>
            )}

            {d.links ? (
              <>
                <div className="grid md:grid-cols-2 gap-6">
                  <Block title="Linked from" right={<span className="text-[12px] text-slate-500">{d.links.in.length < d.links.inTotal ? `${fmtN(d.links.in.length)} of ${fmtN(d.links.inTotal)}` : d.links.inTotal}</span>}>
                    <RichLinks links={d.links.in} onOpenPage={onOpenPage} />
                  </Block>
                  <Block title="Links to (internal)" right={<span className="text-[12px] text-slate-500">{d.links.out.length}</span>}>
                    <RichLinks links={d.links.out} onOpenPage={onOpenPage} />
                  </Block>
                </div>
                {d.links.ext.length > 0 && (
                  <Block title="Links to other websites" right={<span className="text-[12px] text-slate-500">{d.links.ext.length}</span>}>
                    <RichLinks links={d.links.ext} onOpenPage={onOpenPage} />
                  </Block>
                )}
              </>
            ) : (d.inlinks.length > 0 || d.outlinks.length > 0) && (
              <div className="grid md:grid-cols-2 gap-6">
                <Block title="Linked from" right={<span className="text-[12px] text-slate-500">{d.inlinks.length >= 50 ? 'first 50' : d.inlinks.length}</span>}>
                  <LinkList urls={d.inlinks} />
                </Block>
                <Block title="Links to (internal)" right={<span className="text-[12px] text-slate-500">{d.outlinks.length >= 150 ? 'first 150' : d.outlinks.length}</span>}>
                  <LinkList urls={d.outlinks} />
                </Block>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
};

/** Links with their text and position; internal pages open in this window, external ones show whether they work. */
const RichLinks: React.FC<{ links: (NonNullable<AuditPageDetail['links']>['in'][number] | NonNullable<AuditPageDetail['links']>['ext'][number])[]; onOpenPage: (id: number) => void }> = ({ links, onOpenPage }) =>
  links.length === 0 ? (
    <p className="text-xs text-slate-500">None found.</p>
  ) : (
    <ul className="max-h-64 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
      {links.map((l, i) => {
        const [url, text, pos, nofollow, id] = l;
        return (
          <li key={i} className="px-2.5 py-1.5 text-[12px]">
            {id ? (
              <button type="button" className="font-mono break-all text-left text-[#101ec5] hover:underline" onClick={() => onOpenPage(id)}>
                {url}
              </button>
            ) : (
              <span className="font-mono break-all">
                <ExtLink href={url} />
              </span>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-500 mt-0.5">
              <span className="break-words min-w-0">{text ? `"${text}"` : 'no link text'}</span>
              <span className="whitespace-nowrap">{LINK_POS[pos]}</span>
              {nofollow && <span>nofollow</span>}
              {l.length > 5 && <LinkStateBadge state={(l as NonNullable<AuditPageDetail['links']>['ext'][number])[6]} status={(l as NonNullable<AuditPageDetail['links']>['ext'][number])[5]} />}
            </div>
          </li>
        );
      })}
    </ul>
  );

const LinkList: React.FC<{ urls: string[] }> = ({ urls }) =>
  urls.length === 0 ? (
    <p className="text-xs text-slate-500">None found.</p>
  ) : (
    <ul className="max-h-56 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100">
      {urls.map(u => (
        <li key={u} className="px-2.5 py-1.5 text-[12px] font-mono break-all">
          <ExtLink href={u} />
        </li>
      ))}
    </ul>
  );

export const PsiCard: React.FC<{ label: string; r: AuditPsiResult | undefined }> = ({ label, r }) => {
  if (!r) return null;
  if (!r.ok)
    return (
      <div className="p-3 rounded-xl border border-slate-200 text-xs">
        <div className="font-semibold text-slate-800">{label}</div>
        <p className="text-rose-700 mt-1">{r.error || 'Failed'}</p>
      </div>
    );
  const perf = r.scores?.performance ?? null;
  return (
    <div className="p-3 rounded-xl border border-slate-200 text-xs space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold text-slate-800">{label}</span>
        <Badge className={psiTone(perf)}>Performance {perf ?? NA}</Badge>
        <Badge className={psiTone(r.scores?.seo ?? null)}>SEO {r.scores?.seo ?? NA}</Badge>
      </div>
      <dl className="grid grid-cols-3 gap-1 text-[12px]">
        <div>
          <dt className="text-slate-500">LCP (lab)</dt>
          <dd className="font-semibold">{fmtMs(r.lab?.lcpMs)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">TBT (lab)</dt>
          <dd className="font-semibold">{fmtMs(r.lab?.tbtMs)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">CLS (lab)</dt>
          <dd className="font-semibold">{fmtCls(r.lab?.cls)}</dd>
        </div>
      </dl>
      {r.field && (
        <div className="text-[12px] text-slate-600 flex flex-wrap items-center gap-1.5">
          <span>Field ({r.field.scope === 'origin' ? 'whole site' : 'this URL'}):</span>
          <span>LCP {fmtMs(r.field.lcpMs)}</span>
          <RatingBadge r={r.field.lcpCategory} />
          <span>INP {fmtMs(r.field.inpMs)}</span>
          <RatingBadge r={r.field.inpCategory} />
          <span>CLS {fmtCls(r.field.cls)}</span>
          <RatingBadge r={r.field.clsCategory} />
        </div>
      )}
      {r.opportunities && r.opportunities.length > 0 && (
        <ul className="text-[12px] space-y-0.5">
          {r.opportunities.slice(0, 5).map(o => (
            <li key={o.id} className="flex gap-2">
              <span className="text-slate-700 min-w-0">{o.title}</span>
              {o.savingsMs ? <span className="text-slate-500 whitespace-nowrap shrink-0">save {fmtMs(o.savingsMs)}</span> : o.display ? <span className="text-slate-500 shrink-0">{o.display}</span> : null}
            </li>
          ))}
        </ul>
      )}
      {r.seoFailed && r.seoFailed.length > 0 && <p className="text-[12px] text-amber-800">Lighthouse SEO: {r.seoFailed.join('; ')}</p>}
    </div>
  );
};
