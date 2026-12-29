import { nativeImage } from 'electron';
import { type EncodableImage, toComposerCopy } from '../../../chat-artifacts';

/** A picture no bigger than this goes as it is. */
const SMALL_BYTES = 400_000;
/** And so does one Electron cannot read, such as a webp, up to this: the phone can. */
const UNREADABLE_BYTES = 8_000_000;

/** The part of a JPEG that says which way up it is. */
function exifOf(bytes: Buffer): Buffer | null {
  if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8) return null;
  // Segments follow each other, each with its length, until the picture itself (0xda) begins.
  for (let at = 2; at + 8 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] !== 0xda;) {
    const end = at + 2 + bytes.readUInt16BE(at + 2);
    const isExif = bytes[at + 1] === 0xe1 && bytes.toString('latin1', at + 4, at + 8) === 'Exif';
    if (isExif) return bytes.subarray(at, end);
    at = end;
  }
  return null;
}

/** Electron reads a photo without turning it the right way up, and drops the part that says so. */
function turnedAs(original: Buffer, jpeg: Buffer): Buffer {
  const exif = exifOf(original);
  return exif ? Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]) : jpeg;
}

type ReadImage = (bytes: Buffer) => EncodableImage & { isEmpty: () => boolean };

/** All of a picture as a data URL a phone can take; null when it cannot be sent. */
export function pictureForPhone(
  bytes: Buffer,
  mime: string,
  read: ReadImage = (from) => nativeImage.createFromBuffer(from),
): string | null {
  const asItIs = () => `data:${mime};base64,${bytes.toString('base64')}`;
  if (bytes.length <= SMALL_BYTES) return asItIs();
  const image = read(bytes);
  if (image.isEmpty()) return bytes.length <= UNREADABLE_BYTES ? asItIs() : null;
  const small = turnedAs(bytes, toComposerCopy(image).bytes);
  return `data:image/jpeg;base64,${small.toString('base64')}`;
}
