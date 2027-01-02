import { execGit } from '../shell-env';

/**
 * `git worktree prune` — clears administrative entries for worktrees whose directories no longer
 * exist on disk (stale registrations). Repo-wide by design, so only call it from the boot sweep
 * (no chat teardown in-flight) — never per-teardown, where a sibling's momentarily-missing dir
 * could be pruned out from under a live fork.
 */
export async function pruneWorktrees(
  mainRepoPath: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    await execGit(['-C', mainRepoPath, 'worktree', 'prune'], { timeout: 60_000 });
    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : String(error) };
  }
}
