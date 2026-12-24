import log from 'electron-log';
import { MAX_AUTO_CARRY_ONS } from '../../../shared/types/limit-wait';
import { type CarryOnDeps, carryOn } from './carry-on';
import { openTurnsFrozen } from './open-turns';
import {
  claimWaitRow,
  KEEP_AWAKE_HORIZON_MS,
  listArmedRows,
  MAX_OVERDUE_MS,
  stampOpenTurns,
} from './store';
import { checkWait } from './view';

/** Wall-clock checks survive sleep: each tick compares now with the stored times. */
const TICK_MS = 60_000;
/** Network and keychain can lag a wake, so nothing fires until this long after one. */
const WAKE_SETTLE_MS = 45_000;

/** Two passes this close together (a wake and the minute timer) start one chat per login. */
const LOGIN_SPACING_MS = TICK_MS / 2;

export type LoopDeps = CarryOnDeps & {
  keepAwake: (active: boolean) => void;
  /** Who is signed in to this computer's own login now, read locally; undefined when unknown. Asked
   * only for a wait that recorded who hit its limit. */
  liveAccount: () => string | undefined;
  /** When each login last had a chat carried on. */
  lastStart: Map<string, number>;
};

/** A login someone else is signed in to now is not held by the old account's limit: its waits are due
 * at once. The last try waits for the reset, so accounts that are all full never use it up. */
function bringForward(deps: LoopDeps): void {
  const db = deps.db();
  const now = deps.now();
  const waiting = listArmedRows(db).filter(
    (row) =>
      row.account !== null && (row.resumeAt ?? 0) > now && row.attempts < MAX_AUTO_CARRY_ONS - 1,
  );
  const account = waiting.length > 0 ? deps.liveAccount() : undefined;
  if (account === undefined) return;
  for (const row of waiting) {
    if (row.account === account || !checkWait(row, deps)?.ownLogin) continue;
    const due = { account, resetsAt: now, resumeAt: now, updatedAt: now };
    if (claimWaitRow(db, row, due)) deps.broadcast({ subChatId: row.subChatId });
  }
}

/** Starts each login's oldest due carry-on, one per login per tick. Each start claims its row before
 * it yields, so overlapping passes never fire one twice. */
export async function tickLimitWaits(deps: LoopDeps, minutePass = true): Promise<void> {
  if (openTurnsFrozen()) return;
  const db = deps.db();
  const now = deps.now();
  if (minutePass) {
    stampOpenTurns(db, now);
    bringForward(deps);
  }
  // Only a live wait, idle and on its own login, keeps the computer awake or fires.
  const armed = listArmedRows(db).filter((row) => checkWait(row, deps)?.ownLogin);
  deps.keepAwake(armed.some((row) => (row.resumeAt ?? now) - now <= KEEP_AWAKE_HORIZON_MS));
  const starts: Array<Promise<void>> = [];
  for (const row of armed) {
    // Chats Frink closing cut off were already running side by side, so they start together.
    const spaced =
      row.restart !== null || now - (deps.lastStart.get(row.limitKey) ?? 0) >= LOGIN_SPACING_MS;
    if (row.resumeAt === null || row.resumeAt > now || !spaced) continue;
    // A day late is left for the person (T3 Code's overdue rule), as is a last try a quit cut off
    // mid-send: the chat shows it has reset, or that Frink stopped.
    if (now - row.resumeAt > MAX_OVERDUE_MS || row.attempts >= MAX_AUTO_CARRY_ONS) {
      if (claimWaitRow(db, row, { armed: false })) deps.broadcast({ subChatId: row.subChatId });
      continue;
    }
    deps.lastStart.set(row.limitKey, now);
    starts.push(
      carryOn(row.subChatId, true, deps).catch((error) =>
        log.warn('[LimitWaits] carry-on failed', error),
      ),
    );
  }
  await Promise.all(starts);
}

let timer: NodeJS.Timeout | null = null;
let runTick = (): void => {};

/** Ticks at once, so a wait just recorded holds the computer awake from the start, not up to a
 * minute later. */
export function tickNow(): void {
  runTick();
}

/** The first pass is a minute in, so no chat carries on while Frink is still starting up. */
export function startLoop(deps: LoopDeps & { onResume: (listener: () => void) => void }): void {
  if (timer) return;
  let settledAt = 0;
  const tick = (minutePass = true): void => {
    if (deps.now() < settledAt) return;
    void tickLimitWaits(deps, minutePass).catch((error) =>
      log.warn('[LimitWaits] tick failed', error),
    );
  };
  runTick = () => tick(false);
  timer = setInterval(tick, TICK_MS);
  deps.onResume(() => {
    settledAt = deps.now() + WAKE_SETTLE_MS;
    setTimeout(tick, WAKE_SETTLE_MS);
  });
}
