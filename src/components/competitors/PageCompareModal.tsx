import React, { useEffect, useState } from 'react';
import { Check, ExternalLink, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import type { CmpPageCompare, CmpPageFacts } from '../../types/competitors';
import { Notice, SourceBadge, Spinner, btnGhost, btnPrimary, input, num, when } from './ui';

const isFacts = (x: any): x is CmpPageFacts => x && !x.error;
const Yes: React.FC<{ v: boolean | undefined }> = ({ v }: { v: boolean | undefined }) => (v ? <Check className="w-4 h-4 text-emerald-600 inline" aria-label="yes" /> : <X className="w-4 h-4 text-slate-400 inline" aria-label="no" />);

/** Side-by-side on-page facts for one gap keyword: the competitor's ranking page and the site's page. */
export const PageCompareModal: React.FC<{ siteId: string; keyword: string; competitor: string; competitorUrl?: string; siteDomain: string; onClose: () => void }> = ({ siteId, keyword, competitor, competitorUrl, siteDomain, onClose }: { siteId: string; keyword: string; competitor: string; competitorUrl?: string; siteDomain: string; onClose: () => void }) => {
  const [d, setD] = useState<CmpPageCompare | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);
  const [siteUrl, setSiteUrl] = useState('');
  const load = async (url?: string) => {
    setBusy(true);
    setErr('');
    try {
      setD(await competitorsApi.pageCompare(siteId, { keyword, competitor, competitorUrl, siteUrl: url || undefined }));
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [keyword, competitor]);
  const s = d && isFacts(d.site) ? d.site : null;
  const c = d && isFacts(d.competitor) ? d.competitor : null;
  type Row = [string, (f: CmpPageFacts) => React.ReactNode, ((f: CmpPageFacts) => number)?, boolean?];
  const rows: Row[] = [
    ['Google position', f => (f === s ? d?.sitePos ?? 'n/a' : d?.competitorPos ?? 'n/a')],
    ['Title', f => <span className="break-words">{f.title || 'n/a'} <span className="text-slate-400">({f.titleLength} chars)</span></span>],
    ['Keyword in title', f => <><Yes v={f.keyword?.inTitle} />{f.keyword?.titleTokens !== null && f.keyword?.titleTokens !== undefined && !f.keyword.inTitle && <span className="text-slate-500 text-[10px] ml-1">{Math.round(f.keyword.titleTokens * 100)}% of words</span>}</>],
    ['Meta description', f => <span className="break-words">{f.description || 'n/a'} <span className="text-slate-400">({f.descriptionLength} chars)</span></span>],
    ['H1', f => f.h1.join(' | ') || 'n/a'],
    ['Keyword in H1', f => <Yes v={f.keyword?.inH1} />],
    ['Keyword in URL', f => <Yes v={f.keyword?.inUrl} />],
    ['Keyword in first 100 words', f => <Yes v={f.keyword?.inFirst100} />],
    ['Exact keyword mentions', f => num(f.keyword?.mentions), f => f.keyword?.mentions || 0],
    ['Words in main content', f => num(f.wordCount), f => f.wordCount],
    ['H2 headings', f => <span title={f.h2.join('\n')}>{f.h2.length}{f.h2.length ? <span className="text-slate-500"> ({f.h2.slice(0, 4).join(' | ')}{f.h2.length > 4 ? ' ...' : ''})</span> : null}</span>, f => f.h2.length],
    ['H3 headings', f => f.h3Count, f => f.h3Count],
    ['Question headings', f => f.questionHeadings, f => f.questionHeadings],
    ['Schema types', f => f.schemaTypes.join(', ') || 'none'],
    ['Lists / tables / videos', f => `${f.lists} / ${f.tables} / ${f.videos}`],
    ['Images (no alt)', f => `${f.images} (${f.imagesNoAlt})`],
    ['Internal / external links', f => `${f.internalLinks} / ${f.externalLinks}`],
    ['Last modified', f => f.modified || 'n/a'],
    ['Indexable', f => (f.noindex ? <span className="text-rose-700 font-semibold">noindex</span> : 'yes')],
    ['Canonical', f => <span className="break-all">{f.canonical || 'none'}</span>],
    ['Download', f => `${num((f.bytes || 0) / 1024)} KB in ${num(f.ms)} ms`]
  ];
  const cell = () => <span className="text-slate-400">n/a</span>;
  const failed = (x: any) => (x && x.error ? <span className="block normal-case font-normal text-rose-700 mt-0.5">{x.url ? <span className="break-all">{x.url}: </span> : null}{x.error}</span> : null);
  return (
    <Modal onClose={onClose} ariaLabel={`Compare pages for ${keyword}`} className="bg-white rounded-2xl shadow-xl w-full max-w-4xl" bodyClassName="p-5">
      <h2 className="font-heading font-bold text-slate-900 pr-8 flex flex-wrap items-center gap-2"><span>Page vs page: {keyword}</span><SourceBadge tag="measured" detail="fetched pages" /></h2>
      <p className="text-xs text-slate-500 mt-1">What each page shows a visitor without running JavaScript. Use it to see what the ranking page covers that yours does not.</p>
      {busy && <div className="mt-4"><Spinner label="Reading both pages..." /></div>}
      {err && <Notice tone="error" className="mt-3">{err}</Notice>}
      {d && !busy && (
        <div className="mt-3 space-y-3">
          {d.siteSource !== 'serp' && d.siteSource !== 'chosen' && <Notice tone="info">Your site is not in the top results for this keyword. Your page was picked from {d.siteSource === 'search_console' ? 'Search Console (the page shown most for this query)' : 'the tracked keyword target URL'}.</Notice>}
          <div className="overflow-x-auto">
            <table className="w-full text-xs min-w-[640px]">
              <thead>
                <tr className="border-b border-slate-200">
                  <th className="text-left p-2 w-40 text-[10px] uppercase text-slate-500">Check</th>
                  <th className="text-left p-2 text-[10px] uppercase text-slate-500">
                    {competitor}
                    {c && <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="block normal-case font-normal text-[#101ec5] break-all">{c.url}<ExternalLink className="w-3 h-3 inline ml-1" /></a>}
                    {!c && failed(d.competitor)}
                  </th>
                  <th className="text-left p-2 text-[10px] uppercase text-slate-500">
                    You ({siteDomain})
                    {s && <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="block normal-case font-normal text-[#101ec5] break-all">{s.url}<ExternalLink className="w-3 h-3 inline ml-1" /></a>}
                    {!s && failed(d.site)}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(([label, render, metric]) => {
                  const weaker = metric && s && c ? metric(s) < metric(c) * 0.7 : false;
                  return (
                    <tr key={label}>
                      <th scope="row" className="text-left p-2 font-semibold text-slate-600 align-top">{label}</th>
                      <td className="p-2 align-top">{c ? render(c) : cell()}</td>
                      <td className={`p-2 align-top ${weaker ? 'bg-amber-50' : ''}`}>{s ? render(s) : cell()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-[11px] text-slate-500">Yellow: your page has less than 70% of the competitor's count. Word counts cover the main content (the &lt;main&gt; or &lt;article&gt; element, else the body without menus and footer). SERP checked {when(d.serpDate)}; pages are cached for 7 days.</p>
          <form className="flex flex-col sm:flex-row gap-2" onSubmit={e => { e.preventDefault(); load(siteUrl.trim()); }}>
            <input className={input} placeholder={`Compare a different page of ${siteDomain} (full URL)`} value={siteUrl} onChange={e => setSiteUrl(e.target.value)} aria-label="Your page URL" />
            <button type="submit" className={`${btnPrimary} whitespace-nowrap`} disabled={!siteUrl.trim()}>Compare this page</button>
            <button type="button" className={btnGhost} onClick={onClose}>Close</button>
          </form>
        </div>
      )}
    </Modal>
  );
};
