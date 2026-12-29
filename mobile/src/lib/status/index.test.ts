import { describe, expect, it } from 'vitest';
import { SUB_AGENT_STATES } from '@frink/shared/types/sub-agents';
import { agentStatus, lastReachedLine } from './index';

describe('agentStatus', () => {
  it('has words for every state, and for one from a newer computer', () => {
    const words = SUB_AGENT_STATES.map((state) => agentStatus(state).word);
    expect(words).toEqual(['Working', 'Done', 'Failed', 'Stopped', 'Cut off', 'Needs you']);
    expect(agentStatus('on_hold')).toEqual({ word: 'On hold', tone: 'quiet', glyph: 'never' });
  });
});

describe('lastReachedLine', () => {
  const now = new Date(2026, 8, 29, 14, 30);
  const line = (day: number) => lastReachedLine(new Date(2026, 8, day, 9, 5).getTime(), now);

  it('gives the time, and the day once that is not today', () => {
    expect(line(29)).toMatch(/^Last reached at \D*0?9\D05/);
    expect(line(28)).toMatch(/^Last reached yesterday at 0?9\D05/);
    expect(line(12)).toMatch(/^Last reached on \D*12\D* at 0?9\D05/);
  });
});
