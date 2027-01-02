export type MobileDiffLine = {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  oldNo?: number;
  newNo?: number;
};
export type MobileChangedFile = {
  /** Relative to the chat's worktree. */
  path: string;
  status: 'added' | 'deleted' | 'modified' | 'renamed';
  additions: number;
  deletions: number;
  hunks: { header: string; lines: MobileDiffLine[] }[];
  /** Why `hunks` is empty: a binary file, a file that may hold secrets, or no room left. */
  omitted?: 'binary' | 'secret' | 'size';
};
/** `truncated` is true when some content was left out to keep the answer small. */
export type MobileChatChanges = {
  additions: number;
  deletions: number;
  /** Every changed file, including any `files` leaves out; a binary-only change counts no lines. */
  fileCount: number;
  files: MobileChangedFile[];
  truncated: boolean;
};
