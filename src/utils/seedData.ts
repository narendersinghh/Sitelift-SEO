import { Keyword, PageMetricDaily, GscQueryMetricDaily } from '../types';
import { storage } from '../services/storage';

export function seedInitialDataForWebsite(websiteId: string, type: 'ga4' | 'gsc') {
  const dateStr = new Date().toISOString().slice(0, 10);
  
  if (type === 'ga4') {
    const existing = storage.getPageMetrics(websiteId);
    if (existing.length === 0) {
      const metrics: PageMetricDaily[] = [];
      const paths = ['/', '/blog', '/pricing', '/about', '/contact'];
      for (let i = 0; i < 30; i++) {
        const targetDate = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        paths.forEach((path, idx) => {
          metrics.push({
            id: `pm-${websiteId}-${idx}-${targetDate}`,
            websiteId,
            date: targetDate,
            pagePath: path,
            fullUrl: `https://example.com${path}`,
            hostname: 'example.com',
            cleanPath: path,
            category: 'General',
            source: 'google',
            medium: 'organic',
            channelGroup: 'Organic Search',
            sessions: Math.floor(Math.random() * 50) + 10,
            users: Math.floor(Math.random() * 40) + 5,
            engagedSessions: Math.floor(Math.random() * 30) + 5,
            engagementRate: 0.68,
            conversions: Math.floor(Math.random() * 4),
            country: 'USA',
            device: 'desktop'
          });
        });
      }
      storage.savePageMetricsList(metrics);
    }
  }
  
  if (type === 'gsc') {
    const existingGsc = storage.getGscMetrics(websiteId);
    if (existingGsc.length === 0) {
      const gscMetrics: GscQueryMetricDaily[] = [];
      const queries = ['best software', 'pricing', 'reviews', 'tutorial', 'guide'];
      for (let i = 0; i < 30; i++) {
        const targetDate = new Date(Date.now() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        queries.forEach((q, idx) => {
          gscMetrics.push({
            id: `gsc-${websiteId}-${idx}-${targetDate}`,
            websiteId,
            date: targetDate,
            query: q,
            pageUrl: `https://example.com/page${idx}`,
            cleanPath: `/page${idx}`,
            category: 'General',
            impressions: Math.floor(Math.random() * 500) + 100,
            clicks: Math.floor(Math.random() * 50) + 5,
            ctr: 0.1,
            position: Math.floor(Math.random() * 15) + 1,
            isBranded: false,
            device: 'desktop',
            country: 'USA'
          });
        });
      }
      storage.saveGscMetricsList(gscMetrics);
    }
    
    const existingKw = storage.getKeywords(websiteId);
    if (existingKw.length === 0) {
      const queries = ['best software', 'pricing', 'reviews'];
      queries.forEach((q, idx) => {
        storage.saveKeyword({
          id: `kw-${websiteId}-${idx}`,
          websiteId,
          keyword: q,
          targetUrl: `https://example.com/`,
          priority: 'high',
          category: 'Commercial',
          intent: 'commercial',
          tags: [],
          country: 'US',
          language: 'en',
          device: 'desktop',
          status: 'active',
          isBranded: false,
          currentRank: Math.floor(Math.random() * 20) + 1,
          previousRank: null,
          bestRank: null,
          lastTrackedAt: dateStr,
          createdAt: dateStr
        });
      });
    }
  }
}
