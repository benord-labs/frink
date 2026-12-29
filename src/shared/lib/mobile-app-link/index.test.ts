import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mobileEnvelopeSchema } from '../../types/remote/mobile-envelope';
import { APP_PATH, type AppResponseHead, packHead, unpackHead } from '.';
import { createPace } from './pace';
import { createSendWindow } from './send-window';

describe('the head in front of a body', () => {
  it('survives any body, even one that starts with a line of its own', () => {
    const head = { status: 200, headers: [['x-note', 'a\nb']] } satisfies AppResponseHead;
    const body = new Uint8Array([10, 0, 255, 10]);
    expect(unpackHead(packHead(head, body))).toEqual({ head, body });
  });

  it('is refused when it isn’t there, or is too long', () => {
    expect(() => unpackHead(new Uint8Array(10))).toThrow();
    const headers: [string, string][] = [['x', 'y'.repeat(70_000)]];
    expect(() => unpackHead(packHead({ status: 200, headers }))).toThrow();
  });
});

it('gives app requests a path of their own on the channel', () => {
  const part = { t: 'req', id: 1, path: APP_PATH, headers: {}, body: '', end: true };
  expect(mobileEnvelopeSchema.safeParse(part).success).toBe(true);
  expect(mobileEnvelopeSchema.safeParse({ ...part, path: '/api/other' }).success).toBe(false);
});

describe('the pace of app traffic', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** The most frames, and bytes on the relay, that any one minute saw while sending flat out. */
  async function busiestMinute(body: number) {
    const pace = createPace();
    const sent: number[] = [];
    let isOver = false;
    void (async () => {
      while (!isOver) {
        await pace.take(body);
        sent.push(Date.now());
      }
    })();
    for (let second = 0; second < 180; second++) await vi.advanceTimersByTimeAsync(1000);
    isOver = true;
    const most = Math.max(
      ...sent.map((at) => sent.filter((t) => t >= at && t < at + 60_000).length),
    );
    return { frames: most, bytes: most * Math.ceil(body / 3) * 4 };
  }

  it('stays inside what the relay allows, however small or big the frames are', async () => {
    const small = await busiestMinute(100);
    expect(small.frames).toBeLessThanOrEqual(1601);
    expect(small.frames).toBeGreaterThan(1000);
    const big = await busiestMinute(128 * 1024);
    expect(big.bytes).toBeLessThanOrEqual(49 * 1024 * 1024);
    expect(big.bytes).toBeGreaterThan(24 * 1024 * 1024);
  });

  it('counts what already came the other way', async () => {
    const pace = createPace();
    for (let i = 0; i < 700; i++) pace.spent(100);
    const sent = vi.fn();
    void pace.take(100).then(sent);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent).toHaveBeenCalled();
  });
});

describe('the send window', () => {
  /** Sends that wait for the test to acknowledge them. */
  const harness = () => {
    const inWindow = createSendWindow();
    const sent: { name: string; acknowledge: () => void; fail: () => void }[] = [];
    const send = (name: string, bytes: number) =>
      inWindow(bytes, () => {
        const { promise, resolve, reject } = Promise.withResolvers<void>();
        sent.push({ name, acknowledge: resolve, fail: () => reject(new Error('gone')) });
        return promise;
      }).catch(() => {});
    const names = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return sent.map(({ name }) => name).join('');
    };
    return { send, sent, names };
  };

  it('sends small frames without waiting for each, in order, and never more than three', async () => {
    const { send, sent, names } = harness();
    for (const name of 'abcde') void send(name, 1000);
    expect(await names()).toBe('abc');
    sent[1].acknowledge();
    expect(await names()).toBe('abcd');
    sent[0].fail();
    expect(await names()).toBe('abcde');
  });

  it('sends full parts one at a time', async () => {
    const { send, sent, names } = harness();
    void send('a', 175_000);
    void send('b', 175_000);
    void send('c', 1000);
    expect(await names()).toBe('a');
    sent[0].acknowledge();
    expect(await names()).toBe('abc');
  });
});
