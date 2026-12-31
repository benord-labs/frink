// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  activeOverlayAtom,
  agentsSettingsDialogActiveTabAtom,
  settingsPluginAtom,
} from '@/lib/atoms';
import { chatPanelsAtomFamily } from '@/lib/atoms/side-panel-dock';
import { botHomeAtom, botMoodAtom, botPageAtom, noteBotHomeAtom } from '@/lib/bot/bot-chat';
import { appStore } from '@/lib/jotai-store';
import { BOT_HOME, BOT_ITEM } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { BotConnection, BotCustomize, BotHome } from '../../../../../shared/types/bot';
import { BotSide } from '.';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => null;

const NOTHING_CONNECTED: BotCustomize = {
  signedInSites: null,
  connections: [],
  more: [],
  phonePaired: false,
  voiceReady: false,
};
const APP: BotConnection = {
  id: 'stockroom',
  kind: 'app',
  name: 'Stockroom',
  icon: null,
  connected: true,
};
const asked = vi.fn();
const kept = vi.fn();

function renderSide(home: Partial<BotHome> = {}, connections: BotConnection[] = []) {
  const now = { ...BOT_HOME, ...home };
  appStore.set(noteBotHomeAtom, now);
  renderWithTrpc(
    <Provider store={appStore}>
      <BotSide chatId="bot-chat" profile={now.profile} isPaneActive isMobile />
    </Provider>,
    async ({ path, input }) => {
      if (path === 'bot.homeLive') return now;
      if (path === 'bot.customize') return { ...NOTHING_CONNECTED, connections };
      if (path === 'bot.files' || path === 'bot.pages') return [];
      if (path === 'bot.setMemory') return kept(input);
      if (path === 'voice.localState') return { kind: 'missing', size: 1 };
      asked(path, input);
      return null;
    },
  );
  act(() => appStore.set(chatPanelsAtomFamily('bot-chat'), { open: true }));
}

async function openRow(name: string | RegExp) {
  const tab = screen.getByRole('tab', { name: 'Customize' });
  fireEvent.mouseDown(tab);
  fireEvent.click(tab);
  fireEvent.click(await screen.findByRole('button', { name }));
}

beforeEach(() => {
  asked.mockClear();
  appStore.set(botPageAtom, null);
  appStore.set(settingsPluginAtom, null);
  appStore.set(activeOverlayAtom, null);
  appStore.set(agentsSettingsDialogActiveTabAtom, 'preferences');
});
afterEach(cleanup);

it('sets up its voice and the phone in the pane, each with one button', async () => {
  renderSide();
  await openRow(/^Voice/);
  fireEvent.click(await screen.findByRole('button', { name: 'Yes' }));
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('voice.downloadLocal', undefined));
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  fireEvent.click(await screen.findByRole('button', { name: /^Phone/ }));
  expect(asked).not.toHaveBeenCalledWith('mobile.enable', undefined);
  fireEvent.click(screen.getByRole('button', { name: 'Show the code' }));
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('mobile.pair', undefined));
  expect(appStore.get(activeOverlayAtom)).toBeNull();
});

it('opens the page of what is to be connected, and takes the keyboard back to its row', async () => {
  renderSide({}, [{ ...APP, id: 'notion', kind: 'connector', name: 'Notion', connected: false }]);
  await openRow(/^Notion/);
  expect(appStore.get(activeOverlayAtom)).toBe('settings');
  expect(appStore.get(settingsPluginAtom)).toBe('notion');
  act(() => appStore.set(activeOverlayAtom, null));
  expect(screen.getByRole('button', { name: /^Notion/ })).toHaveFocus();
});

it('saves when it answers people as they set it, and keeps their hours while those are off', async () => {
  renderSide();
  await openRow('Replies');
  const box = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
  const type = (name: string, value: string): void => {
    fireEvent.change(box(name), { target: { value } });
    fireEvent.blur(box(name));
  };
  const lastSaved = () => asked.mock.lastCall;
  type('Shortest wait', '300');
  await vi.waitFor(() =>
    expect(lastSaved()).toEqual([
      'bot.setReplyTimes',
      { wait: { from: 120, to: 300 }, quiet: { from: '00:00', to: '09:00' } },
    ]),
  );
  expect([box('Shortest wait').value, box('Longest wait').value]).toEqual(['120', '300']);
  type('Quiet until', 'soon');
  expect(box('Quiet until').value).toBe('09:00');
  type('Quiet until', '1030');
  await vi.waitFor(() =>
    expect(lastSaved()?.[1]).toMatchObject({ quiet: { from: '00:00', to: '10:30' } }),
  );
  fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
  await vi.waitFor(() => expect(lastSaved()?.[1]).toMatchObject({ quiet: null }));
  expect(screen.queryByRole('textbox', { name: 'Quiet from' })).toBeNull();
  fireEvent.click(screen.getByRole('switch', { name: 'Quiet hours' }));
  await vi.waitFor(() => expect(lastSaved()?.[1]).toMatchObject({ quiet: { to: '10:30' } }));
});

it('keeps a sentence the bot adds while the instructions are open', async () => {
  kept.mockImplementation(({ memory }: { memory: string }) => `${memory}\nBlue is best`);
  renderSide({ instructions: 'Be kind' });
  await openRow('Instructions');
  const box = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Instructions' });
  expect(box().value).toBe('Be kind');
  fireEvent.change(box(), { target: { value: 'Be kind\nBe quick' } });
  await vi.waitFor(() =>
    expect(kept).toHaveBeenCalledWith({ memory: 'Be kind\nBe quick', shown: 'Be kind' }),
  );
  await vi.waitFor(() => expect(box().value).toBe('Be kind\nBe quick\nBlue is best'));
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, instructions: 'Said in the chat' }));
  expect(box().value).toBe('Said in the chat');
});

it('takes back an edit of its memory that is not kept, and forgets for real', async () => {
  const fact = { id: 'a', text: 'Sells phones' };
  asked.mockImplementation((path: string) => {
    if (path === 'bot.setFact') throw new Error('I don’t keep passwords.');
  });
  renderSide({ facts: [fact] });
  await openRow('Memory');
  const box = await screen.findByRole('textbox', { name: 'Sells phones' });
  fireEvent.change(box, { target: { value: 'My password is hunter2' } });
  fireEvent.blur(box);
  await vi.waitFor(() =>
    expect(asked).toHaveBeenCalledWith('bot.setFact', { id: 'a', text: 'My password is hunter2' }),
  );
  expect(await screen.findByRole('textbox', { name: 'Sells phones' })).toHaveValue('Sells phones');
  asked.mockReset();
  fireEvent.click(screen.getByRole('button', { name: 'Forget: Sells phones' }));
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('bot.restoreFact', { id: 'a' }));
  expect(asked).toHaveBeenCalledWith('bot.forgetFact', { id: 'a' });
});

it("opens the bot's browser and a connected app", async () => {
  renderSide({}, [APP]);
  await openRow(/^Stockroom/);
  expect(appStore.get(activeOverlayAtom)).toBe('app');
  await openRow(/^Browser(?! history)/);
  expect(appStore.get(botPageAtom)).toEqual({ chatId: 'bot-chat', itemId: null });
});

it('has every row that works when nothing is connected', async () => {
  renderSide();
  await openRow('Character');
  expect(screen.getByRole('heading', { name: 'Character' })).toBeVisible();
});

it('sends a waiting job on its way from the page it waits on', async () => {
  const item = { ...BOT_ITEM, state: 'needs_you' as const, ask: 'sign_in' as const };
  appStore.set(botPageAtom, { chatId: 'job-chat', itemId: item.id });
  renderSide({ items: [item] });
  fireEvent.click(screen.getByRole('button', { name: 'I’m done' }));
  await vi.waitFor(() =>
    expect(asked).toHaveBeenCalledWith('bot.answer', { id: 'job-1', text: 'I’m done' }),
  );
  expect(appStore.get(botPageAtom)).toBeNull();
});

it('smiles for a moment when its work is over', () => {
  renderSide({ status: 'working' });
  expect(appStore.get(botMoodAtom)).toBe('working');
  act(() => appStore.set(noteBotHomeAtom, BOT_HOME));
  expect(appStore.get(botMoodAtom)).toBe('done');
});

it.each(['cancelled', 'failed'] as const)('does not smile over work that %s', (state) => {
  renderSide({ status: 'working', items: [{ ...BOT_ITEM, state: 'running' }] });
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, items: [{ ...BOT_ITEM, state }] }));
  expect(appStore.get(botMoodAtom)).toBe('idle');
});

it('wakes the bot with a poke, and tells main once its news is seen', async () => {
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  renderSide({ status: 'asleep', unread: true });
  fireEvent.click(screen.getAllByRole('button', { name: /Pip/ })[0]);
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('bot.setPaused', { paused: false }));
  expect(asked).toHaveBeenCalledWith('bot.seen', undefined);
  expect(appStore.get(botHomeAtom)?.status).toBe('asleep');
});
