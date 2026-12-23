import type { ExplainRequest } from '../../../../shared/types/explain';

const SELECTED_LIMIT = 4_000;
const REPLY_LIMIT = 12_000;
const SNIPPET_LIMIT = 1_000;
const EARLIER_REPLIES = 3;
/** Enough words to find a selection in the markdown, and few enough to stop before any markup. */
const WORDS_TO_FIND = 6;

export type ChatLine = { role: 'user' | 'assistant'; text: string };
export type ExplainContext = Pick<
  ExplainRequest,
  'selected' | 'reply' | 'answering' | 'earlierReplies'
> & {
  /** What was too long to send whole. */
  cut: 'selection' | 'reply' | null;
};

/** Where the selected words start in the reply's markdown, whose markup the screen does not show. */
function findSelected(reply: string, selected: string): number {
  const words = selected.match(/[\p{L}\p{N}]+/gu)?.slice(0, WORDS_TO_FIND) ?? [];
  if (words.length === 0) return 0;
  return Math.max(0, reply.search(new RegExp(words.join('[^\\p{L}\\p{N}]+'), 'u')));
}

/** The part of a long reply around the selected words, or its start when all of it was asked about. */
function trimReply(reply: string, selected: string | null): string {
  if (reply.length <= REPLY_LIMIT || !selected) return reply.slice(0, REPLY_LIMIT);
  const middle = findSelected(reply, selected) + selected.length / 2;
  const start = Math.min(middle - REPLY_LIMIT / 2, reply.length - REPLY_LIMIT);
  return reply.slice(Math.max(0, start)).slice(0, REPLY_LIMIT);
}

/** What Claude is given to explain a reply, or the words selected in it. `before` is the chat up to
 * that reply, oldest first. */
export function explainContext(
  before: ChatLine[],
  reply: string,
  selection: string | null,
): ExplainContext {
  const selected = selection && selection.slice(0, SELECTED_LIMIT);
  const textsBy = (role: ChatLine['role']) =>
    before.flatMap((line) => (line.role === role ? [line.text.slice(0, SNIPPET_LIMIT)] : []));
  const isReplyCut = !selection && reply.length > REPLY_LIMIT;
  return {
    selected,
    reply: trimReply(reply, selected),
    answering: textsBy('user').at(-1) ?? null,
    earlierReplies: textsBy('assistant').slice(-EARLIER_REPLIES),
    cut: selected !== selection ? 'selection' : isReplyCut ? 'reply' : null,
  };
}
