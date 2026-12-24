import { z } from 'zod';

export const explainRequestSchema = z.object({
  id: z.string(),
  chatId: z.string(),
  /** The words to explain; null explains the whole reply. */
  selected: z.string().nullable(),
  /** The markdown of the reply they are in. */
  reply: z.string(),
  /** The message that reply answers. */
  answering: z.string().nullable(),
  /** The chat's replies before this one, oldest first. */
  earlierReplies: z.array(z.string()),
  /** What was asked and answered in the panel so far, oldest first. */
  explained: z.array(z.object({ asked: z.string().nullable(), answer: z.string() })),
  /** A question typed in the panel; null for the first explanation. */
  followUp: z.string().nullable(),
});
export type ExplainRequest = z.infer<typeof explainRequestSchema>;

/** `login` is the name of the Claude login that was asked. */
export type ExplainResult =
  | { status: 'answered'; text: string; login: string | null }
  | { status: 'failed'; login: string | null }
  | { status: 'no-login' };

/** The whole answer so far. */
export type ExplainText = { id: string; text: string };

export const EXPLAIN_TEXT = 'explain:text';
