import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as database from '../../db';
import { batchStageRuns, batchStages } from '../../db/schema';
import * as asking from '../../socket/streaming/pending-permission/validate-tool-permission';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { setHomeTools } from '../home/registry';
import type { BotChat } from '../store';
import { TestHost } from '../test-host';
import { forgetSends } from '.';
import { saveOpenSend } from './open';

const caller = botRouter.createCaller({ getWindow: () => null });

let host: TestHost;
let bot: BotChat;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  await startBot();
  const { chatId, subChatId } = await caller.home();
  bot = { chatId, subChatId };
});

afterEach(async () => {
  await stopBot();
  forgetSends();
  setHomeTools(null);
  vi.restoreAllMocks();
});

it('shows the cards nobody answered again as Frink starts', async () => {
  await stopBot();
  const written = {
    url: 'https://mail.example.com/inbox',
    title: 'Mail',
    button: 'Send',
    fields: [],
    messages: [{ name: 'Body', value: 'Friday?' }],
  };
  saveOpenSend(host.db, { sender: bot, written });
  const shown = vi.spyOn(asking, 'requestSend').mockReturnValue(new Promise(() => undefined));
  await startBot();
  await vi.waitFor(() => expect(shown).toHaveBeenCalledOnce());
  expect(shown.mock.calls[0].slice(0, 2)).toEqual([bot, written]);
});

it('marks a batch as the bot starts it with its own tool', async () => {
  const batchId = '7f1f3f5e-8a52-4c0e-9f0e-2f4a3f0f8a11';
  host.db.insert(batchStages).values({ id: 's1', batchId, stageNumber: 1 }).run();
  host.db.insert(batchStageRuns).values({ id: 'm1', stageId: 's1' }).run();
  const denied = { allowed: false, message: 'Not now.' } as const;
  vi.spyOn(asking, 'validateToolPermission').mockResolvedValue(denied);
  await host.use('frink_flows_start_batch', { flowId: 'flow', batchId });
  expect(host.db.select().from(batchStageRuns).get()?.triggerContext).toEqual({
    _config: { startedFrom: bot },
  });
});
