import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import { buildCodexDynamicChatMcpUrl } from '../../agent-runner/codex/spawn-args';
import {
  type ChannelRuntime,
  getChannelToken,
  invalidateChannelToken,
  setChannelToken,
} from '../execution-identity';
import * as lookup from '../../sub-agents/lookup';

/** Registers the cases proving a channel resolves only to the run bound to it, of its runtime. */

type DynamicChatModule = typeof import('../dynamic-chat-server');
type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError: boolean };
type Mock = ReturnType<typeof vi.fn>;

type ChannelHarness = Pick<
  DynamicChatModule,
  | 'bindChannelExecution'
  | 'clearCurrentExecutionChat'
  | 'getLatestTaskSignal'
  | 'getOrStartDynamicChatMcpUrl'
  | 'setCurrentExecutionChat'
> & {
  state: { handleFlowsToolCall: Mock; validateToolPermission: Mock };
  callToolOverHttp: (
    name: string,
    args: Record<string, unknown>,
    channel?: string,
  ) => Promise<ToolResult>;
  listDynamicChatToolNames: (channel?: string, toolset?: string) => Promise<string[]>;
};

const NO_CONTEXT = 'requires an active execution context';
const signal = (summary: string) => ({ state: 'done', summary });

const AGENT_TOOL_NAMES = ['list_agents', 'ask_agent', 'check_agent', 'stop_agent'];
const KEPT_BACK = ['requestSwitchProject', 'frink_request_secret', 'list_chats'];

type Run = (subChatId: string, runtime: ChannelRuntime, mode?: ChatMode) => string;

function registerSubAgentToolTests(h: ChannelHarness, run: Run): void {
  describe('dynamic-chat sub-agent tools, by the chat behind the channel', () => {
    afterEach(() => {
      h.clearCurrentExecutionChat();
      vi.restoreAllMocks();
    });

    async function instructionsFor(channel: string): Promise<string> {
      const url = new URL((await h.getOrStartDynamicChatMcpUrl()) ?? '');
      url.searchParams.set('channel', channel);
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 'init', method: 'initialize', params: {} }),
      });
      const reply = z.object({ result: z.object({ instructions: z.string().optional() }) });
      return reply.parse(await response.json()).result.instructions ?? '';
    }

    it('are offered to a chat on any provider, but not to a sub-agent', async () => {
      vi.spyOn(lookup, 'isSubAgent').mockImplementation((id) => id === 'sub-child');
      for (const runtime of ['claude', 'codex'] as const) {
        const channel = getChannelToken('sub-parent', runtime);
        const names = await h.listDynamicChatToolNames(channel);
        expect(names).toEqual(expect.arrayContaining([...AGENT_TOOL_NAMES, ...KEPT_BACK]));
        expect(await instructionsFor(channel)).toContain('ask_agent');
        // Showing a picture is the same whichever provider the chat runs on.
        expect(names).toContain('show_pictures');
        expect(await instructionsFor(channel)).toContain('show_pictures');
      }
      const child = getChannelToken('sub-child', 'codex');
      const names = await h.listDynamicChatToolNames(child);
      for (const name of [...AGENT_TOOL_NAMES, ...KEPT_BACK]) expect(names).not.toContain(name);
      expect(names).toContain('searchProjects');
      expect(await instructionsFor(child)).not.toContain('ask_agent');
    });

    it('are refused to a sub-agent that calls them all the same', async () => {
      vi.spyOn(lookup, 'isSubAgent').mockReturnValue(true);
      run('sub-child', 'codex');
      const child = getChannelToken('sub-child', 'codex');
      for (const name of [...AGENT_TOOL_NAMES, ...KEPT_BACK]) {
        const result = await h.callToolOverHttp(name, { task: 'Hi' }, child);
        expect(result.isError).toBe(true);
        expect(result.content[0]?.text).toContain(`A sub-agent cannot use ${name}`);
      }
    });

    it("are judged on the chat's own turn: its mode, and whether it plans now", async () => {
      vi.spyOn(lookup, 'isSubAgent').mockReturnValue(false);
      const token = getChannelToken('sub-plan', 'claude');
      const askNow = async () =>
        (await h.callToolOverHttp('ask_agent', { task: 'Hi' }, token)).content[0]?.text;

      h.bindChannelExecution('sub-plan', run('sub-plan', 'claude', 'plan'));
      expect(await askNow()).toMatch(/Plan mode/);

      const planning = h.setCurrentExecutionChat(
        ...(['chat', 'sub-plan', '/project', 'agent', 'e-planning', undefined, true] as const),
        ...(['claude', false, false, undefined, undefined, null, () => true] as const),
      );
      h.bindChannelExecution('sub-plan', planning);
      expect(await askNow()).toMatch(/Plan mode/);
    });
  });
}

function registerDebugModeTests(h: ChannelHarness, run: Run): void {
  const codexChannel = (subChatId: string, mode?: ChatMode): string => {
    run(subChatId, 'codex', mode);
    return getChannelToken(subChatId, 'codex');
  };

  describe('debug mode tool visibility (edge cases H, J)', () => {
    afterEach(() => {
      h.clearCurrentExecutionChat();
    });

    it('debug mode gets the same tools as agent mode — no debug-specific tools (edge case H)', async () => {
      const debugTools = await h.listDynamicChatToolNames(codexChannel('sub-dbg', 'debug'), 'debug:nosignal');
      const agentTools = await h.listDynamicChatToolNames(codexChannel('sub-agt'), 'agent:nosignal');

      expect(debugTools.sort()).toEqual(agentTools.sort());
    });

    it('Claude Code execution in debug mode gets same tools as agent mode (edge case H)', async () => {
      const debugTools = await h.listDynamicChatToolNames(codexChannel('sub-dbg', 'debug'), 'debug:nosignal');
      const agentTools = await h.listDynamicChatToolNames(codexChannel('sub-agt'), 'agent:nosignal');

      expect(debugTools.sort()).toEqual(agentTools.sort());
    });

    it('BUG: no debug-specific MCP tools exist in any mode (edge case J)', async () => {
      const tools = await h.listDynamicChatToolNames(codexChannel('sub-dbg', 'debug'), 'debug:nosignal');

      // frink_read_debug_log and frink_clear_debug_log were planned (Phase 1d)
      // but never implemented. The debug system prompt tells the agent about log
      // reading/clearing, but no MCP tools back those capabilities.
      expect(tools).not.toContain('frink_read_debug_log');
      expect(tools).not.toContain('frink_clear_debug_log');
    });
  });
}

export function registerDynamicChatChannelTests(h: ChannelHarness): void {
  /** A run of `runtime` for the sub-chat. Codex binds its channel here; Claude binds at attach. */
  const run = (subChatId: string, runtime: ChannelRuntime, mode: ChatMode = 'agent', on = true) =>
    h.setCurrentExecutionChat(
      'chat',
      subChatId,
      '/project',
      mode,
      undefined,
      undefined,
      on,
      runtime,
    );
  const signalOver = (subChatId: string, runtime: ChannelRuntime, summary = 'Done.') =>
    h.callToolOverHttp('frink_task_signal', signal(summary), getChannelToken(subChatId, runtime));

  describe('dynamic-chat channels (a process reused across turns)', () => {
    afterEach(() => {
      h.clearCurrentExecutionChat();
      vi.clearAllMocks();
    });

    it('resolves to the CURRENT run after the arming turn tore its context down', async () => {
      // A reused process bakes its MCP URL in at spawn, so a per-run id there is dead from turn 2.
      const turnOne = run('sub-signal', 'codex');
      h.clearCurrentExecutionChat(turnOne);
      const turnTwo = run('sub-signal', 'codex');

      const result = await signalOver('sub-signal', 'codex');

      expect(result.isError).toBe(false);
      expect(h.getLatestTaskSignal(turnTwo)).toEqual(expect.objectContaining({ state: 'done' }));
    });

    it('resolves only its own sub-chat, never a concurrent one', async () => {
      const runA = run('sub-a', 'codex');
      const runB = run('sub-b', 'codex');

      await signalOver('sub-b', 'codex');

      expect(h.getLatestTaskSignal(runB)).toEqual(expect.objectContaining({ state: 'done' }));
      expect(h.getLatestTaskSignal(runA)).toBeUndefined();
    });

    it('resolves nothing between turns: a torn-down run, or a Claude run not yet attached', async () => {
      h.clearCurrentExecutionChat(run('sub-codex', 'codex'));
      const ended = run('sub-claude', 'claude');
      h.bindChannelExecution('sub-claude', ended);
      h.clearCurrentExecutionChat(ended);
      const next = run('sub-claude', 'claude');

      const results = [
        await signalOver('sub-codex', 'codex'),
        await signalOver('sub-claude', 'claude'),
      ];

      for (const result of results) expect(result.content[0]?.text).toContain(NO_CONTEXT);
      expect(h.getLatestTaskSignal(next)).toBeUndefined();
    });

    it("keeps a held burst's signal on the hold's run until the adopting turn binds its own", async () => {
      const held = run('sub-hold', 'claude');
      h.bindChannelExecution('sub-hold', held);
      const adopting = run('sub-hold', 'claude');

      await signalOver('sub-hold', 'claude', 'From the burst.');
      h.bindChannelExecution('sub-hold', adopting);
      await signalOver('sub-hold', 'claude', 'From the adopted turn.');

      expect(h.getLatestTaskSignal(held)?.summary).toBe('From the burst.');
      expect(h.getLatestTaskSignal(adopting)?.summary).toBe('From the adopted turn.');
    });

    it('resolves nothing once an abort has invalidated the token', async () => {
      h.bindChannelExecution('sub-abort', run('sub-abort', 'claude'));
      const token = getChannelToken('sub-abort', 'claude');
      invalidateChannelToken('sub-abort', 'claude');

      const result = await h.callToolOverHttp('frink_task_signal', signal('Late.'), token);

      expect(result.content[0]?.text).toContain(NO_CONTEXT);
    });

    it("resolves nothing for an older CLI's token once a successor CLI's run is bound", async () => {
      // The older CLI can outlive its session (a Stop on a held chat, an orphaned drain).
      const older = getChannelToken('sub-next', 'claude');
      setChannelToken('sub-next', 'claude', 'successor-cli');
      const next = run('sub-next', 'claude');
      h.bindChannelExecution('sub-next', next);

      const result = await h.callToolOverHttp('frink_task_signal', signal('Stale.'), older);

      expect(result.content[0]?.text).toContain(NO_CONTEXT);
      expect(h.getLatestTaskSignal(next)).toBeUndefined();
    });

    it("never resolves one runtime's token onto the other runtime's run of the sub-chat", async () => {
      const claudeRun = run('sub-switch', 'claude');
      h.bindChannelExecution('sub-switch', claudeRun);
      const codexMiss = await signalOver('sub-switch', 'codex');
      const codexRun = run('sub-switch', 'codex');
      const claudeMiss = await signalOver('sub-switch', 'claude');

      expect(codexMiss.content[0]?.text).toContain(NO_CONTEXT);
      expect(claudeMiss.content[0]?.text).toContain(NO_CONTEXT);
      expect(h.getLatestTaskSignal(claudeRun)).toBeUndefined();
      expect(h.getLatestTaskSignal(codexRun)).toBeUndefined();
    });

    it('resolves nothing for a channel that was never minted', async () => {
      run('sub-signal', 'codex');

      const result = await h.callToolOverHttp('frink_task_signal', signal('Done.'), 'not-a-token');

      expect(result.content[0]?.text).toContain(NO_CONTEXT);
    });

    it('still reports a disarmed signal as disarmed, not as a missing context', async () => {
      run('sub-signal', 'codex', 'agent', false);

      const result = await signalOver('sub-signal', 'codex');

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).not.toContain(NO_CONTEXT);
    });

    it('lets a Claude flow write through without a second prompt: its SDK callbacks asked', async () => {
      h.bindChannelExecution('sub-flow', run('sub-flow', 'claude'));
      const args = { name: 'flow', operations: [] };

      const result = await h.callToolOverHttp(
        'frink_flows_patch',
        args,
        getChannelToken('sub-flow', 'claude'),
      );

      expect(result.isError).toBe(false);
      expect(h.state.validateToolPermission).not.toHaveBeenCalled();
      expect(h.state.handleFlowsToolCall).toHaveBeenCalledOnce();
    });

    it("lists an unbound channel's tools from its URL toolset, the same in every mode", async () => {
      const token = getChannelToken('sub-unbound', 'claude');

      const unsignalled = await h.listDynamicChatToolNames(token, 'nosignal');
      const signalled = await h.listDynamicChatToolNames(token, 'signal');

      expect(unsignalled).not.toContain('frink_task_signal');
      expect(signalled).toContain('frink_task_signal');
      // Plan mode refuses flow tools per call, so they are listed either way.
      expect(unsignalled).toContain('frink_flows_patch');
      expect(signalled).toContain('frink_flows_patch');
    });

    it.each([true, false])(
      'keeps the Codex URL: its stable channel plus its toolset (signal %s)',
      async (on) => {
        const baseUrl = await h.getOrStartDynamicChatMcpUrl();
        const params = { baseUrl, subChatId: 'sub-codex', projectPath: '/repo' };
        const url = buildCodexDynamicChatMcpUrl({ ...params, hasSignalTask: on });
        const channel = getChannelToken('sub-codex', 'codex');

        expect(url).toBe(`${baseUrl}/?channel=${channel}&toolset=${on ? 'signal' : 'nosignal'}`);
      },
    );
  });

  registerSubAgentToolTests(h, run);
  registerDebugModeTests(h, run);
}
