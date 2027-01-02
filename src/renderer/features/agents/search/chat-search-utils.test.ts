import { expect, it } from 'vitest';
import { extractSearchableText } from './chat-search-utils';

it('finds nothing in the message a sub-agent’s end woke the chat with, as it is never shown', () => {
  const link = { id: 's1', chatId: 'c1', agent: 'codex', title: 'Clean desk photo' };
  const wake = { source: 'sub-agent', subAgent: { ...link, state: 'done' } };
  const parts = [{ type: 'text' as const, text: 'Call check_agent.' }];
  const found = extractSearchableText([
    { id: 'woken', role: 'user', parts, metadata: wake },
    { id: 'asked', role: 'user', parts, metadata: { source: 'sub-agent' } },
  ]);
  expect(found.map(({ messageId }) => messageId)).toEqual(['asked']);
});

it('finds a steered message as the bubble of its own that it is', () => {
  const steer = {
    type: 'tool-Steer',
    toolCallId: 'steer-1',
    input: { text: 'Use the staging DB', pictures: ['/chat/one.png'] },
  };
  const parts = [steer, { type: 'text' as const, text: 'Switched.' }];
  expect(extractSearchableText([{ id: 'reply', role: 'assistant', parts }])).toEqual([
    { messageId: 'steer-1', partIndex: 0, partType: 'text', text: 'Use the staging DB' },
    { messageId: 'reply', partIndex: 1, partType: 'text', text: 'Switched.' },
  ]);
});
