import { connectedToolWords } from '@frink/shared/lib/frink-tool-words';
import { stepWords } from '@frink/shared/lib/work-log/step-words';
import { contentGroups, liveStepWords } from '../Message/parts';
import type { BotTurn } from './turns';

/** What one of its steps does, where no connected tool goes by its own name. */
const botStepWords = (name: string, isOver: boolean) =>
  connectedToolWords(name) ?? stepWords(name, isOver);

/** What the bot does for a turn it still answers: `said` by the computer, else read from its steps,
 * else only that it types. Null once its own words show that. */
export function doingNow(
  { messages }: Pick<BotTurn, 'messages'>,
  said: string | null | undefined,
): { words: string } | 'typing' | null {
  if (said) return { words: said };
  const reply = messages.findLast(({ role }) => role !== 'user');
  const last = reply && contentGroups(reply).at(-1);
  if (last?.type === 'tools') return { words: liveStepWords(last.tools, botStepWords) };
  return last?.type === 'text' ? null : 'typing';
}
