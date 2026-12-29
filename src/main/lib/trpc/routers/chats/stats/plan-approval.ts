import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { type PlanMessageLike, planEpochDecision } from '../../../../../../shared/types';
import { getDatabase } from '../../../../db';
import { findNewestInTranscript } from '../../../../db/repos/sub-chat-messages';
import { subChats as subChatsTable } from '../../../../db/schema';
import { publicProcedure, router } from '../../../index';

/** Each plan chat's last scan, and the `updated_at` it was read at: the sidebar polls every one. */
const lastScans = new Map<string, { updatedAt: number; open: boolean }>();

/** Whether this Plan-mode conversation holds a plan that waits for Approve. */
export function isPlanOpen(
  db: ReturnType<typeof getDatabase>,
  subChatId: string,
  updatedAt: number,
): boolean {
  const last = lastScans.get(subChatId);
  if (last?.updatedAt === updatedAt) return last.open;
  const open =
    findNewestInTranscript(db, subChatId, (message) =>
      // SAFETY: a stored message has the role and typed parts that planEpochDecision reads.
      planEpochDecision(message as PlanMessageLike),
    ) === true;
  // updated_at holds whole seconds, so a write later in the same second would go unseen.
  if (Date.now() - updatedAt >= 2000) lastScans.set(subChatId, { updatedAt, open });
  return open;
}

/**
 * Phase 1 local-first migration: pending plan-approval scanning runs against local SQLite.
 */
export const planApprovalRouter = router({
  getPendingPlanApprovals: publicProcedure
    .input(z.object({ chatIds: z.array(z.string()).optional() }))
    .query(async ({ input }) => {
      const chatIds = [...new Set(input.chatIds ?? [])];
      if (chatIds.length === 0) return [];

      const db = getDatabase();
      const rows = await db
        .select({
          id: subChatsTable.id,
          chatId: subChatsTable.chatId,
          updatedAt: subChatsTable.updatedAt,
        })
        .from(subChatsTable)
        .where(and(eq(subChatsTable.mode, 'plan'), inArray(subChatsTable.chatId, chatIds)));

      const pendingApprovals: Array<{ subChatId: string; chatId: string }> = [];

      for (const row of rows) {
        if (!row.id || !row.chatId) continue;
        if (isPlanOpen(db, row.id, row.updatedAt?.getTime() ?? Date.now()))
          pendingApprovals.push({ subChatId: row.id, chatId: row.chatId });
      }

      return pendingApprovals;
    }),
});
