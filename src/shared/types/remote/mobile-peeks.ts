import { z } from 'zod';
import { MAX_CHAT_LINKS } from '../../lib/chat-links';
import type { BriefAnswer } from '../brief';
import type { ChatPeek } from '../brief/peek';

const id = z.string().min(1).max(64);

/** What the phone may ask about the chats a reply links to. An older computer answers any of them as an
 * unknown request, and the links then stay plain words. */
export const mobilePeekRequests = [
  z.object({ type: z.literal('chatPeeks'), ids: z.array(id).min(1).max(MAX_CHAT_LINKS) }),
  // `reply` is what the person read: the computer refuses if the chat has said something since.
  z.object({
    type: z.literal('answerPeek'),
    rowKey: z.string().min(1).max(400),
    reply: z.object({ messageId: z.string().max(200), textHash: z.string().max(200) }).nullable(),
    text: z.string().trim().min(1).max(20_000),
  }),
  z.object({ type: z.literal('undoPeek'), id }),
] as const;

export type MobilePeekResponses = {
  /** The chats that are still there, and the newest answers given to waiting chats. */
  chatPeeks: { peeks: ChatPeek[]; answers: BriefAnswer[] };
  /** Held for a moment before it goes, or refused with the reason. */
  answerPeek: BriefAnswer;
  /** False when it had already gone. */
  undoPeek: { undone: boolean };
};
