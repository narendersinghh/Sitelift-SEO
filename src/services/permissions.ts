import { storage } from './storage';

/** What a user may change. Viewing is always allowed within the user's projects (same rules as the API). */
export type Permission = 'projects' | 'reports' | 'settings' | 'connections' | 'keywords' | 'sync' | 'logs';
export type AccessLevel = 'admin' | 'manager' | 'editor' | 'viewer' | 'custom';

export const PERMISSIONS: { id: Permission; label: string; desc: string }[] = [
  { id: 'projects', label: 'Projects', desc: 'Add, edit (name, domain) and delete projects' },
  { id: 'reports', label: 'Reports', desc: 'Create, edit, customise and delete monthly reports' },
  { id: 'settings', label: 'Settings', desc: 'Workspace settings, company profiles and report defaults' },
  { id: 'connections', label: 'Google connections', desc: 'Link or change Search Console and GA4 for a project' },
  { id: 'keywords', label: 'Keywords and content', desc: 'Keywords, category rules, hidden and submitted pages, activities' },
  { id: 'sync', label: 'Sync and rank checks', desc: 'Run Google syncs and live rank checks' },
  { id: 'logs', label: 'Logs', desc: 'View activity and error logs (needs access to all projects)' }
];

const ALL = PERMISSIONS.map(p => p.id);

export const ACCESS_LEVELS: { id: AccessLevel; label: string; desc: string; perms: Permission[] }[] = [
  { id: 'admin', label: 'Administrator', desc: 'Everything, including users, app updates, Google credentials and the scheduler', perms: ALL },
  { id: 'manager', label: 'Manager', desc: 'Everything except users, app updates, Google credentials and the scheduler', perms: ALL },
  { id: 'editor', label: 'Editor', desc: 'Reports, keywords and content, syncs. Cannot change projects, settings or connections', perms: ['reports', 'keywords', 'sync'] },
  { id: 'viewer', label: 'Viewer', desc: 'Read only: sees dashboards and reports, changes nothing', perms: [] },
  { id: 'custom', label: 'Custom', desc: 'Pick exactly what this user may change', perms: [] }
];

export const levelOf = (u: any): AccessLevel => (ACCESS_LEVELS.some(l => l.id === u?.role) ? u.role : 'admin');
export const levelLabel = (u: any) => ACCESS_LEVELS.find(l => l.id === levelOf(u))!.label;

export function permsOf(u: any): Permission[] {
  const level = levelOf(u);
  if (level === 'custom') return ALL.filter(p => Array.isArray(u?.permissions) && u.permissions.includes(p));
  return ACCESS_LEVELS.find(l => l.id === level)!.perms;
}

function me(): any {
  const a: any = storage.getAuthUser();
  if (!a) return null;
  return storage.getUsers().find(u => u.id === a.id) || a;
}

/** Can the signed-in user do this? (any one of the permissions is enough) */
export function can(...perms: Permission[]): boolean {
  const u = me();
  if (!u) return false;
  const mine = permsOf(u);
  return perms.some(p => mine.includes(p));
}

/** Administrator with access to every project (users, updates, credentials, scheduler). */
export function isFullAdmin(): boolean {
  const u = me();
  if (!u) return false;
  const ids: string[] | undefined = u.assignedWebsiteIds;
  return levelOf(u) === 'admin' && (!Array.isArray(ids) || ids.length === 0 || ids.includes('all'));
}

export const allProjects = (): boolean => {
  const ids: string[] | undefined = me()?.assignedWebsiteIds;
  return !Array.isArray(ids) || ids.length === 0 || ids.includes('all');
};

/** Message shown when an action is not allowed. */
export const noPermission = (p: Permission) => `Your access level does not include ${PERMISSIONS.find(x => x.id === p)!.label.toLowerCase()}. Ask an administrator to change it.`;

/** Saved collections and who may change them (mirrors STATE_KEY_PERMS in the API). */
export const KEY_PERMS: Record<string, Permission[]> = {
  sitelift_monthly_reports: ['reports'],
  sitelift_report_designs: ['reports', 'settings'],
  sitelift_global_settings: ['settings'],
  sitelift_company_profile: ['settings'],
  sitelift_company_profiles: ['settings'],
  sitelift_ai_settings: ['settings'],
  sitelift_ga_connections: ['connections', 'sync'],
  sitelift_gsc_connections: ['connections', 'sync'],
  sitelift_keywords: ['keywords', 'sync'],
  sitelift_category_rules: ['keywords'],
  sitelift_hidden_pages: ['keywords'],
  sitelift_submitted_pages: ['keywords'],
  sitelift_activities: ['keywords'],
  sitelift_insights: ['keywords', 'sync'],
  sitelift_search_extras: ['sync'],
  sitelift_gsc_metrics: ['sync', 'keywords'],
  sitelift_page_metrics: ['sync', 'keywords'],
  sitelift_rank_snapshots: ['sync', 'keywords'],
  sitelift_sync_jobs: ['sync'],
  sitelift_version_state: ['settings'],
  sitelift_installer_state: ['settings']
};

storage.setWriteGuard(key => !KEY_PERMS[key] || can(...KEY_PERMS[key]));
