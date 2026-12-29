import { getDatabase } from '../db';
import { listSubAgentsInState, updateSubAgent } from '../db/repos/sub-agents';
import { onStop } from '../socket/client';
import { onLiveChatEvent, TURN_SENT, TURN_STEERED } from '../socket/streaming/live-stream/events';
import { subAgentChanged, watchSubAgentAsks } from './changes';
import { subAgentHost } from './host';
import { markStopped, onTurnSent, onTurnSteered } from './jobs';
import { subAgentOf } from './lookup';
import { notYours, ownRow, type SubAgentCaller, type SubAgentRefusal } from './read';
import { isUntold, wakeParent } from './wake';

export { subAgentChanged, watchSubAgentAsks } from './changes';
export { onTurnSent, stopSubAgentsOf } from './jobs';
export { isSubAgent, subAgentOf } from './lookup';
export { readSubAgent } from './read';
export type { SubAgentCaller, SubAgentRefusal } from './read';
export { followUp, startSubAgent } from './start';
export { listSubAgents, parentOfChat, subAgentOfChat } from './view';

const CUT_OFF = 'Frink closed in the middle of the job, so part of it may be done already.';
/** News older than this is left for the owner to find. */
const NEWS_MS = 24 * 60 * 60_000;

export async function stopSubAgent(
  caller: SubAgentCaller,
  id: string,
): Promise<{ state: 'stopped' } | SubAgentRefusal> {
  const row = ownRow(caller, id);
  if (!row) return notYours(id);
  if (markStopped(row)) await subAgentHost.stopTurns([row.subChatId]);
  else if (row.state !== 'stopped')
    return { refused: 'It is not working, so nothing was stopped.' };
  return { state: 'stopped' };
}

/** Once at launch, before any turn: what still says `working` was cut off by Frink closing. */
export function settleOnBoot(): void {
  const db = getDatabase();
  const now = subAgentHost.now();
  for (const { id } of listSubAgentsInState(db, 'working')) {
    const row = updateSubAgent(db, id, { state: 'cut_off', problem: CUT_OFF, endedAt: now });
    if (row) subAgentChanged(row);
  }
  if (!subAgentHost.mayCarryOn()) return;
  const over = (['done', 'failed', 'cut_off'] as const).flatMap((s) => listSubAgentsInState(db, s));
  for (const row of over) if (isUntold(row) && now - row.startedAt < NEWS_MS) wakeParent(row.id);
}

/** With Frink, before any turn can start: settles what the last close cut off, then follows every
 * sub-agent. Its own Stop counts wherever the owner presses it. Gives what ends that. */
export function openSubAgents(): () => void {
  settleOnBoot();
  const watches = [
    watchSubAgentAsks(),
    onLiveChatEvent(({ channel, subChatId }) => {
      if (!subChatId) return;
      if (channel === TURN_SENT) onTurnSent(subChatId);
      else if (channel === TURN_STEERED) onTurnSteered(subChatId);
    }),
    onStop(({ subChatId }) => {
      const row = subAgentOf(subChatId);
      if (row) markStopped(row);
    }),
  ];
  return () => watches.forEach((unwatch) => unwatch());
}
