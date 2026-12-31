import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SubAgentSending } from '../../../../shared/types/sub-agents';
import { getDatabase } from '../../db';
import { newestFlowRunForSubChatId } from '../../db/repos/task-queries/subchat-driver';
import { flowRuns } from '../../db/schema';
import { subAgentOf } from '../../sub-agents/lookup';
import { isBotHome } from '../home/store';

export type Tab = { chatId: string; subChatId: string };

const startedSchema = z.object({
  _config: z.object({ startedFrom: z.object({ chatId: z.string(), subChatId: z.string() }) }),
});

/** The bot's chat that started the Flow this one works for: see flows.ts. */
function starterOf(subChatId: string): Tab | undefined {
  const db = getDatabase();
  const run = newestFlowRunForSubChatId(db, subChatId).get();
  if (!run) return undefined;
  const { triggerContext } = flowRuns;
  const saved = db.select({ triggerContext }).from(flowRuns).where(eq(flowRuns.id, run.id)).get();
  return startedSchema.safeParse(saved?.triggerContext).data?._config.startedFrom;
}

/** For a chat that works for the bot, through however many others: what it was told on the way about
 * sending. Null for a chat of the owner's own. */
export function toldByBot({ chatId, subChatId }: Tab): Set<SubAgentSending | null> | null {
  const told = new Set<SubAgentSending | null>();
  const seen = new Set<string>();
  let at: Tab | undefined = { chatId, subChatId };
  while (at && !seen.has(at.subChatId)) {
    if (isBotHome(getDatabase(), at.chatId)) return told;
    seen.add(at.subChatId);
    const row = subAgentOf(at.subChatId);
    if (row) told.add(row.sending);
    at = row
      ? { chatId: row.parentChatId, subChatId: row.parentSubChatId }
      : starterOf(at.subChatId);
  }
  return null;
}
