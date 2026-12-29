import {
  type McpOwner,
  type PluginServers,
  vendorPluginMcpOwner,
} from '../../../../../shared/integrations/vendor-plugin-owner';

/** One row of the MCP list: the server as the settings UI shows it. */
export type McpServer = {
  name: string;
  config: {
    description?: string;
    authType?: string;
    url?: string;
    requiredEnvVars?: string[];
    enabled?: boolean;
    managedBy?: string;
  };
  status: string;
  tools?: string[];
  error?: string;
};

// Map<status, label> because the keys are snake_case DB enum string values
// (e.g. 'needs_auth'), which violate the renderer's camelCase identifier rule.
const STATUS_TEXT_MAP = new Map<string, string>([
  ['connected', 'Connected'],
  ['disconnected', 'Disconnected'],
  ['needs_auth', 'Needs setup'],
  ['error', 'Error'],
  ['pending', 'Connecting…'],
  ['starting', 'Connecting…'],
]);

export function getStatusText(status: string): string {
  return STATUS_TEXT_MAP.get(status) || status;
}

/** The plugin that owns an MCP row, or null when it is the user's own server. */
export function pluginMcpOwner(
  serverName: string,
  config: { managedBy?: string },
  plugins?: ReadonlyArray<PluginServers>,
): McpOwner | null {
  if (config.managedBy !== 'vendor_plugin') return null;
  return vendorPluginMcpOwner(serverName, plugins);
}
