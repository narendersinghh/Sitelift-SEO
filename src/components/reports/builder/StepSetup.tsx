import React from 'react';
import { ExternalLink, FastForward, History } from 'lucide-react';
import { Website } from '../../../types';
import { StoredCompanyProfile } from '../../../services/storage';
import { defaultReportTitle, googleConnectionStatus, isCurrentReport } from '../../../services/reportGenerator';
import { currentMonth, monthLabel, recentMonths } from '../../../utils/dates';
import { profileLabel } from '../CompanyProfileSettings';
import { shortDate } from '../reportStatus';
import { inputCls, labelCls } from '../brandingControls';
import { Callout, btn } from '../reportUi';
import { ReportDraft } from './useReportDraft';
import { BusinessCard } from './BusinessCard';
import { PresetPicker } from './PresetPicker';

/** Step 1: where the settings come from, a preset, month, company profile, the project's business profile and cover text. */
export const StepSetup: React.FC<{
  draft: ReportDraft;
  website: Website;
  profiles: StoredCompanyProfile[];
  onOpenReport: (id: string) => void;
  /** Go straight to Review & edit with everything as it is. */
  onSkipToReview: () => void;
}> = ({ draft, website, profiles, onOpenReport, onSkipToReview }) => {
  const { state, existing } = draft;
  const cfg = state.config;
  const isNew = state.mode === 'new';
  const partial = state.month === currentMonth();
  const google = googleConnectionStatus(website);
  const months = recentMonths(13);
  if (!months.includes(state.month)) months.push(state.month);
  const profile = draft.company;

  const basedOn = state.basedOn;

  return (
    <div className="space-y-5">
      {isNew && (
        <div className="rounded-2xl border border-slate-200 bg-white p-3 space-y-3" data-testid="setup-start">
          <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
            <History className="w-4 h-4 text-[#101ec5] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="min-w-0 flex-1 basis-56 text-xs text-slate-700" data-testid="based-on">
              {basedOn ? (
                <>
                  Sections, tone, design, branding and data choices are copied from the <span className="font-semibold text-slate-900">{monthLabel(basedOn.month)}</span> report.
                  Commentary and edits start empty.{' '}
                  <button type="button" onClick={draft.startFromDefaults} className="font-semibold text-blue-700 hover:underline">
                    Use the defaults instead
                  </button>
                </>
              ) : (
                <>Default settings. Your next report starts from this one's settings.</>
              )}
            </p>
            <button type="button" onClick={onSkipToReview} className={btn('secondary', 'sm')} data-testid="skip-to-review">
              <FastForward className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              Skip to review
            </button>
          </div>
          <PresetPicker draft={draft} compact />
        </div>
      )}
      <div className="space-y-2">
        <label htmlFor="rb-month" className={labelCls}>
          Report month
        </label>
        {isNew ? (
          <select id="rb-month" className={inputCls} value={state.month} onChange={e => draft.setMonth(e.target.value)}>
            {months.map(m => (
              <option key={m} value={m}>
                {monthLabel(m)}
                {m === currentMonth() ? ' (month to date)' : ''}
              </option>
            ))}
          </select>
        ) : (
          <p id="rb-month" className="text-sm font-semibold text-slate-900">
            {monthLabel(state.month)} <span className="text-xs font-normal text-slate-500">(create a new report for another month)</span>
          </p>
        )}
        {partial && (
          <Callout tone="warn" title="This month is not over yet">
            The report covers the month to date and compares it with the same days of last month. Create it again after the month ends for complete figures.
          </Callout>
        )}
        {isNew && existing && (
          <Callout
            tone="info"
            title={`A ${monthLabel(state.month)} report already exists`}
            actions={
              <button type="button" className={btn('secondary', 'sm')} onClick={() => onOpenReport(existing.id)}>
                <ExternalLink className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                Open it
              </button>
            }
          >
            <p>
              Generated {shortDate(existing.createdAt)}
              {isCurrentReport(existing) ? '' : ' in an old format'}. Open it to change it, or replace it with this one.
            </p>
            <label className="mt-2 flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={state.replaceExisting}
                onChange={e => draft.setReplaceExisting(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 accent-blue-600 shrink-0"
              />
              Replace it when I save
            </label>
            {!state.replaceExisting && <p className="mt-1 text-xs opacity-80">Otherwise this report is saved next to it.</p>}
          </Callout>
        )}
        {(!google.ga4Connected || !google.gscConnected) && (
          <Callout tone="warn" title="Google is not fully connected">
            {!google.ga4Connected && !google.gscConnected
              ? 'Traffic and search figures will show as n/a.'
              : !google.ga4Connected
                ? 'Sessions will show as n/a without Google Analytics 4.'
                : 'Clicks, impressions and queries will show as n/a without Search Console.'}{' '}
            <a href="#/connections" className="font-bold underline underline-offset-2">
              Connect Google
            </a>
          </Callout>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="rb-profile" className={labelCls}>
          Company profile
        </label>
        <select id="rb-profile" className={inputCls} value={profile?.id || ''} onChange={e => draft.patch({ companyProfileId: e.target.value })}>
          {profiles.map(p => (
            <option key={p.id} value={p.id}>
              {profileLabel(p)}
              {p.isDefault ? ' (default)' : ''}
            </option>
          ))}
        </select>
        <p className="text-xs text-slate-500">
          Name, logos, contact details and footer on the report.{' '}
          <a href={`#/settings?site=${encodeURIComponent(website.id)}&section=company`} className="font-semibold text-blue-700 hover:underline">
            Manage profiles
          </a>
        </p>
      </div>

      <BusinessCard draft={draft} website={website} />

      <div className="space-y-1.5">
        <label htmlFor="rb-title" className={labelCls}>
          Report title
        </label>
        <input id="rb-title" className={inputCls} value={state.title} onChange={e => draft.setTitle(e.target.value)} placeholder={defaultReportTitle(state.month)} maxLength={160} />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="rb-client" className={labelCls}>
            Client name
          </label>
          <input id="rb-client" className={inputCls} value={cfg.clientName || ''} onChange={e => draft.patch({ clientName: e.target.value })} placeholder={website.name} maxLength={160} />
        </div>
        <div className="min-w-0 space-y-1.5">
          <label htmlFor="rb-prepared" className={labelCls}>
            Prepared by
          </label>
          <input
            id="rb-prepared"
            className={inputCls}
            value={cfg.preparedBy || ''}
            onChange={e => draft.patch({ preparedBy: e.target.value })}
            placeholder={profile?.preparedBy || 'Name'}
            maxLength={160}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label htmlFor="rb-intro" className={labelCls}>
          Introduction
        </label>
        <textarea
          id="rb-intro"
          className={inputCls}
          rows={4}
          value={cfg.customIntro || ''}
          onChange={e => draft.patch({ customIntro: e.target.value })}
          placeholder="Leave empty for the standard introduction"
          maxLength={2000}
        />
      </div>
    </div>
  );
};
