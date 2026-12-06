import React, { useMemo, useRef, useState } from 'react';
import {
  Bot,
  Sparkles,
  Search,
  Tag,
  Newspaper,
  RefreshCw,
  Loader2,
  Upload,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Radio,
  ExternalLink,
  Info,
  TrendingUp,
  TrendingDown,
  FileArchive,
  Filter,
  X
} from 'lucide-react';
import { Website, ExtraSearchType, SearchDaily, GscAiDimension, GscAiImport } from '../types';
import { storage } from '../services/storage';
import { syncSearchExtras } from '../services/google';
import {
  SEARCH_TYPE_LABELS,
  AI_DIMENSION_ORDER,
  AI_DIMENSION_NAMES,
  AiImportFileReport,
  aiImportRange,
  aiOverviewDimensions,
  aiOverviewTotals,
  aiReferralSummary,
  mergeAiImport,
  readGscAiFiles,
  sumDaily
} from '../services/searchExtras';
import { addDays, dataEndDate, rollingWindow, today } from '../utils/dates';
import { fmt, compact, signed, ChangeCell, StackCell, th, td } from './ui/metrics';
import { can } from '../services/permissions';

interface AiVisibilityViewProps {
  website: Website;
  onNavigateToConnections: () => void;
}

const PERIODS: { days: number; label: string }[] = [
  { days: 7, label: '7 days' },
  { days: 28, label: '28 days' },
  { days: 90, label: '3 months' }
];

const KEY_HEADER: Record<GscAiDimension, string> = {
  date: 'Date',
  page: 'Page',
  country: 'Country',
  device: 'Device',
  query: 'Query',
  appearance: 'Appearance',
  other: 'Item'
};

const BREAKDOWN_TITLE: Record<GscAiDimension, string> = {
  date: 'Dates',
  page: 'Top pages',
  query: 'Top queries',
  country: 'Countries',
  device: 'Devices',
  appearance: 'Search appearance',
  other: 'Other rows'
};

/** Dimensions shown as full width tables (long keys); the others share a row on wider screens. */
const WIDE_DIMS: GscAiDimension[] = ['page', 'query', 'other'];

const fmtLongDay = (d: string) => {
  const x = new Date(d + 'T12:00:00');
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

const fmtDay = (d: string) => {
  const x = new Date(d + 'T12:00:00');
  return Number.isNaN(x.getTime()) ? d : x.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
};
const fmtRange = (a: string, b: string) => `${fmtDay(a)} – ${fmtDay(b)}`;

const timeAgo = (iso?: string | null) => {
  if (!iso) return 'never';
  const diff = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diff)) return 'never';
  const m = Math.round(diff / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return new Date(iso).toLocaleDateString();
};

const pctChange = (cur: number, prev: number) => (prev > 0 ? ((cur - prev) / prev) * 100 : null);

/** Every day in [from, to] with the value from the map (0 when missing). */
const fillDays = (from: string, to: string, values: Map<string, number>) => {
  const out: { date: string; value: number }[] = [];
  if (!from || !to || from > to) return out;
  for (let d = from, i = 0; d <= to && i < 400; d = addDays(d, 1), i++) out.push({ date: d, value: values.get(d) || 0 });
  return out;
};

/** Show the path for full URLs (Search Console page exports), otherwise the raw value. */
const shortKey = (key: string) => {
  if (!/^https?:\/\//i.test(key)) return key;
  try {
    const u = new URL(key);
    return (u.pathname || '/') + u.search;
  } catch {
    return key;
  }
};

/* ---------- small building blocks ---------- */

const Pill: React.FC<{ children: React.ReactNode; className?: string; title?: string }> = ({ children, className = '', title }) => (
  <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 px-2 py-0.5 rounded-full text-[11px] font-bold border ${className}`}>
    {children}
  </span>
);

const DeltaPill: React.FC<{ pct: number | null; label?: string }> = ({ pct, label = 'vs previous period' }) => {
  if (pct === null) return <Pill className="bg-slate-50 border-slate-200 text-slate-500">No earlier data</Pill>;
  const up = pct >= 0;
  const flat = Math.abs(pct) < 0.05;
  return (
    <Pill
      title={label}
      className={flat ? 'bg-slate-50 border-slate-200 text-slate-600' : up ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'}
    >
      {!flat && (up ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />)}
      {signed(pct, 1, '%')}
    </Pill>
  );
};

const Kpi: React.FC<{ label: string; value: React.ReactNode; sub?: React.ReactNode; pill?: React.ReactNode }> = ({ label, value, sub, pill }) => (
  <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 min-w-0">
    <div className="text-[11px] uppercase font-bold text-slate-500 tracking-wider truncate">{label}</div>
    <div className="mt-1 flex items-center gap-2 flex-wrap">
      <span className="text-2xl font-extrabold text-slate-900 font-mono leading-none">{value}</span>
      {pill}
    </div>
    {sub && <div className="text-[12px] text-slate-500 mt-1.5 leading-snug">{sub}</div>}
  </div>
);

const Note: React.FC<{ tone?: 'error' | 'warn' | 'info'; children: React.ReactNode }> = ({ tone = 'info', children }) => {
  const cls =
    tone === 'error'
      ? 'bg-rose-50 border-rose-200 text-rose-900'
      : tone === 'warn'
        ? 'bg-amber-50 border-amber-200 text-amber-900'
        : 'bg-slate-50 border-slate-200 text-slate-600';
  const Icon = tone === 'info' ? Info : AlertCircle;
  return (
    <div className={`flex items-start gap-2 p-3 rounded-xl border text-xs leading-relaxed ${cls}`}>
      <Icon className="w-4 h-4 shrink-0 mt-px" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
};

const Section: React.FC<{
  icon: React.FC<{ className?: string }>;
  title: string;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
}> = ({ icon: Icon, title, subtitle, right, children }) => (
  <section className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
    <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3 min-w-0 flex-1 basis-64">
        <div className="p-2 rounded-xl bg-[#101ec5]/10 text-[#101ec5] shrink-0">
          <Icon className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900">{title}</h2>
          {subtitle && <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{subtitle}</p>}
        </div>
      </div>
      {right && <div className="flex items-center gap-2 flex-wrap">{right}</div>}
    </div>
    <div className="p-4 sm:p-5 space-y-4">{children}</div>
  </section>
);

const Capsules = <T extends string | number>({ options, value, onChange, label }: { options: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) => (
  <div role="tablist" aria-label={label} className="flex flex-wrap gap-2">
    {options.map(o => (
      <button
        key={String(o.id)}
        type="button"
        role="tab"
        aria-selected={value === o.id}
        onClick={() => onChange(o.id)}
        className={`rounded-full px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
          value === o.id ? 'bg-[#101ec5] text-white shadow-xs' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
        }`}
      >
        {o.label}
      </button>
    ))}
  </div>
);

/** Daily bar chart in plain SVG (no chart library). */
const MiniBars: React.FC<{ data: { date: string; value: number }[]; label: string; unit: string; color?: string }> = ({ data, label, unit, color = '#101ec5' }) => {
  if (!data.length) return null;
  const peak = Math.max(0, ...data.map(d => d.value));
  const max = Math.max(1, peak);
  const w = 100 / data.length;
  return (
    <figure className="w-full">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="w-full h-16 sm:h-20 block" role="img" aria-label={`${label}: daily ${unit}, peak ${fmt(peak)}`}>
        <line x1="0" y1="39.8" x2="100" y2="39.8" stroke="#e2e8f0" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {data.map((d, i) => {
          const h = d.value > 0 ? Math.max(1.2, (d.value / max) * 38) : 0;
          return (
            <rect key={d.date} x={i * w + w * 0.12} y={40 - h} width={Math.max(0.2, w * 0.76)} height={h} fill={color}>
              <title>{`${fmtDay(d.date)}: ${fmt(d.value)} ${unit}`}</title>
            </rect>
          );
        })}
      </svg>
      <figcaption className="flex justify-between gap-2 text-[11px] text-slate-400 font-mono mt-1">
        <span>{fmtDay(data[0].date)}</span>
        <span className="truncate">peak {fmt(peak)} {unit}/day</span>
        <span>{fmtDay(data[data.length - 1].date)}</span>
      </figcaption>
    </figure>
  );
};

/** One imported breakdown (pages, queries, countries, devices…) as a compact table with the share of clicks. */
const Breakdown: React.FC<{ data: GscAiImport }> = ({ data }) => {
  const [open, setOpen] = useState(false);
  const total = data.rows.reduce((a, r) => a + r.clicks, 0);
  const totalImpr = data.rows.reduce((a, r) => a + r.impressions, 0);
  const byClicks = total > 0;
  const shown = data.rows.slice(0, open ? 50 : 10);
  const all = data.totalRows || data.rows.length;
  return (
    <div className="min-w-0 space-y-2">
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="font-heading text-xs font-bold text-slate-900">{BREAKDOWN_TITLE[data.dimension]}</h3>
        <Pill className="bg-slate-50 border-slate-200 text-slate-600" title={data.fileName}>
          {fmt(all)} {all === 1 ? 'row' : 'rows'}
        </Pill>
      </div>
      <div className="overflow-x-auto -mx-4 sm:mx-0">
        <table className="w-full text-xs">
          <thead className="bg-slate-50 border-y border-slate-200">
            <tr>
              <th className={`${th} text-left`}>{KEY_HEADER[data.dimension]}</th>
              <th className={`${th} text-right`}>Clicks</th>
              <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
              <th className={`${th} text-right`}>CTR</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r, i) => {
              const share = byClicks ? (r.clicks / total) * 100 : totalImpr ? (r.impressions / totalImpr) * 100 : 0;
              return (
                <tr key={r.key + i} className="hover:bg-slate-50/60">
                  <td className={td}>
                    <div className={`truncate ${WIDE_DIMS.includes(data.dimension) ? 'max-w-[170px] sm:max-w-[520px]' : 'max-w-[170px] sm:max-w-[260px]'} font-medium text-slate-800`} title={r.key}>
                      {data.dimension === 'page' ? shortKey(r.key) : r.key}
                    </div>
                    <div className="mt-1 flex items-center gap-2" title={`${fmt(share, 1)}% of ${byClicks ? 'clicks' : 'impressions'}`}>
                      <span className="h-1 w-16 sm:w-24 rounded-full bg-slate-100 overflow-hidden shrink-0">
                        <span className="block h-full bg-[#101ec5]" style={{ width: `${Math.min(100, Math.max(share > 0 ? 2 : 0, share))}%` }} />
                      </span>
                      <span className="text-[11px] text-slate-500 font-mono whitespace-nowrap">
                        {fmt(share, 1)}%<span className="sm:hidden"> · {compact(r.impressions)} impr.</span>
                      </span>
                    </div>
                  </td>
                  <td className={`${td} text-right font-mono font-bold text-slate-900`}>{fmt(r.clicks)}</td>
                  <td className={`${td} text-right font-mono text-slate-700 hidden sm:table-cell`}>{fmt(r.impressions)}</td>
                  <td className={`${td} text-right font-mono text-slate-700`}>{r.impressions ? `${fmt(r.ctr, 2)}%` : 'n/a'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
        <span>
          {shown.length < all ? `Top ${fmt(shown.length)} of ${fmt(all)} by clicks.` : `All ${fmt(all)} ${all === 1 ? 'row' : 'rows'}.`} Bar: share of {byClicks ? 'clicks' : 'impressions'}
          {data.totalRows ? ` (of the top ${fmt(data.rows.length)} kept)` : ''}.
        </span>
        {data.rows.length > 10 && (
          <button type="button" onClick={() => setOpen(o => !o)} className="font-semibold text-[#101ec5] underline underline-offset-2 whitespace-nowrap">
            {open ? 'Show top 10' : `Show top ${fmt(Math.min(50, data.rows.length))}`}
          </button>
        )}
      </div>
    </div>
  );
};

const FILE_LABEL = (r: AiImportFileReport) =>
  r.dimension === 'filters' ? 'Filters' : r.dimension ? AI_DIMENSION_NAMES[r.dimension] : '';

/** What the last upload did with each file. */
const ImportSummary: React.FC<{ files: AiImportFileReport[]; kept: GscAiDimension[]; replacedAll: boolean; saved: boolean; onClose: () => void }> = ({
  files,
  kept,
  replacedAll,
  saved,
  onClose
}) => {
  const read = files.filter(f => f.ok);
  const skipped = files.filter(f => !f.ok);
  // When every file came from the same zip, name it once instead of on every line.
  const zips = Array.from(new Set(files.map(f => f.zip || '')));
  const oneZip = zips.length === 1 && zips[0] ? zips[0] : '';
  return (
    <div className={`rounded-xl border p-3 text-xs space-y-2 ${saved ? 'border-emerald-200 bg-emerald-50/60' : 'border-rose-200 bg-rose-50/60'}`}>
      <div className="flex items-start gap-2">
        {saved ? <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-px" /> : <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-px" />}
        <p className={`font-semibold min-w-0 flex-1 ${saved ? 'text-emerald-900' : 'text-rose-900'}`}>
          {saved
            ? `Imported ${read.length} ${read.length === 1 ? 'file' : 'files'}${skipped.length ? `, skipped ${skipped.length}` : ''}.`
            : 'Nothing was imported: no file had Generative AI report data.'}
          {oneZip && <span className="block font-normal text-[12px] text-slate-600 break-all">From {oneZip}</span>}
        </p>
        <button type="button" onClick={onClose} aria-label="Close the import summary" className="p-0.5 rounded-md text-slate-500 hover:bg-white/70 shrink-0">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <ul className="space-y-1.5 pl-6">
        {files.map((f, i) => (
          <li key={i} className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`font-mono break-all ${f.ok ? 'text-slate-800' : 'text-slate-500'}`}>{f.name}</span>
              {f.ok ? (
                <Pill className="bg-[#f5d708]/30 border-[#f5d708] text-slate-900">
                  {FILE_LABEL(f)} · {fmt(f.rows ?? 0)} {f.dimension === 'filters' ? (f.rows === 1 ? 'filter' : 'filters') : f.rows === 1 ? 'row' : 'rows'}
                </Pill>
              ) : (
                <Pill className="bg-white border-slate-300 text-slate-600">Skipped</Pill>
              )}
            </div>
            {((f.zip && !oneZip) || f.reason || f.note || f.totalRows) && (
              <div className="text-[12px] text-slate-500 leading-snug break-words">
                {[!oneZip && f.zip && `from ${f.zip}`, f.reason, f.note, f.totalRows && `top ${fmt(f.rows ?? 0)} of ${fmt(f.totalRows)} rows kept`].filter(Boolean).join(' · ')}
              </div>
            )}
          </li>
        ))}
      </ul>
      {saved && kept.length > 0 && (
        <p className="text-[12px] text-slate-600 pl-6">
          Kept from the earlier import because it covers the same dates: {kept.map(d => AI_DIMENSION_NAMES[d]).join(', ')}.
        </p>
      )}
      {saved && replacedAll && (
        <p className="text-[12px] text-slate-600 pl-6">The earlier import covered other dates (or its dates were unknown), so it was replaced completely.</p>
      )}
    </div>
  );
};

/* ---------- view ---------- */

export const AiVisibilityView: React.FC<AiVisibilityViewProps> = ({ website, onNavigateToConnections }) => {
  // Fetching from Google and importing the Search Console export both change the saved data.
  const canSync = can('sync');
  const canConnect = can('connections');
  const [rev, setRev] = useState(0);
  const [days, setDays] = useState(28);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState<{ ok: boolean; text: string; errors: string[] } | null>(null);
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const [importReport, setImportReport] = useState<{ files: AiImportFileReport[]; kept: GscAiDimension[]; replacedAll: boolean; saved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const [aiMetric, setAiMetric] = useState<'auto' | 'clicks' | 'impressions'>('auto');
  const fileRef = useRef<HTMLInputElement>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const extras = useMemo(() => storage.getSearchExtras(website.id), [website.id, rev]);
  const reload = () => setRev(r => r + 1);

  const ga = storage.getGaConnections()[website.id];
  const gsc = storage.getGscConnections()[website.id];
  const hasGa = !!ga?.propertyId && ga.status !== 'disconnected';
  const hasGsc = !!gsc?.siteUrl && gsc.status !== 'disconnected';
  const connected = hasGa || hasGsc;

  const hasSynced = !!(
    extras &&
    (extras.syncedAt || extras.aiReferrals || extras.searchTypes || extras.branded || extras.aiReferralsError || extras.searchTypesError || extras.brandedError)
  );

  // Analysis window: the selected number of days ending at the latest date with data, compared with the period before it.
  const win = useMemo(() => {
    const dates: string[] = [];
    (extras?.aiReferrals || []).forEach(r => dates.push(r.date));
    Object.values(extras?.searchTypes || {}).forEach(rows => ((rows || []) as SearchDaily[]).forEach(r => dates.push(r.date)));
    (extras?.branded?.branded || []).forEach(r => dates.push(r.date));
    (extras?.branded?.nonBranded || []).forEach(r => dates.push(r.date));
    // The import only sets the window when nothing is synced, so importing never shifts the GA4 / Search Console period.
    if (!dates.length && extras?.aiOverview?.dimension === 'date') extras.aiOverview.rows.forEach(r => /^\d{4}-\d{2}-\d{2}$/.test(r.key) && dates.push(r.key));
    let end = dates.length ? dataEndDate(dates) : extras?.endDate || dataEndDate([]);
    if (end > today()) end = today();
    const [from, to, pFrom, pTo] = rollingWindow(days, end);
    const earliest = dates.length ? dates.reduce((m, d) => (d < m ? d : m), dates[0]) : extras?.startDate || '';
    return { from, to, pFrom, pTo, prevPartial: !!earliest && earliest > pFrom };
  }, [extras, days]);

  const runSync = async () => {
    setSyncing(true);
    setSyncMsg(null);
    try {
      const r = await syncSearchExtras(website);
      setSyncMsg({ ok: r.ok, text: r.ok ? 'AI & search data updated.' : 'Some data could not be fetched.', errors: r.errors || [] });
    } catch (e: any) {
      setSyncMsg({ ok: false, text: e?.message || 'Could not fetch the data from Google.', errors: [] });
    } finally {
      setSyncing(false);
      reload();
    }
  };

  /** Import the Search Console zip and / or any of its CSV files (picked or dropped). */
  const importFiles = async (list: File[]) => {
    if (!list.length || importing) return;
    setImporting(true);
    setImportError('');
    setImportReport(null);
    try {
      const parsed = await readGscAiFiles(list);
      const merged = mergeAiImport(storage.getSearchExtras(website.id), parsed);
      if (!merged) {
        setImportReport({ files: parsed.files, kept: [], replacedAll: false, saved: false });
        if (parsed.filters) setImportError('Only the Filters file was found. Upload the whole zip, or the data files (Dates.csv, Pages.csv…) together with it.');
        return;
      }
      storage.saveSearchExtras(website.id, merged.patch);
      setImportReport({ files: parsed.files, kept: merged.kept, replacedAll: merged.replacedAll, saved: true });
      setAiMetric('auto');
      reload();
    } catch (err: any) {
      setImportError(err?.message || 'Could not read these files.');
    } finally {
      setImporting(false);
    }
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list: File[] = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    void importFiles(list);
  };

  // Drag and drop onto the AI Overviews card (only for users who may import).
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const dropHandlers = canSync
    ? {
        onDragEnter: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          dragDepth.current++;
          setDragging(true);
        },
        onDragOver: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          dragDepth.current = Math.max(0, dragDepth.current - 1);
          if (!dragDepth.current) setDragging(false);
        },
        onDrop: (e: React.DragEvent) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          void importFiles(e.dataTransfer.files ? Array.from(e.dataTransfer.files) : []);
        }
      }
    : {};

  const removeImport = () => {
    if (!window.confirm('Remove the imported AI Overviews & AI Mode data for this website?')) return;
    storage.saveSearchExtras(website.id, { aiOverview: undefined, aiOverviewDims: undefined, aiOverviewFilters: undefined });
    setImportReport(null);
    setImportError('');
    reload();
  };

  /* ----- 1. AI Overviews & AI Mode (imported) ----- */
  const ai = extras?.aiOverview;
  const aiView = useMemo(() => {
    if (!ai) return null;
    const isDate = ai.dimension === 'date';
    let cur = aiOverviewTotals(ai, win.from, win.to)!;
    let scope: 'period' | 'all' = isDate ? 'period' : 'all';
    if (isDate && cur.rows === 0) {
      cur = aiOverviewTotals(ai)!;
      scope = 'all';
    }
    const prev = isDate && scope === 'period' ? aiOverviewTotals(ai, win.pFrom, win.pTo) : null;
    const dateKeys = isDate ? ai.rows.map(r => r.key).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k)) : [];
    const importedRange = dateKeys.length ? fmtRange(dateKeys[0], dateKeys[dateKeys.length - 1]) : '';
    let trend: { date: string; clicks: number; impressions: number }[] = [];
    if (isDate) {
      const inScope = ai.rows.filter(r => /^\d{4}-\d{2}-\d{2}$/.test(r.key) && (scope === 'all' || (r.key >= win.from && r.key <= win.to)));
      if (inScope.length) {
        const c = new Map<string, number>(inScope.map(r => [r.key, r.clicks]));
        const im = new Map<string, number>(inScope.map(r => [r.key, r.impressions]));
        const a = scope === 'period' ? win.from : inScope[0].key;
        const b = scope === 'period' ? win.to : inScope[inScope.length - 1].key;
        trend = fillDays(a, b, c).map(d => ({ date: d.date, clicks: d.value, impressions: im.get(d.date) || 0 }));
      }
    }
    return { cur, prev: prev && prev.rows > 0 ? prev : null, scope, importedRange, trend };
  }, [ai, win]);
  const aiDims = useMemo(() => aiOverviewDimensions(extras), [extras]);
  const aiBreakdowns = AI_DIMENSION_ORDER.filter(d => d !== 'date' && aiDims[d]).map(d => aiDims[d]!);
  const aiFiles = AI_DIMENSION_ORDER.filter(d => aiDims[d]).map(d => aiDims[d]!);
  const aiRange = aiImportRange(aiDims, extras?.aiOverviewFilters);
  const aiRangeText = aiRange.from && aiRange.to ? `${fmtLongDay(aiRange.from)} to ${fmtLongDay(aiRange.to)}` : aiRange.label || '';
  const aiFilterItems = (extras?.aiOverviewFilters?.items || []).filter(f => f.name && f.value);
  const chartMetric: 'clicks' | 'impressions' = aiMetric !== 'auto' ? aiMetric : aiView && aiView.cur.clicks > 0 ? 'clicks' : 'impressions';

  /* ----- 2. AI assistants (GA4) ----- */
  const refCur = useMemo(() => aiReferralSummary(extras?.aiReferrals, win.from, win.to), [extras, win]);
  const refPrev = useMemo(() => aiReferralSummary(extras?.aiReferrals, win.pFrom, win.pTo), [extras, win]);
  const prevBySource = new Map<string, number>(refPrev.bySource.map(s => [s.label, s.sessions]));
  const refDaily = fillDays(win.from, win.to, new Map<string, number>(refCur.daily.map(d => [d.date, d.sessions])));

  /* ----- 3. Branded vs non-branded ----- */
  const br = extras?.branded;
  const bCur = sumDaily(br?.branded, win.from, win.to);
  const bPrev = sumDaily(br?.branded, win.pFrom, win.pTo);
  const nCur = sumDaily(br?.nonBranded, win.from, win.to);
  const nPrev = sumDaily(br?.nonBranded, win.pFrom, win.pTo);
  const brandBase = bCur.clicks + nCur.clicks > 0 ? 'clicks' : 'impressions';
  const brandTotal = brandBase === 'clicks' ? bCur.clicks + nCur.clicks : bCur.impressions + nCur.impressions;
  const brandShare = brandTotal ? ((brandBase === 'clicks' ? bCur.clicks : bCur.impressions) / brandTotal) * 100 : 0;

  /* ----- 4. Other Google surfaces ----- */
  const surfaceRows = (Object.keys(SEARCH_TYPE_LABELS) as ExtraSearchType[]).map(type => {
    const rows = extras?.searchTypes?.[type];
    return { type, label: SEARCH_TYPE_LABELS[type], cur: sumDaily(rows, win.from, win.to), prev: sumDaily(rows, win.pFrom, win.pTo) };
  });
  const surfacesShown = surfaceRows.filter(r => r.cur.clicks + r.cur.impressions + r.prev.clicks + r.prev.impressions > 0);
  const surfacesHidden = surfaceRows.filter(r => !surfacesShown.includes(r));

  const scUrl = hasGsc ? `https://search.google.com/search-console/performance/search-analytics?resource_id=${encodeURIComponent(gsc!.siteUrl)}` : 'https://search.google.com/search-console';

  const syncButton = (label: string, primary = false) => canSync && (
    <button
      type="button"
      onClick={runSync}
      disabled={syncing || !connected}
      title={connected ? undefined : 'Connect Google for this website first'}
      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition disabled:opacity-50 disabled:cursor-not-allowed ${
        primary ? 'bg-[#101ec5] hover:bg-[#0c179c] text-white shadow-xs' : 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-800'
      }`}
    >
      {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
      {syncing ? 'Fetching…' : label}
    </button>
  );

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header: period + sync status */}
      <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1 basis-64">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-slate-900">How {website.name} shows up in AI and beyond web search</h2>
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed">
              {fmtRange(win.from, win.to)} compared with {fmtRange(win.pFrom, win.pTo)}
              {win.prevPartial && hasSynced && <span className="text-amber-700"> · earlier period only partly synced</span>}
            </p>
          </div>
          {hasSynced && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[12px] text-slate-500 whitespace-nowrap">Last synced {timeAgo(extras?.syncedAt)}</span>
              {syncButton('Refresh')}
            </div>
          )}
        </div>
        <Capsules label="Period" options={PERIODS.map(p => ({ id: p.days, label: p.label }))} value={days} onChange={setDays} />
        {!connected && (
          <Note tone="warn">
            Google isn&rsquo;t connected for this website yet, so AI assistant visits and Search Console data can&rsquo;t be fetched.{' '}
            {canConnect && (
            <button type="button" onClick={onNavigateToConnections} className="font-bold underline underline-offset-2 hover:text-amber-950 inline-flex items-center gap-1">
              <Radio className="w-3.5 h-3.5" /> Open API Connection
            </button>
            )}
          </Note>
        )}
        {syncMsg && (
          <Note tone={syncMsg.ok ? 'info' : 'error'}>
            <span className="font-semibold inline-flex items-center gap-1">
              {syncMsg.ok && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
              {syncMsg.text}
            </span>
            {syncMsg.errors.length > 0 && (
              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                {syncMsg.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}
          </Note>
        )}
      </div>

      {/* Empty state */}
      {!hasSynced && (
        <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 sm:p-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#f5d708]/25 text-slate-900 flex items-center justify-center mx-auto">
            <Bot className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900">No AI & search visibility data yet</h2>
          <p className="text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
            Sitelift can fetch visits from AI assistants (ChatGPT, Gemini, Perplexity…) from GA4, plus Discover, Google News, Image and Video results and
            Google&rsquo;s branded / non-branded split from Search Console. AI Overviews & AI Mode are imported separately below.
          </p>
          <div className="flex justify-center gap-2 flex-wrap pt-1">
            {syncButton('Fetch AI & search data', true)}
            {!connected && canConnect && (
              <button
                type="button"
                onClick={onNavigateToConnections}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap bg-white border border-slate-300 hover:bg-slate-50 text-slate-800"
              >
                <Radio className="w-3.5 h-3.5" /> Connect Google
              </button>
            )}
          </div>
        </div>
      )}

      {/* 1. AI Overviews & AI Mode */}
      <div className="relative" {...dropHandlers}>
      <Section
        icon={Sparkles}
        title="AI Overviews & AI Mode"
        subtitle="Clicks and impressions from Google's AI features, from Search Console's Generative AI report. Google only shows this report in Search Console itself (not in its API), so it is imported from the export."
        right={
          ai && canSync ? (
            <>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" /> Upload new export
              </button>
              <button
                type="button"
                onClick={removeImport}
                disabled={importing}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" /> Remove
              </button>
            </>
          ) : undefined
        }
      >
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".zip,.csv,.tsv,application/zip,application/x-zip-compressed,text/csv"
          className="hidden"
          onChange={onFile}
          aria-label="Search Console Generative AI export: the zip or its CSV files"
        />
        {importing && (
          <div className="flex items-center gap-2 text-xs text-slate-600 font-semibold" role="status">
            <Loader2 className="w-4 h-4 animate-spin text-[#101ec5] shrink-0" /> Reading the files…
          </div>
        )}
        {importError && <Note tone="error">{importError}</Note>}
        {importReport && <ImportSummary {...importReport} onClose={() => setImportReport(null)} />}

        {(!ai || !aiView) && !canSync ? (
          <p className="text-xs text-slate-500">No AI Overviews & AI Mode data has been imported yet.</p>
        ) : !ai || !aiView ? (
          <div className="grid gap-4 md:grid-cols-[1fr_minmax(220px,280px)] md:items-stretch">
            <ol className="space-y-2 text-xs text-slate-700">
              {[
                <>
                  Open{' '}
                  <a href={scUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-[#101ec5] underline underline-offset-2 inline-flex items-center gap-0.5">
                    Search Console <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  for {website.domain}.
                </>,
                <>
                  Go to <strong>Performance &gt; Generative AI</strong> and pick the date range (for example the last 3 months).
                </>,
                <>
                  Click <strong>Export &gt; Download CSV</strong>.
                </>,
                <>
                  Upload the downloaded <strong>zip as it is</strong>, no need to unzip it. You can also upload several of its CSV files at once (Dates, Pages, Queries,
                  Countries, Devices and Filters).
                </>
              ].map((step, i) => (
                <li key={i} className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-[#101ec5] text-white text-[11px] font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                  <span className="pt-0.5 leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
            <div className="rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/60 p-4 flex flex-col items-center justify-center text-center gap-2">
              <FileArchive className="w-6 h-6 text-slate-400" />
              <p className="text-[12px] text-slate-500 leading-snug">Drop the zip or CSV files here</p>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={importing}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold whitespace-nowrap bg-black hover:bg-slate-800 text-white shadow-xs w-full disabled:opacity-50"
              >
                <Upload className="w-4 h-4" /> Choose files
              </button>
              <p className="text-[11px] text-slate-400">.zip or .csv, up to 25 MB</p>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-slate-500">
                {aiFiles.map(f => (
                  <Pill key={f.dimension} className="bg-[#f5d708]/30 border-[#f5d708] text-slate-900" title={`${AI_DIMENSION_NAMES[f.dimension]}: ${fmt(f.totalRows || f.rows.length)} rows`}>
                    {f.fileName}
                  </Pill>
                ))}
                {extras?.aiOverviewFilters && <Pill className="bg-white border-slate-300 text-slate-700">{extras.aiOverviewFilters.fileName}</Pill>}
              </div>
              <p className="text-[12px] text-slate-500 leading-relaxed">
                {aiRangeText ? `Covers ${aiRangeText}` : 'Date range n/a'} · imported {timeAgo(ai.importedAt)}
              </p>
              {aiFilterItems.length > 0 && (
                <div className="flex items-start gap-1.5 text-[12px] text-slate-600">
                  <Filter className="w-3.5 h-3.5 shrink-0 mt-px text-slate-400" />
                  <span className="min-w-0 break-words">
                    <span className="font-semibold">Filters in Search Console:</span>{' '}
                    {aiFilterItems.map((f, i) => (
                      <span key={i}>
                        {i > 0 && ' · '}
                        {f.name}: <span className="text-slate-900">{f.value}</span>
                      </span>
                    ))}
                  </span>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Kpi
                label={aiView.scope === 'period' ? `Clicks · ${PERIODS.find(p => p.days === days)?.label}` : 'Clicks · whole import'}
                value={fmt(aiView.cur.clicks)}
                pill={aiView.prev ? <DeltaPill pct={pctChange(aiView.cur.clicks, aiView.prev.clicks)} /> : undefined}
                sub={aiView.prev ? `${fmt(aiView.prev.clicks)} in the previous period` : undefined}
              />
              <Kpi
                label="Impressions"
                value={compact(aiView.cur.impressions)}
                pill={aiView.prev ? <DeltaPill pct={pctChange(aiView.cur.impressions, aiView.prev.impressions)} /> : undefined}
                sub={aiView.prev ? `${compact(aiView.prev.impressions)} in the previous period` : undefined}
              />
              <Kpi
                label="CTR"
                value={aiView.cur.ctr === null ? 'n/a' : `${fmt(aiView.cur.ctr, 2)}%`}
                sub={aiView.prev?.ctr !== null && aiView.prev?.ctr !== undefined ? `${fmt(aiView.prev.ctr, 2)}% in the previous period` : undefined}
              />
            </div>
            {ai.dimension === 'date' && aiView.scope === 'all' && (
              <Note tone="warn">The imported dates don&rsquo;t overlap the selected period, so the totals cover the whole import. Import a newer export to compare periods.</Note>
            )}
            {ai.dimension !== 'date' && (
              <Note>This import has no Dates file, so the totals cover the whole export and there is no daily trend. Upload the whole zip to get both.</Note>
            )}

            {ai.dimension === 'date' && aiView.trend.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] uppercase font-bold text-slate-500 tracking-wider">Daily trend</span>
                  <Capsules
                    label="Chart metric"
                    options={[
                      { id: 'clicks', label: 'Clicks' },
                      { id: 'impressions', label: 'Impressions' }
                    ]}
                    value={chartMetric}
                    onChange={v => setAiMetric(v)}
                  />
                </div>
                <MiniBars
                  label="AI Overviews & AI Mode"
                  unit={chartMetric}
                  data={aiView.trend.map(d => ({ date: d.date, value: chartMetric === 'clicks' ? d.clicks : d.impressions }))}
                  color={chartMetric === 'clicks' ? '#101ec5' : '#000000'}
                />
              </div>
            )}

            {aiBreakdowns.length > 0 && (
              <div className="space-y-3 pt-1">
                {aiBreakdowns.length > 0 && (
                  <p className="text-[12px] text-slate-500 leading-relaxed">
                    The tables below cover the whole export{aiRangeText ? ` (${aiRangeText})` : ''}, not the period selected above.
                  </p>
                )}
                <div className="grid gap-5 md:grid-cols-2">
                  {aiBreakdowns.map(d => (
                    <div key={d.dimension} className={WIDE_DIMS.includes(d.dimension) ? 'md:col-span-2 min-w-0' : 'min-w-0'}>
                      <Breakdown data={d} />
                    </div>
                  ))}
                </div>
              </div>
            )}
            {canSync && (
              <p className="text-[12px] text-slate-500 leading-relaxed">
                A new upload replaces the files it contains. Files you don&rsquo;t upload again are kept only when both uploads cover the same dates; otherwise the whole
                import is replaced.
              </p>
            )}
          </>
        )}
        <Note>
          These clicks and impressions are already included in your normal Search Console web totals; this report shows the part that came from AI Overviews and
          AI Mode. Clicks were added to the report in December 2026, so older exports may show impressions only.
        </Note>
      </Section>
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-10 rounded-2xl border-2 border-dashed border-[#101ec5] bg-[#101ec5]/5 backdrop-blur-[1px] flex items-start justify-center p-4 pt-20">
          <div className="sticky top-24 rounded-xl bg-white border border-[#101ec5]/30 shadow-sm px-4 py-3 text-xs font-bold text-[#101ec5] flex items-center gap-2 text-center">
            <Upload className="w-4 h-4 shrink-0" /> Drop the Search Console zip or CSV files to import them
          </div>
        </div>
      )}
      </div>

      {hasSynced && (
        <>
          {/* 2. AI assistants (GA4) */}
          <Section
            icon={Bot}
            title="Traffic from AI assistants"
            subtitle="GA4 sessions from GA4's “AI Assistant” channel plus known AI referrers (ChatGPT, Gemini, Perplexity, Copilot, Claude…)."
          >
            {extras?.aiReferralsError && <Note tone="error">GA4: {extras.aiReferralsError}</Note>}
            {!hasGa && !extras?.aiReferrals?.length && !extras?.aiReferralsError && (
              <Note tone="warn">
                No GA4 property is linked to this website.{' '}
                {canConnect && (
                <button type="button" onClick={onNavigateToConnections} className="font-bold underline underline-offset-2">
                  Link one in API Connection
                </button>
                )}
              </Note>
            )}
            {(extras?.aiReferrals || extras?.aiReferralsError) && (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  <Kpi label="Sessions" value={fmt(refCur.sessions)} sub={`${fmt(refPrev.sessions)} in the previous period`} />
                  <Kpi
                    label="Engaged sessions"
                    value={fmt(refCur.engagedSessions)}
                    sub={refCur.sessions ? `${fmt((refCur.engagedSessions / refCur.sessions) * 100, 1)}% engagement rate` : 'n/a'}
                  />
                  <Kpi
                    label="Key events"
                    value={fmt(refCur.keyEvents)}
                    sub={refCur.sessions ? `${fmt((refCur.keyEvents / refCur.sessions) * 100, 1)}% per session` : 'n/a'}
                  />
                  <Kpi
                    label="Change vs previous"
                    value={pctChange(refCur.sessions, refPrev.sessions) === null ? 'n/a' : signed(pctChange(refCur.sessions, refPrev.sessions) as number, 1, '%')}
                    sub={`${signed(refCur.sessions - refPrev.sessions)} sessions`}
                  />
                </div>

                {refCur.sessions === 0 ? (
                  <Note>No visits from AI assistants in this period.</Note>
                ) : (
                  <>
                    <div className="space-y-1">
                      <span className="text-[11px] uppercase font-bold text-slate-500 tracking-wider">Sessions per day</span>
                      <MiniBars label="Sessions from AI assistants" unit="sessions" data={refDaily} />
                    </div>

                    <div className="space-y-5">
                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-slate-900 mb-2">By assistant</h3>
                        <div className="overflow-x-auto -mx-4 sm:mx-0">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 border-y border-slate-200">
                              <tr>
                                <th className={`${th} text-left`}>Assistant</th>
                                <th className={`${th} text-right`}>Sessions</th>
                                <th className={`${th} text-right hidden sm:table-cell`}>Engaged</th>
                                <th className={`${th} text-right`}>Key events</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {refCur.bySource.map(s => (
                                <tr key={s.label} className="hover:bg-slate-50/60">
                                  <td className={td}>
                                    <div className="font-semibold text-slate-900 truncate max-w-[120px] sm:max-w-[220px]" title={s.source}>
                                      {s.label}
                                    </div>
                                    <div className="text-[11px] text-slate-500 font-mono">{fmt((s.sessions / refCur.sessions) * 100, 1)}% of AI visits</div>
                                  </td>
                                  <td className={td}>
                                    <ChangeCell cur={s.sessions} prev={prevBySource.get(s.label) || 0} />
                                  </td>
                                  <td className={`${td} hidden sm:table-cell`}>
                                    <StackCell main={fmt(s.engagedSessions)} sub={s.sessions ? `${fmt((s.engagedSessions / s.sessions) * 100, 0)}% rate` : undefined} />
                                  </td>
                                  <td className={td}>
                                    <StackCell main={fmt(s.keyEvents)} />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="min-w-0">
                        <h3 className="text-xs font-bold text-slate-900 mb-2">Top landing pages</h3>
                        <div className="overflow-x-auto -mx-4 sm:mx-0">
                          <table className="w-full text-xs">
                            <thead className="bg-slate-50 border-y border-slate-200">
                              <tr>
                                <th className={`${th} text-left`}>Page</th>
                                <th className={`${th} text-right`}>Sessions</th>
                                <th className={`${th} text-right hidden sm:table-cell`}>Key events</th>
                                <th className={`${th} text-left hidden md:table-cell`}>Top assistant</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {refCur.byPage.slice(0, 10).map(p => (
                                <tr key={p.path} className="hover:bg-slate-50/60">
                                  <td className={td}>
                                    <div className="font-mono text-slate-800 truncate max-w-[180px] sm:max-w-[260px]" title={p.path}>
                                      {p.path}
                                    </div>
                                    <div className="md:hidden text-[11px] text-slate-500 truncate max-w-[180px]">
                                      {p.topSource}
                                      <span className="sm:hidden"> · {fmt(p.keyEvents)} key events</span>
                                    </div>
                                  </td>
                                  <td className={`${td} text-right font-mono font-bold text-slate-900`}>{fmt(p.sessions)}</td>
                                  <td className={`${td} text-right font-mono text-slate-700 hidden sm:table-cell`}>{fmt(p.keyEvents)}</td>
                                  <td className={`${td} hidden md:table-cell`}>
                                    {p.topSource ? <Pill className="bg-slate-50 border-slate-200 text-slate-700">{p.topSource}</Pill> : 'n/a'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {refCur.byPage.length > 10 && <p className="text-[12px] text-slate-500 px-4 sm:px-0 pt-2">Top 10 of {fmt(refCur.byPage.length)} landing pages.</p>}
                        </div>
                      </div>
                    </div>
                  </>
                )}
              </>
            )}
          </Section>

          {/* 3. Branded vs non-branded */}
          <Section
            icon={Tag}
            title="Branded vs non-branded search"
            subtitle="Google's own classification of your Search Console queries (web search)."
          >
            {extras?.brandedError && <Note tone="error">Search Console: {extras.brandedError}</Note>}
            {!br ? (
              !extras?.brandedError && <Note>Not fetched yet. Use Refresh to load Google&rsquo;s branded split.</Note>
            ) : !br.eligible ? (
              <Note>
                Google hasn&rsquo;t classified this property&rsquo;s queries as branded or non-branded. Search Console only does this for eligible properties, with
                data from 21 February 2026. Sitelift&rsquo;s own split based on your brand terms ({(website.brandTerms || []).slice(0, 3).join(', ') || 'none set'}) is
                used elsewhere, for example in Keyword Tracking.
              </Note>
            ) : brandTotal === 0 && bPrev.impressions + nPrev.impressions === 0 ? (
              <Note>No branded or non-branded data in this period.</Note>
            ) : (
              <>
                <div className="space-y-2">
                  <div
                    className="h-3 rounded-full overflow-hidden flex bg-slate-100"
                    role="img"
                    aria-label={`Branded ${fmt(brandShare, 0)}% and non-branded ${fmt(100 - brandShare, 0)}% of ${brandBase}`}
                  >
                    <div className="bg-[#f5d708]" style={{ width: `${brandShare}%` }} />
                    <div className="bg-[#101ec5]" style={{ width: `${100 - brandShare}%` }} />
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-slate-600">
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#f5d708] shrink-0" /> Branded <strong className="text-slate-900">{fmt(brandShare, 1)}%</strong>
                    </span>
                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#101ec5] shrink-0" /> Non-branded <strong className="text-slate-900">{fmt(100 - brandShare, 1)}%</strong>
                    </span>
                    <span className="text-slate-400 whitespace-nowrap">share of {brandBase}</span>
                  </div>
                </div>
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-y border-slate-200">
                      <tr>
                        <th className={`${th} text-left`}>Queries</th>
                        <th className={`${th} text-right`}>Clicks</th>
                        <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
                        <th className={`${th} text-right`}>CTR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {[
                        { label: 'Branded', dot: 'bg-[#f5d708]', cur: bCur, prev: bPrev },
                        { label: 'Non-branded', dot: 'bg-[#101ec5]', cur: nCur, prev: nPrev }
                      ].map(r => (
                        <tr key={r.label}>
                          <td className={td}>
                            <div className="flex items-center gap-1.5 font-semibold text-slate-900 whitespace-nowrap">
                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${r.dot}`} />
                              {r.label}
                            </div>
                            <div className="sm:hidden text-[11px] text-slate-500 font-mono">{compact(r.cur.impressions)} impr.</div>
                          </td>
                          <td className={td}>
                            <ChangeCell cur={r.cur.clicks} prev={r.prev.clicks} />
                          </td>
                          <td className={`${td} hidden sm:table-cell`}>
                            <ChangeCell cur={r.cur.impressions} prev={r.prev.impressions} />
                          </td>
                          <td className={td}>
                            {r.cur.ctr === null ? (
                              <StackCell main="n/a" />
                            ) : r.prev.ctr === null ? (
                              <StackCell main={`${fmt(r.cur.ctr, 2)}%`} />
                            ) : (
                              <ChangeCell cur={r.cur.ctr} prev={r.prev.ctr} d={2} suffix="%" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Section>

          {/* 4. Other Google surfaces */}
          <Section
            icon={Newspaper}
            title="Other Google surfaces"
            subtitle="Search Console performance outside regular web search: Discover, Google News, the News tab, Image and Video search, and Lens & multimodal."
          >
            {extras?.searchTypesError && <Note tone="error">Search Console: {extras.searchTypesError}</Note>}
            {!extras?.searchTypes ? (
              !extras?.searchTypesError && <Note>Not fetched yet. Use Refresh to load these surfaces.</Note>
            ) : surfacesShown.length === 0 ? (
              <Note>
                <Search className="w-3.5 h-3.5 inline -mt-0.5 mr-1" />
                No clicks or impressions on Discover, News, Image, Video or Lens in this or the previous period.
              </Note>
            ) : (
              <>
                <div className="overflow-x-auto -mx-4 sm:mx-0">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 border-y border-slate-200">
                      <tr>
                        <th className={`${th} text-left`}>Surface</th>
                        <th className={`${th} text-right`}>Clicks</th>
                        <th className={`${th} text-right hidden sm:table-cell`}>Impressions</th>
                        <th className={`${th} text-right`}>CTR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {surfacesShown.map(r => (
                        <tr key={r.type} className="hover:bg-slate-50/60">
                          <td className={td}>
                            <div className="font-semibold text-slate-900 whitespace-nowrap">{r.label}</div>
                            <div className="sm:hidden text-[11px] text-slate-500 font-mono">{compact(r.cur.impressions)} impr.</div>
                          </td>
                          <td className={td}>
                            <ChangeCell cur={r.cur.clicks} prev={r.prev.clicks} />
                          </td>
                          <td className={`${td} hidden sm:table-cell`}>
                            <ChangeCell cur={r.cur.impressions} prev={r.prev.impressions} />
                          </td>
                          <td className={td}>
                            {r.cur.ctr === null ? (
                              <StackCell main="n/a" />
                            ) : r.prev.ctr === null ? (
                              <StackCell main={`${fmt(r.cur.ctr, 2)}%`} />
                            ) : (
                              <ChangeCell cur={r.cur.ctr} prev={r.prev.ctr} d={2} suffix="%" />
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {surfacesHidden.length > 0 && (
                  <p className="text-[12px] text-slate-500">
                    Hidden because they had no data in either period: {surfacesHidden.map(r => r.label).join(', ')}.
                  </p>
                )}
              </>
            )}
          </Section>
        </>
      )}
    </div>
  );
};

export default AiVisibilityView;
