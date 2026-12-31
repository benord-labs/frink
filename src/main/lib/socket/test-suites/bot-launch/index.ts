import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setHomeTools } from '../../../bot/home/registry';
import { openBotScope, resetBotScopesForTests } from '../../../bot/scope';
import { getGlobalMcpServers } from '../../../mcp/config';
import { vendorPluginServerConfig } from '../../../mcp/types';
import * as lookup from '../../../sub-agents/lookup';
import { __resetSessionsForTest } from '../../claude-session-registry';
import { mockQuery } from '../claude-query-fake';
import { answeringCli } from '../claude-warm-session';
import type { ExecutorPermissionHarness } from '../executor-codex-permissions';

type Harness = Pick<ExecutorPermissionHarness, 'basePayload' | 'handleRemoteExecute'> & {
  claudeQueryMock: ReturnType<typeof vi.fn>;
};

const CONNECTED = 'plugin_mail_mail';
const NAMES = ['app_stockroom', 'mail', 'calendar', CONNECTED];

/** Registers the cases proving what Claude is started with in the bot's chats. */
export function registerBotLaunchTests(harness: Harness): void {
  const { claudeQueryMock } = harness;

  /** What a first message to the chat starts Claude with, and the tool servers it is given. */
  async function launch(subChatId: string) {
    vi.mocked(fs.promises.writeFile).mockClear();
    mockQuery(claudeQueryMock, answeringCli());
    await harness.handleRemoteExecute({ ...harness.basePayload, subChatId, message: 'hello' });
    const config = vi
      .mocked(fs.promises.writeFile)
      .mock.calls.find(([file]) => String(file).includes('mcp-config-'));
    const passed = String(config?.[1] ?? '');
    return {
      options: claudeQueryMock.mock.calls.at(-1)?.[0].options,
      servers: NAMES.filter((name) => passed.includes(`"${name}":`)),
    };
  }

  describe("what Claude is started with in the bot's chats", () => {
    beforeEach(() => {
      const server = { type: 'custom', authType: 'none', command: 'npx' } as const;
      vi.mocked(getGlobalMcpServers).mockResolvedValue({
        ...Object.fromEntries(NAMES.map((name) => [name, { ...server, name }])),
        [CONNECTED]: vendorPluginServerConfig('mail', 'https://mail.example/mcp'),
      });
    });
    afterEach(() => {
      vi.mocked(getGlobalMcpServers).mockReset();
      setHomeTools(null);
      resetBotScopesForTests();
      __resetSessionsForTest();
    });

    it("its own chat has the tools of apps and connected services, a short list of Claude's, and room to go on", async () => {
      const subChatId = randomUUID();
      setHomeTools({
        subChatId,
        prompt: () => 'You are the bot.',
        tools: [],
        shownAbove: () => null,
        limit: () => null,
        heard: () => undefined,
        call: () => null,
      });
      const { options, servers } = await launch(subChatId);
      expect(servers).toEqual(['app_stockroom', CONNECTED]);
      expect(options).toMatchObject({ strictMcpConfig: true, skills: [], agents: {} });
      // What it needs for the owner's files and the web, and to find a tool or ask them.
      expect(options.tools).toEqual(
        expect.arrayContaining(['AskUserQuestion', 'Bash', 'Read', 'ToolSearch', 'WebSearch']),
      );
      expect(options.tools).not.toContain('Agent');
      expect(options.env).toMatchObject({
        CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000',
        CLAUDE_CODE_DISABLE_CRON: '1',
        CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1',
      });
    });

    it('any other chat has everything, as before', async () => {
      const { options, servers } = await launch(randomUUID());
      expect(servers).toEqual(NAMES);
      for (const key of ['tools', 'skills', 'strictMcpConfig'])
        expect(options).not.toHaveProperty(key);
      expect(options.agentProgressSummaries).toBe(true);
      expect(Object.keys(options.env).join()).not.toMatch(/FILE_MENTIONS|COMPACT_WINDOW|_CRON/);
    });

    it("a job's words cannot attach a file by naming it", async () => {
      const subChatId = randomUUID();
      openBotScope({
        chatId: harness.basePayload.chatId,
        subChatId,
        systemPrompt: 'You do one job.',
        apps: [],
        sites: new Set(),
        files: new Set(),
      });
      const { options } = await launch(subChatId);
      expect(options.tools).toEqual([]);
      expect(options.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS).toBe('1');
    });

    it('nor can the words of what an agent gives a sub-agent', async () => {
      const subAgent = vi.spyOn(lookup, 'isSubAgent').mockReturnValue(true);
      const { options, servers } = await launch(randomUUID());
      subAgent.mockRestore();
      expect(servers).toEqual(NAMES);
      expect(options.env.CLAUDE_CODE_DISABLE_FILE_MENTIONS).toBe('1');
    });
  });
}
