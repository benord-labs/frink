import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../db';
import { botRouter } from '../../trpc/routers/bot';
import { BROWSER_TOOL_DEFINITIONS } from '../../mcp/browser-tools/schemas';
import { startBot, stopBot } from '..';
import { TestHost } from '../test-host';
import { homeInstructions } from './prompt';
import { homePrompt, setHomeTools, shownAbove } from './registry';

const caller = botRouter.createCaller({ getWindow: () => null });
const MINUTE_MS = 60_000;

let host: TestHost;
let chat: string;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  await startBot();
  chat = (await caller.home()).subChatId;
});

afterEach(async () => {
  await stopBot();
  setHomeTools(null);
  vi.restoreAllMocks();
});

/** The owner says it, and she saves it. */
async function remembers(text: string): Promise<void> {
  await host.say(text);
  expect((await host.use('remember', { text })).isError).toBeFalsy();
}
async function forgets(text: string): Promise<void> {
  await host.say(`forget this: ${text}`);
  await host.use('forget', { text });
  await host.say(`Forget "${text}"?`, 'assistant');
  await host.say('yes');
  await host.use('forget', { text });
}
const setRules = async (memory: string) =>
  caller.setMemory({ memory, shown: (await caller.home()).instructions });
const above = (): string => shownAbove(chat, false)?.note ?? '';

describe('a standing instruction that changes while the chat is in the cache', () => {
  it('leaves the start of the chat as it was, and goes with each message until the start has it', async () => {
    await setRules('Keep prices round.\nNever use smileys.');
    const start = homePrompt(chat);
    expect(above()).toBe('');

    await forgets('Never use smileys.');
    await remembers('Say hello first.');
    host.now += 50 * MINUTE_MS;
    expect(homePrompt(chat)).toBe(start);
    for (const note of [above(), above()]) {
      expect(note).toMatch(
        /New standing[^\n]*\nSay hello first\.\nNo longer[^\n]*\nNever use smileys\./,
      );
      expect(note).not.toMatch('Keep prices round.');
    }

    host.now += 50 * MINUTE_MS;
    expect(homePrompt(chat)).toBe(start);
    host.now += 61 * MINUTE_MS;
    expect(homePrompt(chat)).toMatch('Keep prices round.\nSay hello first.');
    expect(above()).toBe('');
  });

  it('is no change once it is taken back', async () => {
    await setRules('Keep prices round.');
    const start = homePrompt(chat);
    await forgets('Keep prices round.');
    expect(above()).toMatch('Keep prices round.');
    await remembers('Keep prices round.');
    expect(homePrompt(chat)).toBe(start);
    expect(above()).toBe('');
  });

  it('goes into the start at once when it is long', async () => {
    homePrompt(chat);
    const lines = Array.from({ length: 12 }, (_, i) => `Rule ${i} ${'word '.repeat(28)}end`);
    const long = lines.join('\n');
    for (const line of lines) await remembers(line);
    expect(above()).toBe('');
    expect(homePrompt(chat)).toMatch(long);
  });

  it("goes into the start at once when the owner wrote it in Customize, for a finished helper's turn", async () => {
    homePrompt(chat);
    await setRules('Never send without showing me.');
    expect(homePrompt(chat)).toMatch('Never send without showing me.');
    expect(above()).toBe('');
  });

  it('is the same for the name', async () => {
    const start = homePrompt(chat);
    await caller.setProfile({ name: 'Bo' });
    expect(homePrompt(chat)).toBe(start);
    expect(above()).toMatch('Your name is now Bo.');
  });
});

it('is told of a page picture with options that the tool has', () => {
  const told = homeInstructions('Pip', '');
  const picture = BROWSER_TOOL_DEFINITIONS.find(({ name }) =>
    told.includes(`${name} with includeImage false, of the photo alone when it has a ref`),
  );
  expect(picture?.inputSchema).toMatchObject({
    properties: { includeImage: { type: 'boolean' }, ref: {} },
  });
});
