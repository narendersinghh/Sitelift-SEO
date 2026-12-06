import React, { useMemo, useState } from 'react';
import { Building2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpFacts, CmpProfile } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { AiSummaryBox } from './AiSummaryBox';
import { summariseCompetitor } from './ai';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Card, Empty, NA, Notice, Pill, SourceBadge, Spinner, btnGhost, btnPrimary, day, num } from './ui';

const cleanDomain = (v: string) => {
  const h = v.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/^www\d?\./, '');
  return /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(h) ? h : '';
};

/** Core Web Vitals thresholds (p75): good / needs improvement / poor. */
const CWV: Record<string, [number, number, (v: number) => string]> = {
  largest_contentful_paint: [2500, 4000, v => `${num(v / 1000, 1)} s`],
  interaction_to_next_paint: [200, 500, v => `${num(v)} ms`],
  cumulative_layout_shift: [0.1, 0.25, v => num(v, 2)],
  first_contentful_paint: [1800, 3000, v => `${num(v / 1000, 1)} s`],
  experimental_time_to_first_byte: [800, 1800, v => `${num(v / 1000, 2)} s`]
};
const Vital: React.FC<{ k: string; v: number | null | undefined }> = ({ k, v }: { k: string; v: number | null | undefined }) => {
  if (v === null || v === undefined) return <span className="text-slate-400">{NA}</span>;
  const [g, p, f] = CWV[k];
  const tone = v <= g ? 'text-emerald-700' : v <= p ? 'text-amber-700' : 'text-rose-700';
  const word = v <= g ? 'good' : v <= p ? 'needs work' : 'poor';
  return <span className={`font-mono font-semibold ${tone}`}>{f(v)} <span className="font-sans font-normal text-xs">({word})</span></span>;
};

const Missing: React.FC<{ why?: string | null; text?: string }> = ({ why, text = NA }: { why?: string | null; text?: string }) => <span className="text-slate-400" title={why || undefined}>{text}</span>;
const yesNo = (v: boolean | null | undefined) => (v === null || v === undefined ? NA : v ? 'yes' : 'no');
const years = (y: number | null | undefined) => (y === null || y === undefined ? '' : ` (${num(y, 1)} years)`);
const sinceYears = (d: string | null | undefined) => {
  if (!d) return '';
  const y = (Date.now() - Date.parse(d)) / (365.25 * 86400000);
  return Number.isFinite(y) && y > 0 ? ` (${num(y, 1)} years)` : '';
};
type F = CmpFacts | undefined;
const reg = (f: F) => f?.domain.registration;

const List: React.FC<{ items?: string[]; max?: number }> = ({ items, max = 6 }: { items?: string[]; max?: number }) =>
  !items || !items.length ? <span className="text-slate-400">{NA}</span> : <span title={items.join('\n')}>{items.slice(0, max).join(' | ')}{items.length > max ? ` (+${items.length - max})` : ''}</span>;

export const ProfilesTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, setData, website, color } = props;
  const [busy, setBusy] = useState<string | null>(null);
  const [progress, setProgress] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const set = data.settings.competitors.map(c => c.domain);
  const business = (website.business?.competitors || []).map(c => ({ raw: c, domain: cleanDomain(c) }));
  const extra = business.filter(b => b.domain && b.domain !== data.siteDomain && !set.includes(b.domain)).map(b => b.domain);
  const unresolved = business.filter(b => !b.domain).map(b => b.raw);
  const domains: string[] = useMemo(() => [data.siteDomain, ...set, ...extra.filter((d, i) => extra.indexOf(d) === i)], [data.siteDomain, set, extra]);
  const [aiFor, setAiFor] = useState(set[0] || '');
  const profiles = data.profiles;
  const anyAuth = data.keys.openPageRank.set || data.keys.ahrefs.set;

  const refreshOne = async (d: string, facts: string[]) => {
    const p = await competitorsApi.refreshProfile(website.id, d);
    setData(x => (x ? { ...x, profiles: { ...x.profiles, [d]: p } } : x));
    try {
      const q = await competitorsApi.refreshFacts(website.id, d);
      setData(x => (x ? { ...x, profiles: { ...x.profiles, [d]: q } } : x));
    } catch (e) {
      facts.push(`${d}: domain facts failed (${errorMessage(e)})`);
    }
  };
  const refresh = async (list: string[]) => {
    setBusy('profiles');
    setErr('');
    setMsg('');
    const failed: string[] = [];
    for (let i = 0; i < list.length; i++) {
      setProgress(`Reading ${list[i]} and its domain facts (${i + 1} of ${list.length})...`);
      try {
        await refreshOne(list[i], failed);
      } catch (e) {
        failed.push(`${list[i]}: ${errorMessage(e)}`);
      }
    }
    setProgress('');
    setBusy(null);
    if (failed.length) setErr(failed.join(' '));
    else setMsg(`Updated ${list.length} profile${list.length > 1 ? 's' : ''}.`);
  };
  const refreshAuthority = async () => {
    setBusy('authority');
    setErr('');
    setMsg('');
    try {
      const r = await competitorsApi.refreshAuthority(website.id);
      setData(x => (x ? { ...x, profiles: { ...x.profiles, ...r.profiles } } : x));
      const bad = [r.result.openPageRank, r.result.ahrefs].filter(x => x && !x.ok).map(x => x!.error);
      if (bad.length) setErr(bad.join(' '));
      else setMsg('Authority scores updated.');
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  type Row = { label: React.ReactNode; tag?: React.ReactNode; get: (p: CmpProfile | undefined, d: string) => React.ReactNode };
  const rows: Row[] = [
    { label: 'Homepage title', tag: <SourceBadge tag="measured" />, get: p => p?.home ? <span className="break-words">{p.home.title || NA}</span> : <span className="text-slate-400">{NA}</span> },
    { label: 'Meta description', get: p => p?.home?.description ? <span className="break-words line-clamp-3">{p.home.description}</span> : <span className="text-slate-400">{NA}</span> },
    { label: 'H1', get: p => <List items={p?.home?.h1} max={2} /> },
    { label: 'Headings (H1 to H3)', get: p => <List items={p?.home?.headings} max={5} /> },
    { label: 'Main navigation', get: p => <List items={p?.home?.nav} max={8} /> },
    { label: 'Homepage words', get: p => (p?.home ? num(p.home.wordCount) : NA) },
    { label: 'Schema types', get: p => <List items={p?.home?.schemaTypes} /> },
    { label: 'Languages (hreflang)', get: p => (p?.home ? (p.home.hreflang ? `${p.home.hreflang} alternates` : 'none') : NA) },
    { label: 'Pages in sitemaps', tag: <SourceBadge tag="measured" />, get: p => !p?.sitemap ? NA : p.sitemap.filesRead === 0 ? <span className="text-slate-500">no sitemap found</span> : <span title={[...p.sitemap.sitemaps, ...p.sitemap.notes].join('\n')}><span className="font-mono font-semibold">{p.sitemap.complete ? '' : 'at least '}{num(p.sitemap.unique)}</span>{p.sitemap.pages !== p.sitemap.unique && <span className="text-slate-500"> ({num(p.sitemap.pages)} listed)</span>}<span className="block text-xs text-slate-500">{p.sitemap.filesRead} file{p.sitemap.filesRead > 1 ? 's' : ''}, via {p.sitemap.found}</span></span> },
    { label: 'Tech', tag: <SourceBadge tag="measured" detail="fingerprint" />, get: p => !p?.tech ? NA : !p.tech.length ? <span className="text-slate-500">nothing recognised</span> : <span className="flex flex-wrap gap-1">{p.tech.map(t => <span key={t.name} title={`${t.category}. Evidence: ${t.evidence}`}><Pill>{t.name}{t.version ? ` ${t.version}` : ''}</Pill></span>)}</span> },
    { label: 'LCP (p75)', tag: <SourceBadge tag="measured" detail="CrUX" />, get: p => (p?.crux?.ok ? <Vital k="largest_contentful_paint" v={p.crux.metrics?.largest_contentful_paint} /> : <span className="text-slate-400" title={p?.crux?.error}>{p?.crux ? 'no field data' : NA}</span>) },
    { label: 'INP (p75)', get: p => (p?.crux?.ok ? <Vital k="interaction_to_next_paint" v={p.crux.metrics?.interaction_to_next_paint} /> : <span className="text-slate-400">{NA}</span>) },
    { label: 'CLS (p75)', get: p => (p?.crux?.ok ? <Vital k="cumulative_layout_shift" v={p.crux.metrics?.cumulative_layout_shift} /> : <span className="text-slate-400">{NA}</span>) },
    { label: 'TTFB (p75)', get: p => (p?.crux?.ok ? <Vital k="experimental_time_to_first_byte" v={p.crux.metrics?.experimental_time_to_first_byte} /> : <span className="text-slate-400">{NA}</span>) },
    { label: 'Open PageRank (0 to 10)', tag: <SourceBadge tag="third_party" detail="Open PageRank" />, get: p => (p?.authority?.openPageRank?.value !== undefined && p.authority.openPageRank.value !== null ? <span className="font-mono font-semibold">{num(p.authority.openPageRank.value, 2)}</span> : <span className="text-slate-400">{NA}</span>) },
    { label: <a href="https://ahrefs.com/" target="_blank" rel="noopener noreferrer" className="underline">Domain Rating by Ahrefs</a>, tag: <SourceBadge tag="third_party" detail="Ahrefs" />, get: p => (p?.authority?.ahrefs?.value !== undefined && p.authority.ahrefs.value !== null ? <span className="font-mono font-semibold">{num(p.authority.ahrefs.value, 0)}</span> : <span className="text-slate-400">{NA}</span>) },
    { label: 'Homepage response', get: p => (p?.home ? <span>{p.home.https ? 'HTTPS' : <span className="text-rose-700">HTTP only</span>}, {num(p.home.ms)} ms, {p.home.bytes < 1024 ? `${num(p.home.bytes)} bytes` : `${num(p.home.bytes / 1024)} KB`}{p.home.redirects.length ? `, ${p.home.redirects.length} redirect${p.home.redirects.length > 1 ? 's' : ''}` : ''}{p.home.noindex ? <span className="text-rose-700">, noindex</span> : ''}</span> : NA) },
    { label: 'Domain registered', tag: <SourceBadge tag="third_party" detail="RDAP" />, get: p => { const r = reg(p?.facts); return !r ? NA : r.ok && r.registeredAt ? <span title={r.registrar ? `Registrar: ${r.registrar}. Source: ${r.source}` : r.source}><span className="font-mono font-semibold">{day(r.registeredAt)}</span>{years(r.ageYears)}</span> : <Missing why={r.error} />; } },
    { label: 'Online since', tag: <SourceBadge tag="third_party" detail="Wayback Machine" />, get: p => { const a = p?.facts?.domain.archive; return !a ? NA : a.ok && a.firstCapture ? <span title="First capture in the Internet Archive"><span className="font-mono font-semibold">{day(a.firstCapture)}</span>{sinceYears(a.firstCapture)}</span> : <Missing why={a.error} text={a.ok ? 'no captures' : NA} />; } },
    { label: 'Domain expires', tag: <SourceBadge tag="third_party" detail="RDAP" />, get: p => { const r = reg(p?.facts); return !r ? NA : r.ok && r.expiresAt ? <span className={r.daysToExpiry !== null && r.daysToExpiry <= 30 ? 'text-amber-700 font-semibold' : ''}><span className="font-mono">{day(r.expiresAt)}</span>{r.daysToExpiry !== null ? ` (in ${num(r.daysToExpiry)} days)` : ''}</span> : <Missing why={r.error} />; } },
    { label: 'TLS certificate', tag: <SourceBadge tag="measured" />, get: p => { const t = p?.facts?.domain.tls; return !t ? NA : t.ok ? <span title={t.issuer ? `Issuer: ${t.issuer}` : undefined}>{t.valid ? 'valid' : <span className="text-rose-700 font-semibold">not valid</span>}{t.daysLeft !== null ? <span className={t.daysLeft <= 21 ? 'text-amber-700 font-semibold' : ''}>, {num(t.daysLeft)} days left</span> : ''}{t.issuer ? <span className="block text-slate-500 truncate">{t.issuer}</span> : null}</span> : <Missing why={t.error} />; } },
    { label: 'IPv6 / DNSSEC', tag: <SourceBadge tag="third_party" detail="DNS over HTTPS" />, get: p => { const d = p?.facts?.domain.dns; return !d ? NA : d.ok ? <span title={d.source}>IPv6 {yesNo(d.ipv6)}, DNSSEC {yesNo(d.dnssec)}</span> : <Missing why={d.error} />; } },
    { label: 'Tranco rank', tag: <SourceBadge tag="third_party" detail="Tranco" />, get: p => { const t = p?.facts?.tranco; return !t ? NA : !t.ok ? <Missing why={t.error} /> : t.rank ? <span title={`Research list of popular domains${t.date ? `, list of ${t.date}` : ''}${t.best ? `. Best rank in the history: ${t.best}` : ''}`}><span className="font-mono font-semibold">#{num(t.rank)}</span>{t.change ? <span className={t.change < 0 ? 'text-emerald-700' : 'text-rose-700'}> ({t.change < 0 ? 'up' : 'down'} {num(Math.abs(t.change))})</span> : ''}</span> : <span className="text-slate-500">not in the top 1 million</span>; } },
    { label: 'Wikidata', tag: <SourceBadge tag="third_party" detail="Wikidata" />, get: p => { const w = p?.facts?.wikidata; return !w ? NA : !w.ok ? <Missing why={w.error} /> : w.entity ? <span><a className="underline text-[#101ec5] font-semibold" href={w.entity.url || `https://www.wikidata.org/wiki/${w.entity.id}`} target="_blank" rel="noopener noreferrer">{w.entity.label || w.entity.id}</a>{w.entity.wikipedias?.length ? <span className="block text-slate-500">{w.entity.wikipedias.length} Wikipedia language{w.entity.wikipedias.length > 1 ? 's' : ''}</span> : null}</span> : <span className="text-slate-500">no entity found</span>; } },
    ...(data.integrations?.webrisk || Object.values(profiles).some(p => p.facts?.webrisk) ? [{ label: 'Google Web Risk', tag: <SourceBadge tag="third_party" detail="Google Web Risk" />, get: (p: CmpProfile | undefined) => { const w = p?.facts?.webrisk; return !w ? NA : !w.ok ? <Missing why={w.error} /> : w.safe ? <span className="text-emerald-700 font-semibold">no threats listed</span> : <span className="text-rose-700 font-semibold">{w.threats.map(x => x.replace(/_/g, ' ').toLowerCase()).join(', ')}</span>; } }] : []),
    { label: 'Checked', get: p => (p?.fetchedAt ? <span>{day(p.fetchedAt)}{p.facts ? <span className="block text-slate-500">facts {day(p.facts.fetchedAt)}</span> : null}</span> : <span className="text-slate-400">not yet</span>) }
  ];

  return (
    <div className="space-y-4">
      <Card
        title="Competitor profiles"
        badge={<Pill>{domains.length} domains</Pill>}
        actions={data.canRun ? (
          <>
            <button type="button" className={btnPrimary} disabled={!!busy} onClick={() => refresh(domains)}><RefreshCw className="w-3.5 h-3.5" />Read all websites</button>
            <button type="button" className={btnGhost} disabled={!!busy || !anyAuth} onClick={refreshAuthority} title={anyAuth ? '' : 'Add an Open PageRank or Ahrefs key in Method and settings'}><ShieldCheck className="w-3.5 h-3.5" />Update authority</button>
          </>
        ) : undefined}
      >
        <p className="text-xs text-slate-500 mb-3">Facts read from each homepage, its sitemaps and the Chrome UX Report (real Chrome users, last 28 days, {data.settings.device === 'desktop' ? 'desktop' : 'phones'}). No live SERP provider is needed. Pages are read without running JavaScript. Domain facts (registration, archive, certificate, DNS, Tranco and Wikidata{data.integrations?.webrisk ? ', Google Web Risk' : ''}) are read at the same time and kept for 7 days.</p>
        {progress && <div className="mb-3"><Spinner label={progress} /></div>}
        {busy === 'authority' && <div className="mb-3"><Spinner label="Asking the authority providers..." /></div>}
        {err && <Notice tone="error" className="mb-3">{err}</Notice>}
        {msg && <Notice tone="ok" className="mb-3">{msg}</Notice>}
        {!data.googleKey && !Object.values(data.profiles).some(p => p.crux?.ok) && <Notice tone="info" className="mb-3">Core Web Vitals need a Google API key with the Chrome UX Report API (Settings &gt; Google &amp; Search APIs).</Notice>}
        {unresolved.length > 0 && <Notice tone="info" className="mb-3">The business profile lists competitors by name ({unresolved.join(', ')}). Add their domains in Setup and run to profile them.</Notice>}
        {domains.length === 1 && <Empty icon={Building2} title="No competitors yet">Add competitor domains in Setup and run, or list them in the project's business profile. Your own site is shown for comparison.</Empty>}
        <div className="overflow-x-auto -mx-4 sm:-mx-5 border-t border-slate-200">
          <table className="w-full text-xs" style={{ minWidth: 200 + domains.length * 190 }}>
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th scope="col" className="text-left px-3 py-2 text-xs uppercase text-slate-500 w-44 sticky left-0 bg-slate-50 z-[1]">Metric</th>
                {domains.map(d => (
                  <th key={d} scope="col" className="text-left px-3 py-2 align-top">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-900 normal-case">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: set.includes(d) || d === data.siteDomain ? color(d) : '#cbd5e1' }} aria-hidden="true" />
                      <span className="truncate" title={d}>{d}</span>
                      {d === data.siteDomain && <Pill tone="blue">You</Pill>}
                      {extra.includes(d) && <Pill title="From the business profile, not in the competitor set">Profile</Pill>}
                    </span>
                    {data.canRun && <button type="button" disabled={!!busy} className="text-xs text-[#101ec5] underline font-semibold mt-1 disabled:opacity-50" onClick={() => refresh([d])}>{profiles[d]?.fetchedAt ? 'Refresh' : 'Read website'}</button>}
                    {profiles[d]?.errors?.map(e => <div key={e} className="text-xs text-rose-700 font-normal normal-case mt-1">{e}</div>)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => (
                <tr key={i}>
                  <th scope="row" className="text-left px-3 py-2 font-semibold text-slate-600 align-top sticky left-0 bg-white z-[1]">
                    <span className="flex flex-wrap items-center gap-1">{r.label}{r.tag}</span>
                  </th>
                  {domains.map(d => <td key={d} className="px-3 py-2 align-top text-slate-800">{r.get(profiles[d], d)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500 mt-3">Sitemap counts are pages the site publishes in its sitemaps, not pages Google has indexed; big sitemaps are read as a stream and stop after 25 seconds or 60 files (then shown as "at least"). Tech is matched against our own fingerprint table with the evidence in each tooltip. Authority scores (Open PageRank, Ahrefs Domain Rating) are third-party link models, not Google signals.</p>
      </Card>

      {set.length > 0 && (
        <Card title="Positioning summary">
          <CapsuleTabs ariaLabel="Competitor for the summary" value={aiFor || set[0]} onChange={setAiFor} tabs={set.map(d => ({ id: d, label: d }))} className="mb-3" />
          <AiSummaryBox
            {...props}
            target={aiFor || set[0]}
            title={`How ${aiFor || set[0]} competes`}
            generate={() => summariseCompetitor(website, data, aiFor || set[0])}
            disabledReason={!profiles[aiFor || set[0]]?.home && !data.analysis ? 'Read the website first so the summary has data to work from.' : undefined}
          />
        </Card>
      )}
    </div>
  );
};
