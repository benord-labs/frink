import { useLayoutEffect } from 'react';
import { registerChatScopedCleanup } from '../../../../../lib/atoms/atom-family-factory';
import { agentChatStore } from '../../../stores/agent-chat-store';
import { clearSubChatCaches } from '../../../stores/message-store';
import { useStreamingStatusStore } from '../../../stores/streaming-status-store';

type WindowWithCacheCleanups = Window & {
  __pendingCacheCleanups?: Map<string, number>;
};

// A deleted or archived chat lets go of its messages even mid-reply; a restored one loads them again.
registerChatScopedCleanup((chatId) => {
  agentChatStore.clearAllForChat(chatId).forEach(clearSubChatCaches);
});

/**
 * Hook to manage cache cleanup for sub-chats.
 * Uses delayed cleanup to avoid clearing caches during temporary unmount/remount
 * (e.g., React StrictMode, HMR, single→split pane layout changes).
 * Never clears caches while the chat is streaming — the response must reach its spawn point.
 */
export const useCacheCleanup = (subChatId: string) => {
  // One layout effect for both: a chat moving panes leaves the old one before it starts in the new
  // one, so the new pane always finds the timer to cancel, and before a slow paint lets it fire.
  useLayoutEffect(() => {
    const windowWithCleanups = window as WindowWithCacheCleanups;
    const pendingCleanups = windowWithCleanups.__pendingCacheCleanups;
    if (pendingCleanups?.has(subChatId)) {
      clearTimeout(pendingCleanups.get(subChatId));
      pendingCleanups.delete(subChatId);
    }

    const currentSubChatId = subChatId;
    return () => {
      const timeoutId = setTimeout(() => {
        // Don't clear caches while the chat is streaming — the in-flight response
        // must be able to reach the chat that spawned it, even after navigation.
        const streamingStatus = useStreamingStatusStore.getState().getStatus(currentSubChatId);
        if (streamingStatus === 'streaming' || streamingStatus === 'submitted') {
          return;
        }
        clearSubChatCaches(currentSubChatId);
      }, 100);

      const windowWithCleanups = window as WindowWithCacheCleanups;
      windowWithCleanups.__pendingCacheCleanups =
        windowWithCleanups.__pendingCacheCleanups || new Map();
      windowWithCleanups.__pendingCacheCleanups.set(
        currentSubChatId,
        timeoutId as unknown as number,
      );
    };
  }, [subChatId]);
};
