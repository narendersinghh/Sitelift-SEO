import { useEffect, useRef, useState } from 'react';
import { auditApi } from '../../services/auditApi';

export type Shot = 'desktop' | 'mobile';
interface Got {
  shots: Shot[];
  page: boolean;
}
const busy = new Map<string, Promise<Got>>();

/** Ask the server for the missing screenshots, and again while they are being made (about 2 minutes at most). */
const take = (id: string): Promise<Got> => {
  const had = busy.get(id);
  if (had) return had;
  const job = (async () => {
    let got: Got = { shots: [], page: false };
    try {
      for (let i = 0; i < 5; i++) {
        const r = await auditApi.takeShots(id);
        got = { shots: r.shots, page: !!r.page };
        if (!r.pending) break;
        await new Promise(ok => setTimeout(ok, 8000));
      }
    } catch {
      /* the drawn picture stays */
    }
    return got;
  })().finally(() => busy.delete(id));
  busy.set(id, job);
  return job;
};

/** Takes the screenshots the newest audit of a website misses, once per audit. `got`: what there is afterwards. */
export const useShots = (id: string, runId: string, due: boolean): { got: Got | null; taking: boolean } => {
  const [last, setLast] = useState<{ run: string; got: Got | null }>({ run: '', got: null });
  const asked = useRef('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!due || !runId || asked.current === runId) return;
    asked.current = runId;
    setLast({ run: runId, got: null });
    take(id).then(got => alive.current && asked.current === runId && setLast({ run: runId, got }));
  }, [id, runId, due]);
  return { got: last.run === runId ? last.got : null, taking: !!runId && last.run === runId && !last.got };
};
