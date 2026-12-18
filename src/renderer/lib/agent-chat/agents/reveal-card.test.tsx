// @vitest-environment happy-dom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealedCardAtom, usePageToRevealedCard, useRevealedCard } from './reveal-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Card({ onReveal }: { onReveal: () => void }) {
  const ref = useRevealedCard<HTMLDivElement>('call-old', onReveal);
  return <div ref={ref}>bun run dev</div>;
}

/** Sub-chat `sc1` with three older pages; the card is on the second. */
function Transcript({
  loadOlder,
  onReveal,
}: {
  loadOlder: () => Promise<void> | void;
  onReveal: () => void;
}) {
  const [pages, setPages] = useState(0);
  const load = useCallback(async () => {
    await loadOlder();
    setPages((count) => count + 1);
  }, [loadOlder]);
  usePageToRevealedCard('sc1', load, pages < 3);
  return pages >= 2 ? <Card onReveal={onReveal} /> : null;
}

describe('usePageToRevealedCard', () => {
  it('pages in older messages until the asked-for card mounts, then opens it', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const store = createStore();
    const loadOlder = vi.fn();
    const onReveal = vi.fn();
    render(
      <Provider store={store}>
        <Transcript loadOlder={loadOlder} onReveal={onReveal} />
      </Provider>,
    );

    act(() =>
      store.set(revealedCardAtom, { toolCallId: 'call-old', subChatId: 'sc2', at: Date.now() }),
    );
    expect(loadOlder).not.toHaveBeenCalled();

    act(() =>
      store.set(revealedCardAtom, { toolCallId: 'call-old', subChatId: 'sc1', at: Date.now() }),
    );
    await waitFor(() => expect(onReveal).toHaveBeenCalled());
    expect(loadOlder).toHaveBeenCalledTimes(2);
  });

  it('serves a request made while an earlier one is still paging', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const store = createStore();
    let release = () => {};
    const loadOlder = vi.fn().mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const onReveal = vi.fn();
    render(
      <Provider store={store}>
        <Transcript loadOlder={loadOlder} onReveal={onReveal} />
      </Provider>,
    );

    act(() =>
      store.set(revealedCardAtom, { toolCallId: 'call-gone', subChatId: 'sc1', at: Date.now() }),
    );
    act(() =>
      store.set(revealedCardAtom, { toolCallId: 'call-old', subChatId: 'sc1', at: Date.now() }),
    );
    await act(async () => release());

    await waitFor(() => expect(onReveal).toHaveBeenCalled());
  });
});
