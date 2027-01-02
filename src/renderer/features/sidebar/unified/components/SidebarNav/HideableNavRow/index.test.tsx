// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { toast, Toaster } from 'sonner';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SidebarRowsSetting } from '@/components/dialogs/settings-tabs/SidebarRowsSetting';
import { TooltipProvider } from '@/components/ui/tooltip';
import { customHotkeysAtom, hideFlowChatsAtom, hiddenSidebarRowsAtom } from '@/lib/atoms';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { SidebarNav } from '..';
import { FlowChatsFilterButton } from '../../SidebarHeader/FlowChatsFilterButton';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

type Counts = Partial<ComponentProps<typeof SidebarNav>>;

/** The sidebar's rows beside the Preferences that bring them back. */
function App({ store, counts }: { store: ReturnType<typeof createStore>; counts?: Counts }) {
  const noop = () => {};
  return (
    <Provider store={store}>
      <TooltipProvider>
        <FlowChatsFilterButton />
        <SidebarNav
          onNewChat={noop}
          onOpenChat={noop}
          onViewChats={() => true}
          onNewFolder={noop}
          onFlows={noop}
          onPlugins={noop}
          onShowWorkQueue={noop}
          inboxTaskCount={0}
          pendingReviewCount={0}
          runningTaskCount={0}
          {...counts}
        />
        <SidebarRowsSetting />
        <Toaster />
      </TooltipProvider>
    </Provider>
  );
}

function renderApp(counts?: Counts) {
  const store = createStore();
  const { rerender } = renderWithTrpc(<App store={store} counts={counts} />, async ({ path }) =>
    path === 'noticed.switchLive' ? null : [],
  );
  const update = (next: Counts) => rerender(<App store={store} counts={next} />);
  return { store, update, user: userEvent.setup() };
}

const row = (name: RegExp) => screen.queryByRole('button', { name });
const FLOWS = /^Flows$/;
const WORK_QUEUE = /^Work Queue\./;

async function choose(name: RegExp, item: string) {
  const target = row(name);
  if (!target) throw new Error(`No row for ${name}`);
  fireEvent.contextMenu(target);
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
  // The menu does it just after it is gone.
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(screen.queryByRole('menu')).toBeNull();
}
const hide = (name: RegExp) => choose(name, 'Hide from sidebar');

beforeEach(() => localStorage.clear());
afterEach(() => {
  act(() => void toast.dismiss());
  cleanup();
});

it('hides a row, says where it went, and leaves the keyboard at the top of the list', async () => {
  const { user } = renderApp();
  await hide(FLOWS);
  expect(row(FLOWS)).toBeNull();
  expect(row(WORK_QUEUE)).toBeInTheDocument();
  const said = 'Flows is hidden, with its chats. Find it with Ctrl+K.';
  expect(await screen.findByText(said)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('navigation')).toHaveFocus());
  await user.tab();
  expect(row(/^New Chat$/)).toHaveFocus();
});

it('brings it back with Undo', async () => {
  const { user } = renderApp();
  await hide(/^Plugins$/);
  await user.click(await screen.findByRole('button', { name: 'Undo' }));
  expect(row(/^Plugins$/)).toBeInTheDocument();
});

it('stays hidden after a restart, until Preferences shows it again', async () => {
  renderApp();
  await hide(FLOWS);
  cleanup();

  const { user } = renderApp();
  await waitFor(() => expect(row(FLOWS)).toBeNull());
  await user.click(screen.getByRole('switch', { name: 'Show Flows in the sidebar' }));
  expect(row(FLOWS)).toBeInTheDocument();
});

it('hides Flow chats and the button that filters them along with Flows', async () => {
  const { store } = renderApp();
  expect(row(/Flow chats$/)).toBeInTheDocument();
  await hide(FLOWS);
  expect(store.get(hideFlowChatsAtom)).toBe(true);
  expect(row(/Flow chats$/)).toBeNull();
});

it('brings the Work Queue back only while something in it failed or needs you', async () => {
  const { update } = renderApp({ pendingReviewCount: 2, runningTaskCount: 1 });
  await hide(WORK_QUEUE);
  expect(row(WORK_QUEUE)).toBeNull();
  for (const count of [
    'failedTaskCount',
    'needsAttentionTaskCount',
    'planReadyCount',
    'inboxTaskCount',
  ]) {
    update({ [count]: 1 });
    expect(row(WORK_QUEUE), count).toBeInTheDocument();
    update({});
    expect(row(WORK_QUEUE), count).toBeNull();
  }
  update({ failedTaskCount: 1 });
  await choose(WORK_QUEUE, 'Always show in sidebar');
  update({});
  expect(row(WORK_QUEUE)).toBeInTheDocument();
});

it('says a row stays for now when it is hidden while something in it needs you', async () => {
  const { update } = renderApp({ needsAttentionTaskCount: 1 });
  await hide(WORK_QUEUE);
  expect(await screen.findByText('It hides once nothing in it needs you.')).toBeInTheDocument();
  expect(row(WORK_QUEUE)).toBeInTheDocument();
  update({});
  expect(row(WORK_QUEUE)).toBeNull();
});

it('takes the New Chat hint away as the mouse leaves for the plus beside it', async () => {
  const { user } = renderApp();
  await user.hover(screen.getByRole('button', { name: 'New Chat' }));
  expect(await screen.findByRole('tooltip')).toHaveTextContent('Start a new chat');
  await user.hover(screen.getByRole('button', { name: 'Add' }));
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
});

it('keeps the bot right under New Chat, with nothing to hide it by', () => {
  renderApp();
  const names = within(screen.getByRole('navigation'))
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);
  expect(names.slice(0, 4)).toEqual(['New Chat', 'Add', 'Pip', 'Flows']);
  fireEvent.contextMenu(screen.getByRole('button', { name: 'Pip' }));
  expect(screen.queryByRole('menu')).toBeNull();
});

it('points to Settings when nothing opens the Go to box', async () => {
  const { store } = renderApp();
  act(() => store.set(customHotkeysAtom, { version: 1, bindings: { 'go-to-anything': null } }));
  await hide(/^Plugins$/);
  expect(await screen.findByText('Hidden. Settings can show it again.')).toBeInTheDocument();
  expect(store.get(hiddenSidebarRowsAtom)).toEqual(['plugins']);
});
