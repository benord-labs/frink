import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeLocalChat } from '../../../trpc/routers/chats/test-factories';
import { chats, projects } from '../../schema';
import { chatFolderMembers } from '../../schema/chat-folders';
import { freshDb, type TestDb } from '../../test-utils/fresh-db';
import { forkChatWithSubChats, moveChatToProjectLocal, pageChatsForProjects } from '../chats';
import {
  createChatFolder,
  fileChats,
  listChatFolders,
  removeChatFolder,
  renameChatFolder,
} from './index';

const QUIET_SINCE = new Date('2026-01-01T00:00:00.000Z');
const NOWHERE = { worktreePath: null, branch: null, baseBranch: null, stalePrunedProjectId: null };

let db: TestDb;
/** Each folder as `name: its chats`, in the order the sidebar gets them. */
const folderLines = () =>
  listChatFolders(db).folders.map((folder) => `${folder.name}: ${folder.chatIds.join(',')}`);
const loosePage = async () =>
  (await pageChatsForProjects(db, { projectIds: ['p1'], limit: 10, looseOnly: true })).map(
    (chat) => chat.id,
  );

beforeEach(() => {
  db = freshDb();
  for (const id of ['p1', 'p2'])
    db.insert(projects)
      .values({ id, name: id, path: `/${id}` })
      .run();
  for (const id of ['a', 'b', 'c']) {
    const row = makeLocalChat({ id, projectId: 'p1', updatedAt: QUIET_SINCE });
    db.insert(chats).values(row).run();
  }
});

describe('chat folders', () => {
  it('lists folders A to Z whatever their case, the empty ones too', () => {
    createChatFolder(db, { projectId: 'p1', name: 'working on', chatIds: ['a'] });
    createChatFolder(db, { projectId: 'p1', name: 'Later', chatIds: [] });
    expect(folderLines()).toEqual(['Later: ', 'working on: a']);
  });

  it('keeps a chat in one folder at a time, and takes it out again', async () => {
    const first = createChatFolder(db, { projectId: 'p1', name: 'first', chatIds: ['a', 'b'] });
    const second = createChatFolder(db, { projectId: 'p1', name: 'second', chatIds: [] });
    expect(await loosePage()).toEqual(['c']);

    fileChats(db, ['a'], second);
    expect(folderLines()).toEqual(['first: b', 'second: a']);

    fileChats(db, ['a', 'b'], null);
    expect(folderLines()).toEqual(['first: ', 'second: ']);
    expect(await loosePage()).toEqual(['c', 'b', 'a']);
    renameChatFolder(db, first, 'renamed');
    expect(folderLines()).toEqual(['renamed: ', 'second: ']);
  });

  it('does not count filing as activity in the chat', () => {
    createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a'] });
    expect(listChatFolders(db).chats[0].updatedAt).toEqual(QUIET_SINCE);
  });

  it('keeps every chat when its folder is removed', async () => {
    const id = createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a'] });
    removeChatFolder(db, id);
    expect(folderLines()).toEqual([]);
    expect(await loosePage()).toEqual(['c', 'b', 'a']);
  });

  it('leaves an archived chat out, and has it back once it is restored', () => {
    createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a'] });
    const setArchived = (archivedAt: Date | null) =>
      db.update(chats).set({ archivedAt }).where(eq(chats.id, 'a')).run();
    setArchived(new Date());
    expect(folderLines()).toEqual(['f: ']);
    setArchived(null);
    expect(folderLines()).toEqual(['f: a']);
  });

  it('lets go of a chat that moves to another project, not one that stays in its own', async () => {
    createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a', 'b'] });
    await moveChatToProjectLocal(db, 'a', { projectId: 'p1', ...NOWHERE });
    await moveChatToProjectLocal(db, 'b', { projectId: 'p2', ...NOWHERE });
    expect(folderLines()).toEqual(['f: a']);
  });

  it('takes only chats of its own project, every clone of it included', () => {
    const remote = { gitRemoteUrl: 'https://github.com/acme/app' };
    db.update(projects).set(remote).where(eq(projects.id, 'p1')).run();
    const clone = { id: 'p1-clone', name: 'clone', path: '/clone', ...remote };
    db.insert(projects).values(clone).run();
    for (const [id, projectId] of [
      ['in-clone', 'p1-clone'],
      ['elsewhere', 'p2'],
      ['general', null],
    ] as const) {
      db.insert(chats).values(makeLocalChat({ id, projectId })).run();
    }
    // An Undo or a second drop can name a chat that has moved or been deleted since.
    const asked = ['a', 'in-clone', 'elsewhere', 'general', 'deleted'];
    const id = createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: asked });
    expect(folderLines()).toEqual(['f: a,in-clone']);

    fileChats(db, ['elsewhere'], id);
    expect(folderLines()).toEqual(['f: a,in-clone']);
    expect(() => fileChats(db, ['a'], 'removed')).toThrow('no longer there');
  });

  it('starts a fork in the folder of its source', async () => {
    createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a'] });
    const fork = await forkChatWithSubChats(db, 'a');
    await forkChatWithSubChats(db, 'b');
    expect(listChatFolders(db).folders[0].chatIds.sort()).toEqual(['a', fork.chat.id].sort());
  });

  it('goes with its project, and forgets a deleted chat', () => {
    createChatFolder(db, { projectId: 'p1', name: 'f', chatIds: ['a', 'b'] });
    createChatFolder(db, { projectId: null, name: 'general', chatIds: [] });
    db.delete(chats).where(eq(chats.id, 'a')).run();
    expect(folderLines()).toEqual(['f: b', 'general: ']);
    db.delete(projects).where(eq(projects.id, 'p1')).run();
    expect(folderLines()).toEqual(['general: ']);
    expect(db.select().from(chatFolderMembers).all()).toEqual([]);
  });
});
