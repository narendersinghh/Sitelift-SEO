import { CompanyProfile, MonthlyReport, ReportEditable, ReportSectionId, Website } from '../types';
import { aiService } from './aiService';
import { storage } from './storage';
import { sectionLabel } from './reportGenerator';
import { listEditables } from '../components/reports/reportHtml';
import { prepareReport, reportRecommendations, soundsNegative, visibleSections } from '../components/reports/reportShared';
import { businessContext } from './businessAi';

/** Result of asking the built-in AI to rewrite one report section. Applied by the builder into config.notes / config.edits. */
export interface SectionAiResult {
  /** New commentary for the section (config.notes[section]); undefined = unchanged. */
  notes?: string;
  /** New text for editable items of the section, keyed by edit key (config.edits). */
  edits: Record<string, string>;
  /** Suggestions that were left out, with the reason (keys of another section, changed numbers, negative wording in positive tone). */
  skipped?: string[];
}

/** Ready-made instructions for the section AI popover. */
export const SECTION_AI_PRESETS: { label: string; prompt: string }[] = [
  { label: 'Make it positive', prompt: 'Make this section upbeat and positive. Focus on wins and progress, and leave out wording about drops.' },
  { label: 'Shorter', prompt: 'Make the texts in this section shorter and easier to scan.' },
  { label: 'Explain in plain words', prompt: 'Explain this section in plain words for a client who is not an SEO expert.' },
  { label: 'More detail', prompt: 'Add a little more detail and context to this section, using only the data given.' },
  { label: 'Write commentary', prompt: 'Write a short commentary (2 to 3 sentences) for this section that explains what the numbers mean for the client.' },
  {
    label: 'Tie to business goals',
    prompt: "Relate this section to the business's goals, audience and offerings from the business profile: explain what the results mean for those goals in a short commentary."
  }
];

/** Fixed instruction of "Write with AI" in Review & edit (commentary for the Executive summary and Recommendations). */
export const WRITE_WITH_AI_PROMPT =
  'Write a short commentary (2 to 4 sentences) for this section for the client. Explain what this period means for the business, its audience and its goals, using only the data given. Keep all texts and numbers as they are; only write the commentary.';
/** Sections "Write with AI" writes commentary for. */
export const WRITE_WITH_AI_SECTIONS: ReportSectionId[] = ['summary', 'recommendations'];

const NOT_CONFIGURED = 'The built-in AI is not set up. Turn it on and add an API key in Settings, AI.';
const NOTES_MAX = 1500;
/** Section editables only need the report data; the company profile does not change them. */
const NO_COMPANY: CompanyProfile = { name: '', logoUrl: '', website: '', email: '', phone: '', address: '', brandColor: '', footerText: '', preparedBy: '' };

const aiConfig = () => storage.getGlobalSettings().aiSettings;

/** True when the built-in AI is configured (Settings, AI): switched on with an API key or a custom endpoint. */
export function reportAiAvailable(): boolean {
  const ai = aiConfig();
  return !!ai && !!ai.enabled && !!((ai.apiKey || '').trim() || (ai.customEndpoint || '').trim());
}

/** Reports never show em dashes: a colon in short labels, a comma elsewhere. Spaced en dashes too. */
const noDashes = (t: string, label: boolean) => t.replace(/\s*\u2014\s*/g, label ? ': ' : ', ').replace(/\s+\u2013\s+/g, ', ');
/** Numbers in a text ("1,234", "12.5", "#3"), normalised for comparison. */
const numbersIn = (t: string) => new Set((t.match(/\d[\d,]*(?:\.\d+)?/g) || []).map(n => n.replace(/,/g, '').replace(/\.0+$/, '')));
/** The instruction explicitly asks to change figures. */
const asksForNumbers = (prompt: string) =>
  /\b(numbers?|figures?|values?|metrics?|stats?|statistics|kpis?|totals?|counts?|digits?)\b/i.test(prompt) || /\b(set|change|update|correct|fix|replace|make)\b[^.]*?\bto\s+[#+-]?\d/i.test(prompt);

const pct1 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 1000) / 10);

/** Headline research figures of the research sections shown in the report (for the summary and recommendations). */
const researchDigest = (report: MonthlyReport): Record<string, unknown> | undefined => {
  const s = report.snapshotData;
  const shown = new Set(visibleSections(report));
  const out: Record<string, unknown> = {};
  if (shown.has('site_audit') && s.siteAudit) {
    const a = s.siteAudit;
    out.siteAudit = { healthScore: a.score, previousHealthScore: a.previousScore, errors: a.counts.error, warnings: a.counts.warning, notices: a.counts.notice, pagesCrawled: a.pagesCrawled, source: 'Measured (crawl)' };
  }
  if (shown.has('competitors') && s.competitors) {
    const site = s.competitors.shareOfVoice.find(x => x.isSite);
    out.competitors = {
      shareOfVoicePct: pct1(site?.sov),
      shareOfVoiceChangePoints: pct1(site?.change),
      keywordGaps: s.competitors.gapCount,
      keywordsCounted: s.competitors.keywordsCounted,
      source: 'Share of voice is Estimated (CTR model); positions are Third party (SERP provider)'
    };
  }
  if (shown.has('market_analysis') && s.marketAnalysis) {
    const d = s.marketAnalysis.demand;
    out.market = { nonBrandImpressions: d.nonBrandImpressions, nonBrandChangePct: d.nonBrandChangePct, nonBrandYoyPct: d.nonBrandYoyPct, brandSharePct: d.brandSharePct, source: 'Measured (Search Console)' };
  }
  return Object.keys(out).length ? out : undefined;
};

/** A compact summary of the data behind one section (after exclusions and tone), for the prompt. */
const sectionData = (report: MonthlyReport, section: ReportSectionId): unknown => {
  const prepared = prepareReport(report).report;
  const s = prepared.snapshotData;
  const top = <T,>(rows: T[] | undefined, n = 10) => (rows || []).slice(0, n);
  switch (section) {
    case 'summary':
      return { kpis: s.kpis, highlights: s.narrative, analystSummary: s.aiSummary, research: researchDigest(prepared) };
    case 'traffic':
      return { sessions: s.kpis.sessions, organicSessions: s.kpis.organicSessions, clicks: s.kpis.clicks, channels: s.channels };
    case 'topPages':
      return { pages: top(s.topPages) };
    case 'topQueries':
      return { brandSplit: s.brandSplit, nonBranded: top(s.topNonBrandedQueries), branded: top(s.topBrandedQueries) };
    case 'aiVisibility':
      return s.aiVisibility ? { ...s.aiVisibility, referrals: { ...s.aiVisibility.referrals, pages: top(s.aiVisibility.referrals.pages) } } : null;
    case 'keywords': {
      const { all: _all, ...rest } = s.keywords;
      return { ...rest, gainers: top(rest.gainers), losers: top(rest.losers) };
    }
    case 'declining':
      return { pages: top(s.declining) };
    case 'work':
      return { completed: top(s.work.completed, 15), inProgress: top(s.work.inProgress, 15), nextMonth: top(s.work.nextMonth, 15) };
    case 'pipeline':
      return { pages: top(s.pipelineWins) };
    case 'recommendations':
      return { recommendations: reportRecommendations(prepared), kpis: s.kpis, research: researchDigest(prepared) };
    case 'site_audit': {
      const a = s.siteAudit;
      if (!a) return null;
      return {
        source: 'Measured: site crawl; Core Web Vitals from the Chrome UX Report; indexing from Search Console URL Inspection',
        auditFinished: a.runDate,
        previousAudit: a.previousRunDate,
        pagesCrawled: a.pagesCrawled,
        indexablePages: a.indexablePages,
        healthScore: a.score,
        previousHealthScore: a.previousScore,
        counts: a.counts,
        issueTypes: a.types,
        categories: a.categories.map(c => ({ label: c.label, score: c.score, errors: c.error, warnings: c.warning, notices: c.notice })),
        topIssues: a.topIssues.map(i => ({ title: i.title, severity: i.severity, category: i.categoryLabel, count: i.count, previousCount: i.previousCount, status: i.status })),
        compare: a.compare,
        fixedIssues: a.fixedIssues.map(f => ({ title: f.title, severity: f.severity, previousCount: f.previousCount })),
        coreWebVitals: a.cwv.available ? { phone: a.cwv.phone, desktop: a.cwv.desktop, pageSpeedMobile: a.cwv.psiMobile, pageSpeedDesktop: a.cwv.psiDesktop } : a.cwv.note,
        indexing: a.indexing.available ? { inspected: a.indexing.inspected, indexed: a.indexing.indexed, notIndexed: a.indexing.notIndexed, canonicalMismatch: a.indexing.canonicalMismatch, richResultIssues: a.indexing.richIssues } : a.indexing.note
      };
    }
    case 'competitors': {
      const d = s.competitors;
      if (!d) return null;
      return {
        source: `Share of voice is Estimated (CTR model); positions, gaps, wins and SERP features are Third party (${d.provider})`,
        runDate: d.runDate,
        sampleSize: d.sampleSize,
        keywordsCounted: d.keywordsCounted,
        shareOfVoice: d.shareOfVoice.map(x => ({ domain: x.domain, isThisSite: x.isSite, sharePct: pct1(x.sov), changePoints: pct1(x.change), top3: x.top3, top10: x.top10, avgPosition: x.avgPosition, ...(typeof x.dr === 'number' ? { domainRatingByAhrefs: x.dr } : {}) })),
        gapCount: d.gapCount,
        topGaps: top(d.topGaps).map(g => ({ keyword: g.keyword, competitor: g.competitor, competitorPosition: g.competitorPosition, sitePosition: g.sitePosition })),
        topWins: top(d.topWins).map(w => ({ keyword: w.keyword, sitePosition: w.sitePosition, competitor: w.competitor, competitorPosition: w.competitorPosition })),
        serpFeatures: d.featureOwnership.features.map(f => ({ feature: f.label, keywords: f.keywords, sharePct: Math.round(f.share * 100) })),
        aiOverviews: d.aioCount
      };
    }
    case 'market_analysis': {
      const m = s.marketAnalysis;
      if (!m) return null;
      const t = (x: (typeof m.growingTopics)[number]) => ({ topic: x.label, impressions: x.impressions, previousImpressions: x.impressionsPrev, changePct: x.changePct, clicks: x.clicks });
      return {
        source: 'Measured (Search Console) unless marked; opportunities are Estimated (CTR model); the brief is an AI estimate',
        period: m.period,
        demand: m.demand,
        growingTopics: m.growingTopics.map(t),
        decliningTopics: m.decliningTopics.map(t),
        seasonality: m.seasonality,
        opportunitiesEstimated: m.opportunities.map(o => ({ topic: o.label, extraClicks: o.opportunityClicks, impressions: o.impressions, position: o.position, targetPosition: o.targetPosition })),
        questions: m.questions,
        aiEstimateBrief: m.brief ? { summary: m.brief.summary, opportunities: m.brief.opportunities, risks: m.brief.risks } : null
      };
    }
    case 'appendix':
      return { keywords: top(s.keywords.all, 30) };
    case 'market':
      return s.business || null;
  }
};

/** Parse the model's reply: the first JSON object in it (code fences and chatter around it are ignored). */
const parseReply = (text: string): { notes?: unknown; edits?: unknown } => {
  const body = text.replace(/```(?:json)?/gi, '');
  const a = body.indexOf('{');
  const b = body.lastIndexOf('}');
  let parsed: unknown = null;
  try {
    parsed = a >= 0 && b > a ? JSON.parse(body.slice(a, b + 1)) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('The AI reply was not valid JSON. Try again, or rephrase the instruction.');
  return parsed as { notes?: unknown; edits?: unknown };
};

/**
 * Ask the built-in AI to rewrite one section following the user's instruction (e.g. "make it upbeat",
 * "shorter", "explain the drop in plain words"). Uses the section's data and its editable texts.
 * Only keys of that section are accepted; numbers stay as they are unless the instruction asks to change
 * them (and then only items of kind 'number' change). Throws with a readable message on failure.
 */
export async function rewriteSectionWithAi(report: MonthlyReport, website: Website, section: ReportSectionId, prompt: string): Promise<SectionAiResult> {
  const instruction = (prompt || '').trim();
  if (!instruction) throw new Error('Type an instruction for the AI first.');
  const ai = aiConfig();
  if (!reportAiAvailable()) throw new Error(NOT_CONFIGURED);

  const items = listEditables(report, website, NO_COMPANY, { section });
  const byKey = new Map<string, ReportEditable>(items.map(e => [e.key, e]));
  const positive = report.config.tone === 'positive';
  const numbersOk = asksForNumbers(instruction);
  const notes = (report.config.notes[section] || '').trim();
  const period = report.snapshotData.period;
  // The project's business profile (latest saved version), unless this report is set not to use it.
  const site = website.business ? website : storage.getWebsites().find(w => w.id === website.id) || website;
  const business = report.config.useBusiness === false ? '' : businessContext(site);

  const system = [
    'You edit one section of a monthly SEO report that an agency sends to its client.',
    'Reply with JSON only, no other text: {"notes": "optional new commentary for the section", "edits": {"<key>": "<new text>"}}.',
    'Rules:',
    '- Use only keys from the editable items list. Leave out items you do not change.',
    '- Keep every fact true to the data. Never invent numbers, pages, keywords or results.',
    numbersOk
      ? '- The user asked to change figures: change items of kind "number" only as the instruction says; keep numbers inside text items as they are.'
      : '- Do not change any number. Items of kind "number" must not be edited, and numbers inside texts must stay exactly the same.',
    '- Keep each text about as long as the original unless the instruction asks otherwise. Labels and titles stay short.',
    '- Plain text only: no markdown, no HTML, no em dashes (use commas or colons).',
    ['site_audit', 'competitors', 'market_analysis'].includes(section) || (['summary', 'recommendations'].includes(section) && !!researchDigest(prepareReport(report).report))
      ? '- Figures from the research modules carry a source (Measured, Third party, Estimated, AI estimate). Never present an Estimated or AI estimate figure as a measured result, and say "estimated" when you use one.'
      : '',
    positive ? '- The report uses a positive tone: focus on wins and progress, and do not mention drops, losses or declines.' : '',
    business
      ? '- Write for the business described in the business profile: its audience and its goals. Use its terms and brand voice, and relate results to its goals where the data supports it. The profile never changes the numbers: they stay exactly as in the data.'
      : '',
    '- "notes" is optional: include it only when the instruction asks for commentary or explanation, at most 3 short sentences.'
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `Website: ${website.name} (${website.domain})
${business ? `\n${business}\n\n` : ''}Report period: ${period.label}, compared with ${period.prevLabel}
Section: ${sectionLabel(section)}
Current commentary: ${notes || '(none)'}

Section data (JSON):
${JSON.stringify(sectionData(report, section)).slice(0, 6000)}

Editable items (JSON list of key, label, kind, text):
${JSON.stringify(items.map(e => ({ key: e.key, label: e.label, kind: e.kind, text: e.text })).slice(0, 120))}

Instruction: ${instruction}`;

  let reply: string;
  try {
    reply = await aiService.callModel(ai, system, userPrompt);
  } catch (err) {
    throw new Error(`The AI request failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const parsed = parseReply(reply || '');

  // Numbers the AI may use in free text: those already in the section
  // (and those of the business profile, which are facts about the business, not report figures)
  const known = numbersIn(JSON.stringify(sectionData(report, section)) + ' ' + items.map(e => e.text).join(' ') + ' ' + notes + ' ' + business);
  const skipped: string[] = [];
  const edits: Record<string, string> = {};
  const rawEdits = parsed.edits && typeof parsed.edits === 'object' && !Array.isArray(parsed.edits) ? (parsed.edits as Record<string, unknown>) : {};
  for (const [key, value] of Object.entries(rawEdits)) {
    const item = byKey.get(key);
    if (!item) {
      skipped.push(`${key}: not part of ${sectionLabel(section)}`);
      continue;
    }
    if (typeof value !== 'string' || !value.trim()) continue;
    const isLabel = /\.(title|label|eyebrow)$/.test(key);
    const max = item.kind === 'number' ? 40 : isLabel ? 120 : Math.min(1200, Math.max(160, item.text.length * 2));
    // line breaks survive only in items that already have them (introduction, analyst summary, closing note)
    const text = noDashes(value, isLabel).replace(item.text.includes('\n') ? /[ \t]+/g : /\s+/g, ' ').trim().slice(0, max).trim();
    if (text === item.text) continue;
    if (item.kind === 'number' && !numbersOk) {
      skipped.push(`${item.label}: numbers are kept unless you ask to change them`);
      continue;
    }
    if (item.kind === 'text') {
      const before = numbersIn(item.text);
      if ([...numbersIn(text)].some(n => !before.has(n))) {
        skipped.push(`${item.label}: the rewrite changed a number`);
        continue;
      }
    }
    if (positive && soundsNegative(text) && !soundsNegative(item.text)) {
      skipped.push(`${item.label}: negative wording in a positive report`);
      continue;
    }
    edits[key] = text;
  }

  let newNotes: string | undefined;
  if (typeof parsed.notes === 'string' && parsed.notes.trim()) {
    const n = noDashes(parsed.notes, false).replace(/[ \t]+/g, ' ').trim().slice(0, NOTES_MAX).trim();
    if ([...numbersIn(n)].some(x => !known.has(x))) skipped.push('Commentary: it used numbers that are not in the report');
    else if (positive && soundsNegative(n)) skipped.push('Commentary: negative wording in a positive report');
    else if (n !== notes) newNotes = n;
  }

  if (!Object.keys(edits).length && newNotes === undefined)
    throw new Error(skipped.length ? `The AI suggestions could not be used: ${skipped.slice(0, 3).join('; ')}.` : 'The AI did not suggest any changes. Try a different instruction.');
  return { ...(newNotes !== undefined ? { notes: newNotes } : {}), edits, ...(skipped.length ? { skipped } : {}) };
}
