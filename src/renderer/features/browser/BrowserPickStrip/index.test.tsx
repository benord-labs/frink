// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPickState } from '../../../../shared/types/browser';
import type { PickResult } from '@/lib/browser/browser-actions';
import { type PickStateSource, useElementPicker } from '@/lib/browser/use-element-picker';
import { BrowserPickStrip } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** A picker feed the test drives the way main would. */
function fakeSource() {
  let push: (state: BrowserPickState | null) => void = () => undefined;
  const source: PickStateSource = (_chatId, onState) => {
    push = onState;
    onState(null);
    return () => undefined;
  };
  return { source, send: (state: BrowserPickState | null) => act(() => push(state)) };
}

function Harness({ source, pick }: { source: PickStateSource; pick: () => Promise<PickResult> }) {
  const picker = useElementPicker('chat-1', { pick }, source);
  return <BrowserPickStrip picker={picker} />;
}

function renderStrip() {
  const feed = fakeSource();
  const pick = vi.fn(async (): Promise<PickResult> => 'cancelled');
  render(<Harness source={feed.source} pick={pick} />);
  return { ...feed, pick };
}

const picking = (count: number): BrowserPickState => ({ pageId: 'p1', count, max: 10 });

afterEach(cleanup);

describe('BrowserPickStrip', () => {
  it('is hidden until main reports picking, and leaves when main ends it', () => {
    const { send } = renderStrip();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    send(picking(0));
    expect(screen.getByRole('status')).toHaveTextContent('Click parts of the page to pick them');
    expect(screen.getByRole('button', { name: 'Done' })).toBeDisabled();
    send(null);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('counts picked elements, says when the limit is reached, and sends Done', () => {
    const { send, pick } = renderStrip();
    send(picking(3));
    expect(screen.getByRole('status')).toHaveTextContent('3 selected');
    send(picking(10));
    expect(screen.getByRole('status')).toHaveTextContent(/10 selected.*most/);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(pick).toHaveBeenCalledWith('done');
  });

  it('cancels from the Cancel button and from Esc in the app', () => {
    const { send, pick } = renderStrip();
    send(picking(1));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(pick).toHaveBeenLastCalledWith('cancel');
    pick.mockClear();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(pick).toHaveBeenCalledWith('cancel');
  });

  it('ignores Esc while nothing is being picked', () => {
    const { pick } = renderStrip();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(pick).not.toHaveBeenCalled();
  });
});
