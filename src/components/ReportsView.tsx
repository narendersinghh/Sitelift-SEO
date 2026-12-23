import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MonthlyReport, Website } from '../types';
import { isCurrentReport } from '../services/reportGenerator';
import { monthLabel } from '../utils/dates';
import { useMonthlyReports } from './reports/useMonthlyReports';
import { ReportsRoute, useReportsRoute } from './reports/useReportsRoute';
import { ReportListPage } from './reports/ReportListPage';
import { ReportViewPage } from './reports/ReportViewPage';
import { ReportBuilder } from './reports/builder/ReportBuilder';
import { DraftInit, DraftState, clearStashedDraft, stashedDraft, stashedDraftSavedAt, stashedDrafts } from './reports/builder/useReportDraft';
import { LeaveDialog } from './reports/LeaveDialog';
import { ConfirmDialog } from './reports/reportUi';
import { can } from '../services/permissions';

interface ReportsViewProps {
  website: Website;
}

const inBuilder = (r: ReportsRoute) => r.view === 'new' || r.view === 'edit';
const siteInHash = () => new URLSearchParams(window.location.hash.split('?')[1] || '').get('site');

/**
 * Monthly reports: the list (`#/reports`), a read-only viewer (`#/reports/view/<id>`) and the report builder
 * (`#/reports/new`, `#/reports/edit/<id>`). Leaving the builder with unsaved changes asks first.
 */
export const ReportsView: React.FC<ReportsViewProps> = ({ website }) => {
  const api = useMonthlyReports(website);
  // Viewers see the list, open reports and download them; creating and changing reports needs 'reports'.
  const canEdit = can('reports');
  const canSettings = can('settings');
  const dirtyRef = useRef(false);
  const flushRef = useRef<(() => string) | null>(null);
  /** Draft restored when the builder opened (worked out once per builder instance). */
  const restoreRef = useRef<{ key: string; state: DraftState | null; at: string | null } | null>(null);
  /** Draft thrown away on purpose (its report id, or 'new'). */
  const discardRef = useRef('');
  const [pending, setPending] = useState<ReportsRoute | null>(null);
  /** Draft to resume in the builder (from the "unsaved report" notice). */
  const [resumeFor, setResumeFor] = useState<{ siteId: string; init: DraftInit } | null>(null);
  const resume = resumeFor?.siteId === website.id ? resumeFor.init : null;
  const setResume = (init: DraftInit | null) => setResumeFor(init && { siteId: website.id, init });
  /** Asked for a new report while an unsaved new one is kept on this device. */
  const [replaceNew, setReplaceNew] = useState<{ quick: boolean } | null>(null);
  const [nonce, setNonce] = useState(0);

  const guard = useCallback(
    (next: ReportsRoute) => {
      if (!dirtyRef.current || inBuilder(next) || (siteInHash() && siteInHash() !== website.id)) return true;
      setPending(next);
      return false;
    },
    [website.id]
  );
  const { route, go } = useReportsRoute(guard);

  // A draft discarded on purpose is not kept (the builder keeps unsaved drafts when it closes).
  useEffect(() => {
    if (!inBuilder(route)) dirtyRef.current = false;
    if (discardRef.current) clearStashedDraft(website.id, discardRef.current);
    discardRef.current = '';
  }, [route, nonce]);

  // Another website: back to its list.
  const siteRef = useRef(website.id);
  useEffect(() => {
    if (siteRef.current === website.id) return;
    siteRef.current = website.id;
    setResume(null);
    go({ view: 'list' }, true);
  }, [website.id, go]);

  const toList = () => go({ view: 'list' });
  const view = (rep: MonthlyReport) => go({ view: 'view', id: rep.id });
  const edit = (rep: MonthlyReport) => {
    setResume(null);
    setNonce(n => n + 1);
    go({ view: 'edit', id: rep.id });
  };
  /** Quick create: a complete report with the last report's settings, opened on Review & edit. */
  const startNew = (quick: boolean) => {
    setReplaceNew(null);
    setResume(quick ? { mode: 'new', quick: true } : null);
    setNonce(n => n + 1);
    clearStashedDraft(website.id, 'new');
    go({ view: 'new' });
  };
  const askNew = (quick: boolean) => (stashedDraft(website.id, 'new') ? setReplaceNew({ quick }) : startNew(quick));

  const unsavedDrafts = (route.view === 'list' ? stashedDrafts(website.id) : []).map(({ id, state, savedAt }) => ({
    id,
    label: id === 'new' ? `A new ${monthLabel(state.month)} report` : `Your changes to the ${monthLabel(state.month)} report`,
    savedAt,
    onResume: () => {
      // The kept copy stays until the builder saves or discards it (closing the tab right away must not lose it).
      setResume({ mode: 'restore', state });
      setNonce(n => n + 1);
      go(id === 'new' ? { view: 'new' } : { view: 'edit', id });
    },
    onDiscard: () => {
      clearStashedDraft(website.id, id);
      setNonce(n => n + 1);
    }
  }));

  let body: React.ReactNode;
  if (route.view === 'view') {
    body = <ReportViewPage website={website} api={api} report={api.find(route.id)} onBack={toList} onEdit={edit} canEdit={canEdit} />;
  } else if (inBuilder(route) && canEdit) {
    const rep = route.view === 'edit' ? api.find(route.id) : null;
    const which = route.view === 'edit' ? route.id : 'new';
    const builderKey = `${website.id}-${route.view}-${route.view === 'edit' ? route.id : ''}-${nonce}`;
    // Opening the builder (a reload, a link, Edit) brings back this report's unsaved draft kept on this device.
    if (restoreRef.current?.key !== builderKey) {
      const st = resume ? null : stashedDraft(website.id, which);
      restoreRef.current = { key: builderKey, state: st, at: st ? stashedDraftSavedAt(website.id, which) : null };
    }
    const restored = restoreRef.current.state;
    const init: DraftInit | null =
      resume ?? (restored ? { mode: 'restore', state: restored } : route.view === 'new' ? { mode: 'new' } : rep && isCurrentReport(rep) ? { mode: 'edit', report: rep } : null);
    body = init ? (
      <ReportBuilder
        key={builderKey}
        restoredAt={restored ? restoreRef.current.at || '' : undefined}
        onDiscardRestored={() => {
          discardRef.current = which;
          clearStashedDraft(website.id, which);
          dirtyRef.current = false;
          setResume(null);
          setNonce(n => n + 1);
        }}
        website={website}
        api={api}
        init={init}
        dirtyRef={dirtyRef}
        flushRef={flushRef}
        onCancel={toList}
        onCreated={saved => {
          api.setNotice({ tone: 'success', text: `The ${monthLabel(saved.month)} report was created.`, id: saved.id });
          setResume(null);
          go({ view: 'list' }, true);
        }}
        onOpenReport={id => go({ view: 'view', id })}
      />
    ) : (
      <ReportViewPage website={website} api={api} report={rep} onBack={toList} onEdit={edit} canEdit={canEdit} />
    );
  } else if (route.view === 'edit') {
    // View-only access: an edit link opens the read-only viewer.
    body = <ReportViewPage website={website} api={api} report={api.find(route.id)} onBack={toList} onEdit={edit} canEdit={false} />;
  } else {
    body = (
      <ReportListPage
        website={website}
        api={api}
        onCreate={() => askNew(false)}
        onQuickCreate={() => askNew(true)}
        onView={view}
        onEdit={edit}
        unsavedDrafts={unsavedDrafts}
        canEdit={canEdit}
        canSettings={canSettings}
      />
    );
  }

  return (
    <>
      {body}
      {replaceNew && (
        <ConfirmDialog title="Drop the unsaved report?" confirmLabel="Start a new one" cancelLabel="Keep it" danger onConfirm={() => startNew(replaceNew.quick)} onClose={() => setReplaceNew(null)}>
          A new report that was never saved is kept on this device. Starting another one deletes it. To keep it, close this message and use Continue editing.
        </ConfirmDialog>
      )}
      {pending && (
        <LeaveDialog
          onKeepEditing={() => setPending(null)}
          onKeepDraft={() => {
            const next = pending;
            flushRef.current?.();
            setPending(null);
            dirtyRef.current = false;
            setResume(null);
            go(next, true);
          }}
          onDiscard={() => {
            const next = pending;
            setPending(null);
            discardRef.current = flushRef.current?.() || 'new';
            dirtyRef.current = false;
            setResume(null);
            go(next, true);
          }}
        />
      )}
    </>
  );
};
