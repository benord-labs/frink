/**
 * Effective work mode for the current pane: global lastSelectedWorkModeAtom in single-pane,
 * per-pane map entry in split view.
 */

import { lastSelectedWorkModeAtom, newChatPaneWorkModeMapAtom } from '../atoms';
import { usePaneChoice } from './use-pane-choice';

const WORK_MODE_CHOICE = { global: lastSelectedWorkModeAtom, byPane: newChatPaneWorkModeMapAtom };

export function useEffectiveWorkModeForPane(splitPaneIndex: number | undefined) {
  return usePaneChoice(WORK_MODE_CHOICE, splitPaneIndex);
}
