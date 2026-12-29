import { z } from 'zod';
import { toOrigin } from '../../../../shared/lib/browser/origin';
import { findApp, isLocal } from '../../apps/installed';
import { runStateOf } from '../../apps/runner';
import type { PageRead } from '../../browser';
import { botHost, type KeptPage } from '../host';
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
/** A kept page closes once its app has not read it for this long. */
const KEPT_UNREAD_MS = 60_000;
/** Then a kept page is opened anew, so what it piled up is let go. */
const KEPT_MAX_MS = 6 * HOUR_MS;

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
  /** Leaves the page open, and reads the one this app left open before. */
  keep: z.boolean().default(false),
});
type ReadRequest = z.output<typeof readSchema>;
/** A request to read a page as it arrives, in JSON. */
export const readJson = requestText.pipe(readSchema);

/** `kept`: the page is still open, which a Frink from before this never says. */
type ReadAnswer = { url: string; result: unknown; kept?: true } | { url: string; left: true };

const BUSY = 'Another read of this app is still on.';
const STATUS = { load: 502, script: 422, time: 504 } as const;

/** The reads that are on, by app. */
const running = new Map<string, AbortController>();
/** When each app opened its pages of the last hour, and when it was last done with opening one: a
 * page read once at the end of that read, a kept one as it opens. */
const past = new Map<string, { starts: number[]; endedAt: number }>();

type Kept = {
  url: string;
  page: KeptPage;
  openedAt: number;
  /** The read that is on. */
  reading: AbortController | null;
  unread?: ReturnType<typeof setTimeout>;
};
/** The one page each app may keep open. */
const kept = new Map<string, Kept>();
/** When each app last read a page, kept or not. */
const lastRead = new Map<string, number>();

/** When an app last read a page, in epoch ms; null if not since Frink opened. */
export const lastReadAt = (appId: string): number | null => lastRead.get(appId) ?? null;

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

/** Closes the page an app kept, and ends the read of it that is on. */
function closeKept(appId: string, why: BotRefusal): void {
  const own = kept.get(appId);
  if (!own) return;
  kept.delete(appId);
  clearTimeout(own.unread);
  own.reading?.abort(why);
  own.page.close();
}

/** Ends every read that is on, and closes the pages apps kept. */
export function endReads(why: string): void {
  const refusal = new BotRefusal(502, why);
  for (const read of running.values()) read.abort(refusal);
  for (const appId of [...kept.keys()]) closeKept(appId, refusal);
}

/** Ends the reads of apps that were stopped or removed, or that the owner turned off. */
export function dropReads(): void {
  for (const appId of new Set([...running.keys(), ...kept.keys()])) {
    const reads = readsOf(appId);
    if (!(reads instanceof BotRefusal)) continue;
    running.get(appId)?.abort(reads);
    closeKept(appId, reads);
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

/** Counts a page the app has opened, or says when it may ask again. */
function countPage(appId: string): void {
  const now = botHost.now();
  const { starts: all = [], endedAt = 0 } = past.get(appId) ?? {};
  const starts = all.filter((at) => at <= now && at > now - HOUR_MS);
  const wait = waitMs(starts, endedAt, now);
  if (wait > 0) {
    const pace = `Wait ${GAP_MS / 1_000} seconds between reads, and read at most ${READS_AN_HOUR} pages an hour.`;
    throw new BotRefusal(429, pace, { retryAfterMs: wait });
  }
  past.set(appId, { starts: [...starts, now], endedAt: now });
}

/** Takes the app's turn, or says when it may ask again. */
function takeTurn(appId: string): AbortController {
  if (running.has(appId)) throw new BotRefusal(409, BUSY);
  if (running.size >= READS_AT_ONCE) {
    throw new BotRefusal(429, 'Other apps are reading pages right now.', { retryAfterMs: GAP_MS });
  }
  countPage(appId);
  const read = new AbortController();
  running.set(appId, read);
  return read;
}

function endTurn(appId: string): void {
  running.delete(appId);
  const now = botHost.now();
  past.set(appId, { starts: past.get(appId)?.starts ?? [], endedAt: now });
  lastRead.set(appId, now);
}

function toAnswer(read: PageRead, isKept: boolean): ReadAnswer {
  if (read.end === 'failed') {
    const { at, why, url } = read;
    throw new BotRefusal(STATUS[at], why, url === undefined ? {} : { url });
  }
  if (read.end === 'left') return { url: read.url, left: true };
  try {
    return { url: read.url, result: JSON.parse(read.json), ...(isKept && { kept: true }) };
  } catch {
    // A script can put its own `JSON.stringify` in place, and what that gives may be anything
    throw new BotRefusal(STATUS.script, 'What the script ends in did not turn into JSON.');
  }
}

type Reading = Omit<ReadRequest, 'keep'> & { sites: string[] };

/** Opens a page, reads it and closes it. */
async function readOnce(appId: string, reading: Reading, gone: AbortSignal): Promise<ReadAnswer> {
  const turn = takeTurn(appId);
  const signal = AbortSignal.any([turn.signal, gone]);
  try {
    return toAnswer(await botHost.readPage({ ...reading, signal }), false);
  } finally {
    endTurn(appId);
  }
}

/** The page this app keeps at the address. Only opening one counts as a page read. */
function keptPage(appId: string, url: string): Kept {
  const now = botHost.now();
  const own = kept.get(appId);
  if (own?.reading) throw new BotRefusal(409, BUSY);
  const isFresh = own && now >= own.openedAt && now < own.openedAt + KEPT_MAX_MS;
  if (isFresh && own.url === url && own.page.isOpen) return own;
  countPage(appId);
  closeKept(appId, new BotRefusal(502, 'The app opened another page.'));
  const opened = { url, page: botHost.openPage(), openedAt: now, reading: null };
  kept.set(appId, opened);
  return opened;
}

/** Reads the page the app keeps open. It stays open only when that went well, so a page that broke or
 * asks the owner to sign in is not read again and again. */
async function readKept(appId: string, reading: Reading, gone: AbortSignal): Promise<ReadAnswer> {
  const own = keptPage(appId, reading.url);
  clearTimeout(own.unread);
  const turn = new AbortController();
  own.reading = turn;
  let isUsable = false;
  try {
    const read = await own.page.read({
      ...reading,
      signal: AbortSignal.any([turn.signal, gone]),
    });
    const answer = toAnswer(read, true);
    isUsable = read.end === 'read';
    return answer;
  } finally {
    own.reading = null;
    lastRead.set(appId, botHost.now());
    const close = (): void => {
      if (kept.get(appId) === own) closeKept(appId, new BotRefusal(502, 'The page was closed.'));
    };
    if (isUsable && kept.get(appId) === own) {
      own.unread = setTimeout(close, KEPT_UNREAD_MS);
      own.unread.unref();
    } else close();
  }
}

/** Reads a page for an app, as the owner sees it. `gone` ends it when nobody waits for the answer. */
export async function readForApp(
  appId: string,
  { keep, ...request }: ReadRequest,
  gone: AbortSignal,
): Promise<ReadAnswer> {
  const sites = readsOf(appId);
  if (sites instanceof BotRefusal) throw sites;
  const site = toOrigin(request.url);
  if (site === null || !sites.includes(site)) {
    throw new BotRefusal(403, `${site} is not one of the sites the owner lets this app read.`);
  }
  const read = keep ? readKept : readOnce;
  return read(appId, { ...request, sites }, gone);
}

export function resetReadsForTests(): void {
  for (const known of [running, past, kept, lastRead]) known.clear();
}
