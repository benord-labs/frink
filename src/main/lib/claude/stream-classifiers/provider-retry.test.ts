import type { SDKAPIRetryMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { claudeApiRetryChunks, codexRetryChunk, codexRetryNotification } from './provider-retry';

/** Teed from CLI 2.1.321 answering a stub server's spend-limit 429. */
const API_RETRY: SDKAPIRetryMessage = {
  type: 'system',
  subtype: 'api_retry',
  attempt: 1,
  max_retries: 2,
  retry_delay_ms: 598,
  error_status: 429,
  error: 'rate_limit',
  session_id: '63c84048-ea1a-4466-8f71-d7703612b016',
  uuid: 'af30572a-dc84-4eb9-8b30-881e8ce73928',
};

const retry = (error: SDKAPIRetryMessage['error'], status: number | null): SDKAPIRetryMessage => ({
  ...API_RETRY,
  error,
  error_status: status,
});

describe('claudeApiRetryChunks', () => {
  it.each([
    [API_RETRY, 'Claude is limiting this login, trying again (1 of 2)'],
    [retry('overloaded', 529), 'Claude is busy, trying again (1 of 2)'],
    [retry('unknown', null), "Can't reach Claude, trying again (1 of 2)"],
    [retry('server_error', 500), 'Claude is having trouble, trying again (1 of 2)'],
  ])('words a retry of %o', (frame, text) => {
    expect(claudeApiRetryChunks(frame)).toEqual([{ type: 'provider-retry', text }]);
  });

  it('ignores every other frame', () => {
    const { uuid, session_id } = API_RETRY;
    const status = { type: 'system', subtype: 'status', status: null, uuid, session_id } as const;
    expect(claudeApiRetryChunks(status)).toEqual([]);
  });
});

describe('codexRetryChunk', () => {
  it.each([
    [
      {
        message: 'Reconnecting... 2/5',
        codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } },
      },
      "Can't reach Codex, trying again (2 of 5)",
    ],
    [
      {
        message: 'Dropped after 12/100 events. Reconnecting... waiting for network',
        codexErrorInfo: 'serverOverloaded',
      },
      'Codex is busy, trying again',
    ],
    [{ message: 'Reconnecting... 1/5' }, 'Codex is having trouble, trying again (1 of 5)'],
  ])('words a retry of %o', (error, text) => {
    const notification = codexRetryNotification.parse({ error, willRetry: true });
    expect(codexRetryChunk(notification)).toEqual({ type: 'provider-retry', text });
  });
});
