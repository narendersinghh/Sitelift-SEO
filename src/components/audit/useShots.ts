import { useEffect, useRef, useState } from 'react';
import { auditApi } from '../../services/auditApi';

export type Shot = 'desktop' | 'mobile';
const busy = new Map<string, Promise<Shot[]>>();

/** Ask the server for the missing screenshots, and again while they are being made (about 2 minutes at most). */
const take = (id: string): Promise<Shot[]> => {
  const had = busy.get(id);
  if (had) return had;
  const job = (async () => {
    let shots: Shot[] = [];
    try {
      for (let i = 0; i < 5; i++) {
        const r = await auditApi.takeShots(id);
        shots = r.shots;
        if (!r.pending) break;
        await new Promise(ok => setTimeout(ok, 8000));
      }
    } catch {
      /* the drawn picture stays */
    }
    return shots;
  })().finally(() => busy.delete(id));
  busy.set(id, job);
  return job;
};

/** Takes the screenshots the newest audit of a website misses, once per audit. `shots`: what there is afterwards. */
export const useShots = (id: string, runId: string, due: boolean): { shots: Shot[] | null; taking: boolean } => {
  const [got, setGot] = useState<{ run: string; shots: Shot[] | null }>({ run: '', shots: null });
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
    setGot({ run: runId, shots: null });
    take(id).then(shots => alive.current && asked.current === runId && setGot({ run: runId, shots }));
  }, [id, runId, due]);
  return { shots: got.run === runId ? got.shots : null, taking: !!runId && got.run === runId && !got.shots };
};
