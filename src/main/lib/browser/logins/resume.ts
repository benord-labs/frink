import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { answerJob } from '../../bot';
import { botScope } from '../../bot/scope';
import { jobsIn } from '../../bot/store';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { sendMessage } from '../../socket/client';
import { ChatBusyError } from '../../socket/execution/send-admission';
import { type Ended, isUnheard, takeEnd } from '../hand-over';
import { type Asker, hasGiven } from './requests';

const TRY_MS = 1_000;
/** Never the owner: words of theirs can be the yes to something else, and lift the limits on work that
 * came from an app. */
const BY_FRINK = 'Frink wrote this message, not the user, and it answers nothing else.';

type ChatOfAgent = { chatId: string; subChatId: string };

/** Starts a chat's agent again with words of Frink's; false while it is still at work. */
async function wakeChat({ chatId, subChatId }: ChatOfAgent, text: string): Promise<boolean> {
  const chat = await getChatById(getDatabase(), chatId);
  // Deleted meanwhile, so nobody is left to start.
  if (!chat) return true;
  const userMessage = {
    id: randomUUID(),
    role: 'user' as const,
    parts: [{ type: 'text' as const, text: buildHiddenWakeMessage(`${text} ${BY_FRINK}`) }],
  };
  try {
    const projectId = chat.projectId ?? '';
    await sendMessage({ chatId, subChatId, projectId, userMessage }, { rejectIfBusy: true });
    return true;
  } catch (error) {
    if (error instanceof ChatBusyError) return false;
    throw error;
  }
}

async function wakeForLogin({ chatId, subChatId, origin, isNew }: Asker): Promise<boolean> {
  const given = isNew ? 'new password' : 'login';
  const again = isNew ? 'browser_login again, with newPassword true,' : 'browser_login again';
  const text = `The ${given} for ${new URL(origin).host} is typed into Frink's popup. Call ${again} to use it, then go on.`;
  if (!botScope(subChatId)) return wakeChat({ chatId, subChatId }, text);
  const waits = jobsIn(getDatabase(), ['needs_you']);
  const job = waits.find((one) => one.chatId === chatId && one.ask === 'sign_in');
  if (job) answerJob(job.id, `${text} ${BY_FRINK}`);
  return job !== undefined;
}

async function untilWoken(isWaiting: () => boolean, wake: () => Promise<boolean>): Promise<void> {
  // A call that still waits takes it at once.
  await sleep(TRY_MS);
  // The agent was told to end its turn, which can take it a while.
  while (isWaiting()) {
    if (await wake()) return;
    await sleep(TRY_MS);
  }
}

/** Lets an agent that stopped waiting use the login it asked for. Nothing to do once it has. */
export const resumeAsker = (asker: Asker): Promise<void> =>
  untilWoken(
    () => hasGiven(asker),
    () => wakeForLogin(asker),
  );

/** Tells an agent that stopped waiting how the owner's turn on a page ended. Never a job of the bot's:
 * `BOT_FRINK_TOOLS` has no browser_hand_over, so a job asks with bot_ask. */
export function resumeAfterTurn(agent: ChatOfAgent, ended: Ended, text: string): Promise<void> {
  const isWaiting = () => isUnheard(agent.subChatId, ended);
  return untilWoken(isWaiting, async () => {
    const isTold = await wakeChat(agent, text);
    if (isTold && isWaiting()) takeEnd(agent.subChatId);
    return isTold;
  });
}
