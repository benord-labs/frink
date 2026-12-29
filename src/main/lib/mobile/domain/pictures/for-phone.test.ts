import { expect, it, vi } from 'vitest';
import type { EncodableImage } from '../../../chat-artifacts';
import { pictureForPhone } from './for-phone';

const START = [0xff, 0xd8];
const segment = (marker: number, body: string) => {
  const size = Buffer.alloc(2);
  size.writeUInt16BE(body.length + 2);
  return Buffer.concat([Buffer.from([0xff, marker]), size, Buffer.from(body, 'latin1')]);
};
const EXIF = segment(0xe1, 'Exif\0\0which way up');
const photo = (...segments: Buffer[]) =>
  Buffer.concat([
    Buffer.from(START),
    ...segments,
    segment(0xda, 'scan'),
    // The picture itself is not read for segments.
    EXIF,
    Buffer.alloc(500_000),
  ]);
const SMALL = Buffer.from([...START, 0xff, 0xdb, 1, 2]);

/** What Electron makes of a picture: its size, and nothing of which way up it is. */
function electronReads(width = 4_032, height = 3_024) {
  const resize = vi.fn((to: { width: number; height: number }) => imageOf(to));
  const crop = vi.fn();
  const imageOf = (size: { width: number; height: number }): EncodableImage => ({
    getSize: () => size,
    resize,
    crop,
    toJPEG: () => SMALL,
    toPNG: () => SMALL,
  });
  const read = () => ({ ...imageOf({ width, height }), isEmpty: () => false });
  return { read, resize, crop };
}
const sent = (image: string | null) => Buffer.from(image?.split(',')[1] ?? '', 'base64');

it('goes as it is when it is small', () => {
  const bytes = Buffer.from('small');
  expect(pictureForPhone(bytes, 'image/png')).toBe(
    `data:image/png;base64,${bytes.toString('base64')}`,
  );
});

it('stays the right way up when it is made smaller', () => {
  const { read } = electronReads();
  const image = pictureForPhone(photo(segment(0xe0, 'JFIF'), EXIF), 'image/jpeg', read);
  expect(image).toMatch(/^data:image\/jpeg;/);
  expect(sent(image)).toEqual(Buffer.concat([SMALL.subarray(0, 2), EXIF, SMALL.subarray(2)]));
});

it('is only made smaller when it does not say which way up it is', () => {
  const { read } = electronReads();
  expect(sent(pictureForPhone(photo(segment(0xe0, 'JFIF')), 'image/jpeg', read))).toEqual(SMALL);
  // Cut off in the middle, and no JPEG at all.
  const cut = Buffer.concat([
    Buffer.from([...START, 0xff, 0xe0, 0xff, 0xff]),
    Buffer.alloc(400_000),
  ]);
  expect(sent(pictureForPhone(cut, 'image/jpeg', read))).toEqual(SMALL);
  expect(sent(pictureForPhone(Buffer.alloc(500_000), 'image/png', read))).toEqual(SMALL);
});

it('is never cut off, however tall', () => {
  const { read, resize, crop } = electronReads(1_170, 5_000);
  pictureForPhone(photo(), 'image/jpeg', read);
  expect(crop).not.toHaveBeenCalled();
  expect(resize).toHaveBeenCalledWith(expect.objectContaining({ width: 367, height: 1_568 }));
});

it('goes as it is when Electron cannot read it, unless it is far too big', () => {
  const read = () => ({ ...electronReads(0, 0).read(), isEmpty: () => true });
  const webp = Buffer.alloc(3_400_000, 1);
  expect(pictureForPhone(webp, 'image/webp', read)).toMatch(/^data:image\/webp;base64,/);
  expect(sent(pictureForPhone(webp, 'image/webp', read))).toHaveLength(webp.length);
  expect(pictureForPhone(Buffer.alloc(9_000_000), 'image/webp', read)).toBeNull();
});
