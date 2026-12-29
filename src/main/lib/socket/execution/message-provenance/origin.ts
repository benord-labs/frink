import { z } from 'zod';
import { isHiddenWakeMessage } from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import type { MessageOrigin } from '../../../../../shared/lib/message-markers/message-provenance';
import { dispatchMetadataSchema } from '../../../../../shared/lib/message-markers/person-authored';
import { SUB_AGENT_SOURCE } from '../../../../../shared/types/sub-agents';
import type { MessageSendPayload } from '../../client';

/** What main knows about one send; never accepted from a renderer payload. `messageSource` is the
 * stored message's own `metadata.source` stamp, such as a Work Queue task's opening. */
export type MessageDelivery = {
  messageOrigin?: MessageOrigin;
  dispatchTaskId?: string;
  messageSource?: string;
};

/** The marker a Flow dispatch stamps on its message; the declared metadata type does not carry it. */
const flowDispatchMetadata = z.object({ source: z.literal('flow-dispatch') });

const sourceOf = ({ userMessage }: MessageSendPayload): string | undefined =>
  dispatchMetadataSchema.safeParse(userMessage.metadata).data?.source;

/** Classify the delivery, not the author of a replayed message's body. */
export function classifyMessageOrigin(
  payload: MessageSendPayload,
  messageText: string,
): MessageOrigin {
  if (payload.selfStarted) return { source: 'internal', kind: 'self-started' };
  if (payload.trigger === 'regenerate-message') return { source: 'internal', kind: 'regenerate' };
  if (payload.approvedPlanContext) return { source: 'internal', kind: 'plan_approval' };
  if (isHiddenWakeMessage(messageText)) return { source: 'internal', kind: 'wake' };
  if (flowDispatchMetadata.safeParse(payload.userMessage.metadata).success)
    return { source: 'flow', kind: 'message' };
  const isFromAgent = sourceOf(payload) === SUB_AGENT_SOURCE;
  const isPerson = !payload.dispatchTaskId && !isFromAgent;
  return { source: isPerson ? 'person' : 'internal', kind: 'message' };
}

export function describeDelivery(
  payload: MessageSendPayload,
  messageText: string,
): MessageDelivery {
  return {
    messageOrigin: classifyMessageOrigin(payload, messageText),
    dispatchTaskId: payload.dispatchTaskId,
    messageSource: sourceOf(payload),
  };
}
