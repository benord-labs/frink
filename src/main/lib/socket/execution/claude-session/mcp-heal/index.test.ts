import type { McpServerStatus } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { type HealableSession, healIdleMcpServers } from '.';

const stdio = (name: string, status: McpServerStatus['status'], args: string[] = []) => ({
  name,
  status,
  config: { type: 'stdio' as const, command: 'npx', args: ['-y', ...args] },
});

const warmOk = async () => true;

function fakeSession(statuses: McpServerStatus[]) {
  const reconnected: string[] = [];
  let finishReconnect = () => {};
  const reconnectGate = new Promise<void>((resolve) => {
    finishReconnect = resolve;
  });
  const session: HealableSession = {
    subChatId: 'sub-heal',
    retained: {},
    healedMcpServers: new Set(),
    mcpHeal: null,
    query: {
      mcpServerStatus: async () => statuses,
      reconnectMcpServer: async (name: string) => {
        reconnected.push(name);
        await reconnectGate;
      },
    },
  };
  return { session, reconnected, finishReconnect };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('healIdleMcpServers', () => {
  it('reconnects only failed stdio servers, never a remote server, a bridge or one awaiting sign-in', async () => {
    const { session, reconnected, finishReconnect } = fakeSession([
      stdio('gitnexus', 'failed', ['gitnexus@latest', 'mcp']),
      stdio('bridge', 'failed', ['mcp-remote', 'https://example.test/mcp']),
      stdio('memory', 'connected'),
      { name: 'linear', status: 'failed', config: { type: 'http', url: 'https://example.test' } },
      {
        name: 'notion',
        status: 'needs-auth',
        config: { type: 'http', url: 'https://example.test' },
      },
    ]);
    healIdleMcpServers(session, warmOk);
    await settle();

    expect(reconnected).toEqual(['gitnexus']);
    expect(session.mcpHeal).toEqual({ reconnecting: true });
    finishReconnect();
    await settle();
    expect(session.mcpHeal).toBeNull();
  });

  it('gives each server one reconnect per CLI', async () => {
    const { session, reconnected, finishReconnect } = fakeSession([stdio('gitnexus', 'failed')]);
    finishReconnect();
    healIdleMcpServers(session, warmOk);
    await settle();
    healIdleMcpServers(session, warmOk);
    await settle();

    expect(reconnected).toEqual(['gitnexus']);
  });

  it('warms a failed server first, and reconnects nothing it could not start', async () => {
    const { session, reconnected } = fakeSession([stdio('gitnexus', 'failed')]);
    const tried: string[] = [];
    healIdleMcpServers(session, async (config, name) => {
      tried.push(`${name}: ${config.command} ${config.args?.join(' ')}`);
      return false;
    });
    await settle();

    expect(tried).toEqual(['gitnexus: npx -y']);
    expect(reconnected).toEqual([]);
    expect(session.mcpHeal).toBeNull();
  });

  it('sends no reconnect once a send claimed the CLI while its server warmed', async () => {
    const { session, reconnected } = fakeSession([stdio('gitnexus', 'failed')]);
    let finishWarm = (_started: boolean) => {};
    healIdleMcpServers(session, () => new Promise((resolve) => (finishWarm = resolve)));
    await settle();
    session.retained = null;
    finishWarm(true);
    await settle();

    expect(reconnected).toEqual([]);
    expect(session.mcpHeal).toBeNull();
  });
});
