/** One display-only record per agent, workflow and command a chat started, folded at the frame
 * chokepoint so background agents stay visible after their turn. It never ends a wait. */

import { randomUUID } from 'node:crypto';
import type {
  SDKBackgroundTasksChangedMessage,
  SDKMessage,
  SDKTaskNotificationMessage,
  SDKTaskProgressMessage,
  SDKTaskStartedMessage,
  SDKTaskUpdatedMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AgentActivity,
  AgentActivityPayload,
  AgentActivityStatus,
} from '../../../../shared/types/wake-hold/agent-activity';
import { captureMainException } from '../../sentry/init';
import {
  acceptsRun,
  FINAL_STATUSES,
  isLive,
  isNewerRun,
  kindOf,
  MAX_PROMPT,
  MAX_RESULT,
  text,
  type WorkflowMember,
  workflowMembers,
} from './frames';
import { type Change, type ChatRecord, id, setInFlight } from './chat-record';
import { schedulePublish, setAgentActivityReader } from './publish';
import { onAssistant, onToolProgress, onUser } from './steps';

/** Finished entries kept per sub-chat; live ones are never dropped. */
const MAX_ENTRIES = 50;
const BACKGROUND_KINDS: ReadonlySet<string> = new Set(['command', 'watcher', 'background-task']);

const chats = new Map<string, ChatRecord>();
let resolveChatId: (subChatId: string) => string | null = () => null;

/** Injected at boot so this module stays IO-free: which chat a sub-chat belongs to. */
export function setAgentActivityChatResolver(fn: (subChatId: string) => string | null): void {
  resolveChatId = fn;
}

function chatOf(subChatId: string): ChatRecord {
  let chat = chats.get(subChatId);
  if (!chat) {
    chat = {
      chatId: null,
      rev: 0,
      agents: new Map(),
      byToolUse: new Map(),
      calls: new Map(),
      inFlight: new Map(),
      relays: new Map(),
      ignored: new Set(),
      finishing: new Set(),
      requests: new Map(),
    };
    chats.set(subChatId, chat);
  }
  return chat;
}

/** Observe one SDK frame. Total: this runs inside the frame chokepoint, where a throw would read as
 * the stream dying. */
export function noteAgentActivityFrame(
  subChatId: string,
  frame: SDKMessage,
  now = Date.now(),
): void {
  try {
    const chat = chatOf(subChatId);
    const change = route(chat, frame, now);
    if (change === 'none') return;
    chat.rev += 1;
    schedulePublish(subChatId, change === 'urgent');
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'note-frame' });
  }
}

function route(chat: ChatRecord, frame: SDKMessage, now: number): Change {
  if (frame.type === 'system') {
    if (frame.subtype === 'task_started') return onTaskStarted(chat, frame, now);
    if (frame.subtype === 'task_progress') return onTaskProgress(chat, frame, now);
    if (frame.subtype === 'task_updated') return onTaskUpdated(chat, frame, now);
    if (frame.subtype === 'task_notification') return onTaskNotification(chat, frame, now);
    if (frame.subtype === 'background_tasks_changed') return onRoster(chat, frame, now);
    return 'none';
  }
  if (frame.type === 'tool_progress') return onToolProgress(chat, frame, now);
  if (frame.type === 'assistant') return onAssistant(chat, frame, now);
  if (frame.type === 'user') return onUser(chat, frame, now);
  return 'none';
}

function onTaskStarted(chat: ChatRecord, frame: SDKTaskStartedMessage, now: number): Change {
  const taskId = id(frame.task_id);
  const kind = kindOf(frame.task_type, frame.subagent_type);
  if (!taskId || !kind || frame.ambient || frame.skip_transcript) return 'none';
  const runId = id(frame.run_id);
  const existing = chat.agents.get(taskId);
  if (existing) {
    if (!isNewerRun(runId, existing.runId)) return 'none';
    reopen(chat, existing, runId, id(frame.session_id), now);
    return 'urgent';
  }
  const toolCallId = id(frame.tool_use_id);
  const call = toolCallId ? chat.calls.get(toolCallId) : undefined;
  const parentId = id(frame.parent_task_id);
  const spawnDepth = frame.spawn_depth;
  const entry: AgentActivity = {
    id: taskId,
    runId,
    parentId,
    depth: spawnDepth === undefined ? depthUnder(chat, parentId) : Math.max(0, spawnDepth - 1),
    kind,
    status: 'running',
    title:
      (kind === 'workflow' ? text(frame.workflow_name) : undefined) ??
      text(frame.description) ??
      call?.title ??
      'Untitled',
    name: call?.name,
    role: text(frame.subagent_type),
    prompt: text(frame.prompt, MAX_PROMPT) ?? call?.prompt,
    toolCallId,
    sessionId: id(frame.session_id),
    startedAt: now,
    lastActivityAt: now,
    tool: null,
  };
  if (frame.is_backgrounded !== undefined) entry.backgrounded = frame.is_backgrounded;
  chat.agents.set(taskId, entry);
  markWaiting(chat, entry);
  if (toolCallId) {
    chat.byToolUse.set(toolCallId, taskId);
    chat.calls.delete(toolCallId);
  }
  trimFinished(chat);
  return 'urgent';
}

function depthUnder(chat: ChatRecord, parentId: string | undefined): number {
  const parent = parentId ? chat.agents.get(parentId) : undefined;
  return parent ? parent.depth + 1 : 0;
}

function reopen(
  chat: ChatRecord,
  entry: AgentActivity,
  runId: string | undefined,
  sessionId: string | undefined,
  now: number,
): void {
  Object.assign(entry, {
    runId,
    sessionId,
    status: 'running',
    startedAt: now,
    lastActivityAt: now,
  });
  for (const key of ['endedAt', 'result', 'error', 'retry'] as const) delete entry[key];
  chat.finishing.delete(entry.id);
  setInFlight(chat, entry, null);
}

function onTaskProgress(chat: ChatRecord, frame: SDKTaskProgressMessage, now: number): Change {
  const entry = chat.agents.get(frame.task_id);
  if (!entry || !acceptsRun(entry, id(frame.run_id))) return 'none';
  const summary = text(frame.summary);
  if (summary && summary !== entry.summary?.text) entry.summary = { text: summary, at: now };
  entry.steps = frame.usage.tool_uses;
  const members = workflowMembers(frame);
  return members && mergeMembers(chat, entry, members, now) ? 'urgent' : 'quiet';
}

/** Files a workflow snapshot's agents under it; true when any started, ended or changed state. */
function mergeMembers(
  chat: ChatRecord,
  workflow: AgentActivity,
  members: WorkflowMember[],
  now: number,
): boolean {
  let changed = false;
  for (const member of members) {
    const memberId = member.agentId ?? `${workflow.id}#${member.index}`;
    const existing = chat.agents.get(memberId);
    if (existing && FINAL_STATUSES.has(existing.status)) continue;
    const startedAt = member.startedAt ?? existing?.startedAt ?? now;
    chat.agents.set(memberId, {
      id: memberId,
      parentId: workflow.id,
      depth: workflow.depth + 1,
      kind: 'workflow-agent',
      status: member.status,
      title: member.label,
      model: member.model,
      prompt: member.prompt,
      phase: member.phase,
      sessionId: workflow.sessionId,
      startedAt,
      // The CLI moves this only between steps, never during one.
      lastActivityAt: member.lastProgressAt ?? startedAt,
      tool: null,
      lastStep: member.lastStep,
      steps: member.steps,
      result: member.result,
      error: member.error,
      ...(FINAL_STATUSES.has(member.status) && {
        endedAt: member.durationMs === undefined ? now : startedAt + member.durationMs,
      }),
    });
    changed ||= existing?.status !== member.status;
  }
  return changed;
}

type UpdatedStatus = NonNullable<SDKTaskUpdatedMessage['patch']['status']>;
const UPDATED_STATUS: Record<UpdatedStatus, AgentActivityStatus> = {
  pending: 'queued',
  running: 'running',
  paused: 'paused',
  completed: 'done',
  failed: 'failed',
  killed: 'stopped',
};

function onTaskUpdated(chat: ChatRecord, frame: SDKTaskUpdatedMessage, now: number): Change {
  const entry = chat.agents.get(frame.task_id);
  const { patch } = frame;
  if (!entry || !acceptsRun(entry, id(frame.run_id))) return 'none';
  entry.lastActivityAt = now;
  if (patch.is_backgrounded !== undefined) entry.backgrounded = patch.is_backgrounded;
  const error = text(patch.error);
  if (error) entry.error = error;
  const status = patch.status ? UPDATED_STATUS[patch.status] : undefined;
  if (!status || status === entry.status) return 'quiet';
  settle(chat, entry, status, patch.end_time ?? now);
  return 'urgent';
}

const NOTIFIED_STATUS: Record<SDKTaskNotificationMessage['status'], AgentActivityStatus> = {
  completed: 'done',
  failed: 'failed',
  stopped: 'stopped',
};

function onTaskNotification(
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
function settle(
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
function onRoster(chat: ChatRecord, frame: SDKBackgroundTasksChangedMessage, now: number): Change {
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

/** Drops the oldest finished entries past the cap; live ones always stay. */
function trimFinished(chat: ChatRecord): void {
  let excess = chat.agents.size - MAX_ENTRIES;
  for (const [entryId, entry] of chat.agents) {
    if (excess <= 0) return;
    if (isLive(entry.status)) continue;
    chat.agents.delete(entryId);
    excess -= 1;
  }
}

/** The session went away: anything still live is marked ended, with no outcome claimed. */
export function endAgentActivity(subChatId: string): void {
  const chat = chats.get(subChatId);
  if (!chat) return;
  let changed = false;
  const now = Date.now();
  for (const entry of chat.agents.values()) {
    if (!isLive(entry.status)) continue;
    Object.assign(entry, { status: 'ended', endedAt: now, tool: null });
    changed = true;
  }
  chat.inFlight.clear();
  chat.calls.clear();
  chat.relays.clear();
  if (!changed) return;
  chat.rev += 1;
  schedulePublish(subChatId, true);
}

/** Hides the Stop hook's finished followers. Never throws (called from a hook). */
export function ignoreAgentActivity(subChatId: string, ids: ReadonlySet<string>): void {
  try {
    const chat = chatOf(subChatId);
    const before = chat.ignored.size;
    for (const taskId of ids) chat.ignored.add(taskId);
    if (chat.ignored.size === before) return;
    chat.rev += 1;
    schedulePublish(subChatId, true);
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'ignore' });
  }
}

export function readAgentActivity(subChatId: string): AgentActivityPayload {
  const chat = chats.get(subChatId);
  if (!chat) return { subChatId, chatId: null, rev: 0, agents: [] };
  chat.chatId ??= lookUpChatId(subChatId);
  const agents = [...chat.agents.values()]
    .filter((entry) => !chat.ignored.has(entry.id))
    .map((entry) => structuredClone(entry));
  return { subChatId, chatId: chat.chatId, rev: chat.rev, agents };
}

function lookUpChatId(subChatId: string): string | null {
  try {
    return resolveChatId(subChatId);
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'chat-id' });
    return null;
  }
}

/** Whether `taskId` is a background command (or watcher) of this sub-chat that is still running. */
export function isLiveCommand(subChatId: string, taskId: string): boolean {
  const entry = chats.get(subChatId)?.agents.get(taskId);
  return Boolean(
    entry && (entry.kind === 'command' || entry.kind === 'watcher') && isLive(entry.status),
  );
}

/** Agents a hook can reach: the ones that run inside this chat's own session. */
const MESSAGEABLE: ReadonlySet<string> = new Set(['agent', 'workflow-agent']);

/** Queues the user's message for a running agent; false when it can't take one. */
export function queueAgentMessage(
  subChatId: string,
  agentId: string,
  text: string,
  now = Date.now(),
): boolean {
  const chat = chats.get(subChatId);
  const entry = chat?.agents.get(agentId);
  if (!chat || !entry || !MESSAGEABLE.has(entry.kind) || !isLive(entry.status)) return false;
  entry.unread = [...(entry.unread ?? []), { id: randomUUID(), text, at: now }];
  chat.rev += 1;
  schedulePublish(subChatId, true);
  return true;
}

/** Hands an agent the messages waiting for it, once. Never throws (called from a hook). */
export function takeAgentMessages(subChatId: string, agentId: string): string[] {
  try {
    const chat = chats.get(subChatId);
    const entry = chat?.agents.get(agentId);
    if (!chat || !entry?.unread?.length || chat.finishing.has(agentId)) return [];
    const taken = withinBudget(entry.unread);
    entry.unread = entry.unread.slice(taken.length);
    if (entry.unread.length === 0) delete entry.unread;
    chat.rev += 1;
    schedulePublish(subChatId, true);
    return taken.map((message) => message.text);
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'take-messages' });
    return [];
  }
}

/** The CLI swaps hook context over 10,000 characters for a file preview, so one hand-over stays
 * under it; the rest waits for the agent's next step. */
const CONTEXT_BUDGET = 8_000;

function withinBudget<T extends { text: string }>(messages: readonly T[]): T[] {
  let used = 0;
  const taken: T[] = [];
  for (const message of messages) {
    used += message.text.length;
    if (taken.length > 0 && used > CONTEXT_BUDGET) break;
    taken.push(message);
  }
  return taken;
}

/** A permission card opened or closed for one of this chat's agents. Never throws (called from the
 * permission broker); a card no agent asked for is the main agent's and changes nothing here. */
export function noteAgentRequest(
  subChatId: string,
  agentId: string | undefined,
  requestId: string,
  open: boolean,
): void {
  try {
    const chat = chatOf(subChatId);
    const owner = open ? agentId : chat.requests.get(requestId);
    if (!owner) return;
    if (open) chat.requests.set(requestId, owner);
    else chat.requests.delete(requestId);
    // The card can open before the agent's own first frame is read; it is marked when it appears.
    const entry = chat.agents.get(owner);
    if (!entry || !markWaiting(chat, entry)) return;
    chat.rev += 1;
    schedulePublish(subChatId, true);
  } catch (error) {
    captureMainException(error, { surface: 'agent-activity', stage: 'note-request' });
  }
}

/** Syncs an entry's mark with the cards open for it; true when it changed. */
function markWaiting(chat: ChatRecord, entry: AgentActivity): boolean {
  const waiting = isLive(entry.status) && [...chat.requests.values()].includes(entry.id);
  if (Boolean(entry.waitingOnYou) === waiting) return false;
  if (waiting) entry.waitingOnYou = true;
  else delete entry.waitingOnYou;
  return true;
}

/** Boot pull for a renderer that reloaded: the list is otherwise only pushed on a change. */
export function listAgentActivity(): AgentActivityPayload[] {
  return [...chats.keys()].map(readAgentActivity).filter((payload) => payload.agents.length > 0);
}

setAgentActivityReader(readAgentActivity);

export function __resetAgentActivityForTest(): void {
  chats.clear();
  resolveChatId = () => null;
}
