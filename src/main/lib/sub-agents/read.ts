import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { FILE_WRITE_TOOLS } from '../../../shared/types/permissions';
import type { SubAgentReading } from '../../../shared/types/sub-agents';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import { getProjectById } from '../db/repos/projects';
import { findNewestInTranscript, proseFrom } from '../db/repos/sub-chat-messages';
import { getSubAgent, type SubAgentRow, updateSubAgent } from '../db/repos/sub-agents';
import { drawnPicture } from '../mobile/domain/pictures/drawn';
import { SUB_AGENT_TIMING, subAgentHost } from './host';
import { isAsking, stateOf } from './view';

/** The live turn that asks. An id is only accepted from the tab that started it. */
export type SubAgentCaller = { chatId: string; subChatId: string };

/** Why it was not done, in words for the agent. */
export type SubAgentRefusal = { refused: string };

export type SubAgentWait = { waitSeconds: number; signal?: AbortSignal };

export const notYours = (id: string): SubAgentRefusal => ({
  refused: `This chat has no sub-agent ${id}. list_agents shows the ones it started.`,
});

/** The sub-agent this tab started under that id; undefined for any other id. */
export function ownRow({ subChatId }: SubAgentCaller, id: string): SubAgentRow | undefined {
  const row = getSubAgent(getDatabase(), id);
  return row?.parentSubChatId === subChatId ? row : undefined;
}

const TOOL = 'tool-';
const finishedStep = z.object({
  type: z.string().startsWith(TOOL),
  state: z.literal('output-available'),
  input: z
    .object({
      file_path: z.string(),
      notebook_path: z.string(),
      /** Codex names every file of one edit. */
      changes: z.array(z.object({ path: z.string() })),
    })
    .partial(),
});

/** The files a write or edit step names; none for any other part. */
function writtenIn<Part>(part: Part): string[] {
  const step = finishedStep.safeParse(part).data;
  if (!step || !FILE_WRITE_TOOLS.has(step.type.slice(TOOL.length))) return [];
  const { file_path: file, notebook_path: notebook, changes = [] } = step.input;
  return [file, notebook, ...changes.map(({ path }) => path)].flatMap((path) => path ?? []);
}

async function folderOf(chatId: string): Promise<string> {
  const db = getDatabase();
  const chat = await getChatById(db, chatId);
  if (chat?.worktreePath && existsSync(chat.worktreePath)) return chat.worktreePath;
  const project = chat?.projectId ? await getProjectById(db, chat.projectId) : null;
  return project?.path ?? homedir();
}

const onDisk = (paths: string[]): string[] =>
  [...new Set(paths)].filter((path) => existsSync(path));

/** What a job that is over left: all it said and made since the job began. */
async function madeIn({ chatId, subChatId, fromSeq }: SubAgentRow) {
  const db = getDatabase();
  const replies = proseFrom(db, subChatId, fromSeq).filter(({ role }) => role === 'assistant');
  const ids = new Set(replies.map(({ messageId }) => messageId));
  const parts: unknown[] = [];
  let left = ids.size;
  findNewestInTranscript(db, subChatId, ({ id, parts: said }) => {
    if (ids.has(id)) {
      parts.unshift(...(said ?? []));
      left -= 1;
    }
    return left <= 0 || undefined;
  });
  const folder = await folderOf(chatId);
  return {
    answer: replies
      .flatMap(({ texts }) => texts)
      .map((text) => text.trim())
      .filter(Boolean)
      .join('\n\n'),
    pictures: onDisk(parts.flatMap((part) => drawnPicture(part)?.path ?? [])),
    files: onDisk(parts.flatMap(writtenIn).map((path) => resolve(folder, path))),
  };
}

/** Waits until it is over, needs permission or the time is up; the row as it is then. */
async function settled(
  caller: SubAgentCaller,
  id: string,
  { waitSeconds, signal }: SubAgentWait,
): Promise<SubAgentRow | undefined> {
  const until = subAgentHost.now() + waitSeconds * 1_000;
  for (;;) {
    const row = ownRow(caller, id);
    const isOpen = row && stateOf(row) === 'working';
    if (!isOpen || signal?.aborted || subAgentHost.now() >= until) return row;
    await sleep(SUB_AGENT_TIMING.pollMs);
  }
}

/** How it stands, once it is over, needs permission, or `waitSeconds` passed. Handing over the
 * answer of a job that is over counts as telling the parent, so no wake follows. */
export async function readSubAgent(
  caller: SubAgentCaller,
  id: string,
  wait: SubAgentWait = { waitSeconds: 0 },
): Promise<SubAgentReading | SubAgentRefusal> {
  const row = await settled(caller, id, wait);
  if (!row) return notYours(id);
  const { problem, picturesShown } = row;
  const state = stateOf(row);
  const now = { state, problem, picturesShown, isAsking: isAsking(row) };
  if (row.state === 'working') {
    return { ...now, answer: '', pictures: [], files: [] };
  }
  const made = await madeIn(row);
  // A turn that was stopped meanwhile never sees this answer.
  if (!wait.signal?.aborted) {
    updateSubAgent(getDatabase(), id, { toldAt: subAgentHost.now() }, row.state);
  }
  return { ...now, ...made };
}
