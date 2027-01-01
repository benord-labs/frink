import { captureContained } from '../../sentry';
import { listPendingPermissionRequests } from '../../socket/streaming/pending-permission/request';
import { sendRule } from './rule';

/** The cards on which a chat of the bot asks to use a connected service, such as a mail account. They
 * are ordinary permission cards, which the bot would not know of. */
export const serviceCards = () =>
  listPendingPermissionRequests().filter(
    (card) => card.type === 'mcp_tool' && sendRule(card) !== 'free',
  );

/** Says no on such a card. False when it is gone. */
export function denyService(id: string): boolean {
  const card = serviceCards().find(({ requestId }) => requestId === id);
  if (!card) return false;
  const { requestId, chatId, subChatId } = card;
  // Loaded late: the client itself loads the bot.
  import('../../socket/client')
    .then(({ sendPermissionResponse }) =>
      sendPermissionResponse({ requestId, chatId, subChatId, approved: false }),
    )
    .catch((error) => captureContained(error, { surface: 'bot', stage: 'a no to a service' }));
  return true;
}
