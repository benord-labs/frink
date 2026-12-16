import { describe, expect, it } from 'vitest';
import { type EncodableImage, toLosslessFrame, toModelView, toUserCopy } from './encode';

type Op = { op: 'resize' | 'crop' | 'jpeg' | 'png'; detail: string };

/** A stand-in for NativeImage that records what the encoder asked of it. */
function fakeImage(width: number, height: number, ops: Op[]): EncodableImage {
  return {
    getSize: () => ({ width, height }),
    resize: (o) => {
      ops.push({ op: 'resize', detail: `${o.width}x${o.height}` });
      return fakeImage(o.width, o.height, ops);
    },
    crop: (r) => {
      ops.push({ op: 'crop', detail: `${r.x},${r.y} ${r.width}x${r.height}` });
      return fakeImage(r.width, r.height, ops);
    },
    toJPEG: (quality) => {
      ops.push({ op: 'jpeg', detail: `q${quality} ${width}x${height}` });
      return Buffer.from('jpeg');
    },
    toPNG: () => {
      ops.push({ op: 'png', detail: `${width}x${height}` });
      return Buffer.from('png');
    },
  };
}

describe('toModelView', () => {
  it('scales a retina capture down to CSS width and reports CSS px per image px', () => {
    const ops: Op[] = [];
    const view = toModelView(fakeImage(2560, 1600, ops), 1280);
    expect(view).toMatchObject({ width: 1280, height: 800, scale: 1, truncated: false });
    expect(ops).toEqual([
      { op: 'resize', detail: '1280x800' },
      { op: 'jpeg', detail: 'q80 1280x800' },
    ]);
  });

  it('caps a wide page at 1280 px so scale maps model clicks back to the page', () => {
    const view = toModelView(fakeImage(1920, 1080, []), 1920);
    expect(view).toMatchObject({ width: 1280, height: 720, scale: 1.5, truncated: false });
  });

  it('crops a tall full-page capture from the top and says it was truncated', () => {
    const ops: Op[] = [];
    const view = toModelView(fakeImage(2560, 10_000, ops), 1280);
    expect(view).toMatchObject({ width: 1280, height: 1568, truncated: true });
    expect(ops[0]).toEqual({ op: 'crop', detail: '0,0 2560x3136' });
  });

  it('leaves a capture that already fits untouched apart from encoding', () => {
    const ops: Op[] = [];
    toModelView(fakeImage(390, 844, ops), 390);
    expect(ops).toEqual([{ op: 'jpeg', detail: 'q80 390x844' }]);
  });
});

describe('toUserCopy and toLosslessFrame', () => {
  it('keeps device pixels for the user unless the long edge passes 4096', () => {
    expect(toUserCopy(fakeImage(2560, 1600, []))).toMatchObject({ width: 2560, height: 1600 });
    const ops: Op[] = [];
    expect(toUserCopy(fakeImage(2560, 16_000, ops))).toMatchObject({ width: 655, height: 4096 });
    expect(ops.at(-1)).toEqual({ op: 'jpeg', detail: 'q90 655x4096' });
  });

  it('writes comparison frames as PNG at 1x CSS pixels', () => {
    const ops: Op[] = [];
    expect(toLosslessFrame(fakeImage(2560, 1600, ops), 1280)).toMatchObject({
      width: 1280,
      height: 800,
    });
    expect(ops.at(-1)).toEqual({ op: 'png', detail: '1280x800' });
  });
});
