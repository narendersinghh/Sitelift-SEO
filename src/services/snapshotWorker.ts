/// <reference lib="webworker" />
// Fingerprints every collection of the workspace load off the main thread (see storage.load): it parses its own
// copy of the server's answer, so the values it fingerprints are exactly what the server sent, whatever the
// page changes meanwhile. Long lists come back as fingerprints only, in load order (the page has their ids).
import { Snapshot, fingerprint, snapshotOf } from './fingerprint';

self.onmessage = (e: MessageEvent<{ bytes: ArrayBuffer; packedKeys: string[]; key?: string }>) => {
  try {
    const body = JSON.parse(new TextDecoder().decode(e.data.bytes));
    // the workspace answer is {state:{key:value…}}; one project's part of a collection is {value}
    const state = e.data.key ? { [e.data.key]: body?.value } : body?.state || {};
    const packedKeys = new Set(e.data.packedKeys || []);
    const out: Record<string, Snapshot | null> = {};
    const packed: Record<string, Float64Array> = {};
    for (const k of Object.keys(state)) {
      const v = state[k];
      if (packedKeys.has(k) && Array.isArray(v)) {
        const fps = new Float64Array(v.length);
        for (let i = 0; i < v.length; i++) fps[i] = fingerprint(JSON.stringify(v[i]));
        packed[k] = fps;
      } else out[k] = snapshotOf(v);
    }
    (self as unknown as Worker).postMessage({ ok: true, out, packed }, Object.values(packed).map(a => a.buffer));
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String((err as Error)?.message || err) });
  }
};
