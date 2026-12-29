/** The sub-agents' chats this window has shown. No list has them, so a turn the owner starts in one
 * must not chime or leave an unread dot that nothing clears: its parent gets the news instead. */
const shown = new Set<string>();

export const noteSubAgentChat = (chatId: string): void => void shown.add(chatId);
export const isSubAgentChat = (chatId: string): boolean => shown.has(chatId);
