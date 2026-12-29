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
