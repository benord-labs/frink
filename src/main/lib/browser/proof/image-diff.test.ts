import { describe, expect, it } from 'vitest';
import { type Bitmap, diffFrames, MAX_REGIONS, outlineBoxes, type PixelBox } from './image-diff';

function frame(width: number, height: number, blocks: readonly PixelBox[] = []): Bitmap {
  const data = new Uint8Array(width * height * 4).fill(255);
  for (const block of blocks) {
    for (let y = block.y; y < block.y + block.h; y += 1) {
      for (let x = block.x; x < block.x + block.w; x += 1)
        data.set([0, 0, 0, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function covers(outer: PixelBox, inner: PixelBox): boolean {
  return (
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.w >= inner.x + inner.w &&
    outer.y + outer.h >= inner.y + inner.h
  );
}

describe('diffFrames', () => {
  it('reports nothing for identical frames', () => {
    const before = frame(64, 48, [{ x: 4, y: 4, w: 10, h: 10 }]);
    const after = frame(64, 48, [{ x: 4, y: 4, w: 10, h: 10 }]);
    expect(diffFrames(before, after)).toEqual({ changedPct: 0, regions: [], sizeChanged: false });
  });

  it('boxes one changed block on its tiles and counts its share of pixels', () => {
    const block = { x: 20, y: 10, w: 12, h: 6 };
    const diff = diffFrames(frame(64, 48), frame(64, 48, [block]));
    expect(diff.regions).toEqual([{ x: 16, y: 8, w: 16, h: 8 }]);
    expect(diff.changedPct).toBeCloseTo((72 / (64 * 48)) * 100, 2);
  });

  it('ignores changes under a mask, and leaves them out of the share', () => {
    const block = { x: 20, y: 10, w: 12, h: 6 };
    const diff = diffFrames(frame(64, 48), frame(64, 48, [block]), [{ x: 18, y: 9, w: 20, h: 10 }]);
    expect(diff).toEqual({ changedPct: 0, regions: [], sizeChanged: false });
  });

  it('merges many separate changes into at most 8 boxes that still cover each one', () => {
    const blocks = Array.from({ length: 12 }, (_, i) => ({
      x: (i % 4) * 40 + 4,
      y: Math.floor(i / 4) * 40 + 4,
      w: 6,
      h: 6,
    }));
    const diff = diffFrames(frame(160, 120), frame(160, 120, blocks));
    expect(diff.regions.length).toBeLessThanOrEqual(MAX_REGIONS);
    for (const block of blocks) {
      expect(diff.regions.some((region) => covers(region, block))).toBe(true);
    }
  });

  it('coarsens hundreds of scattered changes into a few boxes', () => {
    const blocks = Array.from({ length: 400 }, (_, i) => ({
      x: (i % 40) * 16,
      y: Math.floor(i / 40) * 16,
      w: 2,
      h: 2,
    }));
    const diff = diffFrames(frame(640, 160), frame(640, 160, blocks));
    expect(diff.regions.length).toBeGreaterThan(0);
    expect(diff.regions.length).toBeLessThanOrEqual(MAX_REGIONS);
  });

  it('compares nothing when the frames differ in size', () => {
    expect(diffFrames(frame(64, 48), frame(48, 64))).toEqual({
      changedPct: 100,
      regions: [],
      sizeChanged: true,
    });
  });
});

describe('outlineBoxes', () => {
  it('draws a 2 px border and leaves the inside and the source untouched', () => {
    const source = frame(16, 16);
    const out = outlineBoxes(source, [{ x: 2, y: 2, w: 10, h: 10 }]);
    const pixel = (data: Uint8Array, x: number, y: number) => [
      ...data.slice((y * 16 + x) * 4, (y * 16 + x) * 4 + 4),
    ];
    expect(pixel(out, 2, 2)).toEqual([0x0b, 0x9e, 0xf5, 0xff]);
    expect(pixel(out, 3, 6)).toEqual([0x0b, 0x9e, 0xf5, 0xff]);
    expect(pixel(out, 6, 6)).toEqual([255, 255, 255, 255]);
    expect(pixel(source.data, 2, 2)).toEqual([255, 255, 255, 255]);
  });
});
