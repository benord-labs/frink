import { useAtomValue, useStore } from 'jotai';
import { useEffect } from 'react';
import { type BrowserComposerMessage, browserComposerInboxAtomFamily } from './composer-inbox';

type ComposerInboxTargets = {
  /** The composer's own attachment path (paste and drop use the same one). */
  addAttachments: (files: File[]) => void;
  /** Adds a context chip; `source` says where it came from. */
  addContext: (text: string, source: string) => void;
  /** Queues a whole message as the user's next turn. */
  queueMessage: (message: BrowserComposerMessage) => void;
  /** Off: items wait in the inbox for an enabled composer. */
  enabled: boolean;
};

/** Moves what the browser panel sent into this chat's composer, once each. */
export function useBrowserComposerInbox(chatId: string, targets: ComposerInboxTargets): void {
  const store = useStore();
  const inbox = browserComposerInboxAtomFamily(chatId);
  const pending = useAtomValue(inbox);
  const { addAttachments, addContext, queueMessage, enabled } = targets;
  useEffect(() => {
    if (!enabled) return;
    // Read and clear through the store, so a re-run effect never delivers the same items twice.
    const items = store.get(inbox);
    if (items.length === 0) return;
    store.set(inbox, []);
    const files = items.flatMap((item) => (item.kind === 'image' ? [item.file] : []));
    if (files.length > 0) addAttachments(files);
    for (const item of items) {
      if (item.kind === 'context') addContext(item.text, item.source);
      if (item.kind === 'message') queueMessage(item);
    }
  }, [enabled, pending, store, inbox, addAttachments, addContext, queueMessage]);
}
