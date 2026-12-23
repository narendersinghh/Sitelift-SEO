import { Website, Activity, DecliningPageItem, Keyword, Insight, MonthlyReport, AiSettings } from '../types';
import { businessContext } from './businessAi';
import { storage } from './storage';
import { ApiError, api } from './api';
import { can } from './permissions';

/** The model used when none is chosen (the same defaults as public/api/lib/ai_proxy.php). */
export const defaultAiModel = (provider?: string): string =>
  provider === 'gemini' ? 'gemini-2.5-flash' : provider === 'anthropic' ? 'claude-sonnet-5-6' : provider === 'openrouter' ? 'openai/gpt-4o-mini' : 'gpt-4o-mini';

/** 'claude-3-5-sonnet' was the preset of older versions: Anthropic has no such model. */
const claudeModel = (model?: string): string => (!model || model === 'claude-3-5-sonnet' ? defaultAiModel('anthropic') : model);

/** Set once a browser call was blocked: later calls in this session go straight to the server relay. */
let preferRelay = false;

const providerName = (ai: any) =>
  (ai?.customEndpoint || '').trim() && ai?.provider !== 'gemini'
    ? 'The custom AI endpoint'
    : ({ gemini: 'Gemini', anthropic: 'Anthropic', openrouter: 'OpenRouter', openai: 'OpenAI', custom: 'The custom AI endpoint' } as Record<string, string>)[ai?.provider] || 'The AI provider';

/** True when `ai` is the saved configuration (same provider, key and endpoint), so the server relay sends the same request. */
const matchesSaved = (ai: any): boolean => {
  const saved = storage.getGlobalSettings().aiSettings as AiSettings | undefined;
  if (!saved || !ai) return false;
  const t = (v: unknown) => String(v || '').trim();
  return saved.provider === ai.provider && t(saved.apiKey) === t(ai.apiKey) && t(saved.customEndpoint) === t(ai.customEndpoint);
};

/**
 * Why the built-in AI cannot be used right now, in words for the screen ('' when it can).
 * A custom endpoint without a key counts as set up (some self-hosted endpoints need no key).
 */
export const aiSetupProblem = (ai?: Partial<AiSettings> | null): string => {
  const hasKey = !!String(ai?.apiKey || '').trim();
  const hasEndpoint = !!String(ai?.customEndpoint || '').trim() && ai?.provider !== 'gemini';
  if (!ai || (!hasKey && !hasEndpoint)) return 'The built-in AI is not set up yet: add an AI provider and its API key in Settings, AI.';
  if (!aiSwitchedOn(ai)) return 'The built-in AI is switched off. Turn it on in Settings, AI.';
  return '';
};

/** The Settings, AI switch: only an explicit false turns it off (settings saved before the switch existed count as on, as Settings shows them). */
export const aiSwitchedOn = (ai?: Partial<AiSettings> | null): boolean => !!ai && (ai.enabled as unknown) !== false && (ai.enabled as unknown) !== 'false';

/** Switch the built-in AI on (Settings, AI) and save it. Returns false when the user may not change settings. */
export const turnAiOn = (): boolean => {
  if (!can('settings')) return false;
  const cur = storage.getSettings();
  if (!cur.aiSettings) return false;
  storage.saveSettings({ ...cur, aiSettings: { ...cur.aiSettings, enabled: true } });
  return true;
};

/** True when the built-in AI can be used: switched on, with a key or a custom endpoint. */
export const aiConfigured = (ai?: Partial<AiSettings> | null): boolean => !aiSetupProblem(ai);

/** Settings, AI tab. */
export const AI_SETTINGS_HREF = '#/settings?section=ai';

export interface AiTaskGenerationParams {
  website: Website;
  monthStr: string;
  decliningPages: DecliningPageItem[];
  keywords: Keyword[];
  insights: Insight[];
}

export interface AiReportSummaryParams {
  website: Website;
  monthStr: string;
  metrics: {
    totalSessions: number;
    organicSessions: number;
    totalClicks: number;
    totalImpressions: number;
    avgCtr: number;
    topDecliningPages: { path: string; loss: number }[];
    topLosingKeywords: { keyword: string; oldRank: number; newRank: number }[];
    completedTasksCount: number;
  };
}

/**
 * Executes AI API requests for Activity Planner task generation and Report narratives.
 * Supports Google Gemini, OpenAI, OpenRouter, and custom OpenAI-compatible endpoints.
 * Raw metrics, positions, and logs remain 100% computed from GA4, GSC, and Bright Data APIs.
 */
export class AiService {
  /**
   * Send one prompt to the configured provider and return the text response.
   *
   * The browser calls the provider directly. When that call cannot leave the browser (a network or
   * Content-Security-Policy block: fetch rejects with a TypeError) the request goes through the server relay
   * (POST api/ai/complete), which reads the provider and key from the saved settings. A custom endpoint always goes
   * through the relay: the page's CSP only allows the four big providers. The relay is used only when `aiConfig`
   * matches the saved settings (Settings, AI can test unsaved values; those stay browser-only).
   */
  public async callModel(aiConfig: any, system: string, prompt: string): Promise<string> {
    const relayOk = matchesSaved(aiConfig);
    const custom = !!(aiConfig?.customEndpoint || '').trim() && aiConfig?.provider !== 'gemini';
    if (relayOk && (custom || preferRelay)) return this.relay(aiConfig, system, prompt);
    try {
      return await this.direct(aiConfig, system, prompt);
    } catch (err) {
      if (!(err instanceof TypeError) && !(err instanceof DOMException && err.name === 'AbortError')) throw err;
      const name = providerName(aiConfig);
      if (!relayOk) throw new Error(`${name} could not be reached from the browser (blocked by the browser or the network). Save the AI settings so the Sitelift server can send the request, then try again.`);
      preferRelay = true;
      return this.relay(aiConfig, system, prompt);
    }
  }

  /** The same request sent by the Sitelift server (the key is read there from the saved settings). */
  private async relay(aiConfig: any, system: string, prompt: string): Promise<string> {
    try {
      const r = await api<{ text?: string }>('ai/complete', {
        body: { system, prompt, temperature: aiConfig?.temperature ?? 0.7, model: aiConfig?.model || '' },
        noReport: true
      });
      return r?.text || '';
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) throw new Error(`${providerName(aiConfig)} could not be reached from the browser, and this Sitelift server has no AI relay yet. Update Sitelift, then try again.`);
      throw e;
    }
  }

  /** The browser's own call to the provider. */
  private async direct(aiConfig: any, system: string, prompt: string): Promise<string> {
    const key = (aiConfig.apiKey || '').trim();
    const temperature = aiConfig.temperature ?? 0.7;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 120000);
    const post = (url: string, headers: Record<string, string>, body: unknown) =>
      fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
    const fail = async (name: string, res: Response) => {
      let detail = '';
      try {
        const d = await res.json();
        detail = d?.error?.message || d?.message || (typeof d?.error === 'string' ? d.error : '');
      } catch {
        /* ignore */
      }
      throw new Error(`${name} returned HTTP ${res.status}${detail ? ': ' + detail : ''}`);
    };
    try {
      if (aiConfig.provider === 'gemini') {
        const res = await post(
          `https://generativelanguage.googleapis.com/v1beta/models/${aiConfig.model || defaultAiModel('gemini')}:generateContent?key=${encodeURIComponent(key)}`,
          { 'Content-Type': 'application/json' },
          { systemInstruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature } }
        );
        if (!res.ok) await fail('Gemini', res);
        const data = await res.json();
        return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
      }
      if (aiConfig.provider === 'anthropic') {
        const res = await post(
          aiConfig.customEndpoint?.trim() || 'https://api.anthropic.com/v1/messages',
          { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
          // no temperature: current Claude models refuse it. Their thinking counts towards max_tokens, so leave room for the answer.
          { model: claudeModel(aiConfig.model), max_tokens: 16000, system, messages: [{ role: 'user', content: prompt }] }
        );
        if (!res.ok) await fail('Anthropic', res);
        const data = await res.json();
        if (data.stop_reason === 'refusal') throw new Error('Claude declined to answer this request.');
        return (data.content || []).map((c: any) => c.text || '').join('');
      }
      const isOpenRouter = aiConfig.provider === 'openrouter';
      const endpoint = aiConfig.customEndpoint?.trim() || (isOpenRouter ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions');
      const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
      if (isOpenRouter) {
        headers['HTTP-Referer'] = window.location.origin;
        headers['X-Title'] = 'Sitelift SEO';
      }
      const res = await post(endpoint, headers, {
        model: aiConfig.model || defaultAiModel(aiConfig.provider),
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
        temperature
      });
      if (!res.ok) await fail(providerName(aiConfig), res);
      const data = await res.json();
      return data.choices?.[0]?.message?.content || '';
    } finally {
      clearTimeout(timer);
    }
  }

  public async testConnection(aiConfig: any): Promise<string> {
    if (!(aiConfig.apiKey || '').trim()) throw new Error('Enter an API key first.');
    const text = await this.callModel(aiConfig, 'Reply with a short confirmation.', 'Reply exactly with: Sitelift AI connection OK');
    return text.trim() || 'Connected (empty response).';
  }

  /**
   * Generates AI-assisted Action Items for the Monthly Activity Board based on real GA4/GSC decline data.
   */
  public async generateTasks(params: AiTaskGenerationParams): Promise<Activity[]> {
    const settings = storage.getSettings();
    const aiConfig = settings.aiSettings;

    // If AI is not configured or disabled, return empty so caller uses deterministic rules
    if (!aiConfig || !aiConfig.enabled || !aiConfig.apiKey.trim()) {
      return [];
    }

    const { website, monthStr, decliningPages, keywords, insights } = params;

    const criticalPages = decliningPages.slice(0, 4).map(p => ({
      path: p.cleanPath,
      loss: p.absoluteLoss,
      dropPct: p.dropPercentage,
      topLosingQueries: p.topLosingQueries.slice(0, 2).map(q => q.query)
    }));

    const droppedKeywords = keywords
      .filter(k => k.currentRank && k.previousRank && k.currentRank > k.previousRank)
      .slice(0, 4)
      .map(k => ({
        keyword: k.keyword,
        currentRank: k.currentRank,
        previousRank: k.previousRank,
        page: k.rankedUrl || k.targetUrl || 'any page'
      }));

    const activeInsights = insights.slice(0, 3).map(i => ({
      title: i.title,
      severity: i.severity
    }));

    const prompt = `You are a Senior Technical SEO Strategist for ${website.name} (${website.domain}).
${businessContext(website) ? businessContext(website) + '\nPlan activities that serve this business, its audience and its goals.\n' : ''}Based on REAL verified data:
- Top Declining URLs: ${JSON.stringify(criticalPages)}
- Tracked Keywords with SERP Drops: ${JSON.stringify(droppedKeywords)}
- High Severity Insights: ${JSON.stringify(activeInsights)}

Generate exactly 3 to 4 actionable, high-impact SEO activities for ${monthStr}.
Respond in strict JSON format:
[
  {
    "title": "Specific action title",
    "description": "Clear step-by-step technical or content strategy to recover lost clicks",
    "type": "content_refresh" | "title_meta_improvement" | "internal_linking" | "ctr_optimization" | "technical_review",
    "priority": "critical" | "high" | "medium",
    "effort": "low" | "medium" | "high",
    "impact": "high" | "critical",
    "relatedPageUrl": "relative path or url",
    "relatedKeyword": "target keyword"
  }
]`;

    try {
      const responseText = await this.callModel(aiConfig, 'You are an expert SEO strategist. Output only JSON.', prompt);

      // Parse JSON output
      const cleanJson = responseText.replace(/^[^\[{]*/, '').replace(/```json/g, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleanJson);

      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((item: any) => ({
          id: `act-ai-${Date.now()}-${Math.random().toString(36).substr(2, 6)}`,
          websiteId: website.id,
          title: item.title,
          description: item.description,
          type: item.type || 'content_refresh',
          priority: item.priority || 'high',
          effort: item.effort || 'medium',
          impact: item.impact || 'high',
          relatedPageUrl: item.relatedPageUrl ? (item.relatedPageUrl.startsWith('http') ? item.relatedPageUrl : `https://${website.domain}${item.relatedPageUrl}`) : undefined,
          relatedKeyword: item.relatedKeyword,
          month: monthStr,
          status: 'suggested',
          dueDate: `${monthStr}-25`,
          notes: 'Synthesized via AI Engine using real GA4/GSC drop metrics.',
          createdAt: new Date().toISOString()
        }));
      }
    } catch (err) {
      console.warn('AI task generation failed, falling back to deterministic engine:', err);
    }

    return [];
  }

  /**
   * Generates AI-drafted executive summary and strategic recommendations for Monthly Reports.
   */
  public async generateReportNarrative(params: AiReportSummaryParams): Promise<{
    executiveSummary: string;
    recommendations: string[];
  } | null> {
    const settings = storage.getSettings();
    const aiConfig = settings.aiSettings;

    if (!aiConfig || !aiConfig.enabled || !aiConfig.apiKey.trim()) {
      return null;
    }

    const { website, monthStr, metrics } = params;

    const prompt = `You are an SEO Director writing the Executive Summary for ${website.name} for ${monthStr}.
Key Verified Metrics:
- Total GA4 Sessions: ${metrics.totalSessions.toLocaleString()} (Organic: ${metrics.organicSessions.toLocaleString()})
- GSC Organic Clicks: ${metrics.totalClicks.toLocaleString()} across ${metrics.totalImpressions.toLocaleString()} impressions (Avg CTR: ${metrics.avgCtr}%)
- Critical Declining URLs: ${metrics.topDecliningPages.map(p => `${p.path} (-${p.loss} sessions)`).join(', ') || 'None'}
- Top Dropped Keywords: ${metrics.topLosingKeywords.map(k => `${k.keyword} (#${k.oldRank} -> #${k.newRank})`).join(', ') || 'None'}
- Completed Tasks in Month: ${metrics.completedTasksCount}

Provide a concise, professional 2-3 paragraph executive summary and 3 strategic recommendations.
Respond in strict JSON format:
{
  "executiveSummary": "Paragraph 1 explaining overall traffic health and organic search momentum. Paragraph 2 detailing root causes of observed page declines and SERP movements. Paragraph 3 summarizing tactical execution.",
  "recommendations": [
    "Recommendation 1 with specific target",
    "Recommendation 2 with specific target",
    "Recommendation 3 with specific target"
  ]
}`;

    try {
      const responseText = await this.callModel(aiConfig, 'You are an expert SEO strategist. Output only JSON.', prompt);

      const cleanJson = responseText.replace(/^[^\[{]*/, '').replace(/```json/g, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleanJson);

      if (parsed.executiveSummary && Array.isArray(parsed.recommendations)) {
        return {
          executiveSummary: parsed.executiveSummary,
          recommendations: parsed.recommendations
        };
      }
    } catch (err) {
      console.warn('AI report narrative generation failed, falling back:', err);
    }

    return null;
  }
}

export const aiService = new AiService();
