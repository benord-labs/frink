/** Pagination for sub-chat messages, used by getSubChatMessages. */

type MessageWithId = { id?: string };

/**
 * Paginate messages: last N when beforeMessageId is undefined, else page before that id.
 */
export function paginateMessages(
  messages: MessageWithId[],
  limit: number,
  beforeMessageId: string | undefined,
): { messages: MessageWithId[]; hasMore: boolean } {
  if (beforeMessageId === undefined) {
    const slice = messages.length <= limit ? messages : messages.slice(-limit);
    return { messages: slice, hasMore: messages.length > limit };
  }
  const idx = messages.findIndex((m) => m.id === beforeMessageId);
  if (idx <= 0) return { messages: [], hasMore: false };
  const start = Math.max(0, idx - limit);
  const slice = messages.slice(start, idx);
  return { messages: slice, hasMore: start > 0 };
}
