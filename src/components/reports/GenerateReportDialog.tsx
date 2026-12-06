import React, { useMemo, useState } from 'react';
import { ChevronDown, FileText, Loader2 } from 'lucide-react';
import { MonthlyReport, ReportConfig, ReportDesign, Website } from '../../types';
import { StoredCompanyProfile } from '../../services/storage';
import { DEFAULT_REPORT_DESIGN_ID, googleConnectionStatus, isCurrentReport, reportIdFor } from '../../services/reportGenerator';
import { currentMonth, monthLabel, recentMonths } from '../../utils/dates';
import { Modal } from '../ui/Modal';
import { BUILT_IN_DESIGNS, resolveBranding, resolveDesign } from './themes';
import { DesignPicker, inputCls, labelCls } from './brandingControls';
import { profileLabel } from './CompanyProfileSettings';
import { shortDate } from './reportStatus';
import { GenerateMode } from './useMonthlyReports';
import { rowChoices } from './customizeTypes';
import { Callout, btn } from './reportUi';

/**
 * Generate a month report. The defaults work with one click (last full month, default company profile, that
 * profile's default design); profile, design, rows per table and cover text are under "Options".
 * When the month already has a report, the user chooses to update it (keep notes and settings) or replace it.
 */
export const GenerateReportDialog: React.FC<{
  website: Website;
  reports: MonthlyReport[];
  profiles: StoredCompanyProfile[];
  customDesigns: ReportDesign[];
  initialMonth: string;
  generating: boolean;
  onGenerate: (month: string, cfg: Partial<ReportConfig>, mode: GenerateMode) => Promise<boolean>;
  onClose: () => void;
}> = ({ website, reports, profiles, customDesigns, initialMonth, generating, onGenerate, onClose }) => {
  const designs = useMemo(() => [...BUILT_IN_DESIGNS, ...customDesigns], [customDesigns]);
  const defaultProfile = profiles.find(p => p.isDefault) || profiles[0];
  const existingFor = (m: string) => reports.find(r => r.id === reportIdFor(m, website.id));
  const lastCurrent = reports.find(isCurrentReport);

  /** Profile and design preselected for a month: the existing report's choice, else the default profile's. */
  const defaultsFor = (m: string) => {
    const ex = existingFor(m);
    const cfg = ex && isCurrentReport(ex) ? ex.config : undefined;
    const profile = profiles.find(p => p.id === cfg?.companyProfileId) || defaultProfile;
    return { profileId: profile.id, designId: resolveDesign(cfg?.designId || profile.defaultDesignId || DEFAULT_REPORT_DESIGN_ID, customDesigns).id };
  };

  const [month, setMonth] = useState(initialMonth);
  const [mode, setMode] = useState<GenerateMode>('update');
  const [showOptions, setShowOptions] = useState(false);
  const [profileId, setProfileId] = useState(() => defaultsFor(initialMonth).profileId);
  const [designId, setDesignId] = useState(() => defaultsFor(initialMonth).designId);
  const [topLimit, setTopLimit] = useState(lastCurrent?.config.topLimit || 10);
  const [clientName, setClientName] = useState('');
  const [preparedBy, setPreparedBy] = useState('');
  const [customIntro, setCustomIntro] = useState('');

  const profile = profiles.find(p => p.id === profileId) || defaultProfile;
  const design = designs.find(d => d.id === designId) || resolveDesign(designId, customDesigns);
  const existing = existingFor(month);
  const google = googleConnectionStatus(website);
  const partial = month === currentMonth();

  const changeMonth = (m: string) => {
    setMonth(m);
    setMode('update');
    const d = defaultsFor(m);
    setProfileId(d.profileId);
    setDesignId(d.designId);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cfg: Partial<ReportConfig> = { topLimit, companyProfileId: profile.id, designId: design.id };
    if (clientName.trim()) cfg.clientName = clientName.trim();
    if (preparedBy.trim()) cfg.preparedBy = preparedBy.trim();
    if (customIntro.trim()) cfg.customIntro = customIntro.trim();
    if (await onGenerate(month, cfg, existing ? mode : 'update')) onClose();
  };

  const submitLabel = !existing || !isCurrentReport(existing) ? 'Generate report' : mode === 'replace' ? 'Replace report' : 'Update report';

  return (
    <Modal
      onClose={onClose}
      labelledBy="gen-title"
      layout="custom"
      className="bg-white border border-slate-200 rounded-2xl shadow-2xl max-w-xl"
      closeButtonClassName="top-3.5 right-3.5"
    >
      <form onSubmit={submit} className="flex flex-col min-h-0 flex-1">
        <div className="px-5 sm:px-6 pt-5 pb-3 pr-14 border-b border-slate-100">
          <h2 id="gen-title" className="text-base font-bold text-slate-900 flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            Generate a monthly report
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">For {website.domain}. You can change everything afterwards in Customize.</p>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4 space-y-4 text-xs">
          <div>
            <label htmlFor="gen-month" className={labelCls}>
              Month
            </label>
            <select id="gen-month" data-autofocus value={month} onChange={e => changeMonth(e.target.value)} className={inputCls}>
              {recentMonths(13).map(m => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                  {m === currentMonth() ? ' (month to date)' : ''}
                  {existingFor(m) ? ' (has a report)' : ''}
                </option>
              ))}
            </select>
          </div>

          {partial && (
            <Callout tone="info">{monthLabel(month)} is not over yet, so the report covers the month to date. Regenerate it after the month ends for complete figures.</Callout>
          )}

          {existing && isCurrentReport(existing) && (
            <fieldset className="p-3 rounded-2xl border border-amber-200 bg-amber-50 space-y-2">
              <legend className="sr-only">This month already has a report</legend>
              <p className="font-bold text-amber-950">
                {monthLabel(month)} already has a report (generated {shortDate(existing.createdAt)}).
              </p>
              {(
                [
                  { v: 'update', t: 'Update it with the latest data', d: 'Keeps its notes, sections, exclusions and design.' },
                  { v: 'replace', t: 'Replace it with a fresh report', d: 'Starts over: notes and customizations are removed.' }
                ] as const
              ).map(o => (
                <label
                  key={o.v}
                  className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer bg-white ${mode === o.v ? 'border-blue-600 ring-1 ring-blue-600' : 'border-slate-200'}`}
                >
                  <input type="radio" name="gen-mode" value={o.v} checked={mode === o.v} onChange={() => setMode(o.v)} className="mt-0.5 accent-blue-600" />
                  <span>
                    <span className="block font-bold text-slate-900">{o.t}</span>
                    <span className="block text-[11px] text-slate-600">{o.d}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
          {existing && !isCurrentReport(existing) && (
            <Callout tone="warn">{monthLabel(month)} has a report in an old format. Generating rebuilds it in the current format.</Callout>
          )}

          {(!google.ga4Connected || !google.gscConnected) && (
            <Callout tone="warn">
              {!google.ga4Connected && !google.gscConnected ? 'Google Analytics and Search Console are' : !google.ga4Connected ? 'Google Analytics 4 is' : 'Search Console is'} not
              connected for this website, so those figures will show as n/a.{' '}
              <a href="#/connections" className="font-bold underline underline-offset-2">
                Connect Google
              </a>
            </Callout>
          )}

          <div className="rounded-2xl border border-slate-200">
            <button
              type="button"
              onClick={() => setShowOptions(v => !v)}
              aria-expanded={showOptions}
              aria-controls="gen-options"
              className="w-full flex items-center gap-3 p-3 text-left rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-bold text-slate-900">Options</span>
                <span className="block text-[11px] text-slate-500 truncate">
                  {profileLabel(profile)}
                  {profile.isDefault ? ' (default profile)' : ''} · {design.name} design · {topLimit} rows per table
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${showOptions ? 'rotate-180' : ''}`} aria-hidden="true" />
            </button>
            {showOptions && (
              <div id="gen-options" className="px-3 pb-3 space-y-4 border-t border-slate-100 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="gen-profile" className={labelCls}>
                      Company profile
                    </label>
                    <select
                      id="gen-profile"
                      value={profile.id}
                      onChange={e => {
                        const p = profiles.find(x => x.id === e.target.value) || defaultProfile;
                        setProfileId(p.id);
                        setDesignId(resolveDesign(p.defaultDesignId || DEFAULT_REPORT_DESIGN_ID, customDesigns).id);
                      }}
                      className={inputCls}
                    >
                      {profiles.map(p => (
                        <option key={p.id} value={p.id}>
                          {profileLabel(p)}
                          {p.isDefault ? ' (default)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="gen-rows" className={labelCls}>
                      Rows per table
                    </label>
                    <select id="gen-rows" value={topLimit} onChange={e => setTopLimit(Number(e.target.value))} className={inputCls}>
                      {rowChoices(topLimit).map(n => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <div className={labelCls}>Design</div>
                  <DesignPicker name="Report design" designs={designs} value={design.id} onChange={setDesignId} brandingFor={d => resolveBranding(d, profile)} />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="gen-client" className={labelCls}>
                      Client name
                    </label>
                    <input id="gen-client" value={clientName} onChange={e => setClientName(e.target.value)} placeholder={website.name} className={inputCls} maxLength={160} />
                  </div>
                  <div>
                    <label htmlFor="gen-prepared" className={labelCls}>
                      Prepared by
                    </label>
                    <input
                      id="gen-prepared"
                      value={preparedBy}
                      onChange={e => setPreparedBy(e.target.value)}
                      placeholder={profile.preparedBy || 'From the company profile'}
                      className={inputCls}
                      maxLength={160}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="gen-intro" className={labelCls}>
                    Introduction
                  </label>
                  <textarea
                    id="gen-intro"
                    value={customIntro}
                    onChange={e => setCustomIntro(e.target.value)}
                    rows={3}
                    placeholder="Leave empty for the standard introduction"
                    className={inputCls}
                    maxLength={2000}
                  />
                </div>
                <p className="text-[11px] text-slate-500">
                  Logos, contact details and the footer come from the company profile.{' '}
                  <a href={`#/settings?site=${encodeURIComponent(website.id)}&section=company`} className="font-semibold text-blue-700 hover:underline">
                    Manage profiles
                  </a>
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 sm:px-6 py-3 border-t border-slate-100 bg-slate-50/60">
          <button type="button" onClick={onClose} className={btn('secondary')}>
            Cancel
          </button>
          <button type="submit" disabled={generating} className={btn(mode === 'replace' && existing ? 'danger' : 'primary')}>
            {generating && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            {generating ? 'Generating…' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
};
