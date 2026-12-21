import type { PrRead } from './read';

/** A PR stamped this long before the chat began still counts as opened by it (clock skew). */
const CLOCK_SKEW_MS = 60_000;

type ChatOrigin = {
  createdAt: Date;
  /** The chat project's GitHub repository, `owner/repo`; null when the project records none. */
  repo: string | null;
};

/** Whether a PR a turn linked is the chat's own work: still open, opened by this GitHub account
 * after the chat began, and in the chat's repository whenever the project records one. */
export function isChatsOwnPr(read: PrRead, viewer: string, chat: ChatOrigin): boolean {
  const opened = Date.parse(read.createdAt) >= chat.createdAt.getTime() - CLOCK_SKEW_MS;
  const sameRepo = chat.repo === null || chat.repo.toLowerCase() === read.repo.toLowerCase();
  return read.state === 'OPEN' && read.author === viewer && opened && sameRepo;
}

export function projectRepo(project: { gitOwner: string | null; gitRepo: string | null } | null) {
  return project?.gitOwner && project.gitRepo ? `${project.gitOwner}/${project.gitRepo}` : null;
}
