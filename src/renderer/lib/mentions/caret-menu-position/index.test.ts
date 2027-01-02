// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { caretMenuPosition } from './index';

type Side = { current: 'above' | 'below' | null };

const place = (top: number, left: number, placementRef: Side = { current: null }, leftOffset = 0) =>
  caretMenuPosition({
    position: { top, left },
    width: 320,
    requestedHeight: 200,
    leftOffset,
    placementRef,
  });

describe('caretMenuPosition', () => {
  beforeEach(() => {
    window.innerWidth = 1000;
    window.innerHeight = 800;
  });

  it('opens below the line being typed, or above it when only that side has room', () => {
    expect(place(100, 50, undefined, -4)).toEqual({
      top: 128,
      left: 46,
      maxHeight: 200,
      transform: 'translateY(0)',
    });
    expect(place(700, 50)).toEqual({
      top: 692,
      left: 50,
      maxHeight: 200,
      transform: 'translateY(-100%)',
    });
  });

  it('stays on the side it opened on, shrinking to the room there but never under 80px', () => {
    const side: Side = { current: null };
    place(100, 50, side);

    expect(place(650, 50, side)).toMatchObject({ top: 678, maxHeight: 112 });
    expect(place(750, 50, side)).toMatchObject({ top: 778, maxHeight: 80 });
  });

  it("keeps clear of the window's left and right edges", () => {
    expect(place(100, 2).left).toBe(10);
    expect(place(100, 900).left).toBe(670);
  });
});
