/**
 * Tasks Router (LOCAL SQLite, post-migration).
 *
 * All procedures back the local Drizzle repo at src/main/lib/db/repos/tasks.ts.
 * Renderer call sites consume DbTask camelCase rows — repo returns Drizzle
 * camelCase directly so no adapter layer is needed.
 *
 * UUID validators relaxed to non-empty string for cuid2 IDs.
 */

import { hostname } from 'node:os';
import { z } from 'zod';
import type { TaskChatReadyData } from '../../../../shared/types/task-chat-ready';
import { getDatabase } from '../../db';
import {
  countHeldFlowRuns,
  getWorkQueueOverviewCounts,
} from '../../db/repos/task-queries/work-queue-overview-counts';
import {
  completeDoneTasksForFlowRun,
  createTask,
  type DeleteTaskResult,
  deleteTaskDetailed,
  deleteTasksMatchingStatuses,
  getTaskById,
  getTaskCounts,
  listTasksWithProjectPaginated,
  startExecutionFromReviewDetailed,
  updateTaskStatus,
} from '../../db/repos/tasks';
import type { Task } from '../../db/schema';
import {
  isDispatchPending,
  listUndeliveredDispatches,
} from '../../task-executor/dispatch-registry';
import { getTaskPoller } from '../../task-poller';
import { cancelWorkQueueTask } from '../../tasks/cancel-work-queue-task';
import { publicProcedure, router } from '../index';
import { throwTaskMutationReason } from './task-refusals';
import { taskRecoveryProcedures } from './tasks-recovery';
import {
  getTaskWithRunOutcome,
  type TaskWithRunOutcome,
  taskSubChatProcedures,
  withStoppedTaskRecoveries,
} from './tasks-subchat';

export { type FlowRunRecoveries, recoverTask } from './tasks-recovery';

const taskSourceSchema = z.string().min(1).max(50);
const workQueueSectionSchema = z.enum(['attention', 'running']);
/** PERSISTED statuses — the only values a mutation may write to tasks.status. */
const taskStatusSchema = z.enum([
  'pending',
  'running',
  'plan_ready',
  'needs_attention',
  'done',
  'completed',
  'failed',
  'cancelled',
]);
/**
 * FILTERABLE statuses — the persisted set plus the statuses the queue only DERIVES
 * (repos/tasks.ts effectiveStatusExpr). Kept separate from `taskStatusSchema` on purpose: the work
 * queue must be able to ask for `interrupted`, but no mutation may ever write it as a real status.
 */
const taskFilterStatusSchema = z.enum([...taskStatusSchema.options, 'interrupted']);
const bulkDeleteTaskStatusSchema = z.enum([
  'pending',
  'plan_ready',
  'needs_attention',
  'done',
  'completed',
  'failed',
  'cancelled',
]);
const deleteMatchingInputSchema = z.object({
  statuses: z.array(bulkDeleteTaskStatusSchema).min(1),
});
const paginatedCursorSchema = z.object({ createdAt: z.string(), id: z.string() });

async function startFlowPlanExecution(db: ReturnType<typeof getDatabase>, taskId: string) {
  const { transitionFlowRun } = await import('../../flows/admission/runtime');
  const { startPlanExecutionCommand } = await import('../../flows/transitions');
  return transitionFlowRun(() => startPlanExecutionCommand(db, taskId, hostname()));
}

export const tasksRouter = router({
  ...taskSubChatProcedures,
  ...taskRecoveryProcedures,
  create: publicProcedure
    .input(
      z.object({
        projectId: z.string().min(1).optional().nullable(),
        description: z.string().min(1),
        source: taskSourceSchema.default('manual'),
        sourceId: z.string().optional().nullable(),
        requiresFilesystem: z.boolean().default(true),
      }),
    )
    .mutation(async ({ input }): Promise<Task> => {
      return createTask(getDatabase(), {
        projectId: input.projectId,
        description: input.description,
        source: input.source,
        sourceId: input.sourceId,
        requiresFilesystem: input.requiresFilesystem,
      });
    }),

  getById: publicProcedure
    .input(z.string().min(1))
    .query(async ({ input }): Promise<TaskWithRunOutcome | null> =>
      getTaskWithRunOutcome(getDatabase(), input),
    ),

  /** Dispatches a renderer missed while it was not listening; only still-running tasks. */
  listUndeliveredDispatches: publicProcedure.query(async (): Promise<TaskChatReadyData[]> => {
    const dispatches = listUndeliveredDispatches();
    const tasks = await Promise.all(dispatches.map((d) => getTaskById(getDatabase(), d.taskId)));
    // Re-check after the awaits: a send that landed meanwhile must not be handed out again.
    return dispatches.filter(
      (d, i) => tasks[i]?.status === 'running' && isDispatchPending(d.subChatId, d.taskId),
    );
  }),

  updateStatus: publicProcedure
    .input(
      z.object({
        taskId: z.string().min(1),
        status: taskStatusSchema,
        result: z.unknown().optional(),
      }),
    )
    .mutation(async ({ input }): Promise<Task | null> => {
      const task = await updateTaskStatus(getDatabase(), input.taskId, input.status, {
        result: input.result,
        executedBy: hostname(),
      });
      return task;
    }),

  complete: publicProcedure
    .input(z.object({ taskId: z.string().min(1), result: z.unknown().optional() }))
    .mutation(async ({ input }): Promise<Task | null> => {
      const task = await updateTaskStatus(getDatabase(), input.taskId, 'completed', {
        result: input.result,
        executedBy: hostname(),
      });
      // Accepting a flow task accepts the whole run: sibling `done` rows must flip too, or the
      // queue's representative pick keeps surfacing the flow as Ready for review.
      if (task?.flowRunId) await completeDoneTasksForFlowRun(getDatabase(), task.flowRunId);
      return task;
    }),

  fail: publicProcedure
    .input(z.object({ taskId: z.string().min(1), error: z.string().optional() }))
    .mutation(async ({ input }): Promise<Task | null> => {
      const task = await updateTaskStatus(getDatabase(), input.taskId, 'failed', {
        result: input.error === undefined ? {} : { error: input.error },
        executedBy: hostname(),
      });
      return task;
    }),

  markForReview: publicProcedure
    .input(
      z.object({
        taskId: z.string().min(1),
        chatId: z.string().optional(),
        summary: z.string().optional(),
      }),
    )
    .mutation(async ({ input }): Promise<Task | null> => {
      const result: Record<string, string> = {};
      if (input.chatId !== undefined) result.chatId = input.chatId;
      if (input.summary !== undefined) result.summary = input.summary;
      const task = await updateTaskStatus(getDatabase(), input.taskId, 'plan_ready', {
        result,
        executedBy: hostname(),
      });
      return task;
    }),

  startExecution: publicProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .mutation(async ({ input }): Promise<Task | null> => {
      const db = getDatabase();
      const existing = await getTaskById(db, input.taskId);
      // A Flow task's admission check and its write commit together, so a release cannot land
      // between them. A task with no Flow must not wait behind admission work.
      const { task, reason } = existing?.flowRunId
        ? await startFlowPlanExecution(db, input.taskId)
        : await startExecutionFromReviewDetailed(db, input.taskId, hostname());
      if (!task) {
        throwTaskMutationReason(reason, {
          notFound: 'Task not found',
          invalidState: 'Only reviewed plans can be started',
          fallback: 'Could not start execution',
        });
      }
      return task;
    }),

  listPaginated: publicProcedure
    .input(
      z
        .object({
          status: taskFilterStatusSchema.optional(),
          statuses: z.array(taskFilterStatusSchema).min(1).optional(),
          limit: z.number().min(1).max(200).default(50),
          cursor: paginatedCursorSchema.nullable().optional(),
          // Work queue collapses a multi-agent flow to one item; other callers omit it.
          collapseByFlow: z.boolean().optional(),
          workQueueSection: workQueueSectionSchema.optional(),
        })
        .refine((v) => !(v.status && v.statuses?.length), {
          message: 'Use either status or statuses, not both',
          path: ['statuses'],
        })
        .refine((v) => !(v.workQueueSection && (v.status || v.statuses?.length)), {
          message: 'Work Queue section cannot be combined with status filters',
          path: ['workQueueSection'],
        }),
    )
    .query(async ({ input }) => {
      const db = getDatabase();
      const page = await listTasksWithProjectPaginated(db, {
        status: input.status,
        statuses: input.statuses,
        limit: input.limit,
        cursor: input.cursor ?? null,
        collapseByFlow: input.collapseByFlow,
        workQueueSection: input.workQueueSection,
      });
      return { ...page, items: await withStoppedTaskRecoveries(db, page.items) };
    }),

  listCounts: publicProcedure
    .input(z.object({ collapseByFlow: z.boolean().optional() }).optional())
    .query(async ({ input }) => {
      const db = getDatabase();
      const counts = await getTaskCounts(db, { collapseByFlow: input?.collapseByFlow });
      // The sidebar's Inbox badge: runs held for Start have no task row to count.
      return { ...counts, inbox: await countHeldFlowRuns(db) };
    }),

  workQueueOverviewCounts: publicProcedure.query(async () =>
    getWorkQueueOverviewCounts(getDatabase()),
  ),

  delete: publicProcedure
    .input(z.string().min(1))
    .mutation(async ({ input: taskId }): Promise<DeleteTaskResult> =>
      deleteTaskDetailed(getDatabase(), taskId),
    ),

  cancel: publicProcedure
    .input(z.string().min(1))
    .mutation(async ({ input: taskId }): Promise<Task | null> => {
      const { task, reason } = await cancelWorkQueueTask(getDatabase(), taskId);
      if (!task) {
        throwTaskMutationReason(reason, {
          notFound: 'Task not found',
          invalidState: 'Task cannot be cancelled in its current status',
          fallback: 'Could not cancel task',
        });
      }
      return task;
    }),

  deleteMatching: publicProcedure
    .input(deleteMatchingInputSchema)
    .mutation(async ({ input }): Promise<{ deletedCount: number }> => {
      const count = await deleteTasksMatchingStatuses(getDatabase(), input.statuses);
      return { deletedCount: count };
    }),

  // === Poller Control (unchanged: poller singleton owns its lifecycle) ===

  pausePoller: publicProcedure.mutation(async () => {
    const poller = getTaskPoller();
    poller.pause();
    return { success: true };
  }),

  resumePoller: publicProcedure.mutation(async () => {
    const poller = getTaskPoller();
    poller.resume();
    return { success: true };
  }),
});
