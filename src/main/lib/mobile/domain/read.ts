import { hostname } from 'node:os';
import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core';
import { app } from 'electron';
import type {
  MobileActivity,
  MobileChatSummary,
  MobileOverview,
  MobilePage,
  MobileProject,
  MobileQueueItem,
  MobileRequest,
} from '../../../../shared/types/remote/mobile';
import { listPendingQuestionSubChatIds } from '../../claude/ask-user-question-approval';
import { findAsk, openingLine } from '../../brief/asks';
import { getDatabase } from '../../db';
import { listProjectsByRecentActivity } from '../../db/repos/projects';
import { newestReplies } from '../../db/repos/sub-chat-messages';
import { chats, projects, subChats, tasks } from '../../db/schema';
import { notASubAgent } from '../../db/schema/sub-agents';
import { getBatteryPercent } from '../../power';
import { isPlanOpen } from '../../trpc/routers/chats/stats/plan-approval';
import { chatsBySubChat, readAgentCounts } from '../live-activity/counts';
import { listMobileApps } from '../apps';
import { readMobileBot } from './bot';
import { subChatActivity } from './chat';
import { executionReady, mobileCallers, record, text } from './context';
import { mobilePermissions, mobileQuestions, parkedQuestion } from './questions';
import { mobileTaskActions } from './tasks';

/** What the overview says of Frink and its bot. Tests change it; production keeps the defaults. */
export const frinkHost = {
  version: (): string => app.getVersion(),
  bot: () => readMobileBot(),
  battery: getBatteryPercent,
};

const sections = ['attention', 'running'] as const;
export async function readMobileOverview({
  limits = {},
  confirmsSideEffects,
}: Omit<Extract<MobileRequest, { type: 'overview' }>, 'type'> = {}): Promise<MobileOverview> {
  const [counts, pages, agents, bot, batteryPercent] = await Promise.all([
    mobileCallers.tasks.workQueueOverviewCounts(),
    Promise.all(
      sections.map((workQueueSection) =>
        mobileCallers.tasks.listPaginated({
          workQueueSection,
          collapseByFlow: true,
          limit: limits[workQueueSection] ?? 20,
        }),
      ),
    ),
    readAgentCounts(),
    frinkHost.bot(),
    frinkHost.battery(),
  ]);
  const queue = pages.flatMap((page, index) =>
    page.items.map((task): MobileQueueItem => {
      const result = record(task.result);
      const signal = record(result.agentSignal);
      const actions = mobileTaskActions(task, task.effectiveStatus, { confirmsSideEffects });
      const item: MobileQueueItem = {
        id: task.id,
        title: task.description,
        summary: text(signal.summary),
        status: task.effectiveStatus,
        section: sections[index],
        chatId: task.linkedChatId ?? (text(result.chatId) || null),
        subChatId: text(result.subChatId) || null,
        flowRunId: task.flowRunId,
        projectName: task.projectName,
        activityAt: (task.completedAt ?? task.startedAt ?? task.createdAt).toISOString(),
        actions,
      };
      // Labels the row's Continue / Retry exactly as desktop's Work Queue does, with the step it
      // recovers through for the request to pin.
      if (actions.includes('continueTask') && task.recoveryKind) {
        item.recoveryKind = task.recoveryKind;
        if (task.confirmSideEffects) item.confirmSideEffects = true;
        if (task.recoveryNodeRunId) item.recoveryNodeRunId = task.recoveryNodeRunId;
      }
      return item;
    }),
  );
  const pendingIds = listPendingQuestionSubChatIds();
  const chatBySubChat = await chatsBySubChat(pendingIds);
  const liveQuestions = (
    await Promise.all(
      pendingIds.map((subChatId) => {
        const chatId = chatBySubChat.get(subChatId);
        return chatId ? mobileQuestions(chatId, subChatId, null) : [];
      }),
    )
  ).flat();
  const questions = [...liveQuestions];
  for (const page of pages)
    for (const task of page.items) {
      const item = queue.find((row) => row.id === task.id);
      if (
        !item?.chatId ||
        !item.subChatId ||
        liveQuestions.some((q) => q.subChatId === item.subChatId)
      )
        continue;
      const question = parkedQuestion(task, item.chatId, item.subChatId);
      if (question) questions.push(question);
    }
  const overview: MobileOverview = {
    machineName: hostname(),
    executionReady: executionReady(),
    appVersion: frinkHost.version(),
    queue,
    // The same section filter as the rows, so each total matches what "Show all" reveals.
    counts: { attention: counts.review, running: counts.running },
    more: { attention: pages[0].hasMore, running: pages[1].hasMore },
    questions,
    permissions: mobilePermissions(),
    agents,
    bot,
    apps: listMobileApps(),
  };
  if (batteryPercent !== null) overview.batteryPercent = batteryPercent;
  return overview;
}

function containsText(column: SQLiteColumn, query: string): SQL {
  return sql`${column} like ${`%${query.replace(/[\\%_]/g, '\\$&')}%`} escape '\\'`;
}

/** Newest conversation activity first (sub_chats.updated_at: messages, mode and session changes);
 *  renaming or pinning a chat (chats.updated_at) does not move it. */
export async function readMobileChats({
  limit = 30,
  query,
}: Omit<Extract<MobileRequest, { type: 'chats' }>, 'type'> = {}): Promise<
  MobilePage<MobileChatSummary>
> {
  const rows = await getDatabase()
    .select({
      id: chats.id,
      name: chats.name,
      projectId: chats.projectId,
      projectName: projects.name,
      flowRunId: tasks.flowRunId,
      lastActiveAt:
        sql<Date>`coalesce((select max(${subChats.updatedAt}) from ${subChats} where ${subChats.chatId} = ${chats.id}), ${chats.createdAt})`
          .mapWith(chats.createdAt)
          .as('last_active_at'),
    })
    .from(chats)
    .leftJoin(projects, eq(projects.id, chats.projectId))
    .leftJoin(tasks, eq(tasks.id, chats.taskId))
    .where(
      and(
        isNull(chats.archivedAt),
        notASubAgent,
        query ? or(containsText(chats.name, query), containsText(projects.name, query)) : undefined,
      ),
    )
    .orderBy(({ lastActiveAt }) => [desc(lastActiveAt), desc(chats.id)])
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const { activity, openPlans, says } = await chatStates(page.map((chat) => chat.id));
  return {
    items: page.map((chat) => ({
      id: chat.id,
      name: chat.name ?? 'Untitled chat',
      projectId: chat.projectId,
      projectName: chat.projectName,
      lastActiveAt: chat.lastActiveAt.toISOString(),
      activity: activity.get(chat.id) ?? 'idle',
      kind: chat.flowRunId ? 'flow' : 'chat',
      // A Flow run approves its own plan.
      ...(!chat.flowRunId && openPlans.has(chat.id) && { planOpen: true }),
      ...(says.has(chat.id) && { says: says.get(chat.id) }),
    })),
    hasMore: rows.length > limit,
  };
}

const activityRank: Record<MobileActivity, number> = { idle: 0, background: 1, running: 2 };

/** Each chat's busiest conversation, from the in-memory execution and stream registries, the chats
 * where a plan waits for Approve, and what each said last. */
async function chatStates(chatIds: string[]) {
  const activity = new Map<string, MobileActivity>();
  const openPlans = new Set<string>();
  const says = new Map<string, string>();
  if (!chatIds.length) return { activity, openPlans, says };
  const db = getDatabase();
  const rows = await db
    .select({
      id: subChats.id,
      chatId: subChats.chatId,
      mode: subChats.mode,
      updatedAt: subChats.updatedAt,
    })
    .from(subChats)
    .where(inArray(subChats.chatId, chatIds))
    .orderBy(subChats.updatedAt);
  const newest = new Map(rows.map(({ id, chatId }) => [chatId, id]));
  const replies = newestReplies(db, [...newest.values()]);
  for (const [chatId, id] of newest) {
    const reply = replies.get(id);
    if (reply?.role !== 'assistant' || !reply.text) continue;
    // What it asks counts for more than how it began, and is often its last line.
    says.set(chatId, findAsk(reply.text)?.title ?? openingLine(reply.text));
  }
  for (const { id, chatId, mode, updatedAt } of rows) {
    const current = subChatActivity(id);
    if (activityRank[current] > activityRank[activity.get(chatId) ?? 'idle'])
      activity.set(chatId, current);
    if (mode === 'plan' && isPlanOpen(db, id, updatedAt?.getTime() ?? Date.now()))
      openPlans.add(chatId);
  }
  return { activity, openPlans, says };
}

export async function readMobileProjects(): Promise<MobileProject[]> {
  return (await listProjectsByRecentActivity(getDatabase())).map(({ id, name, lastActiveAt }) => ({
    id,
    name,
    lastActiveAt: lastActiveAt?.toISOString() ?? null,
  }));
}
