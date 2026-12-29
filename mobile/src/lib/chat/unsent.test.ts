import { expect, it, vi } from 'vitest';
import type { KeyValue } from '../computer-store';
import type { PendingEntry } from './pending';

const KEY = 'phone\nchat\nsub';
const entry = (id: string, change: Partial<PendingEntry> = {}): PendingEntry => ({
  id,
  text: `Message ${id}`,
  attachments: [],
  kind: 'send',
  state: 'sending',
  ...change,
});

function disk(): KeyValue {
  const values = new Map<string, string>();
  return {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The app as just opened, with nothing in memory. */
async function launch(store: KeyValue, deviceIds = ['phone']) {
  vi.resetModules();
  const pending = await import('./pending');
  const { keepUnsent } = await import('./unsent');
  const stop = keepUnsent(store, deviceIds);
  await settle();
  return { ...pending, stop };
}

it('brings back what the computer never took, under its own id', async () => {
  const store = disk();
  const first = await launch(store);
  first.changePending(KEY, () => [
    entry('lost', { state: 'failed', error: 'Can’t reach your computer.' }),
    entry('leaving'),
    entry('taken', { state: 'sent' }),
  ]);
  await settle();

  const next = await launch(store);
  expect(next.readPending(KEY)).toEqual([
    entry('lost', { state: 'failed', error: 'Can’t reach your computer.' }),
    entry('leaving', { state: 'failed', error: 'Frink closed before this was delivered.' }),
  ]);
});

it('forgets a message once it is delivered or discarded', async () => {
  const store = disk();
  const first = await launch(store);
  first.changePending(KEY, () => [entry('a')]);
  await settle();
  first.changePending(KEY, (entries) => first.markSent(entries, 'a'));
  await settle();
  expect((await launch(store)).readPending(KEY)).toEqual([]);
});

it('drops those for a computer this iPhone no longer has', async () => {
  const store = disk();
  const first = await launch(store);
  first.changePending(KEY, () => [entry('a')]);
  await settle();
  expect((await launch(store, ['another'])).readPending(KEY)).toEqual([]);
  expect((await launch(store)).readPending(KEY)).toEqual([]);
});

it('starts empty when what is saved cannot be read', async () => {
  const store = disk();
  await store.set('frink.mobile.unsent.v1', '{"phone":[{"id":1}]}');
  expect((await launch(store)).readPending(KEY)).toEqual([]);
});
