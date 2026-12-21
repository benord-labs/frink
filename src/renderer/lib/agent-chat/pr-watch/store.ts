import { atom } from 'jotai';

/** One row of `chats.listPrWatches`: the shape the sidebar reads (main owns the schema). */
export type PrWatch = {
  id: string;
  chatId: string;
  prUrl: string;
  status: 'watching' | 'paused' | 'stopped' | 'ended';
  snapshot: {
    number: number;
    title: string;
    phase: 'pending' | 'failing' | 'conflict' | 'ready' | 'draft' | 'merged' | 'closed';
    failing: string[];
    ignored: string[];
    note?: string;
  } | null;
};

/** Every pull request each chat watches, oldest first, kept current by `usePrWatchesSync`. */
export const prWatchesByChatAtom = atom<ReadonlyMap<string, readonly PrWatch[]>>(new Map());

/** A chat can watch several PRs (a stack, say); each keeps its own controls. */
export function groupByChat(watches: readonly PrWatch[]): Map<string, PrWatch[]> {
  const byChat = new Map<string, PrWatch[]>();
  for (const watch of watches) {
    byChat.set(watch.chatId, [...(byChat.get(watch.chatId) ?? []), watch]);
  }
  return byChat;
}

/** Stops or resumes a watch. Main reports the change back through `pr-watch:changed`; the client
 *  loads on use so sidebar rows stay free of the IPC bridge. */
export async function setPrWatching(id: string, watching: boolean): Promise<void> {
  const { trpcClient } = await import('@/lib/trpc');
  await trpcClient.chats.setPrWatch.mutate({ id, watching });
}

/** Opens a watched pull request beside its chat, in the chat's Browser tab. */
export async function openPrWatchLink(chatId: string, url: string): Promise<void> {
  const { openInChatBrowser } = await import('@/lib/browser/links/open-in-chat-browser');
  await openInChatBrowser(chatId, url);
}
