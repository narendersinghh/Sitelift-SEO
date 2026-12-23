import React, { useState } from 'react';
import { EyeOff, FlaskConical, Loader2, Plus, TextSearch, Trash2 } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditExtractRule, AuditExtractTest, AuditHiddenRule, AuditStatus } from '../../types/audit';
import { Note, Section, btnGhost, inputCls, selectCls, shortUrl } from './ui';

/** Ready-made rules so nobody has to know CSS selectors for the usual cases. */
const PRESETS: AuditExtractRule[] = [
  { name: 'Price', sel: '[itemprop="price"], .price', get: 'text', attr: '' },
  { name: 'Author', sel: '[rel="author"], [itemprop="author"], .author', get: 'text', attr: '' },
  { name: 'Published', sel: 'meta[property="article:published_time"], article time', get: 'text', attr: '' },
  { name: 'SKU', sel: '[itemprop="sku"], .sku', get: 'text', attr: '' },
  { name: 'Phone links', sel: 'a[href^="tel:"]', get: 'attr', attr: 'href' },
  { name: 'Email links', sel: 'a[href^="mailto:"]', get: 'attr', attr: 'href' },
  { name: 'Video embeds', sel: 'iframe[src*="youtube"], iframe[src*="vimeo"]', get: 'attr', attr: 'src' },
  { name: 'H2 headings', sel: 'h2', get: 'text', attr: '' }
];

export const ExtractRules: React.FC<{ siteId: string; rules: AuditExtractRule[]; readOnly: boolean; onChange: (r: AuditExtractRule[]) => void }> = ({ siteId, rules, readOnly, onChange }) => {
  const [url, setUrl] = useState('/');
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<AuditExtractTest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const edit = (i: number, p: Partial<AuditExtractRule>) => (setTest(null), onChange(rules.map((r, k) => (k === i ? { ...r, ...p } : r))));
  const add = (r: AuditExtractRule) => rules.length < 20 && (setTest(null), onChange([...rules, r]));
  const run = async () => {
    setBusy(true);
    setError(null);
    setTest(null);
    try {
      setTest(await auditApi.testExtract(siteId, url, rules));
    } catch (e) {
      setError(errorMessage(e, 'The test failed.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section icon={TextSearch} title="Data to extract" subtitle="Read prices, authors, dates or anything else from every page. Pick a ready-made rule or write a CSS selector or XPath. The result is listed under Content.">
      {rules.length > 0 && (
        <ul className="space-y-2">
          {rules.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2">
              <input className={inputCls + ' !w-36'} value={r.name} maxLength={60} disabled={readOnly} onChange={e => edit(i, { name: e.target.value })} placeholder="Name" aria-label={`Name of rule ${i + 1}`} />
              <input className={inputCls + ' font-mono !w-auto flex-1 basis-56 min-w-0'} value={r.sel} maxLength={300} disabled={readOnly} onChange={e => edit(i, { sel: e.target.value })} placeholder=".price or //span[@class='price']" aria-label={`Selector of rule ${i + 1}`} spellCheck={false} />
              <select className={selectCls} value={r.get} disabled={readOnly} onChange={e => edit(i, { get: e.target.value as AuditExtractRule['get'] })} aria-label={`What to read, rule ${i + 1}`}>
                <option value="text">Text</option>
                <option value="attr">Attribute</option>
                <option value="html">HTML</option>
              </select>
              {r.get === 'attr' && <input className={inputCls + ' font-mono !w-24'} value={r.attr} disabled={readOnly} onChange={e => edit(i, { attr: e.target.value })} placeholder="href" aria-label={`Attribute of rule ${i + 1}`} />}
              {!readOnly && (
                <button type="button" className={btnGhost + ' !px-2'} onClick={() => (setTest(null), onChange(rules.filter((_, k) => k !== i)))} aria-label={`Remove rule ${r.name || i + 1}`}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              {test && test.rules.length === rules.length && (
                <p className="basis-full text-[12px] text-slate-600 break-words pl-1">
                  {test.values[i]?.length ? <>Found: <strong className="text-slate-900">{test.values[i].join(' | ')}</strong></> : <span className="text-amber-700">Nothing found on this page.</span>}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.filter(p => !rules.some(r => r.name === p.name)).map(p => (
            <button key={p.name} type="button" onClick={() => add({ ...p })} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-slate-200 px-2.5 py-1 text-[12px] font-semibold text-slate-700 hover:bg-slate-50">
              <Plus className="w-3 h-3" /> {p.name}
            </button>
          ))}
          <button type="button" onClick={() => add({ name: '', sel: '', get: 'text', attr: '' })} className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-[#101ec5]/30 text-[#101ec5] px-2.5 py-1 text-[12px] font-semibold hover:bg-[#101ec5]/5">
            <Plus className="w-3 h-3" /> Own rule
          </button>
        </div>
      )}
      {!readOnly && rules.some(r => r.sel.trim()) && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={inputCls + ' !w-auto flex-1 basis-56 min-w-0 font-mono'} value={url} onChange={e => setUrl(e.target.value)} aria-label="Page to test the rules on" placeholder="/products/example" onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), run())} />
          <button type="button" className={btnGhost} onClick={run} disabled={busy}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FlaskConical className="w-3.5 h-3.5" />} Test on this page
          </button>
        </div>
      )}
      {test?.js && <Note tone="warn">This page is built with JavaScript, so its content is not in the HTML and cannot be extracted.</Note>}
      {error && <Note tone="error">{error}</Note>}
    </Section>
  );
};

export const HiddenRules: React.FC<{ siteId: string; rules: AuditHiddenRule[]; readOnly: boolean; onStatus: (s: AuditStatus) => void }> = ({ siteId, rules, readOnly, onStatus }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState('');
  const save = async (next: AuditHiddenRule[]) => {
    setBusy(true);
    setError(null);
    try {
      onStatus(await auditApi.saveHidden(siteId, next));
      setUrl('');
    } catch (e) {
      setError(errorMessage(e, 'Could not save the hidden issues.'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section icon={EyeOff} title="Hidden issues" subtitle='Findings you accept, left out of the results and the score. Hide an issue with "Hide" in the issue itself, or hide everything for a folder here. Changes are saved right away.'>
      {rules.length === 0 ? (
        <p className="text-xs text-slate-500">Nothing is hidden.</p>
      ) : (
        <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
          {rules.map((r, i) => (
            <li key={r.issue + '|' + r.url} className="px-3 py-2 flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 break-words">
                <strong className="text-slate-800">{r.issue ? r.title || r.issue : 'All issues'}</strong> <span className="text-slate-500">{r.url ? <>on <span className="font-mono">{shortUrl(r.url)}</span></> : 'on the whole website'}</span>
              </span>
              {!readOnly && (
                <button type="button" className="text-[#101ec5] font-semibold hover:underline whitespace-nowrap" disabled={busy} onClick={() => save(rules.filter((_, k) => k !== i))}>
                  Show again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <input className={inputCls + ' !w-auto flex-1 basis-56 min-w-0 font-mono'} value={url} onChange={e => setUrl(e.target.value)} placeholder="/tag/*" aria-label="Folder or pattern to hide" onKeyDown={e => e.key === 'Enter' && (e.preventDefault(), url.trim() && save([...rules, { issue: '', url: url.trim() }]))} />
          <button type="button" className={btnGhost} disabled={busy || !url.trim()} onClick={() => save([...rules, { issue: '', url: url.trim() }])}>
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <EyeOff className="w-3.5 h-3.5" />} Hide all issues here
          </button>
        </div>
      )}
      {error && <Note tone="error">{error}</Note>}
    </Section>
  );
};
