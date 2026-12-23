import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, FileText, Loader2, Map as MapIcon, RefreshCw } from 'lucide-react';
import type { PageRow, SitemapResult } from '../../services/sitemapPages';

const SOURCE_LABEL: Record<string, string> = {
  robots: 'robots.txt',
  gsc: 'Search Console',
  default: 'common location',
  index: 'sitemap index'
};

const ago = (iso: string) => {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(s)) return 'n/a';
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
};

const exact = (iso: string) => new Date(iso).toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const BADGE = 'inline-flex items-center whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold border';

/** "In sitemap", "In Search", "In GA4" (a page can have several). */
export const SourceBadges: React.FC<{ row: PageRow; nowrap?: boolean }> = ({ row, nowrap }) => (
  <div className={`flex items-center gap-1 ${nowrap ? 'flex-nowrap' : 'flex-wrap'}`}>
    {row.inSitemap && <span className={`${BADGE} bg-[#101ec5]/10 text-[#101ec5] border-[#101ec5]/25`} title={row.sitemap ? `Listed in ${row.sitemap}` : 'Listed in the sitemap'}>In sitemap</span>}
    {row.inSearch && <span className={`${BADGE} bg-emerald-50 text-emerald-800 border-emerald-200`} title="Shown in Google search in the synced Search Console period">In Search</span>}
    {row.inGa4 && <span className={`${BADGE} bg-[#f5d708]/30 text-black border-[#f5d708]`} title="Has GA4 page data (sessions from all channels)">In GA4</span>}
  </div>
);

export const NotSeenBadge: React.FC = () => (
  <span className={`${BADGE} bg-slate-100 text-slate-700 border-slate-300`} title="This page had no impressions in the synced Search Console period">
    Not seen in search
  </span>
);

interface StatusProps {
  data: SitemapResult | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  onRefresh: () => void;
  /** Sitemap URLs after hidden pages are removed. */
  shownCount: number;
}

/** When the sitemap was read, how many URLs and files, errors, and the "Refresh sitemap" button. */
export const SitemapStatus: React.FC<StatusProps> = ({ data, loading, refreshing, error, onRefresh, shownCount }) => {
  const [open, setOpen] = useState(false);
  const files = data?.sitemaps || [];
  const read = files.filter(f => !f.error).length;
  const errors = data?.errors || [];
  return (
    <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-3" aria-live="polite">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="shrink-0 p-2 rounded-xl bg-[#101ec5]/10 text-[#101ec5]">
            <MapIcon className="w-4 h-4" />
          </div>
          <div className="min-w-0 text-xs">
            {refreshing ? (
              <p className="font-bold text-slate-900">Reading the sitemaps. This can take up to 30 seconds.</p>
            ) : loading ? (
              <p className="font-bold text-slate-900">Loading the stored sitemap...</p>
            ) : data?.fetchedAt ? (
              <p className="font-bold text-slate-900">
                {shownCount.toLocaleString()} sitemap URLs from {read} {read === 1 ? 'sitemap' : 'sitemaps'}
              </p>
            ) : (
              <p className="font-bold text-slate-900">The sitemap has not been read yet</p>
            )}
            <p className="text-slate-500 mt-0.5">
              {data?.fetchedAt ? (
                <>
                  Read <span title={exact(data.fetchedAt)}>{ago(data.fetchedAt)}</span> ({exact(data.fetchedAt)}).
                  {data.gsc?.checked ? ' Includes the sitemaps submitted in Search Console.' : ''}
                  {data.truncated ? ' A limit was reached, so the list is incomplete.' : ''}
                </>
              ) : (
                'Sitemaps are found through robots.txt, Search Console and the common locations.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {(files.length > 0 || errors.length > 0) && (
            <button
              type="button"
              onClick={() => setOpen(o => !o)}
              aria-expanded={open}
              className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-300 rounded-xl text-xs font-semibold text-slate-700 flex items-center gap-1.5"
            >
              {errors.length > 0 && <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />}
              <span>{errors.length > 0 ? `${errors.length} ${errors.length === 1 ? 'issue' : 'issues'}, details` : 'Details'}</span>
              {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            className="px-3.5 py-1.5 bg-[#101ec5] hover:bg-blue-800 disabled:opacity-60 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5"
          >
            {refreshing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            <span>{refreshing ? 'Reading sitemap...' : 'Refresh sitemap'}</span>
          </button>
        </div>
      </div>
      {error && (
        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 font-medium" role="alert">
          {error}
        </div>
      )}
      {open && (
        <div className="border-t border-slate-100 pt-3 space-y-2 text-xs">
          {files.length > 0 && (
            <ul className="space-y-1">
              {files.map(f => (
                <li key={f.url} className="flex flex-wrap sm:flex-nowrap items-center gap-x-2 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <a href={f.url} target="_blank" rel="noreferrer" className="font-mono text-slate-800 hover:text-[#101ec5] truncate" title={f.url}>
                    {f.url}
                  </a>
                  <span className="text-slate-500 whitespace-nowrap shrink-0">
                    {f.error ? '' : f.kind === 'index' ? `index of ${f.sitemaps ?? 0}` : `${f.urls.toLocaleString()} URLs`}
                  </span>
                  <span className="text-slate-400 whitespace-nowrap shrink-0">via {SOURCE_LABEL[f.source] || f.source}</span>
                  {f.error && <span className={`${BADGE} bg-rose-50 text-rose-800 border-rose-200`} title={f.error}>{f.error.length > 40 ? f.error.slice(0, 40) + '...' : f.error}</span>}
                </li>
              ))}
            </ul>
          )}
          {errors.filter(e => !files.some(f => f.error && e.startsWith(f.url))).map(e => (
            <p key={e} className="text-amber-800 flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              <span>{e}</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
};

/** Table body text for the Sitemap tab when no sitemap URL is known. */
export const SitemapEmpty: React.FC<{
  data: SitemapResult | null;
  loading: boolean;
  refreshing: boolean;
  domain: string;
  onRefresh: () => void;
  onShowAll: () => void;
}> = ({ data, loading, refreshing, domain, onRefresh, onShowAll }) => {
  if (loading || refreshing) {
    return (
      <div className="flex items-center justify-center gap-2 text-sm text-slate-600">
        <Loader2 className="w-4 h-4 animate-spin text-[#101ec5]" />
        <span>Reading the sitemaps of {domain}...</span>
      </div>
    );
  }
  const checked = data?.checked || [];
  const foundFiles = (data?.sitemaps || []).filter(f => !f.error).length;
  return (
    <div className="max-w-xl mx-auto space-y-3 text-left">
      <div className="w-12 h-12 rounded-2xl bg-[#101ec5]/10 text-[#101ec5] flex items-center justify-center mx-auto">
        <MapIcon className="w-6 h-6" />
      </div>
      <p className="text-sm font-bold text-slate-900 text-center">
        {!data?.fetchedAt ? 'The sitemap has not been read yet' : foundFiles > 0 ? `The sitemaps list no pages on ${data.host || domain}` : `No sitemap found for ${data.host || domain}`}
      </p>
      <p className="text-xs text-slate-500 leading-relaxed text-center">
        {!data?.fetchedAt
          ? 'Click Refresh sitemap to read it now.'
          : 'Add a "Sitemap:" line to robots.txt or submit your sitemap in Search Console, then click Refresh sitemap. The All tab still lists the pages from Search Console and GA4.'}
      </p>
      {checked.length > 0 && (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-3">
          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">Checked locations</p>
          <ul className="space-y-1 text-xs">
            {checked.map(c => (
              <li key={c.url} className="flex flex-col sm:flex-row sm:items-center sm:gap-2 min-w-0">
                <span className="font-mono text-slate-800 break-words sm:truncate" title={c.url}>{c.url}</span>
                <span className="text-slate-500 sm:whitespace-nowrap sm:shrink-0">{c.result}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="flex items-center justify-center gap-2 pt-1">
        <button type="button" onClick={onRefresh} className="px-3.5 py-1.5 bg-[#101ec5] hover:bg-blue-800 text-white rounded-xl text-xs font-bold shadow-xs flex items-center gap-1.5">
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh sitemap</span>
        </button>
        <button type="button" onClick={onShowAll} className="px-3.5 py-1.5 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold border border-slate-300">
          Show all pages
        </button>
      </div>
    </div>
  );
};
