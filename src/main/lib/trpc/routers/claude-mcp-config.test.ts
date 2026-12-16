import { describe, expect, it, vi } from 'vitest';
import type { McpServerConfig } from '../../claude-config';
import { buildGlobalGroup } from './claude-mcp-config';

describe('buildGlobalGroup', () => {
  it('never refreshes the native copy of a server Frink imported and refreshes itself', async () => {
    const refreshTokens = vi.fn(async (servers: Record<string, McpServerConfig>) => servers);
    const ownedByFrink = (servers: Record<string, McpServerConfig> | undefined) =>
      servers &&
      Object.fromEntries(Object.entries(servers).filter(([name]) => name !== 'imported'));

    const group = await buildGlobalGroup(
      {
        mcpServers: {
          imported: { url: 'https://imported.test/mcp', _oauth: { accessToken: 't' } },
        },
      },
      ownedByFrink,
      refreshTokens,
    );

    expect(refreshTokens).toHaveBeenCalledWith({}, expect.any(String));
    expect(group.mcpServers).toEqual([]);
  });
});
