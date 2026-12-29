import { describe, expect, it } from 'vitest';
import { isChatTaskStatus, TASK_STATUS_PRIORITY, TASK_STATUS_WORDS } from './index';

describe('isChatTaskStatus', () => {
  it('knows the statuses that have words, and no inherited name', () => {
    expect(isChatTaskStatus('needs_attention')).toBe(true);
    expect(isChatTaskStatus('interrupted')).toBe(false);
    expect(isChatTaskStatus('toString')).toBe(false);
  });
});

describe('TASK_STATUS_PRIORITY', () => {
  it('ranks every status that has words, with what needs the person first', () => {
    expect([...TASK_STATUS_PRIORITY.keys()].sort()).toEqual(Object.keys(TASK_STATUS_WORDS).sort());
    expect(Math.max(...TASK_STATUS_PRIORITY.values())).toBe(
      TASK_STATUS_PRIORITY.get('needs_attention'),
    );
  });
});
