import { and, eq, inArray } from 'drizzle-orm';
import type { getDatabase } from '../../index';
import { type PrWatchStatus, prWatches } from '../../schema/pr-watches';

type Db = ReturnType<typeof getDatabase>;
export type PrWatchRow = typeof prWatches.$inferSelect;
type PrWatchPatch = Partial<Pick<PrWatchRow, 'status' | 'state' | 'snapshot'>>;

export function listPrWatchRows(db: Db, statuses?: PrWatchStatus[]): PrWatchRow[] {
  const query = db.select().from(prWatches);
  return (statuses ? query.where(inArray(prWatches.status, statuses)) : query).all();
}

export function getPrWatchRow(db: Db, id: string): PrWatchRow | undefined {
  return db.select().from(prWatches).where(eq(prWatches.id, id)).get();
}

export function findPrWatchByUrl(db: Db, prUrl: string): PrWatchRow | undefined {
  return db.select().from(prWatches).where(eq(prWatches.prUrl, prUrl)).get();
}

/** One watcher per PR: a URL another chat already watches is left alone (null). */
export function insertPrWatch(
  db: Db,
  row: Pick<PrWatchRow, 'chatId' | 'subChatId' | 'prUrl' | 'status' | 'state'>,
): PrWatchRow | null {
  return db.insert(prWatches).values(row).onConflictDoNothing().returning().get() ?? null;
}

/** Writes only over the exact row a caller read, so a Stop or Resume in between always wins. */
export function updatePrWatchIfUnchanged(
  db: Db,
  read: Pick<PrWatchRow, 'id' | 'status' | 'state'>,
  patch: PrWatchPatch,
): boolean {
  const unchanged = and(
    eq(prWatches.id, read.id),
    eq(prWatches.status, read.status),
    eq(prWatches.state, read.state),
  );
  return db.update(prWatches).set(patch).where(unchanged).returning().all().length > 0;
}

/** Compare-and-set on status, for the user's Stop and Resume. */
export function updatePrWatch(
  db: Db,
  id: string,
  fromStatuses: PrWatchStatus[],
  patch: PrWatchPatch,
): boolean {
  const rows = db
    .update(prWatches)
    .set(patch)
    .where(and(eq(prWatches.id, id), inArray(prWatches.status, fromStatuses)))
    .returning({ id: prWatches.id })
    .all();
  return rows.length > 0;
}

/** Drops a link that turned out not to be the chat's own PR, if nothing changed it since. */
export function deletePendingPrWatch(db: Db, read: Pick<PrWatchRow, 'id' | 'state'>): void {
  db.delete(prWatches)
    .where(
      and(
        eq(prWatches.id, read.id),
        eq(prWatches.status, 'pending'),
        eq(prWatches.state, read.state),
      ),
    )
    .run();
}
