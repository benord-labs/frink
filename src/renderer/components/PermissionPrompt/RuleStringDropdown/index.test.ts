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
});
