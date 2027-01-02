// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_PROFILE } from '../../../../shared/types/bot';
import { MarkdownLink } from '../../../components/MarkdownLink';
import { splitViewAtom } from '../../atoms';
import { chatPanelsAtomFamily } from '../../atoms/side-panel-dock';
import { botChatAtom, botPageAtom } from '../../bot/bot-chat';
import { appStore } from '../../jotai-store';
import * as chatBrowser from './open-in-chat-browser';
import { LinkChatContext } from './use-open-link';

const SITE = 'https://example.com/a';
const openExternal = vi.fn();
const openPage = vi.fn();

function linkIn(chatId: string | null, href = SITE): HTMLElement {
  render(
    <LinkChatContext.Provider value={chatId}>
      <MarkdownLink href={href}>words</MarkdownLink>
    </LinkChatContext.Provider>,
  );
  return screen.getByText('words');
}

beforeEach(() => vi.stubGlobal('desktopApi', { openExternal }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  openExternal.mockClear();
  openPage.mockClear();
  appStore.set(botChatAtom, null);
  appStore.set(botPageAtom, null);
});

describe('a link in a chat', () => {
  it('opens a website in the chat’s own browser', async () => {
    const inside = vi.spyOn(chatBrowser, 'openInChatBrowser').mockResolvedValue();
    expect(fireEvent.click(linkIn('chat-1'))).toBe(false);
    await vi.waitFor(() => expect(inside).toHaveBeenCalledWith('chat-1', SITE));
    expect(openExternal).not.toHaveBeenCalled();
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])('opens it outside with %o held', (held) => {
    fireEvent.click(linkIn('chat-1'), held);
    expect(openExternal).toHaveBeenCalledWith(SITE);
  });

  it.each([
    ['mail', 'chat-1', 'mailto:a@b.co'],
    ['a site where there is no chat', null, SITE],
  ])('opens %s outside', (_what, chatId, href) => {
    fireEvent.click(linkIn(chatId, href));
    expect(openExternal).toHaveBeenCalledWith(href);
  });

  it('opens it outside in a narrow window, which shows no browser beside a chat', () => {
    vi.stubGlobal('innerWidth', 500);
    fireEvent.click(linkIn('chat-1'));
    expect(openExternal).toHaveBeenCalledWith(SITE);
  });

  it('still opens it inside in the bot’s chat there, where the browser fills the window', async () => {
    vi.stubGlobal('innerWidth', 500);
    appStore.set(botChatAtom, { chatId: 'bot-1', profile: BOT_PROFILE });
    const inside = vi.spyOn(chatBrowser, 'openInChatBrowser').mockResolvedValue();
    const link = linkIn('bot-1');
    fireEvent.click(link);
    await vi.waitFor(() => expect(inside).toHaveBeenCalledWith('bot-1', SITE));
  });

  it('never opens an address the app does not allow', () => {
    fireEvent.click(linkIn('chat-1', 'file:///etc/hosts'));
    expect(openExternal).not.toHaveBeenCalled();
  });
});

describe('openInChatBrowser', () => {
  beforeEach(async () => {
    // The bridge to main, which the module asks for as it loads.
    vi.stubGlobal('electronTRPC', { sendMessage: vi.fn(), onMessage: vi.fn() });
    const actions = await import('../browser-actions');
    const real = actions.createBrowserActions('any');
    vi.spyOn(actions, 'createBrowserActions').mockReturnValue({ ...real, openPage });
  });

  it('shows the Browser tab beside an ordinary chat', async () => {
    await chatBrowser.openInChatBrowser('chat-1', SITE);
    expect(appStore.get(chatPanelsAtomFamily('chat-1'))).toMatchObject({
      open: true,
      tab: 'browser',
    });
    expect(appStore.get(botPageAtom)).toBeNull();
    expect(openPage).toHaveBeenCalledWith(SITE);
  });

  it('brings the chat into view when the view is split over others', async () => {
    const chatIds = ['one', 'two'];
    appStore.set(splitViewAtom, { ...appStore.get(splitViewAtom), chatIds, activePaneIndex: 1 });
    chatBrowser.showChatBrowser('chat-1');
    expect(appStore.get(splitViewAtom)).toMatchObject({ chatIds: ['one', 'chat-1'] });
    chatBrowser.showChatBrowser('one');
    expect(appStore.get(splitViewAtom)).toMatchObject({
      chatIds: ['one', 'chat-1'],
      activePaneIndex: 0,
    });
    appStore.set(splitViewAtom, { ...appStore.get(splitViewAtom), chatIds: [] });
  });

  it('shows the page in place of the side pane in the bot’s chat', async () => {
    appStore.set(botChatAtom, { chatId: 'bot-1', profile: BOT_PROFILE });
    await chatBrowser.openInChatBrowser('bot-1', SITE);
    expect(appStore.get(botPageAtom)).toEqual({ chatId: 'bot-1', itemId: null });
    expect(openPage).toHaveBeenCalledWith(SITE);
  });
});
