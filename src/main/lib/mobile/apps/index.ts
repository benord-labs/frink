import type { MobileApp } from '../../../../shared/types/remote/mobile-app';
import { findApp, type InstalledApp, installedApps, isLocal } from '../../apps/installed';
import { runStateOf } from '../../apps/runner';

/** An app added by address is not Frink's to start, so it is taken to run. */
export function appState(app: InstalledApp): MobileApp['state'] {
  if (!isLocal(app)) return 'running';
  const { phase } = runStateOf(app);
  if (phase === 'running') return 'running';
  return phase === 'starting' || phase === 'setting_up' ? 'starting' : 'stopped';
}

/** Leaves out everything else about an app: its folder, its commands and its tools. */
export function listMobileApps(): MobileApp[] {
  return installedApps().map((app) => ({
    id: app.id,
    name: app.name,
    page: app.page,
    state: appState(app),
    hasIcon: app.icon !== null,
    origin: app.origin,
  }));
}

export const readMobileAppIcon = (id: string) => ({ image: findApp(id)?.icon ?? null });
