import {
  savedSharesSchema,
  type SavedShares,
  type Share,
  type SharedPayload,
} from '@frink/shared/types/remote/mobile-share';
import type { KeyValue } from '../computer-store';
import { readShare } from './read';

const KEY = 'frink.mobile.shared.v1';
/** How many shares wait for a chat at most. */
export const WAITING_MAX = 20;

export type SharedPhoto = Share['photos'][number];

/** Where the share extension leaves the latest share. The next one replaces it. */
export type ShareSlot = { read: () => SharedPayload[]; clear: () => void };

type Dependencies = {
  store: KeyValue;
  slot: ShareSlot;
  /** A copy of our own of a shared photo, or null when it can't be read. */
  copyPhoto: (uri: string) => Promise<SharedPhoto | null>;
  newId: () => string;
  /** Clearing the slot also deletes files, so only while no extension can be writing them. */
  isActive: () => boolean;
  tell: (title: string, message: string) => void;
};

async function readSaved(store: KeyValue): Promise<SavedShares> {
  try {
    return savedSharesSchema.parse(JSON.parse((await store.get(KEY)) ?? ''));
  } catch {
    return { taken: null, shares: [] };
  }
}

/** Tells one share from the next. iOS gives the same one with its keys in another order each time. */
const markOf = (payloads: SharedPayload[]) =>
  JSON.stringify(payloads.map(({ shareType, value }) => [shareType, value]));

/** Shares that wait for a chat to open. Each is taken from the extension once, and kept when iOS
 *  ends the app, until it is in a message box. */
export function shareInbox({ store, slot, copyPhoto, newId, isActive, tell }: Dependencies) {
  let saved: SavedShares = { taken: null, shares: [] };
  const listeners = new Set<() => void>();
  let queue = readSaved(store).then((read) => change(read));
  let writes = Promise.resolve();

  function change(next: SavedShares) {
    saved = next;
    listeners.forEach((listener) => listener());
  }
  function save(next: SavedShares) {
    change(next);
    writes = writes
      .then(() => store.set(KEY, JSON.stringify(saved)))
      // Best effort: they are still here until the app ends.
      .catch(() => undefined);
    return writes;
  }

  async function open(payloads: SharedPayload[]): Promise<Share | null> {
    const { text, photos } = readShare(payloads);
    const copies = (await Promise.all(photos.map(copyPhoto))).filter((photo) => photo !== null);
    if (copies.length < photos.length)
      tell('Couldn’t read that photo', 'Try a screenshot of it instead.');
    else if (!text && !photos.length)
      tell('Frink can’t take that', 'Share a link, some words or a photo.');
    return text || copies.length ? { id: newId(), text, photos: copies } : null;
  }

  async function takeLatest(): Promise<void> {
    const payloads = slot.read();
    if (!payloads.length) return;
    const mark = markOf(payloads);
    if (mark !== saved.taken) {
      const isFull = saved.shares.length >= WAITING_MAX;
      if (isFull) tell('That’s a lot of shares', 'Send the ones that wait, then share this again.');
      const share = isFull ? null : await open(payloads);
      await save({ taken: mark, shares: share ? [...saved.shares, share] : saved.shares });
    }
    if (!isActive()) return;
    // Another one may have replaced it while the photos were copied.
    if (markOf(slot.read()) !== mark) return takeLatest();
    slot.clear();
    await save({ ...saved, taken: null });
  }

  return {
    /** Brings in what the extension left, if anything. Safe to call at any time and twice. */
    take(): Promise<void> {
      queue = queue.then(takeLatest).catch(() => undefined);
      return queue;
    },
    /** Oldest first. */
    waiting: () => saved.shares,
    /** Those now in a message box. */
    placed(ids: string[]) {
      void save({ ...saved, shares: saved.shares.filter(({ id }) => !ids.includes(id)) });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
