import { useEffect, useRef } from 'react';
import { appStore } from '../../../../lib/jotai-store';
import {
  hasActiveTransport,
  observedRunAtomFamily,
  providerRetryTextAtomFamily,
  runLiveAtomFamily,
  runSettlingAtomFamily,
  wakeHoldAdoptedAtomFamily,
} from '../../../../lib/stores/active-transport-registry';
import { type LiveRunSocketClient, startLiveRunSync } from '../../../../lib/stores/live-run-sync';
import {
  beginLiveRunHydration,
  completeLiveRunHydration,
} from '../../../../lib/stores/renderer-recovery-ready';
import { trpcClient } from '../../../../lib/trpc';
import { isDesktopApp } from '../../../../lib/utils/platform';
import { applyAskUserQuestionChunk } from '../../lib/ask-user-question-chunks';
import { useStreamingStatusStore } from '../../stores/streaming-status-store';

function showProviderRetry(subChatId: string, text: string | null): void {
  appStore.set(providerRetryTextAtomFamily(subChatId), text);
}

function publishLiveRunState(subChatId: string, live: boolean, settling: boolean): void {
  appStore.set(runLiveAtomFamily(subChatId), live);
  appStore.set(runSettlingAtomFamily(subChatId), settling);
  // A run can end mid-retry (Stop, an error, the provider giving up) with no chunk to clear it.
  if (!live) showProviderRetry(subChatId, null);
  // A transport this window owns is the status owner for its own turn; only observed runs
  // (no local transport) take their presentation status from this lane.
  if (hasActiveTransport(subChatId)) {
    appStore.set(observedRunAtomFamily(subChatId), false);
    return;
  }
  // An observed turn has no local onFinish, so its adopted-hold Stop warning ends here.
  if (!live) appStore.set(wakeHoldAdoptedAtomFamily(subChatId), false);
  appStore.set(observedRunAtomFamily(subChatId), live);
  useStreamingStatusStore.getState().setStatus(subChatId, live ? 'streaming' : 'ready');
}

/** App-level liveness projection for main-owned executions, including unmounted sub-chats. */
export function useLiveRunSync(): void {
  const beganHydrationRef = useRef(false);
  if (!beganHydrationRef.current && isDesktopApp()) {
    beganHydrationRef.current = true;
    beginLiveRunHydration();
  }

  useEffect(() => {
    if (!isDesktopApp() || !window.desktopApi) {
      completeLiveRunHydration();
      return;
    }
    return startLiveRunSync({
      desktopApi: window.desktopApi,
      socket: trpcClient.socket as unknown as LiveRunSocketClient | undefined,
      publish: publishLiveRunState,
      applyQuestionChunk: (input) =>
        applyAskUserQuestionChunk(input as Parameters<typeof applyAskUserQuestionChunk>[0]),
      showRetry: showProviderRetry,
      completeHydration: completeLiveRunHydration,
    });
  }, []);
}
