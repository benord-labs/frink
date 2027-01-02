import { TRPCError } from '@trpc/server';
import { inArray } from 'drizzle-orm';
import log from 'electron-log';
import { z } from 'zod';
import { trackProjectOpened, trackWorkspaceDeleted } from '../../analytics';
import { appRunsFrom } from '../../apps/installed';
import { disposeChatBrowser } from '../../browser';
import { removeSubChatArtifacts } from '../../chat-artifacts';
import { getLaunchDirectory } from '../../cli';
import { getDatabase } from '../../db';
import {
  createProject as createProjectLocal,
  beginProjectDeletion,
  type DeleteProjectResult,
  deleteProject as deleteProjectLocal,
  getProjectById as getProjectByIdLocal,
  listChatsDeletedWith,
  listProjectsByRecentActivity,
  updateProject as updateProjectLocal,
} from '../../db/repos/projects';
import { chats, subChats } from '../../db/schema';
import { settleChatOwnedFlowDeletion } from '../../flows/deletion';
import { cancelFlowRunsForChatOrThrow } from '../../flows/engine';
import { getGitRemoteInfo } from '../../git';
import { gitCache } from '../../git/cache';
import { createGitHubCloner, openProjectAtPath, spawnGit } from '../../projects';
import { removeManagedBuildFolder, scaffoldBuild } from '../../project-scaffold';
import { abortActiveExecutionsForSubChats, clearCodexSession } from '../../socket/executor';
import { endSubAgentsOf } from '../../sub-agents/changes';
import { publicProcedure, router } from '../index';
import { removeProjectWorktrees } from './chats/teardown-worktree';
import { frinkUserHome } from '../../platform/frink-home';
import { pickFolder } from '../../../windows/pick-folder';

/** `chatIds`: the caller's snapshot of the project's chats, so the answer covers all of them. */
const deleteInput = z.object({ id: z.string(), chatIds: z.array(z.string()).optional() });

/** Which of `chatIds` no longer exist: the authoritative answer, whoever deleted them. */
async function goneChatIds(db: ReturnType<typeof getDatabase>, chatIds: string[] = []) {
  if (chatIds.length === 0) return [];
  const rows = await db.select({ id: chats.id }).from(chats).where(inArray(chats.id, chatIds));
  const remaining = new Set(rows.map((row) => row.id));
  return chatIds.filter((id) => !remaining.has(id));
}

type ProjectChat = { id: string; worktreePath: string | null };

/** Ends the agent turns and flow runs of a project's chats; returns the chats' sub-chats. */
async function stopChatWork(db: ReturnType<typeof getDatabase>, projectChats: ProjectChat[]) {
  if (projectChats.length === 0) return [];
  const chatIds = projectChats.map((chat) => chat.id);
  const subChatRows = await db
    .select({ id: subChats.id, chatId: subChats.chatId })
    .from(subChats)
    .where(inArray(subChats.chatId, chatIds));
  endSubAgentsOf(chatIds);
  abortActiveExecutionsForSubChats(
    subChatRows.map((row) => row.id),
    'project deleted',
  );
  // Cancel the flow runs these chats drive (JSON link, no FK cascade — else they keep running).
  for (const id of chatIds) await cancelFlowRunsForChatOrThrow(id);
  return subChatRows;
}

/** Drops what a deleted chat leaves in memory: its session, browser and git caches. */
function forgetDeletedChat(chat: ProjectChat): void {
  clearCodexSession(chat.id);
  disposeChatBrowser(chat.id);
  trackWorkspaceDeleted(chat.id);
  if (!chat.worktreePath) return;
  gitCache.invalidateStatus(chat.worktreePath);
  gitCache.invalidateParsedDiff(chat.worktreePath);
}

/** The delete itself, run while the project is marked as being deleted. */
async function deleteExistingProject(
  db: ReturnType<typeof getDatabase>,
  existing: NonNullable<Awaited<ReturnType<typeof getProjectByIdLocal>>>,
  chatIds: string[] | undefined,
) {
  // Capture chats (+ worktree refs) and abort their executor streams before the FK cascade nukes the rows.
  const projectChats = listChatsDeletedWith(db, existing.id);
  const subChatRows = await stopChatWork(db, projectChats);

  const attempts: DeleteProjectResult[] = [];
  await settleChatOwnedFlowDeletion(async () => {
    const result = await deleteProjectLocal(db, existing.id);
    attempts.push(result);
    return result;
  });
  // A concurrent delete already took the row (and ran the cleanup below): nothing left to do.
  const final = attempts.at(-1);
  const deletedChats = final?.deleted && final.removed ? final.deletedChats : undefined;
  if (!deletedChats) return { project: null, deletedChatIds: await goneChatIds(db, chatIds) };
  // Clean up the chats the cascade really dropped, not the pre-delete snapshot: a chat moved to
  // another project in between survives, and keeps its session, cache and worktree.
  for (const chat of deletedChats) forgetDeletedChat(chat);
  // Frink-managed builds live under ~/.frink/builds — remove the folder too (no-op for user dirs),
  // unless an added app runs from it: the app keeps its data there.
  if (!appRunsFrom(existing.path)) {
    await removeManagedBuildFolder(existing.path, frinkUserHome());
  }
  void removeProjectWorktrees(db, existing.path, deletedChats).catch((error) =>
    log.warn('[projects.delete] worktree cleanup failed; boot sweep will reclaim', error),
  );
  const cascaded = deletedChats.map((c) => c.id);
  const goneSubChats = subChatRows.filter((row) => cascaded.includes(row.chatId));
  void removeSubChatArtifacts(goneSubChats.map((row) => row.id)).catch(() => {});
  const alsoGone = await goneChatIds(db, chatIds);
  return { project: existing, deletedChatIds: [...new Set([...cascaded, ...alsoGone])] };
}

/** Local-first projects router: every read/write goes through `db/repos/projects.ts`. */

const liveProjectDeps = {
  getDb: getDatabase,
  getGitRemoteInfo,
  trackProjectOpened,
  homeDir: frinkUserHome,
  spawnGit,
};
const cloneGitHubRepo = createGitHubCloner(liveProjectDeps);

export const projectsRouter = router({
  /**
   * Get launch directory from CLI args (consumed once)
   * Based on PR #16 by @caffeinum
   */
  getLaunchDirectory: publicProcedure.query(() => {
    return getLaunchDirectory();
  }),

  /**
   * List all local projects, most recently active first.
   */
  list: publicProcedure.query(async () => listProjectsByRecentActivity(getDatabase())),

  /**
   * Open folder picker and create (or refresh) a local project.
   */
  openFolder: publicProcedure.mutation(async ({ ctx }) => {
    const folderPath = await pickFolder(ctx.getWindow?.() ?? null, {
      title: 'Select Project Folder',
      buttonLabel: 'Open Project',
    });
    return folderPath ? openProjectAtPath(liveProjectDeps, folderPath) : null;
  }),

  /**
   * Goal-first scaffold (epic sc-788): turn a free-form goal into a gitless plain-folder
   * project under `~/.frink/builds/<slug>`. The renderer then opens a chat with
   * `useWorktree:false`. Non-technical users never see git/repo concepts.
   */
  scaffold: publicProcedure
    .input(z.object({ goal: z.string().trim().min(1) }))
    .mutation(async ({ input }) => {
      try {
        return await scaffoldBuild(input.goal);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        log.error('[projects.scaffold] Failed:', message, err);
        throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message });
      }
    }),

  /**
   * Rename a project.
   */
  rename: publicProcedure
    .input(z.object({ id: z.string(), name: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const db = getDatabase();
      return updateProjectLocal(db, input.id, { name: input.name });
    }),

  /**
   * Create a virtual folder for organizing chats (not tied to filesystem).
   */
  createFolder: publicProcedure
    .input(z.object({ name: z.string() }))
    .mutation(async ({ input }) => {
      const db = getDatabase();
      const virtualPath = `virtual://folders/${Date.now()}-${input.name.toLowerCase().replace(/\s+/g, '-')}`;
      const newProject = await createProjectLocal(db, {
        name: input.name,
        path: virtualPath,
      });
      return newProject;
    }),

  /**
   * Delete a project. FK cascade drops chats, sub_chats and project_ai_accounts.
   *
   * Aborts active executor streams BEFORE the delete so the SDK doesn't keep tool-calling
   * against rows we're about to cascade-nuke (mirrors the chats.delete fix, commit 6056c8).
   */
  delete: publicProcedure.input(deleteInput).mutation(async ({ input }) => {
    const db = getDatabase();
    const existing = await getProjectByIdLocal(db, input.id);
    if (!existing) return { project: null, deletedChatIds: await goneChatIds(db, input.chatIds) };
    // Held from before the snapshot until the cascade: no chat moves in or out in between.
    const release = beginProjectDeletion(input.id);
    try {
      return await deleteExistingProject(db, existing, input.chatIds);
    } finally {
      release();
    }
  }),

  /**
   * Clone a GitHub repo and create a local project.
   */
  cloneFromGitHub: publicProcedure
    .input(z.object({ repoUrl: z.string() }))
    .mutation(({ input }) => cloneGitHubRepo(input.repoUrl)),
});
