// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import superjson from 'superjson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserShortcutEvent, BrowserState } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';

type Press = (event: BrowserShortcutEvent) => void;
type Call = { id: number; type: string; path: string; input: unknown };
type Reply = {
  id?: number;
  result: { type: 'data'; data: ReturnType<typeof superjson.serialize> };
};

// Stands in for the main process, before the client that talks to it is loaded.
const main = vi.hoisted(() => {
  const calls: Call[] = [];
  const listeners: Array<(reply: Reply) => void> = [];
  const electronTRPC = {
    sendMessage: ({ operation }: { operation?: Call }) => void (operation && calls.push(operation)),
    onMessage: (listener: (reply: Reply) => void) => void listeners.push(listener),
  };
  Object.assign(globalThis, { electronTRPC });
  return { calls, listeners };
});

const { BrowserPanel } = await import('./index');

// A crashed page shows words instead of the native view, which has no place in a test.
const STATE: BrowserState = {
  chatId: 'c1',
  pages: [
    {
      pageId: 'p1',
      url: 'https://docs.test/',
      title: 'Docs',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: true,
      errorCount: 0,
      ownerSubChatId: null,
      controller: { kind: 'none' },
      caption: null,
    },
  ],
  activePageId: 'p1',
  emulation: {},
};

function answer(call: Call | undefined, value: BrowserState | null): void {
  const reply: Reply = {
    id: call?.id,
    result: { type: 'data', data: superjson.serialize(value) },
  };
  act(() => main.listeners.forEach((send) => send(reply)));
}

const showState = (state: BrowserState) =>
  answer(
    main.calls.find((call) => call.path === 'browser.state'),
    state,
  );

function showPanel(state: BrowserState) {
  render(
    <TooltipProvider>
      <textarea aria-label="Message" />
      <BrowserPanel chatId="c1" cwd={null} />
    </TooltipProvider>,
  );
  showState(state);
}

const mutations = () => main.calls.filter((call) => call.type === 'mutation');
const sent = () => mutations().map((call) => call.path);

describe('BrowserPanel', () => {
  beforeEach(() => void main.calls.splice(0));
  afterEach(cleanup);

  it('asks for the closed page back from its menu once the chat has one', () => {
    showPanel({ ...STATE, canReopen: true });
    const menu = screen.getByRole('button', { name: 'More browser options' });
    fireEvent.keyDown(menu, { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen closed page' }));
    expect(mutations()).toMatchObject([
      { path: 'browser.reopenPage', input: superjson.serialize({ chatId: 'c1' }) },
    ]);
  });

  describe('its keys, pressed in the page', () => {
    let pressInPage: Press = () => undefined;
    const press = (key: string) => {
      const code = key === 'Tab' ? key : `Key${key.toUpperCase()}`;
      const held = { alt: false, control: true, meta: false, shift: false, repeat: false };
      act(() => pressInPage({ chatId: 'c1', key, code, ...held }));
    };
    beforeEach(() => {
      const onShortcut = (callback: Press) => {
        pressInPage = callback;
        return () => undefined;
      };
      const browser = { setShortcuts: () => undefined, onShortcut };
      Object.assign(window, { desktopApi: { platform: 'linux', browser } });
    });
    afterEach(() => {
      cleanup();
      Object.assign(window, { desktopApi: undefined });
    });

    it('hand the keyboard to the page shown, after the last of two quick presses', async () => {
      showPanel(STATE);
      // Left from typing the address; a click in the page does not take it away here.
      screen.getByRole('combobox').focus();
      press('Tab');
      press('Tab');
      await waitFor(() => expect(sent()).toEqual(['browser.tabKey', 'browser.tabKey']));
      const [first, second] = mutations();
      answer(first, null);
      answer(second, null);
      await waitFor(() => expect(sent().slice(2)).toEqual(['browser.focusPage']));
    });

    it('leave the keyboard where the person clicked meanwhile', async () => {
      showPanel(STATE);
      press('Tab');
      screen.getByLabelText('Message').focus();
      await waitFor(() => expect(mutations()).toHaveLength(1));
      answer(mutations()[0], null);
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
      expect(sent()).toEqual(['browser.tabKey']);
    });

    it.each([
      { by: 'the person', calls: ['browser.closePage', 'browser.tabKey'] },
      { by: 'an agent', calls: ['browser.tabKey'] },
    ])('stay with the browser when $by closes the tab holding the focus', async ({ by, calls }) => {
      const splitChat = vi.fn();
      window.addEventListener('keydown', splitChat);
      const other = { ...STATE.pages[0], pageId: 'p2', title: 'News' };
      showPanel({ ...STATE, pages: [...STATE.pages, other] });
      const close = screen.getByRole('button', { name: 'Close Docs' });
      close.focus();
      if (by === 'the person') fireEvent.click(close);
      showState({ ...STATE, pages: [other], activePageId: 'p2', canReopen: true });
      expect(document.body).toHaveFocus();
      const reopen = { key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true };
      fireEvent.keyDown(document.body, reopen);
      await waitFor(() => expect(sent()).toEqual(calls));
      expect(splitChat).not.toHaveBeenCalled();

      // Once the person clicks into the chat, the same key is Frink's.
      fireEvent.pointerDown(screen.getByLabelText('Message'));
      fireEvent.keyDown(document.body, reopen);
      window.removeEventListener('keydown', splitChat);
      expect(splitChat).toHaveBeenCalledOnce();
    });

    it('open a page with the cursor in its address field', async () => {
      showPanel(STATE);
      press('t');
      await waitFor(() => expect(sent()).toEqual(['browser.openPage']));
      const blank = { ...STATE.pages[0], pageId: 'p2', url: 'about:blank' };
      showState({ ...STATE, pages: [...STATE.pages, blank], activePageId: 'p2' });
      expect(screen.getByRole('combobox')).toHaveFocus();
    });

    it('open the find row, whose search goes to the page shown', async () => {
      showPanel(STATE);
      press('f');
      const field = screen.getByRole('textbox', { name: 'Find on this page' });
      expect(field).toHaveFocus();
      fireEvent.change(field, { target: { value: 'price' } });
      await waitFor(() => expect(sent()).toEqual(['browser.find']));
      const search = { chatId: 'c1', pageId: 'p1', text: 'price', forward: true };
      expect(mutations()[0]?.input).toEqual(superjson.serialize(search));

      // An agent shows another page: the row goes, and its key still opens one there.
      const other = { ...STATE.pages[0], pageId: 'p2' };
      showState({ ...STATE, pages: [...STATE.pages, other], activePageId: 'p2' });
      expect(field).not.toBeInTheDocument();
      fireEvent.keyDown(document.body, { key: 'f', code: 'KeyF', ctrlKey: true });
      expect(screen.getByRole('textbox', { name: 'Find on this page' })).toHaveFocus();
    });

    it('stay with the browser once its last page is closed', async () => {
      const closeChatTab = vi.fn();
      window.addEventListener('keydown', closeChatTab);
      showPanel(STATE);
      press('w');
      showState({ ...STATE, pages: [], activePageId: null, canReopen: true });
      const address = screen.getByRole('combobox');
      expect(address).toHaveFocus();
      fireEvent.keyDown(address, { key: 'w', code: 'KeyW', ctrlKey: true });
      fireEvent.keyDown(address, { key: 'T', code: 'KeyT', ctrlKey: true, shiftKey: true });
      window.removeEventListener('keydown', closeChatTab);
      await waitFor(() => expect(mutations()).toHaveLength(3));
      expect(mutations()[2]?.input).toEqual(superjson.serialize({ chatId: 'c1', key: 'reopen' }));
      expect(closeChatTab).not.toHaveBeenCalled();
    });
  });
});
