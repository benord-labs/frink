import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { chats, projects } from '../../db/schema';
import { freshDb } from '../../db/test-utils/fresh-db';
import { chatSourceFolder } from './page-target';

async function chatIn(projectPath: string | null, worktreePath: string | null = null) {
  const db = freshDb();
  if (projectPath)
    await db.insert(projects).values({ id: 'proj', name: 'Shop', path: projectPath });
  await db
    .insert(chats)
    .values({ id: 'chat', projectId: projectPath ? 'proj' : null, worktreePath });
  return db;
}

describe('chatSourceFolder', () => {
  const project = mkdtempSync(path.join(tmpdir(), 'pick-project-'));
  const worktree = mkdtempSync(path.join(tmpdir(), 'pick-worktree-'));
  const missing = path.join(project, 'deleted-worktree');

  it("maps into the chat's worktree, or its project when the worktree is gone", async () => {
    expect(await chatSourceFolder('chat', await chatIn(project, worktree))).toBe(worktree);
    expect(await chatSourceFolder('chat', await chatIn(project, missing))).toBe(project);
  });

  it('vouches for no folder for a general chat, a virtual project or a deleted one', async () => {
    expect(await chatSourceFolder('chat', await chatIn(null))).toBeNull();
    expect(await chatSourceFolder('chat', await chatIn('virtual://scratch'))).toBeNull();
    expect(await chatSourceFolder('chat', await chatIn(missing))).toBeNull();
  });
});
