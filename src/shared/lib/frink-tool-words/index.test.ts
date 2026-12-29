import { describe, expect, it } from 'vitest';
import { connectedName, connectedToolWords, frinkToolWords } from '.';

describe('what a tool is doing, in plain words', () => {
  it.each([
    ['mcp__frink__tasks', undefined, 'Checking the plan'],
    ['mcp__frink__remember', undefined, 'Making a note'],
    ['mcp__frink__list_agents', undefined, 'Seeing who can help'],
    ['mcp__frink__ask_agent', undefined, 'Getting some help'],
    ['mcp__frink__check_agent', undefined, 'Checking on the helper'],
    ['mcp__frink__stop_agent', undefined, 'Stopping the helper'],
    ['mcp__frink__browser_act', 'type', 'Filling in the form'],
    ['mcp__frink__browser_act', 'unheard_of', 'Using the page'],
    ['mcp__frink__searchProjects', undefined, 'Working on it'],
    ['mcp__app_stockroom__get_phone', undefined, 'Checking Stockroom'],
    ['mcp__plugin_notion_notion__search', undefined, 'Checking Notion'],
    ['mcp__claude_ai_Google_Drive__search', undefined, 'Checking Google Drive'],
    ['Bash', undefined, null],
  ])('%s %s is %s', (tool, action, words) => {
    expect(connectedToolWords(tool, action)).toBe(words);
  });

  it('names the app or service behind a server', () => {
    expect(connectedName('app_stockroom')).toBe('Stockroom');
    expect(connectedName('plugin_notion_notion')).toBe('Notion');
    expect(connectedName('github')).toBe('Github');
  });

  it("knows only Frink's own tools, whatever another server calls its tools", () => {
    expect(frinkToolWords('mcp__other__tasks')).toBeNull();
    expect(frinkToolWords('mcp__frink__searchProjects')).toBeNull();
  });
});
