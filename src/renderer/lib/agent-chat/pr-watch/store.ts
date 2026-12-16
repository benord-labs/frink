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

/** Each chat's newest watched pull request, kept current by `usePrWatchesSync`. */
export const prWatchesByChatAtom = atom<ReadonlyMap<string, PrWatch>>(new Map());

/** Stops or resumes a watch. Main reports the change back through `pr-watch:changed`; the client
 *  loads on use so sidebar rows stay free of the IPC bridge. */
export async function setPrWatching(id: string, watching: boolean): Promise<void> {
  const { trpcClient } = await import('@/lib/trpc');
  await trpcClient.chats.setPrWatch.mutate({ id, watching });
}
