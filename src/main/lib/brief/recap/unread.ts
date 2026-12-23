import type { getDatabase } from '../../db';
import { proseFrom, type ProseRow } from '../../db/repos/sub-chat-messages';
import type { ReadPoint } from '../read-points';

type Db = ReturnType<typeof getDatabase>;

/** A reply the person has not seen. `failed`: its turn was cut off by an error. `messageId`: null
 * for a turn that ended before it answered, which left no message to show. */
export type UnreadReply = {
  messageId: string | null;
  text: string;
  failed: boolean;
  /** Of a reply read part way, whose `text` can start inside a sentence: from a whole one. */
  opening?: string;
};

/** Said for a turn that was cut off before it wrote anything new. */
const CUT_OFF = 'Stopped before it finished.';
const UNANSWERED = { messageId: null, text: 'Stopped before it answered.', failed: true };

/** The prose past the first `chars` characters, counted as SQLite counts them. */
function proseAfter(texts: string[], chars: number): string {
  let left = chars;
  const unseen: string[] = [];
  for (const text of texts) {
    const characters = Array.from(text);
    unseen.push(characters.slice(left).join(''));
    left = Math.max(0, left - characters.length);
  }
  return unseen.filter((text) => text.trim()).join('\n');
}

/** Code blocks, headings, quotes and tables. */
const NOT_SENTENCES = /```[\s\S]*?(?:```|$(?![\s\S]))|^[ \t]*(?:[>|]|#+ ).*/gm;
/** Where a sentence or a line starts. A small letter after a full stop follows an abbreviation. */
const STARTS = /^|\n\s*|(?<!\b(?:e\.g|i\.e|vs))[.!?]["'”’)*_`]*\s+(?=[^\s\p{Ll}])/gu;

/** `text` from its first whole sentence past `read`, or else from the sentence `read` is in. */
function fromWholeSentence(text: string, read: number): string {
  // Blanked, not removed, so `read` still points at the same place.
  const prose = text.replace(NOT_SENTENCES, (part) => ' '.repeat(part.length)).trimEnd();
  const starts = [...prose.matchAll(STARTS)].map((match) => match.index + match[0].length);
  return prose.slice(starts.find((start) => start >= read) ?? starts.at(-1));
}

/** What a tab that has stopped said since `point`: the rest of the message read part way, then the
 * last words of each later reply. Rolled back past the point, only its newest reply is new. */
export function unreadReplies(rows: ProseRow[], point: ReadPoint | undefined): UnreadReply[] {
  const replies: UnreadReply[] = rows.flatMap((row) => {
    if (row.role !== 'assistant') return [];
    const isPartRead = row.messageId === point?.messageId;
    const words = isPartRead
      ? proseAfter(row.texts, point.chars)
      : row.texts.filter((part) => part.trim()).at(-1);
    // A failure the person has already read says nothing about words added since.
    const failed = row.failed && !(isPartRead && point.failed);
    const text = words?.trim() || (failed ? CUT_OFF : '');
    if (!text) return [];
    const reply = { messageId: row.messageId, text, failed };
    if (!isPartRead || !words) return [reply];
    const all = row.texts.filter((part) => part.trim()).join('\n');
    return [{ ...reply, opening: fromWholeSentence(all, all.length - words.length) }];
  });
  if (rows.at(-1)?.role === 'user') replies.push(UNANSWERED);
  const atPoint = rows.find(({ seq }) => seq === point?.seq);
  return atPoint && atPoint.messageId !== point?.messageId ? replies.slice(-1) : replies;
}

export function readUnread(db: Db, subChatId: string, point: ReadPoint | undefined): UnreadReply[] {
  const rows = proseFrom(db, subChatId, point?.seq ?? 0);
  return unreadReplies(rows.length > 0 ? rows : proseFrom(db, subChatId, 0, 1), point);
}
