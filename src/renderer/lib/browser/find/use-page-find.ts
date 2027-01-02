import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserFindResult } from '../../../../shared/types/browser';
import { trpcClient } from '../../trpc';

export type FindClient = {
  find: (search: {
    chatId: string;
    pageId: string;
    text: string;
    forward: boolean;
  }) => Promise<BrowserFindResult | null>;
  stop: (page: { chatId: string; pageId: string; focus: boolean }) => Promise<void>;
};

const trpcFind: FindClient = {
  find: (search) => trpcClient.browser.find.mutate(search),
  stop: (page) => trpcClient.browser.stopFind.mutate(page),
};

type FoundPage = { pageId: string; url: string };

/** One page's search: what was typed, and the count for the address it was made on. */
export function usePageFind(
  chatId: string,
  { pageId, url }: FoundPage,
  client: FindClient = trpcFind,
) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<(BrowserFindResult & { url: string }) | null>(null);
  const latest = useRef(0);

  const stop = useCallback(
    (focus: boolean) => void client.stop({ chatId, pageId, focus }).catch(() => undefined),
    [chatId, client, pageId],
  );
  useEffect(() => () => stop(false), [stop]);
  // Coming back to an address loads it again, without the highlights that were counted.
  useEffect(() => () => setFound(null), [url]);

  const search = (wanted: string, forward: boolean): void => {
    const turn = ++latest.current;
    if (!wanted) {
      setFound(null);
      stop(false);
      return;
    }
    client
      .find({ chatId, pageId, text: wanted, forward })
      .catch(() => null)
      .then((result) => {
        if (turn === latest.current) setFound(result && { ...result, url });
      });
  };

  return {
    text,
    /** Null until a search has answered, and once the page has moved to another address. */
    result: found?.url === url ? found : null,
    type: (next: string): void => {
      setText(next);
      search(next, true);
    },
    step: (forward: boolean): void => {
      if (text) search(text, forward);
    },
    /** Ends the search and puts the keyboard back in the page. */
    leave: () => stop(true),
  };
}
