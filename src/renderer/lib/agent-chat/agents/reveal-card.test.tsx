// @vitest-environment happy-dom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { useCallback, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cardReveal,
  messageReveal,
  revealedCardAtom,
  useAskedTab,
  useReleaseForReveal,
  useOpenForRevealedCard,
  usePageToRevealedCard,
  useRevealedCard,
  useRevealedMessage,
} from './reveal-card';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function Card({ onReveal }: { onReveal: () => void }) {
  const ref = useRevealedCard<HTMLDivElement>('call-old', 'sc1', onReveal);
  return <div ref={ref}>bun run dev</div>;
}

/** The same card in a fork of `sc1`, which keeps the ids of what it copied. */
function ForkedCard({ onReveal }: { onReveal: () => void }) {
  const ref = useRevealedCard<HTMLDivElement>('call-old', 'fork', onReveal);
  return <div ref={ref}>bun run dev</div>;
}

const FOLDED = ['call-old'];
/** A fold in the fork that holds the same card. */
function ForkedFold({ onOpen }: { onOpen: () => void }) {
  useOpenForRevealedCard(FOLDED, 'fork', onOpen);
  return null;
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

    act(() => store.set(revealedCardAtom, cardReveal('call-old', 'sc2')));
    expect(loadOlder).not.toHaveBeenCalled();

    act(() => store.set(revealedCardAtom, cardReveal('call-old', 'sc1')));
    await waitFor(() => expect(onReveal).toHaveBeenCalled());
    expect(loadOlder).toHaveBeenCalledTimes(2);
  });

  it('pages in the chat asked for, and leaves its fork in the other pane where it was', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    const store = createStore();
    const onReveal = vi.fn();
    const onForkReveal = vi.fn();
    const onForkOpen = vi.fn();
    render(
      <Provider store={store}>
        <Transcript loadOlder={vi.fn()} onReveal={onReveal} />
        <ForkedCard onReveal={onForkReveal} />
        <ForkedFold onOpen={onForkOpen} />
      </Provider>,
    );

    act(() => store.set(revealedCardAtom, cardReveal('call-old', 'sc1')));
    await waitFor(() => expect(onReveal).toHaveBeenCalled());
    expect(onForkReveal).not.toHaveBeenCalled();
    expect(onForkOpen).not.toHaveBeenCalled();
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

    act(() => store.set(revealedCardAtom, cardReveal('call-gone', 'sc1')));
    act(() => store.set(revealedCardAtom, cardReveal('call-old', 'sc1')));
    await act(async () => release());

    await waitFor(() => expect(onReveal).toHaveBeenCalled());
  });
});

function Reply({ onRelease }: { onRelease: () => void }) {
  const ref = useRevealedMessage<HTMLDivElement>('m2', 'sc1');
  useReleaseForReveal('sc1', onRelease);
  return (
    <div>
      <div data-user-message-id="m1">Fix it.</div>
      <div ref={ref}>It is fixed.</div>
    </div>
  );
}

it('opens a slow chat at the reply asked for, letting go of its end first', () => {
  vi.useFakeTimers({ now: 0 });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly onResize: () => void) {}
      observe() {
        this.onResize();
      }
      disconnect() {}
    },
  );
  const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockReturnValue(undefined);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(60);
  const store = createStore();
  const onRelease = vi.fn();
  store.set(revealedCardAtom, messageReveal('m2', 'sc1'));
  const show = () =>
    render(
      <Provider store={store}>
        <Reply onRelease={onRelease} />
      </Provider>,
    );

  vi.setSystemTime(9_000);
  const { getByText } = show();
  expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' });
  // Below the pinned question, not under it.
  expect(getByText('It is fixed.').style.scrollMarginTop).toBe('60px');
  expect(onRelease).toHaveBeenCalledOnce();

  cleanup();
  scroll.mockClear();
  vi.setSystemTime(11_000);
  show();
  expect(scroll).not.toHaveBeenCalled();
  expect(onRelease).toHaveBeenCalledOnce();
});

it('shows the tab a line names until the chat is opened again', () => {
  vi.useFakeTimers({ now: 0 });
  const store = createStore();
  const tabs = [{ id: 'first' }, { id: 'second' }];
  const open = () =>
    renderHook(() => useAskedTab(tabs), {
      wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
    });

  const { result } = open();
  expect(result.current).toBeUndefined();
  act(() => store.set(revealedCardAtom, messageReveal('m2', 'second')));
  expect(result.current?.subChatId).toBe('second');
  // Asked for again, it must come back even if the chat was moved to another tab since.
  const again = messageReveal('m3', 'second');
  act(() => store.set(revealedCardAtom, again));
  expect(result.current).toBe(again);
  // In split view, a line for the chat in the other pane leaves this one on its tab.
  act(() => store.set(revealedCardAtom, messageReveal('m9', 'tab-of-another-chat')));
  expect(result.current).toBe(again);

  vi.setSystemTime(60_000);
  expect(open().result.current).toBeUndefined();
});

describe('useRevealedMessage', () => {
  function Turn() {
    const start = useRevealedMessage<HTMLDivElement>('asked', 'sc1');
    const reply = useRevealedMessage<HTMLDivElement>('replied', 'sc1');
    return (
      <section>
        <div ref={start} data-testid="start" />
        <p data-user-message-id="asked">Fix the total</p>
        <div ref={reply} data-testid="reply">
          Fixed.
        </div>
      </section>
    );
  }

  it('goes to a turn that is not laid out yet, and clears the pinned question only for a reply', () => {
    // Nothing reports a size for a turn far from the view.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40);
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const store = createStore();
    const view = render(
      <Provider store={store}>
        <Turn />
      </Provider>,
    );

    act(() => store.set(revealedCardAtom, messageReveal('asked', 'sc1')));
    expect(scrolled.mock.contexts).toEqual([view.getByTestId('start')]);
    expect(view.getByTestId('start').style.scrollMarginTop).toBe('0px');

    act(() => store.set(revealedCardAtom, messageReveal('replied', 'sc1')));
    expect(view.getByTestId('reply').style.scrollMarginTop).toBe('40px');
  });
});
