import { TASK_STATUS_PRIORITY } from '../../../../shared/lib/chat-status';
import { getChatActiveState, SIDEBAR_TASK_PRESENTATION, type SidebarTaskStatus } from './constants';
import type { ChatItem, CodebaseGroup } from './types';

/** A project group's expansion-state key, also its tree row's `data-item-id`. */
export function getCodebaseKey(codebase: Pick<CodebaseGroup, 'gitRemote' | 'displayName'>): string {
  return codebase.gitRemote ?? codebase.displayName;
}

/** A chat folder's expansion-state key, also its tree row's `data-item-id`. */
export function getChatFolderKey(folderId: string): string {
  return `folder:${folderId}`;
}

/** The text a search matches a chat of this project by: its name, its branch and its chat folder. */
export function chatSearchText(
  codebase: Pick<CodebaseGroup, 'folders'>,
): (chat: Pick<ChatItem, 'id' | 'name' | 'branch'>) => string {
  const folderNames = new Map(
    codebase.folders.flatMap((folder) => folder.chatIds.map((id) => [id, folder.name])),
  );
  return ({ id, name, branch }) => [name, branch, folderNames.get(id)].filter(Boolean).join(' ');
}

export type SidebarChatListItem = {
  id: string;
  name: string | null;
  projectId: string | null;
  createdAt: Date;
  updatedAt: Date;
  archivedAt: Date | null;
  pinnedAt: Date | null;
  worktreePath: string | null;
  branch: string | null;
  baseBranch: string | null;
  prUrl: string | null;
  prNumber: number | null;
  taskId: string | null;
  batchId: string | null;
};

export type FolderCursor = {
  updatedAt: string;
  id: string;
};

export function normalizeCursor(cursor: FolderCursor | null): FolderCursor | null {
  if (!cursor) return null;
  const rawUpdatedAt = (cursor as unknown as { updatedAt: unknown }).updatedAt;
  const updatedAt =
    rawUpdatedAt instanceof Date
      ? rawUpdatedAt.toISOString()
      : typeof rawUpdatedAt === 'string'
        ? rawUpdatedAt
        : null;
  const id = (cursor as unknown as { id: unknown }).id;
  if (!updatedAt || typeof id !== 'string') return null;
  return { updatedAt, id };
}

export { extractErrorMessage } from '../../../lib/utils/error-message/extract-error-message';

export function mergeChatsById(chats: SidebarChatListItem[]): SidebarChatListItem[] {
  const map = new Map<string, SidebarChatListItem>();
  for (const chat of chats) {
    map.set(chat.id, chat);
  }
  return Array.from(map.values()).sort((a, b) => {
    const byTime = b.updatedAt.getTime() - a.updatedAt.getTime();
    if (byTime !== 0) return byTime;
    return b.id.localeCompare(a.id);
  });
}

/**
 * A folder's rows above "Show more": the first `limit` chats and batch groups, plus any later one
 * that `isOpen`, so a chat the user has open never hides behind the cut.
 */
export function cutSidebarEntries<E extends { type: string }>(
  entries: readonly E[],
  limit: number,
  isOpen: (entry: E) => boolean,
): E[] {
  let counted = 0;
  const kept = entries.filter((entry) => {
    if (entry.type === 'sectionHeader') return true;
    counted += 1;
    return counted <= limit || isOpen(entry);
  });
  // A header stays only while a row of its section follows it.
  return kept.filter((entry, i) => {
    if (entry.type !== 'sectionHeader') return true;
    const next = kept[i + 1];
    return next !== undefined && next.type !== 'sectionHeader';
  });
}

/**
 * Updates `updatedAt` for `chatId` in any loaded folder list and re-sorts each touched list.
 * Returns `folderChatsByKey` unchanged (same reference) if the chat is not present in any folder.
 */
export function bumpChatUpdatedAtInFolderMap(
  folderChatsByKey: Record<string, SidebarChatListItem[]>,
  chatId: string,
  updatedAt: Date,
): Record<string, SidebarChatListItem[]> {
  let changed = false;
  const next: Record<string, SidebarChatListItem[]> = { ...folderChatsByKey };
  for (const key of Object.keys(folderChatsByKey)) {
    const list = folderChatsByKey[key];
    const idx = list.findIndex((c) => c.id === chatId);
    if (idx === -1) continue;
    changed = true;
    const updatedList = [...list];
    updatedList[idx] = { ...updatedList[idx], updatedAt };
    next[key] = mergeChatsById(updatedList);
  }
  if (!changed) return folderChatsByKey;
  return next;
}

/** A flow chat's pinned task carries a terminal outcome that the flow_run is authoritative over. */
const RUN_AUTHORITATIVE_TASK_STATUS = new Set(['done', 'failed']);

/** Flow chat pill: a terminal run's outcome overrides a node's done/failed. Under a live run a done
 * node and an attempt the server superseded (`effectiveStatus`) read `running`; `pending` stays. */
function flowAwareStatus(task: ActiveTaskLite): SidebarTaskStatus {
  const status = task.status as SidebarTaskStatus;
  if (!task.flowRunStatus) return status;
  if (RUN_AUTHORITATIVE_TASK_STATUS.has(status)) {
    if (task.flowRunStatus === 'completed') return 'done';
    if (task.flowRunStatus === 'cancelled') return 'cancelled';
    if (task.flowRunStatus === 'failed') return 'failed';
    // A finished Fan Out item's chat no longer drives the run, so its outcome is its own.
    if (task.chatLive === false) return 'done';
    if (status === 'done') return 'running';
  }
  return status !== 'pending' && task.effectiveStatus === 'running' ? 'running' : status;
}

type ActiveTaskLite = {
  status?: string | null;
  linkedChatId?: string | null;
  flowRunStatus?: string | null;
  effectiveStatus?: string | null;
  agentSignalSummary?: string | null;
  chatLive?: boolean;
};

/** A task as the sidebar polls it (chats.listActiveChats), declared once for the maps built from it. */
export type SidebarPolledTask = ActiveTaskLite & {
  id: string;
};

/** The reason an agent task parked (its frink_task_signal summary), shown on the pill tooltip. */
export type ChatReason = { summary?: string };

/**
 * Chat ids with a live held question, keyed by each atom entry's `parentChatId` (the sidebar row),
 * and those whose last reply asks something.
 * Shared by UnifiedSidebar and BatchGroup so both derive `hasPendingQuestion` identically.
 */
export function buildPendingQuestionChatIds(
  pendingQuestions: ReadonlyMap<string, { parentChatId: string }>,
  asks: ReadonlyMap<string, string> = new Map(),
): Set<string> {
  const ids = new Set(asks.keys());
  for (const q of pendingQuestions.values()) ids.add(q.parentChatId);
  return ids;
}

/**
 * Build chatId → highest-priority sidebar status. Flow-run authority: a terminal `done` whose
 * flow_run is still non-terminal is substituted to `running`, so a multi-agent flow chat never
 * shows a premature green "Done" between nodes — including the inter-node gap where the next
 * agent's task doesn't exist yet (covered because the run stays non-terminal). A genuinely live
 * sibling (running/plan_ready/needs_attention) is already in `tasks` and still wins via priority.
 * `done` survives only when its run is terminal/absent (flow finished) or it's a non-flow task,
 * so a legitimately-done chat keeps its green pill (no regression).
 *
 * `activeFlowChatIds` are chats with a non-terminal flow_run (from flows.activeRunChatIds). They
 * FILL BLANKS only — a chat with no tracked task but a live flow_run shows `running` (covers the
 * taskless windows: pre-first-agent, non-agent nodes). Never overrides a real task status.
 */
export function buildChatTaskStatusMap(
  tasks: ActiveTaskLite[],
  activeFlowChatIds?: Iterable<string>,
): Map<string, SidebarTaskStatus> {
  const map = new Map<string, SidebarTaskStatus>();
  for (const task of tasks) {
    if (!task.linkedChatId || !task.status) continue;
    const status = flowAwareStatus(task);
    const nextPriority = TASK_STATUS_PRIORITY.get(status);
    if (nextPriority === undefined) continue;
    const current = map.get(task.linkedChatId);
    const currentPriority = current ? (TASK_STATUS_PRIORITY.get(current) ?? 0) : 0;
    if (!current || nextPriority > currentPriority) {
      map.set(task.linkedChatId, status);
    }
  }
  if (activeFlowChatIds) {
    for (const chatId of activeFlowChatIds) {
      if (!map.has(chatId)) map.set(chatId, 'running');
    }
  }
  return map;
}

/**
 * Build chatId → the agent reason ({summary}) of the SAME task that wins the pill in
 * {@link buildChatTaskStatusMap} (highest TASK_STATUS_PRIORITY, with the same done→running flow-run
 * substitution), so the pill tooltip shows the reason for the status it displays. Additive: read
 * alongside the status map, never mutating it. Only parked tasks (awaiting_input/blocked/partial)
 * carry a summary; for any other winner the reason is empty and the pill keeps its static label.
 */
export function buildChatReasonMap(tasks: ActiveTaskLite[]): Map<string, ChatReason> {
  const winnerPriority = new Map<string, number>();
  const reasons = new Map<string, ChatReason>();
  for (const task of tasks) {
    if (!task.linkedChatId || !task.status) continue;
    const status = flowAwareStatus(task);
    const priority = TASK_STATUS_PRIORITY.get(status);
    if (priority === undefined) continue;
    const current = winnerPriority.get(task.linkedChatId);
    if (current !== undefined && priority <= current) continue;
    winnerPriority.set(task.linkedChatId, priority);
    reasons.set(task.linkedChatId, { summary: task.agentSignalSummary ?? undefined });
  }
  return reasons;
}

type ActiveChat = Pick<
  ChatItem,
  'id' | 'batchId' | 'isLoading' | 'hasPendingQuestion' | 'hasPendingPlan' | 'hasUnseenChanges'
>;

type FolderLevel = 'failed' | 'needs' | 'plan' | 'running' | 'review';

/** Most human-actionable first: a collapsed folder shows the first level any of its chats reaches. */
const FOLDER_LEVEL_ORDER: readonly FolderLevel[] = ['failed', 'needs', 'plan', 'running', 'review'];

const FOLDER_LEVEL_PRESENTATION = {
  failed: SIDEBAR_TASK_PRESENTATION.failed,
  needs: SIDEBAR_TASK_PRESENTATION.needs_attention,
  plan: SIDEBAR_TASK_PRESENTATION.plan_ready,
  // Rows stay static for render cost; one pulse per collapsed folder is the only motion left.
  running: {
    ...SIDEBAR_TASK_PRESENTATION.running,
    dotClassName: `${SIDEBAR_TASK_PRESENTATION.running.dotClassName} motion-safe:animate-pulse`,
  },
  review: SIDEBAR_TASK_PRESENTATION.done,
} satisfies Record<FolderLevel, { label: string; dotClassName: string }>;

type ChatActiveState = NonNullable<ReturnType<typeof getChatActiveState>>;
type TaskChatMoment = 'resting' | 'question' | 'stream';

const UNTASKED_FOLDER_LEVEL = {
  pendingQuestion: 'needs',
  pendingPlan: 'plan',
  loading: 'running',
  unseenChanges: 'review',
} satisfies Record<ChatActiveState, FolderLevel>;

const TASK_CHAT_MOMENT = {
  pendingQuestion: 'question',
  pendingPlan: 'resting',
  loading: 'stream',
  unseenChanges: 'resting',
} satisfies Record<ChatActiveState, TaskChatMoment>;

/** Per task status, the level of a chat that is resting, holding a question, or streaming. Mirrors
 * ChatListItem: urgent statuses always win, and a stream reads as running over done or cancelled. */
const TASK_FOLDER_LEVELS = {
  pending: { resting: null, question: 'needs', stream: 'running' },
  running: { resting: 'running', question: 'needs', stream: 'running' },
  plan_ready: { resting: 'plan', question: 'plan', stream: 'plan' },
  needs_attention: { resting: 'needs', question: 'needs', stream: 'needs' },
  failed: { resting: 'failed', question: 'failed', stream: 'failed' },
  done: { resting: 'review', question: 'review', stream: 'running' },
  cancelled: { resting: null, question: null, stream: 'running' },
} satisfies Record<SidebarTaskStatus, Record<TaskChatMoment, FolderLevel | null>>;

function getChatFolderLevel(
  chat: ActiveChat,
  taskStatus: SidebarTaskStatus | undefined,
): FolderLevel | null {
  const state = getChatActiveState(chat);
  if (!taskStatus) return state ? UNTASKED_FOLDER_LEVEL[state] : null;
  return TASK_FOLDER_LEVELS[taskStatus][state ? TASK_CHAT_MOMENT[state] : 'resting'];
}

export type FolderActiveState = { label: string; dotClassName: string; count: number };

const IDLE_CHAT = {
  batchId: null,
  isLoading: false,
  hasPendingQuestion: false,
  hasPendingPlan: false,
  hasUnseenChanges: false,
};

/** A chat the main process reports as active, with its folder and batch; mirrors SidebarActiveChat. */
export type ActiveFolderChat = {
  chatId: string;
  projectId: string | null;
  /** Set when a Flow opened the chat. */
  taskId?: string | null;
  batchId: string | null;
  hasLiveFlowRun: boolean;
};

/** Folder key: a local project id, or null for general chats. */
type FolderKey = string | null;

/** Folder key → the active chats it owns, loaded in the sidebar or not. */
export function groupActiveChatsByFolder(
  activeChats: readonly ActiveFolderChat[],
): Map<FolderKey, ActiveFolderChat[]> {
  const byFolder = new Map<FolderKey, ActiveFolderChat[]>();
  for (const chat of activeChats) {
    const folderChats = byFolder.get(chat.projectId);
    if (folderChats) folderChats.push(chat);
    else byFolder.set(chat.projectId, [chat]);
  }
  return byFolder;
}

/** The sidebar's two activity maps from its polls: row statuses and active chats per folder. */
export function buildSidebarActivityMaps(
  tasks: SidebarPolledTask[],
  activeChats: readonly ActiveFolderChat[],
  hideFlowChats = false,
): [Map<string, SidebarTaskStatus>, Map<FolderKey, ActiveFolderChat[]>] {
  const liveFlowChatIds = activeChats.flatMap((chat) => (chat.hasLiveFlowRun ? [chat.chatId] : []));
  // A hidden Flow chat must not light its collapsed folder: expanding it would show nothing there.
  const folderChats = hideFlowChats ? activeChats.filter((chat) => !chat.taskId) : activeChats;
  return [buildChatTaskStatusMap(tasks, liveFlowChatIds), groupActiveChatsByFolder(folderChats)];
}

/** Active chats for one sidebar folder: its project ids, or the general bucket. */
export function getFolderActiveChats(
  activeChatsByFolder: ReadonlyMap<FolderKey, readonly ActiveFolderChat[]> | undefined,
  codebase: CodebaseGroup,
): ActiveFolderChat[] {
  const keys = codebase.projects.length === 0 ? [null] : codebase.projects.map((p) => p.id);
  return keys.flatMap((key) => activeChatsByFolder?.get(key) ?? []);
}

type BatchSummaries = ReadonlyMap<string, { running_count: number; failed_count: number }>;

// Batch runs at these levels come from the batch summary, as the BatchGroup header shows them.
const BATCH_SUMMARY_COUNT = { running: 'running_count', failed: 'failed_count' } as const;
type BatchLevel = keyof typeof BATCH_SUMMARY_COUNT;

function isBatchLevel(level: FolderLevel | null): level is BatchLevel {
  return level === 'running' || level === 'failed';
}
type LeveledChat = { chat: ActiveChat; level: FolderLevel | null };

function withUnloadedActiveChats(
  loadedChats: readonly ActiveChat[],
  activeChats: readonly ActiveFolderChat[],
  pendingQuestionIds?: ReadonlySet<string>,
): ActiveChat[] {
  const seenIds = new Set(loadedChats.map((chat) => chat.id));
  const unloaded: ActiveChat[] = [];
  for (const { chatId, batchId } of activeChats) {
    if (seenIds.has(chatId)) continue;
    seenIds.add(chatId);
    const hasPendingQuestion = pendingQuestionIds?.has(chatId) ?? false;
    unloaded.push({ ...IDLE_CHAT, id: chatId, batchId, hasPendingQuestion });
  }
  return [...loadedChats, ...unloaded];
}

function isInBatch(chat: ActiveChat, batchGroups?: BatchSummaries): boolean {
  return Boolean(chat.batchId && batchGroups?.has(chat.batchId));
}

/** Runs per batch at `level`: the larger of the summary count and the matching local batch chats. */
function countBatchRuns(
  chats: readonly LeveledChat[],
  level: BatchLevel,
  batchGroups?: BatchSummaries,
): number {
  const localCount = new Map<string, number>();
  for (const { chat, level: chatLevel } of chats) {
    if (!chat.batchId || !isInBatch(chat, batchGroups)) continue;
    const matches = chatLevel === level ? 1 : 0;
    localCount.set(chat.batchId, (localCount.get(chat.batchId) ?? 0) + matches);
  }
  let total = 0;
  for (const [batchId, local] of localCount) {
    const summaryCount = batchGroups?.get(batchId)?.[BATCH_SUMMARY_COUNT[level]] ?? 0;
    total += Math.max(local, summaryCount);
  }
  return total;
}

function addCount(counts: Map<FolderLevel, number>, level: FolderLevel, amount: number): void {
  if (amount > 0) counts.set(level, (counts.get(level) ?? 0) + amount);
}

/** Highest-precedence state across a folder's chats, with how many sit at that level. Batch runs come
 * from the batch summary; `activeChats` adds this folder's active chats beyond the loaded page. */
export function getFolderActiveState(
  loadedChats: readonly ActiveChat[],
  taskStatusByChatId?: ReadonlyMap<string, SidebarTaskStatus>,
  batchGroups?: BatchSummaries,
  activeChats: readonly ActiveFolderChat[] = [],
  pendingQuestionIds?: ReadonlySet<string>,
): FolderActiveState | null {
  const withUnloaded = withUnloadedActiveChats(loadedChats, activeChats, pendingQuestionIds);
  const chats = withUnloaded.map((chat) => ({
    chat,
    level: getChatFolderLevel(chat, taskStatusByChatId?.get(chat.id)),
  }));
  const counts = new Map<FolderLevel, number>();
  for (const { chat, level } of chats) {
    const countedByBatch = isBatchLevel(level) && isInBatch(chat, batchGroups);
    if (level && !countedByBatch) addCount(counts, level, 1);
  }
  addCount(counts, 'failed', countBatchRuns(chats, 'failed', batchGroups));
  addCount(counts, 'running', countBatchRuns(chats, 'running', batchGroups));
  const top = FOLDER_LEVEL_ORDER.find((level) => counts.has(level));
  if (!top) return null;
  const { label, dotClassName } = FOLDER_LEVEL_PRESENTATION[top];
  return { label, dotClassName, count: counts.get(top) ?? 0 };
}
