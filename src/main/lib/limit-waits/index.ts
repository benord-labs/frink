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
import {
  type SettledTurn,
  setCarryOnEnabled,
  setLimitWaitArmed,
  settleWait,
  type TurnPlan,
} from './record';
import { carryOnEnabled, type LimitWaitRow } from './store';
import { listWaits } from './view';

export type { SettledTurn, TurnPlan };

const deps = {
  db: getDatabase,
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
let executionReady = (): boolean => false;

export const settleLimitWait = (turn: SettledTurn): Promise<void> =>
  settleWait(turn, deps).then(tickNow);
export const carryOnNow = (subChatId: string): Promise<void> => carryOn(subChatId, false, deps);
export const armLimitWait = (subChatId: string, armed: boolean): void =>
  setLimitWaitArmed(subChatId, armed, deps);
export const getCarryOnEnabled = (): boolean => carryOnEnabled(deps.db());
export const saveCarryOnSetting = (enabled: boolean): void => setCarryOnEnabled(enabled, deps);
export const listLimitWaits = () =>
  listWaits(deps, { keepAwake: getKeepAwakeEnabled(), executionReady: executionReady() });

/** Starts the minute loop. `ready` says whether a window can run a turn now. */
export function startLimitWaitLoop(
  ready: () => boolean,
  onResume: (listener: () => void) => void,
): void {
  executionReady = ready;
  const keepAwake = (active: boolean) => reportWork('limit-waits', active);
  startLoop({
    ...deps,
    executionReady: ready,
    keepAwake,
    // Only Claude turns record who hit the limit, so only Claude's login is ever asked for.
    liveAccount: () => claudeAccountKey(),
    onResume,
    lastStart: new Map(),
  });
}
