import type { PrWatchRow } from '../../../db/repos/pr-watches';
import type { Message } from '../../../db/repos/sub-chats';
import { textParts } from '../../../socket/streaming/live-stream/pr-url';

/** The part of a reply that ends a turn: older prose may promise what the turn then did. */
const TAIL = 1_500;
const MERGE_CLAUSE = /\b(?:once|after|when|as soon as)\b[^\n]{0,80}?\bmerge[ds]?\b/i;
/** "I'll publish it", but not "I'll merge it": the agent merging is not the agent waiting. */
const PROMISE = /\bI(?:['’]ll| will| can|['’]m going to)\b(?! merge)/;
/** "Once it merges, I tag it": the present tense promises only when it follows the merge. */
const PRESENT_PROMISE =
  /^[^\n]{0,80}?\bI (?:then )?(?!have|had|did|was|am|haven|didn|don|won|can|(?:[a-z]+ed|ran|found|saw|got|went)\b)[a-z]+\b/;
const PR_NUMBER = /(?:#|\/pull\/|\bPRs? )(\d+)/g;
/** The user opening their message with the merge itself: the agent has already heard. */
const TOLD_MERGED = /^.{0,20}\bmerged\b/i;

type ChatRow = Pick<PrWatchRow, 'id' | 'prUrl' | 'status'>;
type Promised = { condition: string; reply: string };

/** `wait` is undecided (a turn is starting); null means the merge gives this chat nothing to do. */
export type Continuation<Row> = { awaits: Row[] } | 'wait' | null;

export const prNumberOf = (prUrl: string) => Number(prUrl.match(/\/pull\/(\d+)/)?.[1] ?? 0);

const numbersIn = (text: string) =>
  new Set([...text.matchAll(PR_NUMBER)].map((match) => Number(match[1])));

/** The merge condition of the first sentence that says what the agent does once something merges. */
function promisedCondition(reply: string): string | null {
  for (const sentence of reply.split(/\n|[.!?;](?=\s|$)/)) {
    const clause = MERGE_CLAUSE.exec(sentence);
    if (!clause) continue;
    const condition = sentence.slice(clause.index);
    const after = condition.slice(clause[0].length);
    if (!PROMISE.test(sentence) && !PRESENT_PROMISE.test(after)) continue;
    const promise = after.search(/\bI\b/);
    return promise < 0 ? condition : condition.slice(0, clause[0].length + promise);
  }
  return null;
}

/** Drops Frink's own updates from the end: one the agent never started on hides its last reply. */
function withoutTrailingWakes(messages: Message[]): Message[] {
  const last = messages.findLastIndex((message) => !message.id.startsWith('pr-watch-'));
  return messages.slice(0, last + 1);
}

function lastPromise(messages: Message[]): Promised | null {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return null;
  const reply = textParts(last.parts).at(-1)?.slice(-TAIL) ?? '';
  const condition = promisedCondition(reply);
  return condition === null ? null : { condition, reply };
}

/** Whether the chat went quiet on "once this merges, I'll ...". */
export function promisesAfterMerge(messages: Message[]): boolean {
  return lastPromise(withoutTrailingWakes(messages)) !== null;
}

/** What a merge means for the chat that opened the PR: which of its PRs have to be merged before
 * the agent does what its last reply promised. */
export function continuationAfterMerge<Row extends ChatRow>(
  messages: Message[],
  merged: Row,
  chatRows: Row[],
): Continuation<Row> {
  const heard = withoutTrailingWakes(messages);
  if (heard.at(-1)?.role !== 'assistant') return 'wait';
  const promise = lastPromise(heard);
  if (!promise) return null;
  const number = prNumberOf(merged.prUrl);
  const named = numbersIn(promise.condition);
  if (named.size > 0) {
    const rows = chatRows.filter((row) => named.has(prNumberOf(row.prUrl)));
    // A named PR Frink does not watch may still be open, so it cannot say the condition is met.
    return named.has(number) && rows.length === named.size ? { awaits: rows } : null;
  }
  const previous = heard.at(-2);
  if (previous?.role === 'user' && TOLD_MERGED.test(textParts(previous.parts).join(' ')))
    return null;
  if (/\b(?:each|every)\b/i.test(promise.condition)) return { awaits: [merged] };
  const live = chatRows.filter((row) => row.status === 'watching' || row.status === 'pending');
  const mentioned = numbersIn(promise.reply);
  const inReply = live.filter((row) => mentioned.has(prNumberOf(row.prUrl)));
  const awaits = inReply.length > 0 ? inReply : live;
  return awaits.some((row) => row.id === merged.id) ? { awaits } : null;
}
