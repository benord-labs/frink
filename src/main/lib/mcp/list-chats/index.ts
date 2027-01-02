import { z } from 'zod';
import { chatLink } from '../../../../shared/lib/chat-links';
import type { ChatPeekState } from '../../../../shared/types/brief/peek';
import { isBotHome } from '../../bot/home/store';
import { type OpenTab, listOpenTabs } from '../../brief/open-tabs';
import { peekTabs } from '../../brief/peek';
import { wrapPageText } from '../../browser/safety/untrusted-content';
import { getDatabase } from '../../db';
import type { BrowserToolContext } from '../browser-tools/runtime';
import { type McpToolResult, toolResult } from '../tool-result';
import { CHATS_LISTED, LIST_CHATS, listChatsSchema } from './definition';

export { LIST_CHATS } from './definition';

const STANDS: Record<ChatPeekState, string> = {
  needs_you: 'waits for the owner',
  working: 'working',
  paused: 'goes on by itself later',
  done: 'done',
  stopped: 'stopped early',
};

function isAbout({ chat, name, project }: OpenTab, search: string): boolean {
  const words = `${chat} ${name ?? ''} ${project ?? ''}`.toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => words.includes(word));
}

/** Runs `list_chats`. What a chat says never leaves here: a login's words are for that login, and the
 * owner allowed names, projects and states only. */
export async function listChats(
  args: Record<string, unknown>,
  ctx: BrowserToolContext | null,
): Promise<McpToolResult> {
  const parsed = listChatsSchema.safeParse(args);
  if (!parsed.success)
    return toolResult(`Invalid arguments: ${z.prettifyError(parsed.error)}`, true);
  if (!ctx) return toolResult(`${LIST_CHATS} needs a live chat turn.`, true);
  // A Flow can start on a stranger's words, and the bot has its own list.
  if (ctx.isFlowDrivenTurn || isBotHome(getDatabase(), ctx.chatId))
    return toolResult(`${LIST_CHATS} is only for an ordinary chat.`, true);

  const open = listOpenTabs(getDatabase());
  const own = open.find(({ id }) => id === ctx.subChatId);
  // Chats of two removed logins both have none, and are not each other's business.
  if (!own?.accountId)
    return toolResult(`${LIST_CHATS} is only for an open chat with a login.`, true);
  const { search = '' } = parsed.data;
  const found = open.filter(
    (tab) =>
      tab.chatId !== own.chatId &&
      !tab.isBotHome &&
      tab.accountId === own.accountId &&
      isAbout(tab, search),
  );
  const { peeks } = await peekTabs(found.slice(0, CHATS_LISTED).map(({ id }) => id));
  const chats = peeks.map(({ id, chat, project, state }) => ({
    chat: chatLink(chat, id),
    project,
    now: STANDS[state],
  }));
  const notShown = found.length - chats.length;
  const text = JSON.stringify({ chats, ...(notShown > 0 && { notShown }) });
  // A name can hold words that came from a mail or a page.
  return toolResult(wrapPageText({ text, origin: 'frink', kind: 'app-data' }).text);
}
