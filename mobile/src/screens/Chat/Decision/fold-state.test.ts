import { expect, it } from 'vitest';
import { foldAtLines, foldState } from './fold-state';

const limit = { height: 100, slack: 20 };

it('is cut until it is measured, and has no rest to ask for until then', () => {
  expect(foldState(undefined, limit, false)).toEqual({ isLong: false, isCut: true });
});

it('stands whole while it is no more than a little too tall', () => {
  expect(foldState(120, limit, false)).toEqual({ isLong: false, isCut: false });
  expect(foldState(101, { height: 100 }, false)).toEqual({ isLong: true, isCut: true });
});

it('opens a long one, which can then be closed again', () => {
  expect(foldState(121, limit, false)).toEqual({ isLong: true, isCut: true });
  expect(foldState(121, limit, true)).toEqual({ isLong: true, isCut: false });
});

it('cuts between two lines of text, which grows with the system’s only so far', () => {
  expect(foldAtLines(20, 1)).toEqual({ height: 120, slack: 30 });
  expect(foldAtLines(20, 3)).toEqual({ height: 240, slack: 60 });
});
