import { z } from 'zod';
import { parentOfChat, stopSubAgentsOf, subAgentOfChat } from '../../../sub-agents';
import { publicProcedure, router } from '../../index';

const chat = z.object({ chatId: z.string().min(1) });

/** Sub-agents as windows show them; `sub-agents:changed` says when to read again. */
export const subAgentsRouter = router({
  /** The sub-agent this chat is, with its live state; null for any other chat. */
  byChat: publicProcedure.input(chat).query(({ input }) => subAgentOfChat(input.chatId)),
  /** The chat it works for; null when this chat is no sub-agent. */
  parent: publicProcedure.input(chat).query(({ input }) => parentOfChat(input.chatId)),
  /** The owner pressed Stop in this tab, so what it started stops too. Not for a stop that only
   * makes way for a message or a move. */
  stopStartedBy: publicProcedure
    .input(z.object({ subChatId: z.string().min(1) }))
    .mutation(({ input }) => stopSubAgentsOf([input.subChatId])),
});
