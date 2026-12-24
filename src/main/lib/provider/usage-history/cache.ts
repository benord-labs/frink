import { open, readFile, rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { captureMainException } from '../../sentry/init';
import { parsePositionSchema } from './reader';
import { transcriptUsageSchema } from './totals';

/** Per-transcript scan cache, persisted so a restart re-reads only changed transcripts. Numbers and
 * ids only, never content; a missing, corrupt or older file is just a cold scan. */

const CACHE_VERSION = 3;

const entry = transcriptUsageSchema.extend({
  size: z.number(),
  mtimeMs: z.number(),
  /** Null for a Codex rollout another app started: its verdict is kept, its content never read. */
  position: parsePositionSchema.nullable(),
});

const cacheFile = z.object({
  version: z.literal(CACHE_VERSION),
  files: z.record(z.string(), entry),
});

export type CacheEntry = z.infer<typeof entry>;
export type ScanCache = Map<string, CacheEntry>;

/** The saved file, or null when it is missing or another version wrote it. Only its first bytes are
 * read to tell, since an older version's file can be hundreds of megabytes. */
async function readCurrentVersion(path: string): Promise<string | null> {
  const handle = await open(path, 'r').catch(() => null);
  if (!handle) return null;
  try {
    const head = Buffer.from(`{"version":${CACHE_VERSION},`);
    const { buffer } = await handle.read(Buffer.alloc(head.length), 0, head.length, 0);
    return buffer.equals(head) ? await readFile(path, 'utf8') : null;
  } finally {
    await handle.close();
  }
}

export async function loadScanCache(path: string): Promise<ScanCache> {
  try {
    const raw = await readCurrentVersion(path);
    const parsed = raw === null ? null : cacheFile.safeParse(JSON.parse(raw));
    return new Map(Object.entries(parsed?.data?.files ?? {}));
  } catch (err) {
    captureMainException(err, { surface: 'usage-history-cache' });
    return new Map();
  }
}

/** Written to a sibling temp file then renamed, so a crash mid-write never leaves half a cache. */
export async function saveScanCache(path: string, cache: ScanCache): Promise<void> {
  const temp = `${path}.tmp`;
  await writeFile(
    temp,
    JSON.stringify({ version: CACHE_VERSION, files: Object.fromEntries(cache) }),
  );
  await rename(temp, path);
}
