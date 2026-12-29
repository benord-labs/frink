import type { getDatabase } from '../../index';
import type { NewChat } from '../../schema';
import { insertSubAgent, type SubAgentPatch, updateSubAgent } from './index';
import { chats, subChats } from '../../schema';

type Db = ReturnType<typeof getDatabase>;

/** A chat `id` with one tab `<id>-1`, as every ordinary chat has. */
export function seedParent(db: Db, id: string, chat: Partial<NewChat> = {}) {
  db.insert(chats)
    .values({ name: `Chat ${id}`, ...chat, id })
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id })
    .run();
  return { chatId: id, subChatId: `${id}-1` };
}

/** A sub-agent on Codex that the chat from `seedParent` started. */
export function seedSubAgent(
  db: Db,
  parentId: string,
  chat: Partial<NewChat> = {},
  patch: SubAgentPatch = {},
) {
  const row = insertSubAgent(db, {
    parentChatId: parentId,
    parentSubChatId: `${parentId}-1`,
    startedAt: 1,
    copyLinks: false,
    chat: { name: 'Clean desk photo', provider: 'codex', ...chat },
  });
  return { ...row, ...updateSubAgent(db, row.id, { startedAt: 1, ...patch }) };
}
