import { expect, it, vi } from 'vitest';
import { createListeners } from './listen';

it('passes on the payload without the Electron event, and removes the very handler it registered', () => {
  const ipc = { on: vi.fn(), removeListener: vi.fn() };
  const callback = vi.fn();
  const unsubscribe = createListeners(ipc).listen('window:focus-change')(callback);
  const [channel, handler] = ipc.on.mock.calls[0];

  handler({ sender: 'electron' }, true);
  unsubscribe();

  expect(channel).toBe('window:focus-change');
  expect(callback.mock.calls).toEqual([[true]]);
  expect(ipc.removeListener.mock.calls).toEqual([[channel, handler]]);
});
