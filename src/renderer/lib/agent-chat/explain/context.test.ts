import { describe, expect, it } from 'vitest';
import { explainContext } from './context';

describe('explainContext', () => {
  it('sends the message answered and the last three earlier replies, each cut short', () => {
    const before = ['one', 'two', 'three', 'x'.repeat(2_000)].flatMap((text) => [
      { role: 'user' as const, text: `ask ${text}` },
      { role: 'assistant' as const, text },
    ]);
    const context = explainContext([...before, { role: 'user', text: 'so?' }], 'Done.', null);

    expect(context).toEqual({
      selected: null,
      reply: 'Done.',
      answering: 'so?',
      earlierReplies: ['two', 'three', 'x'.repeat(1_000)],
      cut: null,
    });
  });

  it('cuts a selection past the limit and says so', () => {
    const context = explainContext([], 'reply', 'a'.repeat(4_001));
    expect(context.selected).toHaveLength(4_000);
    expect(context.cut).toBe('selection');
  });

  it('finds a table by its selected cells, which come without its markup', () => {
    const table = '| Change | Time |\n|---|---|\n| **Today** | 6.1 s |';
    const reply = `${'before '.repeat(3_000)}\n${table}\n${'after '.repeat(3_000)}`;
    expect(explainContext([], reply, 'Change\tTime\nToday\t6.1 s').reply).toContain(table);
  });

  it('keeps the part of a long reply around the selection, wherever its markup breaks it up', () => {
    const reply = `${'before '.repeat(3_000)}Use **a lock** on \`cart.id\` here.${' after'.repeat(3_000)}`;
    const context = explainContext([], reply, 'Use a lock on cart.id here.');

    expect(context.reply).toHaveLength(12_000);
    expect(context.reply.indexOf('Use **a lock**')).toBeGreaterThan(5_900);
    expect(context.reply.indexOf('Use **a lock**')).toBeLessThan(6_100);
    expect(context.cut).toBeNull();
  });

  it('sends the start of a long reply when all of it is asked about, and says so', () => {
    const context = explainContext([], `Start${'x'.repeat(12_000)}`, null);
    expect(context.reply).toMatch(/^Startx{11995}$/);
    expect(context.cut).toBe('reply');
  });
});
