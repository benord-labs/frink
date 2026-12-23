// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { Toaster, toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import type { LimitWait } from '../../../../shared/types/limit-wait';
import { splitViewAtom } from '../../atoms';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { newTestQueryClient, renderWithTrpc } from '../../test-utils/render-with-trpc';
import { useRestartToast } from './use-restart-toast';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});
afterEach(() => {
  open(null);
  toast.dismiss();
  cleanup();
  vi.restoreAllMocks();
});

/** Opens a chat, or a split view that leaves `selected` as the chat picked before the split. */
function open(selected: string | null, chatIds: string[] = []) {
  getDefaultStore().set(selectedAgentChatIdAtom, selected);
  getDefaultStore().set(splitViewAtom, (view) => ({ ...view, chatIds }));
}

function Toasted() {
  useRestartToast();
  return <Toaster />;
}

const wait = (subChatId: string, changed: Partial<LimitWait> = {}): LimitWait => ({
  chatId: 'chat',
  subChatId,
  provider: 'claude-code',
  state: 'waiting',
  kind: 'continue',
  restart: { midTurn: true, asking: false, background: [] },
  resetsAt: null,
  resumeAt: Date.now() + 55_000,
  keepsAwake: false,
  ...changed,
});

it('counts the chats about to carry on, and one button stops them all and no others', async () => {
  const stopped: unknown[] = [];
  const waits = [
    wait('one'),
    wait('two'),
    wait('limited', { restart: null }),
    wait('off', { state: 'off', resumeAt: null }),
    wait('later', { resumeAt: Date.now() + 60 * 60_000 }),
  ];
  renderWithTrpc(<Toasted />, async (op) => {
    if (op.path === 'limitWaits.setArmed') stopped.push(op.input);
    return op.path === 'limitWaits.list' ? waits : null;
  });
  await screen.findByText(
    '2 chats were cut off when Frink closed. They carry on in about a minute.',
  );
  fireEvent.click(screen.getByRole('button', { name: "Don't carry on" }));
  await vi.waitFor(() =>
    expect(stopped).toEqual([
      { subChatId: 'one', armed: false },
      { subChatId: 'two', armed: false },
    ]),
  );
});

it('opens at the top of the window, clear of the send button', async () => {
  renderWithTrpc(<Toasted />, async () => [wait('one')]);
  const said = await screen.findByText(/^1 chat was cut off/);
  expect(said.closest('[data-sonner-toast]')?.getAttribute('data-y-position')).toBe('top');
});

it.each([
  ['one chat', 'chat', []],
  ['split view', 'gone', ['chat', 'other']],
])('says nothing when each chat cut off is on screen in %s', async (_, selected, panes) => {
  open(selected, panes);
  const queryClient = newTestQueryClient();
  const waits = [wait('one'), ...(panes.length ? [wait('two', { chatId: 'other' })] : [])];
  renderWithTrpc(<Toasted />, async () => waits, queryClient);
  await vi.waitFor(() => expect(queryClient.getQueriesData({})[0]?.[1]).toEqual(waits));
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(screen.queryByText(/cut off when Frink closed/)).toBeNull();
});

it('counts the chat on screen along with one that is not', async () => {
  open('chat');
  renderWithTrpc(<Toasted />, async () => [wait('one'), wait('two', { chatId: 'other' })]);
  await screen.findByText(/^2 chats were cut off/);
});

it('speaks up for the chat picked before a split view that no longer shows it', async () => {
  open('chat', ['other', 'another']);
  renderWithTrpc(<Toasted />, async () => [wait('one')]);
  await screen.findByText(/^1 chat was cut off/);
});

it('goes when the minute is up, though a hidden window has stopped its own timer', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  renderWithTrpc(<Toasted />, async () => [wait('one', { resumeAt: Date.now() + 500 })]);
  await screen.findByText(/^1 chat was cut off/);
  await vi.waitFor(() => expect(screen.queryByText(/^1 chat was cut off/)).toBeNull(), 3_000);
});

it('says how many chats were no longer waiting, and leaves a usage-limit wait they then met alone', async () => {
  const stopped: unknown[] = [];
  const queryClient = newTestQueryClient();
  const answer = async (op: { path: string; input: unknown }) => {
    if (op.path === 'limitWaits.setArmed') stopped.push(op.input);
    return op.path === 'limitWaits.list' ? [wait('one'), wait('two'), wait('three')] : null;
  };
  renderWithTrpc(<Toasted />, answer, queryClient);
  await screen.findByText(/^3 chats were cut off/);
  queryClient.setQueriesData({}, [wait('one', { restart: null }), wait('two')]);
  fireEvent.click(screen.getByRole('button', { name: "Don't carry on" }));
  await screen.findByText('2 chats were no longer waiting. Open them if you want to stop them.');
  await vi.waitFor(() => expect(stopped).toEqual([{ subChatId: 'two', armed: false }]));
});
