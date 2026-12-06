import { useCallback, useEffect, useMemo, useState } from 'react';
import { CompanyProfile, MonthlyReport, ReportDesign, Website } from '../../types';
import { storage, StoredCompanyProfile } from '../../services/storage';
import { duplicateReport, generateReportSnapshot, isCurrentReport } from '../../services/reportGenerator';
import { monthLabel } from '../../utils/dates';
import { latestReportId, sortReports } from './reportStatus';
import { downloadReport, ReportDownload } from './reportExport';

/** A one-line message shown on the reports list after an action. */
export interface ReportNotice {
  tone: 'success' | 'error';
  text: string;
  /** Report to highlight in the list. */
  id?: string;
}

/** The website's saved reports and the list actions (download, duplicate, rebuild, delete). */
export function useMonthlyReports(website: Website) {
  const load = useCallback(() => sortReports(storage.getMonthlyReports(website.id)), [website.id]);
  const [reports, setReports] = useState<MonthlyReport[]>(load);
  const [profiles, setProfiles] = useState<StoredCompanyProfile[]>(() => storage.getCompanyProfiles());
  const [customDesigns, setCustomDesigns] = useState<ReportDesign[]>(() => storage.getReportDesigns());
  /** Id of an old-format report being rebuilt. */
  const [rebuilding, setRebuilding] = useState<string | null>(null);
  const [notice, setNotice] = useState<ReportNotice | null>(null);

  const reload = useCallback(() => {
    setReports(load());
    setProfiles(storage.getCompanyProfiles());
    setCustomDesigns(storage.getReportDesigns());
  }, [load]);
  /** Re-read the custom designs after one is added, renamed or deleted. */
  const reloadDesigns = useCallback(() => setCustomDesigns(storage.getReportDesigns()), []);

  useEffect(() => {
    reload();
    setNotice(null);
  }, [reload]);

  // Success messages fade after a while; errors stay until dismissed.
  useEffect(() => {
    if (!notice || notice.tone === 'error') return;
    const t = setTimeout(() => setNotice(null), 10000);
    return () => clearTimeout(t);
  }, [notice]);

  const latestId = useMemo(() => latestReportId(reports), [reports]);
  const find = useCallback((id: string) => reports.find(r => r.id === id) || null, [reports]);
  /** The company profile a report is prepared with (the default profile when it has none). */
  const companyFor = useCallback(
    (rep: MonthlyReport): StoredCompanyProfile => {
      const id = isCurrentReport(rep) ? rep.config.companyProfileId : undefined;
      return profiles.find(p => p.id === id) || profiles.find(p => p.isDefault) || profiles[0];
    },
    [profiles]
  );

  const duplicate = (rep: MonthlyReport) => {
    if (!isCurrentReport(rep)) return;
    const copy = duplicateReport(rep);
    reload();
    setNotice({ tone: 'success', text: `Copy of the ${monthLabel(rep.month)} report created.`, id: copy.id });
  };

  const remove = (rep: MonthlyReport) => {
    storage.deleteMonthlyReport(rep.id);
    reload();
    setNotice({ tone: 'success', text: `The ${monthLabel(rep.month)} report was deleted.` });
  };

  /** Rebuild an old-format report from the stored data (in place, same id). */
  const rebuild = async (rep: MonthlyReport) => {
    setRebuilding(rep.id);
    setNotice(null);
    try {
      await generateReportSnapshot(website, rep.month, undefined, { reportId: rep.id });
      reload();
      setNotice({ tone: 'success', text: `The ${monthLabel(rep.month)} report was rebuilt with the latest data.`, id: rep.id });
    } catch (err: unknown) {
      console.error('Failed to rebuild report:', err);
      setNotice({ tone: 'error', text: (err as Error)?.message || 'The report could not be rebuilt.' });
    } finally {
      setRebuilding(null);
    }
  };

  const download = (rep: MonthlyReport, d: ReportDownload, company?: CompanyProfile) => {
    if (isCurrentReport(rep)) downloadReport(d, rep, website, company || companyFor(rep), customDesigns);
  };

  return {
    reports,
    latestId,
    profiles,
    customDesigns,
    reloadDesigns,
    find,
    companyFor,
    reload,
    notice,
    setNotice,
    rebuilding,
    duplicate,
    remove,
    rebuild,
    download
  };
}

export type MonthlyReportsApi = ReturnType<typeof useMonthlyReports>;
