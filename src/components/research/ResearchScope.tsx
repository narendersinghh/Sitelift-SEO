import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, ChevronDown, ChevronUp, FolderKanban, Globe, Loader2, Plus, Search, Trash2 } from 'lucide-react';
import type { Website } from '../../types';
import type { ResearchScopeKind, ResearchTarget } from '../../types/targets';
import { targetsApi, targetAsWebsite } from '../../services/targetsApi';
import { errorMessage } from '../../services/api';
import { getResearchScope, setResearchScope } from '../../utils/router';
import { CapsuleTabs } from '../ui/CapsuleTabs';
import { Badge, Note, ago, btnGhost, btnPrimary, card, inputCls, plural, scoreTone } from '../audit/ui';

export type ResearchModuleId = 'audit' | 'competitors' | 'market';

const MODULE_TEXT: Record<ResearchModuleId, { action: string; intro: string }> = {
  audit: { action: 'Audit', intro: 'Crawl any public website, check technical SEO, speed and domain health, keep every audit to compare progress, and download reports. Useful for prospects and pitches.' },
  competitors: { action: 'Analyse', intro: 'Research the competitors of any public website, for example a prospect before the first meeting.' },
  market: { action: 'Analyse', intro: 'Look at demand and topic opportunities for any website, without making it a project.' }
};

const memoryKey = (m: ResearchModuleId) => `sitelift_research_scope_${m}`;
const remembered = (m: ResearchModuleId): { scope?: ResearchScopeKind; target?: string } => {
  try {
    const v = JSON.parse(localStorage.getItem(memoryKey(m)) || 'null');
    return v && (v.scope === 'any' || v.scope === 'project') ? { scope: v.scope, target: typeof v.target === 'string' ? v.target : undefined } : {};
  } catch {
    return {};
  }
};
const remember = (m: ResearchModuleId, scope: ResearchScopeKind, target?: string) => {
  try {
    localStorage.setItem(memoryKey(m), JSON.stringify({ scope, target }));
  } catch {
    /* storage full or blocked */
  }
};

/** Country and language choices for the "Analyse a website" form (free text is accepted by the API too). */
const COUNTRIES: [string, string][] = [
  ['US', 'United States'], ['GB', 'United Kingdom'], ['CA', 'Canada'], ['AU', 'Australia'], ['IE', 'Ireland'], ['NZ', 'New Zealand'], ['IN', 'India'], ['DE', 'Germany'],
  ['AT', 'Austria'], ['CH', 'Switzerland'], ['FR', 'France'], ['BE', 'Belgium'], ['NL', 'Netherlands'], ['ES', 'Spain'], ['IT', 'Italy'], ['PT', 'Portugal'], ['SE', 'Sweden'],
  ['NO', 'Norway'], ['DK', 'Denmark'], ['FI', 'Finland'], ['PL', 'Poland'], ['CZ', 'Czechia'], ['BR', 'Brazil'], ['MX', 'Mexico'], ['AR', 'Argentina'], ['ZA', 'South Africa'],
  ['AE', 'United Arab Emirates'], ['SA', 'Saudi Arabia'], ['SG', 'Singapore'], ['JP', 'Japan'], ['KR', 'South Korea'], ['PH', 'Philippines'], ['ID', 'Indonesia'], ['MY', 'Malaysia'], ['NG', 'Nigeria']
];
const LANGUAGES: [string, string][] = [
  ['en', 'English'], ['de', 'German'], ['fr', 'French'], ['es', 'Spanish'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['sv', 'Swedish'], ['no', 'Norwegian'],
  ['da', 'Danish'], ['fi', 'Finnish'], ['pl', 'Polish'], ['cs', 'Czech'], ['ja', 'Japanese'], ['ko', 'Korean'], ['ar', 'Arabic'], ['hi', 'Hindi'], ['id', 'Indonesian'], ['tr', 'Turkish']
];

const splitList = (s: string) => s.split(/[\n,]+/).map(x => x.trim()).filter(Boolean);

/**
 * Wraps a research module view (Site audit, Competitors, Market) with two scopes:
 * "This project" renders the view for the active project, "Any website" lets the user pick or add a research
 * website and renders the same view with targetAsWebsite(target). The scope and target are kept in the URL hash
 * (`?scope=any&target=ext-...`) and remembered per module. Without an active project the page starts on "Any website".
 */
export const ResearchScope: React.FC<{
  module: ResearchModuleId;
  title: string;
  project?: Website;
  children: (website: Website) => React.ReactNode;
}> = ({ module, title, project, children }) => {
  const initial = useMemo(() => {
    const url = getResearchScope();
    const mem = remembered(module);
    let scope: ResearchScopeKind = url.scope || mem.scope || (project ? 'project' : 'any');
    if (!project) scope = 'any';
    return { scope, target: url.target || (url.scope ? undefined : mem.target) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module]);
  const [scope, setScope] = useState<ResearchScopeKind>(initial.scope);
  const [targetId, setTargetId] = useState<string | undefined>(initial.target);
  const [targets, setTargets] = useState<ResearchTarget[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [maxPerUser, setMaxPerUser] = useState(100);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Keep the URL and the per-module memory in step with the chosen scope.
  useEffect(() => {
    setResearchScope(scope, scope === 'any' ? targetId : undefined);
    remember(module, scope, targetId);
  }, [scope, targetId, module]);

  // Choosing another project in the header means "show me this project".
  const prevProject = useRef(project?.id);
  useEffect(() => {
    if (project?.id && prevProject.current && project.id !== prevProject.current) setScope('project');
    if (!project) setScope('any');
    prevProject.current = project?.id;
  }, [project?.id, project]);

  const load = useCallback(async () => {
    try {
      const r = await targetsApi.list();
      setTargets(r.targets);
      setCanCreate(r.canCreate);
      setMaxPerUser(r.maxPerUser);
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e, 'Could not load the research websites.'));
      setTargets(t => t || []);
    }
  }, []);
  useEffect(() => {
    if (scope === 'any' && targets === null) load();
  }, [scope, targets, load]);

  const target = targetId && targets ? targets.find(t => t.id === targetId) || null : null;
  const website = useMemo(() => (target ? targetAsWebsite(target) : null), [target]);
  const missing = scope === 'any' && !!targetId && targets !== null && !target;

  const choose = (t: ResearchTarget) => {
    setTargets(list => [t, ...(list || []).filter(x => x.id !== t.id)]);
    setTargetId(t.id);
  };

  const tabs = [
    { id: 'project' as ResearchScopeKind, label: 'This project', icon: FolderKanban, disabled: !project, title: project ? project.name : 'No project yet' },
    { id: 'any' as ResearchScopeKind, label: 'Any website', icon: Globe }
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CapsuleTabs ariaLabel={`${title}: what to analyse`} value={scope} onChange={s => setScope(s)} tabs={tabs} />
        {scope === 'project' && project && <span className="text-[12px] text-slate-500 min-w-0 truncate">Project: {project.name} ({project.domain})</span>}
      </div>

      {scope === 'project' && project && <React.Fragment key={project.id}>{children(project)}</React.Fragment>}

      {scope === 'any' && target && website && (
        <>
          <div className={`${card} px-4 py-3 flex flex-wrap items-center gap-x-3 gap-y-2`}>
            <Globe className="w-4 h-4 text-[#101ec5] shrink-0" />
            <div className="min-w-0 flex-1 basis-48">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-[12px] text-slate-500">Analysing</span>
                <span className="font-heading text-sm font-bold text-slate-900 break-all">{target.name}</span>
                <Badge className="bg-[#f5d708]/30 text-slate-900 border-[#f5d708]">Any website</Badge>
              </div>
              <div className="text-[12px] text-slate-500 break-all">
                {target.url} · {target.country} · {target.language}
              </div>
            </div>
            <button type="button" className={btnGhost} onClick={() => (setTargetId(undefined), load())}>
              <ArrowLeftRight className="w-3.5 h-3.5" /> Change website
            </button>
          </div>
          <React.Fragment key={website.id}>{children(website)}</React.Fragment>
        </>
      )}

      {scope === 'any' && !target && (
        <TargetPicker
          module={module}
          title={title}
          targets={targets}
          loadError={loadError}
          missing={missing}
          canCreate={canCreate}
          maxPerUser={maxPerUser}
          onChoose={choose}
          onDeleted={id => {
            setTargets(list => (list || []).filter(t => t.id !== id));
            if (targetId === id) setTargetId(undefined);
          }}
          onRetry={load}
        />
      )}
    </div>
  );
};

const TargetPicker: React.FC<{
  module: ResearchModuleId;
  title: string;
  targets: ResearchTarget[] | null;
  loadError: string | null;
  missing: boolean;
  canCreate: boolean;
  maxPerUser: number;
  onChoose: (t: ResearchTarget) => void;
  onDeleted: (id: string) => void;
  onRetry: () => void;
}> = ({ module, title, targets, loadError, missing, canCreate, maxPerUser, onChoose, onDeleted, onRetry }) => {
  const [url, setUrl] = useState('');
  const [more, setMore] = useState(false);
  const [name, setName] = useState('');
  const [country, setCountry] = useState('');
  const [language, setLanguage] = useState('');
  const [keywords, setKeywords] = useState('');
  const [competitors, setCompetitors] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const text = MODULE_TEXT[module];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      setError('Enter the website address, for example example.com.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await targetsApi.create({
        url: url.trim(),
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(country ? { country } : {}),
        ...(language ? { language } : {}),
        ...(keywords.trim() ? { keywords: splitList(keywords) } : {}),
        ...(competitors.trim() ? { competitors: splitList(competitors) } : {})
      });
      onChoose(r.target);
    } catch (err) {
      setError(errorMessage(err, 'Could not add this website.'));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (t: ResearchTarget) => {
    if (!window.confirm(`Delete ${t.domain} from the research websites? Its audits and all other research data for it are deleted too.`)) return;
    setDeleting(t.id);
    try {
      await targetsApi.remove(t.id);
      onDeleted(t.id);
    } catch (err) {
      window.alert(errorMessage(err, 'Could not delete this website.'));
    } finally {
      setDeleting(null);
    }
  };

  const list = targets || [];
  const needle = q.trim().toLowerCase();
  const shown = needle ? list.filter(t => (t.name + ' ' + t.domain + ' ' + (t.createdByName || '')).toLowerCase().includes(needle)) : list;
  const mine = list.filter(t => t.canEdit).length;

  return (
    <div className="grid gap-4 sm:gap-5 lg:grid-cols-5">
      <section className={`${card} p-4 sm:p-5 space-y-3 lg:col-span-3`}>
        <div>
          <h1 className="font-heading text-lg font-bold text-slate-900 tracking-tight">{title}: any website</h1>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">{text.intro}</p>
        </div>
        {missing && <Note tone="warn">The website in the link is not available: it was deleted or you do not have access to it. Pick another one.</Note>}
        {canCreate ? (
          <form onSubmit={submit} className="space-y-3" noValidate>
            <div className="space-y-1">
              <label htmlFor="rt-url" className="block text-xs font-semibold text-slate-800">
                Website address
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="rt-url"
                  type="url"
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  required
                  className={inputCls + ' sm:flex-1'}
                  placeholder="example.com"
                  value={url}
                  onChange={e => setUrl(e.target.value)}
                  aria-describedby="rt-url-hint"
                />
                <button type="submit" className={btnPrimary} disabled={saving}>
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  {text.action} this website
                </button>
              </div>
              <p id="rt-url-hint" className="text-[12px] text-slate-500">
                Public websites only (http or https). The website is saved to your research list so you can come back to the results.
              </p>
            </div>
            <button type="button" className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#101ec5]" onClick={() => setMore(m => !m)} aria-expanded={more}>
              {more ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />} More options (name, market, keywords, competitors)
            </button>
            {more && (
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="rt-name" className="block text-xs font-semibold text-slate-800">
                    Name
                  </label>
                  <input id="rt-name" className={inputCls} value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="Defaults to the domain" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1 min-w-0">
                    <label htmlFor="rt-country" className="block text-xs font-semibold text-slate-800">
                      Country
                    </label>
                    <select id="rt-country" className={inputCls} value={country} onChange={e => setCountry(e.target.value)}>
                      <option value="">Default</option>
                      {COUNTRIES.map(([c, l]) => (
                        <option key={c} value={c}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1 min-w-0">
                    <label htmlFor="rt-lang" className="block text-xs font-semibold text-slate-800">
                      Language
                    </label>
                    <select id="rt-lang" className={inputCls} value={language} onChange={e => setLanguage(e.target.value)}>
                      <option value="">English</option>
                      {LANGUAGES.filter(([c]) => c !== 'en').map(([c, l]) => (
                        <option key={c} value={c}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="space-y-1">
                  <label htmlFor="rt-kw" className="block text-xs font-semibold text-slate-800">
                    Seed keywords <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <textarea id="rt-kw" rows={3} className={inputCls} value={keywords} onChange={e => setKeywords(e.target.value)} placeholder={'One per line or comma separated\nused by Competitors and Market'} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="rt-comp" className="block text-xs font-semibold text-slate-800">
                    Competitor domains <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <textarea id="rt-comp" rows={3} className={inputCls} value={competitors} onChange={e => setCompetitors(e.target.value)} placeholder={'competitor-a.com\ncompetitor-b.com'} />
                </div>
              </div>
            )}
            {error && <Note tone="error">{error}</Note>}
          </form>
        ) : (
          <Note>Your access level cannot add websites. Ask someone who can run syncs and audits, or open a website from the list.</Note>
        )}
      </section>

      <section className={`${card} p-4 sm:p-5 space-y-3 lg:col-span-2 min-w-0`} aria-label="Research websites">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-heading text-sm font-bold text-slate-900">{module === 'audit' ? 'Audited websites' : 'Recent websites'}</h2>
          {targets && (
            <Badge className="bg-slate-50 text-slate-600 border-slate-200" title={`You can keep up to ${maxPerUser} research websites`}>
              {list.length}
            </Badge>
          )}
        </div>
        {list.length > 6 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input className={inputCls + ' pl-8'} placeholder="Search websites" value={q} onChange={e => setQ(e.target.value)} aria-label="Search research websites" />
          </div>
        )}
        {targets === null && !loadError && (
          <div className="flex items-center gap-2 text-xs text-slate-500" role="status">
            <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…
          </div>
        )}
        {loadError && (
          <Note tone="error">
            {loadError}{' '}
            <button type="button" className="underline font-semibold" onClick={onRetry}>
              Try again
            </button>
          </Note>
        )}
        {targets && !list.length && !loadError && <p className="text-xs text-slate-500">{canCreate ? 'No research websites yet. Add one with the form.' : 'No research websites yet. This list shows the websites you added.'}</p>}
        {targets && list.length > 0 && !shown.length && <p className="text-xs text-slate-500">No website matches "{q}".</p>}
        <ul className="divide-y divide-slate-100 -mx-1">
          {shown.map(t => (
            <li key={t.id} className="flex items-center gap-2 px-1 py-2">
              <button type="button" onClick={() => onChoose(t)} className="flex-1 min-w-0 text-left rounded-lg px-1 py-0.5 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#101ec5]">
                <span className="flex flex-wrap items-center gap-x-2">
                  <span className="text-xs font-semibold text-slate-900 break-all">{t.name}</span>
                  {t.name !== t.domain && <span className="text-[12px] text-slate-500 break-all">{t.domain}</span>}
                </span>
                <span className="block text-[12px] text-slate-500">
                  {module !== 'audit' ? `Used ${ago(t.lastUsedAt)}` : t.audit?.running ? 'Audit running' : t.audit ? `${plural(t.audit.count, 'audit')}, last ${ago(t.audit.at)}` : 'Not audited yet'}
                  {t.createdByName && !t.canEdit ? ` · added by ${t.createdByName}` : t.createdByName && mine !== list.length ? ` · ${t.createdByName}` : ''}
                </span>
              </button>
              {module === 'audit' && t.audit?.score != null && (
                <span className={`font-heading text-lg font-bold tabular-nums shrink-0 ${scoreTone(t.audit.score)}`} title="Health score of the newest audit">
                  {t.audit.score}
                </span>
              )}
              {t.canEdit && (
                <button
                  type="button"
                  onClick={() => remove(t)}
                  disabled={deleting === t.id}
                  className="p-2 rounded-lg text-slate-400 hover:text-rose-700 hover:bg-rose-50 shrink-0 disabled:opacity-50"
                  aria-label={`Delete ${t.domain}`}
                  title="Delete this website and its research data"
                >
                  {deleting === t.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
