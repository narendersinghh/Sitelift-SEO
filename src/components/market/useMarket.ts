import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Website } from '../../types';
import type { IdeasStore, MarketGscData, MarketServerState, MarketSettings } from '../../types/market';
import { analyze, annotateIdeas, gscQuestions, type IdeaRow, type MarketAnalysis } from '../../services/marketEngine';
import * as M from '../../services/marketApi';
import { storage } from '../../services/storage';
import { errorMessage } from '../../services/api';

export interface MarketCtx {
  website: Website;
  server: MarketServerState | null;
  loading: boolean;
  loadError: string | null;
  data: MarketGscData | null;
  dataError: string | null;
  brandTermsChanged: boolean;
  analysis: MarketAnalysis | null;
  computing: boolean;
  ideas: IdeaRow[];
  competitorData: boolean;
  settings: MarketSettings | null;
  canRun: boolean;
  refreshing: boolean;
  refreshError: string | null;
  refreshGsc: () => Promise<void>;
  reload: () => Promise<void>;
  patchServer: (p: Partial<MarketServerState>) => void;
}

export function useMarket(website: Website): MarketCtx {
  const [server, setServer] = useState<MarketServerState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [data, setData] = useState<MarketGscData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [brandTermsChanged, setBrandTermsChanged] = useState(false);
  const [analysis, setAnalysis] = useState<MarketAnalysis | null>(null);
  const [computing, setComputing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [competitor, setCompetitor] = useState<Map<string, string[]>>(new Map());
  const siteRef = useRef(website.id);
  siteRef.current = website.id;

  const reload = useCallback(async () => {
    const id = website.id;
    setLoading(true);
    setLoadError(null);
    try {
      const [st, d] = await Promise.all([M.getMarketState(id), M.loadMarketData(website)]);
      if (siteRef.current !== id) return;
      setServer(st);
      setData(d.data);
      setDataError(d.error);
      setBrandTermsChanged(d.brandTermsChanged);
    } catch (e) {
      if (siteRef.current !== id) return;
      setLoadError(errorMessage(e, 'Could not load Market analysis.'));
      setData(M.localMarketData(website));
    } finally {
      if (siteRef.current === id) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [website.id, (website.brandTerms || []).join('|')]);

  useEffect(() => {
    setServer(null);
    setAnalysis(null);
    setData(null);
    reload();
    M.competitorCoverage(website.id).then(m => siteRef.current === website.id && setCompetitor(m));
  }, [reload, website.id]);

  const target = server?.settings.targetPosition ?? 3;
  const aiItems = server?.topicsAi?.items || null;
  const competitorTerms = useMemo(() => (website.business?.competitors || []).filter(Boolean), [website.business?.competitors]);

  // The analysis can take a few seconds on very large properties, so it runs after paint.
  useEffect(() => {
    if (!data) {
      setAnalysis(null);
      return;
    }
    setComputing(true);
    const t = setTimeout(() => {
      try {
        setAnalysis(analyze(data, { targetPosition: target, competitorTerms, ai: aiItems }));
      } finally {
        setComputing(false);
      }
    }, 20);
    return () => clearTimeout(t);
  }, [data, target, aiItems, competitorTerms]);

  const ideas = useMemo<IdeaRow[]>(() => {
    if (!analysis && !server?.ideas) return [];
    const store: IdeasStore | null = server?.ideas || null;
    const curRows = analysis?.data.windows.cur?.rows || [];
    const fromGsc = gscQuestions(curRows, data?.brandTerms || []).map(r => ({ text: r.q, sources: ['gsc_question'], seeds: [] as string[] }));
    const tracked = storage.getKeywords(website.id).map(k => k.keyword);
    return annotateIdeas([...(store?.ideas || []), ...fromGsc], { gsc: curRows, tracked, competitor, topics: analysis?.topics || [], brandTerms: data?.brandTerms || website.brandTerms || [], competitorTerms });
  }, [analysis, server?.ideas, competitor, data, website.id, website.brandTerms, competitorTerms]);

  const refreshGsc = useCallback(async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const d = await M.refreshMarketGsc(website.id);
      const st = await M.getMarketState(website.id);
      setServer(st);
      if (d) {
        setData(d);
        setBrandTermsChanged(false);
        // Keep a dated summary on the server for reports and history.
        const a = analyze(d, { targetPosition: st.settings.targetPosition, competitorTerms, ai: st.topicsAi?.items || null });
        const t = a.trend.impressions;
        M.saveSnapshot(website.id, {
          source: d.source,
          windowDays: a.windowDays,
          nonBrandImpressions: t?.last.total ?? null,
          nonBrandImpressionsPrev: t?.prev?.total ?? null,
          nonBrandClicks: a.trend.clicks?.last.total ?? null,
          topics: a.topics.filter(x => !x.isBrand && !x.isOther).length,
          opportunityClicks: a.topics.reduce((s, x) => s + x.opportunity, 0)
        })
          .then(snapshots => setServer(s => (s ? { ...s, snapshots } : s)))
          .catch(() => undefined);
      }
    } catch (e) {
      setRefreshError(errorMessage(e, 'Could not fetch Search Console data.'));
    } finally {
      setRefreshing(false);
    }
  }, [website.id, competitorTerms]);

  const patchServer = useCallback((p: Partial<MarketServerState>) => setServer(s => (s ? { ...s, ...p } : s)), []);

  return {
    website,
    server,
    loading,
    loadError,
    data,
    dataError,
    brandTermsChanged,
    analysis,
    computing,
    ideas,
    competitorData: competitor.size > 0,
    settings: server?.settings || null,
    canRun: !!server?.canRun,
    refreshing,
    refreshError,
    refreshGsc,
    reload,
    patchServer
  };
}
