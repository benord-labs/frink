import { describe, expect, it } from 'vitest';
import type { BotJobState } from '../../../types/bot';
import { dayText, liftOpen, weave, type Woven } from '.';

const at = (day: number, hour: number): number => new Date(2030, 0, day, hour).getTime();
const item = (id: string, when: number, state: BotJobState = 'done') => ({ id, at: when, state });
type Item = ReturnType<typeof item>;
const names = (woven: Woven<Item>[] | undefined) =>
  woven?.map((entry) => (entry.kind === 'day' ? 'day' : entry.item.id));

describe('weave', () => {
  it('puts work between the messages it came between', () => {
    const { before, days, after } = weave(
      [
        { id: 'a', at: at(2, 9) },
        { id: 'b', at: at(2, 12) },
      ],
      [item('early', at(2, 8)), item('middle', at(2, 10)), item('late', at(2, 13))],
    );
    expect(names(before)).toEqual(['day', 'early']);
    expect(names(after.get('a'))).toEqual(['middle']);
    expect(names(after.get('b'))).toEqual(['late']);
    expect(days.size).toBe(0);
  });

  it('draws one line where a day begins, above a message or above work', () => {
    const { days, after } = weave(
      [
        { id: 'a', at: at(2, 9) },
        { id: 'b', at: at(4, 9) },
      ],
      [item('next day', at(3, 8)), item('same day', at(3, 9))],
    );
    expect([...days.keys()]).toEqual(['a', 'b']);
    expect(names(after.get('a'))).toEqual(['day', 'next day', 'same day']);
  });

  it('never moves work above a message whose time is unknown', () => {
    const { before, after } = weave(
      [
        { id: 'a', at: null },
        { id: 'b', at: at(2, 12) },
      ],
      [item('early', at(2, 8))],
    );
    expect(before).toEqual([]);
    expect(names(after.get('a'))).toEqual(['day', 'early']);
  });

  it('shows work when nobody has said anything yet', () => {
    expect(names(weave([], [item('only', at(2, 8))]).before)).toEqual(['day', 'only']);
  });
});

describe('liftOpen', () => {
  it('shows what is still open while older messages are not loaded, and hides what is over', () => {
    const work = [item('over', at(1, 8)), item('asks', at(1, 9), 'waiting')];
    const { before, after } = liftOpen(weave([{ id: 'a', at: at(2, 9) }], work), null);
    expect(before).toEqual([]);
    expect(names(after.get('a'))).toEqual(['asks']);
  });
});

it('names the last two days, and gives the date of any other', () => {
  const now = at(9, 12);
  expect(dayText(at(9, 1), now)).toBe('Today');
  expect(dayText(at(8, 23), now)).toBe('Yesterday');
  expect(dayText(at(2, 1), now)).toMatch(/2/);
});
