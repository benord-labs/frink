import { beforeEach, describe, expect, it } from 'vitest';
import { linkProjectToChat, listLinkedProjects } from '../chat-linked-projects';
import {
  archiveChat,
  countChatsByProject,
  findChatByWorktree,
  getChatById,
  hasOtherChatsSharingWorktree,
  listAllArchivedChats,
  listAllChats,
  listChatsForProject,
  listPinnedChatsForProjects,
  pageChatsForProjects,
  unarchiveChat,
} from '../chats';
import { deleteProject, listChatsDeletedWith } from '../projects';
import { deleteChatWithFlowQueueTasks } from '../task-queries/chat-flow-cleanup';
import { chats, projects, subChats } from '../../schema';
import { subAgents } from '../../schema/sub-agents';
import { freshDb, type TestDb } from '../../test-utils/fresh-db';
import { seedParent, seedSubAgent } from './test-fixtures';
import {
  forgetSubAgentWorktree,
  forgetWakes,
  getSubAgent,
  getSubAgentByChat,
  getSubAgentByTab,
  insertSubAgent,
  listSubAgentsInState,
  listSubAgentsOfTabs,
  updateSubAgent,
  withSubAgentChats,
} from './index';

let db: TestDb;
beforeEach(() => {
  db = freshDb();
  for (const id of ['shop', 'other'])
    db.insert(projects)
      .values({ id, name: id, path: `/repos/${id}` })
      .run();
});

const ids = (rows: Array<{ id: string }>) => rows.map(({ id }) => id);

describe('insertSubAgent', () => {
  it('makes a chat with one tab, both under its title, and the row that names them', async () => {
    seedParent(db, 'parent');

    const row = seedSubAgent(db, 'parent', { composerModelId: 'gpt-5.6', composerAutoMode: false });

    expect(await getChatById(db, row.chatId)).toMatchObject({
      name: 'Clean desk photo',
      provider: 'codex',
      mode: 'agent',
      archivedAt: null,
      composerModelId: 'gpt-5.6',
      composerAutoMode: false,
    });
    expect(db.select().from(subChats).all()).toContainEqual(
      expect.objectContaining({ id: row.subChatId, chatId: row.chatId, name: 'Clean desk photo' }),
    );
    expect(row).toMatchObject({ state: 'working', fromSeq: 0, wakes: 0, picturesShown: false });
    for (const found of [
      getSubAgent(db, row.id),
      getSubAgentByChat(db, row.chatId),
      getSubAgentByTab(db, row.subChatId),
    ])
      expect(found).toEqual(row);
    expect(getSubAgentByTab(db, 'parent-1')).toBeUndefined();
  });

  it("copies its parent's linked projects only when asked to", () => {
    db.insert(projects).values({ id: 'linked', name: 'Linked', path: __dirname }).run();
    seedParent(db, 'parent', { projectId: 'shop' });
    expect(linkProjectToChat(db, 'parent', 'linked')).toEqual({ ok: true });
    const start = (copyLinks: boolean) =>
      insertSubAgent(db, {
        parentChatId: 'parent',
        parentSubChatId: 'parent-1',
        startedAt: 1,
        copyLinks,
        chat: { name: 'Look', projectId: 'shop' },
      });

    expect(ids(listLinkedProjects(db, start(true).chatId))).toEqual(['linked']);
    expect(listLinkedProjects(db, start(false).chatId)).toEqual([]);
  });

  it('makes nothing when its parent is gone', () => {
    expect(() => seedSubAgent(db, 'gone')).toThrow();
    expect(db.select().from(chats).all()).toEqual([]);
  });
});

describe('chat lists', () => {
  it('leave a sub-agent out, whatever is asked of them', async () => {
    seedParent(db, 'parent', { projectId: 'shop', pinnedAt: new Date() });
    const { chatId } = seedSubAgent(db, 'parent', { projectId: 'shop', pinnedAt: new Date() });

    const inShop = { projectIds: ['shop'], limit: 10 };
    expect(ids(await listAllChats(db))).toEqual(['parent']);
    expect(ids(await listChatsForProject(db, 'shop'))).toEqual(['parent']);
    expect(ids(await pageChatsForProjects(db, inShop))).toEqual(['parent']);
    expect(ids(await listPinnedChatsForProjects(db, ['shop']))).toEqual(['parent']);
    expect(await countChatsByProject(db)).toEqual([{ projectId: 'shop', count: 1, flowCount: 0 }]);

    db.update(chats).set({ archivedAt: new Date() }).run();
    expect(ids(await listAllArchivedChats(db))).toEqual(['parent']);
    expect(await getChatById(db, chatId)).not.toBeNull();
  });
});

describe('a shared worktree', () => {
  const worktree = { projectId: 'shop', worktreePath: '/wt/shop', branch: 'b' };

  it("is its parent's: a sub-agent neither holds nor owns it", async () => {
    seedParent(db, 'parent', { ...worktree, updatedAt: new Date(1_000) });
    seedSubAgent(db, 'parent', { ...worktree, updatedAt: new Date(9_000) });

    expect(await hasOtherChatsSharingWorktree(db, 'parent', '/wt/shop')).toBe(false);
    expect((await findChatByWorktree(db, '/wt/shop'))?.id).toBe('parent');
  });

  it('stays held by an ordinary chat that shares it', async () => {
    seedParent(db, 'parent', worktree);
    seedParent(db, 'fork', worktree);
    seedSubAgent(db, 'parent', worktree);

    expect(await hasOtherChatsSharingWorktree(db, 'parent', '/wt/shop')).toBe(true);
  });

  it('is forgotten once removed, but not another one', async () => {
    seedParent(db, 'parent', worktree);
    const here = seedSubAgent(db, 'parent', worktree);
    const there = seedSubAgent(db, 'parent', { ...worktree, worktreePath: '/wt/before' });

    forgetSubAgentWorktree(db, 'parent', '/wt/shop');

    expect((await getChatById(db, here.chatId))?.worktreePath).toBeNull();
    expect((await getChatById(db, there.chatId))?.worktreePath).toBe('/wt/before');
  });
});

describe('archiving and deleting a parent', () => {
  it('archives its sub-agents, ends what worked, and brings them back with it', async () => {
    seedParent(db, 'parent');
    seedParent(db, 'neighbour');
    const working = seedSubAgent(db, 'parent');
    const done = seedSubAgent(db, 'parent', {}, { state: 'done', endedAt: 5 });
    const other = seedSubAgent(db, 'neighbour');

    archiveChat(db, 'parent');

    expect((await getChatById(db, working.chatId))?.archivedAt).toBeInstanceOf(Date);
    expect((await getChatById(db, done.chatId))?.archivedAt).toBeInstanceOf(Date);
    expect((await getChatById(db, other.chatId))?.archivedAt).toBeNull();
    expect(getSubAgent(db, working.id)).toMatchObject({ state: 'stopped' });
    expect(getSubAgent(db, working.id)?.endedAt).toBeGreaterThan(0);
    expect(getSubAgent(db, done.id)).toMatchObject({ state: 'done', endedAt: 5 });
    expect(getSubAgent(db, other.id)).toMatchObject({ state: 'working' });

    await unarchiveChat(db, 'parent');
    expect((await getChatById(db, working.chatId))?.archivedAt).toBeNull();
    expect((await getChatById(db, done.chatId))?.archivedAt).toBeNull();
  });

  it('deletes the chats of its sub-agents, so none turns up in a list', async () => {
    seedParent(db, 'parent');
    seedParent(db, 'neighbour');
    seedSubAgent(db, 'parent');
    const other = seedSubAgent(db, 'neighbour');

    expect(deleteChatWithFlowQueueTasks(db, 'parent')).toEqual({ deleted: true });

    expect(ids(db.select().from(chats).all()).sort()).toEqual(['neighbour', other.chatId].sort());
    expect(ids(db.select().from(subAgents).all())).toEqual([other.id]);
  });

  it('takes a sub-agent of another project along with the project, but not its worktree', async () => {
    seedParent(db, 'parent', { projectId: 'shop', worktreePath: '/wt/shop', branch: 'b' });
    const at = { projectId: 'other', worktreePath: '/wt/other', branch: 'c' };
    const child = seedSubAgent(db, 'parent', at);
    const gone = [
      { id: 'parent', worktreePath: '/wt/shop', branch: 'b' },
      { id: child.chatId, worktreePath: null, branch: null },
    ];

    expect(listChatsDeletedWith(db, 'shop')).toEqual(gone);
    expect(await deleteProject(db, 'shop')).toMatchObject({ deleted: true, deletedChats: gone });

    expect(db.select().from(chats).all()).toEqual([]);
  });

  it('names each chat once, with its sub-agents after it', () => {
    seedParent(db, 'a');
    seedParent(db, 'b');
    const child = seedSubAgent(db, 'a');

    expect(withSubAgentChats(db, ['a', 'b', child.chatId])).toEqual(['a', 'b', child.chatId]);
    expect(withSubAgentChats(db, ['b'])).toEqual(['b']);
    expect(withSubAgentChats(db, [])).toEqual([]);
  });
});

describe('updateSubAgent', () => {
  it('writes only over the state it was read in, so one of two endings wins', () => {
    seedParent(db, 'parent');
    const { id } = seedSubAgent(db, 'parent');

    expect(updateSubAgent(db, id, { state: 'stopped', endedAt: 2 }, 'working')).toMatchObject({
      state: 'stopped',
    });
    expect(updateSubAgent(db, id, { state: 'done', endedAt: 3 }, 'working')).toBeUndefined();
    expect(getSubAgent(db, id)).toMatchObject({ state: 'stopped', endedAt: 2 });
  });
});

describe('listing', () => {
  it('finds sub-agents by parent tab, oldest first, and by state', () => {
    seedParent(db, 'a');
    seedParent(db, 'b');
    const late = seedSubAgent(db, 'a', {}, { startedAt: 9 });
    const early = seedSubAgent(db, 'a', {}, { startedAt: 3, state: 'done' });
    const other = seedSubAgent(db, 'b', {}, { startedAt: 5 });

    expect(ids(listSubAgentsOfTabs(db, ['a-1']))).toEqual([early.id, late.id]);
    expect(ids(listSubAgentsOfTabs(db, []))).toEqual([]);
    expect(ids(listSubAgentsInState(db, 'working')).sort()).toEqual([late.id, other.id].sort());
  });

  it("starts one parent's count of wakes over", () => {
    seedParent(db, 'a');
    seedParent(db, 'b');
    const mine = seedSubAgent(db, 'a', {}, { wakes: 4 });
    const other = seedSubAgent(db, 'b', {}, { wakes: 4 });

    forgetWakes(db, 'a-1');

    expect(getSubAgent(db, mine.id)?.wakes).toBe(0);
    expect(getSubAgent(db, other.id)?.wakes).toBe(4);
  });
});
