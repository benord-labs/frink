import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BROWSER_TOOL_DEPS } from '../../mcp/browser-tools/runtime';
import { startBot, stopBot } from '..';
import { readBotHome } from '../home';
import { requestJob } from '../requests';
import { BOT_TIMING } from '../runner';
import { resetBotScopesForTests } from '../scope';
import { getJob, ownKey } from '../store';
import { type AgentTurn, finishes, SHOP, TestHost } from '../test-host';
import { forgetSiteTurns, SITE_TIMING, siteFreeAt, waitForSite } from '.';

const DEFAULTS = { ...SITE_TIMING };
const JOB_TIMING = { ...BOT_TIMING };
let host: TestHost;
/** The bot's own chat with its owner, which is writing a reply. */
let chat: string;

beforeEach(async () => {
  host = new TestHost();
  Object.assign(BOT_TIMING, { pollMs: 1 });
  Object.assign(SITE_TIMING, { waitMs: 5, pollMs: 1, queueMs: 5 });
  await startBot();
  host.addApp('auto');
  chat = (await readBotHome()).subChatId;
  host.turns.set(chat, new AbortController());
});

afterEach(async () => {
  await stopBot();
  forgetSiteTurns();
  resetBotScopesForTests();
  Object.assign(SITE_TIMING, DEFAULTS);
  Object.assign(BOT_TIMING, JOB_TIMING);
});

const answerSellers = () =>
  requestJob('stockroom', {
    key: 'answer-1',
    title: 'Answer the sellers',
    instructions: 'Answer them.',
    tools: [],
    sites: [SHOP],
    files: [],
  });
const stateOf = (id: string) => getJob(host.db, id)?.state;
/** What a job's browser tools hear when it opens a page there. */
const opens = ({ chatId, subChatId }: AgentTurn) =>
  DEFAULT_BROWSER_TOOL_DEPS.gate(
    { executionId: 'x', chatId, subChatId, mode: 'agent' },
    'site',
    SHOP,
  );

describe("the bot's chat and its jobs on one site", () => {
  it('leaves a job in the queue until the reply that uses its site is over', async () => {
    await waitForSite(chat, 'https://www.shop.example');
    const { id } = await answerSellers();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(stateOf(id)).toBe('queued');
    expect(host.sent).toHaveLength(0);
    host.turns.delete(chat);
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
  });

  it('keeps a look in the queue for nobody, as it only reads', async () => {
    await waitForSite(chat, SHOP);
    const job = { sites: [SHOP], sourceKind: 'routine' as const };
    expect(siteFreeAt({ ...job, key: ownKey({ look: 1 }, 5) })).toBeNull();
    expect(siteFreeAt({ ...job, key: '5' })).toBeGreaterThan(host.now);
  });

  it('makes the chat wait for a job that is there already, then lets it on', async () => {
    const { promise: ended, resolve: end } = Promise.withResolvers<void>();
    host.agent = async (turn) => {
      expect(await opens(turn)).toMatchObject({ allowed: true });
      await ended;
      return finishes(turn);
    };
    const { id } = await answerSellers();
    await vi.waitFor(() => expect(host.sent).toHaveLength(1));
    expect(await waitForSite(chat, SHOP)).toMatch(/^Your job “Answer the sellers” is at work on/);
    SITE_TIMING.waitMs = 5_000;
    const turn = waitForSite(chat, SHOP);
    end();
    expect(await turn).toBeNull();
    expect(host.turns.has(host.sent[0].subChatId)).toBe(false);
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
  });

  it('tells a job that started in the same moment to wait for the chat', async () => {
    host.agent = async (turn) => {
      await waitForSite(chat, SHOP);
      expect(await opens(turn)).toMatchObject({
        allowed: false,
        message: expect.stringMatching(/^Your chat with the owner is at work on shop\.example/),
      });
      return finishes(turn);
    };
    const { id } = await answerSellers();
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
  });

  it('holds up nobody once it left the site alone for a while', async () => {
    await waitForSite(chat, SHOP);
    host.now += DEFAULTS.idleMs + 1;
    const { id } = await answerSellers();
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
  });

  it('is no matter for another site, or for a chat that is not the bot’s', async () => {
    await waitForSite(chat, 'https://other.example');
    const { id } = await answerSellers();
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'));
    expect(await waitForSite('a chat of the owner', 'https://other.example')).toBeNull();
  });
});
