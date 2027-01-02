import { useWindowEvent } from '../use-window-event';

const DELETE_CHAT_EVENT = 'sidebar:delete-chat';

type ChatDeleteRequest = { chatId: string; chatName: string | null };

/** Asks the sidebar, which owns the confirmation and the cleanup, to delete a chat. */
export function requestChatDelete(detail: ChatDeleteRequest): void {
  window.dispatchEvent(new CustomEvent(DELETE_CHAT_EVENT, { detail }));
}

/** The sidebar's end of `requestChatDelete`. */
export function useChatDeleteRequests(
  onDelete: (chatId: string, chatName: string | null) => Promise<void>,
): void {
  useWindowEvent(DELETE_CHAT_EVENT, (event) => {
    // SAFETY: only `requestChatDelete` dispatches this event, always with this detail.
    const { chatId, chatName } = (event as CustomEvent<ChatDeleteRequest>).detail;
    void onDelete(chatId, chatName);
  });
}
