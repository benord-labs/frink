/**
 * Check whether a git status result contains any modified files
 * (staged, unstaged, or untracked).
 *
 * Used by sidebar footer, split-view pane headers, and active-chat diff sidebar
 * to show a "modified files" indicator.
 */
export function hasModifiedFiles(
  gitStatus:
    | {
        staged?: unknown[];
        unstaged?: unknown[];
        untracked?: unknown[];
      }
    | null
    | undefined,
): boolean {
  if (!gitStatus) return false;
  return (
    (gitStatus.staged?.length ?? 0) +
      (gitStatus.unstaged?.length ?? 0) +
      (gitStatus.untracked?.length ?? 0) >
    0
  );
}

/** How many distinct files a git status result lists; a file both staged and unstaged counts once. */
export function modifiedFileCount(
  gitStatus:
    | {
        staged?: { path: string }[];
        unstaged?: { path: string }[];
        untracked?: { path: string }[];
      }
    | null
    | undefined,
): number {
  if (!gitStatus) return 0;
  const files = [
    ...(gitStatus.staged ?? []),
    ...(gitStatus.unstaged ?? []),
    ...(gitStatus.untracked ?? []),
  ];
  return new Set(files.map((file) => file.path)).size;
}
