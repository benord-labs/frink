import { and, eq, inArray } from 'drizzle-orm';
import type { getDatabase } from '../../index';
import { type PrWatchStatus, prWatches } from '../../schema/pr-watches';

type Db = ReturnType<typeof getDatabase>;
export type PrWatchRow = typeof prWatches.$inferSelect;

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

/** Compare-and-set on status, so a Stop that lands mid-sweep is never overwritten. */
export function updatePrWatch(
  db: Db,
  id: string,
  fromStatuses: PrWatchStatus[],
  patch: Partial<Pick<PrWatchRow, 'status' | 'state' | 'snapshot'>>,
): boolean {
  const rows = db
    .update(prWatches)
    .set(patch)
    .where(and(eq(prWatches.id, id), inArray(prWatches.status, fromStatuses)))
    .returning({ id: prWatches.id })
    .all();
  return rows.length > 0;
}
