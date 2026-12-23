import React, { useEffect, useRef, useState } from 'react';
import { Archive, Check, Copy, Globe2, History, Loader2, Lock, RefreshCw, Server, ShieldCheck, X } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditDomainResponse, AuditLostRow, DomainFactPart } from '../../types/audit';
import { Badge, NA, Note, Section, btnGhost, card, fmtDate, fmtN, shortUrl, tdCls, thCls } from './ui';

type SourceKind = 'measured' | 'third_party';
const SOURCE: Record<SourceKind, { label: string; cls: string; title: string }> = {
  measured: { label: 'Measured', cls: 'bg-emerald-50 text-emerald-800 border-emerald-200', title: 'Measured by Sitelift from its server' },
  third_party: { label: 'Third party', cls: 'bg-violet-50 text-violet-800 border-violet-200', title: 'From a named public data source' }
};
const Source: React.FC<{ kind: SourceKind; text: string }> = ({ kind, text }) => (
  <span title={SOURCE[kind].title} className={`inline-flex items-center whitespace-nowrap shrink-0 rounded-full border px-1.5 py-px text-[11px] font-semibold ${SOURCE[kind].cls}`}>
    {SOURCE[kind].label}: {text}
  </span>
);

const YesNo: React.FC<{ v: boolean | null | undefined; good?: boolean }> = ({ v, good = true }) =>
  v === null || v === undefined ? (
    <span className="text-slate-500">{NA}</span>
  ) : (
    <span className={`inline-flex items-center gap-1 font-semibold ${v === good ? 'text-emerald-700' : 'text-amber-800'}`}>
      {v ? <Check className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
      {v ? 'Yes' : 'No'}
    </span>
  );

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 border-b border-slate-100 last:border-0">
    <dt className="text-[12px] text-slate-500 shrink-0">{label}</dt>
    <dd className="text-xs text-slate-800 text-right min-w-0 break-words">{children}</dd>
  </div>
);

const days = (n: number | null | undefined) => (n === null || n === undefined ? NA : `${fmtN(n)} ${Math.abs(n) === 1 ? 'day' : 'days'}`);

const PartCard: React.FC<{ icon: React.FC<{ className?: string }>; title: string; part?: DomainFactPart; source: React.ReactNode; children: React.ReactNode }> = ({ icon: Icon, title, part, source, children }) => (
  <div className={`${card} p-4 space-y-2 min-w-0`}>
    <div className="flex flex-wrap items-center gap-2">
      <Icon className="w-4 h-4 text-[#101ec5] shrink-0" />
      <h3 className="font-heading text-sm font-bold text-slate-900">{title}</h3>
      {source}
    </div>
    {!part ? (
      <p className="text-xs text-slate-500">{NA}: not checked in this audit.</p>
    ) : !part.ok ? (
      <p className="text-xs text-slate-500">
        {NA}: {part.error || 'unavailable'}
      </p>
    ) : (
      <dl>{children}</dl>
    )}
  </div>
);

/** Domain health (registration, DNS, certificate, security headers) and Lost URLs of one audit run. */
export const DomainTab: React.FC<{
  siteId: string;
  run?: string;
  version: number;
  home?: string;
  lostEnabled: boolean;
  /** The Lost URLs check of this run may be retried (latest run, user may run audits, no audit running). */
  canRetryLost?: boolean;
  /** Called after a retry finished (the score and issues of the latest audit may have changed). */
  onLostRetried?: () => void;
}> = ({ siteId, run, version, home, lostEnabled, canRetryLost, onLostRetried }) => {
  const [d, setD] = useState<AuditDomainResponse | null>(null);
  const [rows, setRows] = useState<AuditLostRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryNote, setRetryNote] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    []
  );

  /** Retry only the Lost URLs check: each call works for about 40 s; call again until the server says done. */
  const retryLost = async () => {
    setRetrying(true);
    setRetryError(null);
    setRetryNote(null);
    try {
      for (let i = 0; i < 400 && alive.current; i++) {
        const r = await auditApi.lostRetry(siteId);
        if (!alive.current) return;
        if (r.busy) {
          setRetryNote('Waiting for another audit step of this website to finish.');
          await new Promise(res => setTimeout(res, 4000));
          continue;
        }
        setRetryNote(r.note || null);
        if (r.done) break;
        if (r.waitUntil) await new Promise(res => setTimeout(res, Math.min(15000, Math.max(1000, r.waitUntil! * 1000 - Date.now()))));
      }
      if (!alive.current) return;
      setReloadKey(k => k + 1);
      onLostRetried?.();
    } catch (e) {
      if (alive.current) setRetryError(errorMessage(e, 'The Lost URLs check could not be retried.'));
    } finally {
      if (alive.current) {
        setRetrying(false);
        setRetryNote(null);
      }
    }
  };

  useEffect(() => {
    let off = false;
    setError(null);
    Promise.all([auditApi.domain(siteId, run), auditApi.lost(siteId, run)])
      .then(([a, b]) => {
        if (off) return;
        setD(a);
        setRows(b.rows);
      })
      .catch(e => !off && setError(errorMessage(e, 'Could not load the domain health data.')));
    return () => {
      off = true;
    };
  }, [siteId, run, version, reloadKey]);

  if (error) return <Note tone="error">{error}</Note>;
  if (!d || !rows)
    return (
      <div className={`${card} p-8 flex items-center justify-center gap-2 text-sm text-slate-500`} role="status">
        <Loader2 className="w-4 h-4 animate-spin" /> Loading domain health…
      </div>
    );

  const f = d.data;
  const reg = f?.registration;
  const dns = f?.dns;
  const tls = f?.tls;
  const hd = f?.headers;
  const lost = d.lost;

  const redirectRules = rows
    .filter(r => r.suggest)
    .map(r => {
      try {
        const from = new URL(r.url);
        const to = new URL(r.suggest as string);
        // mod_alias matches the path only (no query string); skip a suggestion that would point at itself
        return from.pathname === to.pathname ? '' : `Redirect 301 ${from.pathname} ${to.pathname}${to.search}`;
      } catch {
        return '';
      }
    })
    .filter(Boolean)
    .join('\n');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(redirectRules);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy the redirect rules:', redirectRules);
    }
  };

  return (
    <div className="space-y-5">
      <Section
        icon={ShieldCheck}
        title="Domain health"
        subtitle={
          f ? (
            <>
              {f.host}
              {f.apex && f.apex !== f.host ? ` (registered domain ${f.apex})` : ''}. Checked {fmtDate(f.fetchedAt)}
              {f.cached ? ', from the 7-day cache' : ''}. Email records (SPF, DMARC) and security headers are not ranking factors and are not scored.
            </>
          ) : undefined
        }
      >
        {!f ? (
          <Note>This audit has no domain health data. It was made before the check existed; run the audit again.</Note>
        ) : (
          <div className="md:columns-2 gap-3 -mb-3 [&>*]:mb-3 [&>*]:break-inside-avoid">
            <PartCard icon={Globe2} title="Registration" part={reg} source={<Source kind="third_party" text={reg?.ok ? reg.source.replace(/^RDAP \((.*)\)$/, 'RDAP, $1') : 'RDAP'} />}>
              <Row label="Registered">
                {reg?.registeredAt ? `${fmtDate(reg.registeredAt, false)}${reg.ageYears !== null && reg.ageYears !== undefined ? ` (${fmtN(reg.ageYears, 1)} years)` : ''}` : NA}
              </Row>
              <Row label="Expires">
                {reg?.expiresAt ? (
                  <span className={reg.daysToExpiry !== null && reg.daysToExpiry !== undefined && reg.daysToExpiry <= 30 ? 'text-rose-700 font-semibold' : ''}>
                    {fmtDate(reg.expiresAt, false)} (in {days(reg.daysToExpiry)})
                  </span>
                ) : (
                  NA
                )}
              </Row>
              <Row label="Registrar">{reg?.registrar || NA}</Row>
              <Row label="Name servers">{reg?.nameservers?.length ? reg.nameservers.slice(0, 4).join(', ') : NA}</Row>
            </PartCard>

            <PartCard icon={Lock} title="TLS certificate" part={tls} source={<Source kind="measured" text="TLS connection" />}>
              <Row label="Valid">
                <YesNo v={tls?.valid ?? null} />
              </Row>
              <Row label="Issuer">{tls?.issuer || NA}</Row>
              <Row label="Valid until">
                {tls?.validTo ? (
                  <span className={tls.daysLeft !== null && tls.daysLeft !== undefined && tls.daysLeft <= 21 ? 'text-rose-700 font-semibold' : ''}>
                    {fmtDate(tls.validTo, false)} (in {days(tls.daysLeft)})
                  </span>
                ) : (
                  NA
                )}
              </Row>
              <Row label="Covers this host">
                <YesNo v={tls?.hostMatch ?? null} />
              </Row>
              {tls?.verifyError && <Row label="Verification">{tls.verifyError}</Row>}
            </PartCard>

            <PartCard icon={Server} title="DNS" part={dns} source={<Source kind="third_party" text={dns?.ok ? dns.source.replace(/^DNS over HTTPS \((.*)\)$/, '$1') : 'DNS over HTTPS'} />}>
              <Row label="IPv4 (A)">{dns?.a?.length ? dns.a.slice(0, 3).join(', ') : NA}</Row>
              <Row label="IPv6 (AAAA)">
                <YesNo v={dns?.ipv6 ?? null} />
              </Row>
              <Row label="DNSSEC">
                <YesNo v={dns?.dnssec ?? null} />
              </Row>
              <Row label="CAA (allowed certificate issuers)">{dns?.caa === null || dns?.caa === undefined ? NA : dns.caa.length ? dns.caa.slice(0, 3).join(', ') : 'None (any issuer may sign)'}</Row>
              <Row label="Mail servers (MX)">{dns?.mx === null || dns?.mx === undefined ? NA : dns.mx.length ? dns.mx.slice(0, 3).join(', ') : 'None'}</Row>
              <Row label="SPF">
                {!dns?.spf ? NA : dns.spf.found ? <span className="font-mono text-[12px] break-all">{dns.spf.record}</span> : <YesNo v={false} />}
              </Row>
              <Row label="DMARC">
                {!dns?.dmarc ? NA : dns.dmarc.found ? `Policy ${dns.dmarc.policy || NA}` : <YesNo v={false} />}
              </Row>
              {!!dns?.partialErrors?.length && <Row label="Not answered">{dns.partialErrors.join('; ')}</Row>}
            </PartCard>

            <PartCard icon={ShieldCheck} title="Security headers" part={hd} source={<Source kind="measured" text="home page" />}>
              {(hd?.checks || []).map(c => (
                <Row key={c.id} label={c.label}>
                  {c.ok === null ? (
                    <span className="text-slate-500">{NA}{c.note ? `: ${c.note.toLowerCase()}` : ''}</span>
                  ) : c.ok ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                      <Check className="w-3.5 h-3.5" /> Present
                    </span>
                  ) : (
                    <span className={c.optional ? 'text-slate-500' : 'text-amber-800 font-semibold'}>{c.note || 'Missing'}</span>
                  )}
                </Row>
              ))}
              {hd?.url && <Row label="Checked URL">{shortUrl(hd.url)}</Row>}
            </PartCard>

            <PartCard icon={Archive} title="Web archive" part={f.archive} source={<Source kind="third_party" text="Wayback Machine" />}>
              <Row label="First archived">{f.archive?.firstCapture ? fmtDate(f.archive.firstCapture, false) : NA}</Row>
            </PartCard>
          </div>
        )}
      </Section>

      <Section
        icon={History}
        title="Lost URLs"
        badge={<Source kind="third_party" text="Wayback Machine" />}
        subtitle="Pages that answered 200 when the Wayback Machine archived them and now return 404, 410 or fail without a redirect. Other websites may still link to them: redirect each one to the closest live page."
        right={
          redirectRules ? (
            <button type="button" className="inline-flex items-center gap-1 text-xs font-semibold text-[#101ec5] hover:underline" onClick={copy}>
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy as .htaccess redirects'}
            </button>
          ) : undefined
        }
      >
        {!lostEnabled && !lost?.checked ? (
          <Note>The Lost URLs check is turned off in the audit settings.</Note>
        ) : !lost ? (
          <Note>This audit has no Lost URLs data. It was made before the check existed; run the audit again.</Note>
        ) : retrying ? (
          <div className="flex items-start gap-2 text-xs text-slate-600" role="status">
            <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#101ec5]" />
            <span>
              Reading archived URLs from the Wayback Machine and checking them live. archive.org can be slow, so this may take a minute or two.
              {retryNote ? ` ${retryNote}` : ''}
            </span>
          </div>
        ) : lost.skipped === 'unavailable' ? (
          <div className="space-y-2">
            <Note>
              {(lost.error || 'The Wayback Machine (web.archive.org) did not answer.').replace(/\.?$/, '.')} {lost.retried ? 'A retry after the audit got no answer either. ' : ''}
              archive.org is sometimes slow or busy; this does not affect the rest of the audit.{' '}
              {canRetryLost ? 'You can retry this check now, without running the whole audit again.' : 'The check runs again with the next audit.'}
            </Note>
            {retryError && <Note tone="error">{retryError}</Note>}
            {canRetryLost && (
              <button type="button" onClick={retryLost} className={btnGhost}>
                <RefreshCw className="w-3.5 h-3.5" /> Retry the Lost URLs check
              </button>
            )}
          </div>
        ) : lost.skipped === 'stopped' ? (
          <Note>The audit was stopped early, so lost URLs were not checked.</Note>
        ) : lost.skipped === 'sitemap' || lost.skipped === 'list' ? (
          <Note>Lost URLs are checked in an audit of the whole website, because the crawl has to know all pages first.</Note>
        ) : lost.skipped === 'off' ? (
          <Note>The Lost URLs check was turned off for this audit.</Note>
        ) : (
          <>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-600">
              <span>Archived URLs read: {fmtN(lost.archived)}</span>
              <span>Not found by the crawl: {fmtN(lost.candidates)}</span>
              <span>Checked live: {fmtN(lost.checked)}</span>
              {!!lost.cut && <span className="text-amber-700">Not checked, the website asked to slow down: {fmtN(lost.cut)}</span>}
              <span className="font-semibold text-slate-800">Lost: {fmtN(lost.found)}</span>
            </div>
            {lost.candidates > lost.checked && <p className="text-[12px] text-slate-500">Only the {fmtN(lost.checked)} most recently archived URLs were checked, to keep the audit polite.</p>}
            {!rows.length ? (
              <Note tone="ok">No lost URLs: every checked archived URL still answers or redirects.</Note>
            ) : (
              <div className="overflow-x-auto -mx-4 sm:-mx-5">
                <table className="w-full text-xs min-w-[640px]">
                  <thead className="bg-slate-50 border-y border-slate-100">
                    <tr>
                      <th className={thCls}>Archived URL</th>
                      <th className={thCls}>Now</th>
                      <th className={thCls}>Last archived</th>
                      <th className={thCls}>Suggested redirect</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map(r => (
                      <tr key={r.url}>
                        <td className={`${tdCls} break-all`}>
                          <a href={r.url} target="_blank" rel="noopener noreferrer nofollow" className="text-slate-800 hover:text-[#101ec5] hover:underline">
                            {shortUrl(r.url, home)}
                          </a>
                        </td>
                        <td className={`${tdCls} whitespace-nowrap`}>
                          {r.status ? (
                            <Badge className="bg-rose-50 text-rose-800 border-rose-200">{r.status}</Badge>
                          ) : (
                            <span className="text-slate-500" title={r.error}>
                              Failed
                            </span>
                          )}
                        </td>
                        <td className={`${tdCls} whitespace-nowrap text-slate-600`}>{r.archived ? fmtDate(r.archived, false) : NA}</td>
                        <td className={`${tdCls} break-all`}>{r.suggest ? shortUrl(r.suggest, home) : NA}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Section>
    </div>
  );
};
