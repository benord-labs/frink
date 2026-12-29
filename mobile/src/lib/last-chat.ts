import { z } from 'zod';
import type { PendingEntry } from './chat/pending';
import type { KeyValue } from './computer-store';

/** The conversation last on screen for one computer, reopened when the app launches. */
const schema = z.object({ id: z.string(), subChatId: z.string().optional() });
export type LastChat = z.infer<typeof schema>;

const keyFor = (deviceId: string) => `frink.mobile.last-chat.v1.${deviceId}`;

export async function readLastChat(store: KeyValue, deviceId: string): Promise<LastChat | null> {
  try {
    const parsed = schema.safeParse(JSON.parse((await store.get(keyFor(deviceId))) ?? 'null'));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Best effort: a failed save only means the next launch opens the chat list. */
export async function saveLastChat(store: KeyValue, deviceId: string, chat: LastChat | null) {
  try {
    if (chat) await store.set(keyFor(deviceId), JSON.stringify(chat));
    else await store.remove(keyFor(deviceId));
  } catch {}
}

/** Applies saves in the order they were made, so a slow save never lands after a later one. */
export function lastChatSaver(store: KeyValue) {
  let queue = Promise.resolve();
  return (deviceId: string, chat: LastChat | null) => {
    queue = queue.then(() => saveLastChat(store, deviceId, chat));
    return queue;
  };
}

const UNSENT = 'frink.mobile.unsent.v1';
const unsentSchema: z.ZodType<Record<string, PendingEntry[]>> = z.record(
  z.string(),
  z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      attachments: z.array(
        z.object({ id: z.string(), name: z.string(), kind: z.enum(['image', 'file']) }),
      ),
      kind: z.enum(['send', 'steer']),
      state: z.enum(['sending', 'sent', 'failed']),
      error: z.string().optional(),
      markers: z.number().optional(),
    }),
  ),
);

/** The messages no computer took before the app closed, by chat; none when they can't be read. */
export async function readUnsent(store: KeyValue): Promise<Record<string, PendingEntry[]>> {
  try {
    return unsentSchema.parse(JSON.parse((await store.get(UNSENT)) ?? '{}'));
  } catch {
    return {};
  }
}

export const saveUnsent = (store: KeyValue, unsent: string) => store.set(UNSENT, unsent);
