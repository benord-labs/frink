import { and, asc, eq, isNotNull, lt, sql } from 'drizzle-orm';
import type { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';
import { chats, subChats } from '../db/schema';
import { limitWaits, openTurns } from '../db/schema/limit-waits';
import type { LimitWaitsChangedPayload } from '../../../shared/types/limit-wait';
import type { OpenTurn } from './open-turns';

export type Db = ReturnType<typeof getDatabase>;
export type LimitWaitRow = typeof limitWaits.$inferSelect;

/** What every limit-wait step reads and tells; production wiring lives in this domain's index. */
export type LimitWaitDeps = {
  db: () => Db;
  now: () => number;
  broadcast: (payload: LimitWaitsChangedPayload) => void;
  /** Another turn is running in the tab; its end settles the wait. The turn that recorded the wait
   * is still winding down when the wait is first read, so it does not count. */
  tabBusy: (row: Pick<LimitWaitRow, 'subChatId' | 'messageId'>) => boolean;
};

/** Carry on a minute after the reset, clear of the provider's own window boundary. */
export const RESUME_DELAY_MS = 60_000;
/** Older waits are left for the person rather than fired a day late. */
export const MAX_OVERDUE_MS = 24 * 60 * 60_000;
/** A wait this close keeps the computer awake; a weekly reset days away never does. */
export const KEEP_AWAKE_HORIZON_MS = 6 * 60 * 60_000;

const CARRY_ON_KEY = 'limits.carryOnAfterReset';

export function carryOnEnabled(db: Db): boolean {
  return getPreference<boolean>(db, CARRY_ON_KEY) ?? true;
}

export function saveCarryOnEnabled(db: Db, enabled: boolean): void {
  setPreference(db, CARRY_ON_KEY, enabled);
}

export function getWaitRow(db: Db, subChatId: string): LimitWaitRow | undefined {
  return db.select().from(limitWaits).where(eq(limitWaits.subChatId, subChatId)).get();
}

export function putWaitRow(db: Db, row: LimitWaitRow): void {
  db.insert(limitWaits)
    .values(row)
    .onConflictDoUpdate({ target: limitWaits.subChatId, set: row })
    .run();
}

export function deleteWaitRow(db: Db, subChatId: string): boolean {
  return db.delete(limitWaits).where(eq(limitWaits.subChatId, subChatId)).run().changes > 0;
}

/** Writes `patch` only while the row is still as read, so of two callers racing on one read
 * exactly one wins. */
export function claimWaitRow(
  db: Db,
  read: Pick<LimitWaitRow, 'subChatId' | 'armed' | 'resumeAt' | 'attempts'>,
  patch: Partial<LimitWaitRow>,
): boolean {
  const unchanged = and(
    eq(limitWaits.subChatId, read.subChatId),
    eq(limitWaits.armed, read.armed),
    eq(limitWaits.attempts, read.attempts),
    sql`${limitWaits.resumeAt} IS ${read.resumeAt}`,
  );
  return db.update(limitWaits).set(patch).where(unchanged).run().changes === 1;
}

/** The login a chat runs on, as a wait's `limitKey` records it. */
export function loginKey(chat: { provider: string; accountId: string | null }): string {
  return `${chat.provider}:${chat.accountId ?? 'default'}`;
}

/** The chat a tab belongs to, as a carry-on needs it. */
export function chatOfTab(db: Db, subChatId: string) {
  return db
    .select({
      chatId: chats.id,
      projectId: chats.projectId,
      archivedAt: chats.archivedAt,
      taskId: chats.taskId,
      provider: chats.provider,
      accountId: chats.accountId,
      sessionId: subChats.sessionId,
    })
    .from(subChats)
    .innerJoin(chats, eq(chats.id, subChats.chatId))
    .where(eq(subChats.id, subChatId))
    .get();
}

export function listWaitRows(db: Db): LimitWaitRow[] {
  return db.select().from(limitWaits).all();
}

export function listArmedRows(db: Db): LimitWaitRow[] {
  return db
    .select()
    .from(limitWaits)
    .where(and(eq(limitWaits.armed, true), isNotNull(limitWaits.resumeAt)))
    .orderBy(asc(limitWaits.resumeAt))
    .all();
}

/** A fresh limit on one login moves that login's earlier waits behind its reset: none of them can
 * run sooner, nor say the limit has reset before then. A cancelled wait keeps no carry-on time. */
export function lineUpBehind(
  db: Db,
  { limitKey, account }: Pick<LimitWaitRow, 'limitKey' | 'account'>,
  resetsAt: number,
): void {
  const resumeAt = resetsAt + RESUME_DELAY_MS;
  const ofLogin = eq(limitWaits.limitKey, limitKey);
  db.update(limitWaits)
    .set({ resetsAt, account })
    .where(and(ofLogin, lt(limitWaits.resetsAt, resetsAt)))
    .run();
  db.update(limitWaits)
    .set({ resumeAt })
    .where(and(ofLogin, lt(limitWaits.resumeAt, resumeAt)))
    .run();
}

/** Keeps the tab's open turn as it is now, or forgets it once it has ended. */
export function saveOpenTurn(db: Db, subChatId: string, turn: OpenTurn | null, now: number): void {
  if (!turn) {
    db.delete(openTurns).where(eq(openTurns.subChatId, subChatId)).run();
    return;
  }
  const row = { ...turn, subChatId, seenAt: now };
  db.insert(openTurns)
    .values(row)
    .onConflictDoUpdate({ target: openTurns.subChatId, set: row })
    .run();
}

/** Says Frink was still running at `now`, for every chat it is running. */
export function stampOpenTurns(db: Db, now: number): void {
  db.update(openTurns).set({ seenAt: now }).run();
}
