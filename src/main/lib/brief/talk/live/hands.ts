import type { GatheredRow, OpenTab } from '../../gather';
import type { TrayTarget } from '../../../../../shared/types/tray';
import { readTrayLive } from '../../../../windows/tray/sources';
import { sendMobileMessage, stopMobileChat, subChatActivity } from '../../../mobile/domain/chat';
import { MobileApiError, mobileCallers } from '../../../mobile/domain/context';
import { mobileQuestions } from '../../../mobile/domain/questions';
import { steerMobileMessage } from '../../../mobile/domain/steer';
import { assertLogin, deliverAnswer } from '../../answer';
import { rowOfTab } from '../../gather';
import { assertCanStart, inNewChat } from '../../look/send';

const refusal = (reason: string) => new MobileApiError(409, reason);

/** What the conversation can do to the person's chats; tests pass a fake. */
export type Hands = {
  /** What the chat waits for now. Throws, in plain words, when it cannot be answered by voice. */
  check: (tab: OpenTab) => Promise<GatheredRow | null>;
  answer: (entry: GatheredRow, text: string, requestId: string) => Promise<void>;
  /** Writes to a chat that asked nothing, also while it works. */
  message: (tab: OpenTab, text: string, requestId: string) => Promise<void>;
  checkProject: (projectId: string) => Promise<void>;
  start: (projectId: string, task: string, requestId: string) => Promise<void>;
  checkStop: (tab: OpenTab) => Promise<void>;
  stop: (tab: OpenTab) => Promise<void>;
};

const isInFlow = async ({ id, taskId }: OpenTab) =>
  (await mobileCallers.tasks.getDrivingTaskForSubChat({ subChatId: id, fallbackTaskId: taskId }))
    .run !== null;

async function check(tab: OpenTab): Promise<GatheredRow | null> {
  if (readTrayLive(true).permissions.some(({ subChatId }) => subChatId === tab.id))
    throw refusal('It is asking for permission. Open it to check.');
  const [pending] = await mobileQuestions(tab.chatId, tab.id, tab.taskId);
  if (pending && pending.questions.length > 1)
    throw refusal('It asks several questions at once. Open it to answer them.');
  const row = await rowOfTab(tab);
  if (row?.action.kind === 'plan') throw refusal('It has a plan to approve. Open it to read it.');
  if (row?.action.kind === 'question') return row;
  // An ordinary reply to a waiting Flow can approve its plan.
  if (await isInFlow(tab)) throw refusal('It is part of a Flow. Open it to answer there.');
  await assertLogin(tab.chatId);
  return row;
}

/** The same check just before the words go: they must not answer a question nobody has heard. */
async function checkAgain(tab: OpenTab): Promise<void> {
  if (await check(tab)) throw refusal('It has a question for you now.');
}

async function message(tab: OpenTab, text: string, requestId: string): Promise<void> {
  await checkAgain(tab);
  const to = { chatId: tab.chatId, subChatId: tab.id, requestId, text };
  if (subChatActivity(tab.id) === 'running') {
    const { outcome } = await steerMobileMessage({ type: 'steerMessage', ...to });
    if (outcome === 'delivered') return;
    if (subChatActivity(tab.id) === 'running')
      throw refusal('It is busy and cannot take a message part-way. Try again when it finishes.');
  }
  // Asked again as it is saved: a plan or a permission may have opened meanwhile.
  await sendMobileMessage(to, { confirm: () => checkAgain(tab) });
}

async function checkStop(tab: OpenTab): Promise<void> {
  if (await isInFlow(tab)) throw refusal('It is part of a Flow. Open it to stop it there.');
  if (subChatActivity(tab.id) === 'idle') throw refusal('It is not working on anything now.');
}

export const createHands = (showFrink: (target: TrayTarget) => void): Hands => ({
  check,
  answer: (entry, text, requestId) => deliverAnswer(entry, text, requestId, showFrink),
  message,
  checkProject: assertCanStart,
  start: (projectId, task, requestId) =>
    inNewChat(projectId, async (chat) => {
      await sendMobileMessage(
        { ...chat, requestId, text: task },
        { confirm: () => assertLogin(chat.chatId) },
      );
    }),
  checkStop,
  async stop(tab) {
    await checkStop(tab);
    await stopMobileChat({ type: 'stopChat', chatId: tab.chatId, subChatId: tab.id });
  },
});
