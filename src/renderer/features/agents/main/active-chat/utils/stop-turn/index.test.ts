import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { interruptTurn, stopTurn } from '.';
import { activeListeners } from '../../../../../../lib/stores/active-transport-registry';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../../../lib/test-utils/fake-main');
  return installFakeMain();
});

const turn = { chatId: 'chat-1', subChatId: 'sub-1' };
const stopsStarted = { path: 'subAgents.stopStartedBy', input: { subChatId: 'sub-1' } };
const says = () => vi.spyOn(toast, 'error');

beforeEach(() => {
  main.answer = vi.fn(async () => ({ success: true }));
});

afterEach(() => {
  activeListeners.clear();
  vi.restoreAllMocks();
});

it('leaves main alone when this window runs the turn', async () => {
  activeListeners.set(turn.subChatId, () => undefined);
  const stop = vi.fn();
  await interruptTurn({ ...turn, stop });
  expect(stop).toHaveBeenCalledOnce();
  expect(main.answer).not.toHaveBeenCalled();
});

it('asks main to stop a turn it carries on, and says when that did not work', async () => {
  const error = says();
  await interruptTurn({ ...turn, stop: () => undefined });
  expect(main.answer).toHaveBeenCalledExactlyOnceWith({ path: 'socket.sendStop', input: turn });
  expect(error).not.toHaveBeenCalled();

  main.answer = async () => ({ success: false, reason: 'It is over' });
  await interruptTurn({ ...turn, stop: () => undefined });
  expect(error).toHaveBeenLastCalledWith(expect.any(String), { description: 'It is over' });

  main.answer = async () => Promise.reject(new Error('No answer'));
  await interruptTurn({ ...turn, stop: () => undefined });
  expect(error).toHaveBeenLastCalledWith(expect.any(String), { description: 'No answer' });
});

it('stops the sub-agents too when the owner presses Stop, and says when that did not work', async () => {
  activeListeners.set(turn.subChatId, () => undefined);
  const error = says();
  await stopTurn({ ...turn, stop: () => undefined });
  expect(main.answer).toHaveBeenCalledExactlyOnceWith(stopsStarted);
  expect(error).not.toHaveBeenCalled();

  main.answer = async () => Promise.reject(new Error('No answer'));
  await stopTurn({ ...turn, stop: () => undefined });
  expect(error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('sub-agents'), {
    description: 'No answer',
  });
});
