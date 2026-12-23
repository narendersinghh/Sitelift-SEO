import React, { useEffect, useState } from 'react';
import { CalendarClock, Check, Loader2, Settings2 } from 'lucide-react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import Modal from '../ui/Modal';
import { ExtractRules, HiddenRules } from './RuleSettings';
import type { AuditSettings, AuditStatus } from '../../types/audit';
import { Note, Section, btnGhost, btnPrimary, fmtDate, inputCls, selectCls } from './ui';

const Field: React.FC<{ label: string; hint?: React.ReactNode; htmlFor: string; children: React.ReactNode }> = ({ label, hint, htmlFor, children }) => (
  <div className="space-y-1 min-w-0">
    <label htmlFor={htmlFor} className="block text-xs font-semibold text-slate-800">
      {label}
    </label>
    {children}
    {hint && <p className="text-[12px] text-slate-500 leading-relaxed">{hint}</p>}
  </div>
);

type Form = Omit<AuditSettings, 'include' | 'exclude'> & { include: string; exclude: string };
const toForm = (s: AuditSettings): Form => ({ ...s, include: s.include.join('\n'), exclude: s.exclude.join('\n') });

/** Audit settings of one website, in a pop-up. Asks before unsaved changes are thrown away. */
export const SettingsDialog: React.FC<{ siteId: string; name: string; status: AuditStatus; onClose: () => void; onSaved: (s: AuditSettings) => void; onStatus: (s: AuditStatus) => void }> = ({ siteId, name, status, onClose, onSaved, onStatus }) => {
  const [f, setF] = useState<Form>(() => toForm(status.settings));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const close = () => (dirty ? setLeaving(true) : onClose());
  const [error, setError] = useState<string | null>(null);
  const ro = !status.canRun;
  const external = !!status.external;

  useEffect(() => {
    setF(toForm(status.settings));
    // only when the website changes; keep unsaved edits while a run updates the status
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF(x => ({ ...x, [k]: v }));
    setSaved(false);
    setDirty(true);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const { hidden: _h, ...rest } = f; // hidden issues are saved on their own
      const r = await auditApi.saveSettings(siteId, {
        ...rest,
        include: f.include.split('\n').map(x => x.trim()).filter(Boolean),
        exclude: f.exclude.split('\n').map(x => x.trim()).filter(Boolean)
      });
      setF(toForm(r.settings));
      onSaved(r.settings);
      setSaved(true);
      setDirty(false);
      setLeaving(false);
    } catch (err) {
      setError(errorMessage(err, 'Could not save the settings.'));
    } finally {
      setSaving(false);
    }
  };

  const num = (k: keyof Form, min: number, max: number, step = 1) => ({
    id: 'audit-' + k,
    type: 'number',
    min,
    max,
    step,
    value: String(f[k] as number),
    disabled: ro,
    className: inputCls,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, (e.target.value === '' ? 0 : Number(e.target.value)) as never)
  });

  return (
    <Modal onClose={close} labelledBy="audit-settings-title" layout="custom" className="bg-slate-50 border border-slate-200 rounded-2xl shadow-2xl max-w-4xl">
      <form onSubmit={save} className="flex flex-col min-h-0">
        <div className="px-5 sm:px-6 py-4 pr-14 bg-white border-b border-slate-200">
          <h2 id="audit-settings-title" className="font-heading text-lg font-bold text-slate-900">
            Audit settings
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 break-words">For {name}. They apply to the next audit.</p>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5">
      {ro && <Note>Your access level can view these settings but not change them.</Note>}
      {status.run?.status === 'running' && <Note>Changes apply to the next audit. The running audit keeps the settings it started with.</Note>}
      {external && <Note>Audits of other websites run only when you start them (no schedule) and Google indexing checks are not available for them.</Note>}

      <Section icon={Settings2} title="Crawl" subtitle="What the crawler visits and how fast.">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field label="Maximum pages" htmlFor="audit-maxPages" hint="1 to 10,000 URLs per audit, including redirects and errors. Larger sites take several scheduler runs.">
            <input {...num('maxPages', 1, 10000)} />
          </Field>
          <Field label="Maximum click depth" htmlFor="audit-maxDepth" hint="How many clicks from the homepage to follow (1 to 20).">
            <input {...num('maxDepth', 1, 20)} />
          </Field>
          <Field label="Parallel requests" htmlFor="audit-concurrency" hint={external ? '1 or 2 for other websites, to stay polite.' : '1 to 4. Use 1 or 2 for small or slow servers.'}>
            <input {...num('concurrency', 1, external ? 2 : 4)} />
          </Field>
          <Field label="Delay between requests (seconds)" htmlFor="audit-crawlDelay" hint="0 to 30. A Crawl-delay in robots.txt is honoured when it is longer.">
            <input {...num('crawlDelay', 0, 30, 0.1)} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-2 space-y-1">
            <label className="flex items-start gap-2 text-xs text-slate-800">
              <input type="checkbox" className="mt-0.5 accent-[#101ec5]" checked={external || f.respectRobots} disabled={ro || external} onChange={e => set('respectRobots', e.target.checked)} />
              <span>
                <span className="font-semibold">Respect robots.txt</span>
                <span className="block text-[12px] text-slate-500 mt-0.5">
                  {external
                    ? 'Always on when auditing another website: the crawler only visits pages the site allows. The user agent is "SiteliftSEO".'
                    : 'Recommended. When off, the crawler also visits pages your robots.txt blocks, which helps find pages that are blocked and noindexed at the same time (Google cannot see that noindex). The user agent is "SiteliftSEO".'}
                </span>
              </span>
            </label>
            {!external && !f.respectRobots && <Note tone="warn">The crawler will ignore robots.txt rules for its own requests. Only do this on your own website.</Note>}
          </div>
        </div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Only crawl URLs matching" htmlFor="audit-include" hint={'One pattern per line. "*" matches anything; a pattern starting with "/" must match from the start of the path. Leave empty to crawl everything. The homepage is always checked.'}>
            <textarea id="audit-include" rows={4} className={inputCls + ' font-mono'} value={f.include} disabled={ro} onChange={e => set('include', e.target.value)} placeholder={'/blog/\n/products/*'} />
          </Field>
          <Field label="Skip URLs matching" htmlFor="audit-exclude" hint="Same syntax, up to 50 patterns. Example: ?sort= or /tag/">
            <textarea id="audit-exclude" rows={4} className={inputCls + ' font-mono'} value={f.exclude} disabled={ro} onChange={e => set('exclude', e.target.value)} placeholder={'?sort=\n/tag/\n/wp-admin/'} />
          </Field>
        </div>
      </Section>

      <Section icon={CalendarClock} title={external ? 'Speed and extra checks' : 'Speed, indexing and schedule'}>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <Field
            label="PageSpeed sample (pages)"
            htmlFor="audit-psiLimit"
            hint={
              status.hasApiKey ? '0 to 30. The homepage plus the most linked page of each URL template, tested on mobile and desktop. 0 turns speed tests off.' : 'Needs a Google API key (Settings > Google & Search APIs). Until then speed tests are skipped.'
            }
          >
            <input {...num('psiLimit', 0, 30)} />
          </Field>
          <Field label="Links to other websites to check" htmlFor="audit-extLimit" hint="0 to 1,000. Finds dead links to other websites; the ones on most pages are checked first. 0 turns the check off.">
            <input {...num('extLimit', 0, 1000)} />
          </Field>
          {!external && (
          <Field
            label="URL Inspection sample (pages)"
            htmlFor="audit-inspectLimit"
            hint={
              status.gsc.connected
                ? `0 to 2,000. Google allows 2,000 inspections per property per day, shared by all audits. Property: ${status.gsc.property}.`
                : 'Needs Search Console connected for this project. Until then indexing checks are skipped.'
            }
          >
            <input {...num('inspectLimit', 0, 2000)} />
          </Field>
          )}
          {!external && (
          <Field
            label="Schedule"
            htmlFor="audit-schedule"
            hint={
              f.schedule === 'off'
                ? 'Audits run only when started here.'
                : `The hourly scheduler starts an audit ${f.schedule === 'weekly' ? 'every 7 days' : 'every month'} and continues it until it is done.${status.nextDue && status.settings.schedule === f.schedule ? ` Next: ${fmtDate(status.nextDue)}.` : ''}`
            }
          >
            <select id="audit-schedule" className={selectCls + ' w-full'} value={f.schedule} disabled={ro} onChange={e => set('schedule', e.target.value as Form['schedule'])}>
              <option value="off">Off</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
          </Field>
          )}
          <div className="space-y-1 min-w-0">
            <label className="flex items-start gap-2 text-xs text-slate-800">
              <input type="checkbox" className="mt-0.5 accent-[#101ec5]" checked={f.lostUrls !== false} disabled={ro} onChange={e => set('lostUrls', e.target.checked)} />
              <span>
                <span className="font-semibold">Check lost URLs</span>
                <span className="block text-[12px] text-slate-500 mt-0.5">
                  Reads up to 500 archived URLs of the site from the Wayback Machine and checks up to 200 that the crawl did not find, to list pages that now return 404 and need a redirect.
                </span>
              </span>
            </label>
          </div>
        </div>
      </Section>

      <ExtractRules siteId={siteId} rules={f.extract || []} readOnly={ro} onChange={r => set('extract', r)} />

      <HiddenRules siteId={siteId} rules={status.settings.hidden || []} readOnly={ro} onStatus={onStatus} />
        </div>
        <div className="px-5 sm:px-6 py-3.5 bg-white border-t border-slate-200 space-y-3">
          {error && <Note tone="error">{error}</Note>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            {leaving && dirty ? <span className="mr-auto text-xs font-semibold text-amber-800" role="alert">Your changes are not saved.</span> : saved && <span className="mr-auto text-xs font-semibold text-emerald-700" role="status">Settings saved</span>}
            <button type="button" className={btnGhost} onClick={leaving ? onClose : close}>
              {leaving && dirty ? 'Close without saving' : dirty ? 'Cancel' : 'Close'}
            </button>
            {!ro && (
              <button type="submit" className={btnPrimary} disabled={saving || !dirty}>
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />} Save settings
              </button>
            )}
          </div>
        </div>
      </form>
    </Modal>
  );
};
