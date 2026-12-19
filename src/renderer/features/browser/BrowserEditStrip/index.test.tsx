// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type BrowserEditOp, EDIT_ENDED } from '../../../../shared/lib/browser/edit-properties';
import type {
  BrowserEditChange,
  BrowserEditHandoff,
  BrowserEditState,
  BrowserPickEvent,
} from '../../../../shared/types/browser';
import { browserComposerInboxAtomFamily } from '@/lib/chat-artifacts/composer-inbox';
import { appStore } from '@/lib/jotai-store';
import { type PickStateSource, useElementPicker } from '@/lib/browser/use-element-picker';
import { usePageEditor } from '@/lib/browser/use-page-editor';
import { BrowserEditStrip } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** A picker feed the test drives the way main would. */
function fakeSource() {
  let push: (event: BrowserPickEvent) => void = () => undefined;
  const source: PickStateSource = (_chatId, onEvent) => {
    push = onEvent;
    onEvent({ state: null });
    return () => undefined;
  };
  return { source, send: (event: BrowserPickEvent) => act(() => push(event)) };
}

type Mutate = (input: {
  chatId: string;
  change: BrowserEditOp;
}) => Promise<BrowserEditHandoff | null>;

function Harness({ source, mutate }: { source: PickStateSource; mutate: Mutate }) {
  const picker = useElementPicker('chat-1', { pick: async () => 'started' }, source);
  const editor = usePageEditor('chat-1', picker, { edit: { mutate } });
  return <BrowserEditStrip editor={editor} />;
}

function renderStrip(mutate: Mutate = vi.fn(async () => null)) {
  const feed = fakeSource();
  render(
    <Provider store={appStore}>
      <Harness source={feed.source} mutate={mutate} />
    </Provider>,
  );
  return { ...feed, mutate };
}

const change: BrowserEditChange = {
  id: 'p1:padding-y',
  part: 1,
  label: 'Button “Save”',
  property: 'padding-y',
  before: ['8px', '8px'],
  after: '12px',
  gone: false,
};

const editing = (edit: Partial<BrowserEditState> = {}): BrowserPickEvent => ({
  state: {
    pageId: 'p1',
    count: 0,
    max: 10,
    edit: { selected: null, changes: [], confirmingLeave: false, notice: null, ...edit },
  },
});

const strip = () => screen.queryByRole('status');
const button = (name: string) => screen.queryByRole('button', { name });

afterEach(cleanup);

describe('BrowserEditStrip', () => {
  it('walks from picking a part to pending changes to asking before leaving', () => {
    const { send, mutate } = renderStrip();
    send(editing());
    expect(strip()).toHaveTextContent('Click a part of the page to change it');
    expect(button('Apply')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(mutate).toHaveBeenCalledWith({
      chatId: 'chat-1',
      change: { op: 'leave', discard: false },
    });
    send(editing({ changes: [change, { ...change, id: 'p1:color', property: 'color' }] }));
    expect(strip()).toHaveTextContent('2 changes');
    expect(button('Undo all')).toBeInTheDocument();
    send(editing({ changes: [change], confirmingLeave: true }));
    expect(strip()).toHaveTextContent('Leave and undo your 1 change?');
    fireEvent.click(screen.getByRole('button', { name: 'Undo and leave' }));
    expect(mutate).toHaveBeenLastCalledWith({
      chatId: 'chat-1',
      change: { op: 'leave', discard: true },
    });
  });

  it('says to reload a page that would not let its changes be undone, keeping them listed', () => {
    const { send } = renderStrip();
    send(editing({ changes: [change], notice: 'stuck' }));
    expect(strip()).toHaveTextContent('This page wouldn’t let every change be undone. Reload it');
    expect(button('Undo all')).toBeInTheDocument();
  });

  it('keeps the lost notice until it is dismissed', () => {
    vi.useFakeTimers();
    try {
      const { send } = renderStrip();
      send({ state: null, editLost: 2 });
      act(() => vi.advanceTimersByTime(60_000));
      expect(strip()).toHaveTextContent('The page changed, so your changes were undone.');
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
      expect(strip()).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stays while Apply is sending, then says the message waits until the chat takes it', async () => {
    let finish: (handoff: BrowserEditHandoff | null) => void = () => undefined;
    const mutate = vi.fn(
      () => new Promise<BrowserEditHandoff | null>((resolve) => (finish = resolve)),
    );
    const { send } = renderStrip(mutate);
    send(editing({ changes: [change] }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    send({ state: null });
    expect(strip()).toHaveTextContent('Sending your changes to the agent…');
    const element = {
      id: 'a1',
      label: 'Button “Save”',
      url: 'http://localhost/',
      selector: 'button',
      tag: 'button',
      text: 'Save',
      outerHtml: '',
      rect: { x: 0, y: 0, width: 1, height: 1 },
      components: [],
      source: null,
      styles: {},
      cropDataUrl: null,
    };
    const handoff = {
      parts: [{ element, changes: [change] }],
      before: null,
      after: null,
      viewport: { width: 800, height: 600 },
      appearance: null,
    };
    await act(async () => finish(handoff));
    expect(strip()).toHaveTextContent('Ready to send. It goes as soon as you open this chat.');
    act(() => appStore.set(browserComposerInboxAtomFamily('chat-1'), []));
    expect(strip()).toHaveTextContent(/^Sent\./);
  });

  it('offers Apply again after a failure that kept the session, the lost notice when it ended, and a fresh start', async () => {
    const mutate = vi.fn(async () => Promise.reject(new Error('busy')));
    const { send } = renderStrip(mutate);
    send(editing({ changes: [change] }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply' })));
    expect(strip()).toHaveTextContent('Your changes couldn’t be sent. Try again.');
    expect(button('Apply')).toBeInTheDocument();
    mutate.mockRejectedValueOnce(new Error(EDIT_ENDED));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Apply' })));
    send({ state: null });
    expect(strip()).toHaveTextContent('The page changed');
    expect(button('Apply')).not.toBeInTheDocument();
    send(editing());
    expect(strip()).toHaveTextContent('Click a part of the page to change it');
    expect(button('Done')).toBeInTheDocument();
    expect(button('Dismiss')).not.toBeInTheDocument();
  });
});
