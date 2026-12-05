import React from 'react';
import { AlertCircle, Info, CheckCircle2, Clock, CalendarClock, MessageSquareText } from 'lucide-react';
import { CompanyProfile, MonthlyReport, ReportKeywordRow, ReportQueryRow, ReportSectionId, ReportActivityRow, Website } from '../../types';
import { fmt, signed, ChangeCell, PositionCell, StackCell, th, td } from '../ui/metrics';
import { sectionLabel } from '../../services/reportGenerator';
import {
  cleanReport,
  resolveMeta,
  kpiCards,
  dataNotes,
  sectionEmptyNote,
  trendChartSvg,
  trendTotals,
  rankText,
  rankMove,
  tint,
  visibleSections,
  aiVisibilityCards,
  brandedShare,
  countChange,
  AI_SECTION_MISSING,
  KpiCard,
  Tone
} from './reportShared';

const toneText = (t: Tone) => (t === 'good' ? 'text-emerald-700' : t === 'bad' ? 'text-rose-700' : 'text-slate-500');
const toneOf = (diff: number, higherIsBetter = true): Tone => (Math.abs(diff) < 1e-9 ? 'flat' : diff > 0 === higherIsBetter ? 'good' : 'bad');

const Note: React.FC<{ text: string; kind?: 'warn' | 'info' }> = ({ text, kind = 'warn' }) =>
  text ? (
    <div
      className={`flex items-start gap-2 p-3 rounded-xl border text-xs ${
        kind === 'warn' ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-slate-50 border-slate-200 text-slate-600'
      }`}
    >
      {kind === 'warn' ? <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600" /> : <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-slate-400" />}
      <span>{text}</span>
    </div>
  ) : null;

const SubHead: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mt-5 mb-2">{children}</h4>
);

const Table: React.FC<{ head: React.ReactNode; children: React.ReactNode }> = ({ head, children }) => (
  <div className="border border-slate-200 rounded-xl overflow-x-auto">
    <table className="w-full text-left text-xs">
      <thead className="bg-slate-50 border-b border-slate-200">
        <tr>{head}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100 bg-white">{children}</tbody>
    </table>
  </div>
);

const PathCell: React.FC<{ main: string; sub?: React.ReactNode; extra?: React.ReactNode }> = ({ main, sub, extra }) => (
  <td className={`${td} max-w-0 w-full`}>
    <div className="font-bold text-slate-900 truncate" title={main}>
      {main}
    </div>
    {sub && <div className="text-[10px] text-slate-500 truncate">{sub}</div>}
    {extra}
  </td>
);

const Cards: React.FC<{ cards: KpiCard[] }> = ({ cards }) => (
  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
    {cards.map(k => (
      <div key={k.key} className="p-3 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
        <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider truncate">{k.label}</div>
        <div className="text-xl font-bold text-slate-900 font-mono mt-0.5">{k.value}</div>
        <div className="text-[11px] leading-tight mt-0.5">
          {k.delta && <span className={`font-bold mr-1 ${toneText(k.tone)}`}>{k.delta}</span>}
          <span className="text-slate-500">{k.sub}</span>
        </div>
      </div>
    ))}
  </div>
);

/** Count with an optional previous value: "120" over "was 96 · +25%". */
const CountCell: React.FC<{ cur: number; prev: number | null }> = ({ cur, prev }) => {
  const c = countChange(cur, prev);
  return (
    <div className="text-right whitespace-nowrap leading-tight">
      <div className="font-mono font-bold text-slate-900">{fmt(cur)}</div>
      <div className="text-[10px] font-mono mt-0.5">
        <span className="text-slate-400">{prev === null ? 'prev n/a' : `was ${fmt(prev)} `}</span>
        {prev !== null && <span className={`font-semibold ${toneText(c.tone)}`}>{c.text}</span>}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */
const QueryTable: React.FC<{ rows: ReportQueryRow[] }> = ({ rows }) => (
  <Table
    head={
      <>
        <th className={th}>Query</th>
        <th className={`${th} text-right`}>Clicks</th>
        <th className={`${th} text-right hidden sm:table-cell`}>Impr.</th>
        <th className={`${th} text-right hidden md:table-cell`}>CTR</th>
        <th className={`${th} text-right`}>Position</th>
      </>
    }
  >
    {rows.map(q => (
      <tr key={q.query} className="hover:bg-slate-50">
        <PathCell
          main={q.query}
          sub={
            <>
              {q.isBranded && <span className="font-bold text-blue-700">Brand · </span>}
              <span className="sm:hidden">{fmt(q.impressions)} impr. · {fmt(q.ctr, 1)}% CTR</span>
            </>
          }
        />
        <td className={td}>
          <ChangeCell cur={q.clicks} prev={q.prevClicks} />
        </td>
        <td className={`${td} text-right font-mono hidden sm:table-cell`}>{fmt(q.impressions)}</td>
        <td className={`${td} text-right font-mono hidden md:table-cell`}>{fmt(q.ctr, 1)}%</td>
        <td className={td}>
          <PositionCell cur={q.position} prev={q.prevPosition || null} />
        </td>
      </tr>
    ))}
  </Table>
);

const KeywordTable: React.FC<{ rows: ReportKeywordRow[]; showCategory?: boolean }> = ({ rows, showCategory }) => (
  <Table
    head={
      <>
        <th className={th}>Keyword</th>
        <th className={`${th} text-right`}>Now</th>
        <th className={`${th} text-right hidden sm:table-cell`}>Before</th>
        <th className={`${th} text-right`}>Change</th>
      </>
    }
  >
    {rows.map((k, i) => {
      const m = rankMove(k.rank, k.prevRank, k.checked, k.prevChecked);
      return (
        <tr key={k.keyword + i} className="hover:bg-slate-50">
          <PathCell
            main={k.keyword}
            sub={
              <>
                <span className="sm:hidden">was {rankText(k.prevRank, k.prevChecked)} · </span>
                {showCategory ? [k.category, k.isBranded ? 'brand' : ''].filter(Boolean).join(' · ') : k.url?.replace(/^https?:\/\/[^/]+/, '')}
              </>
            }
          />
          <td className={`${td} text-right font-mono font-bold text-slate-900 whitespace-nowrap`}>{rankText(k.rank, k.checked)}</td>
          <td className={`${td} text-right font-mono text-slate-500 whitespace-nowrap hidden sm:table-cell`}>{rankText(k.prevRank, k.prevChecked)}</td>
          <td className={`${td} text-right font-mono font-bold whitespace-nowrap ${toneText(m.tone)}`}>{m.text}</td>
        </tr>
      );
    })}
  </Table>
);

const TaskList: React.FC<{ rows: ReportActivityRow[]; empty: string; icon: React.ReactNode; dateLabel: string }> = ({ rows, empty, icon, dateLabel }) =>
  rows.length ? (
    <ul className="border border-slate-200 rounded-xl divide-y divide-slate-100">
      {rows.map((a, i) => (
        <li key={a.title + i} className="p-3 flex gap-2 text-xs min-w-0">
          <span className="mt-0.5 shrink-0">{icon}</span>
          <div className="min-w-0">
            <div className="font-bold text-slate-900 break-words">
              {a.title}
              {a.carryOver && <span className="ml-1.5 inline-block whitespace-nowrap shrink-0 text-[10px] font-bold text-amber-700 bg-amber-50 border border-amber-200 rounded-full px-1.5 py-px">carried over</span>}
            </div>
            <div className="text-[10px] text-slate-500 break-words">
              {[a.typeLabel, a.page || a.keyword, a.date ? `${dateLabel} ${a.date}` : '', a.assignee].filter(Boolean).join(' · ')}
            </div>
          </div>
        </li>
      ))}
    </ul>
  ) : (
    <Note text={empty} kind="info" />
  );

const SectionBody: React.FC<{ id: ReportSectionId; report: MonthlyReport; color: string }> = ({ id, report, color }) => {
  const s = report.snapshotData;
  const n = dataNotes(report);
  const empty = sectionEmptyNote(id, report);

  switch (id) {
    case 'summary':
      return (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {kpiCards(report).map(k => (
              <div key={k.key} className="p-3 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider truncate">{k.label}</div>
                <div className="text-xl font-bold text-slate-900 font-mono mt-0.5">{k.value}</div>
                <div className="text-[11px] leading-tight mt-0.5">
                  {k.delta && <span className={`font-bold mr-1 ${toneText(k.tone)}`}>{k.delta}</span>}
                  <span className="text-slate-500">{k.sub}</span>
                </div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            {s.period.label} vs {s.period.prevLabel}. Clicks, impressions, CTR and position from Search Console; sessions from GA4; keyword counts from rank checks. ▲ = moved up.
          </p>
          <div>
            <SubHead>Highlights</SubHead>
            <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-5">
              {s.narrative.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          </div>
          {s.aiSummary && (
            <div>
              <SubHead>Analyst summary</SubHead>
              <p className="text-xs text-slate-700 whitespace-pre-line">{s.aiSummary}</p>
            </div>
          )}
        </div>
      );

    case 'traffic': {
      if (empty) return <Note text={empty} />;
      const chart = (pick: 'sessions' | 'clicks', title: string, missing: string) => {
        const c = trendTotals(s.trend.cur, pick);
        const p = trendTotals(s.trend.prev, pick);
        return (
          <div className="min-w-0">
            <SubHead>{title}</SubHead>
            {c === null ? (
              <Note text={missing} />
            ) : (
              <>
                <div dangerouslySetInnerHTML={{ __html: trendChartSvg({ cur: s.trend.cur, prev: s.trend.prev, pick, color, ariaLabel: `${title} by day` }) }} />
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 mt-1">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3.5 h-[3px] rounded" style={{ background: color }} />
                    {s.period.label}: <b className="font-mono text-slate-900">{fmt(c)}</b>
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block w-3.5 border-t-2 border-dashed border-slate-400" />
                    {s.period.prevLabel}: <b className="font-mono text-slate-900">{p === null ? 'no data' : fmt(p)}</b>
                  </span>
                </div>
              </>
            )}
          </div>
        );
      };
      return (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {chart('sessions', 'Sessions per day', n.ga)}
            {chart('clicks', 'Organic clicks per day', n.gsc)}
          </div>
          <p className="text-[11px] text-slate-500">Day of month on the horizontal axis. Solid: this month; dashed: previous month.</p>
          {s.channels.length > 0 && (
            <>
              <SubHead>Sessions by channel</SubHead>
              <Table
                head={
                  <>
                    <th className={th}>Channel</th>
                    <th className={`${th} text-right`}>Sessions</th>
                    <th className={`${th} text-right hidden sm:table-cell`}>Share</th>
                  </>
                }
              >
                {s.channels.map(c => (
                  <tr key={c.channel} className="hover:bg-slate-50">
                    <PathCell main={c.channel} sub={<span className="sm:hidden">{fmt(c.sharePct, 1)}% of sessions</span>} />
                    <td className={td}>
                      <ChangeCell cur={c.sessions} prev={c.prevSessions} showPct />
                    </td>
                    <td className={`${td} text-right font-mono hidden sm:table-cell`}>{fmt(c.sharePct, 1)}%</td>
                  </tr>
                ))}
              </Table>
            </>
          )}
        </div>
      );
    }

    case 'topPages':
      if (empty) return <Note text={empty} />;
      return (
        <div className="space-y-2">
          <Note text={n.ga} kind="info" />
          <Note text={n.gsc} kind="info" />
          <Table
            head={
              <>
                <th className={th}>Page</th>
                <th className={`${th} text-right`}>Clicks</th>
                <th className={`${th} text-right hidden sm:table-cell`}>Sessions</th>
                <th className={`${th} text-right hidden md:table-cell`}>Position</th>
              </>
            }
          >
            {s.topPages.map(p => (
              <tr key={p.path} className="hover:bg-slate-50">
                <PathCell
                  main={p.path}
                  sub={
                    <>
                      {p.category}
                      <span className="sm:hidden"> · {fmt(p.sessions)} sessions</span>
                    </>
                  }
                />
                <td className={td}>
                  <ChangeCell cur={p.clicks} prev={p.prevClicks} />
                </td>
                <td className={`${td} hidden sm:table-cell`}>
                  <ChangeCell cur={p.sessions} prev={p.prevSessions} />
                </td>
                <td className={`${td} hidden md:table-cell`}>
                  <PositionCell cur={p.position} prev={p.prevPosition || null} />
                </td>
              </tr>
            ))}
          </Table>
        </div>
      );

    case 'topQueries': {
      if (empty) return <Note text={empty} />;
      const b = s.brandSplit;
      const total = b ? b.branded.clicks + b.nonBranded.clicks : 0;
      const hasBrand = s.topBrandedQueries.length > 0;
      return (
        <div className="space-y-3">
          {b && total > 0 && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { label: 'Non-branded clicks', v: b.nonBranded },
                  { label: 'Branded clicks', v: b.branded }
                ].map(x => (
                  <div key={x.label} className="p-3 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                    <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider truncate">{x.label}</div>
                    <div className="text-xl font-bold font-mono text-slate-900">{fmt(x.v.clicks)}</div>
                    <div className="text-[11px] text-slate-500">
                      {fmt((x.v.clicks / total) * 100, 0)}% of clicks ·{' '}
                      <span className={`font-bold ${toneText(toneOf(x.v.clicks - x.v.prevClicks))}`}>{signed(x.v.clicks - x.v.prevClicks)}</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">Branded = query contains {(s.dataStatus.brandTerms || []).map(t => `“${t}”`).join(', ') || 'a brand term'} (set brand terms on the Websites page).</p>
            </>
          )}
          {hasBrand ? (
            <>
              <SubHead>Non-branded queries</SubHead>
              {s.topNonBrandedQueries.length ? <QueryTable rows={s.topNonBrandedQueries} /> : <Note text="No non-branded queries received impressions." kind="info" />}
              <SubHead>Branded queries</SubHead>
              <QueryTable rows={s.topBrandedQueries} />
            </>
          ) : (
            <QueryTable rows={s.topQueries} />
          )}
        </div>
      );
    }

    case 'keywords': {
      if (empty) return <Note text={empty} />;
      const k = s.keywords;
      const maxB = Math.max(1, ...k.buckets.map(x => x.count));
      return (
        <div className="space-y-3">
          <Note text={n.rankInfo} kind="info" />
          <Note text={n.prevRanks} kind="info" />
          <div className="grid grid-cols-1 md:grid-cols-5 gap-5">
            <div className="md:col-span-3 min-w-0">
              <SubHead>
                Ranking distribution ({fmt(k.checked)} of {fmt(k.tracked)} checked)
              </SubHead>
              <div className="space-y-1.5">
                {k.buckets.map(bk => (
                  <div key={bk.key} className="grid grid-cols-[76px_1fr_64px] gap-2 items-center text-xs">
                    <span className="text-slate-600 font-semibold">{bk.label}</span>
                    <span className="h-3.5 bg-slate-100 rounded-md overflow-hidden">
                      <span className="block h-full rounded-md" style={{ width: `${(bk.count / maxB) * 100}%`, background: bk.key === 'none' ? '#cbd5e1' : color }} />
                    </span>
                    <span className="text-right font-mono font-bold text-slate-900">
                      {fmt(bk.count)}
                      {bk.prevCount !== null && (
                        <span className={`ml-1 text-[10px] ${toneText(toneOf(bk.count - bk.prevCount, bk.key !== 'none'))}`}>{signed(bk.count - bk.prevCount)}</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className="md:col-span-2">
              <SubHead>Movement</SubHead>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { l: 'improved', v: k.improved, t: 'good' as Tone },
                  { l: 'declined', v: k.declined, t: 'bad' as Tone },
                  { l: 'newly ranking', v: k.newlyRanking, t: 'good' as Tone },
                  { l: 'dropped out', v: k.lost, t: 'bad' as Tone }
                ].map(x => (
                  <div key={x.l} className="p-2.5 border border-slate-200 rounded-xl text-xs text-slate-600">
                    <div className={`text-lg font-bold font-mono ${x.v ? toneText(x.t) : 'text-slate-400'}`}>{fmt(x.v)}</div>
                    {x.l}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <SubHead>Biggest gainers</SubHead>
          {k.gainers.length ? <KeywordTable rows={k.gainers} /> : <Note text="No keyword moved up compared with the previous rank check." kind="info" />}
          <SubHead>Biggest losers</SubHead>
          {k.losers.length ? <KeywordTable rows={k.losers} /> : <Note text="No keyword moved down compared with the previous rank check." kind="info" />}
        </div>
      );
    }

    case 'declining': {
      if (empty) return <Note text={empty} kind={s.dataStatus.ga4Rows ? 'info' : 'warn'} />;
      const plan = (d: (typeof s.declining)[number]) =>
        d.actions.length ? (
          <ul className="space-y-0.5">
            {d.actions.map((a, i) => (
              <li key={i} className="text-[11px] text-slate-700">
                • {a.title} <span className="text-[10px] font-bold text-slate-500">({a.status})</span>
              </li>
            ))}
          </ul>
        ) : (
          <div className="text-[11px] text-slate-500">Suggested: {d.suggestedAction}</div>
        );
      return (
        <Table
          head={
            <>
              <th className={th}>Page</th>
              <th className={`${th} text-right`}>Sessions</th>
              <th className={`${th} text-right hidden sm:table-cell`}>Clicks</th>
              <th className={`${th} hidden lg:table-cell`}>Recovery plan</th>
            </>
          }
        >
          {s.declining.map(d => (
            <tr key={d.path} className="hover:bg-slate-50 align-top">
              <PathCell main={d.path} sub={`${d.category} · ${d.priority} priority`} extra={<div className="lg:hidden mt-1.5 whitespace-normal">{plan(d)}</div>} />
              <td className={td}>
                <StackCell main={fmt(d.sessions)} sub={<span className="text-rose-700 font-semibold">{signed(-Math.abs(d.loss))} ({signed(-Math.abs(d.dropPct), 1, '%')})</span>} />
              </td>
              <td className={`${td} hidden sm:table-cell`}>
                <ChangeCell cur={d.clicks} prev={d.prevClicks} />
              </td>
              <td className={`${td} hidden lg:table-cell min-w-[220px]`}>{plan(d)}</td>
            </tr>
          ))}
        </Table>
      );
    }

    case 'work': {
      const w = s.work;
      return (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="min-w-0">
            <SubHead>Completed ({w.completed.length})</SubHead>
            <TaskList rows={w.completed} empty="No activities were marked completed in this month." icon={<CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />} dateLabel="done" />
          </div>
          <div className="min-w-0">
            <SubHead>In progress ({w.inProgress.length})</SubHead>
            <TaskList rows={w.inProgress} empty="Nothing is in progress right now." icon={<Clock className="w-3.5 h-3.5 text-amber-600" />} dateLabel="started" />
          </div>
          <div className="min-w-0">
            <SubHead>Next month ({w.nextMonth.length})</SubHead>
            <TaskList
              rows={w.nextMonth}
              empty="No activities are planned for next month yet. Plan them in the Activity Planner."
              icon={<CalendarClock className="w-3.5 h-3.5 text-blue-600" />}
              dateLabel="planned"
            />
          </div>
        </div>
      );
    }

    case 'pipeline': {
      if (empty) return <Note text={empty} kind="info" />;
      const pill = (o: string, label: string) => (
        <span
          className={`inline-block whitespace-nowrap shrink-0 text-[10px] font-bold rounded-full px-2 py-px border ${
            o === 'positive_win' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : o === 'negative_regression' ? 'bg-rose-50 text-rose-800 border-rose-200' : 'bg-slate-50 text-slate-600 border-slate-200'
          }`}
        >
          {label}
        </span>
      );
      return (
        <div className="space-y-2">
          <p className="text-[11px] text-slate-500">Before = 28 days before the work was completed; after = the latest 28 days of data.</p>
          <Table
            head={
              <>
                <th className={th}>Page</th>
                <th className={`${th} hidden sm:table-cell`}>Result</th>
                <th className={`${th} text-right`}>Sessions</th>
                <th className={`${th} text-right hidden sm:table-cell`}>Clicks</th>
                <th className={`${th} text-right hidden md:table-cell`}>Position</th>
              </>
            }
          >
            {s.pipelineWins.map(p => (
              <tr key={p.path} className="hover:bg-slate-50">
                <PathCell
                  main={p.path}
                  sub={p.workDone.join(' · ') || p.category}
                  extra={<div className="sm:hidden mt-1">{pill(p.outcome, p.outcomeLabel)}</div>}
                />
                <td className={`${td} hidden sm:table-cell`}>{pill(p.outcome, p.outcomeLabel)}</td>
                <td className={td}>
                  <ChangeCell cur={p.after.sessions} prev={p.before.sessions} showPct />
                </td>
                <td className={`${td} hidden sm:table-cell`}>
                  <ChangeCell cur={p.after.clicks} prev={p.before.clicks} showPct />
                </td>
                <td className={`${td} hidden md:table-cell`}>
                  <PositionCell cur={p.after.position} prev={p.before.position || null} />
                </td>
              </tr>
            ))}
          </Table>
        </div>
      );
    }

    case 'aiVisibility': {
      const a = s.aiVisibility;
      if (!a) return <Note text={AI_SECTION_MISSING} kind="info" />;
      const cards = aiVisibilityCards(report);
      const share = brandedShare(report);
      const b = a.branded;
      return (
        <div className="space-y-3">
          <div>
            <SubHead>AI Overviews and AI Mode (Google Search)</SubHead>
            <div className="space-y-2">
              {cards.overview.length > 0 && <Cards cards={cards.overview} />}
              <Note text={a.aiOverview.note} kind="info" />
            </div>
          </div>

          <div>
            <SubHead>Visits from AI assistants (Google Analytics)</SubHead>
            <div className="space-y-2">
              {cards.referrals.length > 0 && <Cards cards={cards.referrals} />}
              {a.referrals.status === 'ok' && a.referrals.sessions.cur ? (
                <p className="text-[11px] text-slate-500">{a.referrals.note}</p>
              ) : (
                <Note text={a.referrals.note} kind="info" />
              )}
              {(a.referrals.sources.length > 0 || a.referrals.pages.length > 0) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="min-w-0">
                    <SubHead>Top assistants</SubHead>
                    <Table
                      head={
                        <>
                          <th className={th}>Assistant</th>
                          <th className={`${th} text-right`}>Sessions</th>
                          <th className={`${th} text-right hidden sm:table-cell`}>Key events</th>
                        </>
                      }
                    >
                      {a.referrals.sources.map(r => (
                        <tr key={r.label} className="hover:bg-slate-50">
                          <PathCell main={r.label} sub={`${fmt(r.engagedSessions)} engaged`} />
                          <td className={td}>
                            <ChangeCell cur={r.sessions} prev={r.prevSessions} showPct />
                          </td>
                          <td className={`${td} text-right font-mono hidden sm:table-cell`}>{fmt(r.keyEvents)}</td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                  <div className="min-w-0">
                    <SubHead>Top landing pages from AI</SubHead>
                    <Table
                      head={
                        <>
                          <th className={th}>Page</th>
                          <th className={`${th} text-right`}>Sessions</th>
                          <th className={`${th} text-right hidden sm:table-cell`}>Key events</th>
                        </>
                      }
                    >
                      {a.referrals.pages.map(r => (
                        <tr key={r.path} className="hover:bg-slate-50">
                          <PathCell main={r.path} sub={r.topSource ? `mostly ${r.topSource}` : undefined} />
                          <td className={td}>
                            <ChangeCell cur={r.sessions} prev={r.prevSessions} showPct />
                          </td>
                          <td className={`${td} text-right font-mono hidden sm:table-cell`}>{fmt(r.keyEvents)}</td>
                        </tr>
                      ))}
                    </Table>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div>
            <SubHead>Branded vs non-branded (Google classification)</SubHead>
            {b.status === 'ok' && share ? (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { label: 'Non-branded clicks', v: b.nonBranded, sh: share.nonShare, psh: share.prevNonShare },
                    { label: 'Branded clicks', v: b.branded, sh: share.share, psh: share.prevShare }
                  ].map(x => (
                    <div key={x.label} className="p-3 bg-slate-50 border border-slate-200 rounded-xl min-w-0">
                      <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider truncate">{x.label}</div>
                      <div className="text-xl font-bold font-mono text-slate-900">{fmt(x.v.clicks)}</div>
                      <div className="text-[11px] text-slate-500">
                        {x.sh === null ? 'n/a' : `${fmt(x.sh, 0)}% of clicks`}
                        {x.sh !== null && x.psh !== null && (
                          <span className="font-bold ml-1 text-slate-600 whitespace-nowrap">({signed(x.sh - x.psh, 1, ' pp')})</span>
                        )}
                        {x.v.prevClicks !== null && (
                          <>
                            {', '}
                            <span className={`font-bold ${toneText(toneOf(x.v.clicks - x.v.prevClicks))}`}>{signed(x.v.clicks - x.v.prevClicks)}</span> clicks
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">{b.note}</p>
              </div>
            ) : (
              <Note text={b.note} kind="info" />
            )}
          </div>

          <div>
            <SubHead>Other Google surfaces</SubHead>
            {a.searchTypes.length ? (
              <div className="space-y-2">
                <Note text={a.searchTypesNote} kind="info" />
                <Table
                  head={
                    <>
                      <th className={th}>Surface</th>
                      <th className={`${th} text-right`}>Clicks</th>
                      <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
                    </>
                  }
                >
                  {a.searchTypes.map(t => (
                    <tr key={t.type} className="hover:bg-slate-50">
                      <PathCell main={t.label} sub={<span className="sm:hidden">{fmt(t.impressions)} impressions</span>} />
                      <td className={td}>
                        <CountCell cur={t.clicks} prev={t.prevClicks} />
                      </td>
                      <td className={`${td} hidden sm:table-cell`}>
                        <CountCell cur={t.impressions} prev={t.prevImpressions} />
                      </td>
                    </tr>
                  ))}
                </Table>
              </div>
            ) : (
              <Note text={a.searchTypesNote} kind="info" />
            )}
          </div>
        </div>
      );
    }

    case 'recommendations':
      return (
        <ol className="space-y-2 text-xs text-slate-700 list-decimal pl-5">
          {s.recommendations.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ol>
      );

    case 'appendix':
      if (empty) return <Note text={empty} />;
      return (
        <div className="space-y-2">
          <Note text={n.rankInfo} kind="info" />
          <div className="max-h-[520px] overflow-y-auto rounded-xl">
            <KeywordTable rows={s.keywords.all} showCategory />
          </div>
        </div>
      );
  }
  return null;
};

/* ------------------------------------------------------------------ */
/* Viewer                                                              */
/* ------------------------------------------------------------------ */
export const ReportViewer: React.FC<{
  report: MonthlyReport;
  website: Website;
  company: CompanyProfile;
  onNoteChange?: (id: ReportSectionId, text: string) => void;
}> = ({ report: raw, website, company, onNoteChange }) => {
  const report = React.useMemo(() => cleanReport(raw), [raw]);
  const m = resolveMeta(report, website, company);
  const s = report.snapshotData;
  const order = visibleSections(report);
  const aiHidden = report.config.sections.aiVisibility !== false && !s.aiVisibility;

  return (
    <div className="space-y-4 min-w-0">
      {/* Cover */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
        <div className="h-1.5" style={{ background: m.color }} />
        <div className="p-5 sm:p-7 space-y-6">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              {m.logo && <img src={m.logo} alt={company.name || 'Logo'} className="max-h-11 max-w-[180px] object-contain mb-1.5" />}
              {company.name && <div className="text-sm font-bold text-slate-900 truncate">{company.name}</div>}
              {m.contactLines.length > 0 && <div className="text-[11px] text-slate-500 break-words">{m.contactLines.join(' · ')}</div>}
            </div>
            <span className="text-[11px] font-bold rounded-full px-3 py-1 whitespace-nowrap shrink-0" style={{ background: tint(m.color, 0.9), color: m.color }}>
              {s.period.label}
            </span>
          </div>
          <div>
            <div className="text-[11px] font-bold uppercase tracking-widest" style={{ color: m.color }}>
              Monthly SEO report
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight mt-1 break-words">{report.title}</h2>
            <div className="text-base font-semibold text-slate-700 mt-1 break-words">{m.clientName}</div>
            <div className="text-xs text-slate-500">{m.domain}</div>
            <p className="text-xs text-slate-700 mt-4 pl-3 border-l-[3px] whitespace-pre-line max-w-2xl" style={{ borderColor: m.color }}>
              {m.intro}
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-100 pt-4 text-xs">
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Prepared for</div>
              <div className="font-semibold text-slate-900 truncate">{m.clientName}</div>
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Prepared by</div>
              <div className="font-semibold text-slate-900 truncate">{[m.preparedBy, company.name].filter(Boolean).join(', ') || 'Not set'}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider font-bold text-slate-400">Generated</div>
              <div className="font-semibold text-slate-900">{m.generated}</div>
            </div>
          </div>
        </div>
      </div>

      {order.length === 0 && <Note text="All sections are switched off. Turn sections on in Customize." kind="info" />}
      {aiHidden && onNoteChange && <Note text={AI_SECTION_MISSING} kind="info" />}

      {order.map((id, i) => (
        <div key={id} className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-6 min-w-0">
          <div className="flex items-baseline gap-2.5 pb-3 mb-4 border-b-2" style={{ borderColor: m.color }}>
            <span className="text-xs font-extrabold font-mono" style={{ color: m.color }}>
              {String(i + 1).padStart(2, '0')}
            </span>
            <h3 className="text-base font-bold text-slate-900">{sectionLabel(id)}</h3>
          </div>
          {onNoteChange ? (
            <label className="block mb-4">
              <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                <MessageSquareText className="w-3 h-3" /> Commentary <span className="normal-case tracking-normal font-medium text-slate-400">(optional, shown in exports)</span>
              </span>
              <textarea
                value={report.config.notes[id] || ''}
                onChange={e => onNoteChange(id, e.target.value)}
                rows={report.config.notes[id] ? 3 : 1}
                placeholder="Add context for the client before exporting…"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none resize-y"
                maxLength={4000}
              />
            </label>
          ) : (
            report.config.notes[id] && (
              <div className="mb-4 p-3 rounded-xl text-xs text-slate-700 whitespace-pre-line border-l-[3px]" style={{ background: tint(m.color, 0.94), borderColor: m.color }}>
                {report.config.notes[id]}
              </div>
            )
          )}
          <SectionBody id={id} report={report} color={m.color} />
        </div>
      ))}

      <div className="text-center text-[11px] text-slate-500 px-4 pb-2 whitespace-pre-line break-words">
        {company.footerText.trim() && <div className="mb-1">{company.footerText}</div>}
        {m.clientName} · {s.period.label}
        {company.name ? ` · ${company.name}` : ''}
      </div>
    </div>
  );
};
