import { formatDistanceToNowStrict } from 'date-fns';
import type { ChatPeek, ChatPeekState } from '../../../shared/types/brief/peek';

const STATE_WORDS: Record<ChatPeekState, string> = {
  needs_you: 'Needs you',
  working: 'Working',
  paused: 'Carries on by itself',
  done: 'Done',
  stopped: 'Stopped early',
};

/** How a chat stands and since when: "Needs you, 2 hours". */
export const peekStateText = ({ state, at }: Pick<ChatPeek, 'state' | 'at'>): string =>
  state === 'paused'
    ? STATE_WORDS.paused
    : `${STATE_WORDS[state]}, ${formatDistanceToNowStrict(at)}`;
