import { randomUUID } from 'node:crypto';
import type { HandOver } from '../../../../shared/types/hand-over';
import { Listeners } from '../../../../shared/utils/listeners';
import { handBack, takeOver } from '../control';
import { agentLease, BrowserCdp } from '../driver';
import type { PageLog } from '../driver/page-log';
import { noteTyped } from '../logins/page-code';
import type { BrowserPage, BrowserSession } from '../types';
import { clearTyped, typedOn } from './typed';

// The owner types something on a page that no agent may see, such as a card number. Until they say
// they are done, no agent can use any page of that chat: a payment can go on in another tab.

type Turn = {
  info: HandOver;
  subChatId: string;
  session: BrowserSession;
  page: BrowserPage;
  /** What stood in the fields before, such as what the agent filled in: agents could read it already. */
  before: Promise<ReadonlySet<string>>;
  unwatch: () => void;
  /** False once its agent was stopped, until that agent asks again. */
  isWanted: boolean;
  /** However it ends, its agent has to hear: it may have stopped waiting. */
  onEnd: (ended: Ended) => void;
};
/** `closed`: the chat has no page left. */
export type TurnEnd = 'done' | 'declined' | 'closed';
/** One turn's end, told apart from that of a later turn. */
export type Ended = { readonly how: TurnEnd };

const turns = new Map<string, Turn>();
/** By chat: how many turns there were. */
const counts = new Map<string, number>();
/** By sub-chat: how its turn ended, until its agent has heard. */
const ends = new Map<string, Ended>();
const listeners = new Listeners();
const changed = () => listeners.forEach((listener) => listener());

const livePages = ({ pages }: BrowserSession): BrowserPage[] =>
  pages.filter(({ tier }) => tier !== 'discarded');

/** Whether no agent may see or use this chat's pages now. */
export const isOwnersTurn = (chatId: string): boolean => turns.has(chatId);
/** More than before once the owner got a turn, also when that is over again: what was read meanwhile can
 * show what they typed. */
export const turnsSoFar = (chatId: string): number => counts.get(chatId) ?? 0;
/** Whether this agent asked for the turn that goes on. It then hears how it ends, also when it was
 * stopped before. */
export function joinTurn(chatId: string, subChatId: string): boolean {
  const turn = turns.get(chatId);
  if (turn?.subChatId !== subChatId) return false;
  turn.isWanted = true;
  return true;
}

/** Every turn there is, at once and after every change. */
export function watchTurns(listener: (all: HandOver[]) => void): () => void {
  return listeners.watch(() => [...turns.values()].map(({ info }) => info), listener);
}

function find(id: string): Turn | undefined {
  return [...turns.values()].find(({ info }) => info.id === id);
}

function end(turn: Turn, how: TurnEnd): void {
  const { info, subChatId, session, page, unwatch } = turn;
  unwatch();
  agentLease.release(info.id);
  if (how === 'done') {
    for (const each of livePages(session)) {
      // Going back can show a form as it was left, and the page's own script still knows it.
      each.webContents.navigationHistory.clear();
      const log: PageLog = BrowserCdp.for(each.webContents).log;
      log.forget();
      noteTyped(each);
    }
  }
  handBack(page);
  turns.delete(info.chatId);
  const ended: Ended = { how };
  if (turn.isWanted) ends.set(subChatId, ended);
  changed();
  if (turn.isWanted) turn.onEnd(ended);
}

type NewTurn = Pick<Turn, 'subChatId' | 'session' | 'page' | 'onEnd'> & {
  info: Omit<HandOver, 'id' | 'isOpened'>;
};

/** Locks the chat's agents out of its browser, and asks the owner to go to the page. */
export function startTurn({ info, subChatId, session, page, onEnd }: NewTurn): void {
  takeOver(page);
  const turn: Turn = {
    info: { ...info, id: randomUUID(), isOpened: false },
    subChatId,
    session,
    page,
    before: typedOn(livePages(session)).then((typed) => new Set(typed)),
    unwatch: () => undefined,
    isWanted: true,
    onEnd,
  };
  // They can take hours to come, and a page put away loses what the agent filled in.
  agentLease.acquire(page.webContents, turn.info.id);
  turns.set(info.chatId, turn);
  counts.set(info.chatId, turnsSoFar(info.chatId) + 1);
  ends.delete(subChatId);
  turn.unwatch = session.onState(() => {
    const isHere = session.pages.includes(page);
    // Once opened, what they typed can be in another tab.
    const isOver = turn.info.isOpened ? session.pages.length === 0 : !isHere;
    if (isOver && turns.get(info.chatId) === turn) end(turn, 'closed');
  });
  changed();
}

/** The owner goes to the page: shows its tab, and gives the chat it is in. */
export function openTurn(id: string): string | null {
  const turn = find(id);
  if (!turn) return null;
  // Throws when that tab was closed just now, and the turn then ends with it.
  turn.session.selectPage(turn.page.id);
  turn.info = { ...turn.info, isOpened: true };
  changed();
  return turn.info.chatId;
}

/** Ends a turn nobody has gone to. */
export function declineTurn(chatId: string): void {
  const turn = turns.get(chatId);
  if (turn && !turn.info.isOpened) end(turn, 'declined');
}

/** The agent was stopped, so nothing starts it again. A turn the owner has gone to goes on. */
export function dropAsker(chatId: string, subChatId: string): void {
  const turn = turns.get(chatId);
  if (turn) turn.isWanted = false;
  declineTurn(chatId);
  ends.delete(subChatId);
}

/** What is still typed on the page when the owner is done: take it out, or let the agent see it. */
export type Leftover = 'clear' | 'show';

/** The owner is done. `typed` when something they typed still stands on a page: nothing has changed
 * then. Null when there is no such turn. */
export async function finishTurn(
  id: string,
  leftover?: Leftover,
): Promise<'done' | 'typed' | null> {
  const turn = find(id);
  if (!turn) return null;
  if (leftover !== 'show') {
    const before = await turn.before;
    const pages = livePages(turn.session);
    if (leftover === 'clear') await clearTyped(pages, before);
    const typed = await typedOn(pages);
    if (find(id) !== turn) return null;
    if (typed.some((text) => !before.has(text))) return 'typed';
  }
  end(turn, 'done');
  return 'done';
}

/** Settles once the chat's turn is over, or after `ms`. */
export const untilOver = (chatId: string, ms: number, signal?: AbortSignal): Promise<void> =>
  listeners.until(() => !isOwnersTurn(chatId), ms, signal);

export const isUnheard = (subChatId: string, ended: Ended): boolean =>
  ends.get(subChatId) === ended;

/** How the turn this agent asked for ended; it is told once. */
export function takeEnd(subChatId: string): TurnEnd | null {
  const how = ends.get(subChatId)?.how ?? null;
  ends.delete(subChatId);
  return how;
}
