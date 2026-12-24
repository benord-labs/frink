// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BriefSettings as Settings } from '../../../../../shared/types/brief';
import { trpc } from '../../../../lib/trpc';
import { BriefSettings } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const recordShortcut = vi.fn();

beforeEach(() => {
  recordShortcut.mockClear();
  Object.defineProperty(window, 'desktopApi', {
    value: { platform: 'darwin', brief: { recordShortcut } },
    configurable: true,
  });
});

/** The settings group over a real trpc client answering in-process. */
function renderSettings(initial: Partial<Settings> = {}) {
  let saved: Settings = {
    shortcut: 'Alt+Space',
    shortcutTaken: false,
    lookShortcut: 'Alt+Shift+Space',
    lookShortcutTaken: false,
    talkShortcut: 'Ctrl+Alt+V',
    talkShortcutTaken: false,
    plainWords: true,
    catchUp: true,
    ...initial,
  };
  const save = vi.fn<(patch: Partial<Settings>) => void>();
  const show = vi.fn();
  const client = trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            if (op.path === 'brief.saveSettings') {
              // SAFETY: the component's typed mutation is the only sender.
              const patch = op.input as Partial<Settings>;
              save(patch);
              saved = { ...saved, ...patch };
            }
            if (op.path === 'brief.show') show();
            observer.next({ result: { data: saved } });
            observer.complete();
          }),
    ],
  });
  render(
    <trpc.Provider client={client} queryClient={new QueryClient()}>
      <QueryClientProvider client={new QueryClient()}>
        <BriefSettings />
      </QueryClientProvider>
    </trpc.Provider>,
  );
  return { save, show };
}

function press(key: string, code: string, held: KeyboardEventInit) {
  fireEvent.keyDown(window, { key, code, ...held });
  fireEvent.keyUp(window, { key, code, ...held });
}

describe('BriefSettings', () => {
  it('records a new shortcut with the current one paused', async () => {
    const { save } = renderSettings();
    const change = await screen.findByRole('button', { name: /now Option\+Space/ });
    expect(change).toHaveTextContent('⌥Space');

    fireEvent.click(change);
    expect(recordShortcut).toHaveBeenLastCalledWith(true);
    fireEvent.keyDown(window, { key: 'Alt', altKey: true });
    press('∫', 'KeyB', { altKey: true });

    await waitFor(() => expect(save).toHaveBeenCalledWith({ shortcut: 'Alt+B' }));
    expect(recordShortcut).toHaveBeenLastCalledWith(false);
    expect(await screen.findByText('⌥B')).toBeInTheDocument();
  });

  it('refuses a key people type with, and says what to add', async () => {
    const { save } = renderSettings();
    fireEvent.click(await screen.findByRole('button', { name: /Change the shortcut/ }));
    press('/', 'Slash', {});

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Include Command, Option or Control',
    );
    expect(save).not.toHaveBeenCalled();
  });

  it('says when another app already uses the shortcut', async () => {
    renderSettings({ shortcutTaken: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('⌥Space is already used');
  });

  it('changes and turns off the picture shortcut on its own', async () => {
    const { save } = renderSettings({ lookShortcutTaken: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('⌥⇧Space is already used');
    fireEvent.click(screen.getByRole('button', { name: /Change the picture shortcut/ }));
    fireEvent.keyDown(window, { key: 'Control', ctrlKey: true });
    press('k', 'KeyK', { ctrlKey: true });
    await waitFor(() => expect(save).toHaveBeenCalledWith({ lookShortcut: 'Ctrl+K' }));

    fireEvent.click(screen.getByRole('button', { name: 'Turn the picture shortcut off' }));
    await waitFor(() => expect(save).toHaveBeenLastCalledWith({ lookShortcut: null }));
  });

  it('opens the brief, so it can be reached with no shortcut or menu', async () => {
    const { show } = renderSettings({ shortcut: null });
    fireEvent.click(await screen.findByRole('button', { name: 'Open the brief' }));
    await waitFor(() => expect(show).toHaveBeenCalledOnce());
  });

  it('turns the shortcut, the plain words and the catch-up off', async () => {
    const { save } = renderSettings();
    expect(await screen.findByText(/Claude reads the new replies/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Turn the shortcut off' }));
    expect(await screen.findByText('Not set')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: /plain words/ }));
    // Catch-ups follow that switch, so what they send changes with it.
    expect(await screen.findByText(/Nothing is sent to Claude/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: /Catch me up/ }));

    await waitFor(() =>
      expect(save.mock.calls).toEqual([
        [{ shortcut: null }],
        [{ plainWords: false }],
        [{ catchUp: false }],
      ]),
    );
  });
});
