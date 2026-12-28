import {
  type PluginInstallationSnapshot,
  type ResolvedPlugin,
  resolvePlugins,
} from '../../../shared/integrations/plugins';
import type { getDatabase } from '../db';
import { listInstallations } from '../db/repos/plugin-installations';
import { listLocalIntegrations } from '../db/repos/webhook-ingress';

type Db = ReturnType<typeof getDatabase>;

export function toInstallationSnapshot(
  row: Awaited<ReturnType<typeof listInstallations>>[number],
): PluginInstallationSnapshot {
  if (row.sourceKind !== 'frink_builtin' && row.sourceKind !== 'agent_plugins_v1') {
    throw new Error(`Unsupported plugin installation source kind: ${row.sourceKind}`);
  }
  return {
    id: row.id,
    pluginId: row.pluginId,
    sourceKind: row.sourceKind,
    sourceLocator: row.sourceLocator,
    installedVersion: row.installedVersion,
    isInstalled: row.isInstalled,
    isEnabled: row.isEnabled,
  };
}

/** Every plugin Frink knows, with whether it is installed and the accounts it has. */
export async function readPlugins(db: Db): Promise<readonly ResolvedPlugin[]> {
  const installations = await listInstallations(db);
  const accounts = await listLocalIntegrations(db);
  return resolvePlugins({
    installations: installations.map(toInstallationSnapshot),
    connections: accounts.map(({ id, provider: providerId, isActive }) => ({
      id,
      providerId,
      isActive,
    })),
  });
}
