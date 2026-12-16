import { LAUNCH_FLAGS } from '../../../shared/launch-flags';
import type { BrowserState } from '../../../shared/types/browser';
import { isNewChatSentinelId } from '../agent-chat/sentinel-ids';
import { useBrowserStateSelector } from './browser-state';

function isAgentDriving(state: BrowserState | null): boolean {
  return state?.pages.some((page) => page.controller.kind === 'agent') ?? false;
}

/** Whether an agent is driving this chat's in-app browser right now. */
export function useAgentDrivingBrowser(chatId: string): boolean {
  const watched = LAUNCH_FLAGS.inAppBrowser && !isNewChatSentinelId(chatId) ? chatId : null;
  return useBrowserStateSelector(watched, isAgentDriving);
}
