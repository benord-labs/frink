import { useAtomValue, useStore } from 'jotai';
import { useCallback, useEffect } from 'react';
import {
  type Explanation,
  leaveExplanation,
  prepareExplanation,
  useExplanation,
} from '../../../../../../lib/agent-chat/explain/state';
import { useSendsToClaude } from '../../../../../../lib/agent-chat/explain/use-sends-to-claude';
import { activeOverlayAtom, customHotkeysAtom } from '../../../../../../lib/atoms';
import { matchesHotkey } from '../../../../../../lib/hotkeys/match-hotkey';
import {
  isFieldReservedChord,
  toPlatformHotkey,
} from '../../../../../../lib/hotkeys/platform-hotkey';
import { getResolvedHotkey } from '../../../../../../lib/hotkeys/shortcut-registry';
import { isMacOS } from '../../../../../../lib/utils/platform';
import {
  chatOwnsKeyboardShortcuts,
  splitPaneChat,
} from '../../../../../../lib/work-queue/chat-owns-keyboard-shortcuts';
import { explainReply, isReplyIn, newestExplainButton } from '../../utils/explain-reply';

/** The terminal and the code editor keep their own keys. */
const OWN_KEYS = '.xterm, [data-code-editor-panel="true"]';

/** The reply the selection starts in. A diff or file edit shown inside one is not its words. */
function selectedReply(selection: Selection | null): HTMLElement | null {
  if (!selection?.toString().trim()) return null;
  const node = selection.getRangeAt(0).startContainer;
  const element = node instanceof Element ? node : node.parentElement;
  if (element?.closest('[data-part-type="tool-Edit"], [data-part-type="tool-Write"]')) return null;
  return element?.closest<HTMLElement>('[data-assistant-message-id]') ?? null;
}

/** Whether `e` is the Explain key, pressed where nothing else wants it. */
function isExplainKey(e: KeyboardEvent, hotkey: string | null): boolean {
  if (!hotkey) return false;
  const chord = toPlatformHotkey(hotkey, isMacOS());
  if (!matchesHotkey(e, chord) || isFieldReservedChord(chord, e.target, isMacOS())) return false;
  return !(e.target instanceof Element && e.target.closest(OWN_KEYS));
}

type ExplainChat = {
  chatId: string;
  subChatId: string;
  splitPaneIndex: number | undefined;
  isPaneActive: boolean;
  stopScroll: () => void;
};

/** Explain in this chat's selection menu. */
export type ExplainSelection = {
  label: string;
  covers: (messageId: string) => boolean;
  prepare: () => void;
  start: () => void;
};

type ChatExplain = { explanation: Explanation | null; selection: ExplainSelection };

/** This chat's open explanation, how its selection menu starts one, and the key that does. */
export function useExplain({
  chatId,
  subChatId,
  splitPaneIndex,
  isPaneActive,
  stopScroll,
}: ExplainChat): ChatExplain {
  const store = useStore();
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  const open = useExplanation();
  const explanation = open?.subChatId === subChatId ? open : null;
  const explanationId = explanation?.id;

  // Following new output would carry the words away from under the panel.
  useEffect(() => {
    if (explanationId) stopScroll();
  }, [explanationId, stopScroll]);

  useEffect(() => {
    if (!isCovered) return () => leaveExplanation(subChatId);
  }, [isCovered, subChatId]);

  const covers = useCallback(
    (messageId: string) => isReplyIn(store, subChatId, messageId),
    [store, subChatId],
  );
  const start = useCallback(() => {
    const selection = window.getSelection();
    const reply = selectedReply(selection);
    if (!reply || !covers(reply.dataset.assistantMessageId ?? '')) return false;
    explainReply(store, { chatId, subChatId }, reply, selection);
    return true;
  }, [store, chatId, subChatId, covers]);

  useEffect(() => {
    if (!isPaneActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const hotkey = getResolvedHotkey('explain-reply', store.get(customHotkeysAtom));
      if (!isExplainKey(e, hotkey)) return;
      if (!chatOwnsKeyboardShortcuts(splitPaneChat(splitPaneIndex))) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat || start()) return;
      const button = newestExplainButton(store, subChatId);
      if (!button) return;
      // Released first, or the chat would scroll straight back to its newest output.
      stopScroll();
      button.scrollIntoView({ block: 'nearest' });
      button.click();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [store, subChatId, splitPaneIndex, isPaneActive, start, stopScroll]);

  const label = useSendsToClaude(chatId) ? 'Explain with Claude' : 'Explain';
  return {
    explanation,
    selection: { label, covers, prepare: () => prepareExplanation(chatId), start },
  };
}
