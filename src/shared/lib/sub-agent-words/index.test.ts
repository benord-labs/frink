import { expect, it } from 'vitest';
import type { SubAgentState } from '../../types/sub-agents';
import { subAgentName, subAgentNewsLine, subAgentStateLine } from '.';

it('calls a provider by the name people know', () => {
  expect(subAgentName('codex')).toBe('Codex');
  expect(subAgentName('somebody-new')).toBe('somebody-new');
});

it('says in one line how a sub-agent ended', () => {
  const line = (state: SubAgentState) => subAgentNewsLine('Codex', state, 'Clean desk photo');
  expect(line('done')).toBe('Codex finished: Clean desk photo');
  expect(line('failed')).toBe('Codex couldn’t finish: Clean desk photo');
  expect(line('cut_off')).toBe('Codex was cut off: Clean desk photo');
});

it('says how a sub-agent stands, and why when it did not get to the end', () => {
  const problem = 'Codex is not signed in.';
  expect(subAgentStateLine('failed', problem)).toBe('Failed: Codex is not signed in.');
  expect(subAgentStateLine('failed', null)).toBe('Failed');
  expect(subAgentStateLine('working', problem)).toBe('Working');
  expect(subAgentStateLine('needs_permission', problem)).toBe('Needs your OK');
});
