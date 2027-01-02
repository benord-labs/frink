import { beforeEach, expect, it, vi } from 'vitest';
import type { KeyValue } from './computer-store';
import { keepDrafts, setDraft, type DraftStore } from './saved-drafts';

const CHAT = 'phone\nchat';
const values = new Map<string, string>();
const disk: KeyValue = {
  get: async (key) => values.get(key) ?? null,
  set: async (key, value) => void values.set(key, value),
  remove: async (key) => void values.delete(key),
};

/** The app as just opened; `type` is what the person then writes. */
async function launch(deviceIds = ['phone'], typedAlready?: string) {
  const store: DraftStore = { entries: new Map(), listeners: new Set() };
  if (typedAlready) setDraft(store, CHAT, { value: typedAlready, requestId: 'typed' });
  let ids = 0;
  const saved = keepDrafts(store, disk, deviceIds, () => `id-${ids++}`);
  await vi.advanceTimersByTimeAsync(0);
  return {
    ...saved,
    found: [...store.entries].map(([key, { value }]) => [key, value]),
    type(value: string | { model: string }, key = CHAT) {
      setDraft(store, key, { value, requestId: 'typed' });
      store.listeners.forEach((listener) => listener());
    },
  };
}
const later = () => vi.advanceTimersByTimeAsync(1_000);

beforeEach(() => {
  values.clear();
  vi.useFakeTimers();
});

it('brings half-typed words back after the app closed', async () => {
  const first = await launch();
  first.type('and the other');
  first.type('and the other page too');
  await later();
  expect((await launch()).found).toEqual([[CHAT, 'and the other page too']]);
});

it('saves at once when the app leaves the screen', async () => {
  const first = await launch();
  first.type('wait');
  first.flush();
  await vi.advanceTimersByTimeAsync(0);
  expect((await launch()).found).toEqual([[CHAT, 'wait']]);
});

it('forgets words once they are sent, and those for a computer that is gone', async () => {
  const first = await launch();
  first.type('hello');
  await later();
  expect((await launch(['another'])).found).toEqual([]);
  first.type('');
  await later();
  expect((await launch()).found).toEqual([]);
});

it('leaves what was typed before the saved words arrived', async () => {
  const first = await launch();
  first.type('old');
  await later();
  expect((await launch(['phone'], 'new')).found).toEqual([[CHAT, 'new']]);
});

it('saves words only', async () => {
  const first = await launch();
  first.type('  ', 'phone\nblank');
  first.type({ model: 'one' }, 'phone\nchoices');
  first.type(' hello ');
  await later();
  expect((await launch()).found).toEqual([[CHAT, ' hello ']]);
});

it('keeps the newest twenty, by when they were last typed in', async () => {
  const first = await launch();
  for (let index = 0; index < 25; index++) first.type('words', `phone\n${index}`);
  first.type('more words', 'phone\n0');
  await later();
  const { found } = await launch();
  expect(found).toHaveLength(20);
  expect(found.at(-1)).toEqual(['phone\n0', 'more words']);
});

it('saves nothing more once it is stopped', async () => {
  const first = await launch();
  await later();
  first.stop();
  first.type('too late');
  await later();
  expect((await launch()).found).toEqual([]);
});

it('starts empty when what was saved cannot be read', async () => {
  values.set('frink.mobile.drafts.v1', '{broken');
  expect((await launch()).found).toEqual([]);
});
