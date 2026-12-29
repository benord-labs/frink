import { expect, it } from 'vitest';
import type { SharedPayload } from '@frink/shared/types/remote/mobile-share';
import type { KeyValue } from '../computer-store';
import { shareInbox, WAITING_MAX, type SharedPhoto } from './inbox';

const link = (id: number): SharedPayload[] => [
  { shareType: 'url', value: `https://market.example/item/${id}` },
];
const photo = (name: string): SharedPayload[] => [
  { shareType: 'image', value: `file:///group/${name}` },
];

/** An iPhone with its storage and the place the extension writes to; `launch` starts the app. */
function phone() {
  const values = new Map<string, string>();
  const store: KeyValue = {
    get: async (key) => values.get(key) ?? null,
    set: async (key, value) => void values.set(key, value),
    remove: async (key) => void values.delete(key),
  };
  const slot: SharedPayload[] = [];
  const told: string[] = [];
  const world = {
    values,
    slot,
    active: true,
    told,
    copyPhoto: async (uri: string): Promise<SharedPhoto | null> => ({
      uri: `file:///own${uri.slice(uri.lastIndexOf('/'))}`,
      name: 'photo.jpg',
    }),
  };
  let ids = 0;
  const launch = () =>
    shareInbox({
      store,
      slot: { read: () => world.slot, clear: () => void (world.slot = []) },
      copyPhoto: (uri) => world.copyPhoto(uri),
      newId: () => `share-${ids++}`,
      isActive: () => world.active,
      tell: (title) => void world.told.push(title),
    });
  return { world, launch };
}
const texts = (inbox: ReturnType<typeof shareInbox>) => inbox.waiting().map(({ text }) => text);

it('takes a share once, however often it looks', async () => {
  const { world, launch } = phone();
  world.slot = link(1);
  const inbox = launch();
  await Promise.all([inbox.take(), inbox.take()]);
  await inbox.take();
  expect(texts(inbox)).toEqual(['https://market.example/item/1']);
  expect(world.slot).toEqual([]);
});

it('knows a share again when its keys come in another order, as they do from iOS', async () => {
  const { world, launch } = phone();
  let share = photo('lamp.heic');
  let looks = 0;
  Object.defineProperty(world, 'slot', {
    get: () => {
      looks++;
      return share.map(({ shareType, value }) =>
        looks % 2 ? { value, shareType } : { shareType, value },
      );
    },
    set: (next) => (share = next),
  });
  const inbox = launch();
  await inbox.take();
  await inbox.take();
  expect(inbox.waiting()).toHaveLength(1);
  expect(share).toEqual([]);
});

it('keeps every share, oldest first, also after iOS ended the app', async () => {
  const { world, launch } = phone();
  const inbox = launch();
  for (const id of [1, 2, 3]) {
    world.slot = link(id);
    await inbox.take();
  }
  inbox.placed(['share-0']);
  await inbox.take();
  const next = launch();
  await next.take();
  expect(texts(next)).toEqual(['https://market.example/item/2', 'https://market.example/item/3']);
});

it('leaves the slot alone in the background, and does not take the same share again later', async () => {
  const { world, launch } = phone();
  world.slot = link(1);
  world.active = false;
  const inbox = launch();
  await inbox.take();
  expect(world.slot).toEqual(link(1));
  inbox.placed(['share-0']);
  world.active = true;
  await inbox.take();
  const next = launch();
  await next.take();
  expect([texts(inbox), texts(next), world.slot]).toEqual([[], [], []]);
});

it('takes the same link again when it is shared again', async () => {
  const { world, launch } = phone();
  const inbox = launch();
  for (let time = 0; time < 2; time++) {
    world.slot = link(1);
    await inbox.take();
  }
  expect(inbox.waiting()).toHaveLength(2);
});

it('does not lose a share that arrives while photos are copied', async () => {
  const { world, launch } = phone();
  world.slot = photo('lamp.heic');
  const copy = world.copyPhoto;
  world.copyPhoto = async (uri) => {
    world.slot = link(2);
    return copy(uri);
  };
  const inbox = launch();
  await inbox.take();
  expect(inbox.waiting()).toMatchObject([
    { text: '', photos: [{ uri: 'file:///own/lamp.heic' }] },
    { text: 'https://market.example/item/2', photos: [] },
  ]);
  expect(world.slot).toEqual([]);
});

it('says so when a share holds nothing it can use', async () => {
  const { world, launch } = phone();
  const inbox = launch();
  world.slot = [{ shareType: 'url', value: 'javascript:alert(1)' }];
  await inbox.take();
  world.copyPhoto = async () => null;
  world.slot = photo('broken.jpg');
  await inbox.take();
  expect(world.told).toEqual(['Frink can’t take that', 'Couldn’t read that photo']);
  expect([inbox.waiting(), world.slot]).toEqual([[], []]);
});

it('holds only so many', async () => {
  const { world, launch } = phone();
  const inbox = launch();
  for (let id = 0; id <= WAITING_MAX; id++) {
    world.slot = link(id);
    await inbox.take();
  }
  expect(inbox.waiting()).toHaveLength(WAITING_MAX);
  expect(world.told).toEqual(['That’s a lot of shares']);
});

it('starts empty when what it kept, or the slot, cannot be read', async () => {
  const { world, launch } = phone();
  world.values.set('frink.mobile.shared.v1', '{"shares":7}');
  const inbox = launch();
  Object.defineProperty(world, 'slot', {
    get: () => {
      throw new Error('no app group');
    },
  });
  await inbox.take();
  expect(inbox.waiting()).toEqual([]);
});
