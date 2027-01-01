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

/** When the owner typed their newest words in each chat: other than a yes, also while they wait in the
 * queue there, and the newest yes its agent has read. `steered` is a yes that may still not reach it. */
type Newest = { other: number; yes: number; steered: number };
const newest = new Map<string, Newest>();

function note(subChatId: string, kind: keyof Newest, at: number): void {
  const known = newest.get(subChatId) ?? { other: 0, yes: 0, steered: 0 };
  newest.set(subChatId, { ...known, [kind]: Math.max(known[kind], at) });
}

export const noteOther = (subChatId: string, at: number): void => note(subChatId, 'other', at);
export const noteYes = (subChatId: string, at: number): void => note(subChatId, 'yes', at);
export const noteSteering = (subChatId: string, at: number): void => note(subChatId, 'steered', at);

/** What the owner typed for a running turn has reached it. */
export const noteSteered = (subChatId: string): void =>
  noteYes(subChatId, newest.get(subChatId)?.steered ?? 0);

/** When the owner typed the newest yes that this chat's agent has read. */
export const yesTypedAt = (subChatId: string): number => newest.get(subChatId)?.yes ?? 0;

/** Whether the owner typed anything else in this chat after the yes its agent has read. */
export function isYesOver(subChatId: string): boolean {
  const { other = 0, yes = 0 } = newest.get(subChatId) ?? {};
  return other > yes;
}

export function forgetTyped(): void {
  for (const known of [heard, newest]) known.clear();
}
