import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MonthlyReport, Website } from '../types';
import { isCurrentReport } from '../services/reportGenerator';
import { monthLabel } from '../utils/dates';
import { useMonthlyReports } from './reports/useMonthlyReports';
import { ReportsRoute, useReportsRoute } from './reports/useReportsRoute';
import { ReportListPage } from './reports/ReportListPage';
import { ReportViewPage } from './reports/ReportViewPage';
import { ReportBuilder } from './reports/builder/ReportBuilder';
import { DraftInit, DraftState, clearStashedDraft, stashedDraft, stashedDraftSavedAt } from './reports/builder/useReportDraft';
import { LeaveDialog } from './reports/LeaveDialog';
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
  const flushRef = useRef<(() => void) | null>(null);
  /** Draft restored when the builder opened (worked out once per builder instance). */
  const restoreRef = useRef<{ key: string; state: DraftState | null; at: string | null } | null>(null);
  const discardRef = useRef(false);
  const [pending, setPending] = useState<ReportsRoute | null>(null);
  /** Draft to resume in the builder (from the "unsaved report" notice). */
  const [resume, setResume] = useState<DraftInit | null>(null);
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
    if (!inBuilder(route)) {
      dirtyRef.current = false;
      if (discardRef.current) clearStashedDraft(website.id);
      discardRef.current = false;
    }
  }, [route]);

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
  const create = () => {
    setResume(null);
    setNonce(n => n + 1);
    clearStashedDraft(website.id);
    go({ view: 'new' });
  };
  /** Quick create: a complete report with the last report's settings, opened on Review & edit. */
  const quickCreate = () => {
    setResume({ mode: 'new', quick: true });
    setNonce(n => n + 1);
    clearStashedDraft(website.id);
    go({ view: 'new' });
  };

  const stashed = route.view === 'list' ? stashedDraft(website.id) : null;
  const unsavedDraft = stashed
    ? {
        label: stashed.mode === 'new' ? `A new ${monthLabel(stashed.month)} report` : `Your changes to the ${monthLabel(stashed.month)} report`,
        savedAt: stashedDraftSavedAt(website.id),
        onResume: () => {
          setResume({ mode: 'restore', state: stashed });
          setNonce(n => n + 1);
          clearStashedDraft(website.id);
          go(stashed.mode === 'new' || !stashed.sourceId ? { view: 'new' } : { view: 'edit', id: stashed.sourceId });
        },
        onDiscard: () => {
          clearStashedDraft(website.id);
          setNonce(n => n + 1);
        }
      }
    : null;

  let body: React.ReactNode;
  if (route.view === 'view') {
    body = <ReportViewPage website={website} api={api} report={api.find(route.id)} onBack={toList} onEdit={edit} canEdit={canEdit} />;
  } else if (inBuilder(route) && canEdit) {
    const rep = route.view === 'edit' ? api.find(route.id) : null;
    const builderKey = `${route.view}-${route.view === 'edit' ? route.id : ''}-${nonce}`;
    // Opening the builder (a reload, a link, Edit) brings back this report's unsaved draft kept on this device.
    if (restoreRef.current?.key !== builderKey) {
      const st = resume ? null : stashedDraft(website.id);
      const fits = !!st && (route.view === 'new' ? st.mode === 'new' || !st.sourceId : st.sourceId === route.id);
      restoreRef.current = { key: builderKey, state: fits ? st : null, at: fits ? stashedDraftSavedAt(website.id) : null };
    }
    const restored = restoreRef.current.state;
    const init: DraftInit | null =
      resume ?? (restored ? { mode: 'restore', state: restored } : route.view === 'new' ? { mode: 'new' } : rep && isCurrentReport(rep) ? { mode: 'edit', report: rep } : null);
    body = init ? (
      <ReportBuilder
        key={builderKey}
        restoredAt={restored ? restoreRef.current.at || '' : undefined}
        onDiscardRestored={() => {
          clearStashedDraft(website.id);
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
        onCreate={create}
        onQuickCreate={quickCreate}
        onView={view}
        onEdit={edit}
        unsavedDraft={unsavedDraft}
        canEdit={canEdit}
        canSettings={canSettings}
      />
    );
  }

  return (
    <>
      {body}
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
            clearStashedDraft(website.id);
            discardRef.current = true;
            dirtyRef.current = false;
            setResume(null);
            go(next, true);
          }}
        />
      )}
    </>
  );
};
