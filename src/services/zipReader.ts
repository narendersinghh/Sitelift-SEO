/**
 * Minimal, dependency free zip reader for small exports (Search Console's CSV zip).
 * Reads the central directory, then each entry's data: stored entries are copied,
 * deflated entries are inflated with the browser's DecompressionStream('deflate-raw').
 * Guards against oversized archives, too many entries, zip bombs and unsafe paths.
 */

export interface ZipLimits {
  /** Largest zip file accepted, in bytes. */
  maxZipBytes: number;
  /** Most entries (files and folders) accepted in the central directory. */
  maxEntries: number;
  /** Largest total of uncompressed bytes that will be extracted. */
  maxTotalBytes: number;
}

export const DEFAULT_ZIP_LIMITS: ZipLimits = {
  maxZipBytes: 25 * 1024 * 1024,
  maxEntries: 50,
  maxTotalBytes: 60 * 1024 * 1024
};

export interface ZipEntry {
  /** Full path inside the zip. */
  path: string;
  /** File name without folders. */
  name: string;
  /** Uncompressed bytes, when the entry was extracted. */
  data?: Uint8Array;
  /** Why the entry was not extracted. */
  skipped?: string;
}

const MB = (n: number) => `${Math.round(n / (1024 * 1024))} MB`;

/** Inflate raw deflate data, stopping as soon as the output passes `limit` bytes. */
async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unzip files. Unzip the file and upload the CSV files instead.');
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new Error('TOO_LARGE');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

/** True when the bytes start like a zip file ("PK\x03\x04" or an empty zip "PK\x05\x06"). */
export const looksLikeZip = (b: Uint8Array) => b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && ((b[2] === 3 && b[3] === 4) || (b[2] === 5 && b[3] === 6));

/**
 * List and extract the entries of a zip. `want(name)` decides which entries are extracted
 * (the others are returned with a `skipped` reason). Throws an Error with a readable message
 * when the archive is not a zip, uses unsupported features or breaks a limit.
 */
export async function readZip(
  bytes: Uint8Array,
  want: (name: string, path: string) => string | true,
  limits: ZipLimits = DEFAULT_ZIP_LIMITS
): Promise<ZipEntry[]> {
  if (bytes.length > limits.maxZipBytes) throw new Error(`The zip file is larger than ${MB(limits.maxZipBytes)}.`);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // End of central directory record: at least 22 bytes, followed by a comment of up to 65535 bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65535; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('This file is not a valid zip archive.');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new Error('This zip uses the ZIP64 format, which is not supported. Unzip it and upload the CSV files.');
  if (count > limits.maxEntries) throw new Error(`The zip holds ${count} files; at most ${limits.maxEntries} are accepted.`);
  if (cdOffset + cdSize > eocd) throw new Error('This zip file is damaged (its file list is out of range).');

  const dec = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) throw new Error('This zip file is damaged (bad file list).');
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const path = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;

    if (path.endsWith('/') || path.endsWith('\\')) continue; // folder
    const parts = path.split(/[\\/]+/);
    const name = parts[parts.length - 1] || path;
    const entry: ZipEntry = { path, name };
    entries.push(entry);
    if (parts.includes('..') || /^([\\/]|[a-z]:)/i.test(path)) {
      entry.skipped = 'unsafe file path';
      continue;
    }
    const ok = want(name, path);
    if (ok !== true) {
      entry.skipped = ok;
      continue;
    }
    if (flags & 1) {
      entry.skipped = 'the file is password protected';
      continue;
    }
    if (method !== 0 && method !== 8) {
      entry.skipped = 'unsupported compression';
      continue;
    }
    if (compSize === 0xffffffff || size === 0xffffffff) {
      entry.skipped = 'ZIP64 entries are not supported';
      continue;
    }
    if (total + size > limits.maxTotalBytes) throw new Error(`The files in this zip are larger than ${MB(limits.maxTotalBytes)} once unzipped.`);
    if (local + 30 > bytes.length || dv.getUint32(local, true) !== 0x04034b50) {
      entry.skipped = 'the zip entry is damaged';
      continue;
    }
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    if (start + compSize > bytes.length) {
      entry.skipped = 'the zip entry is damaged';
      continue;
    }
    const raw = bytes.subarray(start, start + compSize);
    if (method === 0) {
      entry.data = raw.slice();
    } else {
      try {
        // Never trust the declared size alone: stop inflating once the remaining budget is used up.
        entry.data = await inflateRaw(raw, limits.maxTotalBytes - total);
      } catch (e) {
        if (e instanceof Error && e.message === 'TOO_LARGE') throw new Error(`The files in this zip are larger than ${MB(limits.maxTotalBytes)} once unzipped.`);
        entry.skipped = 'the file could not be unzipped';
        continue;
      }
    }
    total += entry.data.length;
  }
  return entries;
}
