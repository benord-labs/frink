import { describe, expect, it } from 'vitest';
import { type CollapsiblePart, findFinalTextIndex } from './final-text';

const step = (toolCallId?: string): CollapsiblePart => ({ type: 'tool-Bash', toolCallId });
const text = (words = 'Done.'): CollapsiblePart => ({ type: 'text', text: words });

describe('findFinalTextIndex', () => {
  it('finds the answer after the last step', () => {
    expect(findFinalTextIndex([text('On it.'), step(), text()])).toBe(2);
  });

  it('finds none while steps come last, or when there were none', () => {
    expect(findFinalTextIndex([text(), step()])).toBe(-1);
    expect(findFinalTextIndex([text()])).toBe(-1);
    expect(findFinalTextIndex([step(), text('  ')])).toBe(-1);
  });

  it('is not moved by a step inside a subagent card', () => {
    expect(findFinalTextIndex([step('a'), text(), step('a:1')])).toBe(1);
  });
});
