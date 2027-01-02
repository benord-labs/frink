import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import type { getDatabase } from '../index';
import { type Chat, chats, type NewChat, type SubChat, subChats } from '../schema';
import { inChatLists, notABotChat } from '../schema/bot-jobs';
import { notInAFolder } from '../schema/chat-folders';
import { notASubAgent } from '../schema/sub-agents';
import { createId } from '../utils';
import { copyChatFolder, fileChats } from './chat-folders';
import { copyChatLinks, settleLinksAfterMove } from './chat-linked-projects';
import { assertProjectNotBeingDeleted } from './projects';
import { getAiAccountType, getChatAiAccount, getNewChatAccountId } from './project-ai-accounts';
import { unarchiveSubAgentChats } from './sub-agents';
import { copyTranscript } from './sub-chat-messages';
import { createSubChat, listSubChatsByChat } from './sub-chats';
import {
  type ArchiveChatResult,
  archiveChatCancellingLinkedTasks,
} from './task-queries/chat-archive-tasks';

type Db = ReturnType<typeof getDatabase>;

/** Local chats, as Drizzle rows; routers/chats/map-chat-response.ts maps them for the renderer. */

/** A new chat's login (the given one, else project override, else default) and its provider. */
async function newChatStamp(db: Db, projectId: string | null, accountId?: string | null) {
  const id = accountId ?? (await getNewChatAccountId(db, projectId));
  return { accountId: id, provider: (id && (await getAiAccountType(db, id))) || 'claude-code' };
}

export async function createChat(db: Db, input: NewChat): Promise<Chat> {
  const stamp = await newChatStamp(db, input.projectId ?? null, input.accountId);
  const [row] = await db
    .insert(chats)
    .values({ ...input, ...stamp })
    .returning();
  return row;
}

export async function getChatById(db: Db, id: string): Promise<Chat | null> {
  const [row] = await db.select().from(chats).where(eq(chats.id, id)).limit(1);
  return row ?? null;
}

/** Non-archived chats for a project (or null = "general / no project"), newest first. */
export async function listChatsForProject(db: Db, projectId: string | null): Promise<Chat[]> {
  return db
    .select()
    .from(chats)
    .where(
      and(
        projectId === null ? isNull(chats.projectId) : eq(chats.projectId, projectId),
        inChatLists,
      ),
    )
    .orderBy(desc(chats.updatedAt), desc(chats.id));
}

/** Non-archived chats across all projects (and null/general), newest first. */
export async function listAllChats(db: Db): Promise<Chat[]> {
  return db.select().from(chats).where(inChatLists).orderBy(desc(chats.updatedAt), desc(chats.id));
}

/** Archived chats across all projects (and null/general), most recently archived first. */
export async function listAllArchivedChats(db: Db): Promise<Chat[]> {
  // id desc as the tie-break: same-millisecond archives (batch ops) would otherwise return in an
  // unstable order and shuffle the list between refetches. Mirrors listAllChats.
  return db
    .select()
    .from(chats)
    .where(and(isNotNull(chats.archivedAt), notABotChat, notASubAgent))
    .orderBy(desc(chats.archivedAt), desc(chats.id));
}

/**
 * Count of non-archived chats grouped by project_id (NULL projectId = general bucket).
 * Filter-parity invariant: this MUST share the same `inChatLists` + projectId filter as
 * `pageChatsForProjects`. The sidebar derives its folder header count from here and its rows from
 * there; the count-drift self-heal assumes they can only diverge transiently, so a permanent
 * filter mismatch would leave the header count and the rows silently out of sync.
 * `flowCount` (chats a Flow opened) is what `hideFlowChats` drops from those pages.
 */
export async function countChatsByProject(
  db: Db,
): Promise<Array<{ projectId: string | null; count: number; flowCount: number }>> {
  const rows = await db
    .select({
      projectId: chats.projectId,
      count: sql<number>`count(*)`,
      flowCount: sql<number>`count(${chats.taskId})`,
    })
    .from(chats)
    .where(inChatLists)
    .groupBy(chats.projectId);
  return rows.map((r) => ({ ...r, count: Number(r.count), flowCount: Number(r.flowCount) }));
}

/** True when another chat, ACTIVE OR ARCHIVED (archive is undoable), still references this worktree.
 * Teardown-safety rationale: docs/decisions/worktree-orphan-reclamation.md (sc-3292). */
export async function hasOtherChatsSharingWorktree(
  db: Db,
  excludeChatId: string,
  worktreePath: string,
): Promise<boolean> {
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(chats)
    .where(and(eq(chats.worktreePath, worktreePath), ne(chats.id, excludeChatId), notASubAgent));
  return Number(row?.count ?? 0) > 0;
}

export async function findChatByWorktree(db: Db, worktreePath: string): Promise<Chat | null> {
  const [row] = await db
    .select()
    .from(chats)
    .where(and(eq(chats.worktreePath, worktreePath), isNull(chats.archivedAt), notASubAgent))
    .orderBy(desc(chats.updatedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Idempotent chat + sub-chat provisioning for a flow `start_task`. Keyed on the
 * deterministic worktree path so a flow-run retry (resume → re-dispatch) reuses
 * the same chat instead of leaking orphans — chats/sub_chats have no unique
 * index (unlike tasks). A NEW chat + its sub-chat go in ONE transaction so a
 * mid-failure can't leave a chat with zero sub-chats. Returns the ids the
 * downstream agent runs in.
 */
export async function getOrCreateFlowChat(
  db: Db,
  input: { projectId: string; name: string; worktreePath: string | null },
): Promise<{ chatId: string; subChatId: string }> {
  const existing = input.worktreePath ? await findChatByWorktree(db, input.worktreePath) : null;
  if (existing) {
    const subs = await listSubChatsByChat(db, existing.id);
    const subChatId =
      subs[0]?.id ??
      (
        await createSubChat(db, {
          chatId: existing.id,
          name: input.name,
          mode: 'agent',
          messages: '[]',
        })
      ).id;
    return { chatId: existing.id, subChatId };
  }
  const stamp = await newChatStamp(db, input.projectId);
  return db.transaction(() => {
    const chat = db
      .insert(chats)
      .values({
        ...stamp,
        projectId: input.projectId,
        name: input.name,
        mode: 'agent',
        worktreePath: input.worktreePath,
      })
      .returning()
      .get() as Chat;
    const subChat = db
      .insert(subChats)
      .values({ chatId: chat.id, name: input.name, mode: 'agent' })
      .returning()
      .get() as SubChat;
    return { chatId: chat.id, subChatId: subChat.id };
  });
}

/**
 * Link a chat to its driving task. The sidebar marks a chat as a task off `chats.taskId` (icon +
 * the `linkedChatId` join that powers the status badge). Guarded `task_id IS NULL` so the FIRST
 * agent in a multi-agent flow chain wins and later agents are no-ops — mirrors cloud node-dispatch.
 * Does NOT bump `updatedAt` (avoids reordering the sidebar row). Returns true when this call set
 * the link.
 */
export async function linkChatToTask(db: Db, chatId: string, taskId: string): Promise<boolean> {
  const rows = await db
    .update(chats)
    .set({ taskId })
    .where(and(eq(chats.id, chatId), isNull(chats.taskId)))
    .returning({ id: chats.id });
  return rows.length > 0;
}

export async function updateChat(
  db: Db,
  id: string,
  patch: Partial<Omit<Chat, 'id' | 'createdAt'>>,
): Promise<Chat | null> {
  const [row] = await db
    .update(chats)
    .set({ ...patch, updatedAt: new Date() })
    .where(eq(chats.id, id))
    .returning();
  return row ?? null;
}

/**
 * Per-chat worktree history: JSON-as-text on `chats.worktree_history`. Shape is
 * `Record<projectId, worktreePath>` — when a chat is moved out of a project we record where
 * it was so a future move BACK to that project can auto-restore the original worktree.
 * Defensive: tolerates null/undefined/malformed JSON and drops non-string entries.
 */
export function parseWorktreeHistory(json: string | null | undefined): Record<string, string> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

/** Pure: add/overwrite the entry for `projectId`. No-op when either arg is null. */
export function appendWorktreeHistory(
  h: Record<string, string>,
  projectId: string | null,
  worktreePath: string | null,
): Record<string, string> {
  if (!projectId || !worktreePath) return h;
  return { ...h, [projectId]: worktreePath };
}

/** Pure: read the entry for `projectId`, or null. */
export function lookupWorktreeHistoryEntry(
  h: Record<string, string>,
  projectId: string | null,
): string | null {
  if (!projectId) return null;
  return h[projectId] ?? null;
}

/** Pure: drop the entry for `projectId` (used after a stale fs.existsSync miss). */
export function pruneWorktreeHistoryEntry(
  h: Record<string, string>,
  projectId: string,
): Record<string, string> {
  if (!(projectId in h)) return h;
  const next = { ...h };
  delete next[projectId];
  return next;
}

/**
 * Move a chat to a project. Caller resolves the target workspace (project root, restored
 * worktree from history, or explicit MCP override) and passes the chat's new
 * worktree-history JSON. This helper writes both atomically in a single transaction so a
 * concurrent move can't corrupt the row.
 *
 * Returns `previousWorktreePath` so callers can invalidate the stale gitCache for the old
 * path (gitCache lives in the git layer, not here — mirrors switchWorktree).
 */
export async function moveChatToProjectLocal(
  db: Db,
  id: string,
  opts: {
    projectId: string | null;
    worktreePath: string | null;
    branch: string | null;
    baseBranch: string | null;
    /**
     * Optional projectId the resolver flagged for pruning (its history entry's worktree dir
     * was missing on disk). Applied inside the transaction so a concurrent move can't have
     * its writes lost to a stale pre-pruning history snapshot.
     */
    stalePrunedProjectId: string | null;
  },
): Promise<{ updated: Chat | null; previousWorktreePath: string | null }> {
  return db.transaction(() => {
    const current = db.select().from(chats).where(eq(chats.id, id)).get() as Chat | undefined;
    if (!current) return { updated: null, previousWorktreePath: null };
    assertProjectNotBeingDeleted(current.projectId);
    assertProjectNotBeingDeleted(opts.projectId);

    // Read history fresh inside the transaction (defends against TOCTOU where two moves
    // interleave with a stale parsed-history snapshot). Then drop the stale entry the
    // resolver flagged (if any) and append the chat's current departure state.
    let nextHistory = parseWorktreeHistory(current.worktreeHistory);
    if (opts.stalePrunedProjectId) {
      nextHistory = pruneWorktreeHistoryEntry(nextHistory, opts.stalePrunedProjectId);
    }
    nextHistory = appendWorktreeHistory(nextHistory, current.projectId, current.worktreePath);

    const updated = db
      .update(chats)
      .set({
        projectId: opts.projectId,
        worktreePath: opts.worktreePath,
        branch: opts.branch,
        baseBranch: opts.baseBranch,
        worktreeHistory: JSON.stringify(nextHistory),
        updatedAt: new Date(),
      })
      .where(eq(chats.id, id))
      .returning()
      .get() as Chat | undefined;
    settleLinksAfterMove(db, id, opts);
    // A chat folder belongs to one project, so the chat leaves it.
    if (current.projectId !== opts.projectId) fileChats(db, [id], null);
    return { updated: updated ?? null, previousWorktreePath: current.worktreePath ?? null };
  });
}

/** Archive stops the chat's live manual task too; see archiveChatCancellingLinkedTasks. */
export function archiveChat(db: Db, id: string): ArchiveChatResult {
  return archiveChatCancellingLinkedTasks(db, id);
}

export async function unarchiveChat(db: Db, id: string): Promise<Chat | null> {
  const own = db
    .select()
    .from(chats)
    .where(and(eq(chats.id, id), notABotChat))
    .get();
  if (!own) return null;
  unarchiveSubAgentChats(db, id);
  return updateChat(db, id, { archivedAt: null });
}

/**
 * Paginated chats across one or more projects, keyset cursor on (updated_at, id) descending.
 * Filter-parity invariant: keep the same `inChatLists` + projectId filter as `countChatsByProject`:
 * the sidebar's rows come from here (and, under `looseOnly`, from its chat folders), its count there.
 */
export type PageCursor = { updatedAt: Date; id: string };

/** Listed chats of these projects (null = general); optionally none a Flow opened or a folder holds. */
function folderChatsWhere(
  projectIds: readonly (string | null)[],
  hideFlowChats: boolean,
  looseOnly = false,
) {
  const ids = projectIds.filter((p): p is string => p !== null);
  const general = projectIds.includes(null) ? isNull(chats.projectId) : undefined;
  const inFolder = ids.length > 0 ? or(inArray(chats.projectId, ids), general) : general;
  // A chat a Flow opened carries its task id; a chat the user starts never does.
  const noFlow = hideFlowChats ? isNull(chats.taskId) : undefined;
  return and(inFolder, inChatLists, noFlow, looseOnly ? notInAFolder : undefined);
}

export async function pageChatsForProjects(
  db: Db,
  args: {
    projectIds: readonly (string | null)[];
    limit: number;
    cursor?: PageCursor;
    hideFlowChats?: boolean;
    looseOnly?: boolean;
  },
): Promise<Chat[]> {
  const { projectIds, limit, cursor, hideFlowChats = false, looseOnly = false } = args;
  if (projectIds.length === 0) return [];

  const cursorClause = cursor
    ? or(
        lt(chats.updatedAt, cursor.updatedAt),
        and(eq(chats.updatedAt, cursor.updatedAt), lt(chats.id, cursor.id)),
      )
    : undefined;

  return db
    .select()
    .from(chats)
    .where(and(folderChatsWhere(projectIds, hideFlowChats, looseOnly), cursorClause))
    .orderBy(desc(chats.updatedAt), desc(chats.id))
    .limit(limit);
}

/** All pinned chats across the given projects (max 100 rows, no pagination — mirrors cloud route). */
export async function listPinnedChatsForProjects(
  db: Db,
  projectIds: readonly (string | null)[],
  hideFlowChats = false,
): Promise<Chat[]> {
  if (projectIds.length === 0) return [];
  return db
    .select()
    .from(chats)
    .where(and(folderChatsWhere(projectIds, hideFlowChats), isNotNull(chats.pinnedAt)))
    .orderBy(desc(chats.pinnedAt))
    .limit(100);
}

export async function togglePin(db: Db, id: string): Promise<Chat | null> {
  const current = await getChatById(db, id);
  if (!current) return null;
  return updateChat(db, id, { pinnedAt: current.pinnedAt ? null : new Date() });
}

/**
 * A chat + the AI account it runs on (getChatAiAccount; null = blocked, its login was removed). A
 * failed account read yields null so the chat's worktree/task context still reaches the agent.
 */
export async function getChatWithProjectAccount(
  db: Db,
  chatId: string,
): Promise<{ chat: Chat; account: { id: string; label: string | null } | null } | null> {
  const chat = await getChatById(db, chatId);
  if (!chat) return null;
  return { chat, account: await getChatAiAccount(db, chat).catch(() => null) };
}

/** Returns `true` if a matching active chat was updated, `false` if none matched. */
export async function updateChatBranchByWorktreePath(
  db: Db,
  worktreePath: string,
  branch: string,
): Promise<boolean> {
  const chat = await findChatByWorktree(db, worktreePath);
  if (!chat) return false;
  await updateChat(db, chat.id, { branch });
  return true;
}

/**
 * Deep-copy a chat and its sub-chats with fresh IDs in one sync transaction. The fork keeps the
 * worktree, branch, account, linked projects and chat folder; its sub-chats start with no session id.
 */
export async function forkChatWithSubChats(
  db: Db,
  sourceChatId: string,
): Promise<{ chat: Chat; subChats: SubChat[] }> {
  const newChatId = createId();
  return db.transaction(() => {
    const source = db.select().from(chats).where(eq(chats.id, sourceChatId)).get() as
      | Chat
      | undefined;
    if (!source) throw new Error(`Source chat not found: ${sourceChatId}`);

    const sourceSubs = db
      .select()
      .from(subChats)
      .where(eq(subChats.chatId, sourceChatId))
      .all() as SubChat[];

    const now = new Date();
    db.insert(chats)
      .values({
        id: newChatId,
        name: source.name,
        projectId: source.projectId,
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        worktreePath: source.worktreePath,
        branch: source.branch,
        baseBranch: source.baseBranch,
        prUrl: null,
        prNumber: null,
        taskId: null,
        mode: source.mode,
        pinnedAt: null,
        // Forks share the source chat's project visit history so a fork moved A→B→A still
        // auto-restores the original worktree (forks intentionally share worktrees too).
        worktreeHistory: source.worktreeHistory,
        // A fork keeps driving the same model / Auto / Fast as the chat it came from.
        composerModelId: source.composerModelId,
        composerAutoMode: source.composerAutoMode,
        composerCodexSpeed: source.composerCodexSpeed,
        accountId: source.accountId,
        provider: source.provider,
      })
      .run();
    copyChatLinks(db, sourceChatId, newChatId);
    copyChatFolder(db, sourceChatId, newChatId);

    const newSubs: SubChat[] = [];
    for (const sub of sourceSubs) {
      const newSubId = createId();
      const inserted = db
        .insert(subChats)
        .values({
          id: newSubId,
          chatId: newChatId,
          name: sub.name,
          sessionId: null,
          streamId: null,
          mode: sub.mode,
          additions: sub.additions ?? 0,
          deletions: sub.deletions ?? 0,
          fileCount: sub.fileCount ?? 0,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get() as SubChat;
      copyTranscript(db, sub.id, newSubId);
      newSubs.push(inserted);
    }

    const newChat = db.select().from(chats).where(eq(chats.id, newChatId)).get() as Chat;
    return { chat: newChat, subChats: newSubs };
  });
}
