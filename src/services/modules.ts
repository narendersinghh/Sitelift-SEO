import { storage } from './storage';
import type { AppTab } from '../utils/router';

/** Feature modules. Each can be switched off in Settings > Modules; core screens (overview, websites, users, settings) always stay. */
export type ModuleId = 'seo' | 'keywords' | 'ai_visibility' | 'insights' | 'activities' | 'pipeline' | 'categories' | 'reports' | 'audit' | 'competitors' | 'market';

export interface ModuleDef { id: ModuleId; label: string; group: string; description: string; tabs: AppTab[]; uses: string; isNew?: boolean }

export const MODULES: ModuleDef[] = [
  { id: 'seo', label: 'SEO analysis', group: 'Analyse', description: 'Page performance from Search Console and GA4: all pages, declining pages and their losing queries.', tabs: ['all_pages', 'declining_pages'], uses: 'GA4, Search Console' },
  { id: 'keywords', label: 'Keyword tracking', group: 'Analyse', description: 'Track chosen keywords, check Google positions on a schedule and keep rank history.', tabs: ['keywords'], uses: 'Search Console, SERP provider' },
  { id: 'ai_visibility', label: 'AI & search visibility', group: 'Analyse', description: 'Traffic from AI assistants and answer engines, and search features your pages appear in.', tabs: ['ai_visibility'], uses: 'GA4, Search Console' },
  { id: 'insights', label: 'Diagnostic insights', group: 'Analyse', description: 'Automatic findings that explain traffic changes (CTR drops, cannibalisation, lost rankings).', tabs: ['insights'], uses: 'GA4, Search Console' },
  { id: 'audit', label: 'Site audit', group: 'Research', description: 'Crawl the website and check technical SEO, on-page content, indexing, links and Core Web Vitals.', tabs: ['audit'], uses: 'Crawler, PageSpeed Insights, Search Console', isNew: true },
  { id: 'competitors', label: 'Competitor analysis', group: 'Research', description: 'Who ranks for your keywords, share of voice, keyword gaps and how competitor pages are built.', tabs: ['competitors'], uses: 'SERP provider, crawler, AI (optional)', isNew: true },
  { id: 'market', label: 'Market analysis', group: 'Research', description: 'Demand, seasonality and topic opportunities for your business from search data.', tabs: ['market'], uses: 'Search Console, Google Autocomplete, SERP provider, AI (optional)', isNew: true },
  { id: 'activities', label: 'Activity planner', group: 'Plan & report', description: 'Monthly SEO task board, with AI suggestions when AI is set up.', tabs: ['activities'], uses: 'Insights, AI (optional)' },
  { id: 'pipeline', label: 'Optimisation pipeline', group: 'Plan & report', description: 'Move pages through review, optimisation and recovery tracking.', tabs: ['optimization_pipeline'], uses: 'SEO analysis' },
  { id: 'categories', label: 'Categories & classification', group: 'Plan & report', description: 'Group pages and keywords into categories with rules.', tabs: ['category_rules'], uses: 'None' },
  { id: 'reports', label: 'Reports', group: 'Plan & report', description: 'Branded client reports built from every enabled module.', tabs: ['reports'], uses: 'All enabled modules' }
];

const BY_TAB = new Map<AppTab, ModuleId>();
MODULES.forEach(m => m.tabs.forEach(t => BY_TAB.set(t, m.id)));

/** Settings value: modules missing from the map are on. */
export function moduleState(): Partial<Record<ModuleId, boolean>> { return (storage.getSettings() as any).modules || {} }
export function isModuleEnabled(id: ModuleId): boolean { return moduleState()[id] !== false }
export function moduleOfTab(tab: AppTab): ModuleId | undefined { return BY_TAB.get(tab) }
export function isTabEnabled(tab: AppTab): boolean { const m = BY_TAB.get(tab); return !m || isModuleEnabled(m) }
export function moduleLabel(id: ModuleId): string { return MODULES.find(m => m.id === id)?.label || id }
export function setModuleEnabled(id: ModuleId, on: boolean): void { const s = storage.getSettings() as any; storage.saveSettings({ ...s, modules: { ...(s.modules || {}), [id]: on } }); window.dispatchEvent(new CustomEvent('sitelift:modules')) }
