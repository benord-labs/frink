import { useEffect, useState } from 'react';
import type { DevServerTarget } from '../../../shared/types/browser';
import { trpcClient } from '../trpc';

const NONE: DevServerTarget[] = [];

/** Dev servers running from inside `folder`; empty when the chat has no folder. */
export function useDevServers(folder: string | null): DevServerTarget[] {
  const [servers, setServers] = useState<{ folder: string; list: DevServerTarget[] } | null>(null);
  useEffect(() => {
    if (!folder) return;
    const subscription = trpcClient.terminal.devServers.subscribe(
      { path: folder },
      { onData: (list) => setServers({ folder, list }), onError: () => undefined },
    );
    return () => subscription.unsubscribe();
  }, [folder]);
  return servers && servers.folder === folder ? servers.list : NONE;
}
