import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../services/api';
import { sitemapApi, sitemapIsStale, SitemapResult } from '../../services/sitemapPages';

/** Projects whose sitemaps were already read automatically in this browser session (no retry loops). */
const autoRefreshed = new Set<string>();

/**
 * The project's sitemap URLs: the server copy first, then an automatic re-read when there is no copy or it
 * is older than 24 hours (once per project and session). `refresh()` reads the sitemaps again on demand.
 */
export function useSitemap(siteId: string) {
  const [data, setData] = useState<SitemapResult | null>(() => sitemapApi.peek(siteId) || null);
  const [loading, setLoading] = useState(!sitemapApi.peek(siteId));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useRef(siteId);
  current.current = siteId;

  const refresh = useCallback(async () => {
    const id = siteId;
    setRefreshing(true);
    setError(null);
    try {
      const r = await sitemapApi.refresh(id);
      if (current.current === id) setData(r);
    } catch (e) {
      if (current.current === id) setError(errorMessage(e, 'Could not read the sitemap.'));
    } finally {
      if (current.current === id) setRefreshing(false);
    }
  }, [siteId]);

  useEffect(() => {
    let alive = true;
    const cached = sitemapApi.peek(siteId);
    setData(cached || null);
    setError(null);
    setRefreshing(false);
    const autoRead = (r: SitemapResult | null) => {
      if (alive && sitemapIsStale(r) && !autoRefreshed.has(siteId)) {
        autoRefreshed.add(siteId);
        refresh();
      }
    };
    if (cached) {
      setLoading(false);
      autoRead(cached);
    } else {
      setLoading(true);
      sitemapApi
        .get(siteId)
        .then(r => {
          if (!alive) return;
          setData(r);
          autoRead(r);
        })
        .catch(e => alive && setError(errorMessage(e, 'Could not load the stored sitemap.')))
        .finally(() => alive && setLoading(false));
    }
    return () => {
      alive = false;
    };
  }, [siteId, refresh]);

  return { data, loading, refreshing, error, refresh };
}
