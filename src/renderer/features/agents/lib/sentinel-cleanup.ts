import { carryOverChatPanelsAtom, removeChatPanelsAtom } from '../../../lib/atoms/side-panel-dock';
import { appStore } from '../../../lib/jotai-store';
import { activeTerminalIdAtom, terminalsAtom } from '../../terminal/atoms';
import type { TerminalInstance } from '../../terminal/types';

/** Clears the new-chat pane's sentinel state; on chat creation its panels first move to the chat. */
export function cleanupSentinelState(terminalId: string, createdChatId?: string): void {
  if (createdChatId) appStore.set(carryOverChatPanelsAtom, { from: terminalId, to: createdChatId });
  else appStore.set(removeChatPanelsAtom, terminalId);
  appStore.set(terminalsAtom, (prev: Record<string, TerminalInstance[]>) => {
    const { [terminalId]: _, ...rest } = prev;
    return rest;
  });
  appStore.set(activeTerminalIdAtom, (prev: Record<string, string | null>) => {
    const { [terminalId]: _, ...rest } = prev;
    return rest;
  });
}
