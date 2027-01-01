import { z } from 'zod';
import { isHiddenWakeMessage } from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import type { MessageOrigin } from '../../../../../shared/lib/message-markers/message-provenance';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../../../../../shared/lib/message-markers/person-authored';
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

/** The id a message had while it waited in the window's queue, which the declared type lacks too. */
const queuedMetadata = z.object({ queuedAs: z.string() });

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

/** Whether Frink marked this message as one of its own, or as an older one sent again. */
const isStamped = ({ metadata }: MessageSendPayload['userMessage']): boolean =>
  !!(metadata?.source || metadata?.triggerSummary || metadata?.limitCarryOn);

/** What a person typed to start this turn, and the id it had since; null when Frink, a Flow or another
 * agent started it, or an older message is sent again. Any `source` is a stamp of Frink's own. */
export function typedIn(payload: MessageSendPayload): { wrote: string; id: string } | null {
  const { id, role, parts, metadata } = payload.userMessage;
  const text = parts.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('\n');
  const isTyped =
    classifyMessageOrigin(payload, text).source === 'person' &&
    isPersonAuthoredMessage({ role, metadata: undefined, text }) &&
    !isStamped(payload.userMessage);
  const queuedAs = queuedMetadata.safeParse(metadata).data?.queuedAs;
  return isTyped ? { wrote: text, id: queuedAs ?? id } : null;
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
