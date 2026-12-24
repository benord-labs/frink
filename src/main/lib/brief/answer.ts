import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import {
  BRIEF_UNDO_MS,
  type BriefAnswer,
  type BriefReplyKey,
  type BriefRow,
} from '../../../shared/types/brief';
import type { TrayTarget } from '../../../shared/types/tray';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import { getChatAiAccount } from '../db/repos/project-ai-accounts';
import { newestReplies } from '../db/repos/sub-chat-messages';
import { answerMobileQuestion, sendMobileMessage, subChatActivity } from '../mobile/domain/chat';
import { executionReady, MobileApiError, mobileCallers } from '../mobile/domain/context';
import { approveMobilePlan } from '../mobile/domain/plan';
import { mobileQuestions } from '../mobile/domain/questions';
import { captureContained } from '../sentry';
import { type GatheredRow, questionKey } from './gather';
import { noteSeen } from './read-points';
import { replyKey } from './store';

const MAX_KEPT = 20;
const LEAVE_WAIT_MS = 15_000;
const LEAVE_POLL_MS = 250;
const WINDOW_WAIT_MS = 20_000;
const WINDOW_POLL_MS = 250;
const APPROVES = /^approve(?: (?:the|this) plan)?[.!]?$/i;
const MOVED_ON = 'This chat has moved on since you saw this. Open it to see the latest.';

export const sameKey = (a: BriefReplyKey | null | undefined, b: BriefReplyKey | null) =>
  !!a && !!b && a.messageId === b.messageId && a.textHash === b.textHash;

/** Throws when the chat's login is gone: a message saved in such a chat would never be read. */
export async function assertLogin(chatId: string): Promise<void> {
  const db = getDatabase();
  const chat = await getChatById(db, chatId);
  if (!chat || !(await getChatAiAccount(db, chat)))
    throw new MobileApiError(409, "This chat's login was removed. Open the chat to pick another.");
}

/** Throws unless the row still shows the newest thing its chat said, and the chat can take a turn. */
export async function assertCurrent({ row, action, taskId }: GatheredRow): Promise<void> {
  const { chatId, subChatId } = row;
  if (!chatId || !subChatId || action.kind === 'open')
    throw new MobileApiError(409, 'Open this one in Frink to answer it.');
  if (action.kind === 'question') {
    const [pending] = await mobileQuestions(chatId, subChatId, taskId);
    if (!pending || !sameKey(questionKey(pending), row.reply))
      throw new MobileApiError(409, 'This question has already closed.');
    return;
  }
  const reply = newestReplies(getDatabase(), [subChatId]).get(subChatId);
  if (subChatActivity(subChatId) === 'running' || !reply || !sameKey(replyKey(reply), row.reply))
    throw new MobileApiError(409, MOVED_ON);
  await assertLogin(chatId);
}

/** Opens Frink's window when this answer needs it: only the window carries a Flow step onward. */
async function openWindowFor(
  { row, action, taskId }: GatheredRow,
  subChatId: string,
  showFrink: (target: TrayTarget) => void,
): Promise<void> {
  if (executionReady()) return;
  const { task, run } = await mobileCallers.tasks.getDrivingTaskForSubChat({
    subChatId,
    fallbackTaskId: taskId,
  });
  if (!task && !run && action.kind !== 'question') return;
  showFrink(row.target);
  const until = Date.now() + WINDOW_WAIT_MS;
  while (!executionReady()) {
    if (Date.now() > until)
      throw new MobileApiError(409, 'Frink did not open in time. Open it and send this again.');
    await new Promise((resolve) => setTimeout(resolve, WINDOW_POLL_MS));
  }
}

/** Sends an answer the way the phone does for that kind of row. */
export async function deliverAnswer(
  entry: GatheredRow,
  text: string,
  requestId: string,
  showFrink: (target: TrayTarget) => void,
): Promise<void> {
  const { row, action } = entry;
  const { chatId, subChatId } = row;
  const confirm = () => assertCurrent(entry);
  await confirm();
  if (!chatId || !subChatId) return;
  await openWindowFor(entry, subChatId, showFrink);
  const to = { chatId, subChatId, requestId };
  if (action.kind === 'question') {
    const { id, source, questions } = action.pending;
    const answers = { [questions[0]?.question ?? 'answer']: text };
    await answerMobileQuestion({ type: 'answerQuestion', ...to, id, source, answers }, confirm);
  } else if (action.kind === 'plan' && APPROVES.test(text)) {
    await approveMobilePlan({ type: 'approvePlan', ...to, planId: action.planId }, confirm);
  } else {
    await sendMobileMessage({ ...to, text }, { confirm });
  }
  // Answering a reply shows it was read, but says nothing about what came after it.
  if (row.reply) noteSeen(subChatId, row.reply.messageId);
}

/** What an answer is for: a row of the brief, or a picture of the screen. */
type Answerable = { row: Pick<BriefRow, 'chat' | 'reply'> };

type AnswerDeps<Entry> = {
  check: (entry: Entry) => Promise<void>;
  deliver: (entry: Entry, text: string, requestId: string) => Promise<void>;
  changed: () => void;
  /** An answer that was held has been refused. */
  notSent: (chat: string, reason: string) => void;
  /** False while the person may still be taking it back out loud. */
  mayLeave?: () => boolean;
};

/** Runs a step of sending an answer: why it was refused, or null once it went through. */
async function refusalOf(step: () => Promise<void>): Promise<string | null> {
  try {
    await step();
    return null;
  } catch (error) {
    if (error instanceof MobileApiError) return error.message;
    log.warn('[brief] answer not sent', error);
    captureContained(error, { surface: 'brief-answer' });
    return 'This could not be sent. Open the chat and send it from there.';
  }
}

/** Holds each answer for a moment so it can be undone, then sends it. In memory only: quitting
 * Frink before then leaves the question where it was. */
export function createBriefAnswers<Entry extends Answerable>({
  check,
  deliver,
  changed,
  notSent,
  mayLeave = () => true,
}: AnswerDeps<Entry>) {
  const answers = new Map<string, BriefAnswer>();
  const timers = new Map<string, NodeJS.Timeout>();

  function settle(id: string, change: Pick<BriefAnswer, 'state'> & Partial<BriefAnswer>) {
    clearTimeout(timers.get(id));
    timers.delete(id);
    const answer = answers.get(id);
    if (answer) answers.set(id, { ...answer, ...change });
    changed();
  }

  /** Sends once the undo time is over, waiting a while longer for a person who is still speaking. */
  function sendAfter(ms: number, answer: BriefAnswer, entry: Entry) {
    const isLate = () => Date.now() >= answer.sendsAt + LEAVE_WAIT_MS;
    const timer = setTimeout(() => {
      if (mayLeave() || isLate()) void send(answer, entry);
      else sendAfter(LEAVE_POLL_MS, answer, entry);
    }, ms);
    timers.set(answer.id, timer);
  }

  async function send(answer: BriefAnswer, entry: Entry) {
    timers.delete(answer.id);
    const reason = await refusalOf(() => deliver(entry, answer.text, answer.id));
    if (reason === null) return settle(answer.id, { state: 'sent' });
    settle(answer.id, { state: 'refused', reason });
    notSent(entry.row.chat, reason);
  }

  /** A row has one answer: a new one replaces an answer still held, and any earlier outcome. */
  function replace(answer: BriefAnswer) {
    for (const [id, { rowKey }] of answers) {
      if (rowKey !== answer.rowKey) continue;
      clearTimeout(timers.get(id));
      timers.delete(id);
      answers.delete(id);
    }
    answers.set(answer.id, answer);
    for (const id of answers.keys()) {
      if (answers.size <= MAX_KEPT) break;
      if (!timers.has(id)) answers.delete(id);
    }
  }

  return {
    list: () => [...answers.values()],
    async answer(
      entry: Entry | undefined,
      input: { rowKey: string; reply: BriefReplyKey | null; text: string },
    ): Promise<BriefAnswer> {
      const answer: BriefAnswer = {
        id: randomUUID(),
        rowKey: input.rowKey,
        chat: entry?.row.chat,
        text: input.text,
        state: 'held',
        sendsAt: Date.now() + BRIEF_UNDO_MS,
        reason: null,
      };
      const reason = await refusalOf(async () => {
        if (!entry || (entry.row.reply && !sameKey(entry.row.reply, input.reply)))
          throw new MobileApiError(409, MOVED_ON);
        await check(entry);
        replace(answer);
        sendAfter(BRIEF_UNDO_MS, answer, entry);
      });
      if (reason !== null) replace({ ...answer, state: 'refused', reason });
      changed();
      return answers.get(answer.id) ?? answer;
    },
    /** False once it has begun to leave, which can be a while before it is sent. */
    canUndo: (id: string): boolean => timers.has(id),
    /** Null when it is too late: the answer has left or was already settled. */
    undo(id: string): BriefAnswer | null {
      if (!timers.has(id)) return null;
      settle(id, { state: 'undone' });
      return answers.get(id) ?? null;
    },
  };
}
