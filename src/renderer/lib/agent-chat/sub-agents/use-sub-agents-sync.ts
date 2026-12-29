import { useEffect } from 'react';
import { SUB_AGENTS_CHANGED } from '../../../../shared/types/sub-agents';
import { trpc } from '../../trpc';
import { isDesktopApp } from '../../utils/platform';

/** Keeps every window's sub-agent cards and bars current. */
export function useSubAgentsSync(): void {
  const utils = trpc.useUtils();
  useEffect(() => {
    if (!isDesktopApp() || !window.desktopApi?.on) return;
    return window.desktopApi.on(SUB_AGENTS_CHANGED, () => void utils.subAgents.invalidate());
  }, [utils]);
}
