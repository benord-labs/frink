// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { activeOverlayAtom, selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { useBrowserFullScreen } from './use-browser-full-screen';

function setup() {
  const store = createStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return { store, wrapper };
}

afterEach(cleanup);

describe('useBrowserFullScreen', () => {
  it('enters and leaves without saving a preference', () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useBrowserFullScreen('chat', true), { wrapper });
    expect(result.current.fullScreen).toBe(false);
    act(() => result.current.toggle());
    expect(result.current.fullScreen).toBe(true);
    act(() => result.current.toggle());
    expect(result.current.fullScreen).toBe(false);
  });

  it('gives full screen to only one panel, including two panels for the same chat', () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        first: useBrowserFullScreen('chat', true),
        second: useBrowserFullScreen('chat', true),
      }),
      { wrapper },
    );
    act(() => result.current.first.toggle());
    expect(result.current.first.fullScreen).toBe(true);
    act(() => result.current.second.toggle());
    expect(result.current.first.fullScreen).toBe(false);
    expect(result.current.second.fullScreen).toBe(true);
    act(() => result.current.first.exit());
    expect(result.current.second.fullScreen).toBe(true);
  });

  it.each(['settings', 'app', 'flows', 'workqueue'] as const)(
    'ends for %s and stays ended on return',
    (overlay) => {
      const { wrapper, store } = setup();
      const { result } = renderHook(() => useBrowserFullScreen('chat', true), { wrapper });
      act(() => result.current.toggle());
      act(() => store.set(activeOverlayAtom, overlay));
      expect(result.current.fullScreen).toBe(false);
      act(() => result.current.toggle());
      act(() => store.set(activeOverlayAtom, null));
      expect(result.current.fullScreen).toBe(false);
    },
  );

  it('ends when navigation selects another chat', () => {
    const { wrapper, store } = setup();
    const { result } = renderHook(() => useBrowserFullScreen('chat', true), { wrapper });
    act(() => result.current.toggle());
    act(() => store.set(selectedAgentChatIdAtom, 'another-chat'));
    expect(result.current.fullScreen).toBe(false);
    act(() => store.set(selectedAgentChatIdAtom, null));
    expect(result.current.fullScreen).toBe(false);
  });

  it.each([
    { chatId: 'other-chat', hasPage: true, isPaneActive: true },
    { chatId: 'chat', hasPage: false, isPaneActive: true },
    { chatId: 'chat', hasPage: true, isPaneActive: false },
  ])('ends when the panel changes to %j', (next) => {
    const { wrapper } = setup();
    const initial = { chatId: 'chat', hasPage: true, isPaneActive: true };
    const { result, rerender } = renderHook(
      ({ chatId, hasPage, isPaneActive }) => useBrowserFullScreen(chatId, hasPage, isPaneActive),
      { wrapper, initialProps: initial },
    );
    act(() => result.current.toggle());
    rerender(next);
    expect(result.current.fullScreen).toBe(false);
    rerender(initial);
    expect(result.current.fullScreen).toBe(false);
  });

  it('cannot enter with no page, and can enter as its pane becomes active', () => {
    const { wrapper } = setup();
    const { result, rerender } = renderHook(
      ({ hasPage, active }) => useBrowserFullScreen('chat', hasPage, active),
      { wrapper, initialProps: { hasPage: false, active: false } },
    );
    act(() => result.current.toggle());
    rerender({ hasPage: true, active: false });
    expect(result.current.fullScreen).toBe(false);
    act(() => {
      result.current.toggle();
      rerender({ hasPage: true, active: true });
    });
    expect(result.current.fullScreen).toBe(true);
  });

  it('clears ownership when the chat or panel unmounts', () => {
    const { wrapper } = setup();
    const first = renderHook(() => useBrowserFullScreen('chat', true), { wrapper });
    act(() => first.result.current.toggle());
    first.unmount();
    const second = renderHook(() => useBrowserFullScreen('chat', true), { wrapper });
    expect(second.result.current.fullScreen).toBe(false);
    act(() => second.result.current.toggle());
    expect(second.result.current.fullScreen).toBe(true);
  });
});
