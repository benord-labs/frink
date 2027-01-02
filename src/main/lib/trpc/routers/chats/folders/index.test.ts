import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../../../db';
import * as flowRuns from '../../../../db/repos/flow-runs';
import { chats } from '../../../../db/schema';
import { freshDb } from '../../../../db/test-utils/fresh-db';
import { makeLocalChat } from '../test-factories';
import { chatFoldersRouter } from './index';

const caller = chatFoldersRouter.createCaller({ getWindow: () => null });

beforeEach(() => {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(flowRuns, 'getBatchIdByChatId').mockResolvedValue(new Map([['b', 'batch-1']]));
  for (const id of ['a', 'b'])
    db.insert(chats)
      .values(makeLocalChat({ id, projectId: null }))
      .run();
});

describe('chatFoldersRouter', () => {
  it('answers every change with the folders and the rows of the chats in them', async () => {
    const made = await caller.create({
      projectId: null,
      name: '  Working on ',
      chatIds: ['a', 'b'],
    });
    expect(made.folders).toEqual([
      { id: made.createdId, projectId: null, name: 'Working on', chatIds: ['a', 'b'] },
    ]);
    // The batch id comes along: a chat of a Flow's batch stays in the batch's own group.
    expect(made.chats.map((chat) => [chat.id, chat.batchId])).toEqual([
      ['a', null],
      ['b', 'batch-1'],
    ]);

    const renamed = await caller.rename({ id: made.createdId, name: 'Later' });
    expect(renamed.folders[0].name).toBe('Later');
    const filed = await caller.file({ chatIds: ['a'], folderId: null });
    expect(filed.folders[0].chatIds).toEqual(['b']);
    expect(await caller.remove({ id: made.createdId })).toEqual({ folders: [], chats: [] });
    expect(await caller.list()).toEqual({ folders: [], chats: [] });
  });

  it('refuses a folder with no name', async () => {
    await expect(caller.create({ projectId: null, name: '   ' })).rejects.toThrow();
  });
});
