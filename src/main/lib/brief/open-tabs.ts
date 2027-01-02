import { and, desc, eq, isNull } from 'drizzle-orm';
import { readHome } from '../bot/home/store';
import type { getDatabase } from '../db';
import { chats, projects, subChats } from '../db/schema';
import { notASubAgent } from '../db/schema/sub-agents';

type Db = ReturnType<typeof getDatabase>;
export type OpenTab = ReturnType<typeof listOpenTabs>[number];

/** Every chat the person can link to, newest first, by the tab they used last in it. The bot's own is
 * left out. */
export function linkableChats(db: Db) {
  const seen = new Set<string>();
  return listOpenTabs(db).flatMap(({ id, chatId, chat, project, isBotHome }) => {
    if (isBotHome || seen.has(chatId)) return [];
    seen.add(chatId);
    return [{ id, chatId, name: chat, project }];
  });
}

/** Every tab of every chat that is not archived, newest first. A sub-agent's news comes from its
 * parent, so it has no tab here. */
export function listOpenTabs(db: Db) {
  const home = readHome(db);
  return db
    .select({
      id: subChats.id,
      name: subChats.name,
      chatId: subChats.chatId,
      mode: subChats.mode,
      updatedAt: subChats.updatedAt,
      createdAt: subChats.createdAt,
      chat: chats.name,
      taskId: chats.taskId,
      accountId: chats.accountId,
      provider: chats.provider,
      worktreePath: chats.worktreePath,
      worktreeHistory: chats.worktreeHistory,
      baseBranch: chats.baseBranch,
      prUrl: chats.prUrl,
      project: projects.name,
      projectPath: projects.path,
    })
    .from(subChats)
    .innerJoin(chats, eq(chats.id, subChats.chatId))
    .leftJoin(projects, eq(projects.id, chats.projectId))
    .where(and(isNull(chats.archivedAt), notASubAgent))
    .orderBy(desc(subChats.updatedAt))
    .all()
    .map((tab) => ({
      ...tab,
      chat: tab.chat || 'Untitled chat',
      at: tab.updatedAt?.getTime() ?? 0,
      isBotHome: tab.chatId === home?.chatId,
    }));
}
