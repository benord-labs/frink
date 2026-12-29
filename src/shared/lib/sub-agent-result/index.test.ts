import { describe, expect, it } from 'vitest';
import { SUB_AGENT_STATES, subAgentWakeSchema } from '../../types/sub-agents';
import { readSubAgentLink } from './index';

const link = {
  id: 's1',
  chatId: 'c1',
  agent: 'codex',
  model: 'gpt-5.6',
  title: 'Clean desk photo',
};
const result = { ...link, state: 'working', next: 'You will be woken when it is done.' };
const text = JSON.stringify(result);

describe('readSubAgentLink', () => {
  it.each([
    ['content blocks', [{ type: 'text', text }]],
    ['a content envelope', { content: [{ type: 'text', text }] }],
    ['structured content', { content: [{ type: 'text', text }], structuredContent: result }],
    ['plain JSON text', text],
    ['the object itself', result],
  ])('reads the link from %s', (_case, output) => {
    expect(readSubAgentLink(output)).toEqual(link);
  });

  it("reads a sub-agent on its provider's own model as null", () => {
    expect(readSubAgentLink({ ...result, model: null })?.model).toBeNull();
    expect(readSubAgentLink({ ...result, model: undefined })?.model).toBeNull();
  });

  it.each([
    ['nothing yet', undefined],
    ['a refusal', [{ type: 'text', text: 'Codex is not signed in.' }]],
    ['an answer from before sub-agents were chats', { answer: 'Done.', pictures: ['/a.png'] }],
    ['an empty chat id', { ...result, chatId: '' }],
  ])('finds none in %s', (_case, output) => {
    expect(readSubAgentLink(output)).toBeNull();
  });
});

describe('subAgentWakeSchema', () => {
  it('tells news of a sub-agent from the words an agent wrote to one', () => {
    for (const state of SUB_AGENT_STATES) {
      const wake = { source: 'sub-agent', subAgent: { ...link, state } };
      expect(subAgentWakeSchema.parse(wake)).toEqual(wake);
    }
    expect(subAgentWakeSchema.safeParse({ source: 'sub-agent' }).success).toBe(false);
  });
});
