import React, { useState } from 'react';
import { Bot, ChevronDown, ChevronRight, Loader2, Sparkles, Trash2 } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { buildFacts, generateBrief, marketAiAvailable } from '../../services/marketAi';
import { clearBrief, saveBrief } from '../../services/marketApi';
import { hasBusiness } from '../../services/businessAi';
import { errorMessage } from '../../services/api';
import { buildDemandFacts } from '../../services/marketDemand';
import type { BriefFact, BriefItem, BriefNumber } from '../../types/market';
import { Empty, Note, Pill, Section, SourceBadge, btnGhost, btnPrimary, fmtDateTime, fmtN, type SourceKind } from './ui';

const KIND: Record<BriefNumber['type'], SourceKind> = { measured: 'measured', third_party: 'third_party', estimated: 'estimated', ai_estimate: 'ai' };

const NumberLine: React.FC<{ n: BriefNumber; facts: Map<string, BriefFact> }> = ({ n, facts }) => (
  <div className="flex flex-wrap items-center gap-1.5 text-xs">
    <span className="text-slate-600">{n.label}:</span>
    <span className={`font-mono font-bold ${n.unverified ? 'text-rose-800 line-through decoration-rose-400' : 'text-slate-900'}`}>
      {n.type === 'ai_estimate' ? `${fmtN(n.low)} to ${fmtN(n.high)}` : fmtN(n.value, Math.abs(n.value || 0) < 10 ? 1 : 0)} {n.unit}
    </span>
    {!n.unverified && <SourceBadge kind={KIND[n.type]} />}
    {n.type === 'ai_estimate' && <Pill className="bg-white border-slate-200 text-slate-600">confidence {n.confidence}</Pill>}
    {n.unverified && <Pill className="bg-rose-50 border-rose-200 text-rose-800" title="The AI gave this number, but it does not match the fact it cites, so it is not shown as measured">Unverified AI number</Pill>}
    {n.source_ids.length > 0 && <span className="text-slate-400" title={n.source_ids.map(id => `${id}: ${facts.get(id)?.label} = ${facts.get(id)?.value}`).join('\n')}>[{n.source_ids.join(', ')}]</span>}
    {n.basis.length > 0 && <span className="text-slate-500 basis-full">Basis: {n.basis.join('; ')}</span>}
  </div>
);

const Items: React.FC<{ title: string; items: BriefItem[]; facts: Map<string, BriefFact> }> = ({ title, items, facts }) =>
  items.length ? (
    <div className="space-y-2">
      <h3 className="font-heading text-xs font-bold text-slate-900 uppercase tracking-wider">{title}</h3>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li key={i} className="p-3 rounded-xl border border-slate-200 bg-white space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-900">{it.title}</span>
              {it.unverified && <Pill className="bg-rose-50 border-rose-200 text-rose-800" title="Contains a number that is not in the cited facts">Check numbers</Pill>}
              {it.source_ids.length > 0 && <span className="text-xs text-slate-400" title={it.source_ids.map(id => `${id}: ${facts.get(id)?.label}`).join('\n')}>[{it.source_ids.join(', ')}]</span>}
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">{it.text}</p>
            {it.numbers?.map((n, k) => <NumberLine key={k} n={n} facts={facts} />)}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

export const BriefTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showFacts, setShowFacts] = useState(false);
  const store = m.server?.brief || null;
  const aiOk = marketAiAvailable();
  const facts = new Map((store?.facts || []).map(f => [f.id, f]));
  const hasDemand = !!m.demand && m.demand.keywords.length > 0;
  const canWrite = !!m.analysis || hasDemand;

  /** Search Console facts for projects; demand facts (Google Ads or Bing, Wikipedia, questions) are added when a demand run exists. */
  const factsNow = (): BriefFact[] => {
    const questions = m.ideas.filter(i => i.isQuestion).slice(0, 10).map(i => i.text);
    if (!m.analysis) return buildDemandFacts(m.website, m.demand, m.kwvol, questions);
    const base = buildFacts(m.website, m.analysis, m.ideas, m.server?.volumes || null, m.settings?.targetPosition ?? 3);
    if (!hasDemand) return base;
    const extra = buildDemandFacts(m.website, m.demand, m.kwvol, []).filter(x => x.kind !== 'profile');
    return [...base, ...extra.map((x, i) => ({ ...x, id: `F${base.length + i + 1}` }))];
  };

  const run = async () => {
    if (!canWrite) return;
    setBusy(true);
    setErr(null);
    try {
      const f = factsNow();
      const r = await generateBrief(m.website, f);
      const saved = await saveBrief(m.website.id, { model: r.model, facts: f, brief: r.brief, warnings: r.warnings });
      m.patchServer({ brief: saved });
    } catch (e) {
      setErr(errorMessage(e, 'Could not write the brief.'));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('Delete the saved AI market brief?')) return;
    try {
      await clearBrief(m.website.id);
      m.patchServer({ brief: null });
    } catch (e) {
      setErr(errorMessage(e));
    }
  };

  if (!aiOk && !store)
    return (
      <Empty icon={Bot} title="AI market brief is optional">
        <p>Turn on AI in Settings (AI provider and key) to get a brief built from {m.external ? 'the seed keywords, search volumes and questions' : 'your business profile and the measured tables on this screen'}: audience segments, positioning, opportunities and risks. Every number must cite a row of the data.</p>
        <p>Everything else in Market analysis works without AI.</p>
      </Empty>
    );

  return (
    <div className="space-y-5">
      <Section
        icon={Sparkles}
        title="AI market brief"
        badge={<SourceBadge kind="ai" />}
        subtitle={`Written by AI from ${m.external ? 'the seeds, search volumes, Wikipedia interest and questions' : 'the business profile and the computed tables'} only. Numbers cite fact ids and are checked against them; sizing is an AI estimate range, never measured data.`}
        right={
          m.canRun && aiOk ? (
            <>
              <button type="button" onClick={run} disabled={busy || !canWrite} className={btnPrimary}>
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} {store ? 'Write again' : 'Write brief'}
              </button>
              {store && (
                <button type="button" onClick={remove} className={btnGhost}>
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              )}
            </>
          ) : undefined
        }
      >
        {!m.external && !hasBusiness(m.website.business) && <Note tone="warn">This project has no business profile yet, so the brief can only describe the search data. Add the profile in the project settings for audience and positioning.</Note>}
        {!canWrite && <Note>{m.external ? 'The brief needs a demand run first (Search volume tab).' : 'The brief needs Search Console data or a demand run (Search volume tab) first.'}</Note>}
        {err && <Note tone="error">{err}</Note>}
        {!store ? (
          <p className="text-xs text-slate-500">No brief yet.</p>
        ) : (
          <div className="space-y-4">
            <p className="text-xs text-slate-500">
              Written {fmtDateTime(store.generatedAt)} by {store.by || 'a user'}
              {store.model ? ` with ${store.model}` : ''} from {store.facts.length} facts. Data may have changed since.
            </p>
            {store.warnings.length > 0 && (
              <Note tone="warn">
                <strong>Checks:</strong>
                <ul className="list-disc pl-4">
                  {store.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </Note>
            )}
            {store.brief.summary && <p className="text-sm text-slate-800 leading-relaxed">{store.brief.summary}</p>}
            <div className="grid lg:grid-cols-2 gap-4">
              <Items title="Audience segments" items={store.brief.audienceSegments} facts={facts} />
              <Items title="Positioning" items={store.brief.positioning} facts={facts} />
              <Items title="Opportunities" items={store.brief.opportunities} facts={facts} />
              <Items title="Risks" items={store.brief.risks} facts={facts} />
            </div>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <h3 className="font-heading text-xs font-bold text-slate-900 uppercase tracking-wider">Market sizing</h3>
                <SourceBadge kind="ai" />
              </div>
              {store.brief.sizing.length ? (
                <div className="p-3 rounded-xl border border-[#f5d708] bg-[#f5d708]/10 space-y-2">
                  {store.brief.sizing.map((n, i) => (
                    <NumberLine key={i} n={n} facts={facts} />
                  ))}
                  <p className="text-xs text-slate-500">AI estimates are ranges with their basis. They are not measured, are never shown in the charts and should be checked before use.</p>
                </div>
              ) : (
                <p className="text-xs text-slate-500">The AI gave no sizing it could base on the data (n/a).</p>
              )}
            </div>
            <div>
              <button type="button" onClick={() => setShowFacts(!showFacts)} className="inline-flex items-center gap-1 text-xs font-bold text-[#101ec5]" aria-expanded={showFacts}>
                {showFacts ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />} Facts the AI was given ({store.facts.length})
              </button>
              {showFacts && (
                <div className="overflow-x-auto mt-2">
                  <table className="w-full text-xs min-w-[560px]">
                    <thead className="text-xs uppercase text-slate-500 tracking-wider">
                      <tr>
                        <th className="text-left py-1 pr-2">Id</th>
                        <th className="text-left pr-2">Fact</th>
                        <th className="text-right pr-2">Value</th>
                        <th className="text-left">Source</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {store.facts.map(f => (
                        <tr key={f.id}>
                          <td className="py-1 pr-2 font-mono text-slate-500">{f.id}</td>
                          <td className="pr-2">{f.label}</td>
                          <td className="pr-2 text-right font-mono">
                            {typeof f.value === 'number' ? fmtN(f.value, Math.abs(f.value) < 10 ? 1 : 0) : f.value} {f.unit}
                          </td>
                          <td className="whitespace-nowrap">
                            {f.kind === 'profile' ? <Pill className="bg-white border-slate-200 text-slate-600">Profile</Pill> : <SourceBadge kind={f.kind as SourceKind} title={f.source} />} <span className="text-slate-400">{f.source}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Section>
    </div>
  );
};
