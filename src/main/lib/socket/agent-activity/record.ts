/** One display-only record per agent, workflow and command a chat started, folded at the frame
 * chokepoint so background agents stay visible after their turn. It never ends a wait. */

import { randomUUID } from 'node:crypto';
import type {
  SDKMessage,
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
  text,
  type WorkflowMember,
  workflowMembers,
} from './frames';
import { type Change, type ChatRecord, depthUnder, id, setInFlight } from './chat-record';
import { onRoster, onTaskNotification, settle, trimFinished } from './outcome';
import { schedulePublish, setAgentActivityReader } from './publish';
import { onAssistant, onToolProgress, onUser } from './steps';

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
  const existing = chat.agents.get(taskId);
  if (existing) return onKnownTaskStarted(chat, existing, frame, now);
  const runId = id(frame.run_id);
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

/** A task already listed starts: linked to its tool call if it has none yet, reopened if newer. */
function onKnownTaskStarted(
  chat: ChatRecord,
  entry: AgentActivity,
  frame: SDKTaskStartedMessage,
  now: number,
): Change {
  const linked = linkToolCall(chat, entry, frame);
  const runId = id(frame.run_id);
  if (!isNewerRun(runId, entry.runId)) return linked ? 'urgent' : 'none';
  reopen(chat, entry, runId, id(frame.session_id), now);
  return 'urgent';
}

/** A background task joins the live set before its task_started, and that set names no tool call:
 * the first task_started links the entry to the call that began it. True when it did. */
function linkToolCall(
  chat: ChatRecord,
  entry: AgentActivity,
  frame: SDKTaskStartedMessage,
): boolean {
  const toolCallId = id(frame.tool_use_id);
  if (!toolCallId || entry.toolCallId) return false;
  entry.toolCallId = toolCallId;
  if (entry.title === 'Untitled') entry.title = text(frame.description) ?? entry.title;
  chat.byToolUse.set(toolCallId, entry.id);
  chat.calls.delete(toolCallId);
  return true;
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

/** Files a workflow snapshot's agents under it, one entry per index; true when any started, ended
 * or changed state. */
function mergeMembers(
  chat: ChatRecord,
  workflow: AgentActivity,
  members: WorkflowMember[],
  now: number,
): boolean {
  let changed = false;
  const byIndex = membersByIndex(chat, workflow.id);
  for (const member of members) {
    const memberId = member.agentId ?? `${workflow.id}#${member.index}`;
    const existing = chat.agents.get(memberId);
    if (existing && FINAL_STATUSES.has(existing.status)) continue;
    const previous = byIndex.get(member.index);
    supersede(chat, previous, memberId);
    const startedAt = member.startedAt ?? existing?.startedAt ?? now;
    const entry: AgentActivity = {
      id: memberId,
      parentId: workflow.id,
      depth: workflow.depth + 1,
      kind: 'workflow-agent',
      status: member.status,
      title: member.label,
      model: member.model,
      prompt: member.prompt,
      phase: member.phase,
      memberIndex: member.index,
      sessionId: workflow.sessionId,
      startedAt,
      // The CLI moves this only between steps, never during one.
      lastActivityAt: member.lastProgressAt ?? startedAt,
      tool: null,
      lastStep: member.lastStep,
      steps: member.steps,
      result: member.result,
      error: member.error,
      unread: previous?.unread,
      ...(FINAL_STATUSES.has(member.status) && {
        endedAt: member.durationMs === undefined ? now : startedAt + member.durationMs,
      }),
    };
    chat.agents.set(memberId, entry);
    markWaiting(chat, entry);
    changed ||= existing?.status !== member.status;
  }
  return changed;
}

function membersByIndex(chat: ChatRecord, workflowId: string): Map<number, AgentActivity> {
  const byIndex = new Map<number, AgentActivity>();
  for (const entry of chat.agents.values()) {
    if (entry.parentId === workflowId && entry.memberIndex !== undefined) {
      byIndex.set(entry.memberIndex, entry);
    }
  }
  return byIndex;
}

/** A queued agent that starts, or a retry under a new agent id, takes its predecessor's place in
 * the list; the predecessor's calls in flight and end-of-turn mark are dropped. */
function supersede(chat: ChatRecord, previous: AgentActivity | undefined, nextId: string): void {
  if (!previous || previous.id === nextId) return;
  chat.agents = new Map(
    [...chat.agents].map(([key, entry]): [string, AgentActivity] => [
      key === previous.id ? nextId : key,
      entry,
    ]),
  );
  chat.inFlight.delete(previous.id);
  chat.finishing.delete(previous.id);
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

/** The main agent's tool calls whose agent still works, also once the call itself has returned. */
export function workingAgentCalls(subChatId: string): ReadonlySet<string> {
  const working = readAgentActivity(subChatId).agents.filter(
    ({ kind, status }) => kind === 'agent' && isLive(status),
  );
  return new Set(working.flatMap(({ toolCallId }) => toolCallId ?? []));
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
