import type { Settings } from '@anthropic-ai/claude-agent-sdk';
import { getDatabase } from '../../db';
import { subAgentOf } from '../../sub-agents/lookup';
import { isBotHome } from '../home/store';
import { botScope } from '../scope';
import { asksToSend } from './setting';

export type Sender = { chatId: string; subChatId: string; projectPath?: string };

/** `free` goes, `show` waits for the owner's yes, `never` is not sent at all. */
export type SendRule = 'free' | 'show' | 'never';

/** The strictest thing said on the way up to the bot's own chat; `free` in a chat that is not its. */
export function sendRule({ chatId, subChatId }: Sender): SendRule {
  const job = botScope(subChatId);
  if (job) return job.isOwnTask && asksToSend(getDatabase()) ? 'show' : 'free';
  let chat = chatId;
  const said = new Set<string | null>();
  const seen = new Set<string>();
  for (let row = subAgentOf(subChatId); row && !seen.has(row.id);) {
    seen.add(row.id);
    said.add(row.sending);
    chat = row.parentChatId;
    row = subAgentOf(row.parentSubChatId);
  }
  if (!isBotHome(getDatabase(), chat)) return 'free';
  if (said.has('draft')) return 'never';
  return asksToSend(getDatabase()) || said.has('show') ? 'show' : 'free';
}

/** A command shows the owner nothing of what it says, so Claude's reviewer stops it, asked for or not. */
const SEND_RULE =
  "Sending an email or a direct message to a person in the owner's name from a shell command, a script or a web request, even when the owner asked for the message: they have not seen the words. Frink shows them the words when the agent uses its browser or a connected service instead. Writing a draft or a file, git, and requests that only read are not sending.";

export const withSendRule = (
  sender: Sender,
  { autoMode }: Pick<Settings, 'autoMode'>,
): Pick<Settings, 'autoMode'> =>
  sendRule(sender) === 'free'
    ? { ...(autoMode && { autoMode }) }
    : {
        autoMode: {
          ...autoMode,
          hard_deny: [...(autoMode?.hard_deny ?? ['$defaults']), SEND_RULE],
        },
      };

export const DRAFT_ONLY_TOOL =
  'Not used: this job is only for a draft, and this tool may send or change something. Do not do it another way. Give the full text in your answer, and say that it was not sent.';
