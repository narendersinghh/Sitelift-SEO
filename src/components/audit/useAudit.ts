import { useCallback, useEffect, useRef, useState } from 'react';
import { auditApi } from '../../services/auditApi';
import { errorMessage } from '../../services/api';
import type { AuditStatus } from '../../types/audit';

const sleep = (ms: number, signal: { stop: boolean }) =>
  new Promise<void>(resolve => {
    const t0 = Date.now();
    const tick = () => (signal.stop || Date.now() - t0 >= ms ? resolve() : setTimeout(tick, Math.min(500, ms)));
    tick();
  });

export interface UseAudit {
  status: AuditStatus | null;
  loading: boolean;
  loadError: string | null;
  actionError: string | null;
  acting: '' | 'start' | 'stop' | 'cancel';
  /** The browser is driving the running audit (calls the step endpoint). */
  driving: boolean;
  /** Last step answer said another worker holds the run. */
  busy: boolean;
  /** Driving stopped after repeated failures; the user can resume. */
  stalled: string | null;
  /** Bumps whenever a run finishes, so tabs reload their data. */
  dataVersion: number;
  reload: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  cancel: () => Promise<void>;
  resume: () => void;
  setStatus: (s: AuditStatus) => void;
}

/**
 * Audit status and run driver. While the screen is open and an audit is running, a user who may run audits keeps
 * calling the step endpoint (each call does about 40 s of work on the server). Viewers poll the status instead.
 */
export function useAudit(siteId: string): UseAudit {
  const [status, setStatusRaw] = useState<AuditStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [acting, setActing] = useState<UseAudit['acting']>('');
  const [driving, setDriving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stalled, setStalled] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [loopKey, setLoopKey] = useState(0);
  const lastRunId = useRef<string | null>(null);
  const siteRef = useRef(siteId);
  siteRef.current = siteId;

  const setStatus = useCallback((s: AuditStatus) => {
    setStatusRaw(prev => {
      const prevLatest = prev?.latest?.runId ?? null;
      const nextLatest = s.latest?.runId ?? null;
      if (prev && prevLatest !== nextLatest) setDataVersion(v => v + 1);
      return s;
    });
    setBusy(!!s.busy);
  }, []);

  const reload = useCallback(async () => {
    const id = siteId;
    try {
      const s = await auditApi.status(id);
      if (siteRef.current !== id) return;
      setStatus(s);
      setLoadError(null);
    } catch (e) {
      if (siteRef.current !== id) return;
      setLoadError(errorMessage(e, 'Could not load the site audit.'));
    } finally {
      if (siteRef.current === id) setLoading(false);
    }
  }, [siteId, setStatus]);

  useEffect(() => {
    setStatusRaw(null);
    setLoading(true);
    setLoadError(null);
    setActionError(null);
    setStalled(null);
    lastRunId.current = null;
    reload();
  }, [siteId, reload]);

  const running = status?.run?.status === 'running';
  const runId = running ? status!.run!.id : null;
  const canRun = !!status?.canRun;

  // Drive or poll while a run is in progress.
  useEffect(() => {
    if (!runId) return;
    const signal = { stop: false };
    const id = siteId;
    if (canRun && !stalled) {
      setDriving(true);
      (async () => {
        let failures = 0;
        while (!signal.stop) {
          try {
            // While the step works (up to about 40 s), read the live progress every few seconds.
            const flight = { done: false };
            const poll = window.setInterval(() => {
              auditApi
                .status(id)
                .then(p => {
                  if (!flight.done && !signal.stop && siteRef.current === id && p.run?.status === 'running') setStatus(p);
                })
                .catch(() => undefined);
            }, 4000);
            let s: AuditStatus;
            try {
              s = await auditApi.step(id);
            } finally {
              flight.done = true;
              window.clearInterval(poll);
            }
            if (signal.stop || siteRef.current !== id) return;
            failures = 0;
            setStatus(s);
            if (!s.run || s.run.status !== 'running') return;
            if (s.busy) {
              await sleep(5000, signal);
              continue;
            }
            const until = s.run.pausedUntil ? s.run.pausedUntil * 1000 - Date.now() : 0;
            if (until > 0) await sleep(Math.min(until + 500, 120000), signal);
          } catch (e) {
            if (signal.stop) return;
            failures++;
            if (failures >= 4) {
              setStalled(errorMessage(e, 'The audit step failed.'));
              return;
            }
            await sleep(5000 * failures, signal);
          }
        }
      })().finally(() => {
        if (!signal.stop) setDriving(false);
      });
    } else {
      (async () => {
        while (!signal.stop) {
          await sleep(5000, signal);
          if (signal.stop) return;
          try {
            const s = await auditApi.status(id);
            if (signal.stop || siteRef.current !== id) return;
            setStatus(s);
            if (!s.run || s.run.status !== 'running') return;
          } catch {
            /* keep polling */
          }
        }
      })();
    }
    return () => {
      signal.stop = true;
      setDriving(false);
    };
  }, [runId, canRun, siteId, stalled, loopKey, setStatus]);

  const act = async (kind: 'start' | 'stop' | 'cancel') => {
    setActing(kind);
    setActionError(null);
    try {
      const s = await auditApi[kind](siteId);
      setStatus(s);
      if (kind === 'start') setStalled(null);
    } catch (e) {
      setActionError(errorMessage(e, 'The request failed.'));
      reload();
    } finally {
      setActing('');
    }
  };

  return {
    status,
    loading,
    loadError,
    actionError,
    acting,
    driving,
    busy,
    stalled,
    dataVersion,
    reload,
    start: () => act('start'),
    stop: () => act('stop'),
    cancel: () => act('cancel'),
    resume: () => {
      setStalled(null);
      setLoopKey(k => k + 1);
    },
    setStatus
  };
}
