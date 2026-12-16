import { buildTurnHistory } from '../../../../../shared/lib/turn-history';
import type { ConversationTurn } from '../../../../../shared/types/execution';
import { getDatabase } from '../../../db';
import { readTranscript } from '../../../db/repos/sub-chat-messages';
import type { Message } from '../../../db/repos/sub-chats';

type HistorySend = {
  subChatId: string;
  userMessage: Pick<Message, 'id'>;
  history?: ConversationTurn[];
  selfStarted?: boolean;
};

/** A send that carried no history (the phone, a Flow step) gets the stored transcript before its
 *  message, so a fresh session, a provider switch or a failed resume keeps the conversation. */
export function historyForSend(send: HistorySend): ConversationTurn[] | undefined {
  // A self-started turn adopts the CLI's own session and has no user message to replay before.
  if (send.history !== undefined || send.selfStarted) return send.history;
  const { messages } = readTranscript(getDatabase(), send.subChatId);
  const at = messages.findIndex((m) => m.id === send.userMessage.id);
  return buildTurnHistory(at >= 0 ? messages.slice(0, at) : messages);
}
