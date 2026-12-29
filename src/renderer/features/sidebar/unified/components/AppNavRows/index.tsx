import { useAtomValue, useSetAtom } from 'jotai';
import type { ReactElement } from 'react';
import type { AppListItem } from '../../../../../../shared/types/apps';
import { AppIcon } from '@/components/AppIcon';
import { StatusDot } from '@/components/ui/status-dot';
import { useApps } from '@/lib/apps/use-apps';
import { activeAppIdAtom, activeOverlayAtom, openAppAtom } from '@/lib/atoms';
import { SidebarNavRow } from '../../../components/SidebarNavRow';

/** Marks an app that needs the user; one that is starting or running needs nothing. */
function renderMark({ name, local }: AppListItem): ReactElement | undefined {
  if (local?.state.phase === 'stopped') {
    return <StatusDot status="error" className="block" aria-label={`${name} isn't running`} />;
  }
  if (local?.state.phase === 'changed') {
    return <StatusDot status="needs_auth" className="block" aria-label={`${name} needs your OK`} />;
  }
  return undefined;
}

/** One tab per app the user added. */
export function AppNavRows(): ReactElement {
  const { data: apps = [] } = useApps();
  const isAppOpen = useAtomValue(activeOverlayAtom) === 'app';
  const activeId = useAtomValue(activeAppIdAtom);
  const openApp = useSetAtom(openAppAtom);
  return (
    <>
      {apps.map((app) => {
        const isActive = isAppOpen && app.id === activeId;
        return (
          <SidebarNavRow
            key={app.id}
            icon={<AppIcon icon={app.icon} />}
            label={app.name}
            title={app.description || undefined}
            trailing={renderMark(app)}
            active={isActive}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => openApp(app.id)}
          />
        );
      })}
    </>
  );
}
