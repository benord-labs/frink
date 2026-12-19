import { useAtomValue } from 'jotai';
import { useCallback, useEffect, useState } from 'react';
import {
  type BrowserEditOp,
  EDIT_ENDED,
  type EditProperty,
} from '../../../shared/lib/browser/edit-properties';
import type { BrowserEditHandoff, BrowserEditState } from '../../../shared/types/browser';
import { pageEditMessage, sendToComposer } from '../chat-artifacts';
import { browserComposerInboxAtomFamily } from '../chat-artifacts/composer-inbox';
import { trpcClient } from '../trpc';
import type { ElementPicker } from './use-element-picker';

/** What the strip says once edit mode has ended, or after an Apply that did not go through. */
type PageEditNotice = 'sent' | 'waiting' | 'failed' | 'lost';

export type PageEditor = {
  /** Main's edit session; null when not editing. */
  edit: BrowserEditState | null;
  /** Apply is on its way; the strip stays while main ends the session. */
  sending: boolean;
  notice: PageEditNotice | null;
  set: (part: string, property: EditProperty, value: string) => void;
  undo: (changeId: string) => void;
  undoAll: () => void;
  leave: (discard: boolean) => void;
  stay: () => void;
  apply: () => void;
  dismiss: () => void;
};

type EditClient = {
  edit: {
    mutate: (input: {
      chatId: string;
      change: BrowserEditOp;
    }) => Promise<BrowserEditHandoff | null>;
  };
};

const SENT_SHOWN_MS = 6_000;

/** The browser panel's edit mode: main owns the session, this sends the inspector's edits and turns
 * Apply's hand-off into a queued message. No toasts: one over the panel would freeze the page. */
export function usePageEditor(
  chatId: string,
  picker: ElementPicker,
  client: EditClient = trpcClient.browser,
): PageEditor {
  const edit = picker.pick?.edit ?? null;
  const editing = edit !== null;
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<'sent' | 'failed' | 'lost' | null>(null);
  const waiting = useAtomValue(browserComposerInboxAtomFamily(chatId)).some(
    (item) => item.kind === 'message',
  );
  const { editLost, clearEditLost } = picker;

  // A session that ended mid-edit reports itself through editLost, so a failed edit says nothing.
  const send = useCallback(
    (change: BrowserEditOp) => {
      setResult(null);
      client.edit.mutate({ chatId, change }).catch(() => undefined);
    },
    [chatId, client],
  );

  const apply = useCallback(async () => {
    setSending(true);
    setResult(null);
    try {
      const handoff = await client.edit.mutate({ chatId, change: { op: 'apply' } });
      if (handoff) sendToComposer(chatId, [pageEditMessage(handoff)]);
      setResult('sent');
    } catch (error) {
      setResult(error instanceof Error && error.message === EDIT_ENDED ? 'lost' : 'failed');
    } finally {
      setSending(false);
    }
  }, [chatId, client]);

  // How the last session ended says nothing about a new one.
  useEffect(() => {
    if (editing) setResult(null);
  }, [editing]);

  useEffect(() => {
    if (result !== 'sent' || waiting) return;
    const timer = setTimeout(() => setResult(null), SENT_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [result, waiting]);

  let notice: PageEditNotice | null = result === 'sent' && waiting ? 'waiting' : result;
  // Once the session is gone there is nothing left to undo or apply again.
  if (editLost || (result === 'failed' && !edit && !sending)) notice = 'lost';

  return {
    edit,
    sending,
    notice,
    set: (part, property, value) => send({ op: 'set', part, property, value }),
    undo: (changeId) => send({ op: 'undo', changeId }),
    undoAll: () => send({ op: 'undoAll' }),
    leave: (discard) => send({ op: 'leave', discard }),
    stay: () => send({ op: 'stay' }),
    apply: () => void apply(),
    dismiss: () => {
      setResult(null);
      clearEditLost();
    },
  };
}
