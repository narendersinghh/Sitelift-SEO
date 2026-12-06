import { auditApi } from './auditApi';
import { isModuleEnabled } from './modules';
import type { AuditReportData, AuditSummary, AuditCategoryId } from '../types/audit';

export const AUDIT_CATEGORY_LABELS: Record<AuditCategoryId, string> = {
  crawl: 'Crawling and status codes',
  redirects: 'Redirects',
  indexing: 'Indexability and canonicals',
  sitemaps: 'Sitemaps',
  onpage: 'Titles, descriptions and headings',
  content: 'Content',
  links: 'Internal links',
  international: 'hreflang',
  structured: 'Structured data',
  security: 'HTTPS and security',
  performance: 'Speed',
  images: 'Images',
  mobile: 'Mobile and language'
};

/** Plain explanation of the health score (screen and reports). */
export const AUDIT_SCORE_NOTE =
  'Health score = 100 x (1 - average page penalty) - site-wide points. ' +
  'Each page gets a penalty from its issues: an error adds 1, a warning 0.25 and a notice 0.05, capped at 1 per page. ' +
  'Site-wide problems (robots.txt, sitemaps, HTTPS) subtract 5 points per error and 2 per warning, up to 30. ' +
  'Information-only findings are not scored.';

/** Build the report section from a stored audit summary (exported for tests and previews). */
export function auditReportFromSummary(s: AuditSummary, history: { runDate: string; score: number | null }[] = []): AuditReportData {
  const cwv = s.cwv;
  const speedSkip = s.speed?.skipped;
  const idx = s.indexing;
  const cwvNote = cwv
    ? (!cwv.origin.phone && !cwv.origin.desktop ? (cwv.origin.phoneError || 'Not enough Chrome traffic for field data.') : null)
    : speedSkip === 'no_key'
      ? 'Speed data needs a Google API key (Settings > Google & Search APIs).'
      : speedSkip === 'off'
        ? 'Speed checks were turned off for this audit.'
        : speedSkip === 'stopped' || s.partial ? 'The audit was stopped before speed checks ran.' : 'No speed data in this audit.';
  const idxNote = s.external || idx?.skipped === 'external'
    ? 'Google shares indexing data only with the website owner, so indexing was not checked for this website.'
    : !idx || idx.skipped === 'not_connected'
    ? 'Search Console was not connected, so indexing was not checked.'
    : idx.skipped === 'off'
      ? 'URL Inspection was turned off for this audit.'
      : idx.skipped === 'stopped'
        ? 'The audit was stopped early, so indexing was not checked.'
      : idx.error || (idx.inspected ? null : 'No URLs were inspected.');
  return {
    runId: s.runId,
    runDate: s.finishedAt,
    previousRunDate: s.prevFinishedAt ?? null,
    partial: !!s.partial,
    home: s.home,
    pagesCrawled: s.pages,
    indexablePages: s.stats?.indexable ?? 0,
    score: s.score,
    previousScore: s.prevScore ?? null,
    scoreNote: AUDIT_SCORE_NOTE,
    counts: { error: s.counts.error, warning: s.counts.warning, notice: s.counts.notice },
    types: { error: s.types.error, warning: s.types.warning, notice: s.types.notice },
    categories: (s.categories || []).map(c => ({ id: c.id, label: c.label, score: c.score, error: c.error, warning: c.warning, notice: c.notice })),
    topIssues: (s.top || []).slice(0, 10).map(t => ({
      id: t.id, title: t.title, severity: t.sev, category: t.cat, categoryLabel: AUDIT_CATEGORY_LABELS[t.cat] || t.cat,
      count: t.count, previousCount: t.prevCount, status: t.status
    })),
    compare: s.compare ?? null,
    fixedIssues: (s.fixed || []).map(f => ({ id: f.id, title: f.title, severity: f.sev, previousCount: f.prevCount })),
    cwv: {
      available: !!cwv && !!(cwv.origin.phone || cwv.origin.desktop || cwv.psiMobile !== null || cwv.psiDesktop !== null),
      note: cwvNote,
      phone: cwv?.origin.phone ?? null,
      desktop: cwv?.origin.desktop ?? null,
      psiMobile: cwv?.psiMobile ?? null,
      psiDesktop: cwv?.psiDesktop ?? null,
      psiUrls: cwv?.psiUrls ?? 0
    },
    indexing: {
      available: !!idx && idx.inspected > 0,
      note: idxNote,
      inspected: idx?.inspected ?? 0,
      indexed: idx?.indexed ?? 0,
      notIndexed: idx?.notIndexed ?? 0,
      canonicalMismatch: idx?.canonicalMismatch ?? 0,
      richIssues: idx?.richIssues ?? 0,
      coverage: idx?.coverage ?? []
    },
    history
  };
}

/**
 * Data for the report builder's Site audit section: the newest finished audit.
 * Returns null when the module is off, there is no finished audit, or the request fails (the section is then hidden).
 */
export async function getAuditReportData(websiteId: string): Promise<AuditReportData | null> {
  if (!websiteId || !isModuleEnabled('audit')) return null;
  try {
    const [{ summary }, runs] = await Promise.all([auditApi.summary(websiteId), auditApi.runs(websiteId).catch(() => ({ runs: [] }))]);
    if (!summary || typeof summary.score !== 'number') return null;
    const history = (runs.runs || [])
      .filter(r => r.status === 'done' && r.finishedAt)
      .map(r => ({ runDate: r.finishedAt as string, score: r.score ?? null }))
      .reverse();
    return auditReportFromSummary(summary, history);
  } catch {
    return null;
  }
}
