import type { ChatPeek, ChatPeekState } from '../../../shared/types/brief/peek';
import { getDatabase } from '../db';
import { type NewestReply, newestReplies } from '../db/repos/sub-chat-messages';
import { subChatActivity } from '../mobile/domain/chat';
import { openingLine } from './asks';
import { type GatheredRow, listOpenTabs, waitsOfTabs } from './gather';

/** These tabs as they stand now, in the order asked for. The bot's own chat is not one to link to. */
export async function peekTabs(ids: string[]): Promise<{ peeks: ChatPeek[]; rows: GatheredRow[] }> {
  const db = getDatabase();
  const open = new Map(listOpenTabs(db).map((tab) => [tab.id, tab]));
  const tabs = ids.flatMap((id) => {
    const tab = open.get(id);
    return tab && !tab.isBotHome ? [tab] : [];
  });
  if (tabs.length === 0) return { peeks: [], rows: [] };
  const replies = newestReplies(
    db,
    tabs.map(({ id }) => id),
  );
  const waits = await waitsOfTabs(tabs);

  function stateOf(id: string, reply: NewestReply | undefined): ChatPeekState {
    const wait = waits.get(id);
    if (wait?.entry) return 'needs_you';
    if (subChatActivity(id) !== 'idle') return 'working';
    if (wait?.isCarryingOn) return 'paused';
    // The person's own message comes last when it stopped before it answered.
    return reply?.failed || reply?.role === 'user' ? 'stopped' : 'done';
  }

  const rows: GatheredRow[] = [];
  const peeks = tabs.map(({ id, chatId, chat, project, at }): ChatPeek => {
    const reply = replies.get(id);
    const wait = waits.get(id);
    if (wait?.entry && !wait.isDismissed) rows.push(wait.entry);
    const said = reply?.role === 'assistant' ? reply : undefined;
    return {
      id,
      chat,
      project,
      state: stateOf(id, reply),
      says: said ? openingLine(said.text) : null,
      at: wait?.entry?.row.since ?? at,
      target: { chatId, subChatId: id, ...(said && { messageId: said.messageId }) },
      row: wait?.entry && !wait.isDismissed ? wait.entry.row : null,
    };
  });
  return { peeks, rows };
}
