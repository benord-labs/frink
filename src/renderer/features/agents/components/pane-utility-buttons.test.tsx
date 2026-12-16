// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '../../../components/ui/tooltip';
import { newChatTerminalId } from '../../../lib/agent-chat/sentinel-ids';
import { chatPanelsAtomFamily, terminalDisplayModeAtom } from '../../../lib/atoms/side-panel-dock';
import { PaneUtilityButtons } from './pane-utility-buttons';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
});

type Props = ComponentProps<typeof PaneUtilityButtons>;

function renderButtons(props: Partial<Props>, mode: 'side-peek' | 'bottom' = 'side-peek') {
  const store = createStore();
  store.set(terminalDisplayModeAtom, mode);
  render(
    <Provider store={store}>
      <TooltipProvider>
        <PaneUtilityButtons
          panelKey="chat-1"
          showFileTree={false}
          canOpenTerminal={false}
          onToggleFileTree={vi.fn()}
          {...props}
        />
      </TooltipProvider>
    </Provider>,
  );
  return store;
}

function buttonLabels(): string[] {
  return screen.getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? '');
}

describe('PaneUtilityButtons', () => {
  it('collapses the panel toggles to one PanelRight in a single pane', () => {
    renderButtons({ canOpenChanges: true, canOpenTerminal: true });
    expect(buttonLabels()).toEqual(['Show panel']);
  });

  it('adds Files first in a split pane and the drawer toggle only in bottom mode', () => {
    renderButtons({ showFileTree: true, canOpenChanges: true, canOpenTerminal: true }, 'bottom');
    expect(buttonLabels()).toEqual(['Show files', 'Show terminal', 'Show panel']);
  });

  it('tints each button without a backdrop blur', () => {
    renderButtons({ showFileTree: true, canOpenTerminal: true }, 'bottom');
    for (const button of screen.getAllByRole('button')) {
      expect(button.parentElement).toHaveClass('rounded-md', 'bg-background/10');
      expect(button.parentElement?.className).not.toMatch(/backdrop-blur/);
    }
  });

  it('opens and closes the panel with a pressed state, and shows the changes dot only while closed', () => {
    const store = renderButtons({ canOpenChanges: true, hasChanges: true });
    const toggle = screen.getByRole('button', { name: /Show panel/ });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(toggle).toHaveAccessibleName('Show panel (This chat has changes)');

    fireEvent.click(toggle);
    expect(store.get(chatPanelsAtomFamily('chat-1')).open).toBe(true);
    const open = screen.getByRole('button', { name: 'Hide panel' });
    expect(open).toHaveAttribute('aria-pressed', 'true');
    expect(open.querySelector('.bg-amber-500')).toBeNull();
  });

  it('keeps the new-chat panel toggle inert until a chat exists, with the drawer toggle beside it', () => {
    const sentinel = newChatTerminalId(0);
    const store = renderButtons({ panelKey: sentinel, canOpenTerminal: true });
    const panel = screen.getByRole('button', { name: /first message/ });
    expect(panel).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(panel);
    expect(store.get(chatPanelsAtomFamily(sentinel)).open).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Show terminal' }));
    expect(store.get(chatPanelsAtomFamily(sentinel)).drawer).toBe(true);
  });
});
