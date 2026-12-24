import log from 'electron-log';
import type { LostWork } from '../../../shared/types/limit-wait';

/** A chat tab with a turn running, or waiting between turns on its own background work. */
export type OpenTurn = {
  messageId: string;
  startedAt: number;
  running: boolean;
  asking: boolean;
  background: LostWork[] | null;
};

/** `held` while the tab waits on its work; a turn that takes the wait over keeps the names, because
 * the work runs on, until that turn ends without a wait of its own. */
type Entry = OpenTurn & { held: boolean };

const turns = new Map<string, Entry>();
let save: (subChatId: string, turn: OpenTurn | null) => void = () => {};
let frozen = false;

function write(subChatId: string, entry: Entry): void {
  if (frozen) return;
  const { held, ...turn } = entry;
  const open = turn.running || held;
  if (open) turns.set(subChatId, entry);
  else turns.delete(subChatId);
  try {
    save(subChatId, open ? turn : null);
  } catch (error) {
    log.warn('[OpenTurns] save failed', error);
  }
}

export function noteTurnRunning(subChatId: string, messageId: string): void {
  const { held = false, background = null } = turns.get(subChatId) ?? {};
  const turn = { messageId, startedAt: Date.now(), running: true, asking: false };
  write(subChatId, { ...turn, background, held });
}

export function noteTurnEnded(subChatId: string): void {
  const turn = turns.get(subChatId);
  if (turn) write(subChatId, { ...turn, running: false, asking: false });
}

/** The tab waits on `background`, or with null waits no more. */
export function noteBackground(subChatId: string, background: LostWork[] | null): void {
  const turn = turns.get(subChatId);
  if (turn) write(subChatId, { ...turn, background, held: background !== null });
}

/** A turn took the tab's wait over, and its background work runs on. */
export function noteWaitTakenOver(subChatId: string): void {
  const turn = turns.get(subChatId);
  if (turn) write(subChatId, { ...turn, held: false });
}

export function noteAsking(subChatId: string, asking: boolean): void {
  const turn = turns.get(subChatId);
  if (turn) write(subChatId, { ...turn, asking });
}

/** Where open turns are kept; until this is called they are only in memory. */
export function saveOpenTurnsWith(saver: typeof save): void {
  save = saver;
}

/** Quitting ends every turn and wait the ordinary way, so nothing is recorded from then on: what
 * was open when the quit began is what the next launch carries on. */
export function freezeOpenTurns(): void {
  frozen = true;
}

export const openTurnsFrozen = (): boolean => frozen;

export function _resetOpenTurnsForTests(): void {
  turns.clear();
  save = () => {};
  frozen = false;
}
