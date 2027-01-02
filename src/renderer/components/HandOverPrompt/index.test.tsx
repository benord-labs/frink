// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HandOver } from '../../../shared/types/hand-over';
import type { BrowserPageState } from '../../../shared/types/browser';
import { WhoseTurnStrip } from '../../features/browser/BrowserPanel';
import { BrowserTurnStrip } from '../../features/browser/BrowserTurnStrip';
import { flowsSelectedFlowIdAtom } from '../../lib/atoms/agent-navigation-atoms';
import { createBrowserActions } from '../../lib/browser/browser-actions';
import { appStore } from '../../lib/jotai-store';

const calls = { open: vi.fn(), decline: vi.fn(), finish: vi.fn() };
const showChatBrowser = vi.hoisted(() => vi.fn());
let tell: (turns: HandOver[]) => void = () => undefined;

/* oxlint-disable anti-slop/no-module-mocking -- the tRPC client and the way to a chat are the only
   collaborators of both */
vi.mock('../../lib/browser/links/open-in-chat-browser', () => ({ showChatBrowser }));
vi.mock('../../lib/trpc', async () => {
  const { useState } = await import('react');
  type Input = { id: string } | { chatId: string };
  type Options = { onSuccess?: (data: ReturnType<(typeof calls)['open']>) => void };
  const mutation = (name: keyof typeof calls) => ({
    useMutation: ({ onSuccess }: Options) => {
      const [data, setData] = useState<unknown>();
      const mutate = (input: Input) => {
        const answer = calls[name](input);
        setData(answer);
        onSuccess?.(answer);
      };
      return { mutate, data, isPending: false };
    },
  });
  return {
    trpcClient: { browser: {} },
    trpc: {
      handOvers: {
        all: {
          useSubscription: (_input: undefined, { onData }: { onData: typeof tell }) => {
            tell = onData;
          },
        },
        open: mutation('open'),
        decline: mutation('decline'),
        finish: mutation('finish'),
      },
    },
  };
});
/* oxlint-enable anti-slop/no-module-mocking */

import { HandOverPrompt } from './index';

const turn: HandOver = {
  id: 'one',
  chatId: 'chat',
  kind: 'payment',
  askedBy: 'Pip',
  host: 'corner-shop.example',
  isLocal: false,
  isOpened: false,
};
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

it('asks the owner to go to the page, and takes them there', () => {
  render(<HandOverPrompt />);
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => tell([{ ...turn, id: 'zero', isOpened: true }, turn]));
  const dialog = screen.getByRole('dialog', { name: 'Your turn on corner-shop.example' });
  expect(dialog).toHaveTextContent("Pip can't see or use the page until you press I'm done");
  expect(screen.queryByRole('alert')).toBeNull();
  calls.open.mockReturnValue('chat');
  appStore.set(flowsSelectedFlowIdAtom, 'flow');
  press('Go to the page');
  // A flow's editor would cover the chat.
  expect(appStore.get(flowsSelectedFlowIdAtom)).toBeNull();
  expect(calls.open).toHaveBeenCalledWith({ id: 'one' });
  expect(showChatBrowser.mock.calls[0]?.[0]).toBe('chat');
  press('Not now');
  expect(calls.decline).toHaveBeenCalledWith({ chatId: 'chat' });
});

it('warns of a page an AI may have built', () => {
  render(<HandOverPrompt />);
  act(() => tell([{ ...turn, isLocal: true }]));
  expect(screen.getByRole('alert')).toHaveTextContent('Use test details');
});

it('ends the turn, and first asks what to do with what is still typed there', () => {
  render(<BrowserTurnStrip turn={turn} />);
  expect(screen.getByRole('status')).toHaveTextContent('Only you can see this page');
  expect(screen.queryByRole('button', { name: 'Clear it' })).toBeNull();
  calls.finish.mockReturnValue({ isTyped: true });
  press('I’m done');
  expect(calls.finish).toHaveBeenLastCalledWith({ id: 'one' });
  expect(screen.getByRole('status')).toHaveTextContent('still on the page. Pip would see it');
  press('Let them see it');
  expect(calls.finish).toHaveBeenLastCalledWith({ id: 'one', leftover: 'show' });
  press('Clear it');
  expect(calls.finish).toHaveBeenLastCalledWith({ id: 'one', leftover: 'clear' });
});

it('shows whose turn it is only in the chat that waits for the owner', () => {
  const page: BrowserPageState = {
    pageId: 'page',
    url: 'https://corner-shop.example/',
    title: 'Corner shop',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: null,
    controller: { kind: 'agent' },
    caption: null,
  };
  render(<WhoseTurnStrip chatId="chat" page={page} actions={createBrowserActions('chat')} />);
  act(() => tell([{ ...turn, chatId: 'other' }]));
  expect(screen.getByRole('status')).toHaveTextContent('Agent is using this page');
  act(() => tell([turn]));
  expect(screen.getByRole('status')).toHaveTextContent('Only you can see this page');
});
