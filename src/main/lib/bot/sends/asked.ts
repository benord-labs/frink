import type { Written } from '../../../../shared/lib/browser/written';
import type { SendAnswer } from '../../socket/streaming/pending-permission/validate-tool-permission';
import { moment } from './moments';
import type { Tab } from './origin';
import type { Sender } from './rule';

/** A message that was stopped, and what the owner said to it. */
export type Asked = Tab & {
  id: string;
  key: string;
  written: Written;
  answer: Promise<SendAnswer>;
  /** When it was put to the owner. Only words typed after it can be about it: see moments.ts. */
  askedAt: number;
  /** When they said yes. Only words typed after that can take it back. */
  yesAt?: number;
  /** By the clock, as a yes runs out. */
  approvedAt?: number;
  /** Pressed: a yes is for one time. */
  isUsed: boolean;
  /** The agent is told once, however often it asked meanwhile. */
  isWaking: boolean;
  close: AbortController;
  /** On a card with its own button. A task has none: its words go with its question. */
  isCard: boolean;
  /** The owner wrote something after their yes: where, and when. `unread` has the moments of
   * those that still wait to start a turn of this agent. */
  takenBack?: { in: string; at: number; unread: Set<number> };
  /** They saw the words on a card before they said yes. A rule of theirs says it without one. */
  isSeen?: boolean;
  /** The agent heard that the yes is over, or asked about other words in its place. */
  isTold?: boolean;
  /** What the agent is told when words closed the card. */
  closedFor?: string;
  /** They were typed in its own chat, so it reads them. */
  isClosedHere?: boolean;
  /** Lets its agent go on without an answer. */
  stopWaiting?: () => void;
};

export const justAsked = (
  { chatId, subChatId }: Sender,
  question: Pick<Asked, 'key' | 'written' | 'answer' | 'close' | 'isCard'>,
): Asked => ({
  id: crypto.randomUUID(),
  chatId,
  subChatId,
  ...question,
  askedAt: moment(),
  isUsed: false,
  isWaking: false,
});
