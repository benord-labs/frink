import { z } from 'zod';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import { findApp, isLocal } from '../../apps/installed';
import { runStateOf } from '../../apps/runner';
import type { PageRead } from '../../browser';
import { botHost } from '../host';
import { BotRefusal, requestText } from '../requests';

// An app has a page read in the owner's own browser. It is the app's own work, not a job of the bot:
// it goes on while the bot is asleep, and takes none of the day's jobs.

const SCRIPT_MAX_BYTES = 200 * 1024;
/** Room for the longest script with every character of it escaped. */
export const READ_BODY_MAX_BYTES = 7 * SCRIPT_MAX_BYTES;
const GAP_MS = 3_000;
const HOUR_MS = 3_600_000;
const READS_AN_HOUR = 200;
const READS_AT_ONCE = 2;

const readSchema = z.object({
  url: z
    .string()
    .max(8_000)
    .refine((url) => toOrigin(url), 'A page is an address that starts with https:// or http://.'),
  script: z
    .string()
    .min(1)
    .refine((script) => Buffer.byteLength(script) <= SCRIPT_MAX_BYTES, 'A script is up to 200 KB.'),
  timeoutMs: z.number().int().min(1_000).max(45_000).default(30_000),
});
type ReadRequest = z.output<typeof readSchema>;
/** A request to read a page as it arrives, in JSON. */
export const readJson = requestText.pipe(readSchema);

type ReadAnswer = { url: string; result: unknown } | { url: string; left: true };

const STATUS = { load: 502, script: 422, time: 504 } as const;

/** The reads that are on, by app. */
const running = new Map<string, AbortController>();
/** When each app's reads of the last hour began, and when the last one ended. */
const past = new Map<string, { starts: number[]; endedAt: number }>();

/** When an app last read a page, in epoch ms; null if not since Frink opened. */
export const lastReadAt = (appId: string): number | null => past.get(appId)?.endedAt || null;

/** The sites an app may read now, or why it may read none. */
function readsOf(appId: string): string[] | BotRefusal {
  const app = findApp(appId);
  const bot = app?.local?.bot;
  if (!app || !bot?.reads) {
    const why = 'This app has no "reads" in its frink-app.json that the owner allowed.';
    return new BotRefusal(403, why);
  }
  if (bot.mode === 'off') return new BotRefusal(403, 'The owner turned the bot off for this app.');
  const phase = isLocal(app) && runStateOf(app).phase;
  if (phase === 'stopped' || phase === 'changed') return new BotRefusal(403, 'The app is stopped.');
  return bot.reads;
}

/** Ends every read that is on. */
export function endReads(why: string): void {
  for (const read of running.values()) read.abort(new BotRefusal(502, why));
}

/** Ends the reads of apps that were stopped or removed, or that the owner turned off. */
export function dropReads(): void {
  for (const [appId, read] of running) {
    const reads = readsOf(appId);
    if (reads instanceof BotRefusal) read.abort(reads);
  }
}

/** How long an app has to wait for its next read. A time still to come is from before the clock was
 * set back, so it counts for nothing. */
function waitMs(starts: number[], endedAt: number, now: number): number {
  const gap = endedAt <= now ? endedAt + GAP_MS - now : 0;
  const first = starts.at(-READS_AN_HOUR);
  const full = starts.length >= READS_AN_HOUR && first !== undefined ? first + HOUR_MS - now : 0;
  return Math.max(0, gap, full);
}

/** Takes the app's turn, or says when it may ask again. */
function takeTurn(appId: string): AbortController {
  if (running.has(appId)) throw new BotRefusal(409, 'Another read of this app is still on.');
  const now = botHost.now();
  const { starts: all = [], endedAt = 0 } = past.get(appId) ?? {};
  const starts = all.filter((at) => at <= now && at > now - HOUR_MS);
  const wait = waitMs(starts, endedAt, now);
  if (wait > 0) {
    const pace = `Wait ${GAP_MS / 1_000} seconds between reads, and read at most ${READS_AN_HOUR} pages an hour.`;
    throw new BotRefusal(429, pace, { retryAfterMs: wait });
  }
  if (running.size >= READS_AT_ONCE) {
    throw new BotRefusal(429, 'Other apps are reading pages right now.', { retryAfterMs: GAP_MS });
  }
  const read = new AbortController();
  running.set(appId, read);
  past.set(appId, { starts: [...starts, now], endedAt });
  return read;
}

function endTurn(appId: string): void {
  running.delete(appId);
  past.set(appId, { starts: past.get(appId)?.starts ?? [], endedAt: botHost.now() });
}

function toAnswer(read: PageRead): ReadAnswer {
  if (read.end === 'failed') {
    const { at, why, url } = read;
    throw new BotRefusal(STATUS[at], why, url === undefined ? {} : { url });
  }
  if (read.end === 'left') return { url: read.url, left: true };
  return { url: read.url, result: JSON.parse(read.json) };
}

/** Reads a page for an app, as the owner sees it. `gone` ends it when nobody waits for the answer. */
export async function readForApp(
  appId: string,
  { url, script, timeoutMs }: ReadRequest,
  gone: AbortSignal,
): Promise<ReadAnswer> {
  const sites = readsOf(appId);
  if (sites instanceof BotRefusal) throw sites;
  const site = toOrigin(url);
  if (site === null || !sites.includes(site)) {
    throw new BotRefusal(403, `${site} is not one of the sites the owner lets this app read.`);
  }
  const turn = takeTurn(appId);
  const signal = AbortSignal.any([turn.signal, gone]);
  try {
    return toAnswer(await botHost.readPage({ url, script, sites, timeoutMs, signal }));
  } finally {
    endTurn(appId);
  }
}

export function resetReadsForTests(): void {
  for (const kept of [running, past]) kept.clear();
}
