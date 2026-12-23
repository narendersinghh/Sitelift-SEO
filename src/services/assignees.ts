import { storage } from './storage';
import type { UserAccount } from '../types';

/** Old placeholder role names that were filled in automatically; they never named a real person. */
const ROLE_NAMES = new Set(['seo strategist', 'seo specialist', 'seo growth lead', 'seo lead', 'technical seo', 'seo team', 'ai seo assistant', 'unassigned']);
export const isRoleName = (n?: string) => !n || ROLE_NAMES.has(n.trim().toLowerCase());

const seesProject = (u: UserAccount, siteId?: string) => {
  const ids = u.assignedWebsiteIds;
  return !Array.isArray(ids) || ids.length === 0 || ids.includes('all') || (!!siteId && ids.includes(siteId));
};

/** A name to show for a user. People limited to some projects get other users without an email. */
export const userLabel = (u: Pick<UserAccount, 'name' | 'email'>) => u.name || u.email || 'Unnamed user';

/** Active users who can open this project, sorted by name. */
export function assignableUsers(siteId?: string): UserAccount[] {
  return storage.getUsers().filter(u => u.status !== 'inactive' && seesProject(u, siteId)).sort((a, b) => userLabel(a).localeCompare(userLabel(b)));
}

export type Assignee = { assignedUserId?: string; assignedUser?: string };

/** The person's current name, or '' when nobody real is assigned. */
export function assigneeName(a: Assignee): string {
  if (a.assignedUserId) {
    const u = storage.getUserById(a.assignedUserId);
    if (u) return userLabel(u);
    if (a.assignedUser && !isRoleName(a.assignedUser)) return a.assignedUser;
    return '';
  }
  return isRoleName(a.assignedUser) ? '' : a.assignedUser!.trim();
}

/** Fields to store on a task for a picked user id ('' = unassigned). */
export function assigneeFields(userId: string): Assignee {
  if (!userId) return { assignedUserId: undefined, assignedUser: undefined };
  const u = storage.getUserById(userId);
  return { assignedUserId: userId, assignedUser: u ? userLabel(u) : undefined };
}

export const isMine = (a: Assignee) => {
  const me = storage.getAuthUser();
  return !!me && a.assignedUserId === me.id;
};

