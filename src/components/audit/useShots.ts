import { useEffect, useRef, useState } from 'react';
import { auditApi } from '../../services/auditApi';

export type Shot = 'desktop' | 'mobile';
const busy = new Map<string, Promise<Shot[]>>();

/** Ask the server for the missing screenshots of one website, and again while they are being made (about 2 minutes at most). */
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

/**
 * Takes missing website pictures in the background, two websites at a time. Returns the pictures found so far by
 * website id, and the ids still being worked on.
 */
export const useShots = (due: string[]): { found: Record<string, Shot[]>; taking: Record<string, boolean> } => {
  const [found, setFound] = useState<Record<string, Shot[]>>({});
  const [taking, setTaking] = useState<Record<string, boolean>>({});
  const asked = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  const workers = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const key = due.join(',');
  useEffect(() => {
    const fresh = key.split(',').filter(id => id && !asked.current.has(id));
    if (!fresh.length) return;
    fresh.forEach(id => asked.current.add(id));
    queue.current.push(...fresh);
    setTaking(t => ({ ...t, ...Object.fromEntries(fresh.map(id => [id, true])) }));
    const work = async () => {
      for (let id = queue.current.shift(); id && alive.current; id = queue.current.shift()) {
        const at = id;
        const shots = await take(at);
        if (!alive.current) break;
        setFound(f => ({ ...f, [at]: shots }));
        setTaking(t => ({ ...t, [at]: false }));
      }
      workers.current--;
    };
    while (workers.current < 2 && workers.current < queue.current.length + workers.current) {
      workers.current++;
      work();
    }
  }, [key]);
  return { found, taking };
};
