import { useCallback } from 'react';
import { invalidateMcpQueries } from '../../hooks/use-mcp-handlers';
import { trpc } from '../trpc';

/** Refetches what an app change shows up in; resolves once the app list is current. */
export function useRefreshApps(): () => Promise<void> {
  const utils = trpc.useUtils();
  return useCallback(() => {
    void invalidateMcpQueries(utils);
    return utils.apps.list.invalidate();
  }, [utils]);
}
