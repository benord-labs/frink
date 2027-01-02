// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TRPCClientError } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import type { UIMessage } from 'ai';
import { Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { revealedCardAtom } from '@/lib/agent-chat/agents/reveal-card';
import { appStore } from '@/lib/jotai-store';
import { trpc } from '@/lib/trpc';
import type { OwnMessageLine } from '../../../../../../../shared/lib/own-message-line';
import { type Message, syncMessagesWithStatusAtom } from '../../../../stores/message-store';
import { OwnMessages } from './index';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** Your messages in the whole chat, as the database would answer. */
let stored: OwnMessageLine[];
let isDatabaseDown: boolean;
const askedFor = vi.fn<(path: string) => void>();

/** A real trpc client, answered in this process. */
const createTestClient = () =>
  trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            askedFor(op.path);
            if (isDatabaseDown) return observer.error(new TRPCClientError('down'));
            observer.next({ result: { data: stored } });
            observer.complete();
          }),
    ],
  });

const message = (id: string, role: Message['role'], text: string): Message => ({
  id,
  role,
  parts: [{ type: 'text', text }],
});
/** Puts these messages in the chat, as if they had just been loaded. */
const load = (...messages: Message[]) =>
  appStore.set(syncMessagesWithStatusAtom, {
    subChatId: 's1',
    status: 'ready',
    // SAFETY: the store reads only what `message` sets.
    messages: messages as UIMessage[],
  });
const scrollToBottom = vi.fn();
/** Where each loaded turn starts, under the top edge of the chat. */
let tops: Map<string, number>;

function draw({ hasOlder = false, hasKeyboard = true } = {}) {
  const view = document.createElement('div');
  view.getBoundingClientRect = () => new DOMRect(0, 0);
  view.checkVisibility = () => true;
  for (const [id, top] of tops) {
    const turn = document.createElement('section');
    turn.getBoundingClientRect = () => new DOMRect(0, top);
    turn.innerHTML = `<p data-user-message-id="${id}"></p>`;
    view.append(turn);
  }
  document.body.append(view);
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <trpc.Provider client={createTestClient()} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <Provider store={appStore}>
          <OwnMessages
            subChatId="s1"
            containerRef={{ current: view }}
            hasOlder={hasOlder}
            hasKeyboard={hasKeyboard}
            hasLeftBottom
            onScrollToBottom={scrollToBottom}
          />
        </Provider>
      </QueryClientProvider>
    </trpc.Provider>,
  );
}

const asked = () => appStore.get(revealedCardAtom)?.anchorId;
// As on a Mac: happy-dom calls every Alt press AltGr, which Ctrl+Alt shortcuts leave alone.
const press = (key: string) =>
  fireEvent.keyDown(window, { key, code: key, metaKey: true, altKey: true });
const marks = () => screen.queryByRole('button', { name: 'Your messages in this chat' });
/** The turn being read is found on the next frame. */
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));

beforeEach(() => {
  vi.stubGlobal('desktopApi', { platform: 'darwin' });
  tops = new Map([
    ['q1', -900],
    ['q2', -20],
    ['q3', 500],
  ]);
  stored = [];
  isDatabaseDown = false;
  appStore.set(revealedCardAtom, null);
  load(
    message('q1', 'user', 'Fix the total'),
    message('a1', 'assistant', 'Fixed.'),
    message('q2', 'user', 'Add a filter'),
    message('a2', 'assistant', 'Added.'),
    message('q3', 'user', 'Ship it'),
  );
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('OwnMessages', () => {
  it('lists your messages, marks the one being read, and goes to the one you pick', async () => {
    draw();
    await settle();
    fireEvent.click(marks()!);
    const list = within(await screen.findByRole('dialog'));
    expect(list.getAllByRole('button').map((row) => row.textContent)).toEqual([
      'Fix the total',
      'Add a filter',
      'Ship it',
    ]);
    expect(list.getByRole('button', { name: 'Add a filter' })).toHaveAttribute('aria-current');

    fireEvent.click(list.getByRole('button', { name: 'Fix the total' }));
    expect(asked()).toBe('q1');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('leaves the keyboard in the message box when the mouse only passes by', async () => {
    const box = document.body.appendChild(document.createElement('textarea'));
    draw();
    await settle();
    box.focus();
    fireEvent.pointerEnter(marks()!, { pointerType: 'mouse' });
    await screen.findByRole('dialog');
    expect(box).toHaveFocus();
    fireEvent.pointerLeave(marks()!, { pointerType: 'mouse' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await settle();
    expect(box).toHaveFocus();
  });

  it('asks for the older messages again after a failed read', async () => {
    stored = [
      { id: 'q0', line: 'The first question' },
      { id: 'q1', line: 'Fix the total' },
    ];
    isDatabaseDown = true;
    draw({ hasOlder: true });
    await settle();
    fireEvent.click(marks()!);
    await waitFor(() => expect(screen.queryByText('Loading older messages…')).toBeNull());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    isDatabaseDown = false;
    fireEvent.click(marks()!);
    expect(await screen.findByText('The first question')).toBeInTheDocument();
  });

  it('reads the older messages only once the list is wanted', async () => {
    stored = [
      { id: 'q0', line: 'Start the shop' },
      { id: 'q1', line: 'Fix the total' },
      { id: 'gone', line: 'Taken back since' },
    ];
    draw({ hasOlder: true });
    await settle();
    expect(askedFor).not.toHaveBeenCalled();

    fireEvent.click(marks()!);
    const list = within(await screen.findByRole('dialog'));
    await list.findByRole('button', { name: 'Start the shop' });
    expect(list.getAllByRole('button').map((row) => row.textContent)).toEqual([
      'Start the shop',
      'Fix the total',
      'Add a filter',
      'Ship it',
    ]);
  });

  it('steps back and on with the keyboard', async () => {
    draw();
    await settle();
    press('ArrowUp');
    expect(asked()).toBe('q1');
    press('ArrowDown');
    expect(asked()).toBe('q3');
  });

  it('steps back to the question of a half-read reply first', async () => {
    tops.set('q2', -300);
    draw();
    await settle();
    press('ArrowUp');
    expect(asked()).toBe('q2');
  });

  it('steps on to your first loaded message from above it', async () => {
    tops = new Map([
      ['q1', 700],
      ['q2', 1200],
      ['q3', 1800],
    ]);
    draw();
    await settle();
    press('ArrowDown');
    expect(asked()).toBe('q1');
  });

  it('asks its own width, which a chat outside split view has too', () => {
    draw();
    expect(marks()?.parentElement).toHaveClass('@container/transcript', 'absolute', 'inset-0');
  });

  it('steps past the oldest loaded message, and on from the newest to the end', async () => {
    tops = new Map([
      ['q1', 0],
      ['q2', 600],
      ['q3', 900],
    ]);
    stored = [
      { id: 'q0', line: 'Start the shop' },
      { id: 'q1', line: 'Fix the total' },
    ];
    draw({ hasOlder: true });
    await settle();
    press('ArrowUp');
    await waitFor(() => expect(asked()).toBe('q0'));

    cleanup();
    tops = new Map([
      ['q1', -900],
      ['q2', -500],
      ['q3', 0],
    ]);
    draw();
    await settle();
    press('ArrowDown');
    expect(scrollToBottom).toHaveBeenCalledOnce();
  });

  it('finds your older messages when none of the loaded ones is yours', async () => {
    tops = new Map();
    load(message('a1', 'assistant', 'Still going.'), message('a2', 'assistant', 'Done.'));
    stored = [
      { id: 'q0', line: 'Start the shop' },
      { id: 'q1', line: 'Fix the total' },
    ];
    draw({ hasOlder: true });
    await settle();
    expect(marks()?.querySelectorAll('.h-0\\.5')).toHaveLength(3);
    press('ArrowUp');
    await waitFor(() => expect(asked()).toBe('q1'));

    fireEvent.click(marks()!);
    const list = within(await screen.findByRole('dialog'));
    expect(await list.findByRole('button', { name: 'Fix the total' })).toHaveAttribute(
      'aria-current',
    );
  });

  it('leaves the keys to the pane that has the keyboard', async () => {
    draw({ hasKeyboard: false });
    await settle();
    press('ArrowUp');
    expect(asked()).toBeUndefined();
  });

  it('stays away from a short chat', () => {
    load(message('q1', 'user', 'Hello'));
    draw();
    expect(marks()).not.toBeInTheDocument();
  });
});
