// What came first: a yes, or the words that could take it back. Counted, as a clock can be set back.

let last = 0;
export const moment = (): number => ++last;

/** When each message of the owner was first heard of. One that waits in a queue, or that the phone
 * sends again after a lost reply, comes by more than once. */
const heard = new Map<string, number>();

/** The moment the owner typed this message, however often and however late it comes by. */
export function typedAt(id: string | undefined): number {
  const at = (id !== undefined && heard.get(id)) || moment();
  if (id !== undefined) heard.set(id, at);
  return at;
}

/** When the owner typed their newest words in each chat, also while they wait in the queue there, and
 * the newest its agent has read. `steered` are words that may still not reach it. */
type Newest = { typed: number; read: number; steered: number };
const newest = new Map<string, Newest>();

function note(subChatId: string, kind: keyof Newest, at: number): void {
  const known = newest.get(subChatId) ?? { typed: 0, read: 0, steered: 0 };
  newest.set(subChatId, { ...known, [kind]: Math.max(known[kind], at) });
}

export const noteTyped = (subChatId: string, at: number): void => note(subChatId, 'typed', at);
export const noteRead = (subChatId: string, at: number): void => note(subChatId, 'read', at);
export const noteSteering = (subChatId: string, at: number): void => note(subChatId, 'steered', at);

/** What the owner typed for a running turn has reached it. */
export const noteSteered = (subChatId: string): void =>
  noteRead(subChatId, newest.get(subChatId)?.steered ?? 0);

/** When the owner typed the newest words that this chat's agent has read. */
export const readTypedAt = (subChatId: string): number => newest.get(subChatId)?.read ?? 0;

/** Whether the owner typed anything in this chat that its agent has not read. */
export function hasUnreadWords(subChatId: string): boolean {
  const { typed = 0, read = 0 } = newest.get(subChatId) ?? {};
  return typed > read;
}

export function forgetTyped(): void {
  for (const known of [heard, newest]) known.clear();
}
