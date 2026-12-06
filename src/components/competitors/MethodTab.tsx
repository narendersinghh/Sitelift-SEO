import React, { useState } from 'react';
import { FlaskConical, KeyRound, RotateCcw } from 'lucide-react';
import type { TabProps } from './CompetitorsView';
import type { CmpCalibration, CmpCtrSource, CmpSettings } from '../../types/competitors';
import { competitorsApi } from '../../services/competitorsApi';
import { errorMessage } from '../../services/api';
import { CurveChart } from './charts';
import { Card, Notice, Pill, SourceBadge, Spinner, Toggle, WeightsBadge, btnGhost, btnPrimary, day, input, label, num, tdc, thc, when } from './ui';

const C_DEFAULT = '#64748b';
const C_CUSTOM = '#f47230';
const C_CAL = '#101ec5';
const C_RAW = '#00b894';
const toPct = (c: number[]) => c.map(v => +(v * 100).toFixed(2));
const lines = (s: string) => s.split(/\r?\n/).map(x => x.trim()).filter(Boolean);

export const MethodTab: React.FC<TabProps> = (props: TabProps) => {
  const { data, setData, website } = props;
  const s = data.settings;
  const can = data.canRun;
  const ext = data.scope === 'external';
  const w = data.analysis?.run.weights || data.weights;
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [saving, setSaving] = useState(false);
  const [custom, setCustom] = useState<number[]>(() => toPct(s.ctrCustom?.length === 20 ? s.ctrCustom : data.defaults.ctr));
  const [aio, setAio] = useState(String(s.aioFactor));
  const [ignore, setIgnore] = useState(s.ignore.join('\n'));
  const [cal, setCal] = useState<CmpCalibration | null>(s.calibration);
  const [calibrating, setCalibrating] = useState(false);

  const save = async (patch: Partial<CmpSettings>, msg = 'Saved. The analysis was recalculated from the stored results.') => {
    setSaving(true);
    setErr('');
    setOk('');
    try {
      const r = await competitorsApi.saveSettings(website.id, patch);
      setData(d => (d ? { ...d, settings: r.settings, curve: r.curve } : d));
      setOk(msg);
      props.reload();
      return r.settings;
    } catch (e) {
      setErr(errorMessage(e));
      return null;
    } finally {
      setSaving(false);
    }
  };
  const calibrate = async (apply: boolean) => {
    setCalibrating(true);
    setErr('');
    setOk('');
    try {
      const r = await competitorsApi.calibrate(website.id, apply);
      setCal(r.calibration);
      setData(d => (d ? { ...d, settings: r.settings, curve: r.curve } : d));
      if (apply && r.calibration.status === 'ok') {
        setOk('Your calibrated curve is now used for share of voice.');
        props.reload();
      }
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setCalibrating(false);
    }
  };

  const customCurve = custom.map(v => (Number.isFinite(v) ? v / 100 : 0));
  const customBad = custom.some(v => !Number.isFinite(v) || v < 0 || v > 95);
  const customRising = customCurve.some((v, i) => i > 0 && v > customCurve[i - 1] + 1e-9);
  const customDirty = JSON.stringify(customCurve.map(v => +v.toFixed(4))) !== JSON.stringify((s.ctrCustom || []).map(v => +v.toFixed(4)));
  const calOk = cal?.status === 'ok';
  const curves = [
    { id: 'default', label: 'Default (industry average)', color: C_DEFAULT, values: data.defaults.ctr, dashed: true },
    ...(calOk ? [{ id: 'cal', label: 'Calibrated from your Search Console', color: C_CAL, values: cal!.curve }] : []),
    ...(s.ctrSource === 'custom' || customDirty ? [{ id: 'custom', label: 'Custom', color: C_CUSTOM, values: customCurve }] : [])
  ];
  const rawPoints = cal ? { label: 'Your measured CTR (raw)', color: C_RAW, values: Array.from({ length: 20 }, (_, i) => cal.positions.find(p => p.position === i + 1)?.raw ?? null) } : undefined;
  const sourceLabel: Record<CmpCtrSource, string> = { default: 'Default curve', calibrated: 'Calibrated from your Search Console', custom: 'Custom curve' };
  const aioNum = Number(aio);
  const aioBad = !Number.isFinite(aioNum) || aioNum < 0.1 || aioNum > 1;
  const ignoreDirty = lines(ignore).join('\n') !== s.ignore.join('\n');

  return (
    <div className="space-y-4">
      {!can && <Notice tone="info">You can read the method. Changing it needs the "Sync and rank checks" permission.</Notice>}
      {err && <Notice tone="error">{err}</Notice>}
      {ok && <Notice tone="ok">{ok}</Notice>}

      <Card title="How share of voice is calculated">
        <div className="text-xs text-slate-700 space-y-2 leading-relaxed">
          <p>Share of voice is the share of the estimated clicks in your keyword sample that go to a domain. It is <strong>relative visibility in this sample</strong>, not a share of all searches or of your market, and it changes when the sample changes.</p>
          <pre className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs overflow-x-auto whitespace-pre-wrap">{`share of voice(domain) = sum over keywords [ weight x CTR(best position of the domain) x AI Overview factor ]
                         / sum over keywords [ weight x sum of CTR(1..N) ]`}</pre>
          <ul className="list-disc pl-5 space-y-1">
            <li><strong>Weight</strong>: {ext
              ? 'monthly search volume from the connected source (Settings > Integrations). Keywords without a volume get the lowest known volume of the sample. With no volume source, every keyword counts 1: research websites have no Search Console data.'
              : 'monthly search volume when a volume source is connected (Settings > Integrations), otherwise Search Console impressions for the keyword in your project. Keywords without a value get the lowest volume or the median impressions of the sample; with weighting off every keyword counts 1.'}
              <span className="inline-flex flex-wrap items-center gap-1.5 ml-1 align-middle">Now: <WeightsBadge w={w} /></span>
              {w?.reason && <span className="block text-slate-500 mt-0.5">{w.reason}</span>}
            </li>
            <li><strong>CTR(position)</strong>: the expected click-through share of a result at that position, from the curve below. Only the best position of each domain counts; subdomains count toward their domain.</li>
            <li><strong>N</strong>: positions 1 to {Math.min(20, s.depth)} (the results checked per keyword, at most 20). Everything beyond position 20 counts zero.</li>
            <li><strong>AI Overview factor</strong>: when the result page shows an AI Overview, organic clicks drop, so every domain's clicks for that keyword are multiplied by {s.aioFactor}. The denominator is not reduced, so pages with an AI Overview simply hold fewer clicks.</li>
          </ul>
          <p className="text-slate-500">Rankings are <SourceBadge tag="third_party" detail={data.serp.label} />; share of voice, opportunity and clicks at stake are <SourceBadge tag="estimated" />; {ext ? 'search volumes are ' : 'Search Console figures are '}{ext ? <SourceBadge tag="third_party" detail={data.integrations?.volume.shortLabel || 'n/a'} /> : <SourceBadge tag="measured" />}.</p>
        </div>
      </Card>

      <Card title="Click-through curve" badge={<Pill tone="blue">{sourceLabel[s.ctrSource]}</Pill>}>
        <fieldset className="flex flex-wrap gap-x-5 gap-y-2 text-xs mb-3" disabled={!can || saving}>
          <legend className="sr-only">Curve used for share of voice</legend>
          {((ext ? ['default', 'custom'] : ['default', 'calibrated', 'custom']) as CmpCtrSource[]).map(src => (
            <label key={src} className={`inline-flex items-center gap-1.5 ${src === 'calibrated' && !calOk ? 'opacity-50' : ''}`}>
              <input type="radio" name="ctr-src" checked={s.ctrSource === src} disabled={src === 'calibrated' && !calOk} onChange={() => save({ ctrSource: src, ...(src === 'custom' ? { ctrCustom: customCurve } : {}) })} />
              {sourceLabel[src]}
            </label>
          ))}
        </fieldset>
        <CurveChart curves={curves} points={rawPoints} ariaLabel="Click-through rate by position for each curve" />

        <div className="grid lg:grid-cols-2 gap-5 mt-5">
          {ext ? (
            <div>
              <h3 className="font-heading font-bold text-sm text-slate-900">Calibrate from Search Console</h3>
              <p className="text-xs text-slate-500 mt-1">Not available for research websites: calibration fits the curve to the website's own clicks and impressions, and Google shares Search Console data only with the verified owner. Use the default or a custom curve.</p>
            </div>
          ) : (
          <div>
            <h3 className="font-heading font-bold text-sm text-slate-900">Calibrate from my Search Console</h3>
            <p className="text-xs text-slate-500 mt-1">Fits the curve to your own non-brand clicks and impressions by position ({s.gscDays} days). Positions with little data lean on the default shape, scaled to your overall click-through level, and the result is forced to fall with position. It falls back to the default when positions 1 to 10 have under 1,000 impressions or fewer than 3 positions have 100+.</p>
            {can && (
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" className={btnGhost} disabled={calibrating} onClick={() => calibrate(false)}><FlaskConical className="w-3.5 h-3.5" />{cal ? 'Recalculate' : 'Calibrate'}</button>
                {calOk && s.ctrSource !== 'calibrated' && <button type="button" className={btnPrimary} disabled={calibrating} onClick={() => calibrate(true)}>Use this curve</button>}
              </div>
            )}
            {calibrating && <div className="mt-3"><Spinner label="Reading your Search Console data..." /></div>}
            {cal && !calibrating && (
              <div className="mt-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {calOk ? <Pill tone="green">Fitted</Pill> : <Pill tone="amber">Not enough data</Pill>}
                  <SourceBadge tag="measured" detail="Search Console" />
                  <span className="text-slate-500">{when(cal.fittedAt)}{cal.from ? `, data ${day(cal.from)} to ${day(cal.to)}` : ''}</span>
                </div>
                {cal.reason && <p className="text-slate-600 mt-1.5">{cal.reason}</p>}
                <p className="text-slate-600 mt-1.5">{num(cal.impressions)} impressions, {num(cal.clicks)} clicks, {cal.solidPositions} positions with 100+ impressions{cal.scale !== null ? `, your click-through level is ${num(cal.scale, 2)} times the default` : ''}.</p>
                {cal.brandTerms.length > 0 && <p className="text-slate-500 mt-1">Brand terms left out: {cal.brandTerms.join(', ')}.</p>}
              </div>
            )}
          </div>
          )}
          {!ext && cal && cal.positions.length > 0 && (
            <div className="overflow-x-auto max-h-72 border border-slate-200 rounded-xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0"><tr>
                  <th className={`${thc} text-left`}>Pos.</th><th className={`${thc} text-right`}>Impr.</th><th className={`${thc} text-right`}>Clicks</th><th className={`${thc} text-right`}>Raw CTR</th><th className={`${thc} text-right`}>Default</th><th className={`${thc} text-right`}>Fitted</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {cal.positions.map(p => (
                    <tr key={p.position} className={p.impressions < 100 ? 'text-slate-400' : ''}>
                      <td className={tdc}>{p.position}</td>
                      <td className={`${tdc} text-right font-mono`}>{num(p.impressions)}</td>
                      <td className={`${tdc} text-right font-mono`}>{num(p.clicks)}</td>
                      <td className={`${tdc} text-right font-mono`}>{p.raw === null ? 'n/a' : `${num(p.raw * 100, 2)}%`}</td>
                      <td className={`${tdc} text-right font-mono`}>{num(p.default * 100, 2)}%</td>
                      <td className={`${tdc} text-right font-mono font-bold`}>{num(p.fitted * 100, 2)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="mt-5">
          <h3 className="font-heading font-bold text-sm text-slate-900">Custom curve (% click-through by position)</h3>
          <div className="grid grid-cols-5 sm:grid-cols-10 gap-2 mt-2">
            {custom.map((v, i) => (
              <div key={i}>
                <label className="block text-xs text-slate-500 mb-0.5" htmlFor={`ctr-${i}`}>#{i + 1}</label>
                <input id={`ctr-${i}`} type="number" min={0} max={95} step={0.1} className={`${input} !px-1.5 !py-1 font-mono`} disabled={!can} value={Number.isFinite(v) ? v : ''} onChange={e => { const n = [...custom]; n[i] = e.target.value === '' ? NaN : Number(e.target.value); setCustom(n); }} />
              </div>
            ))}
          </div>
          {customBad && <p className="text-xs text-rose-700 mt-1.5">Each value must be between 0 and 95.</p>}
          {customRising && !customBad && <p className="text-xs text-amber-700 mt-1.5">A lower position has a higher value than the one above it. That is allowed, but unusual.</p>}
          {can && (
            <div className="flex flex-wrap gap-2 mt-3">
              <button type="button" className={btnPrimary} disabled={customBad || saving || (!customDirty && s.ctrSource === 'custom')} onClick={() => save({ ctrCustom: customCurve, ctrSource: 'custom' })}>Save and use the custom curve</button>
              <button type="button" className={btnGhost} onClick={() => setCustom(toPct(data.defaults.ctr))}><RotateCcw className="w-3.5 h-3.5" />Start from the default</button>
              {calOk && <button type="button" className={btnGhost} onClick={() => setCustom(toPct(cal!.curve))}>Start from the calibrated curve</button>}
            </div>
          )}
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card title="AI Overview and overlap">
          <label className={label} htmlFor="cmp-aio">AI Overview factor (0.1 to 1)</label>
          <div className="flex gap-2">
            <input id="cmp-aio" type="number" min={0.1} max={1} step={0.05} className={`${input} max-w-[120px]`} disabled={!can} value={aio} onChange={e => setAio(e.target.value)} />
            {can && <button type="button" className={btnGhost} disabled={aioBad || saving || aioNum === s.aioFactor} onClick={() => save({ aioFactor: aioNum })}>Save</button>}
            {can && aioNum !== data.defaults.aioFactor && <button type="button" className={btnGhost} disabled={saving} onClick={() => { setAio(String(data.defaults.aioFactor)); save({ aioFactor: data.defaults.aioFactor }); }}>Default ({data.defaults.aioFactor})</button>}
          </div>
          <p className="text-xs text-slate-500 mt-1.5">Studies of 2024 and 2025 data report organic click-through falling by roughly a third to a half when an AI Overview shows; {data.defaults.aioFactor} is a middle value. Use 1 to ignore AI Overviews. {!data.serp.aioDetection && data.serp.live ? `${data.serp.label} does not report AI Overviews, so the factor has no effect with it.` : ''}</p>
          <label className={`${label} mt-4`} htmlFor="cmp-ov">Keyword overlap compares</label>
          <select id="cmp-ov" className={`${input} max-w-[200px]`} disabled={!can || saving} value={s.overlapTop} onChange={e => save({ overlapTop: Number(e.target.value) })}>
            <option value={3}>Top 3</option><option value={10}>Top 10</option><option value={20}>Top 20</option>
          </select>
        </Card>

        <Card title="Monthly refresh">
          {ext ? (
            <p className="text-xs text-slate-600">Research websites never run on a schedule, so there is no monthly refresh. Start a new run from Setup and run when you need fresh positions; results from the last 7 days are reused for free.</p>
          ) : <>
          <Toggle checked={s.monthly} disabled={!can || saving || !data.serp.live} onChange={v => save({ monthly: v }, v ? 'The sample will be searched again every 30 days by the scheduler.' : 'Monthly refresh is off.')} label="Search the sample again every 30 days" hint="Runs in the background through the hourly scheduler, so the trend builds up without anyone opening this screen." />
          <p className="text-xs text-slate-600 mt-3">About <strong>{num(data.monthlyEstimate.credits)}</strong> credits a month for {num(data.monthlyEstimate.keywords)} keywords ({data.monthlyEstimate.basis}).</p>
          {!data.serp.live && <p className="text-xs text-amber-700 mt-1">Needs a live search results provider.</p>}
          </>}
        </Card>
      </div>

      <Card title="Ignored domains">
        <p className="text-xs text-slate-500 mb-2">These never become suggested competitors (marketplaces, directories, social and video sites). They still take positions in the results and so still lower everyone else's share of voice. One per line: <code>example.com</code>, <code>*.example.com</code> or <code>amazon.*</code> for every country domain.</p>
        <textarea rows={6} className={`${input} font-mono`} disabled={!can} value={ignore} onChange={e => setIgnore(e.target.value)} aria-label="Ignored domains" />
        {can && (
          <div className="flex flex-wrap gap-2 mt-2">
            <button type="button" className={btnPrimary} disabled={!ignoreDirty || saving} onClick={async () => { const r = await save({ ignore: lines(ignore) }); if (r) setIgnore(r.ignore.join('\n')); }}>Save</button>
            <button type="button" className={btnGhost} onClick={() => setIgnore(data.defaults.ignore.join('\n'))}><RotateCcw className="w-3.5 h-3.5" />Reset to defaults</button>
          </div>
        )}
      </Card>

      <KeysCard {...props} />

      <Card title="Limits to keep in mind">
        <ul className="list-disc pl-5 text-xs text-slate-700 space-y-1.5">
          <li>Results come from one location, language and device at one moment. Personalisation, local packs and daily movement are not captured.</li>
          <li>The sample is {ext ? 'the keyword list of this research website' : 'your keywords'}. A competitor strong on topics outside it looks weaker than it is.</li>
          <li>Search volumes are third-party estimates: Google Ads rounds them into buckets, Bing counts only Bing searches.</li>
          <li>The click-through curve is an average. Real clicks depend on the result page layout, brand and intent.</li>
          {!ext && <li>Search Console positions are averages over time and devices; the snapshot positions here are single checks, so the two do not match exactly.</li>}
          <li>Changes between runs are only comparable when the market, depth and most of the sample stay the same; the overview warns when they do not.</li>
          <li>Authority scores (Open PageRank, Ahrefs Domain Rating) are third-party link metrics, not Google signals.</li>
        </ul>
      </Card>
    </div>
  );
};

const KeysCard: React.FC<TabProps> = ({ data, setData, website }: TabProps) => {
  const [opr, setOpr] = useState('');
  const [ahrefs, setAhrefs] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const k = data.keys;
  const run = async (what: string, fn: () => Promise<string>) => {
    setBusy(what);
    setMsg(null);
    try {
      setMsg({ tone: 'ok', text: await fn() });
    } catch (e) {
      setMsg({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy('');
    }
  };
  const saveKey = (field: 'openPageRank' | 'ahrefs', value: string) =>
    run(`save-${field}`, async () => {
      const r = await competitorsApi.saveKeys(website.id, { [field]: value });
      setData(d => (d ? { ...d, keys: r.keys } : d));
      field === 'openPageRank' ? setOpr('') : setAhrefs('');
      return value ? 'Key saved.' : 'Key removed.';
    });
  const test = (field: 'openPageRank' | 'ahrefs') =>
    run(`test-${field}`, async () => {
      const r = await competitorsApi.testKey(website.id, field);
      if (!r.success) throw new Error(r.message);
      return r.message;
    });
  const rows: { field: 'openPageRank' | 'ahrefs'; name: string; value: string; set: (v: string) => void; help: React.ReactNode }[] = [
    { field: 'openPageRank', name: 'Open PageRank', value: opr, set: setOpr, help: <>Free key from domcop.com/openpagerank. Gives a 0 to 10 score from Common Crawl links.</> },
    { field: 'ahrefs', name: 'Ahrefs (free Domain Rating)', value: ahrefs, set: setAhrefs, help: <>Key for the free Domain Rating endpoint of the Ahrefs API. Shown as "Domain Rating by Ahrefs", as Ahrefs requires.</> }
  ];
  return (
    <Card title="Authority scores (optional)" badge={<SourceBadge tag="third_party" />}>
      <p className="text-xs text-slate-500 mb-3">Keys are kept on the server for all projects in this workspace and only the last 4 characters are ever shown. {data.canKeys ? '' : 'Only users who can change settings can edit them.'}</p>
      {msg && <Notice tone={msg.tone} className="mb-3">{msg.text}</Notice>}
      <div className="space-y-4">
        {rows.map(r => {
          const cur = k[r.field];
          return (
            <div key={r.field} className="border-t border-slate-100 pt-3 first:border-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <KeyRound className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                <span className="font-bold text-slate-900">{r.name}</span>
                {cur.set ? <Pill tone="green">Set {cur.masked}</Pill> : <Pill>Not set</Pill>}
              </div>
              <p className="text-xs text-slate-500 mt-1">{r.help}</p>
              {data.canKeys && (
                <form className="flex flex-col sm:flex-row gap-2 mt-2" onSubmit={e => { e.preventDefault(); if (r.value.trim()) saveKey(r.field, r.value.trim()); }}>
                  <input type="password" autoComplete="off" className={input} placeholder={cur.set ? 'Paste a new key to replace it' : 'Paste the API key'} value={r.value} onChange={e => r.set(e.target.value)} aria-label={`${r.name} key`} />
                  <div className="flex gap-2 shrink-0">
                    <button type="submit" className={btnPrimary} disabled={!r.value.trim() || !!busy}>Save</button>
                    {cur.set && <button type="button" className={btnGhost} disabled={!!busy} onClick={() => test(r.field)}>{busy === `test-${r.field}` ? 'Testing...' : 'Test'}</button>}
                    {cur.set && <button type="button" className={btnGhost} disabled={!!busy} onClick={() => saveKey(r.field, '')}>Remove</button>}
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
      {k.updatedAt && <p className="text-xs text-slate-500 mt-3">Last changed {when(k.updatedAt)}.</p>}
    </Card>
  );
};
