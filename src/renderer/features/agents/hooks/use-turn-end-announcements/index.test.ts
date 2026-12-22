// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { Provider } from 'jotai';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TurnEndedPayload } from '../../../../../shared/types/turn-ended';
import type { WakeHoldChangedPayload } from '../../../../../shared/types/wake-hold';
import {
  desktopNotificationsEnabledAtom,
  soundNotificationsEnabledAtom,
} from '../../../../lib/atoms';
import * as chime from '../../../../lib/audio/play-chime';
import { appStore } from '../../../../lib/jotai-store';
import {
  agentsSubChatUnseenChangesAtom,
  agentsUnseenChangesAtom,
  selectedAgentChatIdAtom,
} from '../../atoms';
import { useAgentSubChatStore } from '../../stores/sub-chat-store';
import { useTurnEndAnnouncements } from './index';

type Request = { operation: { id: number; path: string } };
type Reply = { id: number; result: { type: 'data'; data: { json: object | null } } };
type Listener = (data?: TurnEndedPayload | Partial<WakeHoldChangedPayload>) => void;

// `lib/trpc` wires its ipc client at import time, so main is answered here, before the imports run.
const main = vi.hoisted(() => {
  const answers = new Map<string, object | null>();
  let reply: (message: Reply) => void = () => {};
  Object.assign(globalThis, {
    electronTRPC: {
      onMessage: (callback: (message: Reply) => void) => {
        reply = callback;
      },
      sendMessage: ({ operation }: Request) =>
        queueMicrotask(() =>
          reply({
            id: operation.id,
            result: { type: 'data', data: { json: answers.get(operation.path) ?? null } },
          }),
        ),
    },
  });
  return { answers };
});

const ended: TurnEndedPayload = {
  chatId: 'chat-1',
  subChatId: 'sub-1',
  held: false,
  failed: false,
  flow: false,
};
const waiting = { waitingOn: [{ id: 't', label: 'Command', description: '', stoppable: true }] };

describe('useTurnEndAnnouncements', () => {
  const listeners = new Map<string, Listener>();
  const showNotification = vi.fn();
  const playSound = vi.spyOn(chime, 'playSound');
  let focused = false;

  const mount = () =>
    renderHook(() => useTurnEndAnnouncements(), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(Provider, { store: appStore }, children),
    });
  const emit = (channel: string, ...data: Parameters<Listener>) =>
    act(async () => listeners.get(channel)?.(...data));
  const endWait = (endReason?: WakeHoldChangedPayload['endReason']) =>
    emit('socket:wake-hold-changed', {
      chatId: 'chat-1',
      subChatId: 'sub-1',
      held: false,
      endReason,
    });
  const outcome = () => ({
    sounds: playSound.mock.calls.map(([name]) => name),
    notifications: showNotification.mock.calls.map(([shown]) => shown.body),
    unread: [
      ...appStore.get(agentsUnseenChangesAtom),
      ...appStore.get(agentsSubChatUnseenChangesAtom),
    ],
  });
  const silent = { sounds: [], notifications: [], unread: [] };
  const finished = {
    sounds: ['turnComplete'],
    notifications: ['Finished working on "Fix the login page"'],
    unread: ['chat-1', 'sub-1'],
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    playSound.mockReset().mockResolvedValue();
    showNotification.mockReset();
    focused = false;
    vi.spyOn(document, 'hasFocus').mockImplementation(() => focused);
    main.answers.set('socket.listWakeHolds', []);
    main.answers.set('chats.getSubChat', { id: 'sub-1', name: 'Fix the login page' });
    appStore.set(soundNotificationsEnabledAtom, true);
    appStore.set(desktopNotificationsEnabledAtom, true);
    appStore.set(selectedAgentChatIdAtom, null);
    appStore.set(agentsUnseenChangesAtom, new Set<string>());
    appStore.set(agentsSubChatUnseenChangesAtom, new Set<string>());
    useAgentSubChatStore.setState({ chatId: null, activeSubChatId: null });
    Object.defineProperty(window, 'desktopApi', {
      configurable: true,
      value: {
        platform: 'darwin',
        showNotification,
        on: (channel: string, callback: Listener) => {
          listeners.set(channel, callback);
          return () => listeners.delete(channel);
        },
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'desktopApi', { configurable: true, value: undefined });
  });

  it('chimes, notifies by name and marks the chat unread when a turn main started ends', async () => {
    mount();
    await emit('socket:turn-ended', ended);
    expect(outcome()).toEqual(finished);
  });

  it('stays quiet when the person is already looking at the chat', async () => {
    focused = true;
    appStore.set(selectedAgentChatIdAtom, 'chat-1');
    useAgentSubChatStore.setState({ chatId: 'chat-1', activeSubChatId: 'sub-1' });
    mount();
    await emit('socket:turn-ended', ended);
    expect(outcome()).toEqual(silent);
  });

  it('follows the sound and notification settings as they are when the turn ends', async () => {
    mount();
    act(() => {
      appStore.set(soundNotificationsEnabledAtom, false);
      appStore.set(desktopNotificationsEnabledAtom, false);
    });
    await emit('socket:turn-ended', ended);
    expect(outcome()).toEqual({ ...silent, unread: finished.unread });
  });

  it('waits for the background work a turn left running, then announces it once', async () => {
    mount();
    await emit('socket:turn-ended', { ...ended, held: true });
    expect(outcome()).toEqual(silent);
    await endWait('wait-over');
    await endWait('wait-over');
    expect(outcome()).toEqual(finished);
  });

  it('never announces a wait the person stopped', async () => {
    mount();
    await emit('socket:turn-ended', { ...ended, held: true });
    await endWait();
    expect(outcome()).toEqual(silent);
  });

  it('notifies about a wait that was already running when the window loaded', async () => {
    const hold = { chatId: 'chat-1', subChatId: 'sub-1', pending: waiting, flow: false };
    main.answers.set('socket.listWakeHolds', [hold]);
    mount();
    await act(async () => {});
    await endWait('wait-over');
    expect(outcome()).toEqual(finished);
  });

  it('plays the failure sound, with no finished notification, for a turn that failed', async () => {
    mount();
    await emit('socket:turn-ended', { ...ended, failed: true });
    expect(outcome()).toEqual({ ...finished, sounds: ['failed'], notifications: [] });
  });

  it('only marks a Flow step unread, since its Flow announces the run', async () => {
    mount();
    await emit('socket:turn-ended', { ...ended, flow: true });
    expect(outcome()).toEqual({ ...silent, unread: finished.unread });
  });
});
