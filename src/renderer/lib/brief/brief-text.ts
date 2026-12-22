import { formatDistanceToNow } from 'date-fns';
import type { Brief, BriefAnswer } from '../../../shared/types/brief';

const NUMBER_WORDS = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
];

function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}

type BriefHeadline = { lead: string; rest: string };

/** The panel's opening line: what needs the person, then the next most useful fact. */
export function briefHeadline(brief: Brief, waiting: number): BriefHeadline {
  const finished = brief.finished.length;
  const working = brief.working.length;
  const finishedText = finished && `${countWord(finished)} finished since you last looked.`;
  const workingText =
    working && `${countWord(working)} ${working === 1 ? 'chat is' : 'chats are'} working.`;
  if (waiting) {
    const things = waiting === 1 ? 'thing needs' : 'things need';
    return {
      lead: `${countWord(waiting)} ${things} you.`,
      rest: finishedText || workingText || '',
    };
  }
  return { lead: 'You’re clear.', rest: workingText || finishedText || 'Nothing is running.' };
}

export function waitingText(since: number): string {
  return `waiting ${formatDistanceToNow(since).replace('about ', '')}`;
}

/** What became of an answer, as a screen reader hears it. */
export function answerText({ state, text, reason }: BriefAnswer): string {
  if (state === 'refused') return `Not sent. ${reason ?? ''}`;
  return state === 'held' ? `Sending: ${text}. You can still undo.` : `Sent: ${text}`;
}

const WHAT_IS_RUNNING =
  /^(?:what(?:['’]?s| is)|is anything|anything|which chats are) (?:still |currently )?(?:running|working)(?: (?:right )?now)?[?.!]*$/i;

/** A question for the brief itself, never an answer to a chat. */
export const asksWhatIsRunning = (text: string) => WHAT_IS_RUNNING.test(text);
