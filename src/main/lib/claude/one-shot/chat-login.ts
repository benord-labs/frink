import { answersOneShots } from '../../../../shared/lib/ai-providers';
import {
  type CredentialResult,
  getClaudeCodeTokenById,
  getDefaultCredentialForType,
  isResolvedCredential,
} from '../../credentials';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';

/** The login of the first of these chats that can answer, or else the default Claude login. */
export async function claudeLoginFor(chatIds: string[]): Promise<CredentialResult> {
  for (const chatId of chatIds) {
    const chat = await getChatById(getDatabase(), chatId);
    if (!chat?.accountId || !answersOneShots(chat.provider)) continue;
    const credential = await getClaudeCodeTokenById(chat.accountId);
    if (isResolvedCredential(credential)) return credential;
  }
  return getDefaultCredentialForType('claude-code');
}
