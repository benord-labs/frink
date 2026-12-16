import { ensureLoginShellEnv } from '../../platform/login-shell-env';
import {
  createStdioTransport,
  MCP_OPERATION_TIMEOUT_MS,
  type McpStdioServerSpec,
  withMcpClient,
} from './transport';

/** A cold `npx -y` start downloads the package and its dependencies first: 155 s measured for one. */
const MCP_STDIO_WARM_TIMEOUT_MS = 300_000;

const warming = new Map<string, Promise<boolean>>();

/**
 * Start a stdio server once outside any CLI, waiting out a cold package download, so the next start
 * is warm. Resolves true once it answers `initialize`; callers warming the same command share one run.
 */
export function warmStdioServer(config: McpStdioServerSpec, serverName: string): Promise<boolean> {
  const key = JSON.stringify([config.command, config.args ?? [], config.cwd ?? '']);
  const inFlight = warming.get(key);
  if (inFlight) return inFlight;
  const warm = runWarm(config, serverName).finally(() => warming.delete(key));
  warming.set(key, warm);
  return warm;
}

async function runWarm(config: McpStdioServerSpec, serverName: string): Promise<boolean> {
  await ensureLoginShellEnv();
  const context = {
    kind: 'stdio' as const,
    serverName,
    operationTimeoutMs: MCP_OPERATION_TIMEOUT_MS,
    connectTimeoutMs: MCP_STDIO_WARM_TIMEOUT_MS,
  };
  const outcome = await withMcpClient(context, () => createStdioTransport(config), async () => {});
  return outcome.ok;
}
