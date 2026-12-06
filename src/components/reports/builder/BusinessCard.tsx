import React, { useState } from 'react';
import { Briefcase, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { BusinessProfile, Website } from '../../../types';
import { storage } from '../../../services/storage';
import { can } from '../../../services/permissions';
import { businessAiProblem, hasBusiness } from '../../../services/businessAi';
import { AI_SETTINGS_HREF } from '../../../services/aiService';
import { BusinessAnalysisFeedback, analyzeLabel, useBusinessAnalysis } from '../../projects/businessAnalysis';
import { btn } from '../reportUi';
import { ReportDraft } from './useReportDraft';

/** The latest saved version of a project (the screen's copy may be older than a profile analysed since). */
const freshSite = (website: Website) => storage.getWebsites().find(w => w.id === website.id) || website;

const join = (v?: string[]) => (v || []).filter(Boolean).join(', ');

/**
 * Setup step: the project's business profile at a glance (industry, summary, audience, goals), a link to edit it,
 * "Analyze with AI" when it is empty, and the switch that lets this report use it.
 */
export const BusinessCard: React.FC<{ draft: ReportDraft; website: Website }> = ({ draft, website }) => {
  const [business, setBusiness] = useState<BusinessProfile | undefined>(() => freshSite(website).business || website.business);
  const analysis = useBusinessAnalysis();
  const busy = analysis.busy;
  const has = hasBusiness(business);
  const use = draft.state.config.useBusiness !== false;
  const canEditProjects = can('projects');
  const aiProblem = businessAiProblem();

  // Always clickable for people who can edit projects: problems (AI not set up, site not readable, AI errors) show below.
  const analyze = () => {
    const site = freshSite(website);
    void analysis.run({ name: site.name, domain: site.domain, websiteId: site.id, current: hasBusiness(site.business) ? site.business : undefined }, next => {
      const latest = freshSite(website);
      storage.saveWebsite({ ...latest, business: next, updatedAt: new Date().toISOString() });
      setBusiness(next);
      // a report whose data is already built picks the new profile up with fresh data
      if (draft.state.snapshot) void draft.generate();
    });
  };

  const row = (label: string, text: string) =>
    text ? (
      <p className="text-xs text-slate-600 min-w-0 line-clamp-1">
        <span className="font-semibold text-slate-800">{label}:</span> {text}
      </p>
    ) : null;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-3 space-y-2" aria-labelledby="rb-business-h" data-testid="business-card">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Briefcase className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
        <h3 id="rb-business-h" className="text-xs font-bold text-slate-800">
          Business profile
        </h3>
        <span
          className={`text-[11px] font-bold rounded-full px-2 py-0.5 border whitespace-nowrap shrink-0 ${
            has ? 'text-emerald-700 bg-emerald-50 border-emerald-200' : 'text-slate-600 bg-slate-50 border-slate-200'
          }`}
        >
          {has ? 'Set' : 'Not set'}
        </span>
        <a href="#/websites" className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap shrink-0">
          Edit in project
          <ExternalLink className="w-3 h-3" aria-hidden="true" />
        </a>
      </div>

      {has && business ? (
        <div className="space-y-1 min-w-0" data-testid="business-summary">
          {business.industry && <p className="text-xs font-semibold text-slate-900 min-w-0 truncate">{business.industry}</p>}
          {business.summary && <p className="text-xs text-slate-600 line-clamp-2">{business.summary}</p>}
          {row('Audience', join(business.targetAudience))}
          {row('Goals', join(business.goals))}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-slate-600">
            No business profile for this project yet. With one, AI rewrites speak to the client's audience and goals, and the report can show a Business & market context section.
          </p>
          {canEditProjects ? (
            <>
              <button type="button" onClick={analyze} disabled={busy} className={btn('secondary', 'sm')} data-testid="business-analyze" aria-describedby={aiProblem ? 'rb-business-why' : undefined}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
                {analyzeLabel(analysis, false)}
              </button>
              {aiProblem && !analysis.error && (
                <p id="rb-business-why" className="text-xs text-amber-900" data-testid="business-analyze-why">
                  {aiProblem}{' '}
                  <a href={AI_SETTINGS_HREF} className="font-bold text-[#101ec5] underline underline-offset-2">
                    Open Settings, AI
                  </a>
                </p>
              )}
            </>
          ) : (
            <p className="text-xs text-slate-500">Ask someone who can edit projects to fill it in.</p>
          )}
        </div>
      )}
      <BusinessAnalysisFeedback state={analysis} onDismiss={analysis.clear} onRetry={analyze} />

      <label className={`flex items-center gap-2 pt-2 border-t border-slate-100 text-xs font-semibold text-slate-800 ${has ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}>
        <input
          type="checkbox"
          role="switch"
          checked={use && has}
          disabled={!has}
          onChange={e => draft.patch({ useBusiness: e.target.checked })}
          className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
          data-testid="use-business"
        />
        Use business profile in this report
      </label>
      <p className="text-xs text-slate-500 -mt-1">AI rewrites use it, and so does the optional Business & market context section. Numbers never change.</p>
    </section>
  );
};
