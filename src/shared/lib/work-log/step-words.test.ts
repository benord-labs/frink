import { describe, expect, it } from 'vitest';
import { stepWords } from './step-words';

describe('stepWords', () => {
  it.each([
    ['Bash', 'Running command', 'Ran command'],
    ['Read', 'Reading a file', 'Read a file'],
    ['WebFetch', 'Fetching a page', 'Fetched a page'],
    ['Grep', 'Searching code', 'Searched code'],
    ['Task', 'Agent working', 'Agent finished'],
    ['mcp__frink__frink_flows_list', 'Listing Flows...', 'Listed Flows'],
  ])('%s goes from "%s" to "%s"', (name, running, done) => {
    expect(stepWords(name, false)).toBe(running);
    expect(stepWords(name, true)).toBe(done);
  });

  it('names Frink’s own tools in plain words', () => {
    expect(stepWords('mcp__frink__browser_screenshot', true)).toBe('Taking a picture');
  });

  it('names any other connected tool by its service and itself', () => {
    expect(stepWords('mcp__github__create_issue', true)).toBe('Github · Create Issue');
    expect(stepWords('mcp__claude_ai_Linear__list_issues', false)).toBe('Linear · List Issues');
  });

  it('keeps a name it does not know', () => {
    expect(stepWords('Release task', true)).toBe('Release task');
  });
});
