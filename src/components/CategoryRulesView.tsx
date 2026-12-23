import React, { useEffect, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { Layers, Plus, Trash2, Edit2, Search, Sparkles, X, Check, FolderTree, Filter, ListChecks, Info, Eye, EyeOff, RotateCcw, ChevronDown } from 'lucide-react';
import { Website, CategoryRule, MatchType, RuleCondition, PageScopeSettings } from '../types';
import { storage } from '../services/storage';
import { th, td, fmt } from './ui/metrics';
import { Modal } from './ui/Modal';
import { CapsuleTabs } from './ui/CapsuleTabs';
import { can } from '../services/permissions';
import { BASE_MAINS, DEFAULT_SCOPE, categoryOptions, classifyPage, ensureSitemap, evaluateRuleMatch, inScope, pathKey, resolveKeywordCategory, ruleConditions, ruleMatchesPage, scopeInfo, scopeOf, scopeVersion, sitemapOf, subscribeScope } from '../services/pageClassify';
import { sitemapApi } from '../services/sitemapPages';

interface CategoryRulesViewProps {
  website: Website;
  onRefresh: () => void;
}

const MATCH_LABELS: Record<MatchType, string> = { contains: 'contains', starts_with: 'starts with', ends_with: 'ends with', exact: 'is exactly', glob: 'wildcard (*)', regex: 'regex', query_param: 'query parameter' };
const regexError = (p: string) => { try { new RegExp(p.trim(), 'i'); return ''; } catch (e: any) { return `Invalid regular expression: ${e?.message || 'it could not be parsed'}.`; } };
const newId = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
const PRESET_KEY = 'sl-hide-rule-presets';

interface Preset { id: string; name: string; level: 'main' | 'sub'; category: string; parent?: string; conditions: RuleCondition[]; description: string }
const inc = (pattern: string, matchType: MatchType = 'contains', field: RuleCondition['field'] = 'url'): RuleCondition => ({ mode: 'include', field, matchType, pattern });
const exc = (pattern: string, matchType: MatchType = 'contains', field: RuleCondition['field'] = 'url'): RuleCondition => ({ mode: 'exclude', field, matchType, pattern });
const PRESETS: Preset[] = [
  { id: 'blog-path', name: 'Blog: /blog/ URLs', level: 'main', category: 'Blog', conditions: [inc('/blog/'), exc('/blog/', 'exact')], description: 'Every URL under /blog/, without the /blog/ list page itself.' },
  { id: 'blog-sitemap', name: 'Blog: URLs in the post sitemap', level: 'main', category: 'Blog', conditions: [inc('post-sitemap', 'contains', 'sitemap'), inc('posts', 'contains', 'sitemap')], description: 'For sites without /blog/ in the URL: pages listed in post-sitemap.xml (Yoast, Rank Math) or wp-sitemap-posts-post.' },
  { id: 'service', name: 'Service pages', level: 'sub', category: 'Service', parent: 'Page', conditions: [inc('/service'), inc('/services/'), exc('/services/', 'exact')], description: 'Pages under /service or /services/ (the list page excluded).' },
  { id: 'location', name: 'Location pages', level: 'sub', category: 'Location', parent: 'Page', conditions: [inc('/location'), inc('/locations/'), inc('/city/')], description: 'City and location landing pages.' },
  { id: 'product', name: 'Product pages', level: 'sub', category: 'Product', parent: 'Page', conditions: [inc('/product/'), inc('/products/'), inc('product-sitemap', 'contains', 'sitemap')], description: 'Shop product pages (URL or product sitemap).' },
  { id: 'company', name: 'Company pages', level: 'sub', category: 'Company', parent: 'Page', conditions: [inc('/about', 'starts_with'), inc('/contact', 'starts_with'), inc('/careers', 'starts_with'), inc('/team', 'starts_with')], description: 'About, contact, careers and team pages.' }
];

type Tab = 'rules' | 'assign' | 'scope';

export const CategoryRulesView: React.FC<CategoryRulesViewProps> = ({ website, onRefresh }) => {
  const canEdit = can('keywords');
  useSyncExternalStore(subscribeScope, scopeVersion, scopeVersion);
  useEffect(() => ensureSitemap(website.id), [website.id]);
  const [showHow, setShowHow] = useState(() => { try { return localStorage.getItem('sitelift_cat_howto') === '1'; } catch { return false; } });
  const toggleHow = () => setShowHow(v => { try { localStorage.setItem('sitelift_cat_howto', v ? '0' : '1'); } catch { /* the choice is just not remembered */ } return !v; });
  const [rules, setRules] = useState<CategoryRule[]>(() => storage.getCategoryRules(website.id));
  useEffect(() => setRules(storage.getCategoryRules(website.id)), [website.id]);
  const reload = () => { setRules(storage.getCategoryRules(website.id)); onRefresh(); };
  const [tab, setTab] = useState<Tab>('rules');
  const [hidePresets, setHidePresets] = useState(() => { try { return localStorage.getItem(PRESET_KEY) === '1'; } catch { return false; } });
  const togglePresets = () => { const v = !hidePresets; setHidePresets(v); try { localStorage.setItem(PRESET_KEY, v ? '1' : '0'); } catch { /* ignore */ } };
  const [toast, setToast] = useState('');
  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(''), 4000); };

  const opts = categoryOptions(website.id);
  const urlRules = rules.filter(r => (r.targetType || 'url') === 'url');
  const kwRules = rules.filter(r => r.targetType === 'keyword' || r.targetType === 'query');
  const nextPriority = () => (rules.length ? Math.max(...rules.map(r => r.priority || 0)) : 0) + 10;

  /* ---------- known pages (sitemap + GA4 + Search Console) ---------- */
  const sm = sitemapApi.peek(website.id);
  const pages = useMemo(() => {
    const m = new Map<string, { path: string; sessions: number; clicks: number }>();
    const add = (raw: string, s = 0, c = 0) => {
      const p = pathKey(raw);
      if (!p.startsWith('/')) return;
      const e = m.get(p) || { path: p, sessions: 0, clicks: 0 };
      e.sessions += s;
      e.clicks += c;
      m.set(p, e);
    };
    (sm?.urls || []).forEach(u => add(u.url));
    storage.getSeoPageMetrics(website.id).forEach(r => add(r.pagePath || r.cleanPath, r.sessions || 0));
    const pd = storage.getSearchExtras(website.id)?.pageDaily?.rows;
    if (pd?.length) pd.forEach(r => add(r[1], 0, r[2]));
    else storage.getGscMetrics(website.id).forEach(g => add(g.pageUrl || g.cleanPath, 0, g.clicks || 0));
    return Array.from(m.values()).sort((a, b) => b.sessions + b.clicks - (a.sessions + a.clicks) || a.path.localeCompare(b.path));
  }, [website.id, sm?.fetchedAt]);

  /* ---------- rule editor ---------- */
  const [edit, setEdit] = useState<CategoryRule | null>(null);
  const [formErr, setFormErr] = useState('');
  const titleId = useId();
  const blankRule = (level: 'main' | 'sub' = 'sub', category = '', target: CategoryRule['targetType'] = 'url'): CategoryRule => ({
    id: newId('rule'), websiteId: website.id, name: '', targetType: target, matchType: 'contains', pattern: '', category, priority: nextPriority(), isActive: true, createdAt: new Date().toISOString(),
    level: target === 'url' ? level : undefined, parent: '', conditions: [inc(target === 'url' ? '/' : '')], matchAll: false
  });
  const openEdit = (r: CategoryRule) => { setFormErr(''); setEdit({ ...r, conditions: ruleConditions(r).map(c => ({ ...c })), level: (r.targetType || 'url') === 'url' ? r.level || 'sub' : undefined }); };
  const setCond = (i: number, patch: Partial<RuleCondition>) => edit && setEdit({ ...edit, conditions: (edit.conditions || []).map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const saveRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    const conds = (edit.conditions || []).filter(c => c.pattern.trim());
    if (!edit.category.trim()) return setFormErr('Give the category a name.');
    if (!conds.some(c => c.mode === 'include') && !edit.urls?.length) return setFormErr('Add at least one include condition.');
    const bad = conds.find(c => c.matchType === 'regex' && regexError(c.pattern));
    if (bad) return setFormErr(regexError(bad.pattern));
    const first = conds.find(c => c.mode === 'include');
    const r: CategoryRule = { ...edit, category: edit.category.trim(), name: edit.name.trim() || `${edit.category.trim()} rule`, conditions: conds, pattern: first?.pattern || '', matchType: first?.matchType || 'contains', parent: edit.level === 'sub' ? edit.parent || '' : undefined };
    storage.saveCategoryRule(r);
    setEdit(null);
    reload();
  };
  const del = (r: CategoryRule) => {
    if (!window.confirm(`Delete the rule "${r.name}" (${r.category})?`)) return;
    storage.deleteCategoryRule(r.id);
    reload();
  };
  const toggle = (r: CategoryRule) => { storage.saveCategoryRule({ ...r, isActive: r.isActive === false }); reload(); };
  const presetAdded = (p: Preset) => rules.some(r => r.preset === p.id);
  const addPreset = (p: Preset) => {
    if (storage.getCategoryRules(website.id).some(r => r.preset === p.id)) return;
    storage.saveCategoryRule({ ...blankRule(p.level, p.category), name: p.name, parent: p.parent || '', conditions: p.conditions, pattern: p.conditions[0].pattern, matchType: p.conditions[0].matchType, preset: p.id });
    reload();
    flash(`Added "${p.name}". Edit or delete it like any other rule.`);
  };

  // Live preview of the rule being edited.
  const preview = useMemo(() => {
    if (!edit || (edit.targetType || 'url') !== 'url') return null;
    const r = { ...edit, conditions: (edit.conditions || []).filter(c => c.pattern.trim()) };
    const hits = pages.filter(p => ruleMatchesPage(r, p.path, p.path, sitemapOf(website.id, p.path)));
    return { count: hits.length, sample: hits.slice(0, 8).map(p => p.path) };
  }, [edit, pages, website.id]);
  const kwPreview = useMemo(() => {
    if (!edit || (edit.targetType || 'url') === 'url') return null;
    const conds = (edit.conditions || []).filter(c => c.pattern.trim());
    const incs = conds.filter(c => c.mode === 'include');
    const kws = storage.getKeywords(website.id).map(k => k.keyword);
    const t = (k: string) => (c: RuleCondition) => evaluateRuleMatch(k, c.pattern, c.matchType);
    const hits = kws.filter(k => incs.length && (edit.matchAll ? incs.every(t(k)) : incs.some(t(k))) && !conds.some(c => c.mode === 'exclude' && t(k)(c)));
    return { count: hits.length, sample: hits.slice(0, 8) };
  }, [edit, website.id]);

  /* ---------- page counts per category ---------- */
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const p of pages) {
      if (!inScope(website.id, p.path).inScope) continue;
      const k = classifyPage(website.id, p.path);
      c.set('main:' + k.main, (c.get('main:' + k.main) || 0) + 1);
      if (k.sub) c.set('sub:' + k.sub, (c.get('sub:' + k.sub) || 0) + 1);
    }
    return c;
  }, [pages, website.id, rules]);

  /* ---------- manual assignment ---------- */
  const [q, setQ] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [showOut, setShowOut] = useState(false);
  const [sel, setSel] = useState<Set<string>>(() => new Set<string>());
  const [target, setTarget] = useState('main:Blog');
  const [newCat, setNewCat] = useState('');
  const [page, setPage] = useState(1);
  const PER = 100;
  const listed = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return pages.filter(p => {
      if (needle && !p.path.toLowerCase().includes(needle)) return false;
      const s = inScope(website.id, p.path);
      if (!showOut && !s.inScope) return false;
      if (catFilter === 'all') return true;
      const k = classifyPage(website.id, p.path);
      return catFilter.startsWith('main:') ? k.main === catFilter.slice(5) : catFilter === 'sub:' ? !k.sub : k.sub === catFilter.slice(4);
    });
  }, [pages, q, catFilter, showOut, website.id, rules]);
  useEffect(() => setPage(1), [q, catFilter, showOut]);
  const shown = listed.slice((page - 1) * PER, page * PER);
  const manualOf = (path: string) => rules.filter(r => r.urls?.includes(path));
  const assign = () => {
    if (!sel.size) return;
    let level: 'main' | 'sub', name: string;
    if (target === 'new-main' || target === 'new-sub') {
      name = newCat.trim();
      if (!name) return flash('Type a name for the new category.');
      level = target === 'new-main' ? 'main' : 'sub';
    } else {
      level = target.startsWith('main:') ? 'main' : 'sub';
      name = target.slice(level === 'main' ? 5 : 4);
    }
    const paths: string[] = Array.from(sel);
    // A page is ticked into one category per level: drop it from other hand-picked lists of the same level.
    storage.getCategoryRules(website.id).filter(r => r.urls?.length && (r.level || 'sub') === level && r.category !== name).forEach(r => {
      const left = r.urls!.filter(u => !sel.has(u));
      if (left.length !== r.urls!.length) storage.saveCategoryRule({ ...r, urls: left });
    });
    const existing = storage.getCategoryRules(website.id).find(r => r.urls && r.preset === 'manual' && (r.level || 'sub') === level && r.category === name);
    if (existing) storage.saveCategoryRule({ ...existing, urls: Array.from(new Set([...(existing.urls || []), ...paths])) });
    else storage.saveCategoryRule({ ...blankRule(level, name), name: `Picked by hand: ${name}`, conditions: [], pattern: '', urls: paths, preset: 'manual', priority: 0 });
    setSel(new Set());
    setNewCat('');
    reload();
    flash(`${paths.length} page${paths.length === 1 ? '' : 's'} put in ${level === 'main' ? 'main' : 'sub'} category "${name}".`);
  };
  const unassign = () => {
    if (!sel.size) return;
    storage.getCategoryRules(website.id).filter(r => r.urls?.length).forEach(r => {
      const left = r.urls!.filter(u => !sel.has(u));
      if (left.length === r.urls!.length) return;
      if (!left.length && r.preset === 'manual') storage.deleteCategoryRule(r.id);
      else storage.saveCategoryRule({ ...r, urls: left });
    });
    setSel(new Set());
    reload();
    flash('Hand-picked categories removed; the rules decide again.');
  };

  /* ---------- scope ---------- */
  const [scope, setScope] = useState<PageScopeSettings>(() => scopeOf(website));
  const [mainsText, setMainsText] = useState((website.mainCategories || []).join(', '));
  const [exclText, setExclText] = useState(scopeOf(website).exclude.join('\n'));
  useEffect(() => { setScope(scopeOf(website)); setMainsText((website.mainCategories || []).join(', ')); setExclText(scopeOf(website).exclude.join('\n')); }, [website.id]);
  const saveScope = () => {
    const exclude = exclText.split('\n').map(s => s.trim()).filter(Boolean);
    const mainCategories = Array.from(new Set(mainsText.split(',').map(s => s.trim()).filter(s => s && !BASE_MAINS.includes(s))));
    storage.saveWebsite({ ...website, pageScope: { ...scope, exclude }, mainCategories, updatedAt: new Date().toISOString() });
    onRefresh();
    flash('Scope saved. Declining pages, All Pages and reports use it now.');
  };
  const info = scopeInfo(website.id);
  const outReasons = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of pages) {
      const s = inScope(website.id, p.path);
      if (s.inScope) continue;
      const l = m.get(s.reason) || [];
      l.push(p.path);
      m.set(s.reason, l);
    }
    return Array.from(m.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [pages, website.id, website.pageScope]);

  /* ---------- tester ---------- */
  const [testUrl, setTestUrl] = useState('');
  const test = useMemo(() => {
    const t = testUrl.trim();
    if (!t) return null;
    const p = pathKey(t);
    const s = inScope(website.id, t);
    const k = classifyPage(website.id, p, /^https?:/i.test(t) ? t : '');
    const smf = sitemapOf(website.id, p);
    const by = (level: 'main' | 'sub') => urlRules.filter(r => r.isActive !== false && (r.level || 'sub') === level).sort((a, b) => (a.urls?.length ? -1 : 0) - (b.urls?.length ? -1 : 0) || a.priority - b.priority).find(r => (level === 'main' || !r.parent || r.parent === k.main) && ruleMatchesPage(r, p, t, smf));
    return { p, s, k, smf, mainRule: by('main'), subRule: by('sub') };
  }, [testUrl, website.id, rules]);

  const condText = (c: RuleCondition) => `${c.mode === 'exclude' ? 'NOT ' : ''}${c.field === 'sitemap' ? 'sitemap file' : 'URL'} ${MATCH_LABELS[c.matchType]} "${c.pattern}"`;
  const ruleRow = (r: CategoryRule) => (
    <li key={r.id} className={`flex items-start gap-2 px-3 py-2 ${r.isActive === false ? 'opacity-50' : ''}`}>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="font-semibold text-slate-900 text-xs">{r.name}</span>
          {r.urls?.length ? <span className="inline-flex whitespace-nowrap shrink-0 text-[11px] px-1.5 rounded bg-amber-50 border border-amber-200 text-amber-800 font-semibold">{r.urls.length} picked by hand</span> : null}
          {r.level === 'sub' && r.parent ? <span className="inline-flex whitespace-nowrap shrink-0 text-[11px] px-1.5 rounded bg-slate-100 text-slate-600">only in {r.parent}</span> : null}
          {r.isActive === false && <span className="inline-flex whitespace-nowrap shrink-0 text-[11px] px-1.5 rounded bg-slate-100 text-slate-600">off</span>}
        </div>
        <div className="text-[11px] text-slate-500 font-mono break-words">
          {ruleConditions(r).length ? ruleConditions(r).filter(c => c.mode !== 'exclude').map(condText).join(r.matchAll ? ' AND ' : ' OR ') : ''}
          {ruleConditions(r).some(c => c.mode === 'exclude') && <span className="text-rose-700"> {ruleConditions(r).filter(c => c.mode === 'exclude').map(condText).join(', ')}</span>}
        </div>
      </div>
      {canEdit && (
        <div className="flex items-center gap-1 shrink-0">
          <button type="button" onClick={() => toggle(r)} className="p-1 rounded text-slate-500 hover:bg-slate-100" title={r.isActive === false ? 'Turn on' : 'Turn off'} aria-label={r.isActive === false ? `Turn on ${r.name}` : `Turn off ${r.name}`}>{r.isActive === false ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}</button>
          <button type="button" onClick={() => openEdit(r)} className="p-1 rounded text-blue-700 hover:bg-blue-50" aria-label={`Edit ${r.name}`}><Edit2 className="w-3.5 h-3.5" /></button>
          <button type="button" onClick={() => del(r)} className="p-1 rounded text-rose-700 hover:bg-rose-50" aria-label={`Delete ${r.name}`}><Trash2 className="w-3.5 h-3.5" /></button>
        </div>
      )}
    </li>
  );
  const group = (title: string, value: string, list: CategoryRule[], note?: string, onAdd?: () => void) => (
    <div key={value} className="border border-slate-200 rounded-xl overflow-hidden bg-white" data-testid={`cat-${value}`}>
      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center gap-2 flex-wrap">
        <span className="font-bold text-slate-900 text-[13px]">{title}</span>
        <span className="inline-flex whitespace-nowrap shrink-0 text-[11px] px-1.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold">{fmt(counts.get(value) || 0)} pages</span>
        {note && <span className="text-[11px] text-slate-500">{note}</span>}
        {canEdit && onAdd && <button type="button" onClick={onAdd} className="ml-auto text-[12px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"><Plus className="w-3 h-3" />Rule</button>}
      </div>
      {list.length ? <ul className="divide-y divide-slate-100">{list.map(ruleRow)}</ul> : <div className="px-3 py-2 text-[12px] text-slate-500">No rules.</div>}
    </div>
  );

  const sortRules = (l: CategoryRule[]) => [...l].sort((a, b) => a.priority - b.priority);
  const mainList = opts.mains;
  const subNames: string[] = Array.from(new Set<string>(urlRules.filter(r => (r.level || 'sub') === 'sub').map(r => r.category)));
  const inpCls = 'px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-blue-500';

  return (
    <div className="space-y-5">
      <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 bg-blue-50 border border-blue-200 rounded-xl text-blue-700"><Layers className="w-5 h-5" /></div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">Page Scope & Categories</h1>
        </div>
        <div className="text-xs text-slate-600 max-w-4xl" data-testid="cat-howto">
          Choose which pages are analysed and sort them into categories.{' '}
          <button type="button" onClick={toggleHow} aria-expanded={showHow} aria-controls="cat-howto-text" className="inline-flex items-center gap-0.5 font-semibold text-[#101ec5] hover:underline">
            How it works<ChevronDown className={`w-3.5 h-3.5 transition-transform ${showHow ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        </div>
        {showHow && <div id="cat-howto-text" className="text-xs text-slate-600 max-w-4xl space-y-1">
          <p>1. <strong>Scope</strong> decides which URLs are analysed: the sitemap URLs (or every URL with data), without checkout, thank-you and donation pages, archives, PDFs and your own exclude patterns. 404 URLs are not in the sitemap, so they drop out too.</p>
          <p>2. Every page gets a <strong>main category</strong>: Page or Blog (or one you add). Blog is detected from /blog/, /news/ or a post sitemap; main rules and pages you tick by hand override it.</p>
          <p>3. A page can also get a <strong>sub category</strong> (Service, Location, Product...): the first sub rule that matches. A sub rule can be limited to one main category.</p>
          <p>Each rule has <strong>include</strong> conditions (any one, or all) and <strong>exclude</strong> conditions that override them. Conditions test the URL or the sitemap file that lists the page. Pages ticked by hand always win.</p>
        </div>}
        <CapsuleTabs label="Section:" value={tab} onChange={setTab} tabs={[{ id: 'rules', label: 'Categories & rules' }, { id: 'assign', label: 'Pick pages by hand' }, { id: 'scope', label: 'Analysis scope' }]} />
      </div>

      {toast && <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800">{toast}</div>}

      {tab === 'rules' && (
        <>
          {!hidePresets ? (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3" data-testid="presets">
              <div className="flex items-center gap-2 flex-wrap">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span className="font-bold text-sm text-slate-900">Quick-start rules</span>
                <span className="text-[12px] text-slate-500">Optional. Add one, then edit or delete it.</span>
                <button type="button" onClick={togglePresets} className="ml-auto text-[12px] font-semibold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1" data-testid="hide-presets"><X className="w-3.5 h-3.5" />Hide</button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {PRESETS.map(p => (
                  <div key={p.id} className="p-3 border border-slate-200 rounded-xl flex flex-col gap-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-xs text-slate-900">{p.name}</span>
                      <span className="inline-flex whitespace-nowrap shrink-0 text-[11px] px-1.5 rounded bg-slate-100 text-slate-600">{p.level === 'main' ? 'main' : 'sub'}</span>
                    </div>
                    <p className="text-[12px] text-slate-500 flex-1">{p.description}</p>
                    {canEdit && <button type="button" disabled={presetAdded(p)} onClick={() => addPreset(p)} className="self-start text-[12px] font-semibold px-2 py-1 rounded-lg bg-blue-50 text-blue-800 hover:bg-blue-100 disabled:bg-emerald-50 disabled:text-emerald-700">{presetAdded(p) ? 'Added' : 'Add'}</button>}
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={togglePresets} className="text-[12px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1" data-testid="show-presets"><Sparkles className="w-3.5 h-3.5" />Show quick-start rules</button>
          )}

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2"><FolderTree className="w-4 h-4 text-blue-700" /><h2 className="font-bold text-sm text-slate-900">Main categories</h2></div>
              {mainList.map(m => group(m, 'main:' + m, sortRules(urlRules.filter(r => r.level === 'main' && r.category === m)), m === 'Page' ? 'every page no main rule claims' : m === 'Blog' && scope.autoBlog ? 'plus auto-detected blog URLs' : undefined, () => setEdit({ ...blankRule('main', m) })))}
              {canEdit && <button type="button" onClick={() => setEdit(blankRule('main', ''))} className="text-[12px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"><Plus className="w-3 h-3" />New main category rule</button>}
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2"><Layers className="w-4 h-4 text-purple-700" /><h2 className="font-bold text-sm text-slate-900">Sub categories</h2></div>
              {subNames.length ? subNames.map(n => group(n, 'sub:' + n, sortRules(urlRules.filter(r => (r.level || 'sub') === 'sub' && r.category === n)), undefined, () => setEdit({ ...blankRule('sub', n) }))) : <div className="text-[12px] text-slate-500 p-3 border border-dashed border-slate-300 rounded-xl">No sub categories yet. Add a rule (for example Service: URL contains /services/) or pick pages by hand.</div>}
              {canEdit && <button type="button" onClick={() => setEdit(blankRule('sub', ''))} className="text-[12px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1" data-testid="new-sub-rule"><Plus className="w-3 h-3" />New sub category rule</button>}
            </div>
          </div>

          <div className="space-y-2">
            <h2 className="font-bold text-sm text-slate-900">Keyword and query categories</h2>
            {kwRules.length ? <ul className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">{sortRules(kwRules).map(ruleRow)}</ul> : <div className="text-[12px] text-slate-500">No keyword rules.</div>}
            {canEdit && (
              <div className="flex gap-3 flex-wrap">
                <button type="button" onClick={() => setEdit(blankRule('sub', '', 'keyword'))} className="text-[12px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"><Plus className="w-3 h-3" />New keyword rule</button>
                <button type="button" onClick={() => {
                  let n = 0;
                  storage.getKeywords(website.id).forEach(k => { const c = resolveKeywordCategory(k.keyword, website.id, k.category || 'General'); if (c !== k.category) { storage.saveKeyword({ ...k, category: c }); n++; } });
                  onRefresh();
                  flash(n ? `${n} tracked keyword${n === 1 ? '' : 's'} re-categorised.` : 'Tracked keywords already match the rules.');
                }} className="text-[12px] font-semibold text-slate-700 hover:underline inline-flex items-center gap-1"><RotateCcw className="w-3 h-3" />Apply to tracked keywords</button>
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <label htmlFor="cat-test" className="font-bold text-sm text-slate-900 block">Test a URL</label>
            <input id="cat-test" value={testUrl} onChange={e => setTestUrl(e.target.value)} placeholder="/services/seo-audit/ or https://..." className={inpCls + ' w-full font-mono'} />
            {test && (
              <div className="text-xs text-slate-700 space-y-0.5" data-testid="cat-test-result">
                <div>Path: <span className="font-mono">{test.p}</span>{test.smf && <> · sitemap: <span className="font-mono">{test.smf.replace(/^https?:\/\/[^/]+/, '')}</span></>}</div>
                <div>Scope: {test.s.inScope ? <span className="text-emerald-700 font-semibold">analysed</span> : <span className="text-rose-700 font-semibold">left out ({test.s.reason})</span>}</div>
                <div>Main category: <strong>{test.k.main}</strong> {test.mainRule ? `(rule "${test.mainRule.name}")` : test.k.main === 'Blog' ? '(auto-detected)' : '(default)'}</div>
                <div>Sub category: <strong>{test.k.sub || 'none'}</strong> {test.subRule ? `(rule "${test.subRule.name}")` : ''}</div>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'assign' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden" data-testid="assign">
          <div className="p-4 space-y-3 border-b border-slate-100">
            <p className="text-xs text-slate-600">Tick pages and put them in a category, for example Blog posts whose URL has no /blog/. Hand-picked pages always keep that category; the rules decide for every other page.</p>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input value={q} onChange={e => setQ(e.target.value)} placeholder="Filter URLs" aria-label="Filter URLs" className={inpCls + ' w-full pl-8'} />
              </div>
              <select value={catFilter} onChange={e => setCatFilter(e.target.value)} aria-label="Show category" className={inpCls}>
                <option value="all">All categories</option>
                <optgroup label="Main">{mainList.map(m => <option key={m} value={'main:' + m}>{m}</option>)}</optgroup>
                <optgroup label="Sub">{subNames.map(n => <option key={n} value={'sub:' + n}>{n}</option>)}<option value="sub:">No sub category</option></optgroup>
              </select>
              <label className="text-xs text-slate-700 inline-flex items-center gap-1.5"><input type="checkbox" checked={showOut} onChange={e => setShowOut(e.target.checked)} />Show URLs outside the scope</label>
            </div>
            {canEdit && (
              <div className="flex items-center gap-2 flex-wrap p-2 bg-slate-50 border border-slate-200 rounded-xl">
                <span className="text-xs font-semibold text-slate-700">{sel.size} selected</span>
                <select value={target} onChange={e => setTarget(e.target.value)} aria-label="Put in category" className={inpCls}>
                  <optgroup label="Main category">{mainList.map(m => <option key={m} value={'main:' + m}>{m}</option>)}<option value="new-main">New main category...</option></optgroup>
                  <optgroup label="Sub category">{subNames.map(n => <option key={n} value={'sub:' + n}>{n}</option>)}<option value="new-sub">New sub category...</option></optgroup>
                </select>
                {(target === 'new-main' || target === 'new-sub') && <input value={newCat} onChange={e => setNewCat(e.target.value)} placeholder="Category name" aria-label="New category name" className={inpCls} />}
                <button type="button" disabled={!sel.size} onClick={assign} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-40" data-testid="assign-btn"><Check className="w-3.5 h-3.5 inline mr-1" />Put in category</button>
                <button type="button" disabled={!sel.size} onClick={unassign} className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-semibold disabled:opacity-40">Remove hand-picked category</button>
                {sel.size > 0 && <button type="button" onClick={() => setSel(new Set())} className="text-xs text-slate-500 underline">Clear</button>}
              </div>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className={th + ' w-8'}>{canEdit && <input type="checkbox" aria-label="Select all shown" checked={shown.length > 0 && shown.every(p => sel.has(p.path))} onChange={e => { const n = new Set(sel); shown.forEach(p => (e.target.checked ? n.add(p.path) : n.delete(p.path))); setSel(n); }} />}</th>
                  <th className={th}>URL</th>
                  <th className={th}>Main</th>
                  <th className={th}>Sub</th>
                  <th className={th + ' text-right'}>Sessions</th>
                  <th className={th + ' text-right'}>Clicks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map(p => {
                  const k = classifyPage(website.id, p.path);
                  const s = inScope(website.id, p.path);
                  const hand = manualOf(p.path);
                  return (
                    <tr key={p.path} className={sel.has(p.path) ? 'bg-blue-50/60' : ''}>
                      <td className={td}>{canEdit && <input type="checkbox" aria-label={`Select ${p.path}`} checked={sel.has(p.path)} onChange={e => { const n = new Set(sel); if (e.target.checked) n.add(p.path); else n.delete(p.path); setSel(n); }} />}</td>
                      <td className={td + ' font-mono break-all'}>{p.path}{!s.inScope && <span className="ml-2 inline-flex whitespace-nowrap shrink-0 font-sans text-[11px] px-1.5 rounded bg-rose-50 border border-rose-200 text-rose-700">{s.reason}</span>}</td>
                      <td className={td}>{k.main}{hand.some(r => r.level === 'main') && <span className="ml-1 inline-flex whitespace-nowrap shrink-0 text-[11px] text-amber-700">(hand)</span>}</td>
                      <td className={td}>{k.sub || <span className="text-slate-400">n/a</span>}{hand.some(r => (r.level || 'sub') === 'sub') && <span className="ml-1 inline-flex whitespace-nowrap shrink-0 text-[11px] text-amber-700">(hand)</span>}</td>
                      <td className={td + ' text-right font-mono'}>{fmt(p.sessions)}</td>
                      <td className={td + ' text-right font-mono'}>{fmt(p.clicks)}</td>
                    </tr>
                  );
                })}
                {!shown.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">No URLs. Read the sitemap on All Pages or sync Google data first.</td></tr>}
              </tbody>
            </table>
          </div>
          {listed.length > PER && (
            <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs">
              <span>{fmt((page - 1) * PER + 1)} to {fmt(Math.min(page * PER, listed.length))} of {fmt(listed.length)}</span>
              <div className="flex gap-2">
                <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)} className="px-2.5 py-1 border border-slate-300 rounded-lg disabled:opacity-40">Previous</button>
                <button type="button" disabled={page * PER >= listed.length} onClick={() => setPage(page + 1)} className="px-2.5 py-1 border border-slate-300 rounded-lg disabled:opacity-40">Next</button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'scope' && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-5 space-y-4 text-xs" data-testid="scope">
          <div className="flex items-start gap-2 text-slate-600"><Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" /><span>GA4 numbers are landing-page sessions from your SEO channels, so checkout or donation success pages only count when a visit starts there. These settings leave such URLs out of Declining pages, All Pages, the pipeline and reports.</span></div>
          <fieldset className="space-y-1.5">
            <legend className="font-bold text-slate-900 mb-1">Which URLs</legend>
            <label className="flex items-center gap-2"><input type="radio" name="src" checked={scope.source === 'sitemap'} onChange={() => setScope({ ...scope, source: 'sitemap' })} />Only URLs in the sitemap {info.sitemapUrls ? `(${fmt(info.sitemapUrls)} URLs)` : '(the sitemap has not been read: every URL counts until it is)'}</label>
            <label className="flex items-center gap-2"><input type="radio" name="src" checked={scope.source === 'all'} onChange={() => setScope({ ...scope, source: 'all' })} />Every URL with GA4 or Search Console data</label>
          </fieldset>
          <fieldset className="space-y-1.5">
            <legend className="font-bold text-slate-900 mb-1">Always leave out</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={scope.conversion} onChange={e => setScope({ ...scope, conversion: e.target.checked })} />Checkout, cart, account, thank-you, order received and donation / payment success pages</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={scope.archives} onChange={e => setScope({ ...scope, archives: e.target.checked })} />Archives: tag, category, author, date and paged lists, feeds, search results</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={scope.files} onChange={e => setScope({ ...scope, files: e.target.checked })} />PDFs, images, documents and other files</label>
          </fieldset>
          <div>
            <label htmlFor="scope-excl" className="font-bold text-slate-900 block mb-1">Also leave out URLs containing (one per line; * wildcard, or /regex/)</label>
            <textarea id="scope-excl" rows={4} value={exclText} onChange={e => setExclText(e.target.value)} placeholder={'/landing/\n/amp/\n/old-campaign-*'} className={inpCls + ' w-full font-mono'} />
          </div>
          <fieldset className="space-y-1.5">
            <legend className="font-bold text-slate-900 mb-1">Main categories</legend>
            <label className="flex items-center gap-2"><input type="checkbox" checked={scope.autoBlog} onChange={e => setScope({ ...scope, autoBlog: e.target.checked })} />Detect Blog pages automatically (/blog/, /news/, /articles/ or a post sitemap)</label>
            <label htmlFor="scope-mains" className="block text-slate-700">Main categories besides Page and Blog (comma separated)</label>
            <input id="scope-mains" value={mainsText} onChange={e => setMainsText(e.target.value)} placeholder="Product, Landing page" className={inpCls + ' w-full'} />
          </fieldset>
          {canEdit && (
            <div className="flex gap-2">
              <button type="button" onClick={saveScope} className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold" data-testid="scope-save">Save scope</button>
              <button type="button" onClick={() => { setScope({ ...DEFAULT_SCOPE }); setExclText(''); }} className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 font-semibold">Defaults</button>
            </div>
          )}
          <div className="pt-3 border-t border-slate-100">
            <div className="font-bold text-slate-900 mb-1 flex items-center gap-1.5"><Filter className="w-3.5 h-3.5" />Left out now (saved settings)</div>
            {outReasons.length ? (
              <ul className="space-y-1" data-testid="scope-out">
                {outReasons.map(([reason, list]) => (
                  <li key={reason}><strong>{reason}</strong>: {fmt(list.length)} <span className="text-slate-500 font-mono break-all">{list.slice(0, 4).join(', ')}{list.length > 4 ? ', ...' : ''}</span></li>
                ))}
              </ul>
            ) : <p className="text-slate-500">Nothing is left out.</p>}
          </div>
        </div>
      )}

      {edit && (
        <Modal onClose={() => setEdit(null)} labelledBy={titleId} className="bg-white border border-slate-200 rounded-2xl max-w-2xl shadow-2xl" bodyClassName="p-5 space-y-4">
          <form onSubmit={saveRule} className="space-y-4 text-xs">
            <h3 id={titleId} className="text-sm font-bold text-slate-900 flex items-center gap-2 pr-8"><ListChecks className="w-4 h-4 text-blue-700" />{rules.some(r => r.id === edit.id) ? 'Edit rule' : 'New rule'}</h3>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="r-target" className="block font-semibold text-slate-700 mb-1">Classifies</label>
                <select id="r-target" value={edit.targetType || 'url'} onChange={e => { const v = e.target.value as CategoryRule['targetType']; setEdit({ ...edit, targetType: v, level: v === 'url' ? edit.level || 'sub' : undefined, conditions: (edit.conditions || []).map(c => ({ ...c, field: 'url' })) }); }} className={inpCls + ' w-full'}>
                  <option value="url">Page URLs</option>
                  <option value="keyword">Tracked keywords</option>
                  <option value="query">Search queries</option>
                </select>
              </div>
              {(edit.targetType || 'url') === 'url' && (
                <div>
                  <label htmlFor="r-level" className="block font-semibold text-slate-700 mb-1">Level</label>
                  <select id="r-level" value={edit.level || 'sub'} onChange={e => setEdit({ ...edit, level: e.target.value as 'main' | 'sub' })} className={inpCls + ' w-full'}>
                    <option value="main">Main category (Page, Blog...)</option>
                    <option value="sub">Sub category (Service, Location...)</option>
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="r-cat" className="block font-semibold text-slate-700 mb-1">Category</label>
                <input id="r-cat" list="r-cat-list" value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value })} placeholder={edit.level === 'main' ? 'Blog' : 'Service'} className={inpCls + ' w-full'} />
                <datalist id="r-cat-list">{(edit.level === 'main' ? mainList : subNames).map(c => <option key={c} value={c} />)}</datalist>
              </div>
              {(edit.targetType || 'url') === 'url' && edit.level === 'sub' && (
                <div>
                  <label htmlFor="r-parent" className="block font-semibold text-slate-700 mb-1">Only for pages in main category</label>
                  <select id="r-parent" value={edit.parent || ''} onChange={e => setEdit({ ...edit, parent: e.target.value })} className={inpCls + ' w-full'}>
                    <option value="">Any main category</option>
                    {mainList.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              )}
              <div>
                <label htmlFor="r-name" className="block font-semibold text-slate-700 mb-1">Rule name (optional)</label>
                <input id="r-name" value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} className={inpCls + ' w-full'} />
              </div>
              <div>
                <label htmlFor="r-prio" className="block font-semibold text-slate-700 mb-1">Order (lower runs first)</label>
                <input id="r-prio" type="number" value={edit.priority} onChange={e => setEdit({ ...edit, priority: Number(e.target.value) || 0 })} className={inpCls + ' w-full font-mono'} />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-slate-900">Conditions</span>
                <label className="inline-flex items-center gap-1.5 text-slate-700">Include when
                  <select value={edit.matchAll ? 'all' : 'any'} onChange={e => setEdit({ ...edit, matchAll: e.target.value === 'all' })} aria-label="Include when" className={inpCls}>
                    <option value="any">any include condition matches</option>
                    <option value="all">all include conditions match</option>
                  </select>
                </label>
              </div>
              {(edit.conditions || []).map((c, i) => (
                <div key={i} className="flex items-center gap-1.5 flex-wrap" data-testid="cond-row">
                  <select value={c.mode} onChange={e => setCond(i, { mode: e.target.value as RuleCondition['mode'] })} aria-label="Include or exclude" className={inpCls + (c.mode === 'exclude' ? ' text-rose-700 font-semibold' : ' text-emerald-700 font-semibold')}>
                    <option value="include">Include</option>
                    <option value="exclude">Exclude</option>
                  </select>
                  {(edit.targetType || 'url') === 'url' && (
                    <select value={c.field} onChange={e => setCond(i, { field: e.target.value as RuleCondition['field'] })} aria-label="Field" className={inpCls}>
                      <option value="url">URL</option>
                      <option value="sitemap">Sitemap file</option>
                    </select>
                  )}
                  <select value={c.matchType} onChange={e => setCond(i, { matchType: e.target.value as MatchType })} aria-label="Match type" className={inpCls}>
                    {(Object.keys(MATCH_LABELS) as MatchType[]).map(m => <option key={m} value={m}>{MATCH_LABELS[m]}</option>)}
                  </select>
                  <input value={c.pattern} onChange={e => setCond(i, { pattern: e.target.value })} aria-label="Pattern" placeholder={c.field === 'sitemap' ? 'post-sitemap' : '/services/'} className={inpCls + ' flex-1 min-w-[140px] font-mono'} />
                  <button type="button" onClick={() => setEdit({ ...edit, conditions: (edit.conditions || []).filter((_, j) => j !== i) })} className="p-1 text-slate-500 hover:text-rose-700" aria-label="Remove condition"><X className="w-3.5 h-3.5" /></button>
                </div>
              ))}
              <div className="flex gap-3">
                <button type="button" onClick={() => setEdit({ ...edit, conditions: [...(edit.conditions || []), inc('')] })} className="text-[12px] font-semibold text-emerald-700 hover:underline">+ Include condition</button>
                <button type="button" onClick={() => setEdit({ ...edit, conditions: [...(edit.conditions || []), exc('')] })} className="text-[12px] font-semibold text-rose-700 hover:underline" data-testid="add-exclude">+ Exclude condition</button>
              </div>
              {edit.urls?.length ? <p className="text-[12px] text-amber-800">Also {edit.urls.length} page{edit.urls.length === 1 ? '' : 's'} picked by hand (change them in "Pick pages by hand").</p> : null}
            </div>

            {(preview || kwPreview) && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl" data-testid="rule-preview">
                <div className="font-semibold text-slate-800">Matches {fmt((preview || kwPreview)!.count)} {preview ? 'known pages' : 'tracked keywords'}</div>
                {(preview || kwPreview)!.sample.length > 0 && <div className="text-[11px] font-mono text-slate-600 break-all">{(preview || kwPreview)!.sample.join(', ')}</div>}
              </div>
            )}
            <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={edit.isActive !== false} onChange={e => setEdit({ ...edit, isActive: e.target.checked })} />Rule is on</label>
            {formErr && <div role="alert" className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 font-semibold">{formErr}</div>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEdit(null)} className="px-4 py-2 bg-slate-100 rounded-xl font-semibold text-slate-700">Cancel</button>
              <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-xl font-bold" data-testid="rule-save">Save rule</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
