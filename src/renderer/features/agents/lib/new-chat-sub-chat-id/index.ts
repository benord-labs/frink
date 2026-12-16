import { useCallback, useMemo, useState } from 'react';
import { readDraftSubChatId } from '../drafts';

/** One chat id per composer sub-chat id for the window's life: its pre-warm and create share it. */
const composerChatIds = new Map<string, string>();

function composerChatId(subChatId: string): string {
  const chatId = composerChatIds.get(subChatId) ?? crypto.randomUUID();
  composerChatIds.set(subChatId, chatId);
  return chatId;
}

/** The new chat's id and first sub-chat id, known before it exists. A stored draft keeps its
 *  sub-chat id (its pastes' folder); `rotate` starts a fresh one once a chat is created from it. */
export function useNewChatSubChatId(draftKey: string) {
  const [fresh, setFresh] = useState(() => crypto.randomUUID());
  const subChatId = useMemo(() => readDraftSubChatId(draftKey) ?? fresh, [draftKey, fresh]);
  const rotate = useCallback(() => setFresh(crypto.randomUUID()), []);
  return { subChatId, newChatId: composerChatId(subChatId), rotate };
}
