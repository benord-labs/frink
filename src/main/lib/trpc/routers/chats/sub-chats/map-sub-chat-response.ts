import type { SubChatHydrated } from '../../../../db/repos/sub-chats';

function mapSubChat(subChat: Omit<SubChatHydrated, 'messages'>, messages: string) {
  return {
    id: subChat.id,
    name: subChat.name,
    chatId: subChat.chatId,
    sessionId: subChat.sessionId,
    streamId: subChat.streamId,
    mode: subChat.mode,
    messages,
    createdAt: subChat.createdAt,
    updatedAt: subChat.updatedAt,
    additions: subChat.additions ?? 0,
    deletions: subChat.deletions ?? 0,
    fileCount: subChat.fileCount ?? 0,
  };
}

export const mapSubChatResponse = (subChat: SubChatHydrated) =>
  mapSubChat(subChat, JSON.stringify(subChat.messages));

/** Without its transcript, which the renderer loads for each sub-chat on its own. */
export const mapSubChatShell = (subChat: Omit<SubChatHydrated, 'messages'>) =>
  mapSubChat(subChat, '[]');
