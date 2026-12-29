import type { getDatabase } from '../../index';
import { chats, type NewChat, subChats } from '../../schema';

type Db = ReturnType<typeof getDatabase>;

/** Makes a chat and its one tab, both named the same already. */
export function insertChatWithTab(db: Db, chat: Omit<NewChat, 'mode'>) {
  const { id: chatId } = db
    .insert(chats)
    .values({ ...chat, mode: 'agent' })
    .returning({ id: chats.id })
    .get();
  const { id: subChatId } = db
    .insert(subChats)
    .values({ chatId, name: chat.name, mode: 'agent' })
    .returning({ id: subChats.id })
    .get();
  return { chatId, subChatId };
}
