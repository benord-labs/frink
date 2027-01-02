import { describe, expect, it } from 'vitest';
import type { PromptData } from '../../../../shared/types/permissions';
import { ruleLabel } from '.';

function browserPrompt(): PromptData {
  return {
    tool: 'BrowserOrigin',
    input: { url: 'https://github.com/login' },
    reason: 'no-matching-rule',
  };
}

describe('ruleLabel', () => {
  it('names browser grants by site in plain words', () => {
    expect(ruleLabel(browserPrompt(), 'BrowserOrigin(https://github.com)')).toBe(
      'github.com in the browser',
    );
    expect(ruleLabel(browserPrompt(), 'BrowserEval(https://github.com)')).toBe(
      'Run scripts on github.com',
    );
  });

  it.each([
    ['Bash(rm:*)', 'any rm command'],
    ['Bash(npm run *)', 'any npm run command'],
    ['Bash(npm run build:*)', 'any npm run command'],
    ['Bash(sudo rm /tmp/x:*)', 'any sudo rm command'],
    ['Bash(echo $\\(date\\))', 'only echo $(date)'],
    ['Bash(*)', 'any command'],
  ])('says which commands %s lets through', (rule, label) => {
    const prompt: PromptData = { tool: 'Bash', input: {}, reason: 'no-matching-rule' };
    expect(ruleLabel(prompt, rule)).toBe(label);
  });

  it.each([
    ['mcp__shortcut-frink__stories-list', 'shortcut-frink · Stories List'],
    ['mcp__shortcut-frink__*', 'shortcut-frink · All tools'],
  ])('names the server and the tool instead of %s', (rule, label) => {
    const prompt: PromptData = { tool: rule, input: {}, reason: 'no-matching-rule' };
    expect(ruleLabel(prompt, rule)).toBe(label);
  });
});
