// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activeOverlayAtom, selectedAgentChatIdAtom } from '@/lib/atoms/agent-navigation-atoms';
import { BotColourContext } from '@/lib/bot/bot-chat';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { SubAgentView } from '../../../../shared/types/sub-agents';
import { splitViewAtom } from '../atoms';
import { SubAgentCard } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const store = getDefaultStore();
const noSplit = store.get(splitViewAtom);

beforeEach(() => {
  store.set(splitViewAtom, noSplit);
  store.set(selectedAgentChatIdAtom, 'parent');
  store.set(activeOverlayAtom, null);
});
afterEach(cleanup);

const link = { id: 's1', chatId: 'c1', agent: 'codex', model: null, title: 'Clean desk photo' };

const view = (patch: Partial<SubAgentView> = {}): SubAgentView => ({
  ...link,
  subChatId: 't1',
  parentChatId: 'parent',
  parentSubChatId: 'parent-1',
  state: 'working',
  problem: null,
  startedAt: 1,
  endedAt: null,
  ...patch,
});

const renderCard = (answer: SubAgentView | null) =>
  renderWithTrpc(<SubAgentCard link={link} chatId="parent" />, async () => answer);

const openButton = () => screen.queryByRole('button', { name: 'Open Clean desk photo' });

it('says who was asked and for what, before it knows how that stands', () => {
  renderCard(view());
  expect(screen.getByText('Asked Codex')).toBeInTheDocument();
  expect(screen.getByText('Clean desk photo')).toBeInTheDocument();
  expect(openButton()).toBeInTheDocument();
});

it.each([
  [{ state: 'working' }, 'Working'],
  [{ state: 'needs_permission' }, 'Needs your OK'],
  [{ state: 'done' }, 'Done'],
  [{ state: 'stopped' }, 'Stopped'],
  [{ state: 'failed', problem: 'Codex is not signed in.' }, 'Failed: Codex is not signed in.'],
  [{ state: 'cut_off', problem: 'Frink closed in the middle' }, /^Cut off: Frink closed/],
] satisfies [Partial<SubAgentView>, string | RegExp][])(
  'says how it stands: %o',
  async (patch, says) => {
    renderCard(view(patch));
    expect(await screen.findByText(says)).toBeInTheDocument();
  },
);

it('opens its chat', () => {
  renderCard(view());
  fireEvent.click(screen.getByRole('button', { name: 'Open Clean desk photo' }));
  expect(store.get(selectedAgentChatIdAtom)).toBe('c1');
});

it('opens it in the pane the card is in when the view is split', () => {
  store.set(splitViewAtom, { ...noSplit, chatIds: ['other', 'parent'], activePaneIndex: 0 });
  renderCard(view());
  fireEvent.click(screen.getByRole('button', { name: 'Open Clean desk photo' }));
  expect(store.get(splitViewAtom)).toMatchObject({ chatIds: ['other', 'c1'], activePaneIndex: 1 });
});

it('has nothing to open once its chat is deleted', async () => {
  renderCard(null);
  await waitFor(() => expect(openButton()).not.toBeInTheDocument());
  expect(screen.getByText('Asked Codex')).toBeInTheDocument();
});

it('shows and opens in the bot’s chat too', () => {
  renderWithTrpc(
    <BotColourContext.Provider value="sky">
      <SubAgentCard link={link} chatId="bot" />
    </BotColourContext.Provider>,
    async () => view(),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open Clean desk photo' }));
  expect(store.get(selectedAgentChatIdAtom)).toBe('c1');
});
