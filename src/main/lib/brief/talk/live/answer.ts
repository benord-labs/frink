import type { TalkAsk } from '../../../../../shared/types/talk';
import { readReply } from '../../../bot/reader';

/** What a yes would do, in Frink's words. */
function actionOf({ kind, chat, text }: TalkAsk): string {
  if (kind === 'stop') return `Stop what the chat "${chat}" is doing`;
  const what = JSON.stringify(text);
  // The name of one yet to start already says that it is new, and in which project.
  return kind === 'start'
    ? `${chat}, with this task: ${what}`
    : `Send to the chat "${chat}": ${what}`;
}

/** Whether their words are a yes or a no to what Talk asks; null for neither, or when nobody could tell. */
export async function readAnswer(ask: TalkAsk, said: string): Promise<boolean | null> {
  const reply = await readReply({ action: actionOf(ask), bot: null, owner: said.split('\n') });
  return reply === 'yes' || reply === 'no' ? reply === 'yes' : null;
}
