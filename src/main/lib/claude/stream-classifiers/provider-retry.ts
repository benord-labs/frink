/** Providers retry failed model calls themselves (Claude's CLI up to 10 times over minutes) and
 * report each attempt; shown live, so a turn never looks hung while it waits. */

import type { SDKAssistantMessageError, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { UIMessageChunk } from '../types';

type RetryCause = 'limited' | 'busy' | 'unreachable' | 'trouble';

const CAUSE_WORDS: Record<RetryCause, (provider: string) => string> = {
  limited: (provider) => `${provider} is limiting this login`,
  busy: (provider) => `${provider} is busy`,
  unreachable: (provider) => `Can't reach ${provider}`,
  trouble: (provider) => `${provider} is having trouble`,
};

function providerRetryChunk(
  provider: 'Claude' | 'Codex',
  cause: RetryCause,
  tries?: readonly [attempt: number, max: number],
): UIMessageChunk {
  const count = tries ? ` (${tries[0]} of ${tries[1]})` : '';
  return { type: 'provider-retry', text: `${CAUSE_WORDS[cause](provider)}, trying again${count}` };
}

const CLAUDE_CAUSES: Partial<Record<SDKAssistantMessageError, RetryCause>> = {
  rate_limit: 'limited',
  overloaded: 'busy',
};

/** The SDK's `api_retry` frame; a null status or `no_response` means no HTTP answer came back. */
export function claudeApiRetryChunks(frame: SDKMessage): UIMessageChunk[] {
  if (frame.type !== 'system' || frame.subtype !== 'api_retry') return [];
  const cause =
    frame.error_status === null || frame.no_response
      ? 'unreachable'
      : (CLAUDE_CAUSES[frame.error] ?? 'trouble');
  return [providerRetryChunk('Claude', cause, [frame.attempt, frame.max_retries])];
}

const codexCauseName = z.enum([
  'rateLimitExceeded',
  'usageLimitExceeded',
  'serverOverloaded',
  'httpConnectionFailed',
  'responseStreamConnectionFailed',
  'responseStreamDisconnected',
]);

const CODEX_CAUSES: Record<z.infer<typeof codexCauseName>, RetryCause> = {
  rateLimitExceeded: 'limited',
  usageLimitExceeded: 'limited',
  serverOverloaded: 'busy',
  httpConnectionFailed: 'unreachable',
  responseStreamConnectionFailed: 'unreachable',
  responseStreamDisconnected: 'unreachable',
};

/** A bare variant name, or a one-key object for the variants that carry an HTTP status. */
const codexErrorInfo = z.union([
  codexCauseName,
  z
    .record(z.string(), z.unknown())
    .transform((info) => Object.keys(info)[0])
    .pipe(codexCauseName),
]);

/** Codex's `error` notification that it will retry itself, e.g. "Reconnecting... 2/5". */
export const codexRetryNotification = z.object({
  willRetry: z.literal(true),
  error: z
    .object({
      message: z.string().catch(''),
      codexErrorInfo: codexErrorInfo.optional().catch(undefined),
    })
    .catch({ message: '', codexErrorInfo: undefined }),
});

export function codexRetryChunk({ error }: z.infer<typeof codexRetryNotification>): UIMessageChunk {
  const counts = /Reconnecting\.\.\. (\d+)\/(\d+)/.exec(error.message);
  const cause = error.codexErrorInfo ? CODEX_CAUSES[error.codexErrorInfo] : 'trouble';
  return providerRetryChunk(
    'Codex',
    cause,
    counts ? [Number(counts[1]), Number(counts[2])] : undefined,
  );
}
