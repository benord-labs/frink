import { EventEmitter } from 'node:events';
import { z } from 'zod';
import type { MessageSendPayload } from '../../client';
import { typedIn } from '../../execution/message-provenance/origin';

/** A renderer broadcast seen in-process; `subChatId` is null when the payload names none. */
export type LiveChatEvent = {
  channel: string;
  subChatId: string | null;
  /** What the owner typed, in `OWNER_WROTE` and `TURN_SENT`. */
  wrote?: string;
  /** The same message keeps it: first as it waits, then as it starts its turn. */
  id?: string;
};
type LiveChatListener = (event: LiveChatEvent) => void;

/** A message started a turn, whoever sent it. Only in this process: no window hears it. */
export const TURN_SENT = 'turn:sent';
/** The owner's words joined a running turn. Only in this process too. */
export const TURN_STEERED = 'turn:steered';
/** The owner wrote while a turn ran, whether the agent can read it now or it waits in the queue. Only
 * in this process too. */
export const OWNER_WROTE = 'owner:wrote';
/** What the owner wrote waits no longer: it was sent, steered, or taken out of the queue. Only in this
 * process too. */
export const WAIT_OVER = 'owner:wait-over';

const payloadSchema = z.object({
  subChatId: z.string().optional(),
  wrote: z.string().optional().catch(undefined),
  id: z.string().optional().catch(undefined),
});
const emitter = new EventEmitter<{ chat: [LiveChatEvent] }>();

/** Repeats a renderer broadcast to in-process listeners, such as phones watching a chat. */
export function emitLiveChatEvent<Payload>(channel: string, payload: Payload): void {
  if (!emitter.listenerCount('chat')) return;
  const { subChatId, wrote, id } = payloadSchema.safeParse(payload).data ?? {};
  emitter.emit('chat', {
    channel,
    subChatId: subChatId || null,
    ...(wrote !== undefined && { wrote }),
    ...(id !== undefined && { id }),
  });
}

/** A turn began, with what a person typed to start it, if anyone did. */
export function turnSent(payload: MessageSendPayload): void {
  emitLiveChatEvent(TURN_SENT, { subChatId: payload.subChatId, ...typedIn(payload) });
}

/** A turn is asked for, which can take a while to begin. What a person typed counts from now on. */
export function turnAsked(payload: MessageSendPayload): void {
  const words = typedIn(payload);
  if (words) ownerWrote(payload.subChatId, words.wrote, words.id);
}

/** That turn did not begin. */
export function turnFailed(payload: MessageSendPayload): void {
  const words = typedIn(payload);
  if (words) waitOver(payload.subChatId, words.id);
}

export const waitOver = (subChatId: string, id: string): void =>
  emitLiveChatEvent(WAIT_OVER, { subChatId, id });

/** Tells the rest of Frink what the owner wrote before any agent has read it. With an `id` it starts a
 * turn of its own later, under that id. */
export function ownerWrote(subChatId: string, wrote: string, id?: string): void {
  emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote, id });
}

export function onLiveChatEvent(listener: LiveChatListener): () => void {
  emitter.on('chat', listener);
  return () => emitter.off('chat', listener);
}
