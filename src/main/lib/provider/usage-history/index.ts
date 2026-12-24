import { basename, join, relative, sep } from 'node:path';
import { app } from 'electron';
import type { UsageHistory } from '../../../../shared/types/usage-history';
import { resolveCodexHome } from '../../credentials/detect-codex';
import { captureMainException } from '../../sentry/init';
import { summarizeUsage } from './aggregate';

export { getUsageActivity } from './activity';
import { type CacheEntry, loadScanCache, saveScanCache, type ScanCache } from './cache';
import {
  listTranscriptFiles,
  readCodexOrigin,
  readTranscript,
  type TranscriptFile,
} from './reader';
import { addRecords, emptyUsage, indexOwners, type MessageOwners, messageIds } from './totals';
import type { UsageProvider } from './transcripts';

/** Re-scan at most this often; a scan re-reads only transcripts that changed. */
const RESCAN_MS = 60_000;

/** Injection seams for tests; production keeps the defaults. */
export const usageHistoryDeps = {
  /** Frink runs each Claude chat with its own CLAUDE_CONFIG_DIR here, so all of it is Frink's. */
  claudeRoot: (): string => join(app.getPath('userData'), 'claude-sessions'),
  /** Frink never overrides CODEX_HOME, so its rollouts sit beside every other Codex client's. */
  codexRoot: (): string => join(resolveCodexHome(), 'sessions'),
  cachePath: (): string => join(app.getPath('userData'), 'usage-history-cache.json'),
  now: (): Date => new Date(),
};

/** Loaded once and shared, so concurrent first calls never each start from their own copy. */
let cacheLoad: Promise<ScanCache> | null = null;
let summary: UsageHistory | null = null;
let scanning: Promise<void> | null = null;
let lastScanAt = 0;

/** The chat a Claude transcript belongs to: its `claude-sessions/<subChatId>` directory. */
function claudeConversation(path: string): string {
  return relative(usageHistoryDeps.claudeRoot(), path).split(sep)[0] ?? path;
}

/** A changed Codex rollout: skip one another app started (verdict kept, content never read), else
 * read it into its conversation (null for a subagent run, whose tokens still count). */
async function codexTarget(
  cache: ScanCache,
  file: TranscriptFile,
  cached: CacheEntry | undefined,
): Promise<{ read: false; changed: boolean } | { read: true; conversation: string | null }> {
  if (cached?.position === null) {
    cache.set(file.path, { ...cached, size: file.size, mtimeMs: file.mtimeMs });
    return { read: false, changed: false };
  }
  if (cached) return { read: true, conversation: cached.conversation };
  const origin = await readCodexOrigin(file.path);
  if (!origin) return { read: false, changed: false };
  if (!origin.fromFrink) {
    cache.set(file.path, {
      ...emptyUsage('codex', null),
      size: file.size,
      mtimeMs: file.mtimeMs,
      position: null,
    });
    return { read: false, changed: true };
  }
  return { read: true, conversation: origin.subagent ? null : basename(file.path) };
}

/** One scan's view of the cache. `owners` is built only once messages that can repeat are read. */
type Scan = { cache: ScanCache; owners: MessageOwners | null };

async function entryAfterRead(
  scan: Scan,
  file: TranscriptFile,
  provider: UsageProvider,
  read: NonNullable<Awaited<ReturnType<typeof readTranscript>>>,
  conversation: string | null,
): Promise<CacheEntry> {
  const repeatable = read.records.some((record) => record.dedupeKey !== null);
  if (repeatable) scan.owners ??= await indexOwners(scan.cache);
  const owners = scan.owners ?? new Map<string, string>();
  const cached = scan.cache.get(file.path);
  if (cached && !read.resumed) for (const id of messageIds(cached)) owners.delete(id);
  const usage = cached && read.resumed ? cached : emptyUsage(provider, conversation);
  addRecords(usage, read.records, file.path, owners);
  return { ...usage, size: file.size, mtimeMs: file.mtimeMs, position: read.position };
}

/** Re-reads one transcript if it changed since the cache saw it. True when the cache changed. */
async function scanFile(
  scan: Scan,
  file: TranscriptFile,
  provider: UsageProvider,
): Promise<boolean> {
  const { cache } = scan;
  const cached = cache.get(file.path);
  if (cached?.size === file.size && cached.mtimeMs === file.mtimeMs) return false;
  const target =
    provider === 'claude'
      ? { read: true as const, conversation: claudeConversation(file.path) }
      : await codexTarget(cache, file, cached);
  if (!target.read) return target.changed;
  const read = await readTranscript(file.path, provider, cached?.position ?? undefined);
  if (read) {
    cache.set(file.path, await entryAfterRead(scan, file, provider, read, target.conversation));
  }
  return read !== null;
}

/** Drops transcripts no longer on disk, and any that left messages to a dropped one to count, so
 * the scan reads those again and counts them there. True when anything was dropped. */
function forgetDeleted(cache: ScanCache, seen: Set<string>, unreadable: string[]): boolean {
  const before = cache.size;
  // A root that couldn't be listed keeps its entries: a failed read is not a deletion.
  const keep = (path: string) => seen.has(path) || unreadable.some((root) => path.startsWith(root));
  for (const path of cache.keys()) if (!keep(path)) cache.delete(path);
  for (const [path, { copiedFrom }] of cache) {
    if (copiedFrom.some((source) => !cache.has(source))) cache.delete(path);
  }
  return cache.size < before;
}

/** Brings `cache` up to date with the transcripts on disk. True when anything changed. */
async function scanInto(cache: ScanCache): Promise<boolean> {
  const roots: Array<[UsageProvider, string]> = [
    ['claude', usageHistoryDeps.claudeRoot()],
    ['codex', usageHistoryDeps.codexRoot()],
  ];
  const found: Array<[UsageProvider, TranscriptFile]> = [];
  const unreadable: string[] = [];
  for (const [provider, root] of roots) {
    const files = await listTranscriptFiles(root);
    if (!files) unreadable.push(root);
    for (const file of files ?? []) found.push([provider, file]);
  }
  let changed = forgetDeleted(cache, new Set(found.map(([, file]) => file.path)), unreadable);
  const scan: Scan = { cache, owners: null };
  for (const [provider, file] of found) {
    changed = (await scanFile(scan, file, provider)) || changed;
  }
  return changed;
}

async function refresh(current: ScanCache): Promise<void> {
  lastScanAt = usageHistoryDeps.now().getTime();
  try {
    const changed = await scanInto(current);
    summary = summarizeUsage(current.values(), usageHistoryDeps.now());
    if (changed) await saveScanCache(usageHistoryDeps.cachePath(), current);
  } catch (err) {
    captureMainException(err, { surface: 'usage-history-scan' });
  }
}

/**
 * Frink usage history for Settings → Usage. Answers from the last result at once and re-scans
 * in the background (one scan at a time); only a first-ever open with no saved cache waits.
 */
export async function getUsageHistory(): Promise<UsageHistory> {
  // Only the saved cache or a finished scan sets `summary`, never a scan still in progress.
  cacheLoad ??= loadScanCache(usageHistoryDeps.cachePath()).then((loaded) => {
    if (loaded.size > 0) summary = summarizeUsage(loaded.values(), usageHistoryDeps.now());
    return loaded;
  });
  const current = await cacheLoad;
  if (!scanning && usageHistoryDeps.now().getTime() - lastScanAt >= RESCAN_MS) {
    scanning = refresh(current).finally(() => {
      scanning = null;
    });
  }
  if (summary) return summary;
  await scanning;
  return summary ?? summarizeUsage(current.values(), usageHistoryDeps.now());
}

/** Test-only: forget the cache and the last result. */
export function resetUsageHistoryForTests(): void {
  cacheLoad = null;
  summary = null;
  scanning = null;
  lastScanAt = 0;
}
