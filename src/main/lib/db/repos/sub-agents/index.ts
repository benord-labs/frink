import { and, eq, inArray, isNull, ne, type SQL } from 'drizzle-orm';
import type { SubAgentSavedState } from '../../../../../shared/types/sub-agents';
import type { getDatabase } from '../../index';
import { chatLinkedProjects, chats, type NewChat } from '../../schema';
import { subAgents } from '../../schema/sub-agents';
import { copyChatLinks } from '../chat-linked-projects';
import { insertChatWithTab } from '../chat-with-tab';

type Db = ReturnType<typeof getDatabase>;
export type SubAgentRow = typeof subAgents.$inferSelect;
export type SubAgentPatch = Partial<
  Pick<
    SubAgentRow,
    | 'state'
    | 'problem'
    | 'fromSeq'
    | 'toldAt'
    | 'wakes'
    | 'picturesShown'
    | 'startedAt'
    | 'endedAt'
    | 'sending'
  >
>;

export type NewSubAgent = Pick<SubAgentRow, 'parentChatId' | 'parentSubChatId' | 'startedAt'> &
  Partial<Pick<SubAgentRow, 'sending'>> & {
    /** Where it works and on what; `name` is its title. */
    chat: Pick<
      NewChat,
      | 'name'
      | 'provider'
      | 'accountId'
      | 'projectId'
      | 'worktreePath'
      | 'branch'
      | 'baseBranch'
      | 'composerModelId'
      | 'composerAutoMode'
      | 'composerCodexSpeed'
    >;
    /** Also gives it the projects linked to its parent. */
    copyLinks: boolean;
  };

/** Makes the chat, its one tab and the row that names it together, so no list ever shows it. */
export function insertSubAgent(db: Db, input: NewSubAgent): SubAgentRow {
  const { chat, copyLinks, ...parent } = input;
  return db.transaction(() => {
    const ids = insertChatWithTab(db, chat);
    if (copyLinks) copyChatLinks(db, parent.parentChatId, ids.chatId);
    return db
      .insert(subAgents)
      .values({ ...parent, ...ids, state: 'working' })
      .returning()
      .get();
  });
}

/** Gives a sub-agent the projects linked to its parent now, in place of the ones it had. */
export function renewSubAgentLinks(
  db: Db,
  { parentChatId, chatId }: Pick<SubAgentRow, 'parentChatId' | 'chatId'>,
): void {
  db.delete(chatLinkedProjects).where(eq(chatLinkedProjects.chatId, chatId)).run();
  copyChatLinks(db, parentChatId, chatId);
}

const findSubAgent = (db: Db, where: SQL): SubAgentRow | undefined =>
  db.select().from(subAgents).where(where).get();

export const getSubAgent = (db: Db, id: string) => findSubAgent(db, eq(subAgents.id, id));
export const getSubAgentByChat = (db: Db, chatId: string) =>
  findSubAgent(db, eq(subAgents.chatId, chatId));
export const getSubAgentByTab = (db: Db, subChatId: string) =>
  findSubAgent(db, eq(subAgents.subChatId, subChatId));

/** What the sub-agent a chat is goes by; undefined for any other chat. */
export const subAgentTitle = (db: Db, chatId: string): string | undefined =>
  db
    .select({ title: chats.name })
    .from(subAgents)
    .innerJoin(chats, eq(chats.id, subAgents.chatId))
    .where(eq(subAgents.chatId, chatId))
    .get()?.title ?? undefined;

/** The sub-agents these tabs started, oldest first. */
export function listSubAgentsOfTabs(db: Db, parentSubChatIds: string[]): SubAgentRow[] {
  return db
    .select()
    .from(subAgents)
    .where(inArray(subAgents.parentSubChatId, parentSubChatIds))
    .orderBy(subAgents.startedAt)
    .all();
}

export function listSubAgentsInState(db: Db, state: SubAgentSavedState): SubAgentRow[] {
  return db.select().from(subAgents).where(eq(subAgents.state, state)).all();
}

/** Writes the patch, only while the row is still in state `from` when one is given, so of two
 * callers that end one job exactly one wins. Undefined when nothing was written. */
export function updateSubAgent(
  db: Db,
  id: string,
  patch: SubAgentPatch,
  from?: SubAgentSavedState,
): SubAgentRow | undefined {
  const unchanged = and(eq(subAgents.id, id), from && eq(subAgents.state, from));
  return db.update(subAgents).set(patch).where(unchanged).returning().get();
}

/** The owner wrote in this tab or answered a card of its sub-agents, so they may wake it again. */
export function forgetWakes(db: Db, parentSubChatId: string): void {
  db.update(subAgents)
    .set({ wakes: 0 })
    .where(eq(subAgents.parentSubChatId, parentSubChatId))
    .run();
}

const chatsStartedBy = (db: Db, parentChatIds: string[]) =>
  db
    .select({ id: subAgents.chatId })
    .from(subAgents)
    .where(inArray(subAgents.parentChatId, parentChatIds));

/** These chats and those of their sub-agents: what goes away with them. */
export function withSubAgentChats(db: Db, chatIds: string[]): string[] {
  const started = chatsStartedBy(db, chatIds).all();
  return [...new Set([...chatIds, ...started.map(({ id }) => id)])];
}

/** Runs inside the delete of their parents: the cascade takes the row, never the chat it names,
 * which would then show up in the lists. */
export function deleteSubAgentChats(db: Db, parentChatIds: string[]): void {
  db.delete(chats)
    .where(inArray(chats.id, chatsStartedBy(db, parentChatIds)))
    .run();
}

/** Ends what the sub-agents of these chats still do as stopped, and leaves nothing to wake the chats
 * for. Gives the ones that worked. */
export function stopSubAgentsOfChats(db: Db, parentChatIds: string[], at: number): SubAgentRow[] {
  const started = inArray(subAgents.parentChatId, parentChatIds);
  db.update(subAgents)
    .set({ toldAt: at })
    .where(and(started, ne(subAgents.state, 'working'), isNull(subAgents.toldAt)))
    .run();
  return db
    .update(subAgents)
    .set({ state: 'stopped', endedAt: at })
    .where(and(started, eq(subAgents.state, 'working')))
    .returning()
    .all();
}

/** Runs inside the archive of their parent, once their turns were stopped. */
export function archiveSubAgentChats(db: Db, parentChatId: string, at: Date): void {
  db.update(chats)
    .set({ archivedAt: at })
    .where(and(inArray(chats.id, chatsStartedBy(db, [parentChatId])), isNull(chats.archivedAt)))
    .run();
  stopSubAgentsOfChats(db, [parentChatId], at.getTime());
}

export function unarchiveSubAgentChats(db: Db, parentChatId: string): void {
  db.update(chats)
    .set({ archivedAt: null })
    .where(inArray(chats.id, chatsStartedBy(db, [parentChatId])))
    .run();
}

/** Their parent's worktree is gone, so they have none to work in either. */
export function forgetSubAgentWorktree(db: Db, parentChatId: string, worktreePath: string): void {
  db.update(chats)
    .set({ worktreePath: null })
    .where(
      and(
        inArray(chats.id, chatsStartedBy(db, [parentChatId])),
        eq(chats.worktreePath, worktreePath),
      ),
    )
    .run();
}
