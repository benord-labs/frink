import type { McpServerStatus, McpStdioServerConfig, Query } from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import type { McpStdioServerSpec } from '../../../../mcp/tools-probe/transport';
import { warmStdioServer } from '../../../../mcp/tools-probe/warm';

/** What a heal reads and marks on a session. `retained` is non-null only while it idles. */
export type HealableSession = {
  readonly subChatId: string;
  readonly query: Pick<Query, 'mcpServerStatus' | 'reconnectMcpServer'>;
  retained: object | null;
  /** Servers this CLI already tried to heal: each gets one try per CLI. */
  readonly healedMcpServers: Set<string>;
  /** Set while a heal runs; `reconnecting` once a reconnect is sent, which holds the CLI's input. */
  mcpHeal: { reconnecting: boolean } | null;
};

type WarmServer = (config: McpStdioServerSpec, serverName: string) => Promise<boolean>;
type FailedStdioServer = { name: string; config: McpStdioServerConfig };

/** A failed stdio server: remote servers the CLI retries itself, and a bridge to a remote server
 * can open a browser sign-in each time it starts. */
function isHealable(status: McpServerStatus): status is McpServerStatus & FailedStdioServer {
  const { config } = status;
  if (status.status !== 'failed' || !config || !('command' in config)) return false;
  return ![config.command, ...(config.args ?? [])].some((part) => part.includes('mcp-remote'));
}

/** Warm each failed stdio server outside an idle CLI, then reconnect it, once per CLI. Idle only:
 * the CLI holds every later input, the user's message included, until a reconnect settles. */
export function healIdleMcpServers(session: HealableSession, warm: WarmServer = warmStdioServer) {
  if (session.mcpHeal || !session.retained) return;
  const heal = { reconnecting: false };
  session.mcpHeal = heal;
  void healFailed(session, heal, warm).finally(() => {
    if (session.mcpHeal === heal) session.mcpHeal = null;
  });
}

async function healFailed(
  session: HealableSession,
  heal: { reconnecting: boolean },
  warm: WarmServer,
) {
  const statuses = await Promise.resolve()
    .then(() => session.query.mcpServerStatus())
    .catch((): McpServerStatus[] => []);
  const failed = statuses
    .filter(isHealable)
    .filter(({ name }) => !session.healedMcpServers.has(name));
  await Promise.all(failed.map((server) => healOne(session, server, heal, warm)));
}

/** Logs the server name only: its status error and config can echo credentials. */
async function healOne(
  session: HealableSession,
  { name, config }: FailedStdioServer,
  heal: { reconnecting: boolean },
  warm: WarmServer,
): Promise<void> {
  session.healedMcpServers.add(name);
  const started = await warm({ command: config.command, args: config.args, env: config.env }, name);
  // A send that claimed the CLI meanwhile owns its input now.
  if (!started || !session.retained) return;
  heal.reconnecting = true;
  try {
    await session.query.reconnectMcpServer(name);
    log.info(`[Claude Session] mcp heal sub=${session.subChatId} server=${name} reconnected`);
  } catch {
    log.info(`[Claude Session] mcp heal sub=${session.subChatId} server=${name} still failing`);
  }
}
