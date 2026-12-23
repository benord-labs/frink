import type { Options, SDKAssistantMessage, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { runtimeFor } from '../../../../shared/lib/ai-providers';
import { type CredentialResult, isResolvedCredential } from '../../credentials';
import { claudeErrorText } from '../stream-classifiers';
import { isolatedClaudeOptions } from './options';

type OneShotOptions = Pick<
  Options,
  'model' | 'thinking' | 'effort' | 'systemPrompt' | 'outputFormat'
> & {
  timeoutMs: number;
};
type OneShotAnswer = { text: string; structured?: unknown };

const textOf = ({ content }: SDKAssistantMessage['message']) =>
  content.map((block) => ('text' in block ? block.text : '')).join('');

/** The whole reply, or null as soon as any message reports an error. */
async function readAnswer(stream: AsyncIterable<SDKMessage>): Promise<OneShotAnswer | null> {
  const answer: OneShotAnswer = { text: '' };
  for await (const message of stream) {
    if (message.type === 'assistant') {
      if (message.error) return null;
      answer.text += textOf(message.message);
    } else if (message.type === 'result') {
      if (message.subtype !== 'success' || message.is_error) return null;
      answer.structured = message.structured_output;
    }
  }
  return answer;
}

/** Whether a login of this provider type can answer `askClaudeOnce`. */
export const answersOneShots = (provider: string) => runtimeFor(provider) === 'claude';

/** One question to Claude on one login: no tools, no saved session, none of the user's settings or
 * hooks. Null on any failure, so a limit or sign-in notice is never read as the answer. */
export async function askClaudeOnce(
  credential: CredentialResult,
  prompt: string,
  { timeoutMs, ...options }: OneShotOptions,
): Promise<OneShotAnswer | null> {
  if (!answersOneShots(credential.type) || !isResolvedCredential(credential)) return null;
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), timeoutMs);
  try {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');
    const stream = query({
      prompt,
      options: { ...options, ...isolatedClaudeOptions(credential), abortController },
    });
    const answer = await readAnswer(stream);
    return abortController.signal.aborted ? null : answer;
  } catch (error) {
    log.warn('[claude-one-shot] failed', claudeErrorText(error));
    return null;
  } finally {
    clearTimeout(timer);
  }
}
