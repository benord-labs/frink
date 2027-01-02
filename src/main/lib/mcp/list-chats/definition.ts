import { z } from 'zod';

export const LIST_CHATS = 'list_chats';
export const CHATS_LISTED = 30;

export const listChatsSchema = z.strictObject({
  search: z
    .string()
    .trim()
    .max(100)
    .optional()
    .describe('Words from a name or a project. Leave out for the newest chats.'),
});

export const LIST_CHATS_TOOL = {
  name: LIST_CHATS,
  description: [
    `Lists the owner's other open chats in Frink on the same login, newest first, at most ${CHATS_LISTED}: the name as a link, the project and how each one stands. Use it when they ask what else is going on, or which chat something is in.`,
    'It gives nothing of what the chats say, and it cannot write to them, answer them, start them or stop them.',
    'To name a chat in your reply, copy its link as it is: the owner can click it.',
  ].join('\n'),
  annotations: { readOnlyHint: true },
  inputSchema: z.toJSONSchema(listChatsSchema, { io: 'input' }),
};
