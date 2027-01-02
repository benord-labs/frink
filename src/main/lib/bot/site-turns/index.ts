import { setTimeout as sleep } from 'node:timers/promises';
import { homeTools } from '../home/registry';
import { botHost } from '../host';
import { botScope, readsOnly } from '../scope';
import { type BotJobRow, jobsIn, lookNumber } from '../store';

// The bot's chat and its jobs each have their own browser. Two of them on one site could both read the
// same message and both answer it, so there they take turns.

/** Injection seam for tests; production keeps the defaults. */
export const SITE_TIMING = {
  /** Agents give up on a tool call after about a minute. */
  waitMs: 45_000,
  pollMs: 500,
  /** A turn that leaves a site alone for this long, such as to wait for the owner, holds up nobody. */
  idleMs: 2 * 60_000,
  /** How often a queued job looks whether its site is free. */
  queueMs: 5_000,
};

type Turn = { subChatId: string; at: number };

/** Who used each site last. */
const turns = new Map<string, Turn>();
/** The sites another of them used since a chat last read its page there. */
const unread = new Map<string, Set<string>>();

const siteOf = (origin: string): string => new URL(origin).hostname.replace(/^(?:www|m)\./, '');

/** One that only reads answers nobody. */
function takesTurns(subChatId: string): boolean {
  const scope = botScope(subChatId);
  return scope ? !readsOnly(scope) : homeTools(subChatId) !== null;
}

/** Who is at work on a site now, if anyone. */
function userOf(site: string): string | undefined {
  const turn = turns.get(site);
  const isOn =
    turn && botHost.isTurnRunning(turn.subChatId) && botHost.now() - turn.at <= SITE_TIMING.idleMs;
  return isOn ? turn.subChatId : undefined;
}

function take(site: string, subChatId: string): void {
  const last = turns.get(site)?.subChatId;
  if (last && last !== subChatId) unread.set(last, new Set(unread.get(last)).add(site));
  turns.set(site, { subChatId, at: botHost.now() });
}

function inUse(site: string, subChatId: string): string {
  const job = jobsIn(botHost.getDatabase(), ['running']).find(
    (each) => each.subChatId === subChatId,
  );
  const who = job ? `Your job “${job.title}”` : 'Your chat with the owner';
  return `${who} is at work on ${site} right now, and two at once could answer the same person twice. Nothing was done. Call this tool again to go on waiting, then read what is there before you write to anyone.`;
}

/** Waits until nobody else of the bot is on a site, and takes it; else says who still is. */
export async function waitForSite(
  subChatId: string,
  origin: string,
  signal?: AbortSignal,
): Promise<string | null> {
  if (!takesTurns(subChatId)) return null;
  const site = siteOf(origin);
  for (let left = SITE_TIMING.waitMs; ; left -= SITE_TIMING.pollMs) {
    const user = userOf(site);
    if (!user || user === subChatId) break;
    if (left <= 0) return inUse(site, user);
    await sleep(SITE_TIMING.pollMs, undefined, { signal });
  }
  take(site, subChatId);
  return null;
}

type Queued = Pick<BotJobRow, 'sites' | 'sourceKind' | 'key'>;

/** When a queued job may look again, if another is on one of its sites; null when it need not wait. */
export function siteFreeAt(job: Queued): number | null {
  const sites = job.sites === 'any' || lookNumber(job) > 0 ? [] : job.sites;
  const isBusy = sites.some((origin) => userOf(siteOf(origin)) !== undefined);
  return isBusy ? botHost.now() + SITE_TIMING.queueMs : null;
}

/** A chat has read its page, so it knows what the others did there. */
export function noteSiteRead(subChatId: string, origin: string | null): void {
  if (origin) unread.get(subChatId)?.delete(siteOf(origin));
}

/** Why a chat may not act on its page yet: it was read before another of them was on that site. */
export function mustReadFirst(subChatId: string, origin: string | null): string | null {
  if (!origin || !unread.get(subChatId)?.has(siteOf(origin))) return null;
  return 'Nothing was done. Since you last read this page, another of your jobs or chats was at work on this site and may have answered someone already. Read the page again with browser_snapshot, then decide what is still to do.';
}

export function forgetSiteTurns(): void {
  for (const each of [turns, unread]) each.clear();
}
