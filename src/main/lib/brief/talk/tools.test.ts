import { expect, it, vi } from 'vitest';
import * as claudeEnv from '../../claude/env';
import { createActs, createHeld } from './acts';
import { createTalkChats } from './chats';
import { claudeForTalk } from './live/claude';
import { fakeChats } from './test-utils';
import { createToolServer, type ToolDeps } from './tools';

type Define = Parameters<typeof createToolServer>[0]['tool'];
type Run = (input: { chat?: number; words?: string; text?: string }) => Promise<string>;

/** The tools as Claude calls them, without a Claude. */
async function setup() {
  const { sources, hands } = fakeChats();
  const chats = createTalkChats(sources);
  await chats.refresh();
  const nothing = () => undefined;
  const open = vi.fn();
  const acts = createActs({
    chats,
    hands,
    held: createHeld(hands),
    open,
    changed: nothing,
    asked: nothing,
    notSent: nothing,
    mayLeave: () => true,
  });
  const guard = vi.fn<ToolDeps['guard']>(async (run) => run());
  const using = vi.fn();
  const tools = new Map<string, Run>();
  const define: Define = (name, description, inputSchema, handler) => {
    tools.set(name, async (input) => {
      // SAFETY: each test passes the input its tool asks for.
      const { content } = await handler(input as never, {});
      const [first] = content;
      return first.type === 'text' ? first.text : '';
    });
    return { name, description, inputSchema, handler };
  };
  // SAFETY: the tools are called above, never through a running server.
  const instance = {} as never;
  createToolServer(
    { tool: define, createSdkMcpServer: ({ name }) => ({ type: 'sdk', name, instance }) },
    { chats, acts, guard, using },
  );
  const use = (name: string, input: Parameters<Run>[0] = {}) => tools.get(name)?.(input);
  return { acts, guard, using, hands, open, use };
}

it('says what it is busy with, in the words the panel shows', async () => {
  const { use, using } = await setup();
  await use('read_chat', { chat: 1 });
  await use('find_chats', { words: 'login' });
  await use('open_chat', { chat: 2 });
  expect(using.mock.calls).toEqual([
    ['Reading Payments API', false],
    ['Looking for it', false],
    [null, true],
  ]);
});

it('does nothing at all once the guard says the person has moved on', async () => {
  const { use, guard, using, open } = await setup();
  guard.mockResolvedValue('Not done.');
  expect(await use('open_chat', { chat: 1 })).toBe('Not done.');
  expect(open).not.toHaveBeenCalled();
  expect(using).not.toHaveBeenCalled();
});

it('takes back what is held, and says when nothing is', async () => {
  const { use, acts } = await setup();
  acts.heard('Tell payments Postgres.');
  await use('send_to_chat', { chat: 1, text: 'Postgres' });
  expect(await use('take_back')).toBe('Taken back: 1.');
  expect(await use('take_back')).toMatch(/^Nothing was taken back/);
  expect(await use('take_back', { chat: 99 })).toMatch(/no chat with that number/);
});

it('gives Claude no tool but Frink’s own, and none of the person’s settings', async () => {
  vi.spyOn(claudeEnv, 'getBundledClaudeBinaryPath').mockReturnValue('/claude');
  const options = claudeForTalk({
    token: null,
    label: null,
    isApiKey: false,
    type: 'claude-code',
    passthrough: true,
  });
  expect(options).toMatchObject({ tools: [], settingSources: [], persistSession: false });
  const allowed = await Promise.all(
    ['mcp__frink__read_chat', 'Bash', 'mcp__other__read_chat'].map((name) =>
      options.canUseTool(name, {}),
    ),
  );
  expect(allowed.map((result) => result.behavior)).toEqual(['allow', 'deny', 'deny']);
});
