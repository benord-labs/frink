import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { AI_PROVIDERS, type AiProviderId } from '../../../shared/lib/ai-providers';
import { resolveComposerSettings } from '../../../shared/lib/execution-settings';
import { isClaudeUltraModel } from '../../../shared/lib/models';
import { CLAUDE_ULTRA_SUFFIX } from '../../../shared/lib/models/claude-catalog';
import type { SubAgentFollowUp, SubAgentJob, SubAgentLink } from '../../../shared/types/sub-agents';
import { isBotHome } from '../bot/home/store';
import { readMemory } from '../bot/store';
import { updateComposerSettings } from '../chat-composer';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import {
  getAiAccountType,
  getChatAiAccount,
  getProjectAiAccount,
} from '../db/repos/project-ai-accounts';
import { getProjectById } from '../db/repos/projects';
import {
  insertSubAgent,
  renewSubAgentLinks,
  type SubAgentRow,
  updateSubAgent,
} from '../db/repos/sub-agents';
import { type Chat, chats, claudeCodeCredentials, subChats } from '../db/schema';
import { ChatBusyError } from '../socket/execution/send-admission';
import { subAgentChanged } from './changes';
import { subAgentHost } from './host';
import { JobGone, newJob, reportTrouble, sendJob } from './jobs';
import { jobMessage, titleOf } from './message';
import { notYours, ownRow, type SubAgentCaller, type SubAgentRefusal } from './read';

const NO_PARENT = { refused: 'Frink could not find this chat, so nobody was asked.' };
const STOPPED = { refused: 'It was stopped before it could start.' };
const STILL_WORKING = {
  refused: 'That sub-agent is still at work. You are woken when it is done.',
};

type Login = { provider: string; projectId: string | null };

/** The parent's own login on the same provider, else the project's if it is of that provider, else
 * that provider's default. Null when there is none. */
async function loginFor(parent: Chat, { provider, projectId }: Login): Promise<string | null> {
  const db = getDatabase();
  const own = parent.provider === provider ? await getChatAiAccount(db, parent) : null;
  if (own) return own.id;
  const chosen = projectId ? await getProjectAiAccount(db, projectId) : null;
  if (chosen && (await getAiAccountType(db, chosen.id)) === provider) return chosen.id;
  const usual = db
    .select({ id: claudeCodeCredentials.id })
    .from(claudeCodeCredentials)
    .where(eq(claudeCodeCredentials.type, provider))
    .orderBy(desc(claudeCodeCredentials.isDefault))
    .get();
  return usual?.id ?? null;
}

const placeOf = ({ projectId, worktreePath, branch, baseBranch }: Chat) => ({
  projectId,
  worktreePath,
  branch,
  baseBranch,
});

/** Where a new one works: where its parent does, or in the project the bot chose for it. */
async function placeFor(parent: Chat, projectId: string | null) {
  if (projectId === null) return placeOf(parent);
  const db = getDatabase();
  if (!isBotHome(db, parent.id) || !(await getProjectById(db, projectId))) return null;
  return { projectId, worktreePath: null, branch: null, baseBranch: null };
}

/** What the owner chose for the parent; never left empty, as that would turn Auto on. */
const autoOf = ({ composerAutoMode: autoMode }: Chat): boolean =>
  resolveComposerSettings({ autoMode }, undefined).autoMode;

/** Ultra has many agents work at once, which nobody watches here. */
const withoutUltra = (model: string | null): string | null =>
  model && isClaudeUltraModel(model) ? model.slice(0, -CLAUDE_ULTRA_SUFFIX.length) : model;

/** The parent's own model and speed on the same provider, else that provider's usual ones. */
function modelFor(parent: Chat, agent: AiProviderId, model: string | null) {
  const isSame = parent.provider === agent;
  return {
    composerModelId: model ?? (isSame ? withoutUltra(parent.composerModelId) : null),
    composerCodexSpeed: isSame ? parent.composerCodexSpeed : null,
    composerAutoMode: autoOf(parent),
  };
}

function whyNot<Thrown>(error: Thrown): SubAgentRefusal {
  if (error instanceof JobGone) return STOPPED;
  if (error instanceof ChatBusyError) return STILL_WORKING;
  reportTrouble(error, 'starting a job');
  const why = error instanceof Error ? error.message : String(error);
  return { refused: `The sub-agent could not start: ${why}` };
}

type Job = Parameters<typeof jobMessage>[2];

/** The bot would have to pass them on by itself, and forgets. */
const rulesOf = (parent: Chat): string =>
  isBotHome(getDatabase(), parent.id) ? readMemory(getDatabase()).trim() : '';

async function give(row: SubAgentRow, projectId: string | null, job: Job): Promise<void> {
  const { chatId, subChatId } = row;
  const userMessage = await jobMessage(subChatId, randomUUID(), job);
  await sendJob(row, { chatId, subChatId, projectId: projectId ?? '', userMessage });
}

/** Starts a job in a new chat and returns at once; the caller is woken when it is over. */
export async function startSubAgent(
  caller: SubAgentCaller,
  job: SubAgentJob,
): Promise<SubAgentLink | SubAgentRefusal> {
  const db = getDatabase();
  const { task, agent, files } = job;
  const parent = await getChatById(db, caller.chatId);
  if (!parent) return NO_PARENT;
  const place = await placeFor(parent, job.projectId);
  if (!place) return { refused: `There is no project ${job.projectId} for this chat to choose.` };
  const { projectId } = place;
  const accountId = await loginFor(parent, { provider: agent, projectId });
  if (!accountId) {
    return { refused: `Frink has no ${AI_PROVIDERS[agent].longName} login, so nobody was asked.` };
  }
  const title = job.title ?? titleOf(task);
  const settings = modelFor(parent, agent, job.model);
  const row = insertSubAgent(db, {
    parentChatId: parent.id,
    parentSubChatId: caller.subChatId,
    startedAt: subAgentHost.now(),
    sending: job.sending,
    copyLinks: job.projectId === null,
    chat: { name: title, provider: agent, accountId, ...place, ...settings },
  });
  try {
    // Says it to every window too: one that opens the chat would else send its own defaults.
    updateComposerSettings(row.chatId, { autoMode: settings.composerAutoMode });
    subAgentChanged(row);
    await give(row, projectId, {
      task,
      files,
      isFirst: true,
      rules: rulesOf(parent),
      sending: job.sending,
    });
  } catch (error) {
    // It never did anything, so nothing of it stays.
    db.delete(chats).where(eq(chats.id, row.chatId)).run();
    subAgentChanged(row);
    return whyNot(error);
  }
  return { id: row.id, chatId: row.chatId, agent, model: settings.composerModelId, title };
}

/** Brings a sub-agent in line with its parent as that is now: its Auto setting, its folder, its linked
 * projects and, when its own login was removed, a login. Gives the chat as it then is. */
async function refresh(row: SubAgentRow, chat: Chat, parent: Chat): Promise<Chat> {
  const db = getDatabase();
  updateComposerSettings(chat.id, { autoMode: autoOf(parent) });
  // One the bot sent to a project of its own choice stays there.
  const hasOwnPlace = isBotHome(db, parent.id);
  const place = placeOf(hasOwnPlace ? chat : parent);
  const { provider } = chat;
  const login = await getChatAiAccount(db, chat);
  const accountId = login?.id ?? (await loginFor(parent, { provider, projectId: place.projectId }));
  db.transaction(() => {
    db.update(chats)
      .set({ ...place, accountId })
      .where(eq(chats.id, chat.id))
      .run();
    if (!hasOwnPlace) renewSubAgentLinks(db, row);
  });
  const isSameFolder =
    place.projectId === chat.projectId && place.worktreePath === chat.worktreePath;
  // A session belongs to its folder; without one the agent gets the chat's own transcript.
  if (!isSameFolder) {
    db.update(subChats).set({ sessionId: null }).where(eq(subChats.id, row.subChatId)).run();
  }
  return { ...chat, ...place, accountId };
}

/** Gives a sub-agent that is not working its next job, in the same chat. */
export async function followUp(
  caller: SubAgentCaller,
  { id, task, files, sending }: SubAgentFollowUp,
): Promise<SubAgentLink | SubAgentRefusal> {
  const db = getDatabase();
  const row = ownRow(caller, id);
  if (!row) return notYours(id);
  if (row.state === 'working') return STILL_WORKING;
  const [chat, parent] = await Promise.all([
    getChatById(db, row.chatId),
    getChatById(db, row.parentChatId),
  ]);
  if (!chat || !parent) return NO_PARENT;
  // Taken before anything can yield, so that of two jobs at once one is refused.
  const taken = updateSubAgent(db, id, { ...newJob(subAgentHost.now()), sending }, row.state);
  if (!taken) return STILL_WORKING;
  subAgentChanged(taken);
  try {
    const { projectId } = await refresh(row, chat, parent);
    await give(taken, projectId, {
      task,
      files,
      isFirst: false,
      rules: rulesOf(parent),
      sending,
    });
  } catch (error) {
    const { state, startedAt, endedAt, problem, toldAt, picturesShown, sending: was } = row;
    const before = { state, startedAt, endedAt, problem, toldAt, picturesShown, sending: was };
    if (updateSubAgent(db, id, before, 'working')) subAgentChanged(row);
    return whyNot(error);
  }
  const { provider: agent, composerModelId: model, name } = chat;
  return { id, chatId: chat.id, agent, model, title: name ?? '' };
}
