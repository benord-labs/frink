import { z } from 'zod';
import type { KeyValue } from './computer-store';

const DRAFTS = 'frink.mobile.drafts.v1';
/** A half-typed message is worth keeping; years of them are not. */
const MOST = 20;
const WAIT_MS = 400;
const schema = z.array(z.tuple([z.string(), z.string()]));

type Saved = z.infer<typeof schema>;
type Draft = { value: unknown; requestId: string };
export type DraftStore = { entries: Map<string, Draft>; listeners: Set<() => void> };
const words = z.string().refine((text) => text.trim() !== '');

async function read(store: KeyValue): Promise<Saved> {
  try {
    return schema.parse(JSON.parse((await store.get(DRAFTS)) ?? '[]'));
  } catch {
    return [];
  }
}

/** What is typed and not sent yet, the newest last. Choices, which are no words, are not kept. */
function typed(entries: DraftStore['entries']): Saved {
  return [...entries].flatMap(([key, { value }]): Saved => {
    const text = words.safeParse(value);
    return text.success ? [[key, text.data]] : [];
  });
}

/** Puts it last, as the newest: the one to keep when there are too many. */
export function setDraft({ entries }: DraftStore, key: string, draft: Draft) {
  entries.delete(key);
  entries.set(key, draft);
}

/** Keeps the typed words for when iOS ends the app. Brings back, once, those of computers that are
 * still paired. */
export function keepDrafts(
  drafts: DraftStore,
  disk: KeyValue,
  deviceIds: string[],
  newId: () => string,
) {
  const { entries, listeners } = drafts;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = read(disk).then((saved) => {
    for (const [key, value] of saved)
      // What was typed since the app opened stands.
      if (deviceIds.includes(key.split('\n')[0]) && !entries.get(key)?.value)
        setDraft(drafts, key, { value, requestId: newId() });
    listeners.forEach((listener) => listener());
  });
  function save() {
    clearTimeout(timer);
    timer = undefined;
    queue = queue
      .then(() => disk.set(DRAFTS, JSON.stringify(typed(entries).slice(-MOST))))
      // Best effort: they are still there until the app ends.
      .catch(() => undefined);
  }
  function changed() {
    clearTimeout(timer);
    timer = setTimeout(save, WAIT_MS);
  }
  listeners.add(changed);
  return {
    /** Saves at once what was typed a moment ago. */
    flush() {
      if (timer) save();
    },
    stop: () => listeners.delete(changed),
  };
}
