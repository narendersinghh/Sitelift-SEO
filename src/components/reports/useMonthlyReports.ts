import { useCallback, useEffect, useMemo, useState } from 'react';
import { MonthlyReport, ReportConfig, Website } from '../../types';
import { storage, StoredCompanyProfile } from '../../services/storage';
import { duplicateReport, generateReportSnapshot, isCurrentReport, reportIdFor } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { latestReportId, sortReports } from './reportStatus';
import { downloadReport, ReportDownload } from './reportExport';

/** 'update' keeps an existing month report's notes and settings; 'replace' starts it afresh. */
export type GenerateMode = 'update' | 'replace';

export interface ReportBusy {
  /** Report id being built. */
  id: string;
  action: 'generate' | 'regenerate';
}

/** Report list, the selected report and every action on reports for one website. */
export function useMonthlyReports(website: Website) {
  const load = useCallback(() => sortReports(storage.getMonthlyReports(website.id)), [website.id]);
  const [reports, setReports] = useState<MonthlyReport[]>(load);
  const [activeId, setActiveId] = useState<string | null>(() => reports[0]?.id ?? null);
  const [profiles, setProfiles] = useState<StoredCompanyProfile[]>(() => storage.getCompanyProfiles());
  const customDesigns = useMemo(() => storage.getReportDesigns(), []);
  const [busy, setBusy] = useState<ReportBusy | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  /** Re-read the list; select `preferId` (or keep the current selection) when it still exists, else the newest report. */
  const reload = useCallback(
    (preferId?: string | null) => {
      const list = load();
      setReports(list);
      setActiveId(cur => {
        const want = preferId !== undefined ? preferId : cur;
        return want && list.some(r => r.id === want) ? want : (list[0]?.id ?? null);
      });
    },
    [load]
  );

  // Success messages fade after a while; errors stay until dismissed.
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 10000);
    return () => clearTimeout(t);
  }, [notice]);

  const refreshProfiles = useCallback(() => setProfiles(storage.getCompanyProfiles()), []);

  useEffect(() => {
    reload(null);
    refreshProfiles();
    setError('');
    setNotice('');
  }, [reload, refreshProfiles]);

  const active = reports.find(r => r.id === activeId) || null;
  /** The selected report when it can be shown (current format). */
  const report = active && isCurrentReport(active) ? active : null;
  const latestId = useMemo(() => latestReportId(reports), [reports]);
  const profileId = report?.config.companyProfileId;
  // Same object while the profile is unchanged, so the viewer does not rebuild the report on every keystroke.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const company = useMemo(() => storage.getCompanyProfile(profileId), [profileId, profiles]);

  const build = async (month: string, cfg: Partial<ReportConfig> | undefined, opts: { reportId?: string; fresh?: boolean }, action: ReportBusy['action']) => {
    setError('');
    setNotice('');
    setBusy({ id: opts.reportId || reportIdFor(month, website.id), action });
    try {
      const rep = await generateReportSnapshot(website, month, cfg, opts);
      reload(rep.id);
      return rep;
    } catch (err: unknown) {
      console.error('Failed to generate report:', err);
      setError((err as Error)?.message || 'The report could not be generated.');
      return null;
    } finally {
      setBusy(null);
    }
  };

  /** Generate the month report (new, updated in place, or replaced). */
  const generate = async (month: string, cfg?: Partial<ReportConfig>, mode: GenerateMode = 'update') => {
    const rep = await build(month, cfg, mode === 'replace' ? { fresh: true } : {}, 'generate');
    if (rep) setNotice(`The ${monthLabel(month)} report is ready. Review it, then customize or download it.`);
    return rep;
  };

  /** Rebuild a report from the latest stored data, keeping its notes and settings. */
  const regenerate = async (rep: MonthlyReport) => {
    const next = await build(rep.month, undefined, { reportId: rep.id }, 'regenerate');
    if (next) setNotice(`The ${monthLabel(rep.month)} report now uses the latest data. Notes and settings were kept.`);
    return next;
  };

  const duplicate = (rep: MonthlyReport) => {
    if (!isCurrentReport(rep)) return;
    const copy = duplicateReport(rep);
    reload(copy.id);
    setNotice(`Copy of the ${monthLabel(rep.month)} report created.`);
  };

  const remove = (rep: MonthlyReport) => {
    storage.deleteMonthlyReport(rep.id);
    reload(activeId === rep.id ? null : activeId);
    setNotice(`The ${monthLabel(rep.month)} report was deleted.`);
  };

  /** Save a change to the selected report's config (notes, sections, order, design, branding, exclusions, PDF) or title. */
  const update = (patch: Partial<ReportConfig>, title?: string) => {
    if (!report) return;
    const next: MonthlyReport = {
      ...report,
      title: title !== undefined ? title : report.title,
      config: { ...report.config, ...patch, notes: { ...report.config.notes, ...(patch.notes || {}) } }
    };
    storage.saveMonthlyReport(next);
    setReports(list => list.map(r => (r.id === next.id ? next : r)));
  };

  const download = (d: ReportDownload) => {
    if (report) downloadReport(d, report, website, company, customDesigns);
  };

  return {
    reports,
    active,
    report,
    latestId,
    company,
    profiles,
    refreshProfiles,
    customDesigns,
    busy,
    error,
    clearError: () => setError(''),
    notice,
    clearNotice: () => setNotice(''),
    select: setActiveId,
    generate,
    regenerate,
    duplicate,
    remove,
    update,
    download
  };
}
