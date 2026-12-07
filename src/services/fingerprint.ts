/**
 * Record fingerprints used by storage to send only changed records. Shared by the main thread and the
 * snapshot worker, which must compute exactly the same values.
 */
export type Snapshot = { kind: 'list' | 'map'; h: Map<string, number> };

export const shapeOf = (v: any): Snapshot['kind'] | null =>
  Array.isArray(v) ? (v.every(x => x && typeof x === 'object' && 'id' in x) ? 'list' : null) : v && typeof v === 'object' ? 'map' : null;

/** 53-bit fingerprint (two 32-bit FNV-1a variants) of a record's JSON. */
export const fingerprint = (s: string): number => {
  let a = 0x811c9dc5, b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619);
    b = Math.imul(b ^ c, 2246822507);
  }
  return (a >>> 0) * 2097152 + ((b >>> 0) & 2097151);
};

export const snapshotOf = (v: any): Snapshot | null => {
  const kind = shapeOf(v);
  if (!kind) return null;
  const h = new Map<string, number>();
  if (kind === 'list') for (const x of v) h.set(String(x.id), fingerprint(JSON.stringify(x)));
  else for (const k of Object.keys(v)) h.set(k, fingerprint(JSON.stringify(v[k]) ?? 'u'));
  return { kind, h };
};
