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
import { type Asker, hasGiven } from './requests';

const TRY_MS = 1_000;

/** Starts the agent again; false while it is still at work. Frink says so, never the owner: words of
 * theirs can be the yes to something else, and lift the limits on work that came from an app. */
async function wake({ chatId, subChatId, origin, isNew }: Asker): Promise<boolean> {
  const given = isNew ? 'new password' : 'login';
  const again = isNew ? 'browser_login again, with newPassword true,' : 'browser_login again';
  const text = `The ${given} for ${new URL(origin).host} is typed into Frink's popup. Call ${again} to use it, then go on. Frink wrote this message, not the user, and it answers nothing else.`;
  if (botScope(subChatId)) {
    const waits = jobsIn(getDatabase(), ['needs_you']);
    const job = waits.find((one) => one.chatId === chatId && one.ask === 'sign_in');
    if (job) answerJob(job.id, text);
    return job !== undefined;
  }
  const chat = await getChatById(getDatabase(), chatId);
  const userMessage = {
    id: randomUUID(),
    role: 'user' as const,
    parts: [{ type: 'text' as const, text: buildHiddenWakeMessage(text) }],
  };
  try {
    const projectId = chat?.projectId ?? '';
    await sendMessage({ chatId, subChatId, projectId, userMessage }, { rejectIfBusy: true });
    return true;
  } catch (error) {
    if (error instanceof ChatBusyError) return false;
    throw error;
  }
}

/** Lets an agent that stopped waiting use the login it asked for. Nothing to do once it has. */
export async function resumeAsker(asker: Asker): Promise<void> {
  // A call that still waits takes it at once.
  await sleep(TRY_MS);
  // The agent was told to end its turn, which can take it a while.
  while (hasGiven(asker)) {
    if (await wake(asker)) return;
    await sleep(TRY_MS);
  }
}
