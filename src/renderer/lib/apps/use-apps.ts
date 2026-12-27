import { trpc } from '../trpc';
import { useRefreshApps } from './use-refresh-apps';

/** The apps the user added, kept current while Frink sets them up, starts and stops them. */
export function useApps() {
  const refresh = useRefreshApps();
  const utils = trpc.useUtils();
  trpc.apps.changed.useSubscription(undefined, {
    onData: () => {
      void refresh();
      // Each try starts new output, and the last lines come just before a stop.
      void utils.apps.output.invalidate();
    },
  });
  // Settings can switch an app's tools off, so the list is also read again on every visit.
  return trpc.apps.list.useQuery(undefined, { refetchOnMount: 'always' });
}
