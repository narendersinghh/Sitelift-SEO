// Optional AI for Market analysis: topic labels / intents / merges and the market brief.
// The AI only sees computed tables; every number it returns must cite a fact id and is checked against it.

import { aiService } from './aiService';
import { storage } from './storage';
import { businessContext, businessAiAvailable } from './businessAi';
import type { Website } from '../types';
import type { BriefFact, BriefItem, BriefNumber, Intent, MarketBrief, TopicAiItem, VolumesStore } from '../types/market';
import type { IdeaRow, MarketAnalysis, Topic } from './marketEngine';
import { MONTHS } from './marketEngine';

export const marketAiAvailable = () => businessAiAvailable();

const noDashes = (t: string) => t.replace(/\s*—\s*/g, ', ').replace(/\s+–\s+/g, ', ').trim();

/** Pull the JSON object out of a model reply (code fences, leading prose). */
export function extractJson(text: string): any {
  const s = text.replace(/```json/gi, '```');
  const fence = s.match(/```([\s\S]*?)```/);
  const body = fence ? fence[1] : s;
  const a = body.indexOf('{');
  const b = body.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('The AI reply did not contain JSON.');
  return JSON.parse(body.slice(a, b + 1));
}

const INTENTS: Intent[] = ['informational', 'commercial', 'transactional', 'navigational'];

/* ------------------------------ Topic refinement ------------------------------ */

export function topicPrompt(website: Website, topics: Topic[]): { system: string; prompt: string; ids: string[] } {
  const list = topics.filter(t => !t.isBrand && !t.isOther).slice(0, 40);
  const ctx = businessContext(website);
  const rows = list.map(t => ({ id: t.key, label: t.ruleLabel, rule_intent: t.intent, queries: t.queries.slice(0, 8).map(q => q.q) }));
  return {
    ids: list.map(t => t.key),
    system: 'You organise search queries into topics for an SEO tool. You only rename, classify and merge the clusters you are given. Output only JSON.',
    prompt: `${ctx ? ctx + '\n\n' : ''}Search topic clusters built from this website's Search Console queries:
${JSON.stringify(rows)}

For each cluster return a short topic name (2-5 words, plain words, no punctuation dashes), the search intent (informational, commercial, transactional or navigational) and, only when two clusters clearly mean the same thing, "mergeInto" with the id of the cluster to merge into (otherwise null).
Use only the ids above. Do not add numbers.
Return exactly: {"topics":[{"id":"...","label":"...","intent":"...","mergeInto":null}]}`
  };
}

export function parseTopicReply(text: string, ids: string[]): Record<string, TopicAiItem> {
  const j = extractJson(text);
  const known = new Set(ids);
  const out: Record<string, TopicAiItem> = {};
  for (const t of Array.isArray(j?.topics) ? j.topics : []) {
    if (!t || typeof t.id !== 'string' || !known.has(t.id)) continue;
    const item: TopicAiItem = {};
    if (typeof t.label === 'string' && t.label.trim()) item.label = noDashes(t.label).replace(/\s+/g, ' ').slice(0, 60);
    if (INTENTS.includes(t.intent)) item.intent = t.intent;
    if (typeof t.mergeInto === 'string' && known.has(t.mergeInto) && t.mergeInto !== t.id) item.mergeInto = t.mergeInto;
    out[t.id] = item;
  }
  // No chains: a cluster that others merge into cannot itself be merged away.
  for (const k of Object.keys(out)) {
    const m = out[k].mergeInto;
    if (m && out[m]?.mergeInto) delete out[k].mergeInto;
  }
  if (!Object.keys(out).length) throw new Error('The AI reply had no usable topics.');
  return out;
}

export async function refineTopics(website: Website, topics: Topic[]): Promise<Record<string, TopicAiItem>> {
  const ai = storage.getSettings().aiSettings;
  const { system, prompt, ids } = topicPrompt(website, topics);
  const reply = await aiService.callModel({ ...ai, temperature: 0.2 }, system, prompt);
  return parseTopicReply(reply, ids);
}

/* ------------------------------ Market brief ------------------------------ */

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The facts table: every number the AI may use, with an id it must cite. */
export function buildFacts(website: Website, a: MarketAnalysis, ideas: IdeaRow[], volumes: VolumesStore | null, targetPosition: number): BriefFact[] {
  const f: BriefFact[] = [];
  const add = (label: string, value: number | string | null | undefined, unit: string, kind: BriefFact['kind'], source: string) => {
    if (value === null || value === undefined || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return;
    f.push({ id: `F${f.length + 1}`, label, value: typeof value === 'number' ? r1(value) : value, unit, kind, source });
  };
  const gsc = a.data.source === 'gsc_api' ? 'Search Console API' : 'Search Console (synced rows)';
  const seg = a.demandKey === 'nonBrand' ? 'non-brand' : 'all';
  const ti = a.trend.impressions;
  add(`${seg} impressions, last ${ti?.days ?? a.windowDays} days`, ti?.last.total, 'impressions', 'measured', gsc);
  add(`${seg} impressions, the ${ti?.days ?? ''} days before`, ti?.prev?.total, 'impressions', 'measured', gsc);
  add(`${seg} impressions change`, ti?.levelChangePct, '%', 'measured', gsc);
  add(`${seg} clicks, last ${a.trend.clicks?.days ?? ''} days`, a.trend.clicks?.last.total, 'clicks', 'measured', gsc);
  add(`${seg} impressions trend slope (latest window)`, ti?.last.slopePctPer30d, '% per 30 days', 'measured', gsc);
  add(`${seg} impressions year over year (90 days)`, a.yoy.impressions90?.changePct, '%', 'measured', gsc);
  add(`${seg} clicks year over year (90 days)`, a.yoy.clicks90?.changePct, '%', 'measured', gsc);
  add('Brand share of clicks', a.brand?.brandShareClicks, '%', 'measured', gsc);
  add('Days of Search Console history', a.historyDays, 'days', 'measured', gsc);
  const s = a.seasonality.impressions || a.seasonality.clicks;
  s?.months.forEach(m => m.index !== null && add(`Seasonality index ${MONTHS[m.month - 1]}${s.provisional ? ' (provisional)' : ''}`, m.index, 'index (1 = average)', 'measured', gsc));
  a.topics
    .filter(t => !t.isBrand && !t.isOther)
    .slice(0, 15)
    .forEach(t => {
      add(`Topic "${t.label}" impressions`, t.cur.impressions, 'impressions', 'measured', gsc);
      add(`Topic "${t.label}" impressions change`, t.changePct, '%', 'measured', gsc);
      add(`Topic "${t.label}" average position`, t.cur.position, 'position', 'measured', gsc);
      add(`Topic "${t.label}" extra clicks per ${a.windowDays} days at position ${targetPosition}`, t.opportunity, 'clicks', 'estimated', 'CTR model');
    });
  ideas
    .filter(i => i.isQuestion)
    .slice(0, 10)
    .forEach(i => add('Question people search', i.text, '', 'measured', i.sources.join(', ')));
  if (volumes)
    Object.values(volumes.items)
      .filter(v => v.volume !== null)
      .sort((x, y) => (y.volume || 0) - (x.volume || 0))
      .slice(0, 15)
      .forEach(v => add(`Monthly Google searches "${v.keyword}"`, v.volume, 'searches per month', 'third_party', 'DataForSEO (Google Ads)'));
  const b = website.business;
  if (b) {
    const p = (label: string, v?: string | string[]) => {
      const t = Array.isArray(v) ? v.join('; ') : v;
      if (t) add(label, t, '', 'profile', 'Business profile');
    };
    p('Industry', b.industry);
    p('Business model', b.businessModel);
    p('Offerings', b.offerings);
    p('Target audience', b.targetAudience);
    p('Markets', b.markets);
    p('Competitors', b.competitors);
    p('USPs', b.usps);
    p('Goals', b.goals);
  }
  return f;
}

export function briefPrompt(website: Website, facts: BriefFact[]): { system: string; prompt: string } {
  return {
    system: 'You are a careful market analyst for an SEO tool. You use only the facts you are given and output only JSON.',
    prompt: `${businessContext(website)}

FACTS (the only data you may use; cite their ids):
${facts.map(x => `${x.id} | ${x.kind} | ${x.label} | ${x.value}${x.unit ? ' ' + x.unit : ''} | ${x.source}`).join('\n')}

Write a market brief for ${website.name} (${website.domain}) as strict JSON with this shape:
{
 "summary": "3-4 sentences",
 "audienceSegments": [{"title": "...", "text": "...", "source_ids": ["F.."]}],
 "positioning": [{"title": "...", "text": "...", "source_ids": ["F.."]}],
 "opportunities": [{"title": "...", "text": "...", "source_ids": ["F.."], "numbers": [NUMBER]}],
 "risks": [{"title": "...", "text": "...", "source_ids": ["F.."]}],
 "sizing": [NUMBER]
}
NUMBER = {"label": "...", "value": number or null, "unit": "...", "low": number or null, "high": number or null, "basis": ["..."], "source_ids": ["F.."], "confidence": "low|medium|high", "type": "measured|third_party|estimated|ai_estimate"}
Rules:
- Every number must be a NUMBER object citing the fact ids it comes from. A measured, third_party or estimated value must equal the cited fact.
- Do not write digits in summary, title or text unless you copy them exactly from a cited fact.
- "sizing" is optional market sizing. Give only ranges (low and high, value null), type "ai_estimate", with the basis and your confidence. Use null rather than guess. Never present sizing as measured.
- Do not state traffic, revenue or volumes for competitors. Do not use facts after your knowledge.
- 2-4 items per list. Plain words, no dashes as punctuation.`
  };
}

const numRx = /(?<![A-Za-z])\d[\d,]*(?:\.\d+)?%?/g;

/** Numbers written in prose must appear among the facts (rounded the usual ways). */
function proseNumbersOk(text: string, facts: BriefFact[]): boolean {
  const vals = facts.filter(f => typeof f.value === 'number').map(f => f.value as number);
  const strFacts = facts.filter(f => typeof f.value === 'string').map(f => String(f.value));
  for (const m of text.match(numRx) || []) {
    const n = parseFloat(m.replace(/,/g, '').replace('%', ''));
    if (!Number.isFinite(n)) continue;
    if (strFacts.some(s => s.includes(m))) continue;
    const hit = vals.some(v => Math.abs(v - n) <= Math.max(0.5, Math.abs(v) * 0.01) || Math.abs(Math.abs(v) - n) <= Math.max(0.5, Math.abs(v) * 0.01));
    if (!hit) return false;
  }
  return true;
}

function checkNumber(n: any, facts: Map<string, BriefFact>, forceAi: boolean): BriefNumber | null {
  if (!n || typeof n !== 'object') return null;
  const num = (v: any) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v) ? +v : null);
  const ids = (Array.isArray(n.source_ids) ? n.source_ids : []).filter((x: any) => typeof x === 'string' && facts.has(x));
  const out: BriefNumber = {
    label: noDashes(String(n.label || '')).slice(0, 120),
    value: num(n.value),
    unit: String(n.unit || '').slice(0, 40),
    low: num(n.low),
    high: num(n.high),
    basis: (Array.isArray(n.basis) ? n.basis : []).map((x: any) => noDashes(String(x)).slice(0, 300)).filter(Boolean).slice(0, 6),
    source_ids: ids,
    confidence: ['low', 'medium', 'high'].includes(n.confidence) ? n.confidence : 'low',
    type: forceAi ? 'ai_estimate' : ['measured', 'third_party', 'estimated', 'ai_estimate'].includes(n.type) ? n.type : 'ai_estimate'
  };
  if (out.type === 'ai_estimate') {
    // AI estimates are ranges with a basis, never point values.
    if (out.low === null || out.high === null || out.low > out.high || !out.basis.length) return null;
    out.value = null;
    return out;
  }
  const cited = ids.map((i: string) => facts.get(i)!).filter((f: BriefFact) => typeof f.value === 'number');
  out.unverified = out.value === null || !cited.some((f: BriefFact) => Math.abs((f.value as number) - (out.value as number)) <= Math.max(0.05, Math.abs(f.value as number) * 0.01));
  return out;
}

/** Validate the model's brief against the facts table. Returns the cleaned brief and warnings. */
export function validateBrief(raw: any, facts: BriefFact[]): { brief: MarketBrief; warnings: string[] } {
  const fm = new Map(facts.map(f => [f.id, f]));
  const warnings: string[] = [];
  const items = (list: any, name: string): BriefItem[] =>
    (Array.isArray(list) ? list : []).slice(0, 6).flatMap((it: any) => {
      if (!it || typeof it !== 'object') return [];
      const title = noDashes(String(it.title || '')).slice(0, 160);
      const text = noDashes(String(it.text || '')).slice(0, 1200);
      if (!title && !text) return [];
      const ids = (Array.isArray(it.source_ids) ? it.source_ids : []).filter((x: any) => typeof x === 'string' && fm.has(x));
      const numbers = (Array.isArray(it.numbers) ? it.numbers : []).map((n: any) => checkNumber(n, fm, false)).filter(Boolean) as BriefNumber[];
      const unverified = !proseNumbersOk(`${title} ${text}`, ids.length ? ids.map((i: string) => fm.get(i)!) : facts) || numbers.some(n => n.unverified);
      if (unverified) warnings.push(`${name}: "${title || text.slice(0, 40)}" has a number that does not match its cited facts.`);
      if (!ids.length) warnings.push(`${name}: "${title || text.slice(0, 40)}" cites no facts.`);
      return [{ title, text, source_ids: ids, numbers, unverified }];
    });
  const sizingIn = Array.isArray(raw?.sizing) ? raw.sizing : [];
  const sizing = sizingIn.map((n: any) => checkNumber(n, fm, true)).filter(Boolean) as BriefNumber[];
  if (sizing.length < sizingIn.length) warnings.push(`${sizingIn.length - sizing.length} sizing item(s) were dropped: sizing must be a range with its basis.`);
  const summary = noDashes(String(raw?.summary || '')).slice(0, 2000);
  if (!proseNumbersOk(summary, facts)) warnings.push('The summary has a number that is not in the facts table.');
  const brief: MarketBrief = {
    summary,
    audienceSegments: items(raw?.audienceSegments, 'Audience'),
    positioning: items(raw?.positioning, 'Positioning'),
    opportunities: items(raw?.opportunities, 'Opportunity'),
    risks: items(raw?.risks, 'Risk'),
    sizing
  };
  if (!brief.summary && !brief.opportunities.length) throw new Error('The AI reply had no usable brief.');
  return { brief, warnings };
}

export async function generateBrief(website: Website, facts: BriefFact[]): Promise<{ brief: MarketBrief; warnings: string[]; model: string }> {
  const ai = storage.getSettings().aiSettings;
  const { system, prompt } = briefPrompt(website, facts);
  const reply = await aiService.callModel({ ...ai, temperature: 0.3 }, system, prompt);
  const v = validateBrief(extractJson(reply), facts);
  return { ...v, model: (ai.model || ai.provider || '').trim() };
}
