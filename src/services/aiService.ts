import { Website, Activity, DecliningPageItem, Keyword, Insight, MonthlyReport } from '../types';
import { businessContext } from './businessAi';
import { storage } from './storage';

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
  /** Send one prompt to the configured provider and return the text response. */
  public async callModel(aiConfig: any, system: string, prompt: string): Promise<string> {
    const key = (aiConfig.apiKey || '').trim();
    const temperature = aiConfig.temperature ?? 0.7;
    const fail = async (name: string, res: Response) => {
      let detail = '';
      try {
        const d = await res.json();
        detail = d?.error?.message || d?.message || '';
      } catch {
        /* ignore */
      }
      throw new Error(`${name} returned HTTP ${res.status}${detail ? ': ' + detail : ''}`);
    };
    if (aiConfig.provider === 'gemini') {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${aiConfig.model || 'gemini-2.5-flash'}:generateContent?key=${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature } })
      });
      if (!res.ok) await fail('Gemini', res);
      const data = await res.json();
      return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    }
    if (aiConfig.provider === 'anthropic') {
      const res = await fetch(aiConfig.customEndpoint?.trim() || 'https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: aiConfig.model || 'claude-sonnet-5-5', max_tokens: 2000, system, messages: [{ role: 'user', content: prompt }], temperature })
      });
      if (!res.ok) await fail('Anthropic', res);
      const data = await res.json();
      return (data.content || []).map((c: any) => c.text || '').join('');
    }
    const isOpenRouter = aiConfig.provider === 'openrouter';
    const endpoint = aiConfig.customEndpoint?.trim() || (isOpenRouter ? 'https://openrouter.ai/api/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions');
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` };
    if (isOpenRouter) {
      headers['HTTP-Referer'] = window.location.origin;
      headers['X-Title'] = 'Sitelift SEO';
    }
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: aiConfig.model || (isOpenRouter ? 'openai/gpt-4o-mini' : 'gpt-4o-mini'), messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], temperature })
    });
    if (!res.ok) await fail(isOpenRouter ? 'OpenRouter' : 'OpenAI', res);
    const data = await res.json();
    return data.choices?.[0]?.message?.content || '';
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
          assignedUser: 'AI SEO Assistant',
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
