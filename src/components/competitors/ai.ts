import { aiService } from '../../services/aiService';
import { storage } from '../../services/storage';
import { businessContext } from '../../services/businessAi';
import type { Website } from '../../types';
import type { CmpOverview } from '../../types/competitors';

/** The workspace AI is optional: features using it are hidden when it is not set up. */
export const aiReady = () => {
  const ai: any = storage.getGlobalSettings().aiSettings;
  return !!ai && !!ai.enabled && !!((ai.apiKey || '').trim() || (ai.customEndpoint || '').trim());
};
export const aiModel = () => {
  const ai: any = storage.getGlobalSettings().aiSettings || {};
  return `${ai.provider || ''}${ai.model ? ' ' + ai.model : ''}`.trim();
};

const SYSTEM = [
  'You are an SEO analyst. Summarise only the data given to you. Do not add facts, numbers, competitors or claims that are not in the data.',
  'If the data does not support a point, leave it out. Write plain text, short sentences, no markdown headings, no em dashes.',
  'Use at most 120 words.'
].join('\n');

const clean = (t: string) => t.replace(/```[a-z]*|```/gi, '').replace(/\s*\u2014\s*/g, ', ').replace(/\s+\u2013\s+/g, ', ').trim();

/** Positioning and strengths of one competitor, from its profile and its rankings in the sample. */
export async function summariseCompetitor(website: Website, data: CmpOverview, domain: string): Promise<{ text: string; basis: string[] }> {
  const p = data.profiles[domain];
  const a = data.analysis;
  const d = a?.domains.find(x => x.domain === domain);
  const h = a?.headToHead.find(x => x.domain === domain);
  const basis: string[] = [];
  const lines: string[] = [`Competitor: ${domain}`, `Our site: ${data.siteDomain}`];
  if (p?.home) {
    basis.push('homepage scan');
    lines.push(`Homepage title: ${p.home.title}`, `Meta description: ${p.home.description}`, `Headings: ${p.home.headings.slice(0, 15).join(' | ')}`, `Navigation: ${p.home.nav.slice(0, 20).join(' | ')}`, `Schema types: ${p.home.schemaTypes.join(', ') || 'none'}`, `Homepage words: ${p.home.wordCount}`);
  }
  if (p?.tech?.length) { basis.push('tech fingerprint'); lines.push(`Technology: ${p.tech.map(t => t.name).join(', ')}`); }
  if (p?.sitemap) { basis.push('sitemap count'); lines.push(`Pages in sitemaps: ${p.sitemap.pages}${p.sitemap.complete ? '' : ' (minimum)'}`); }
  if (d && a) {
    basis.push('SERP sample');
    lines.push(`Share of voice in our ${a.keywordsCounted}-keyword sample: ${((d.sov || 0) * 100).toFixed(1)}% (ours ${((a.domains[0].sov || 0) * 100).toFixed(1)}%)`, `Top 10 rankings: ${d.top10}, top 3: ${d.top3}`);
    if (h) {
      lines.push(`Keywords where they beat us: ${h.lossList.slice(0, 15).map(r => `${r.keyword} (them #${r.compPos}, us ${r.sitePos ?? 'not ranking'})`).join('; ') || 'none'}`);
      lines.push(`Keywords where we beat them: ${h.winList.slice(0, 10).map(r => r.keyword).join('; ') || 'none'}`);
      const urls = new Map<string, number>();
      h.lossList.forEach(r => r.compUrl && urls.set(r.compUrl.replace(/^https?:\/\/[^/]+/, '') || '/', (urls.get(r.compUrl.replace(/^https?:\/\/[^/]+/, '') || '/') || 0) + 1));
      lines.push(`Their ranking pages (path: keywords won): ${Array.from(urls).sort((x, y) => y[1] - x[1]).slice(0, 10).map(([u, n]) => `${u}: ${n}`).join('; ')}`);
    }
  }
  const ctx = businessContext(website);
  const prompt = `${ctx ? ctx + '\n\n' : ''}DATA\n${lines.join('\n')}\n\nWrite: 1) how this competitor positions itself (offer, audience) based on its homepage; 2) where it is stronger than us in search and which page types win; 3) two or three concrete content or SEO gaps for us. Only from the data.`;
  const text = clean(await aiService.callModel(storage.getGlobalSettings().aiSettings, SYSTEM, prompt));
  if (!text) throw new Error('The AI returned an empty answer.');
  return { text, basis };
}

/** Content gaps across all competitors, from the gap list and the competitor pages that win several gaps. */
export async function summariseGaps(website: Website, data: CmpOverview): Promise<{ text: string; basis: string[] }> {
  const a = data.analysis;
  if (!a) throw new Error('Run the analysis first.');
  const gaps = a.gaps.slice(0, 40).map(g => `${g.keyword} (weight ${Math.round(g.weight)}; ${g.competitors.map(c => `${c.domain} #${c.pos}`).join(', ')})`);
  const clusters = a.gapClusters.slice(0, 12).map(c => `${c.url}: ${c.keywords.slice(0, 6).join(', ')}`);
  const ctx = businessContext(website);
  const prompt = `${ctx ? ctx + '\n\n' : ''}Our site: ${data.siteDomain}\nKeyword gaps (a competitor ranks top 10, we are not in the top 20):\n${gaps.join('\n')}\n\nCompetitor pages that rank for several gap keywords:\n${clusters.join('\n') || 'none'}\n\nGroup the gaps into 3 to 5 topics, name the page type that wins each topic, and say which topic to tackle first by weight. Only from the data.`;
  const text = clean(await aiService.callModel(storage.getGlobalSettings().aiSettings, SYSTEM.replace('120 words', '160 words'), prompt));
  if (!text) throw new Error('The AI returned an empty answer.');
  return { text, basis: [`${Math.min(40, a.gaps.length)} top gaps`, `${Math.min(12, a.gapClusters.length)} gap clusters`] };
}
