import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronRight, Layers, Loader2, RotateCcw, Sparkles, Target } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { buildTopics, expectedCtr, toCsv, type Topic } from '../../services/marketEngine';
import { marketAiAvailable, refineTopics } from '../../services/marketAi';
import { clearTopicsAi, lookupVolumes, saveTopicsAi } from '../../services/marketApi';
import { errorMessage } from '../../services/api';
import { ChangePill, CsvButton, IntentBadge, Note, Section, Select, SortTh, SourceBadge, TrendBadge, btnGhost, btnPrimary, downloadCsv, fmtDate, fmtN, fmtPct, inputCls, sortRows, type SortState } from './ui';

type Key = 'label' | 'queries' | 'impressions' | 'change' | 'clicks' | 'ctr' | 'position' | 'yoy' | 'opportunity' | 'score' | 'volume';
/** Top queries per topic whose search volumes are looked up and summed. */
const VOL_QUERIES = 5;
const PAGE = 50;

export const TopicsTab: React.FC<{ m: MarketCtx }> = ({ m }) => {
  const a = m.analysis!;
  const target = m.settings?.targetPosition ?? 3;
  const [q, setQ] = useState('');
  const [intent, setIntent] = useState('all');
  const [trend, setTrend] = useState('all');
  const [showBrand, setShowBrand] = useState(false);
  const [sort, setSort] = useState<SortState<Key>>({ key: 'impressions', dir: 'desc' });
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const aiOk = marketAiAvailable();
  const hasPrev = !!a.data.windows.prev;
  const hasYoy = !!a.data.windows.yoy;
  // Third-party search volume of each topic's top queries (Google Ads or Bing from Settings > Integrations).
  const kwItems = m.kwvol?.items;
  const intVol = !!m.integrations && m.integrations.volumeSource !== 'none';
  const topicVol = useMemo(() => {
    const out = new Map<string, number | null>();
    if (!kwItems) return out;
    for (const t of a.topics) {
      let sum = 0;
      let n = 0;
      for (const x of t.queries.slice(0, VOL_QUERIES)) {
        const v = kwItems[x.q]?.volume;
        if (v !== null && v !== undefined) {
          sum += v;
          n++;
        }
      }
      out.set(t.key, n ? sum : null);
    }
    return out;
  }, [a.topics, kwItems]);
  const hasVol = Array.from(topicVol.values()).some(v => v !== null);
  const [volBusy, setVolBusy] = useState(false);
  const [volMsg, setVolMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = a.topics.filter(
      t =>
        (showBrand || !t.isBrand) &&
        (intent === 'all' || t.intent === intent) &&
        (trend === 'all' || t.trend === trend) &&
        (!needle || t.label.toLowerCase().includes(needle) || t.queries.some(x => x.q.includes(needle)))
    );
    const get = (t: Topic): number | string | null => {
      switch (sort.key) {
        case 'label':
          return t.label;
        case 'queries':
          return t.queries.length;
        case 'impressions':
          return t.cur.impressions;
        case 'change':
          return t.changePct;
        case 'clicks':
          return t.cur.clicks;
        case 'ctr':
          return t.cur.ctr;
        case 'position':
          return t.cur.position;
        case 'yoy':
          return t.yoyPct;
        case 'opportunity':
          return t.opportunity;
        case 'score':
          return t.score;
        case 'volume':
          return topicVol.get(t.key) ?? null;
      }
    };
    return sortRows(list, get, sort.dir);
  }, [a.topics, q, intent, trend, showBrand, sort, topicVol]);
  const getVolumes = async () => {
    const list = Array.from(new Set<string>(rows.filter((t: Topic) => !t.isBrand).slice(0, 40).flatMap((t: Topic) => t.queries.slice(0, VOL_QUERIES).map(x => x.q)))).filter((x: string) => !kwItems?.[x]).slice(0, 200);
    if (!list.length) {
      setVolMsg({ ok: true, text: 'The top queries of these topics already have volumes.' });
      return;
    }
    setVolBusy(true);
    setVolMsg(null);
    try {
      const r = await lookupVolumes(m.website.id, list, p => m.patchServer({ kwvol: p.kwvol }));
      m.patchServer({ kwvol: r.kwvol });
      setVolMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: `Looked up ${list.length} queries (${r.label}).${r.pending.length ? ` ${r.pending.length} still pending: click again.` : ''}` });
    } catch (e) {
      setVolMsg({ ok: false, text: errorMessage(e, 'Could not look up volumes.') });
    } finally {
      setVolBusy(false);
    }
  };

  const exportTopics = () =>
    downloadCsv(
      `${m.website.domain}-market-topics.csv`,
      toCsv(
        ['topic', 'intent', 'trend', 'queries', 'impressions', 'impressions_prev', 'change_pct', 'yoy_pct', 'clicks', 'ctr_pct', 'avg_position', 'demand_change_impr', 'ranking_change_impr', `extra_clicks_at_pos_${target}`, 'score', 'monthly_searches', 'volume_source', 'source'],
        rows.map(t => [
          t.label,
          t.intent,
          t.trend,
          t.queries.length,
          t.cur.impressions,
          t.prev?.impressions ?? null,
          t.changePct === null ? null : +t.changePct.toFixed(1),
          t.yoyPct === null ? null : +t.yoyPct.toFixed(1),
          t.cur.clicks,
          t.cur.ctr === null ? null : +(t.cur.ctr * 100).toFixed(2),
          t.cur.position === null ? null : +t.cur.position.toFixed(1),
          t.demandChange,
          t.rankingChange,
          Math.round(t.opportunity),
          t.score,
          topicVol.get(t.key) ?? null,
          topicVol.get(t.key) === undefined ? null : m.kwvol?.label || null,
          'Measured: Search Console; extra clicks Estimated (CTR model)'
        ])
      )
    );
  const exportQueries = () =>
    downloadCsv(
      `${m.website.domain}-market-topic-queries.csv`,
      toCsv(
        ['topic', 'query', 'intent', 'intent_rule', 'impressions', 'clicks', 'ctr_pct', 'position', 'impressions_prev', 'position_prev', `expected_ctr_pct_at_${target}`, 'extra_clicks', 'top_page'],
        rows.flatMap(t =>
          t.queries.map(x => [
            t.label,
            x.q,
            x.intent.intent,
            x.intent.rule,
            x.cur?.impressions ?? 0,
            x.cur?.clicks ?? 0,
            x.cur && x.cur.impressions ? +((x.cur.clicks / x.cur.impressions) * 100).toFixed(2) : null,
            x.cur?.position === null || x.cur?.position === undefined ? null : +x.cur.position.toFixed(1),
            x.prev?.impressions ?? null,
            x.prev?.position === null || x.prev?.position === undefined ? null : +x.prev.position.toFixed(1),
            +(expectedCtr(a.curve.values, target) * 100).toFixed(2),
            Math.round(x.opportunity),
            x.page
          ])
        )
      )
    );

  const runAi = async () => {
    setAiBusy(true);
    setAiMsg(null);
    try {
      // Always label the rule clusters, so earlier AI labels and merges do not feed back into the prompt.
      const base = m.server?.topicsAi
        ? buildTopics(a.data.windows, a.data.topPages, { brandTerms: a.data.brandTerms, competitorTerms: m.website.business?.competitors || [], targetPosition: target, curve: a.curve.values, ai: null }).topics
        : a.topics;
      const items = await refineTopics(m.website, base);
      const saved = await saveTopicsAi(m.website.id, items);
      m.patchServer({ topicsAi: saved });
      const merges = Object.values(items).filter(i => i.mergeInto).length;
      setAiMsg({ ok: true, text: `AI labelled ${Object.keys(items).length} topics${merges ? ` and merged ${merges}` : ''}. Numbers are unchanged; they still come from Search Console.` });
    } catch (e) {
      setAiMsg({ ok: false, text: errorMessage(e, 'AI refinement failed.') });
    } finally {
      setAiBusy(false);
    }
  };
  const resetAi = async () => {
    setAiBusy(true);
    try {
      await clearTopicsAi(m.website.id);
      m.patchServer({ topicsAi: null });
      setAiMsg({ ok: true, text: 'AI labels removed; topics use the rule-based labels again.' });
    } catch (e) {
      setAiMsg({ ok: false, text: errorMessage(e) });
    } finally {
      setAiBusy(false);
    }
  };

  const nonBrand = a.topics.filter(t => !t.isBrand);
  const totalOpp = nonBrand.reduce((s, t) => s + t.opportunity, 0);

  return (
    <div className="space-y-5">
      <Section
        icon={Layers}
        title="Topics"
        badge={<SourceBadge kind="measured" />}
        subtitle={`${fmtN(nonBrand.filter(t => !t.isOther).length)} ${nonBrand.filter(t => !t.isOther).length === 1 ? 'topic' : 'topics'} from ${fmtN(a.data.windows.cur?.rows.length || 0)} queries in ${a.windowDays ? `the last ${a.windowDays} days` : 'the data'}${hasPrev ? `, compared with the ${a.windowDays} days before` : ''}. Queries are grouped by shared words (stemmed; stop words, intent words and brand words removed).`}
        right={
          <>
            {aiOk && m.canRun && (
              <button type="button" onClick={runAi} disabled={aiBusy} className={btnPrimary} title="Ask AI to name, classify and merge the top 40 topics">
                {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />} Refine with AI
              </button>
            )}
            {m.server?.topicsAi && m.canRun && (
              <button type="button" onClick={resetAi} disabled={aiBusy} className={btnGhost}>
                <RotateCcw className="w-3.5 h-3.5" /> Rule labels
              </button>
            )}
            {intVol && m.canRun && (
              <button type="button" onClick={getVolumes} disabled={volBusy || !rows.length} className={btnGhost} title={`Free: ${m.integrations?.volumeLabel}. Top ${VOL_QUERIES} queries of the first 40 topics shown.`}>
                {volBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />} Get volumes
              </button>
            )}
            <CsvButton onClick={exportTopics} disabled={!rows.length} label="Topics CSV" />
            <CsvButton onClick={exportQueries} disabled={!rows.length} label="Queries CSV" />
          </>
        }
      >
        {aiMsg && <Note tone={aiMsg.ok ? 'info' : 'error'}>{aiMsg.text}</Note>}
        {volMsg && <Note tone={volMsg.ok ? 'info' : 'warn'}>{volMsg.text}</Note>}
        {hasVol && (
          <p className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
            Volume = monthly searches of each topic's top {VOL_QUERIES} queries <SourceBadge kind="third_party" text={m.kwvol?.label || 'n/a'} />
          </p>
        )}
        {!aiOk && <Note>Optional: turn on AI in Settings to give topics clearer names, check intents and merge duplicates. The clustering and every number work without it.</Note>}
        {m.server?.topicsAi && (
          <p className="text-xs text-slate-500">
            Labels marked AI were refined on {fmtDate(m.server.topicsAi.at)} by {m.server.topicsAi.by || 'a user'}. Metrics are always measured from Search Console.
          </p>
        )}
        {a.genericTerms.length > 0 && <p className="text-xs text-slate-500">Site-wide words (in over 30% of queries, so not a topic on their own): {a.genericTerms.join(', ')}.</p>}
        <div className="flex flex-wrap gap-2 items-center">
          <input value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Filter topics or queries" className={`${inputCls} w-full sm:w-56`} aria-label="Filter topics or queries" />
          <Select label="Intent" value={intent} onChange={setIntent} options={[{ id: 'all', label: 'All' }, ...['informational', 'commercial', 'transactional', 'navigational', 'unclear'].map(i => ({ id: i, label: i[0].toUpperCase() + i.slice(1) }))]} />
          {hasPrev && <Select label="Trend" value={trend} onChange={setTrend} options={[{ id: 'all', label: 'All' }, ...['growing', 'declining', 'stable', 'new', 'lost'].map(i => ({ id: i, label: i[0].toUpperCase() + i.slice(1) }))]} />}
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <input type="checkbox" checked={showBrand} onChange={e => setShowBrand(e.target.checked)} className="accent-[#101ec5]" /> Brand topic
          </label>
          <span className="text-xs text-slate-500">{fmtN(rows.length)} shown</span>
        </div>
        <div className="overflow-x-auto -mx-4 sm:mx-0">
          <table className="w-full text-xs min-w-[900px]">
            <thead className="bg-slate-50 border-y border-slate-200">
              <tr>
                <SortTh k="label" sort={sort} onSort={setSort} align="left">
                  Topic
                </SortTh>
                <SortTh k="queries" sort={sort} onSort={setSort}>
                  Queries
                </SortTh>
                <SortTh k="impressions" sort={sort} onSort={setSort}>
                  Impressions
                </SortTh>
                {hasPrev && (
                  <SortTh k="change" sort={sort} onSort={setSort} title={`Last ${a.windowDays} days vs the ${a.windowDays} before`}>
                    Change
                  </SortTh>
                )}
                {hasYoy && (
                  <SortTh k="yoy" sort={sort} onSort={setSort} title="Same days one year earlier">
                    YoY
                  </SortTh>
                )}
                <SortTh k="clicks" sort={sort} onSort={setSort}>
                  Clicks
                </SortTh>
                <SortTh k="ctr" sort={sort} onSort={setSort}>
                  CTR
                </SortTh>
                <SortTh k="position" sort={sort} onSort={setSort}>
                  Avg pos
                </SortTh>
                <SortTh k="opportunity" sort={sort} onSort={setSort} title={`Estimated extra clicks per ${a.windowDays} days if every query reached position ${target}`}>
                  Extra clicks
                </SortTh>
                <SortTh k="score" sort={sort} onSort={setSort} title="Extra clicks scaled to the largest topic (100)">
                  Score
                </SortTh>
                {hasVol && (
                  <SortTh k="volume" sort={sort} onSort={setSort} title={`Monthly searches of the top ${VOL_QUERIES} queries (${m.kwvol?.label || ''})`}>
                    Volume
                  </SortTh>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.slice(0, limit).map(t => (
                <React.Fragment key={t.key}>
                  <tr className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-2 min-w-[220px]">
                      <button type="button" onClick={() => setOpen(open === t.key ? null : t.key)} className="flex items-start gap-1.5 text-left" aria-expanded={open === t.key}>
                        {open === t.key ? <ChevronDown className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" /> : <ChevronRight className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />}
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">{t.label}</span>
                          {t.labelSource === 'ai' && <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap shrink-0">AI label</span>}
                          <IntentBadge intent={t.intent} ai={t.intentSource === 'ai'} title={`${Math.round(t.intentShare * 100)}% of impressions by rules`} />
                          {hasPrev && <TrendBadge trend={t.trend} />}
                        </span>
                      </button>
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono">{fmtN(t.queries.length)}</td>
                    <td className="px-2.5 py-2 text-right font-mono font-bold">{fmtN(t.cur.impressions)}</td>
                    {hasPrev && (
                      <td className="px-2.5 py-2 text-right">
                        <ChangePill pct={t.changePct} title={t.prev ? `${fmtN(t.prev.impressions)} before` : undefined} />
                      </td>
                    )}
                    {hasYoy && (
                      <td className="px-2.5 py-2 text-right">
                        <ChangePill pct={t.yoyPct} />
                      </td>
                    )}
                    <td className="px-2.5 py-2 text-right font-mono">{fmtN(t.cur.clicks)}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{fmtPct(t.cur.ctr === null ? null : t.cur.ctr * 100, 1)}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{fmtN(t.cur.position, 1)}</td>
                    <td className="px-2.5 py-2 text-right font-mono">{t.isBrand ? 'n/a' : fmtN(t.opportunity)}</td>
                    <td className="px-2.5 py-2 text-right">
                      {t.isBrand ? (
                        <span className="text-slate-400">n/a</span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 justify-end">
                          <span className="hidden sm:inline-block w-12 h-1.5 rounded-full bg-slate-100 overflow-hidden">
                            <span className="block h-full bg-[#101ec5]" style={{ width: `${t.score}%` }} />
                          </span>
                          <span className="font-mono font-bold w-7 text-right">{t.score}</span>
                        </span>
                      )}
                    </td>
                    {hasVol && <td className="px-2.5 py-2 text-right font-mono">{topicVol.get(t.key) !== null && topicVol.get(t.key) !== undefined ? fmtN(topicVol.get(t.key)!) : 'n/a'}</td>}
                  </tr>
                  {open === t.key && (
                    <tr>
                      <td colSpan={11} className="bg-slate-50/60 px-3 py-3">
                        <TopicDetail t={t} target={target} curve={a.curve.values} windowDays={a.windowDays} hasPrev={hasPrev} />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              ))}
              {!rows.length && (
                <tr>
                  <td colSpan={11} className="px-3 py-6 text-center text-slate-500">
                    No topics match these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {rows.length > limit && (
          <button type="button" onClick={() => setLimit(l => l + PAGE)} className={btnGhost}>
            Show {Math.min(PAGE, rows.length - limit)} more
          </button>
        )}
      </Section>

      <Section icon={Target} title="How the opportunity is calculated" badge={<SourceBadge kind="estimated" />}>
        <div className="text-xs text-slate-700 space-y-2 leading-relaxed">
          <p>
            For each query: <strong>impressions × (expected CTR at position {target} − current CTR)</strong>, never below zero, and zero for queries already at position {target} or better. A topic's opportunity is the sum over its
            queries; the score scales it so the largest topic is 100. Total across topics: <strong>{fmtN(totalOpp)}</strong> extra clicks per {a.windowDays} days. Brand queries are left out.
          </p>
          <p>
            Expected CTR: {a.curve.note} Position 1 to 10:{' '}
            <span className="font-mono">{a.curve.values.map((v, i) => `${i + 1}: ${(v * 100).toFixed(1)}%`).join(', ')}</span>.
          </p>
          <p className="text-slate-500">This is a model: impressions usually also rise when you rank higher, and AI Overviews can cut CTR at the top by 35-58%, so treat it as a ranking of where to work, not a forecast. Change the target position in Settings.</p>
        </div>
      </Section>
    </div>
  );
};

const TopicDetail: React.FC<{ t: Topic; target: number; curve: number[]; windowDays: number; hasPrev: boolean }> = ({ t, target, curve, windowDays, hasPrev }) => {
  const [all, setAll] = useState(false);
  const list = all ? t.queries.slice(0, 500) : t.queries.slice(0, 15);
  const exp = expectedCtr(curve, target);
  return (
    <div className="space-y-2">
      <div className="text-xs text-slate-600 flex flex-wrap gap-x-4 gap-y-1">
        {t.demandChange !== null && (
          <span>
            Demand change (steady-position queries): <strong className="font-mono">{fmtN(t.demandChange)}</strong> impressions
          </span>
        )}
        {t.rankingChange !== null && (
          <span>
            Ranking-driven change: <strong className="font-mono">{fmtN(t.rankingChange)}</strong> impressions
          </span>
        )}
        <span>
          Expected CTR at position {target}: <strong className="font-mono">{(exp * 100).toFixed(1)}%</strong>
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs min-w-[760px] bg-white border border-slate-200 rounded-lg">
          <thead className="text-xs uppercase text-slate-500 tracking-wider">
            <tr>
              <th className="text-left px-2 py-1.5">Query</th>
              <th className="text-left px-2">Intent (rule)</th>
              <th className="text-right px-2">Impr.</th>
              {hasPrev && <th className="text-right px-2">Before</th>}
              <th className="text-right px-2">Clicks</th>
              <th className="text-right px-2">CTR</th>
              <th className="text-right px-2">Pos</th>
              <th className="text-right px-2">Extra clicks</th>
              <th className="text-left px-2">Top page</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {list.map(x => (
              <tr key={x.q}>
                <td className="px-2 py-1 font-medium text-slate-800 max-w-[260px] break-words">{x.q}</td>
                <td className="px-2 py-1 whitespace-nowrap">
                  <span className="text-slate-700">{x.intent.intent}</span> <span className="text-slate-400">{x.intent.rule}</span>
                </td>
                <td className="px-2 py-1 text-right font-mono">{fmtN(x.cur?.impressions ?? 0)}</td>
                {hasPrev && <td className="px-2 py-1 text-right font-mono text-slate-500">{x.prev ? fmtN(x.prev.impressions) : 'n/a'}</td>}
                <td className="px-2 py-1 text-right font-mono">{fmtN(x.cur?.clicks ?? 0)}</td>
                <td className="px-2 py-1 text-right font-mono">{x.cur && x.cur.impressions ? `${((x.cur.clicks / x.cur.impressions) * 100).toFixed(1)}%` : 'n/a'}</td>
                <td className="px-2 py-1 text-right font-mono">{fmtN(x.cur?.position, 1)}</td>
                <td className="px-2 py-1 text-right font-mono">{t.isBrand ? 'n/a' : fmtN(x.opportunity)}</td>
                <td className="px-2 py-1 text-slate-500 max-w-[200px] truncate" title={x.page || ''}>
                  {x.page ? x.page.replace(/^https?:\/\/[^/]+/, '') || '/' : 'n/a'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {t.queries.length > 15 && (
        <button type="button" onClick={() => setAll(!all)} className="text-xs font-bold text-[#101ec5] hover:underline">
          {all ? 'Show top 15' : t.queries.length > 500 ? `Show top 500 of ${fmtN(t.queries.length)} (all are in the queries CSV)` : `Show all ${t.queries.length} queries`}
        </button>
      )}
      <p className="text-xs text-slate-400">Impressions, clicks and positions: Measured (Search Console, {windowDays} days). Extra clicks: Estimated (CTR model).</p>
    </div>
  );
};
