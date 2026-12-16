import { describe, expect, it } from 'vitest';
import { browserPartition } from './partition';

describe('browserPartition', () => {
  it('shares one persistent profile across a project and keeps general chats in memory', () => {
    expect(browserPartition('proj_1', 'chat-a')).toBe('persist:frink-browser-proj_1');
    expect(browserPartition('proj_1', 'chat-b')).toBe('persist:frink-browser-proj_1');
    expect(browserPartition(null, 'chat-a')).toBe('frink-browser-chat-chat-a');
  });

  it('refuses ids that could escape or merge partitions', () => {
    expect(() => browserPartition('../x', 'chat-a')).toThrow(/project id/);
    expect(() => browserPartition('', 'chat-a')).toThrow(/project id/);
    expect(() => browserPartition(null, 'a b')).toThrow(/chat id/);
  });
});
