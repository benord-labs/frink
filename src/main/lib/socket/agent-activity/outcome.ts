/** How record entries end: the CLI's notifications and its live-task roster settle them, and
 * finished history is capped. */

import type {
  SDKBackgroundTasksChangedMessage,
  SDKTaskNotificationMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AgentActivity,
  AgentActivityStatus,
} from '../../../../shared/types/wake-hold/agent-activity';
import { acceptsRun, isLive, kindOf, MAX_RESULT, text } from './frames';
import { type Change, type ChatRecord, depthUnder, id, setInFlight } from './chat-record';

/** Finished top-level items kept per sub-chat; live ones are never dropped. */
const MAX_ENTRIES = 50;
const BACKGROUND_KINDS: ReadonlySet<string> = new Set(['command', 'watcher', 'background-task']);

const NOTIFIED_STATUS: Record<SDKTaskNotificationMessage['status'], AgentActivityStatus> = {
  completed: 'done',
  failed: 'failed',
  stopped: 'stopped',
};

export function onTaskNotification(
  chat: ChatRecord,
  frame: SDKTaskNotificationMessage,
  now: number,
): Change {
  const entry = chat.agents.get(frame.task_id);
  const status = NOTIFIED_STATUS[frame.status];
  if (!entry || !status || !acceptsRun(entry, id(frame.run_id))) return 'none';
  const summary = text(frame.summary, MAX_RESULT);
  if (summary && status === 'done') entry.result = summary;
  if (summary && status === 'failed') entry.error ??= summary;
  if (frame.usage) entry.steps = frame.usage.tool_uses;
  entry.lastActivityAt = now;
  settle(chat, entry, status, now);
  return 'urgent';
}

/** Moves an entry to `status`; a workflow that settles takes its unfinished agents with it. */
export function settle(
  chat: ChatRecord,
  entry: AgentActivity,
  status: AgentActivityStatus,
  at: number,
): void {
  entry.status = status;
  if (isLive(status)) return;
  delete entry.waitingOnYou;
  entry.endedAt = at;
  delete entry.retry;
  setInFlight(chat, entry, null);
  if (entry.kind !== 'workflow') return;
  for (const member of chat.agents.values()) {
    if (member.parentId !== entry.id || !isLive(member.status)) continue;
    member.status = status === 'stopped' ? 'stopped' : 'ended';
    member.endedAt = at;
  }
}

/** The CLI's full set of live background tasks. Creates rows for tasks first seen here, and marks a
 * command that left the set as ended until its notification says how it ended. */
export function onRoster(
  chat: ChatRecord,
  frame: SDKBackgroundTasksChangedMessage,
  now: number,
): Change {
  let change: Change = 'none';
  const live = new Set<string>();
  for (const task of frame.tasks) {
    const taskId = id(task.task_id);
    const kind = kindOf(task.task_type, task.subagent_type);
    if (!taskId || !kind || task.ambient) continue;
    live.add(taskId);
    if (chat.agents.has(taskId)) continue;
    const parentId = id(task.parent_task_id);
    chat.agents.set(taskId, {
      id: taskId,
      runId: id(task.run_id),
      parentId,
      depth: depthUnder(chat, parentId),
      kind,
      status: 'running',
      title: text(task.description) ?? 'Untitled',
      role: text(task.subagent_type),
      sessionId: id(frame.session_id),
      startedAt: now,
      lastActivityAt: now,
      tool: null,
      backgrounded: true,
    });
    change = 'urgent';
  }
  for (const entry of chat.agents.values()) {
    if (!BACKGROUND_KINDS.has(entry.kind) || !isLive(entry.status) || live.has(entry.id)) continue;
    entry.status = 'ended';
    entry.endedAt = now;
    change = 'urgent';
  }
  if (change === 'urgent') trimFinished(chat);
  return change;
}

/** Drops the oldest finished top-level items past the cap, each with everything filed beneath it, so
 * a workflow goes with its agents; live ones always stay. */
export function trimFinished(chat: ChatRecord): void {
  const finished = [...chat.agents.values()].filter(
    (entry) => !isLive(entry.status) && !chat.agents.has(entry.parentId ?? ''),
  );
  for (const entry of finished.slice(0, -MAX_ENTRIES)) dropFinished(chat, entry.id);
}

function dropFinished(chat: ChatRecord, entryId: string): void {
  chat.agents.delete(entryId);
  for (const child of chat.agents.values()) {
    if (child.parentId === entryId && !isLive(child.status)) dropFinished(chat, child.id);
  }
}
