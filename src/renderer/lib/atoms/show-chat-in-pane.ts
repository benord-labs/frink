import { atom } from 'jotai';
import { isFillablePane, splitViewAtom } from '.';
import { nextPaneHistory, type PaneNavDirection, paneHistoryAtom } from './pane-history';

type ShowChatInPane = { chatId: string; paneIndex?: number; direction?: PaneNavDirection };

/** Show a chat in a pane (default: active) and update that pane's Back/Forward history; `direction`
 *  steps through the history instead of opening a new chat. A chat already in a pane is focused. */
export const showChatInPaneAtom = atom(
  null,
  (get, set, { chatId, paneIndex, direction }: ShowChatInPane) => {
    const prev = get(splitViewAtom);
    const existingIdx = prev.chatIds.indexOf(chatId);
    if (existingIdx !== -1) {
      set(splitViewAtom, { ...prev, activePaneIndex: existingIdx });
      return;
    }
    const index = paneIndex ?? prev.activePaneIndex;
    if (index < 0 || index >= prev.chatIds.length) return;

    const replaced = prev.chatIds[index] ?? null;
    const current = replaced !== null && !isFillablePane(replaced) ? replaced : null;
    const entry = current ? get(paneHistoryAtom)[current] : undefined;
    const history = nextPaneHistory(entry, current, chatId, direction);
    const chatIds = prev.chatIds.map((id, i) => (i === index ? chatId : id));
    set(splitViewAtom, { ...prev, chatIds, activePaneIndex: index });
    if (history.back.length > 0 || history.forward.length > 0) {
      set(paneHistoryAtom, (h) => ({ ...h, [chatId]: history }));
    }
  },
);
