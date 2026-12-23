import { api } from './api';
import { aiService, aiSetupProblem } from './aiService';
import { storage } from './storage';
import type { BusinessProfile, Website } from '../types';

export const emptyBusiness = (): BusinessProfile => ({ summary: '', industry: '', businessModel: '', offerings: [], targetAudience: [], markets: [], competitors: [], usps: [], goals: [], marketInsights: [], brandVoice: '', keyTopics: [] });

/** Fields of the business profile, in the order they are shown and sent to the AI. */
export const BUSINESS_FIELDS: { key: keyof BusinessProfile; label: string; list?: boolean; hint: string }[] = [
  { key: 'summary', label: 'What the business does', hint: 'Two or three sentences in plain words' },
  { key: 'industry', label: 'Industry', hint: 'e.g. Industrial automation, Dental clinic, B2B SaaS' },
  { key: 'businessModel', label: 'Business model', hint: 'e.g. B2B manufacturer selling through distributors' },
  { key: 'offerings', label: 'Products and services', list: true, hint: 'Main products or services' },
  { key: 'targetAudience', label: 'Target audience', list: true, hint: 'Who buys: roles, segments, company size' },
  { key: 'markets', label: 'Markets and locations', list: true, hint: 'Countries, regions or cities served' },
  { key: 'competitors', label: 'Competitors', list: true, hint: 'Names or domains' },
  { key: 'usps', label: 'Strengths (USPs)', list: true, hint: 'Why customers choose this business' },
  { key: 'goals', label: 'Goals from SEO', list: true, hint: 'e.g. More enquiries for product X, rank in Pune' },
  { key: 'keyTopics', label: 'Key topics and keywords', list: true, hint: 'Topics the site should be known for' },
  { key: 'marketInsights', label: 'Market insights', list: true, hint: 'Trends, seasonality, opportunities (AI suggestions, please check)' },
  { key: 'brandVoice', label: 'Brand voice', hint: 'e.g. Expert and practical, friendly, formal' }
];

const aiReady = () => !aiSetupProblem(storage.getGlobalSettings().aiSettings);
export const businessAiAvailable = aiReady;
/** Why "Analyze with AI" cannot run ('' when it can). */
export const businessAiProblem = () => aiSetupProblem(storage.getGlobalSettings().aiSettings);

const noDashes = (t: string) => t.replace(/\s*—\s*/g, ', ').replace(/\s+–\s+/g, ', ').trim();
const strList = (v: unknown) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n|;|,(?![^(]*\))/) : []).map(x => noDashes(String(x))).filter(Boolean).slice(0, 12);

/** What Search Console says people search for (helps the AI see the real audience). */
function searchSignals(websiteId?: string) {
  if (!websiteId) return { queries: [] as string[], pages: [] as string[] };
  const q = new Map<string, number>();
  const p = new Map<string, number>();
  for (const r of storage.getGscMetrics(websiteId) as any[]) {
    if (r.query) q.set(r.query, (q.get(r.query) || 0) + (r.clicks || 0) + (r.impressions || 0) / 50);
    const path = r.cleanPath || r.pageUrl;
    if (path) p.set(path, (p.get(path) || 0) + (r.clicks || 0));
  }
  const top = (m: Map<string, number>, n: number) => Array.from(m).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
  return { queries: top(q, 40), pages: top(p, 20) };
}

/** Steps of an analysis, for the progress line on screen. */
export type BusinessAnalysisStage = 'reading' | 'asking' | 'done';

/** The result of an analysis: the profile, plus a note when the website could not be read. */
export interface BusinessAnalysis {
  profile: BusinessProfile;
  /** Set when the website could not be read: the profile was written from the name, domain and other signals. */
  scanWarning?: string;
}

interface SiteScan {
  ok?: boolean;
  status?: number;
  reason?: string;
  lang?: string;
  nav?: string[];
  schemaTypes?: string[];
  pages?: { url: string; title: string; description: string; headings?: string[]; text?: string }[];
}

/** Read the website through the server. Never throws: a failed read comes back as {ok:false, reason}. */
async function scanSite(domain: string): Promise<SiteScan> {
  try {
    const scan = await api<SiteScan>('site-scan?domain=' + encodeURIComponent(domain), { noReport: true });
    if (scan && scan.ok !== false && (scan.pages || []).length) return { ...scan, ok: true };
    return { ok: false, status: scan?.status || 0, reason: scan?.reason || 'no page could be read' };
  } catch (e: any) {
    // Old servers answer 502 with a message; a network failure or a throttle (429) lands here too.
    return { ok: false, status: e?.status || 0, reason: e?.message || 'the server could not read it' };
  }
}

/**
 * Read the website (homepage + About page via the server), add Search Console signals when the project has them,
 * and ask the configured AI for a business profile with market research. When the website cannot be read
 * (it blocks bots, 403, timeout, firewall) the AI still writes a profile from the name, domain, search signals and
 * its own knowledge, and `scanWarning` says why it is less precise.
 */
export async function analyzeBusinessDetailed(
  input: { name: string; domain: string; websiteId?: string; current?: BusinessProfile },
  onStage?: (stage: BusinessAnalysisStage) => void
): Promise<BusinessAnalysis> {
  const problem = aiSetupProblem(storage.getGlobalSettings().aiSettings);
  if (problem) throw new Error(problem);
  const domain = (input.domain || '').trim();
  if (!domain) throw new Error('Enter the project domain first, e.g. example.com.');
  onStage?.('reading');
  const scan = await scanSite(domain);
  // the project's Search Console queries (its data is downloaded for this if the project is not open)
  const signals = input.websiteId ? await storage.withSite(input.websiteId, () => searchSignals(input.websiteId)).catch(() => searchSignals()) : searchSignals();
  const scanWarning = scan.ok
    ? undefined
    : `The website ${domain} could not be read${scan.status ? ` (HTTP ${scan.status})` : ''}: ${String(scan.reason || '').replace(/\.$/, '')}. The profile was written from the name, domain${signals.queries.length ? ', Search Console queries' : ''} and the AI's general knowledge, so it is less precise. Please check it.`;
  const system = [
    'You are a senior SEO strategist and market researcher. You write a short, factual business profile that monthly SEO reports will use.',
    scan.ok
      ? 'Use the website content as the main source. Use your general knowledge of the industry for market insights and likely competitors, and keep those realistic.'
      : 'The website could not be read. Use the business name, the domain, the search queries (when given) and what you know about this business or its industry. Do not invent specific facts: leave a value empty when you are unsure.',
    'Reply with JSON only (no markdown), with these keys:',
    'summary (2 to 3 sentences), industry, businessModel, brandVoice (strings);',
    'offerings, targetAudience, markets, competitors, usps, goals, keyTopics, marketInsights (arrays of short strings, at most 8 each).',
    'goals: what this business most likely wants from organic search. marketInsights: trends, seasonality, demand drivers or opportunities in this market.',
    'Plain text, no em dashes. Leave a value empty rather than guessing wildly.'
  ].join('\n');
  const pages = scan.ok
    ? `Website language: ${scan.lang || 'unknown'}
Site navigation: ${(scan.nav || []).join(' | ')}
Structured data types: ${(scan.schemaTypes || []).join(', ') || 'none'}

Pages read:
${(scan.pages || []).map(p => `URL: ${p.url}\nTitle: ${p.title}\nDescription: ${p.description}\nHeadings: ${(p.headings || []).join(' | ')}\nText: ${String(p.text || '').slice(0, 3500)}`).join('\n\n')}`
    : `The website could not be read (${scan.reason || 'no answer'}).`;
  const prompt = `Business name: ${input.name || '(not given)'}
Domain: ${domain}
${pages}
${signals.queries.length ? `\nTop Google search queries for this site: ${signals.queries.join(', ')}\nTop pages by clicks: ${signals.pages.join(', ')}` : ''}
${input.current && input.current.summary ? `\nExisting profile to improve (keep facts the user wrote unless the site contradicts them):\n${JSON.stringify(input.current)}` : ''}`;
  onStage?.('asking');
  let reply: string;
  try {
    reply = await aiService.callModel(storage.getGlobalSettings().aiSettings, system, prompt);
  } catch (e) {
    throw new Error('The AI request failed: ' + (e instanceof Error ? e.message : String(e)));
  }
  const m = (reply || '').replace(/```(?:json)?/gi, '').match(/\{[\s\S]*\}/);
  let j: any;
  try {
    j = JSON.parse(m ? m[0] : '');
  } catch {
    throw new Error('The AI reply was not valid JSON. Please try again.');
  }
  const b = emptyBusiness();
  for (const f of BUSINESS_FIELDS) (b as any)[f.key] = f.list ? strList(j[f.key]) : noDashes(String(j[f.key] ?? ''));
  if (!hasBusiness(b)) throw new Error('The AI did not return a usable profile. Please try again or fill it in by hand.');
  onStage?.('done');
  return { profile: { ...b, source: 'ai', analyzedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }, scanWarning };
}

/** analyzeBusinessDetailed without the progress and the scan note (kept for callers that only need the profile). */
export async function analyzeBusiness(input: { name: string; domain: string; websiteId?: string; current?: BusinessProfile }): Promise<BusinessProfile> {
  return (await analyzeBusinessDetailed(input)).profile;
}

/** True when the profile has something worth using. */
export const hasBusiness = (b?: BusinessProfile | null) => !!b && !!(b.summary || b.industry || b.offerings?.length || b.targetAudience?.length);

/** True when no field of the profile holds any text (then it is not saved at all). */
export const isEmptyBusiness = (b?: BusinessProfile | null) => !b || BUSINESS_FIELDS.every(f => { const v = (b as any)[f.key]; return Array.isArray(v) ? !v.length : !String(v || '').trim(); });

/** Compact text block for AI prompts (reports, section rewrites, task planning). */
export function businessContext(website?: Pick<Website, 'name' | 'domain' | 'business'> | null): string {
  const b = website?.business;
  if (!hasBusiness(b)) return '';
  const lines = BUSINESS_FIELDS.map(f => {
    const v = (b as any)[f.key];
    const t = Array.isArray(v) ? v.join('; ') : String(v || '');
    return t ? `${f.label}: ${t}` : '';
  }).filter(Boolean);
  return `Business profile of ${website!.name} (${website!.domain}):\n${lines.join('\n')}`;
}
