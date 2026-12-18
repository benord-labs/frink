// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPickEvent, PickedElement } from '../../../../shared/types/browser';
import type { PickResult } from '@/lib/browser/browser-actions';
import { appStore } from '@/lib/jotai-store';
import { browserComposerInboxAtomFamily } from '@/lib/chat-artifacts/composer-inbox';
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
  let push: (event: BrowserPickEvent) => void = () => undefined;
  const source: PickStateSource = (_chatId, onEvent) => {
    push = onEvent;
    onEvent({ state: null });
    return () => undefined;
  };
  return { source, send: (event: BrowserPickEvent) => act(() => push(event)) };
}

function Harness({ source, pick }: { source: PickStateSource; pick: () => Promise<PickResult> }) {
  const picker = useElementPicker('chat-1', { pick }, source);
  return <BrowserPickStrip picker={picker} />;
}

function renderStrip() {
  const feed = fakeSource();
  const pick = vi.fn(async (): Promise<PickResult> => 'done');
  render(<Harness source={feed.source} pick={pick} />);
  return { ...feed, pick };
}

const picking = (count: number): BrowserPickEvent => ({
  state: { pageId: 'p1', count, max: 10 },
});

const part = (id: string): PickedElement => ({
  id,
  label: 'Button “Save”',
  url: 'http://localhost:3000/',
  selector: 'button',
  tag: 'button',
  text: 'Save',
  outerHtml: '<button>Save</button>',
  rect: { x: 0, y: 0, width: 80, height: 32 },
  components: [],
  source: null,
  styles: {},
  cropDataUrl: null,
});

afterEach(cleanup);

describe('BrowserPickStrip', () => {
  it('is hidden until main reports picking, and leaves when main ends it', () => {
    const { send, pick } = renderStrip();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    send(picking(0));
    expect(screen.getByRole('status')).toHaveTextContent('Click a part of the page to pick it');
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(pick).toHaveBeenCalledWith('done');
    send({ state: null });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('counts picked parts, says when the limit is reached, and adds them to the message', () => {
    const { send, pick } = renderStrip();
    send(picking(3));
    expect(screen.getByRole('status')).toHaveTextContent('3 picked');
    send(picking(10));
    expect(screen.getByRole('status')).toHaveTextContent(/10 picked.*most.*unpick/);
    fireEvent.click(screen.getByRole('button', { name: 'Add to message' }));
    expect(pick).toHaveBeenCalledWith('done');
  });

  it('hands each finished part to the composer once, however many panels hear it', () => {
    const { send } = renderStrip();
    const inbox = browserComposerInboxAtomFamily('chat-1');
    send({ state: null, picked: [part('a1')] });
    send({ state: null, picked: [part('a1'), part('b2')] });
    const sources = appStore
      .get(inbox)
      .flatMap((item) => (item.kind === 'context' ? [item.source] : []));
    expect(sources).toEqual(['page-part:a1', 'page-part:b2']);
  });
});
