import { basename } from 'node:path';
import log from 'electron-log';
import { z } from 'zod';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { getProjectById } from '../../db/repos/projects';
import { listWorktrees } from '../../git/worktree';
import { readAgentWorktrees, saveAgentWorktrees } from '../store';

/** A shell command as every provider's turn stores it. */
const SHELL_PART = z.object({
  type: z.literal('tool-Bash'),
  input: z.object({ command: z.string() }),
});
const ADDS_WORKTREE = /\bworktree\s+add\b/;

async function noteFrom(chatId: string, commands: string[]): Promise<void> {
  const db = getDatabase();
  const chat = await getChatById(db, chatId);
  const project = chat?.projectId ? await getProjectById(db, chat.projectId) : null;
  const folder = chat?.worktreePath ?? project?.path;
  if (!folder) return;
  // The path itself may hold variables or be relative, so git says which folders exist.
  const words = new Set(commands.join(' ').split(/[\s"'`=;&|(){}/\\]+/));
  const made = (await listWorktrees(folder)).filter(
    ({ path, isMain }) => !isMain && words.has(basename(path)),
  );
  // Whoever made it first keeps it: a later command may only name it on the way to another.
  const known = readAgentWorktrees();
  const added = made.filter(({ path }) => !known[path]).map(({ path }) => [path, chatId]);
  if (added.length > 0) saveAgentWorktrees({ ...known, ...Object.fromEntries(added) });
}

/** Remembers the worktrees a finished turn made with its own git commands, for its chat. */
export async function noteAgentWorktrees(turn: { chatId: string; parts: unknown[] }) {
  const commands = turn.parts.flatMap((part) => {
    const command = SHELL_PART.safeParse(part).data?.input.command;
    return command && ADDS_WORKTREE.test(command) ? [command] : [];
  });
  if (commands.length === 0) return;
  await noteFrom(turn.chatId, commands).catch((error) =>
    log.warn('[brief] could not note a new worktree', error),
  );
}
