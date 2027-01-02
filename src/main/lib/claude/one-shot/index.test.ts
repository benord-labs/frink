import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import { readAnswer } from '.';

type Event =
  | { type: 'message_start' }
  | { type: 'content_block_delta'; delta: { type: 'text_delta'; text: string } };
type Frame =
  | { type: 'stream_event'; event: Event }
  | { type: 'assistant'; error?: string; message: { content: { text: string }[] } }
  | { type: 'result'; subtype: string; is_error: boolean; total_cost_usd?: number };

async function* framesOf(...frames: Frame[]): AsyncGenerator<SDKMessage> {
  for (const frame of frames) {
    // SAFETY: the reader looks only at the fields these frames have.
    yield frame as SDKMessage;
  }
}

const start: Frame = { type: 'stream_event', event: { type: 'message_start' } };
const words = (text: string): Frame => ({
  type: 'stream_event',
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
});
const whole = (text: string, error?: string): Frame => ({
  type: 'assistant',
  error,
  message: { content: [{ text }] },
});
const done: Frame = { type: 'result', subtype: 'success', is_error: false };

describe('readAnswer', () => {
  it('starts again when Claude retries, so no words are said twice', async () => {
    const onText = vi.fn();
    const answer = await readAnswer(
      framesOf(
        start,
        words('It is '),
        whole('It is '),
        start,
        words('It is '),
        words('a lock.'),
        whole('It is a lock.'),
        done,
      ),
      onText,
    );

    expect(onText.mock.calls.flat()).toEqual(['It is ', 'It is ', 'It is a lock.']);
    expect(answer?.text).toBe('It is a lock.');
  });

  it('never passes on a usage limit notice as the answer', async () => {
    const onText = vi.fn();
    const answer = await readAnswer(
      framesOf(whole('You have hit your limit.', 'rate_limit'), done),
      onText,
    );

    expect(answer).toBeNull();
    expect(onText).not.toHaveBeenCalled();
  });

  it('has the answer at once when Claude is slow to close', async () => {
    const closes = Promise.withResolvers<void>();
    async function* slow(): AsyncGenerator<SDKMessage> {
      yield* framesOf(start, whole('Yes.'), done);
      await closes.promise;
    }
    const answer = readAnswer(slow()).then((each) => each?.text);
    const late = new Promise((resolve) => setTimeout(resolve, 1_000, 'too late'));
    expect(await Promise.race([answer, late])).toBe('Yes.');
    closes.resolve();
  });

  it('has none when Claude stopped halfway', async () => {
    expect(await readAnswer(framesOf(start, words('It is '), whole('It is ')))).toBeNull();
  });

  it('reports what a call cost, also when it failed', async () => {
    const onCost = vi.fn();
    const failed: Frame = {
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      total_cost_usd: 0.02,
    };
    expect(await readAnswer(framesOf(whole('It is'), failed), undefined, onCost)).toBeNull();
    expect(onCost).toHaveBeenCalledExactlyOnceWith(0.02);
  });
});
