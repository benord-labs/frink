import { toast } from 'sonner';
import { afterEach, expect, it, vi } from 'vitest';
import { stopTurn } from '.';
import { activeListeners } from '../../../../../../lib/stores/active-transport-registry';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../../../lib/test-utils/fake-main');
  return installFakeMain();
});

const turn = { chatId: 'chat-1', subChatId: 'sub-1' };

afterEach(() => {
  activeListeners.clear();
  vi.restoreAllMocks();
});

it('leaves main alone when this window runs the turn', async () => {
  activeListeners.set(turn.subChatId, () => undefined);
  main.answer = vi.fn(async () => ({ success: true }));
  const stop = vi.fn();
  await stopTurn({ ...turn, stop });
  expect(stop).toHaveBeenCalledOnce();
  expect(main.answer).not.toHaveBeenCalled();
});

it('asks main to stop a turn it carries on, and says when that did not work', async () => {
  const says = vi.spyOn(toast, 'error');
  main.answer = vi.fn(async () => ({ success: true }));
  await stopTurn({ ...turn, stop: () => undefined });
  expect(main.answer).toHaveBeenCalledWith({ path: 'socket.sendStop', input: turn });
  expect(says).not.toHaveBeenCalled();

  main.answer = async () => ({ success: false, reason: 'It is over' });
  await stopTurn({ ...turn, stop: () => undefined });
  expect(says).toHaveBeenLastCalledWith(expect.any(String), { description: 'It is over' });

  main.answer = async () => Promise.reject(new Error('No answer'));
  await stopTurn({ ...turn, stop: () => undefined });
  expect(says).toHaveBeenLastCalledWith(expect.any(String), { description: 'No answer' });
});
