import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { getDatabase } from '../../db';
import { batchStageRuns, batchStages } from '../../db/schema';
import type { ToolInput } from '../home/registry';
import { type Tab, toldByBot } from './origin';

// A Flow works in ordinary chats of its own, so each run the bot starts remembers which chat it came from.

const fields = z.record(z.string(), z.json());

/** What cannot be read stays as it is, for the tool to refuse. */
function markRun(run: ToolInput, { chatId, subChatId }: Tab): ToolInput {
  const context = fields.nullish().safeParse(run.triggerContext);
  if (!context.success) return run;
  const config = fields.catch({}).parse(context.data?._config);
  const _config = { ...config, startedFrom: { chatId, subChatId } };
  return { ...run, triggerContext: { ...context.data, _config } };
}

/** Marks the runs of a batch that was planned before, and has not begun. */
function markBatch(starter: Tab, batchId: string): void {
  const db = getDatabase();
  const stages = db
    .select({ id: batchStages.id })
    .from(batchStages)
    .where(eq(batchStages.batchId, batchId));
  const waiting = and(
    inArray(batchStageRuns.stageId, stages),
    eq(batchStageRuns.status, 'pending'),
  );
  for (const run of db.select().from(batchStageRuns).where(waiting).all()) {
    const { triggerContext } = markRun(run, starter);
    db.update(batchStageRuns).set({ triggerContext }).where(eq(batchStageRuns.id, run.id)).run();
  }
}

/** A chat calls a Flow tool: the same input, with where it came from when that chat works for the bot. */
export function noteStarter(tool: string, args: ToolInput, starter: Tab | null): ToolInput {
  const isStart = ['frink_flows_run', 'frink_flows_add_stage_runs', 'frink_flows_start_batch'];
  if (!starter || !isStart.includes(tool) || !toldByBot(starter)) return args;
  if (tool === 'frink_flows_run') return markRun(args, starter);
  if (tool === 'frink_flows_start_batch') {
    markBatch(starter, String(args.batchId));
    return args;
  }
  const runs = z.array(fields).safeParse(args.runs).data;
  return runs ? { ...args, runs: runs.map((run) => markRun(run, starter)) } : args;
}
