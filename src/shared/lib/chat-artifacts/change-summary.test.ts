import { expect, it } from 'vitest';
import { changeSummary } from './change-summary';

const picture = (width = 390) => ({
  path: 'shot.png',
  width,
  height: 844,
  bytes: 1,
  mime: 'image/png' as const,
});
const proof = (changedPct: number) => ({
  before: picture(),
  after: picture(),
  regions: [{ x: 0, y: 0, w: 10, h: 10 }],
  changedPct,
});

it('says how much of the page changed', () => {
  expect(changeSummary(proof(12.4))).toBe('12% changed');
  expect(changeSummary(proof(0.2))).toBe('<1% changed');
});

it('says so when nothing changed, or the screen itself did', () => {
  expect(changeSummary({ ...proof(0), regions: [] })).toBe('No visible change');
  expect(changeSummary({ ...proof(40), after: picture(1280) })).toBe('Screen size changed');
});
