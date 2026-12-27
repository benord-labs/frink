import { useAtomValue, useSetAtom } from 'jotai';
import { Plus } from 'lucide-react';
import { lazy, type ReactElement, Suspense, useRef, useState } from 'react';
import type { AppListItem } from '../../../../../../shared/types/apps';
import { AppIcon } from '@/components/AppIcon';
import { StatusDot } from '@/components/ui/status-dot';
import { useApps } from '@/lib/apps/use-apps';
import { activeAppIdAtom, activeOverlayAtom, openAppAtom } from '@/lib/atoms';
import { SidebarNavRow } from '../../../components/SidebarNavRow';

const AddAppDialog = lazy(() =>
  import('@/features/apps').then((m) => ({ default: m.AddAppDialog })),
);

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

/** One tab per app the user added, then the way to add another. */
export function AppNavRows(): ReactElement {
  const [isAdding, setIsAdding] = useState(false);
  const addRowRef = useRef<HTMLButtonElement>(null);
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
      <SidebarNavRow
        ref={addRowRef}
        icon={<Plus />}
        label="Add app"
        onClick={() => setIsAdding(true)}
      />
      {isAdding && (
        <Suspense fallback={null}>
          <AddAppDialog
            onClose={() => setIsAdding(false)}
            onCancelAutoFocus={(event) => {
              event.preventDefault();
              addRowRef.current?.focus();
            }}
          />
        </Suspense>
      )}
    </>
  );
}
