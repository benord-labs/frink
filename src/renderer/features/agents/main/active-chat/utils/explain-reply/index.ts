import type { Store } from 'jotai/vanilla/store';
import { mentionsToPlainText } from '../../../../../../../shared/lib/mentions/mentions-to-plain-text';
import {
  dispatchMetadataSchema,
  isPersonAuthoredMessage,
} from '../../../../../../../shared/lib/message-markers/person-authored';
import { extractCanonicalPlanTextForFilter } from '../../../../../../../shared/plan-parts-filter';
import { anchorTo } from '../../../../../../lib/agent-chat/explain/anchor';
import { type ChatLine, explainContext } from '../../../../../../lib/agent-chat/explain/context';
import { openExplanation } from '../../../../../../lib/agent-chat/explain/state';
import {
  type Message,
  messageAtomFamily,
  perSubChatMessageIdsAtomFamily,
} from '../../../../stores/message-store';
import { getAnswerText, getMessageTextContent } from '../message-helpers';

/** `text` from a reply, with the plans it carries: a plan is a card of its own, not text. */
const withPlans = ({ parts = [] }: Message, text: string) =>
  [text, ...parts.map((part) => extractCanonicalPlanTextForFilter([part]))]
    .filter(Boolean)
    .join('\n\n');

/** What a reply ends by saying. */
const replyText = (reply: Message) => withPlans(reply, getAnswerText(reply));

/** What a person typed or a reply answered; a wake or a flow's own message has nothing to explain. */
function chatLine(message: Message): ChatLine[] {
  if (message.role === 'assistant') return [{ role: 'assistant', text: replyText(message) }];
  const raw = getMessageTextContent(message);
  const metadata = dispatchMetadataSchema.safeParse(message.metadata).data;
  if (!isPersonAuthoredMessage({ role: message.role, metadata, text: raw })) return [];
  return [{ role: 'user', text: mentionsToPlainText(raw).text }];
}

export const isReplyIn = (store: Store, subChatId: string, messageId: string) =>
  store.get(perSubChatMessageIdsAtomFamily(subChatId)).includes(messageId);

/** The Explain button of the newest finished reply on screen. */
export function newestExplainButton(store: Store, subChatId: string): HTMLElement | null {
  for (const id of store.get(perSubChatMessageIdsAtomFamily(subChatId)).toReversed()) {
    const button = document.querySelector<HTMLElement>(
      `[data-assistant-message-id="${CSS.escape(id)}"] [data-explain-reply]`,
    );
    if (button) return button;
  }
  return null;
}

/** Opens the panel on a reply, or on the words selected in it. */
export function explainReply(
  store: Store,
  { chatId, subChatId }: { chatId: string; subChatId: string },
  element: HTMLElement,
  selected: Selection | null,
): void {
  const messageId = element.dataset.assistantMessageId ?? '';
  const ids = store.get(perSubChatMessageIdsAtomFamily(subChatId));
  const reply = store.get(messageAtomFamily(messageId));
  if (!reply) return;
  const before = ids
    .slice(0, ids.indexOf(messageId))
    .flatMap((id) => store.get(messageAtomFamily(id)) ?? [])
    .flatMap(chatLine)
    .filter(({ text }) => text);
  // Selected words can come from anywhere in the reply.
  const text = selected ? withPlans(reply, getMessageTextContent(reply)) : replyText(reply);
  const selection = selected && selected.toString().trim();
  const range = selected && selected.getRangeAt(0).cloneRange();
  selected?.removeAllRanges();
  openExplanation({
    chatId,
    subChatId,
    messageId,
    selection,
    context: explainContext(before, text, selection),
    anchor: anchorTo(element, range),
  });
}
