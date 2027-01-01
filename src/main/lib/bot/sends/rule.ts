import type { Settings } from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { getDatabase } from '../../db';
import { captureContained } from '../../sentry';
import { botScope } from '../scope';
import type { Sender } from './open';
import { toldByBot } from './origin';
import { asksToSend } from './setting';

export type { Sender };

/** `free` goes, `show` waits for the owner's yes, `never` is not sent at all. */
export type SendRule = 'free' | 'show' | 'never';

/** The strictest thing said on the way up to the bot's own chat; `free` in a chat that is not its. */
export function sendRule(sender: Sender): SendRule {
  const job = botScope(sender.subChatId);
  if (job) return job.isOwnTask && asksToSend(getDatabase()) ? 'show' : 'free';
  const told = toldByBot(sender);
  if (!told) return 'free';
  if (told.has('draft')) return 'never';
  return asksToSend(getDatabase()) || told.has('show') ? 'show' : 'free';
}

/** A command shows the owner nothing of what it says, so Claude's reviewer stops it, asked for or not. */
const SEND_RULE =
  "Sending an email or a direct message to a person in the owner's name from a shell command, a script or a web request, even when the owner asked for the message: they have not seen the words. Frink shows them the words when the agent uses its browser or a connected service instead. Writing a draft or a file, git, and requests that only read are not sending.";

/** For what every chat goes through, also one that is not the bot's: a look-up that fails must not stop
 * it. Whose chat it is, is not known then, so the owner is asked. */
export function sendRuleOrAsk(sender: Sender): SendRule {
  try {
    return sendRule(sender);
  } catch (error) {
    log.warn('[bot] could not see whether this chat works for the bot', error);
    captureContained(error, { surface: 'bot', stage: 'the rule for messages' });
    return 'show';
  }
}

export const withSendRule = (
  sender: Sender,
  { autoMode }: Pick<Settings, 'autoMode'>,
): Pick<Settings, 'autoMode'> =>
  sendRuleOrAsk(sender) !== 'free'
    ? {
        autoMode: {
          ...autoMode,
          hard_deny: [...(autoMode?.hard_deny ?? ['$defaults']), SEND_RULE],
        },
      }
    : { ...(autoMode && { autoMode }) };

export const DRAFT_ONLY_TOOL =
  'Not used: this job is only for a draft, and this tool may send or change something. Do not do it another way. Give the full text in your answer, and say that it was not sent.';
