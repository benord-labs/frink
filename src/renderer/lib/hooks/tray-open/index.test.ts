// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import type { TrayTarget } from '../../../../shared/types/tray';
import { revealedCardAtom } from '../../agent-chat/agents/reveal-card';
import {
  activeOverlayAtom,
  agentsSettingsDialogActiveTabAtom,
  agentsSettingsDialogOpenAtom,
} from '../../atoms';
import { routeTrayTarget, useTrayOpen } from '.';

function setup(overrides: { isMobile?: boolean; isSplitActive?: boolean } = {}) {
  const route = {
    isMobile: false,
    isSplitActive: false,
    fillActivePane: vi.fn(),
    selectChat: vi.fn(),
    ...overrides,
  };
  const destinations = {
    leaveOverlays: vi.fn(),
    openPage: vi.fn(),
    openSettings: vi.fn(),
    revealMessage: vi.fn(),
  };
  return { route, destinations };
}

describe('routeTrayTarget', () => {
  it('leaves any overlay and selects the chat in a single view', () => {
    const { route, destinations } = setup();

    routeTrayTarget({ chatId: 'a', subChatId: 'a1' }, route, destinations);

    expect(destinations.leaveOverlays).toHaveBeenCalled();
    expect(route.selectChat).toHaveBeenCalledWith('a');
    expect(route.fillActivePane).not.toHaveBeenCalled();
    expect(destinations.revealMessage).not.toHaveBeenCalled();
  });

  it('opens the chat at the reply a brief line came from', () => {
    const { route, destinations } = setup();

    routeTrayTarget({ chatId: 'a', subChatId: 'a1', messageId: 'm7' }, route, destinations);

    expect(route.selectChat).toHaveBeenCalledWith('a');
    expect(destinations.revealMessage).toHaveBeenCalledWith('m7', 'a1');
  });

  it('shows the chat in the active pane when split view is on', () => {
    const { route, destinations } = setup({ isSplitActive: true });

    routeTrayTarget({ chatId: 'a' }, route, destinations);

    expect(route.fillActivePane).toHaveBeenCalledWith('a');
    expect(route.selectChat).not.toHaveBeenCalled();
  });

  it('selects the chat on a narrow window even when panes are open', () => {
    const { route, destinations } = setup({ isSplitActive: true, isMobile: true });

    routeTrayTarget({ chatId: 'a' }, route, destinations);

    expect(route.selectChat).toHaveBeenCalledWith('a');
  });

  it.each(['workqueue', 'bot'] as const)(
    'opens the %s page for waits that are not one chat',
    (view) => {
      const { route, destinations } = setup();

      routeTrayTarget({ view }, route, destinations);

      expect(destinations.openPage).toHaveBeenCalledWith(view);
      expect(destinations.leaveOverlays).not.toHaveBeenCalled();
      expect(route.selectChat).not.toHaveBeenCalled();
    },
  );
});

describe('useTrayOpen', () => {
  it('follows menu bar clicks sent from the main process until unmounted', () => {
    let deliver: ((target: TrayTarget) => void) | undefined;
    const unsubscribe = vi.fn();
    Object.defineProperty(window, 'desktopApi', {
      configurable: true,
      value: {
        onTrayOpen: (callback: (target: TrayTarget) => void) => {
          deliver = callback;
          return unsubscribe;
        },
      },
    });
    const { route } = setup();
    const { unmount } = renderHook(() => useTrayOpen(route));

    deliver?.({ chatId: 'a' });
    deliver?.({ view: 'workqueue' });
    expect(getDefaultStore().get(activeOverlayAtom)).toBe('workqueue');
    deliver?.({ view: 'voice-settings' });
    unmount();

    expect(route.selectChat).toHaveBeenCalledWith('a');
    expect(getDefaultStore().get(agentsSettingsDialogOpenAtom)).toBe(true);
    expect(getDefaultStore().get(agentsSettingsDialogActiveTabAtom)).toBe('voice');
    expect(unsubscribe).toHaveBeenCalled();
  });

  it.each(['workqueue', 'bot'])('opens %s once when a reopened window carries it', (view) => {
    getDefaultStore().set(activeOverlayAtom, null);
    window.history.replaceState(null, '', `/?view=${view}`);
    const { route } = setup();

    renderHook(() => useTrayOpen(route));

    expect(getDefaultStore().get(activeOverlayAtom)).toBe(view);
    expect(window.location.search).toBe('');
  });

  it('goes to the reply a reopened window carries in its URL, once', () => {
    window.history.replaceState(null, '', '/?chat=a&tab=a1&message=m7');
    const { route } = setup();

    renderHook(() => useTrayOpen(route));

    const asked = { anchorId: 'm7', subChatId: 'a1' };
    expect(getDefaultStore().get(revealedCardAtom)).toMatchObject(asked);
    expect(window.location.search).toBe('?chat=a');
  });

  it('opens the AI accounts, in an open window and in a reopened one', () => {
    let deliver: ((target: TrayTarget) => void) | undefined;
    const onTrayOpen = (callback: (target: TrayTarget) => void) => {
      deliver = callback;
      return () => undefined;
    };
    Object.defineProperty(window, 'desktopApi', { configurable: true, value: { onTrayOpen } });
    const store = getDefaultStore();
    store.set(agentsSettingsDialogActiveTabAtom, 'preferences');
    const { unmount } = renderHook(() => useTrayOpen(setup().route));
    deliver?.({ view: 'accounts' });
    expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
    unmount();

    store.set(agentsSettingsDialogActiveTabAtom, 'preferences');
    window.history.replaceState(null, '', '/?view=accounts');
    renderHook(() => useTrayOpen(setup().route));
    expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
  });
});
