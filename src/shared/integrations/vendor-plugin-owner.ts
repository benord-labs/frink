import { vendorPluginMcpServerName } from '../lib/mcp-tool-name';
import { PLUGIN_DEFINITIONS } from './plugins';

/** The part of a catalog plugin that names its servers. */
export type PluginServers = {
  id: string;
  name: string;
  contents: { mcpServers: ReadonlyArray<{ id: string }> };
};

/** `title` names the row; `name` is the plugin alone. */
export type McpOwner = { id: string; name: string; title: string };

/** The catalog plugin whose server goes by this name; null for any other server. */
export function vendorPluginMcpOwner(
  serverName: string,
  plugins: ReadonlyArray<PluginServers> = PLUGIN_DEFINITIONS,
): McpOwner | null {
  for (const plugin of plugins) {
    for (const server of plugin.contents.mcpServers) {
      if (vendorPluginMcpServerName(plugin.id, server.id) !== serverName) continue;
      // "PostHog" is what the user installed; a server id only earns a place
      // when one plugin ships several and the name alone stops being unique.
      const title =
        plugin.contents.mcpServers.length > 1 ? `${plugin.name} · ${server.id}` : plugin.name;
      return { id: plugin.id, name: plugin.name, title };
    }
  }
  return null;
}

/** Exact catalog-name lookup for presentation only; a matching name confers no trust. */
export const vendorPluginMcpTitle = (serverName: string): string | null =>
  vendorPluginMcpOwner(serverName)?.title ?? null;
