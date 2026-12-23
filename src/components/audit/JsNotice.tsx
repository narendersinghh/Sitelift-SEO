import React, { useState } from 'react';
import { Braces, ChevronDown, ChevronUp } from 'lucide-react';
import type { AuditJsInfo } from '../../types/audit';
import { ExtLink, fmtN, shortUrl } from './ui';

/** Tells the user that the website builds its pages with JavaScript and what they can do about it. */
export const JsNotice: React.FC<{ js: AuditJsInfo; home?: string }> = ({ js, home }) => {
  const most = js.pages >= js.of * 0.5;
  const [open, setOpen] = useState(most);
  return (
    <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 sm:p-5 text-xs text-amber-950 leading-relaxed" aria-label="JavaScript website">
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-xl bg-amber-200/70 shrink-0">
          <Braces className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-heading text-sm font-bold">
            {most ? 'This website is built with JavaScript' : `${fmtN(js.pages)} ${js.pages === 1 ? 'page is' : 'pages are'} built with JavaScript`}
            {js.fw ? ` (${js.fw})` : ''}
          </h2>
          <p className="mt-1">
            On {fmtN(js.pages)} of {fmtN(js.of)} pages the content is added in the browser, so their HTML is almost empty. This audit reads the HTML as served: status codes, redirects, sitemaps, speed and domain
            checks are complete, but texts, headings and links of these pages could not be judged and are left out of the score.
          </p>
          <button type="button" aria-expanded={open} className="mt-2 inline-flex items-center gap-1 font-semibold underline-offset-2 hover:underline" onClick={() => setOpen(o => !o)}>
            What you can do {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {open && (
            <div className="mt-2 grid md:grid-cols-3 gap-3">
              <div className="rounded-xl bg-white/70 border border-amber-200 p-3">
                <div className="font-bold">See what Google sees</div>
                <p className="mt-1">
                  Open a page, choose "View page source" and look for its text. For your own website, URL Inspection in Search Console shows the rendered page. The{' '}
                  <ExtLink href="https://search.google.com/test/rich-results">Rich Results Test</ExtLink> does it for any public page.
                </p>
              </div>
              <div className="rounded-xl bg-white/70 border border-amber-200 p-3">
                <div className="font-bold">Audit it with a rendering crawler</div>
                <p className="mt-1">
                  These open pages in a real browser: <ExtLink href="https://www.screamingfrog.co.uk/seo-spider/">Screaming Frog</ExtLink> (JavaScript rendering, paid licence),{' '}
                  <ExtLink href="https://github.com/PhialsBasement/LibreCrawl">LibreCrawl</ExtLink> (free, runs on your computer) or Sitebulb.
                </p>
              </div>
              <div className="rounded-xl bg-white/70 border border-amber-200 p-3">
                <div className="font-bold">Fix it at the source</div>
                <p className="mt-1">Ask the developer for server-side rendering, static generation or prerendering, so the text is in the HTML. Search engines and AI assistants then read it directly, and this audit becomes complete.</p>
              </div>
            </div>
          )}
          {js.samples.length > 0 && !most && <p className="mt-2 text-amber-900">For example: {js.samples.slice(0, 3).map(u => shortUrl(u, home)).join(', ')}</p>}
        </div>
      </div>
    </section>
  );
};
