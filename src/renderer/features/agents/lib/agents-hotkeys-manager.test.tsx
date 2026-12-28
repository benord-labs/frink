// @vitest-environment happy-dom

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeOverlayAtom } from '@/lib/atoms';
import { goToOpenAtom } from '@/lib/atoms/agent-navigation-atoms';
import { getEditorTabCycleDirection } from '@/lib/code-editor/tabs';
import type { CustomHotkeysConfig } from '@/lib/hotkeys';
import { appStore } from '@/lib/jotai-store';
import { matchesHotkey, useAgentsHotkeys } from './agents-hotkeys-manager';

function HotkeysHarness(props: Parameters<typeof useAgentsHotkeys>[0]) {
  useAgentsHotkeys(props);
  return <div data-testid="hotkeys-harness" />;
}

function setPlatform(platform: 'darwin' | 'win32' | undefined) {
  Object.assign(window, { desktopApi: platform ? { platform } : undefined });
}

// Registry bindings are `cmd`, which means Cmd on macOS and Ctrl elsewhere; most suites here press Cmd.
beforeEach(() => setPlatform('darwin'));
afterEach(() => setPlatform(undefined));

describe('useAgentsHotkeys', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('triggers find-in-files with Cmd+Shift+G', () => {
    const activateFilesSidebarSearch = vi.fn();
    render(
      <HotkeysHarness
        canShowFilesSidebar={true}
        onBeforeAction={() => true}
        activateFilesSidebarSearch={activateFilesSidebarSearch}
      />,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true }));
    expect(activateFilesSidebarSearch).toHaveBeenCalledTimes(1);
  });

  it('opens Search files with Cmd+Shift+P only while it has a folder to search', () => {
    const setFileSearchDialogOpen = vi.fn();
    const harness = (canSearchFiles: boolean) => (
      <HotkeysHarness
        canShowFilesSidebar={true}
        canSearchFiles={canSearchFiles}
        setFileSearchDialogOpen={setFileSearchDialogOpen}
      />
    );
    const pressCmdShiftP = () =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'p', metaKey: true, shiftKey: true }),
      );
    const { rerender } = render(harness(false));

    pressCmdShiftP();
    expect(setFileSearchDialogOpen).not.toHaveBeenCalled();

    rerender(harness(true));
    pressCmdShiftP();
    expect(setFileSearchDialogOpen).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('opens Flows with Cmd+1 and Work Queue with Cmd+2, even while typing', async () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <input id="typing" />
        <HotkeysHarness />
      </Provider>,
    );
    const input = screen.getByRole('textbox');
    input.focus();

    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', code: 'Digit1', metaKey: true, bubbles: true }),
    );
    await waitFor(() => expect(store.get(activeOverlayAtom)).toBe('flows'));

    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: '2', code: 'Digit2', metaKey: true, bubbles: true }),
    );
    await waitFor(() => expect(store.get(activeOverlayAtom)).toBe('workqueue'));
  });

  describe('Cmd+K', () => {
    const press = (target: Element, init: KeyboardEventInit = {}) => {
      const chord = { key: 'k', code: 'KeyK', metaKey: true, bubbles: true, cancelable: true };
      const event = new KeyboardEvent('keydown', { ...chord, ...init });
      target.dispatchEvent(event);
      return event;
    };
    const isOpen = () => appStore.get(goToOpenAtom);
    beforeEach(() => appStore.set(goToOpenAtom, false));

    it('opens the Go to box from a message box and the code editor, and closes it again', () => {
      render(
        <>
          <HotkeysHarness />
          <div contentEditable suppressContentEditableWarning data-testid="message" />
          <div data-code-editor-panel="true">
            <textarea data-testid="code" />
          </div>
        </>,
      );
      for (const id of ['message', 'code']) {
        press(screen.getByTestId(id));
        expect(isOpen(), id).toBe(true);
        // Holding the keys down must not flash it open and shut.
        press(screen.getByTestId(id), { repeat: true });
        expect(isOpen(), id).toBe(true);
        press(screen.getByTestId(id));
        expect(isOpen(), id).toBe(false);
      }
    });

    it('leaves the keys to a terminal, which clears its screen', () => {
      render(
        <>
          <HotkeysHarness />
          <div className="xterm">
            <textarea data-testid="shell" />
          </div>
        </>,
      );
      expect(press(screen.getByTestId('shell')).defaultPrevented).toBe(false);
      expect(isOpen()).toBe(false);
    });

    it('waits for an open dialog or menu, but not for a popover', () => {
      render(<HotkeysHarness />);
      const layer = document.body.appendChild(document.createElement('div'));
      layer.dataset.state = 'open';
      for (const role of ['menu', 'listbox', 'dialog']) {
        layer.setAttribute('role', role);
        press(document.body);
        expect(isOpen(), role).toBe(false);
      }
      layer.dataset.popover = 'true';
      press(document.body);
      expect(isOpen()).toBe(true);
      layer.remove();
    });

    it('stays shut behind the welcome screen or a full-screen picture', () => {
      render(
        <>
          <HotkeysHarness />
          <div role="dialog" aria-modal="true" />
        </>,
      );
      press(document.body);
      expect(isOpen()).toBe(false);
    });
  });

  it('still triggers find-in-files while typing in an input', () => {
    const activateFilesSidebarSearch = vi.fn();
    render(
      <>
        <input id="typing" />
        <HotkeysHarness
          canShowFilesSidebar={true}
          activateFilesSidebarSearch={activateFilesSidebarSearch}
        />
      </>,
    );

    const input = document.getElementById('typing') as HTMLInputElement;
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true, bubbles: true }),
    );
    expect(activateFilesSidebarSearch).toHaveBeenCalledTimes(1);
  });

  it('routes Cmd+Shift+G to active split pane search', () => {
    const activateFilesSidebarSearch = vi.fn();
    const activateActivePaneFileSearch = vi.fn();
    render(
      <HotkeysHarness
        canShowFilesSidebar={true}
        isSplitActive={true}
        activateFilesSidebarSearch={activateFilesSidebarSearch}
        activateActivePaneFileSearch={activateActivePaneFileSearch}
      />,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true }));
    expect(activateActivePaneFileSearch).toHaveBeenCalledTimes(1);
    expect(activateFilesSidebarSearch).not.toHaveBeenCalled();
  });

  it('routes Cmd+F to editor find when target is inside code editor panel', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);

    const panel = document.createElement('div');
    panel.setAttribute('data-code-editor-panel', 'true');
    const child = document.createElement('div');
    panel.appendChild(child);
    document.body.appendChild(panel);

    child.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', metaKey: true, bubbles: true }));
    const editorFindEvent = dispatchSpy.mock.calls.find(
      ([event]) => (event as Event).type === 'editor:find',
    );
    expect(editorFindEvent).toBeTruthy();
  });

  it('triggers open branch picker with Cmd+Shift+B', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', metaKey: true, shiftKey: true }));
    const event = dispatchSpy.mock.calls.find(
      ([evt]) => (evt as Event).type === 'branches:open-picker',
    );
    expect(event).toBeTruthy();
  });

  it('triggers open branch picker while typing in an input (global hotkey)', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(
      <>
        <input id="typing" />
        <HotkeysHarness canShowFilesSidebar={true} />
      </>,
    );
    const input = document.getElementById('typing') as HTMLInputElement;
    input.focus();
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'b', metaKey: true, shiftKey: true, bubbles: true }),
    );
    const event = dispatchSpy.mock.calls.find(
      ([evt]) => (evt as Event).type === 'branches:open-picker',
    );
    expect(event).toBeTruthy();
  });

  it('dispatches one branch picker event per keydown', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', metaKey: true, shiftKey: true }));
    const branchOpenEvents = dispatchSpy.mock.calls.filter(
      ([evt]) => (evt as Event).type === 'branches:open-picker',
    );
    expect(branchOpenEvents).toHaveLength(1);
  });

  it('triggers open branch delete picker with Cmd+Shift+Backspace', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', metaKey: true, shiftKey: true }),
    );
    const event = dispatchSpy.mock.calls.find(
      ([evt]) => (evt as Event).type === 'branches:open-delete-picker',
    );
    expect(event).toBeTruthy();
  });

  it('dispatches one delete picker event per keydown', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Backspace', metaKey: true, shiftKey: true }),
    );
    const deleteEvents = dispatchSpy.mock.calls.filter(
      ([evt]) => (evt as Event).type === 'branches:open-delete-picker',
    );
    expect(deleteEvents).toHaveLength(1);
  });

  it('toggles archived chats with Cmd+Shift+A, even while typing in an input', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(
      <>
        <input id="typing" />
        <HotkeysHarness canShowFilesSidebar={true} />
      </>,
    );
    document.getElementById('typing')?.focus();

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, shiftKey: true }));

    const toggles = dispatchSpy.mock.calls.filter(
      ([evt]) => (evt as Event).type === 'sidebar:toggle-archived',
    );
    expect(toggles).toHaveLength(1);
  });

  // Archive is a soft delete, so it sits on a deliberate two-modifier chord rather than the
  // reflexive Cmd+W.
  it('archives the focused chat with Cmd+Shift+D while typing in the composer', () => {
    const archiveFocusedChat = vi.fn();
    render(
      <>
        <textarea data-testid="composer" />
        <HotkeysHarness canShowFilesSidebar={true} archiveFocusedChat={archiveFocusedChat} />
      </>,
    );
    const composer = screen.getByTestId('composer');
    composer.focus();

    const keydown = new KeyboardEvent('keydown', {
      key: 'D',
      metaKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    composer.dispatchEvent(keydown);

    expect(archiveFocusedChat).toHaveBeenCalledTimes(1);
    expect(keydown.defaultPrevented).toBe(true);
  });

  // Holding the chord auto-repeats keydown. A repeat must not archive whichever chat takes focus
  // after the first one is gone.
  it('archives once while Cmd+Shift+D is held', () => {
    const archiveFocusedChat = vi.fn();
    render(<HotkeysHarness canShowFilesSidebar={true} archiveFocusedChat={archiveFocusedChat} />);
    const held = { key: 'D', metaKey: true, shiftKey: true };

    window.dispatchEvent(new KeyboardEvent('keydown', held));
    window.dispatchEvent(new KeyboardEvent('keydown', { ...held, repeat: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { ...held, repeat: true }));

    expect(archiveFocusedChat).toHaveBeenCalledTimes(1);
  });

  // Cmd+W is "Close editor tab" (editor-close-tab), and Cmd+Shift+W closes the active pane.
  // Neither may archive, and Cmd+D alone must not either.
  it.each<[string, KeyboardEventInit]>([
    ['Cmd+W', { key: 'w', metaKey: true }],
    ['Cmd+Shift+W', { key: 'W', metaKey: true, shiftKey: true }],
    ['Cmd+D', { key: 'd', metaKey: true }],
  ])('does not archive on %s', (_label, init) => {
    const archiveFocusedChat = vi.fn();
    render(<HotkeysHarness canShowFilesSidebar={true} archiveFocusedChat={archiveFocusedChat} />);

    window.dispatchEvent(new KeyboardEvent('keydown', init));

    expect(archiveFocusedChat).not.toHaveBeenCalled();
  });

  it('does not toggle archived chats on Shift+A alone', () => {
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');
    render(<HotkeysHarness canShowFilesSidebar={true} />);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', shiftKey: true }));

    const toggles = dispatchSpy.mock.calls.filter(
      ([evt]) => (evt as Event).type === 'sidebar:toggle-archived',
    );
    expect(toggles).toHaveLength(0);
  });

  // Shortcut IDs are matched to action IDs by a derived map rather than a spelled-out
  // table, so a rebound shortcut must still reach its action -- and the default it
  // replaced must stop firing.
  it('honours a custom binding and drops the default it replaced', () => {
    const activateFilesSidebarSearch = vi.fn();
    render(
      <HotkeysHarness
        canShowFilesSidebar={true}
        activateFilesSidebarSearch={activateFilesSidebarSearch}
        customHotkeysConfig={{ version: 1, bindings: { 'find-in-files': 'cmd+alt+k' } }}
      />,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, altKey: true }));
    expect(activateFilesSidebarSearch).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true }));
    expect(activateFilesSidebarSearch).toHaveBeenCalledTimes(1);
  });

  // A null binding resolves to no hotkey, and Settings shows it unbound. The action's built-in
  // default must not come back as a fallback, least of all for a destructive action.
  it('does not run an action whose binding is unbound', () => {
    const archiveFocusedChat = vi.fn();
    const activateFilesSidebarSearch = vi.fn();
    render(
      <HotkeysHarness
        canShowFilesSidebar={true}
        archiveFocusedChat={archiveFocusedChat}
        activateFilesSidebarSearch={activateFilesSidebarSearch}
        customHotkeysConfig={{
          version: 1,
          bindings: { 'archive-agent': null, 'find-in-files': null },
        }}
      />,
    );

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', metaKey: true, shiftKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', ctrlKey: true, shiftKey: true }));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', metaKey: true, shiftKey: true }));

    expect(archiveFocusedChat).not.toHaveBeenCalled();
    expect(activateFilesSidebarSearch).not.toHaveBeenCalled();
  });
});

// =============================================================================
// matchesHotkey unit tests
// =============================================================================

function event(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', init);
}

describe('matchesHotkey – plus key', () => {
  // cmd+shift+plus: the renderer binding for zoom-in-grow-pane
  it('matches cmd+shift+plus when Shift is held (code=Equal)', () => {
    expect(
      matchesHotkey(
        event({ key: '+', code: 'Equal', metaKey: true, shiftKey: true }),
        'cmd+shift+plus',
      ),
    ).toBe(true);
  });

  it('does NOT match cmd+shift+plus when Shift is not held (code=Equal) — bug fix', () => {
    expect(
      matchesHotkey(
        event({ key: '=', code: 'Equal', metaKey: true, shiftKey: false }),
        'cmd+shift+plus',
      ),
    ).toBe(false);
  });

  // cmd+plus: would be used for a binding that doesn't require shift
  it('matches cmd+plus when Shift is not held (code=Equal)', () => {
    expect(
      matchesHotkey(event({ key: '=', code: 'Equal', metaKey: true, shiftKey: false }), 'cmd+plus'),
    ).toBe(true);
  });

  it('does NOT match cmd+plus when Shift is held (code=Equal)', () => {
    expect(
      matchesHotkey(event({ key: '+', code: 'Equal', metaKey: true, shiftKey: true }), 'cmd+plus'),
    ).toBe(false);
  });

  // cmd+alt+plus: the renderer binding for zoom-pane-in; UK workaround (alt clears shiftKey)
  it('matches cmd+alt+plus when Alt is held (code=Equal, UK-style key)', () => {
    expect(
      matchesHotkey(
        event({ key: '≠', code: 'Equal', metaKey: true, altKey: true, shiftKey: false }),
        'cmd+alt+plus',
      ),
    ).toBe(true);
  });

  it('matches cmd+alt+plus when Alt is held with standard + key', () => {
    expect(
      matchesHotkey(
        event({ key: '+', code: 'Equal', metaKey: true, altKey: true, shiftKey: false }),
        'cmd+alt+plus',
      ),
    ).toBe(true);
  });

  // Numpad
  it('matches cmd+shift+plus via NumpadAdd with Shift', () => {
    expect(
      matchesHotkey(
        event({ key: '+', code: 'NumpadAdd', metaKey: true, shiftKey: true }),
        'cmd+shift+plus',
      ),
    ).toBe(true);
  });

  it('does NOT match cmd+shift+plus via NumpadAdd without Shift', () => {
    expect(
      matchesHotkey(
        event({ key: '+', code: 'NumpadAdd', metaKey: true, shiftKey: false }),
        'cmd+shift+plus',
      ),
    ).toBe(false);
  });
});

describe('matchesHotkey – minus key', () => {
  // cmd+shift+minus: the renderer binding for zoom-out-shrink-pane
  it('matches cmd+shift+minus when Shift is held', () => {
    expect(
      matchesHotkey(
        event({ key: '_', code: 'Minus', metaKey: true, shiftKey: true }),
        'cmd+shift+minus',
      ),
    ).toBe(true);
  });

  it('does NOT match cmd+shift+minus when Shift is not held — bug fix', () => {
    expect(
      matchesHotkey(
        event({ key: '-', code: 'Minus', metaKey: true, shiftKey: false }),
        'cmd+shift+minus',
      ),
    ).toBe(false);
  });

  // cmd+minus: page-zoom-out (no shift)
  it('matches cmd+minus when Shift is not held', () => {
    expect(
      matchesHotkey(
        event({ key: '-', code: 'Minus', metaKey: true, shiftKey: false }),
        'cmd+minus',
      ),
    ).toBe(true);
  });

  it('does NOT match cmd+minus when Shift is held', () => {
    expect(
      matchesHotkey(event({ key: '_', code: 'Minus', metaKey: true, shiftKey: true }), 'cmd+minus'),
    ).toBe(false);
  });

  // cmd+alt+minus: the renderer binding for zoom-pane-out
  it('matches cmd+alt+minus when Alt is held', () => {
    expect(
      matchesHotkey(
        event({ key: '-', code: 'Minus', metaKey: true, altKey: true, shiftKey: false }),
        'cmd+alt+minus',
      ),
    ).toBe(true);
  });

  // Numpad
  it('matches cmd+shift+minus via NumpadSubtract with Shift', () => {
    expect(
      matchesHotkey(
        event({ key: '-', code: 'NumpadSubtract', metaKey: true, shiftKey: true }),
        'cmd+shift+minus',
      ),
    ).toBe(true);
  });

  it('does NOT match cmd+shift+minus via NumpadSubtract without Shift', () => {
    expect(
      matchesHotkey(
        event({ key: '-', code: 'NumpadSubtract', metaKey: true, shiftKey: false }),
        'cmd+shift+minus',
      ),
    ).toBe(false);
  });
});

// =============================================================================
// Editor tab cycling: global early binding + CodeEditorPanel fallback together
// =============================================================================

describe('editor tab cycling – global manager and panel fallback', () => {
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  /**
   * Mirrors CodeEditorPanel's wiring: a document capture listener that runs after
   * the manager's window capture listener and only acts on events inside the panel.
   */
  function setup(config: CustomHotkeysConfig, isMac: boolean) {
    setPlatform(isMac ? 'darwin' : 'win32');
    const cycles: number[] = [];
    const onCycle = (e: Event) => cycles.push((e as CustomEvent<number>).detail);
    window.addEventListener('editor:cycle-pane-group', onCycle);

    render(
      <>
        <div data-testid="panel">
          <textarea data-testid="monaco" />
        </div>
        <HotkeysHarness customHotkeysConfig={config} />
      </>,
    );
    const panel = document.querySelector('[data-testid="panel"]')!;
    const monaco = document.querySelector('[data-testid="monaco"]')!;
    const fallback = (e: KeyboardEvent) => {
      if (!panel.contains(e.target as Node)) return;
      const dir = getEditorTabCycleDirection(e, config, isMac);
      if (dir === null) return;
      e.preventDefault();
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('editor:cycle-pane-group', { detail: dir }));
    };
    document.addEventListener('keydown', fallback, true);

    const press = (init: KeyboardEventInit) =>
      monaco.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));
    const teardown = () => {
      document.removeEventListener('keydown', fallback, true);
      window.removeEventListener('editor:cycle-pane-group', onCycle);
    };
    return { cycles, press, teardown };
  }

  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('fires exactly once for the macOS default (no double cycle)', async () => {
    const { cycles, press, teardown } = setup({ version: 1, bindings: {} }, true);
    press({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true });
    await waitFor(() => expect(cycles).toEqual([1]));
    await settle();
    expect(cycles).toEqual([1]);
    teardown();
  });

  it('fires exactly once for Ctrl+Shift+[ on Windows/Linux (manager and fallback never both)', async () => {
    const { cycles, press, teardown } = setup({ version: 1, bindings: {} }, false);
    press({ key: '{', code: 'BracketLeft', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(cycles).toEqual([-1]));
    await settle();
    expect(cycles).toEqual([-1]);
    teardown();
  });

  it('after a rebind, the custom combo cycles once and the old default is inert', async () => {
    const config: CustomHotkeysConfig = {
      version: 1,
      bindings: { 'next-pane-group': 'cmd+alt+l' },
    };
    const { cycles, press, teardown } = setup(config, true);
    press({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true });
    await settle();
    expect(cycles).toEqual([]);
    press({ key: '¬', code: 'KeyL', metaKey: true, altKey: true });
    await waitFor(() => expect(cycles).toEqual([1]));
    await settle();
    expect(cycles).toEqual([1]);
    teardown();
  });

  it('an unbound action cycles nowhere', async () => {
    const config: CustomHotkeysConfig = { version: 1, bindings: { 'next-pane-group': null } };
    const { cycles, press, teardown } = setup(config, false);
    press({ key: '}', code: 'BracketRight', ctrlKey: true, shiftKey: true });
    press({ key: '}', code: 'BracketRight', metaKey: true, shiftKey: true });
    await settle();
    expect(cycles).toEqual([]);
    teardown();
  });
});

describe('useAgentsHotkeys on Windows and Linux', () => {
  beforeEach(() => setPlatform('win32'));
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const press = (target: EventTarget, init: KeyboardEventInit) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));

  it('opens file search with Ctrl+Shift+P, and Meta+Shift+P does nothing', async () => {
    const setFileSearchDialogOpen = vi.fn();
    render(
      <HotkeysHarness
        canShowFilesSidebar={true}
        canSearchFiles={true}
        onBeforeAction={() => true}
        setFileSearchDialogOpen={setFileSearchDialogOpen}
      />,
    );

    press(window, { key: 'P', code: 'KeyP', metaKey: true, shiftKey: true });
    await flush();
    expect(setFileSearchDialogOpen).not.toHaveBeenCalled();

    press(window, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(setFileSearchDialogOpen).toHaveBeenCalledWith(true));
  });

  it('leaves plain Ctrl chords to the terminal but still takes Ctrl+Shift chords there', async () => {
    const setActivePaneIndex = vi.fn();
    const setFileSearchDialogOpen = vi.fn();
    render(
      <>
        <div className="xterm">
          <textarea data-testid="terminal-input" />
        </div>
        <HotkeysHarness
          canShowFilesSidebar={true}
          canSearchFiles={true}
          onBeforeAction={() => true}
          isSplitActive={true}
          paneCount={2}
          activePaneIndex={1}
          setActivePaneIndex={setActivePaneIndex}
          setFileSearchDialogOpen={setFileSearchDialogOpen}
        />
      </>,
    );
    const terminal = screen.getByTestId('terminal-input');

    // Ctrl+[ is Escape in a shell; outside the terminal it is "previous pane".
    press(terminal, { key: '[', code: 'BracketLeft', ctrlKey: true });
    await flush();
    expect(setActivePaneIndex).not.toHaveBeenCalled();
    press(document.body, { key: '[', code: 'BracketLeft', ctrlKey: true });
    await waitFor(() => expect(setActivePaneIndex).toHaveBeenCalledWith(0));

    press(terminal, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(setFileSearchDialogOpen).toHaveBeenCalledWith(true));
  });

  it('leaves Ctrl+Shift+V to paste in a text field and toggles the editor layout elsewhere', async () => {
    const toggleEditorLayout = vi.fn();
    render(
      <>
        <textarea data-testid="chat-input" />
        <HotkeysHarness onBeforeAction={() => true} toggleEditorLayout={toggleEditorLayout} />
      </>,
    );

    const defaultPrevented = !press(screen.getByTestId('chat-input'), {
      key: 'V',
      code: 'KeyV',
      ctrlKey: true,
      shiftKey: true,
      cancelable: true,
    });
    await flush();
    expect(defaultPrevented).toBe(false);
    expect(toggleEditorLayout).not.toHaveBeenCalled();

    press(document.body, { key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(toggleEditorLayout).toHaveBeenCalledOnce());
  });
});

describe('matchesHotkey – AltGr', () => {
  const ctrlAlt0 = (altGraph: boolean) => ({
    key: altGraph ? '}' : '0',
    code: 'Digit0',
    metaKey: false,
    ctrlKey: true,
    shiftKey: false,
    altKey: true,
    getModifierState: (k: string) => altGraph && k === 'AltGraph',
  });

  it('does not treat AltGr typing (reported as Ctrl+Alt) as a Ctrl+Alt binding', () => {
    expect(matchesHotkey(ctrlAlt0(true), 'ctrl+alt+0')).toBe(false);
    expect(matchesHotkey(ctrlAlt0(false), 'ctrl+alt+0')).toBe(true);
  });
});
