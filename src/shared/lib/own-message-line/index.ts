import { z } from 'zod';
import { readAnsweredQuestions } from '../agent-questions/answered-questions';
import { mentionsToPlainText } from '../mentions/mentions-to-plain-text';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../message-markers/person-authored';
import { stripMessageMarkersToOneLine } from '../message-markers/strip-message-markers';

/** One of a person's own messages in a chat, as a line to find it by. */
export type OwnMessageLine = { id: string; line: string };

/** What the line reads of a stored message's metadata; absent on a plain typed message. */
type OwnMessageMetadata = z.input<typeof dispatchMetadataSchema> & { answeredQuestions?: unknown };

const MAX_LINE_CHARS = 200;

/** The line, or null for a message a person did not write: a wake, a flow's job, an approval. */
export function ownMessageLine(text: string, metadata?: OwnMessageMetadata): string | null {
  const sender = dispatchMetadataSchema.safeParse(metadata).data;
  if (!isPersonAuthoredMessage({ role: 'user', metadata: sender, text })) return null;
  const answers = readAnsweredQuestions(metadata?.answeredQuestions);
  if (answers?.length)
    return answers
      .map(({ answer }) => answer)
      .join(', ')
      .slice(0, MAX_LINE_CHARS);
  const plain = mentionsToPlainText(text);
  const line = stripMessageMarkersToOneLine(plain.text) || plain.labels.join(', ') || 'Picture';
  return line.slice(0, MAX_LINE_CHARS);
}
