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

export type BriefHeadline = { lead: string; rest: string };

/** How many chats finished, and how many of them hit a problem, in one sentence. Empty for none. */
function finishedText({ finished, recap }: Brief): string {
  const lines = recap?.lines ?? [];
  // A chat with one thing that worked and one that did not counts once, as a problem.
  const tabsOf = (rows: typeof lines) =>
    new Set(rows.map(({ target }) => 'chatId' in target && target.subChatId)).size;
  const problems = tabsOf(lines.filter(({ kind }) => kind === 'problem'));
  // Beside a recap only its chats count, because the Finished list also holds chats already read.
  const good = recap ? tabsOf(lines) - problems : finished.length;
  const said = [
    good && `${countWord(good)} finished`,
    problems && `${countWord(problems)} hit a problem`,
  ]
    .filter(Boolean)
    .join(' and ');
  if (!said) return '';
  const sentence = said.charAt(0) + said.slice(1).toLowerCase();
  return `${sentence} ${recap?.awayFrom ? 'while you were away' : 'since you last looked'}.`;
}

/** The panel's opening line: what needs the person, then the next most useful fact. */
export function briefHeadline(brief: Brief, waiting: number): BriefHeadline {
  const working = brief.working.length;
  const finished = finishedText(brief);
  const workingText =
    working && `${countWord(working)} ${working === 1 ? 'chat is' : 'chats are'} working.`;
  if (waiting) {
    const things = waiting === 1 ? 'thing needs' : 'things need';
    return {
      lead: `${countWord(waiting)} ${things} you.`,
      rest: finished || workingText || '',
    };
  }
  if (brief.recap) return { lead: 'Nothing is waiting for you.', rest: finished };
  return { lead: 'You’re clear.', rest: workingText || finished || 'Nothing is running.' };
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

const CATCH_UP =
  /^(?:please |can you )?(?:catch me up|what did i miss|what(?:['’]?s| has)? happened while i was (?:away|gone|out))(?: please)?[?.!]*$/i;

/** Asks the brief for a catch-up. Only words no chat could be meant by: "What happened?" is a fair
 * question to the open one. */
export const asksToCatchUp = (text: string) => CATCH_UP.test(text);
