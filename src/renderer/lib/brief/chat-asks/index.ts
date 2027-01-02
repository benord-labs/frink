import { atom, useAtomValue } from 'jotai';

/** What each chat asks the person, by chat, kept current by `useChatAsks`. */
export const chatAsksAtom = atom<ReadonlyMap<string, string>>(new Map());

export const useChatAsk = (chatId: string): string | undefined =>
  useAtomValue(chatAsksAtom).get(chatId);
