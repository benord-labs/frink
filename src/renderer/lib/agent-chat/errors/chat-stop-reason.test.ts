import { describe, expect, it } from 'vitest';
import { chatStopReason } from './chat-stop-reason';

describe('chatStopReason', () => {
  const reason = (category: string, canContinue = false, isLoginRemoved = false) =>
    chatStopReason({ category, canContinue, isLoginRemoved });

  it('says what happened, and that a part-written reply is kept', () => {
    expect(reason('UNKNOWN')).toBe('The agent stopped before it could answer.');
    expect(reason('UNKNOWN', true)).toBe("The reply stopped early. What's above is kept.");
    expect(reason('MESSAGE_NOT_DELIVERED')).toBe("This message didn't reach the agent.");
    expect(reason('NETWORK_ERROR', true)).toBe(
      "Frink couldn't reach the internet. What's above is kept.",
    );
  });

  it('puts a removed login first, since nothing else can help before it', () => {
    expect(reason('NETWORK_ERROR', true, true)).toBe(
      "This chat's login was removed. It needs another one to go on.",
    );
  });
});
