import {
  LIMIT_WAITS_CHANGED,
  type LimitWaitsChangedPayload,
} from '../../../shared/types/limit-wait';
import { claudeAccountKey } from '../credentials/detect';
import { getDatabase } from '../db';
import { getKeepAwakeEnabled } from '../power';
import { reportWork } from '../power/work-activity';
import { captureMainException } from '../sentry/init';
import { broadcastToRenderer, sendMessage } from '../socket/client';
import { getActiveExecution } from '../socket/streaming/execution-registry';
import { carryOn } from './carry-on';
import { startLoop, tickNow } from './loop';
import { freezeOpenTurns, openTurnsFrozen, saveOpenTurnsWith } from './open-turns';
import {
  type SettledTurn,
  setCarryOnEnabled,
  setLimitWaitArmed,
  settleWait,
  tabAwaitsLimit,
  type TurnPlan,
} from './record';
import { restoreCutOffChats } from './restart';
import { carryOnEnabled, type LimitWaitRow, saveOpenTurn } from './store';
import { listWaits } from './view';

export type { SettledTurn, TurnPlan };

const deps = {
  db: () => getDatabase(),
  now: () => Date.now(),
  broadcast: (payload: LimitWaitsChangedPayload) =>
    broadcastToRenderer(LIMIT_WAITS_CHANGED, payload),
  // Read when called, not at load: socket/client imports this module's callers.
  send: (...args: Parameters<typeof sendMessage>) => sendMessage(...args),
  report: (error: Error) => captureMainException(error, { surface: 'limit-carry-on' }),
  tabBusy: (row: Pick<LimitWaitRow, 'subChatId' | 'messageId'>) => {
    const run = getActiveExecution(row.subChatId);
    return run !== undefined && run.assistantMessageId !== row.messageId;
  },
};

/** A turn that quitting ends has not moved its chat on, so its wait and tries stay as they are. */
export const settleLimitWait = (turn: SettledTurn): Promise<void> =>
  openTurnsFrozen() ? Promise.resolve() : settleWait(turn, deps).then(tickNow);
export const carryOnNow = (subChatId: string): Promise<void> => carryOn(subChatId, false, deps);
export function armLimitWait(subChatId: string, armed: boolean): void {
  setLimitWaitArmed(subChatId, armed, deps);
  tickNow();
}
export const getCarryOnEnabled = (): boolean => carryOnEnabled(deps.db());
export function saveCarryOnSetting(enabled: boolean): void {
  setCarryOnEnabled(enabled, deps);
  tickNow();
}
export const listLimitWaits = () => listWaits(deps, getKeepAwakeEnabled());
export const awaitsLimit = (subChatId: string, queuedAt?: number): Promise<boolean> =>
  tabAwaitsLimit(subChatId, deps, queuedAt);

/** Before any turn can start: queues the chats the last close cut off to carry on, then records
 * what is open from now on until Frink quits. */
export function carryOnAfterRestart(onQuit: (listener: () => void) => void): void {
  restoreCutOffChats(deps);
  saveOpenTurnsWith((subChatId, turn) => saveOpenTurn(deps.db(), subChatId, turn, deps.now()));
  onQuit(freezeOpenTurns);
}

/** Starts the minute loop. Turns run in main, so it carries chats on with no window open too. */
export function startLimitWaitLoop(onResume: (listener: () => void) => void): void {
  const keepAwake = (active: boolean) => reportWork('limit-waits', active);
  startLoop({
    ...deps,
    keepAwake,
    // Only Claude turns record who hit the limit, so only Claude's login is ever asked for.
    liveAccount: () => claudeAccountKey(),
    onResume,
    lastStart: new Map(),
  });
}
