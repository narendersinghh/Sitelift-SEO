import React from 'react';
import {
  LogIn,
  LogOut,
  ShieldAlert,
  KeyRound,
  UserPlus,
  UserCog,
  UserX,
  UserCheck,
  UserMinus,
  Link2,
  Unlink,
  CalendarClock,
  Download,
  Settings,
  Globe,
  Tags,
  ListChecks,
  FileText,
  Building2,
  RefreshCw,
  Bug,
  Trash2,
  PlusCircle,
  Pencil,
  Activity,
  Sparkles
} from 'lucide-react';
import { API_BASE } from '../../services/api';
import { storage } from '../../services/storage';

/* ------------------------------ Types ------------------------------ */

export interface ActivityEntry {
  id: string;
  at: string;
  userId: string;
  userName: string;
  userEmail: string;
  action: string;
  details: string;
  websiteId?: string;
  ip?: string;
  userAgent?: string;
  count?: number;
}

export type ErrorSourceName = 'frontend' | 'backend' | 'api' | 'sync' | 'scheduler' | 'conflict';

export interface ErrorEntry {
  id: string;
  fingerprint: string;
  source: ErrorSourceName;
  level: 'error' | 'warning';
  message: string;
  detail: string;
  url: string;
  userId: string;
  userName: string;
  appVersion: string;
  userAgent: string;
  firstSeen: string;
  lastSeen: string;
  count: number;
  status: 'open' | 'resolved';
  resolvedAt?: string;
  resolvedBy?: string;
  reopenedAt?: string;
}

/* ------------------------------ Access ------------------------------ */

/** Logs are for administrators with access to every project (same rule as the API). */
export function isFullAdmin(): boolean {
  const me: any = storage.getAuthUser();
  if (!me) return false;
  const full: any = storage.getUsers().find(u => u.id === me.id) || me;
  const ids: string[] | undefined = full.assignedWebsiteIds;
  const role = full.role || 'admin';
  return role === 'admin' && (!Array.isArray(ids) || ids.length === 0 || ids.includes('all'));
}

/* ------------------------------ Formatting ------------------------------ */

export function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 31) return `${d} ${d === 1 ? 'day' : 'days'} ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

export const exactTime = (iso: string) => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : iso;
};

const ACTION_LABELS: Record<string, string> = {
  login: 'Signed in',
  login_failed: 'Failed sign-in',
  logout: 'Signed out',
  password_changed: 'Password changed',
  workspace_setup: 'Workspace set up',
  workspace_reset: 'Workspace data reset',
  data_cleared: 'Data cleared',
  user_created: 'User created',
  user_updated: 'User updated',
  profile_updated: 'Profile updated',
  user_deactivated: 'User deactivated',
  user_activated: 'User re-activated',
  user_deleted: 'User deleted',
  user_access_changed: 'Project access changed',
  user_role_changed: 'Role changed',
  user_password_reset: 'Password reset by admin',
  google_mode_changed: 'Google mode changed',
  google_key_uploaded: 'Google key uploaded',
  google_key_removed: 'Google key removed',
  google_oauth_client_saved: 'Google OAuth client saved',
  google_oauth_connected: 'Google account connected',
  google_oauth_disconnected: 'Google account disconnected',
  google_project_connection_set: 'Project Google connection set',
  google_project_connection_removed: 'Project Google connection removed',
  google_data_synced: 'Google data synced',
  scheduler_run_now: 'Scheduler run started',
  scheduler_settings_updated: 'Scheduler settings changed',
  scheduler_token_rotated: 'Scheduler token rotated',
  app_update_installed: 'App update installed',
  app_update_rolled_back: 'App update rolled back',
  app_update_settings_changed: 'App update settings changed',
  settings_updated: 'Settings changed',
  company_profile_updated: 'Company profile changed',
  error_logs_resolved: 'Errors marked resolved',
  error_logs_reopened: 'Errors reopened',
  error_logs_deleted: 'Errors deleted',
  report_exported: 'Report exported'
};

const NOUNS: Record<string, string> = {
  website: 'Website',
  keyword: 'Keyword',
  activity_task: 'Planner task',
  report: 'Report',
  report_design: 'Report design',
  company_profile: 'Company profile',
  category_rule: 'Category rule',
  property_connection: 'Property connection',
  submitted_page: 'Submitted page',
  hidden_page: 'Hidden page',
  pipeline_item: 'Pipeline item'
};

/** Friendly label for a snake_case action, e.g. keyword_added → "Keyword added". */
export function actionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  const m = action.match(/^(.*)_(added|updated|deleted)$/);
  if (m) return `${NOUNS[m[1]] || cap(m[1].replace(/_/g, ' '))} ${m[2]}`;
  return cap(action.replace(/_/g, ' '));
}

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** Icon and colour for an action. */
export function actionIcon(action: string): { Icon: React.ElementType; tone: string } {
  if (action === 'login_failed') return { Icon: ShieldAlert, tone: 'text-rose-600 bg-rose-50' };
  if (action === 'login') return { Icon: LogIn, tone: 'text-emerald-700 bg-emerald-50' };
  if (action === 'logout') return { Icon: LogOut, tone: 'text-slate-600 bg-slate-100' };
  if (action.includes('password')) return { Icon: KeyRound, tone: 'text-amber-700 bg-amber-50' };
  if (action === 'user_created') return { Icon: UserPlus, tone: 'text-teal-700 bg-teal-50' };
  if (action === 'user_deleted') return { Icon: UserMinus, tone: 'text-rose-600 bg-rose-50' };
  if (action === 'user_deactivated') return { Icon: UserX, tone: 'text-slate-600 bg-slate-100' };
  if (action === 'user_activated') return { Icon: UserCheck, tone: 'text-emerald-700 bg-emerald-50' };
  if (action.startsWith('user_') || action === 'profile_updated') return { Icon: UserCog, tone: 'text-teal-700 bg-teal-50' };
  if (action === 'google_data_synced') return { Icon: RefreshCw, tone: 'text-sky-700 bg-sky-50' };
  if (action.startsWith('google_')) return /removed|disconnected/.test(action) ? { Icon: Unlink, tone: 'text-rose-600 bg-rose-50' } : { Icon: Link2, tone: 'text-[#101ec5] bg-blue-50' };
  if (action.startsWith('scheduler_')) return { Icon: CalendarClock, tone: 'text-violet-700 bg-violet-50' };
  if (action.startsWith('app_update')) return { Icon: Download, tone: 'text-indigo-700 bg-indigo-50' };
  if (action.startsWith('error_logs')) return { Icon: Bug, tone: 'text-rose-600 bg-rose-50' };
  if (action.includes('settings') || action.startsWith('workspace')) return { Icon: Settings, tone: 'text-slate-700 bg-slate-100' };
  if (action.startsWith('website')) return { Icon: Globe, tone: 'text-[#101ec5] bg-blue-50' };
  if (action.startsWith('keyword')) return { Icon: Tags, tone: 'text-amber-700 bg-amber-50' };
  if (action.startsWith('activity_task')) return { Icon: ListChecks, tone: 'text-emerald-700 bg-emerald-50' };
  if (action.startsWith('report')) return { Icon: FileText, tone: 'text-indigo-700 bg-indigo-50' };
  if (action.startsWith('company_profile')) return { Icon: Building2, tone: 'text-slate-700 bg-slate-100' };
  if (action.endsWith('_deleted') || action === 'data_cleared') return { Icon: Trash2, tone: 'text-rose-600 bg-rose-50' };
  if (action.endsWith('_added')) return { Icon: PlusCircle, tone: 'text-emerald-700 bg-emerald-50' };
  if (action.endsWith('_updated')) return { Icon: Pencil, tone: 'text-slate-700 bg-slate-100' };
  if (action.includes('insight')) return { Icon: Sparkles, tone: 'text-amber-700 bg-amber-50' };
  return { Icon: Activity, tone: 'text-slate-600 bg-slate-100' };
}

export const SOURCE_LABELS: Record<string, string> = {
  frontend: 'Frontend',
  backend: 'Backend',
  api: 'API',
  sync: 'Sync',
  scheduler: 'Scheduler',
  conflict: 'Conflict'
};

export const SOURCE_TONES: Record<string, string> = {
  frontend: 'bg-violet-50 text-violet-700 border-violet-200',
  backend: 'bg-rose-50 text-rose-700 border-rose-200',
  api: 'bg-orange-50 text-orange-700 border-orange-200',
  sync: 'bg-sky-50 text-sky-700 border-sky-200',
  scheduler: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  conflict: 'bg-amber-50 text-amber-800 border-amber-200'
};

export const pill = 'inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full border text-[10px] font-bold';

/* ------------------------------ Download ------------------------------ */

/** Download a text export from the API (GET with the session cookie), keeping the server's file name. */
export async function downloadFromApi(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(API_BASE + path, { credentials: 'same-origin' });
  if (!res.ok) {
    let msg = `Download failed (HTTP ${res.status}).`;
    try {
      const j = await res.json();
      if (j?.message) msg = j.message;
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  const cd = res.headers.get('Content-Disposition') || '';
  const name = cd.match(/filename="?([^";]+)"?/)?.[1] || fallbackName;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const today = () => new Date().toISOString().slice(0, 10).replace(/-/g, '');

/** Shared select styling for log filters. */
export const selectCls =
  'w-full sm:w-auto min-w-0 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-800 focus:outline-none focus:border-[#101ec5] focus:bg-white';

export const btnSecondary =
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed';

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-1.5 rounded-xl bg-[#101ec5] hover:bg-[#0c179c] text-white text-xs font-bold transition disabled:opacity-50 disabled:cursor-not-allowed';
