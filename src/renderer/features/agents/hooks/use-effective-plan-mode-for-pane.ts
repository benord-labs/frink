/**
 * Effective chat mode for the current pane: global chatModeAtom in single-pane,
 * per-pane map entry in split view.
 */

import type { Getter } from 'jotai';
import { useStore } from 'jotai';
import { useCallback } from 'react';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import { chatModeAtom, newChatPaneChatModeMapAtom } from '../atoms';
import { readPaneChoice, usePaneChoice } from './use-pane-choice';

const CHAT_MODE_CHOICE = { global: chatModeAtom, byPane: newChatPaneChatModeMapAtom };

/**
 * Imperative read: use inside callbacks or non-React code with a Jotai `Getter`.
 */
export function getEffectiveChatModeForPane(get: Getter, paneIndex: number | null): ChatMode {
  return readPaneChoice(get, CHAT_MODE_CHOICE, paneIndex);
}

export const CHAT_MODE_CYCLE: ChatMode[] = ['agent', 'plan', 'debug'];

export type UseEffectiveChatModeForPaneOptions = {
  /** When false, Shift+Tab cycle omits `debug` (matches chat-input without `projectId`). */
  hasProject: boolean;
  /** Modes the chat's agent has no equivalent for: left out of the cycle and read as Agent. */
  hiddenModes?: readonly ChatMode[];
};

export function useEffectiveChatModeForPane(
  splitPaneIndex: number | undefined,
  options: UseEffectiveChatModeForPaneOptions,
) {
  const store = useStore();
  const { hasProject, hiddenModes } = options;
  const [storedMode, setChatMode] = usePaneChoice(CHAT_MODE_CHOICE, splitPaneIndex);
  // A mode the chat's agent lacks reads as Agent; the stored choice returns on another provider.
  const chatMode: ChatMode = hiddenModes?.includes(storedMode) ? 'agent' : storedMode;

  /** Cycles modes; omits `debug` when `hasProject` is false (avoids stale closure via store.get). */
  const cycleChatMode = useCallback(() => {
    const cycle = CHAT_MODE_CYCLE.filter(
      (m) => (hasProject || m !== 'debug') && !hiddenModes?.includes(m),
    );
    const current = getEffectiveChatModeForPane(store.get, splitPaneIndex ?? null);
    const idx = cycle.indexOf(current);
    const safeIdx = idx >= 0 ? idx : 0;
    const next = cycle[(safeIdx + 1) % cycle.length];
    setChatMode(next);
  }, [store, splitPaneIndex, setChatMode, hasProject, hiddenModes]);

  return { chatMode, setChatMode, cycleChatMode };
}
