import { and, eq, gt, inArray, not, type SQL, type SQLWrapper, sql } from 'drizzle-orm';
import { type AnySQLiteColumn, union, unionAll } from 'drizzle-orm/sqlite-core';
import { fanOutItemChatRunIds, isPastFanOutLane } from '../../../flows/fan-out/sql';
import type { getDatabase } from '../../index';
import { flowRuns, nodeRuns, tasks } from '../../schema';

type Db = ReturnType<typeof getDatabase>;

type ChatLinkPath = '$.chatId' | '$.subChatId' | '$.outputs.chatId' | '$.outputs.subChatId';

/** A chat or sub-chat id from a JSON chat↔run link column. The drizzle/0110 expression indexes apply
 * only when a query repeats this exact expression, so the path is inlined, never bound. */
export function chatLinkId(column: AnySQLiteColumn, path: ChatLinkPath): SQL<string | null> {
  return sql<
    string | null
  >`(CASE WHEN json_valid(${column}) THEN json_extract(${column}, ${sql.raw(`'${path}'`)}) END)`;
}

/** A post-task run's trigger names the finished task's chat for `{{trigger.chatId}}`; that chat does
 * not own the run. The run links to it only once a step (e.g. Chat Reply) outputs the chat. */
export const triggerChatOwnsRun = sql`(CASE WHEN json_valid(${flowRuns.triggerContext}) THEN json_extract(${flowRuns.triggerContext}, '$._frinkTrigger') END) IS NOT 'post_task_trigger'`;

/** With `currentLanesOnly`, a link made inside a finished Fan Out item no longer counts. */
function currentLaneFilter(currentLanesOnly: boolean, nodeRunId: SQLWrapper): SQL | undefined {
  return currentLanesOnly ? not(isPastFanOutLane(nodeRunId)) : undefined;
}

/** Flow runs linked through the trigger, a node's outputs, or a task's result (a branch chat's only
 * link), as a UNION of index lookups. `ids` may be an outer column for correlated projections. */
export function linkedFlowRunIds(
  db: Db,
  key: 'chatId' | 'subChatId',
  ids: string[] | string | SQL,
  { currentLanesOnly = false }: { currentLanesOnly?: boolean } = {},
) {
  const matches = (expr: SQL<string | null>) =>
    Array.isArray(ids) ? inArray(expr, ids) : eq(expr, ids);
  return union(
    db
      .select({ id: flowRuns.id })
      .from(flowRuns)
      .where(and(matches(chatLinkId(flowRuns.triggerContext, `$.${key}`)), triggerChatOwnsRun)),
    db
      .select({ id: sql<string>`${nodeRuns.flowRunId}` })
      .from(nodeRuns)
      .where(
        and(
          matches(chatLinkId(nodeRuns.nodeOutput, `$.outputs.${key}`)),
          currentLaneFilter(currentLanesOnly, nodeRuns.id),
        ),
      ),
    db
      .select({ id: sql<string>`${tasks.flowRunId}` })
      .from(tasks)
      .where(
        and(
          matches(chatLinkId(tasks.result, `$.${key}`)),
          currentLaneFilter(currentLanesOnly, tasks.nodeRunId),
        ),
      ),
  );
}

/** Runs the sidebar folds into one group: batch members, and Fan Out runs that opened item chats.
 * UNION ALL, and `> ''` over IS NOT NULL, so SQLite searches the indexes instead of scanning runs. */
export const groupedRunIds = (db: Db) =>
  unionAll(
    db.select({ id: flowRuns.id }).from(flowRuns).where(gt(flowRuns.batchId, '')),
    db.select({ id: sql<string>`flow_run_id` }).from(sql`(${fanOutItemChatRunIds})`),
  );
