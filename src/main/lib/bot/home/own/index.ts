import { AsyncLocalStorage } from 'node:async_hooks';
import { TRPCError } from '@trpc/server';
import log from 'electron-log';
import { createId } from '../../../db/utils';
import { botHost } from '../../host';
import { botChanged, cancelJob, MOVED_ON } from '../../runner';
import { type BotJobRow, freeKey, insertJob, jobsIn, moveJob } from '../../store';
import { newestFromOwner, noteShown, saidSince, spend } from '../consent';
import { readProfile } from '../store';

// What the bot itself needs a yes for stands on a card, beside what apps ask. Frink writes it from what
// it would do, so the owner never goes by how the bot puts it, and the button does just that.

/** What the card says. The reader of a typed answer goes by these words as well. */
export type Card = {
  /** What a yes does, as in "Look there again. Shall I?" */
  title: string;
  /** All there is to know of it. */
  words: string;
  /** Said in the chat once the button did it. */
  done: string;
  /** Nothing could stop it afterwards, and typed or spoken words can be misread: only the button is a
   * yes. */
  isButtonOnly?: boolean;
};

type Held = Card & { key: string; doIt: () => Promise<string> };

/** By the id of the card. Kept in memory: after a restart the bot has to ask anew. */
const held = new Map<string, Held>();
/** What the button was pressed for, while it is done. */
const allowed = new Set<string>();
/** What the button did, with the owner's newest message then. */
const pressed = new Map<string, string | undefined>();

/** The tool call that asks: a yes on the card makes the very same one again. */
type Call = { again: () => Promise<string>; agreed?: Card };
const calls = new AsyncLocalStorage<Call>();

/** Makes a call of the bot's that may have to ask the owner first. */
export function asCall(run: () => string | Promise<string>): Promise<string> {
  const again = (): Promise<string> => {
    const call: Call = { again };
    return calls.run(call, async () => {
      const said = await run();
      if (call.agreed) tellDone(call.agreed);
      return said;
    });
  };
  return again();
}

export const isOwnAsk = ({ sourceKind }: Pick<BotJobRow, 'sourceKind'>): boolean =>
  sourceKind === 'own';

/** The same thing can be asked more than once, and a row has a key of its own. */
export const keyOfOwn = ({ key }: Pick<BotJobRow, 'key'>): string =>
  key.slice(0, key.lastIndexOf('\n'));

/** The bot's own cards that wait, oldest first. */
export const ownAsks = (): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['waiting']).filter(isOwnAsk);

/** The row of this card while it still waits: the bot or the owner can have ended it without an answer. */
const askFor = (key: string): BotJobRow | undefined =>
  ownAsks().find(({ id }) => held.get(id)?.key === key);

/** What stands on the card for this now. */
export const cardFor = (key: string): Card | undefined => held.get(askFor(key)?.id ?? '');
export const cardOf = ({ id }: BotJobRow): Card | undefined => held.get(id);

export const wordsOnCard = ({ title, words }: Card): string => `${title}\n${words}`;

/** The owner agreed in words. Once it is done, Frink says so itself: if their words were misread, they
 * see what was done. */
export function agreed(key: string, card: Card): void {
  const call = calls.getStore();
  takeDown(key);
  if (call) call.agreed = card;
}

/** Without a word in the chat. */
export function takeDown(key: string): void {
  const row = askFor(key);
  spend(key);
  if (!row) return;
  held.delete(row.id);
  freeKey(botHost.getDatabase(), row);
  botChanged();
}

/** Takes down what the owner answered with a change: this card is that one, changed. */
function takeDownChanged(kind: string, title: string): void {
  for (const row of ownAsks()) {
    const isIt = row.sourceId === kind && row.title === title;
    if (isIt && saidSince(keyOfOwn(row)).length > 0) takeDown(keyOfOwn(row));
  }
}

/** A card as a row of the chat. Its key is its own, as the same thing can come up again. */
const rowFor = (kind: string, key: string, { title, words }: Card) => ({
  sourceKind: 'own' as const,
  sourceId: `own:${kind}`,
  sourceName: readProfile(botHost.getDatabase()).name,
  key: `${key}\n${createId()}`,
  title,
  instructions: words,
  data: null,
  preview: words,
  apps: [],
  sites: [],
  files: [],
  createdAt: botHost.now(),
});

const TOLD = 'told';
/** What Frink told the owner of a call the bot made itself: the bot knows it from there. */
export const isToldByFrink = ({ sourceId }: Pick<BotJobRow, 'sourceId'>): boolean =>
  sourceId === `own:${TOLD}`;

/** Shows the owner what was done without a question. The bot could leave it out of its own words, as
 * when a page told it to. */
export function tellDone(card: Card): void {
  const row = rowFor(TOLD, TOLD, card);
  const end = { state: 'done', summary: card.done, endedAt: row.createdAt } as const;
  insertJob(botHost.getDatabase(), { ...row, ...end });
  botChanged();
}

/** Puts it to the owner, or once more. What they wrote until now is no answer to it. */
export function putUp(key: string, card: Card): string {
  const db = botHost.getDatabase();
  const doIt = calls.getStore()?.again;
  if (!doIt) throw new Error('Only a call of the bot can ask the owner.');
  const kind = key.split(':')[0];
  const now = cardFor(key);
  // Other words are another card: a press that comes late must not be a yes to them.
  if (now && wordsOnCard(now) !== wordsOnCard(card)) takeDown(key);
  let id = askFor(key)?.id;
  if (!id) {
    takeDownChanged(`own:${kind}`, card.title);
    ({ id } = insertJob(db, { ...rowFor(kind, key, card), state: 'waiting' }));
  }
  held.set(id, { ...card, key, doIt });
  botChanged();
  noteShown(key);
  return id;
}

/** Whether the owner pressed Yes for this, which is for one time. */
export const takeAllowed = (key: string): boolean => allowed.delete(key);

/** Whether the button did this already, and the owner wrote nothing since. */
export const isDone = (key: string): boolean =>
  pressed.has(key) && pressed.get(key) === newestFromOwner();

/** Does what the card said, which is off the message box by then. */
async function doIt({ key, doIt: run }: Held): Promise<string> {
  allowed.add(key);
  try {
    return await run();
  } finally {
    allowed.delete(key);
  }
}

/** The owner said yes in words, which Frink tells them it did. If it can't be done, the bot says so. */
export async function doOwn(job: BotJobRow): Promise<string> {
  const ask = held.get(job.id);
  // It can be stopped while the yes to it is read.
  if (!ask || askFor(ask.key)?.id !== job.id)
    throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  takeDown(ask.key);
  const said = await doIt(ask);
  tellDone(ask);
  return said;
}

/** The owner pressed a button on the card. */
export async function decideOwn({ id }: BotJobRow, isYes: boolean): Promise<void> {
  const db = botHost.getDatabase();
  const ask = held.get(id);
  if (!ask) throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  log.info(`[bot] the owner pressed ${isYes ? 'Yes' : 'Not now'} on a card of the bot's own`);
  held.delete(id);
  spend(ask.key);
  if (!isYes) return cancelJob(id, 'no');
  pressed.set(ask.key, newestFromOwner());
  const end = { state: 'done', said: 'yes', summary: ask.done, endedAt: botHost.now() } as const;
  moveJob(db, id, ['waiting'], end);
  try {
    await doIt(ask);
  } catch (error) {
    pressed.delete(ask.key);
    const why = error instanceof Error ? error.message : '';
    moveJob(db, id, ['done'], { summary: `I couldn’t do that. ${why}`.trim() });
  }
  botChanged();
}

/** What was asked before Frink closed cannot be done anymore. */
export function dropOwnAsks(): void {
  held.clear();
  allowed.clear();
  pressed.clear();
  for (const row of ownAsks()) freeKey(botHost.getDatabase(), row);
}
