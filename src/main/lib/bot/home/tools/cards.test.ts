import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Written } from '../../../../../shared/lib/browser/written';
import * as database from '../../../db';
import { resetDocsLoader, setDocsLoader } from '../../../permissions/v2/check';
import { resolveScopes } from '../../../permissions/v2/scope-resolver';
import { listPendingPermissionRequests as cards } from '../../../socket/streaming/pending-permission';
import { drainPendingPermissions } from '../../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../../sub-agents/host';
import { botRouter } from '../../../trpc/routers/bot';
import { startBot, stopBot } from '../..';
import { askToSend, forgetSends, SEND_TIMING } from '../../sends';
import { saveAsksToSend } from '../../sends/setting';
import { TestHost } from '../../test-host';
import { homeTools } from '../registry';

// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/nowhere', getAppPath: () => '/nowhere' },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}));

const TIMING = { ...SEND_TIMING };
const HOST = { ...subAgentHost };
const LETTER: Written = {
  url: 'https://shop.example/inbox/ana',
  title: 'Messages',
  button: 'Send',
  fields: [],
  messages: [{ name: 'Message', value: 'Is Friday fine?' }],
};
let host: TestHost;
let home: { chatId: string; subChatId: string };

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  setDocsLoader((request) => resolveScopes(host.db, request));
  Object.assign(SEND_TIMING, { waitMs: 5, wakeMs: 1 });
  subAgentHost.isMidWork = async () => false;
  saveAsksToSend(host.db, true);
  await startBot();
  home = await botRouter.createCaller({ getWindow: () => null }).home();
  await askToSend({ ...home, projectPath: '/work' }, LETTER);
});
afterEach(async () => {
  drainPendingPermissions();
  await stopBot();
  forgetSends();
  resetDocsLoader();
  Object.assign(SEND_TIMING, TIMING);
  Object.assign(subAgentHost, HOST);
  vi.restoreAllMocks();
});

const note = (): string => homeTools(home.subChatId)?.shownAbove(false, false)?.note ?? '';
const idIn = (text: string): string => /"id":"([^"]+)"/.exec(text)?.[1] ?? '';
const answer = async (reply: string) => {
  const name = 'answer';
  const call = { name, arguments: { id: idIn(note()), reply } };
  return homeTools(home.subChatId)?.call(call);
};

it('tells the bot of a card with every message, until it is gone', async () => {
  expect(note()).toContain('Is Friday fine?');
  homeTools(home.subChatId)?.shownAbove(false, false)?.given();
  expect(note()).toContain('each on a card in front of them');
  expect(await answer('no')).toMatchObject({
    content: [{ text: expect.stringContaining('nothing was sent') }],
  });
  await vi.waitFor(() => expect(cards()).toHaveLength(0));
  expect(note()).not.toContain('Is Friday fine?');
});

it.each(['yes', 'always', 'send it'])('takes no "%s" for a card from the bot', async (reply) => {
  expect(await answer(reply)).toMatchObject({
    isError: true,
    content: [{ text: expect.stringContaining('Only the button on the card is a yes') }],
  });
  expect(cards()).toHaveLength(1);
});
