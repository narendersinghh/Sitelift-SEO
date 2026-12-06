import { api } from './api';

/**
 * Record a user action in the Activity Log (Users → Activity Log). Fire-and-forget: never throws,
 * never blocks the UI. Server-side events (logins, saves, user changes, scheduler runs) are logged by the API itself;
 * call this only for actions the server can't see, e.g. "report_exported".
 */
export function logActivity(action: string, details?: string, websiteId?: string): void {
  try {
    void api('logs/activity', { body: { action, details: details?.slice(0, 500), websiteId } }).catch(() => {});
  } catch {
    /* ignore */
  }
}
