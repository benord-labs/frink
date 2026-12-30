// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { soundNotificationsEnabledAtom } from '@/lib/atoms';
import * as chime from '@/lib/audio/play-chime';
import { NOTICES, type Notice, type NoticeMessage } from '../../../../shared/types/notice';
import { NoticeStack } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

const tell = vi.fn<(message: NoticeMessage) => void>();
const playSound = vi.spyOn(chime, 'playSound');

function open({ soundOn = true } = {}) {
  const store = createStore();
  store.set(soundNotificationsEnabledAtom, soundOn);
  render(
    <Provider store={store}>
      <NoticeStack />
    </Provider>,
  );
}
const send = (...notices: Notice[]) => act(() => main.send(NOTICES, notices));
const notice = (title: string, more: Partial<Notice> = {}): Notice => ({
  id: title,
  title,
  body: 'Two orders came in',
  sound: 'turnComplete',
  ...more,
});

beforeEach(() => {
  Object.assign(window.desktopApi, { notice: tell });
  playSound.mockReset().mockResolvedValue();
});
afterEach(() => {
  cleanup();
  tell.mockReset();
});

it('says it is listening, then how tall the cards are', () => {
  open();
  expect(tell.mock.calls).toEqual([[{ kind: 'ready' }]]);
  send(notice('Stockroom'));
  expect(tell).toHaveBeenLastCalledWith({ kind: 'size', height: expect.any(Number) });
  expect(screen.getByRole('status')).toHaveTextContent('Two orders came in');
});

it('opens a card on a click, and closes it with its own button', async () => {
  open();
  send(notice('Stockroom', { help: 'Open System Settings' }), notice('Frink'));
  expect(screen.getByText('Open System Settings')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: /^Stockroom/ }));
  expect(tell).toHaveBeenLastCalledWith({ kind: 'open', id: 'Stockroom' });
  await userEvent.click(screen.getByRole('button', { name: 'Close: Frink' }));
  expect(tell).toHaveBeenLastCalledWith({ kind: 'close', id: 'Frink' });
});

it('plays the sound of each new card once', () => {
  open();
  const question = notice('Shall I?', { sound: 'needsYou' });
  send(question);
  send(notice('Already heard', { sound: false }), question);
  expect(playSound).toHaveBeenCalledExactlyOnceWith('needsYou');
});

it('stays silent when sounds are off', () => {
  open({ soundOn: false });
  send(notice('Stockroom'));
  expect(playSound).not.toHaveBeenCalled();
});

it('follows sounds being turned off and on in the settings, without playing a card again', () => {
  // What the browser tells this window when another one changes a setting.
  const change = (isOn: boolean) =>
    act(() => {
      const key = 'preferences:sound-notifications-enabled';
      const newValue = JSON.stringify(isOn);
      localStorage.setItem(key, newValue);
      dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }));
    });
  open();
  change(false);
  send(notice('Stockroom'));
  expect(playSound).not.toHaveBeenCalled();
  change(true);
  expect(playSound).not.toHaveBeenCalled();
  send(notice('Frink'), notice('Stockroom'));
  expect(playSound).toHaveBeenCalledOnce();
});
