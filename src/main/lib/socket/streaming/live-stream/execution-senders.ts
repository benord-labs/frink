import log from 'electron-log';
import type { TurnEndedPayload } from '../../../../../shared/types/turn-ended';
import { botScope } from '../../../bot/scope';
import { isSubAgent } from '../../../sub-agents/lookup';
import {
  broadcastToRenderer,
  sendStreamChunkDirect,
  sendExecuteCompleteDirect,
  sendErrorDirect,
  sendStreamSettledDirect,
} from '../../client';
import { armLiveStreamNotification, exactRecord } from './registry';

type EndedTurn = { chatId: string; subChatId: string; assistantMessageId?: string };

/** A turn whose end is told elsewhere: the bot tells how its jobs went, and a sub-agent wakes its
 * parent. A failed read must not stop a turn from ending, so it counts as an ordinary one. */
function isToldElsewhere(subChatId: string): boolean {
  if (botScope(subChatId)) return true;
  try {
    return isSubAgent(subChatId);
  } catch (error) {
    log.warn('[live-stream] could not tell whether a turn was a sub-agent’s', error);
    return false;
  }
}

/** Read this invocation's identity at dispatch, including deferred and wake completions. */
export function createExecutionSenders(
  current: () => { streamEpoch?: string; signal?: AbortSignal; failed: boolean; flow: boolean },
) {
  const withEpoch = <T extends { streamEpoch?: string }>(payload: T): T => {
    const { streamEpoch } = current();
    return streamEpoch ? { ...payload, streamEpoch } : payload;
  };
  /** A window sees the turns it streams end; any other turn's end has to be told, once. */
  const announceEnd = (
    { chatId, subChatId, assistantMessageId }: EndedTurn,
    end: Pick<TurnEndedPayload, 'held' | 'failed'>,
  ): void => {
    const { streamEpoch, flow } = current();
    if (!streamEpoch || !assistantMessageId || isToldElsewhere(subChatId)) return;
    const run = exactRecord(subChatId, assistantMessageId, streamEpoch);
    if (!run || run.settledAt || run.deliveryOwnerWebContentsId !== undefined) return;
    const payload: TurnEndedPayload = { chatId, subChatId, flow, ...end };
    broadcastToRenderer('socket:turn-ended', payload);
  };
  return {
    chunk: (payload: Parameters<typeof sendStreamChunkDirect>[0]) =>
      sendStreamChunkDirect(withEpoch(payload)),
    complete: (payload: Parameters<typeof sendExecuteCompleteDirect>[0]) => {
      const { streamEpoch, signal, failed, flow } = current();
      const completion = withEpoch(payload);
      if (streamEpoch)
        armLiveStreamNotification(
          { ...completion, streamEpoch },
          failed || flow || isToldElsewhere(payload.subChatId) ? undefined : signal,
        );
      // A wake burst extends a turn already told; its wait's own end is what finishes it.
      if (!signal?.aborted && !payload.wakeBurst)
        announceEnd(payload, { held: payload.continuesWakeHold === true, failed });
      return sendExecuteCompleteDirect(completion);
    },
    error: (
      payload: Parameters<typeof sendErrorDirect>[0],
      finalization?: Parameters<typeof sendErrorDirect>[1],
    ) => {
      announceEnd(payload, { held: false, failed: true });
      const runPayload = payload.assistantMessageId ? withEpoch(payload) : payload;
      return finalization
        ? sendErrorDirect(runPayload, withEpoch(finalization))
        : sendErrorDirect(runPayload);
    },
    settled: (payload: Parameters<typeof sendStreamSettledDirect>[0]) =>
      sendStreamSettledDirect(withEpoch(payload)),
  };
}
