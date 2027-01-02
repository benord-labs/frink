/**
 * Effective model id for new-chat: global lastSelectedModelIdAtom in single-pane,
 * per-pane map entry in split view.
 */

import type { Getter } from 'jotai';
import { lastSelectedModelIdAtom, newChatPaneModelMapAtom } from '../atoms';
import { readPaneChoice, usePaneChoice } from './use-pane-choice';

const MODEL_CHOICE = { global: lastSelectedModelIdAtom, byPane: newChatPaneModelMapAtom };

/**
 * Imperative read: use inside callbacks or non-React code with a Jotai `Getter`.
 */
export function getEffectiveModelIdForPane(get: Getter, paneIndex: number | null): string {
  return readPaneChoice(get, MODEL_CHOICE, paneIndex);
}

export function useEffectiveModelForPane(splitPaneIndex: number | undefined) {
  return usePaneChoice(MODEL_CHOICE, splitPaneIndex);
}
