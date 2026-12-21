import { z } from 'zod';
import { getDatabase } from '../../../../db';
import { getPreference, setPreference } from '../../../../db/repos/composer-settings';
import { listPrWatchRows, type PrWatchRow } from '../../../../db/repos/pr-watches';
import {
  AUTO_WATCH_PREFERENCE,
  getPrWatcher,
  parseSnapshot,
} from '../../../../git/github/pr-watch';
import { broadcastToRenderer } from '../../../../socket/client';
import { publicProcedure, router } from '../../../index';

/** A just-linked PR stays hidden until a read shows it is the chat's own. */
function isVisible(
  row: PrWatchRow,
): row is PrWatchRow & { status: Exclude<PrWatchRow['status'], 'pending'> } {
  return row.status !== 'pending';
}

/** Pull requests Frink watches for chats; every window and the sidebar refetch on `pr-watch:changed`. */
export const prWatchRouter = router({
  listPrWatches: publicProcedure.query(() =>
    listPrWatchRows(getDatabase())
      .filter(isVisible)
      .map((row) => ({
        id: row.id,
        chatId: row.chatId,
        prUrl: row.prUrl,
        status: row.status,
        snapshot: parseSnapshot(row.snapshot),
      })),
  ),

  setPrWatch: publicProcedure
    .input(z.object({ id: z.string().min(1), watching: z.boolean() }))
    .mutation(({ input }) => getPrWatcher().setWatching(input.id, input.watching)),

  getPrAutoWatch: publicProcedure.query(
    () => getPreference<boolean>(getDatabase(), AUTO_WATCH_PREFERENCE) !== false,
  ),

  setPrAutoWatch: publicProcedure.input(z.boolean()).mutation(({ input }) => {
    setPreference(getDatabase(), AUTO_WATCH_PREFERENCE, input);
    broadcastToRenderer('pr-watch:changed', {});
  }),
});
