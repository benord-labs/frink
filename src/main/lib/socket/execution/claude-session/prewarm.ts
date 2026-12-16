import { setTimeout as sleep } from 'node:timers/promises';
import type { Query } from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { runtimeFor } from '../../../../../shared/lib/ai-providers';
import type { ChatMode } from '../../../../../shared/types/chat-mode';
import type { ExecutionSettings } from '../../../../../shared/types/execution';
import { getBundledClaudeBinaryPath } from '../../../claude';
import { isValidSubChatIdForSessionPaths } from '../../../claude/session-plan-paths';
import { claudeErrorText } from '../../../claude/stream-classifiers';
import { getClaudeCodeTokenById, isResolvedCredential } from '../../../credentials';
import { getDatabase } from '../../../db';
import { getChatById, getChatWithProjectAccount } from '../../../db/repos/chats';
import { getNewChatAccountId } from '../../../db/repos/project-ai-accounts';
import { getProjectById } from '../../../db/repos/projects';
import { getSubChatById } from '../../../db/repos/sub-chats';
import { getLatestFlowTaskForSubChat } from '../../../db/repos/tasks';
import {
  type ClaudeSession,
  getSession,
  prewarmBlocker,
  queuePrewarm,
  retainSession,
  retireUnusedPrewarm,
  runPrewarm,
  takeQueuedPrewarm,
  yieldPrewarmInFlight,
} from '../../claude-session-registry';
import { hasWakeHold } from '../../claude-wake-hold';
import { executionAbortSources } from '../../executor';
import { getActiveExecution } from '../../streaming/execution-registry';
import { validateToolPermission } from '../../streaming/pending-permission/validate-tool-permission';
import { isAutoReviewSupported, resolveAutoReviewModes } from '../../streaming/plan-auto-approve';
import { resolveChatWorkspace } from '../chat-workspace';
import { healIdleMcpServers } from './mcp-heal';
import { computeClaudeSessionKey } from './session-key';
import { buildClaudeSessionSpec, prepareClaudeSpawn, spawnClaudeSession } from './session-spec';

type Db = ReturnType<typeof getDatabase>;
/** A chat its composer has not created yet: the project and the login it picked, if any. */
type NewChat = { projectId: string | null; accountId?: string };
type ChatRow = { id: string; name: string | null; projectId: string | null } & Parameters<
  typeof resolveChatWorkspace
>[1];
/** The chat a send would run, as the pre-warm reads it, or why it is not pre-warmed. */
type ChatRead =
  | { ok: false; skip: string }
  | {
      ok: true;
      chat: ChatRow;
      project: Awaited<ReturnType<typeof getProjectById>>;
      accountId: string | null | undefined;
      sessionId: string | null;
      rowMode: ChatMode;
    };
type PrewarmRequest = {
  chatId: string;
  subChatId: string;
  /** The send's pending mode intent; absent, the sub-chat row's mode, as a send resolves it. */
  mode?: ChatMode;
  settings?: ExecutionSettings;
  /** Set by a new chat's composer, whose ids `chats.create` gives the chat and its sub-chat. */
  newChat?: NewChat;
};

/** How long the app's one pre-warm waits for its CLI's MCP servers to connect. */
const PREWARM_START_TIMEOUT_MS = 60_000;
/** How often the pre-warm in flight asks its CLI whether an MCP server is still connecting. */
const MCP_STATUS_POLL_MS = 250;
/** The request each composer pre-warm spawned its CLI for: asking again unchanged keeps that CLI. */
const composerRequests = new WeakMap<ClaudeSession, string>();

/**
 * Spawn the opened chat's Claude CLI before its send and keep it idle, so turn 1 skips the CLI
 * and MCP startup: the send claims it when it asks for the same spawn. Ordinary Claude chats only;
 * resolves to the logged outcome.
 */
export async function prewarmClaudeSession(request: PrewarmRequest): Promise<string> {
  const { subChatId, newChat } = request;
  const composerBlocked = newChat ? await composerIdsBlocker(request) : null;
  // A composer asks again on focus, a remount or a change to what its first send carries: only a
  // change replaces its unused CLI.
  if (newChat && !composerBlocked && !servesComposer(request)) {
    retireUnusedPrewarm(subChatId, 'composer-changed');
  }
  const blocked =
    (!isValidSubChatIdForSessionPaths(subChatId) && 'invalid-id') ||
    composerBlocked ||
    (request.mode === 'debug' && 'debug') ||
    (getActiveExecution(subChatId) && 'active-execution') ||
    (hasWakeHold(subChatId) && 'held') ||
    composerAwarePrewarmBlocker(request);
  if (blocked === 'in-flight') {
    // A composer the user left for this chat stops holding the app's one pre-warm.
    yieldPrewarmInFlight(subChatId, 'composer-left');
    queuePrewarm(subChatId, () => prewarmClaudeSession(request));
  }
  const outcome = blocked
    ? `skipped:${blocked}`
    : await runPrewarm(subChatId, (spawned) => spawnPrewarm(request, spawned), !!newChat);
  log.info(`[Claude Session] prewarm sub=${subChatId} outcome=${outcome}`);
  if (!blocked) await takeQueuedPrewarm()?.();
  return outcome;
}

/** Why a composer's ids are not pre-warmed: a chat was already created from them, or the read of
 * that failed. */
async function composerIdsBlocker({ chatId, subChatId }: PrewarmRequest): Promise<string | null> {
  try {
    const db = getDatabase();
    const rows = await Promise.all([getChatById(db, chatId), getSubChatById(db, subChatId)]);
    return rows.some(Boolean) ? 'taken' : null;
  } catch (err) {
    log.warn(`[Claude Session] prewarm sub=${subChatId} failed:`, claudeErrorText(err));
    return 'failed';
  }
}

/** Whether the chat's CLI was pre-warmed for this very composer request. */
function servesComposer(request: PrewarmRequest): boolean {
  const session = getSession(request.subChatId);
  return session !== undefined && composerRequests.get(session) === JSON.stringify(request);
}

/** Like `prewarmBlocker`, except a composer's request behind its own pre-warm in flight waits to
 * replace it rather than being skipped. */
function composerAwarePrewarmBlocker({ subChatId, newChat }: PrewarmRequest): string | null {
  const blocker = prewarmBlocker(subChatId);
  return newChat && blocker === 'session' && !getSession(subChatId) ? 'in-flight' : blocker;
}

/** Spawn and retain the chat's CLI with the spec its send would build, resolving once its MCP
 * servers have connected: browsing chats starts one CLI's MCP servers at a time. */
async function spawnPrewarm(request: PrewarmRequest, spawned: () => void): Promise<string> {
  const inputsReadAt = new Date().toISOString();
  try {
    const spec = await buildPrewarmSpec(request);
    if (typeof spec === 'string') return `skipped:${spec}`;
    await prepareClaudeSpawn(spec);
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const keyParts = computeClaudeSessionKey(
      spec.options,
      spec.mcpServers,
      spec.login,
      spec.scope.chatId,
    );
    await spec.mcpConfig?.stage();
    let started: Promise<unknown> = Promise.resolve();
    let connected: Promise<void> = Promise.resolve();
    try {
      const session = spawnClaudeSession(spec, spec.options, keyParts, query, inputsReadAt);
      if (request.newChat) composerRequests.set(session, JSON.stringify(request));
      started = session.query.initializationResult().catch(() => {});
      // Retained at once, its servers are still connecting: the heal at retain finds none failed.
      connected = mcpServersSettled(session.query).then(() => healIdleMcpServers(session));
      retainSession(session, { prewarm: true });
    } finally {
      // The CLI has read its MCP config once it answers `initialize`: no frame comes before a send.
      void started.finally(() => spec.mcpConfig?.clear());
    }
    spawned();
    await connected;
    return 'spawned';
  } catch (err) {
    log.warn(`[Claude Session] prewarm sub=${request.subChatId} failed:`, claudeErrorText(err));
    return 'failed';
  }
}

/** Resolves once none of the CLI's MCP servers is still connecting, the CLI is closed, or the
 * start bound runs out. */
async function mcpServersSettled(query: Query): Promise<void> {
  const timedOut = sleep(PREWARM_START_TIMEOUT_MS, [], { ref: false });
  for (;;) {
    const servers = await Promise.race([query.mcpServerStatus(), timedOut]).catch(() => []);
    if (!servers.some(({ status }) => status === 'pending')) return;
    await sleep(MCP_STATUS_POLL_MS, undefined, { ref: false });
  }
}

/** The chat's project row: null for a general chat, undefined when its project is gone. */
async function projectOf(db: Db, projectId: string | null) {
  return projectId ? ((await getProjectById(db, projectId)) ?? undefined) : null;
}

/** A created chat as its send reads it: its row, project, login and conversation. */
async function savedChat(db: Db, { chatId, subChatId }: PrewarmRequest): Promise<ChatRead> {
  const [owner, subChat] = await Promise.all([
    getChatWithProjectAccount(db, chatId),
    getSubChatById(db, subChatId),
  ]);
  const chat = owner?.chat;
  if (!chat || subChat?.chatId !== chatId || chat.archivedAt) return { ok: false, skip: 'closed' };
  if (chat.taskId || (await getLatestFlowTaskForSubChat(db, subChatId))) {
    return { ok: false, skip: 'task-linked' };
  }
  const project = await projectOf(db, chat.projectId);
  if (project === undefined) return { ok: false, skip: 'closed' };
  // SAFETY: sub_chats.mode only ever holds a ChatMode.
  const rowMode = subChat.mode as ChatMode;
  const { sessionId } = subChat;
  return { ok: true, chat, project, accountId: owner.account?.id, sessionId, rowMode };
}

/** The chat `chats.create` inserts from the composer in the local work mode: in its project's
 * folder, stamped with the picked login or the project's default, with no conversation yet. */
async function composerChat(
  db: Db,
  { chatId }: PrewarmRequest,
  newChat: NewChat,
): Promise<ChatRead> {
  const project = await projectOf(db, newChat.projectId);
  if (project === undefined) return { ok: false, skip: 'closed' };
  const accountId = newChat.accountId ?? (await getNewChatAccountId(db, newChat.projectId));
  const worktreePath = project?.path ?? null;
  const chat = { id: chatId, name: null, projectId: newChat.projectId, worktreePath, branch: null };
  return { ok: true, chat, project, accountId, sessionId: null, rowMode: 'agent' };
}

/** The spec the chat's next send would spawn with, or why the chat is not pre-warmed. */
async function buildPrewarmSpec(request: PrewarmRequest) {
  const { chatId, subChatId, settings, newChat } = request;
  const db = getDatabase();
  const target = newChat ? await composerChat(db, request, newChat) : await savedChat(db, request);
  if (!target.ok) return target.skip;
  const { chat, project, accountId } = target;
  // A chat whose login was removed waits for the user's retry, never a default login.
  if (!accountId) return 'login-removed';
  const credential = await getClaudeCodeTokenById(accountId);
  if (!isResolvedCredential(credential) || runtimeFor(credential.type) !== 'claude') {
    return 'not-claude';
  }
  const mode = request.mode ?? target.rowMode;
  if (mode === 'debug') return 'debug';
  const workspace = await resolveChatWorkspace(project, chat, mode);
  const autoReview = isAutoReviewSupported(settings, credential.type);
  const { nativeAutoReview, planAutoReview } = resolveAutoReviewModes(autoReview, 'claude', mode);
  return buildClaudeSessionSpec({
    chatId,
    chatName: chat.name,
    subChatId,
    project,
    projectId: chat.projectId ?? '',
    projectPath: workspace.projectPath,
    permissionProjectPath: workspace.permissionProjectPath,
    projectConfigRoot: workspace.projectConfigRoot,
    mode,
    settings,
    storedCredential: credential,
    nativeAutoReview,
    planAutoReview,
    persistedSessionId: target.sessionId || undefined,
    claudeBinaryPath: getBundledClaudeBinaryPath(),
    dynamicChatMcpUrl: workspace.dynamicChatMcpUrl,
    multiProjectPrefix: workspace.multiProjectPrefix,
    sessionFlowBriefing: '',
    signalTaskId: null,
    isFlowExecutionTurn: false,
    flowPlanAutoApprove: false,
    validateToolPermission,
    abortSources: executionAbortSources,
  });
}
