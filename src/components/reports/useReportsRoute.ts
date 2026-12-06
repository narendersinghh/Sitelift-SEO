import { useCallback, useEffect, useRef, useState } from 'react';

/** The Reports screen's own sub-routes (the app router sends every `#/reports/...` hash here). */
export type ReportsRoute = { view: 'list' } | { view: 'new' } | { view: 'view'; id: string } | { view: 'edit'; id: string };

/** `#/reports`, `#/reports/new`, `#/reports/view/<id>` and `#/reports/edit/<id>` (a `?site=` query is kept). */
export const parseReportsHash = (hash = window.location.hash): ReportsRoute => {
  const parts = (hash.replace(/^#\/?/, '').split('?')[0] || '').split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() !== 'reports') return { view: 'list' };
  const sub = (parts[1] || '').toLowerCase();
  const id = parts[2] ? decodeURIComponent(parts[2]) : '';
  if (sub === 'new') return { view: 'new' };
  if ((sub === 'view' || sub === 'edit') && id) return { view: sub, id };
  return { view: 'list' };
};

export const reportsHash = (r: ReportsRoute): string => {
  const query = window.location.hash.split('?')[1];
  const path = r.view === 'list' ? '' : r.view === 'new' ? '/new' : `/${r.view}/${encodeURIComponent(r.id)}`;
  return `#/reports${path}${query ? '?' + query : ''}`;
};

export const sameRoute = (a: ReportsRoute, b: ReportsRoute) => a.view === b.view && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');

/**
 * Current Reports sub-route, kept in sync with the hash (browser back and forward work).
 * `guard` is asked before the route changes; it returns false to stay (for example to confirm leaving
 * unsaved changes first). A blocked browser navigation puts the previous hash back.
 */
export function useReportsRoute(guard?: (next: ReportsRoute) => boolean) {
  const [route, setRoute] = useState<ReportsRoute>(() => parseReportsHash());
  const routeRef = useRef(route);
  routeRef.current = route;
  const guardRef = useRef(guard);
  guardRef.current = guard;

  useEffect(() => {
    const onHash = () => {
      const next = parseReportsHash();
      if (sameRoute(next, routeRef.current)) return;
      if (!window.location.hash.replace(/^#\/?/, '').toLowerCase().startsWith('reports')) return; // leaving the screen
      if (guardRef.current && !guardRef.current(next)) {
        window.history.replaceState(null, '', reportsHash(routeRef.current));
        return;
      }
      setRoute(next);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  /** Go to a sub-route. `force` skips the guard (after the user confirmed leaving). */
  const go = useCallback((next: ReportsRoute, force = false) => {
    if (!force && guardRef.current && !guardRef.current(next)) return;
    routeRef.current = next;
    setRoute(next);
    const target = reportsHash(next);
    if (window.location.hash !== target) window.location.hash = target;
  }, []);

  return { route, go };
}
