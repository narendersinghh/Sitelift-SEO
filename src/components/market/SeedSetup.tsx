import React, { useEffect, useMemo, useState } from 'react';
import { Check, Globe2, Loader2, Play, Plus, Save, Sparkles, X } from 'lucide-react';
import type { MarketCtx } from './useMarket';
import { deriveSeeds } from '../../services/marketApi';
import { targetsApi } from '../../services/targetsApi';
import { errorMessage } from '../../services/api';
import { normalizeQuery } from '../../services/marketEngine';
import type { SeedSuggestion } from '../../types/market';
import { Note, Pill, Section, btnGhost, btnPrimary, fmtDateTime, inputCls } from './ui';

const FROM_LABEL: Record<string, string> = { saved: 'Saved', title: 'Title', h1: 'H1', h2: 'H2', nav: 'Menu' };
const MAX_SEEDS = 50;

interface Row {
  text: string;
  from: SeedSuggestion['from'];
  on: boolean;
}

/**
 * Seed keywords for a research website: the saved keywords, plus suggestions read from the home page (title,
 * H1/H2, menu) that the user reviews, edits and saves back to the research website (PATCH /api/targets/<id>).
 */
export const SeedSetup: React.FC<{ m: MarketCtx; onRun?: () => void }> = ({ m, onRun }) => {
  const target = m.server?.target;
  const saved = useMemo(() => target?.keywords || [], [target?.keywords]);
  const draft = m.server?.seedDraft || null;
  const canEdit = !!target?.canEdit && m.canRun;
  const build = (): Row[] => {
    const out: Row[] = saved.map(t => ({ text: normalizeQuery(t), from: ['saved'], on: true }));
    const have = new Set(out.map(r => r.text));
    (draft?.seeds || []).forEach((s, i) => {
      const t = normalizeQuery(s.text);
      if (!t || have.has(t)) return;
      have.add(t);
      // Without saved seeds, the strongest suggestions start ticked.
      out.push({ text: t, from: s.from, on: !saved.length && (s.score >= 2 || i < 6) });
    });
    return out;
  };
  const [rows, setRows] = useState<Row[]>(build);
  useEffect(() => setRows(build()), [saved.join('|'), draft?.at]); // eslint-disable-line react-hooks/exhaustive-deps
  const [add, setAdd] = useState('');
  const [busy, setBusy] = useState<'derive' | 'save' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const chosen = rows.filter(r => r.on).map(r => r.text);
  const changed = chosen.join('|') !== saved.map(normalizeQuery).join('|');

  const suggest = async () => {
    setBusy('derive');
    setMsg(null);
    try {
      const d = await deriveSeeds(m.website.id);
      m.patchServer({ seedDraft: d });
      setMsg(d.error ? { ok: false, text: d.error } : { ok: true, text: `Read ${d.finalUrl || d.url}: ${d.seeds.filter(s => !s.from.includes('saved')).length} suggestions. Untick what does not describe the business, add your own, then save.` });
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e, 'Could not read the home page.') });
    } finally {
      setBusy(null);
    }
  };
  const addRow = () => {
    const items = add.split(/[\n,]+/).map(normalizeQuery).filter(t => t.length >= 2);
    if (!items.length) return;
    setRows(r => {
      const have = new Set(r.map(x => x.text));
      return [...r, ...items.filter(t => !have.has(t)).map(t => ({ text: t, from: [] as SeedSuggestion['from'], on: true }))];
    });
    setAdd('');
  };
  const save = async (thenRun: boolean) => {
    if (!target) return;
    setBusy('save');
    setMsg(null);
    try {
      await targetsApi.update(target.id, { keywords: chosen.slice(0, MAX_SEEDS) });
      await m.reload();
      setMsg({ ok: true, text: `Saved ${Math.min(chosen.length, MAX_SEEDS)} seed keywords for ${target.domain}.` });
      if (thenRun) onRun?.();
    } catch (e) {
      setMsg({ ok: false, text: errorMessage(e, 'Could not save the seeds.') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section
      icon={Sparkles}
      title="Seed keywords"
      subtitle={`Demand for ${target?.domain || m.website.domain} is measured from seed keywords: what the business sells or does. Suggest them from the home page, review the list and save it.`}
      right={
        canEdit ? (
          <button type="button" onClick={suggest} disabled={!!busy} className={btnGhost} title="Reads the title, H1 and H2 headings and menu of the home page">
            {busy === 'derive' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe2 className="w-3.5 h-3.5" />} Suggest from home page
          </button>
        ) : undefined
      }
    >
      {!canEdit && <Note>{m.canRun ? 'Only the person who added this website or an Administrator can change its seeds.' : 'Your access level can view the seeds but not change them.'}</Note>}
      {draft && (
        <p className="text-xs text-slate-500">
          Home page read {fmtDateTime(draft.at)}
          {draft.title ? `: "${draft.title}"` : ''}. {draft.status && draft.status !== 200 ? `HTTP ${draft.status}. ` : ''}
        </p>
      )}
      {rows.length === 0 ? (
        <Note tone="warn">No seeds yet. {canEdit ? 'Click "Suggest from home page" or type seeds below.' : ''}</Note>
      ) : (
        <ul className="grid sm:grid-cols-2 gap-1.5" aria-label="Seed keywords">
          {rows.map((r, i) => (
            <li key={r.text} className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border ${r.on ? 'border-[#101ec5]/40 bg-[#101ec5]/5' : 'border-slate-200 bg-white'}`}>
              <label className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer">
                <input type="checkbox" checked={r.on} disabled={!canEdit} onChange={() => setRows(l => l.map((x, k) => (k === i ? { ...x, on: !x.on } : x)))} className="accent-[#101ec5] shrink-0" />
                <span className={`text-xs font-medium break-words min-w-0 ${r.on ? 'text-slate-900' : 'text-slate-500'}`}>{r.text}</span>
                {r.from.map(f => (
                  <Pill key={f} className="bg-white border-slate-200 text-slate-600" title={f === 'saved' ? 'Saved on this research website' : `Found in the home page ${FROM_LABEL[f]}`}>
                    {FROM_LABEL[f] || f}
                  </Pill>
                ))}
              </label>
              {canEdit && (
                <button type="button" onClick={() => setRows(l => l.filter((_, k) => k !== i))} className="p-1 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 shrink-0" aria-label={`Remove ${r.text}`}>
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <div className="flex flex-wrap gap-2 items-center">
          <input
            value={add}
            onChange={e => setAdd(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addRow();
              }
            }}
            placeholder="Add seeds, separated by commas"
            aria-label="Add seed keywords"
            className={`${inputCls} flex-1 min-w-0 basis-56`}
          />
          <button type="button" onClick={addRow} disabled={!add.trim()} className={btnGhost}>
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>
      )}
      {msg && <Note tone={msg.ok ? 'info' : 'warn'}>{msg.text}</Note>}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => save(true)} disabled={!!busy || !chosen.length} className={btnPrimary}>
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />} Save and analyse demand
          </button>
          <button type="button" onClick={() => save(false)} disabled={!!busy || !changed} className={btnGhost}>
            {changed ? <Save className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />} {changed ? 'Save seeds' : 'Saved'}
          </button>
          <span className="text-xs text-slate-500">
            {chosen.length} chosen{chosen.length > MAX_SEEDS ? `, the first ${MAX_SEEDS} are saved` : ''}. The first 25 are used per run.
          </span>
        </div>
      )}
    </Section>
  );
};
