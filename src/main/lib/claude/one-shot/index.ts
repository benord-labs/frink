import type {
  Options,
  SDKAssistantMessage,
  SDKMessage,
  SDKPartialAssistantMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { answersOneShots } from '../../../../shared/lib/ai-providers';
import type { SmallCallUse } from '../../../../shared/types/usage-history';
import { type CredentialResult, isResolvedCredential } from '../../credentials';
import { recordSmallCall } from '../../provider/usage-history/small-calls';
import { claudeErrorText } from '../stream-classifiers';
import { isolatedClaudeOptions } from './options';

type OneShotOptions = Pick<
  Options,
  'model' | 'thinking' | 'effort' | 'systemPrompt' | 'outputFormat'
> & {
  /** What it is for, so Settings can show what each use costs. */
  use: SmallCallUse;
  timeoutMs: number;
  /** Called as the answer arrives, each time with the whole of it so far. */
  onText?: (text: string) => void;
  signal?: AbortSignal;
};
type OneShotAnswer = { text: string; structured?: unknown };

const textOf = ({ content }: SDKAssistantMessage['message']) =>
  content.map((block) => ('text' in block ? block.text : '')).join('');

/** The words heard so far in the message now arriving. */
function hear(
  event: SDKPartialAssistantMessage['event'],
  heard: string,
  onText: OneShotOptions['onText'],
): string {
  if (event.type === 'message_start') return '';
  if (event.type !== 'content_block_delta' || event.delta.type !== 'text_delta') return heard;
  const now = heard + event.delta.text;
  onText?.(now);
  return now;
}

/** The whole reply, or null as soon as any message reports an error. */
export async function readAnswer(
  stream: AsyncIterable<SDKMessage>,
  onText?: OneShotOptions['onText'],
  onCost?: (usd: number) => void,
): Promise<OneShotAnswer | null> {
  const answer: OneShotAnswer = { text: '' };
  let heard = '';
  for await (const message of stream) {
    if (message.type === 'stream_event') {
      heard = hear(message.event, heard, onText);
      // Only the last try counts, as a retry says it all again.
      if (!heard) answer.text = '';
    } else if (message.type === 'assistant') {
      if (message.error) return null;
      answer.text += textOf(message.message);
    } else if (message.type === 'result') {
      onCost?.(message.total_cost_usd);
      if (message.subtype !== 'success' || message.is_error) return null;
      // Claude can take many seconds more to close, and the answer must not be lost to the time limit then.
      return { ...answer, structured: message.structured_output };
    }
  }
  return null;
}

/** Starts Claude while the question is still on its way. */
async function* whenReady(prompt: Promise<string>): AsyncGenerator<SDKUserMessage> {
  const content = await prompt;
  yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
}

/** One question to Claude on one login: no tools, no saved session, none of the user's settings or
 * hooks. Null on any failure, so a limit or sign-in notice is never read as the answer. */
export async function askClaudeOnce(
  credential: CredentialResult,
  /** A promise starts Claude now, so that it is ready by the time the question comes. */
  prompt: string | Promise<string>,
  { use, timeoutMs, onText, signal = new AbortController().signal, ...options }: OneShotOptions,
): Promise<OneShotAnswer | null> {
  if (!answersOneShots(credential.type) || !isResolvedCredential(credential)) return null;
  if (signal.aborted) return null;
  const abortController = new AbortController();
  signal.addEventListener('abort', () => abortController.abort());
  const timer = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const stream = query({
      prompt: prompt instanceof Promise ? whenReady(prompt) : prompt,
      options: {
        ...options,
        ...isolatedClaudeOptions(credential),
        includePartialMessages: Boolean(onText),
        abortController,
      },
    });
    const answer = await readAnswer(stream, onText, (usd) => void recordSmallCall(use, usd));
    return signal.aborted ? null : answer;
  } catch (error) {
    if (!signal.aborted) log.warn('[claude-one-shot] failed', claudeErrorText(error));
    return null;
  } finally {
    clearTimeout(timer);
  }
}
