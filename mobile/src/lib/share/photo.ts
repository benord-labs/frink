import { longEdgeResize } from '../long-edge';
import type { SharedPhoto } from './inbox';

const PHOTO_MAX_BYTES = 50 * 1024 * 1024;
const NAME_MAX = 60;

/** The name the other app gave a photo, as a JPEG's. */
export function photoName(uri: string): string {
  const last = uri.startsWith('file:') ? (uri.split('/').pop() ?? '') : '';
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {}
  return `${
    name
      .replace(/\.[^.]*$/, '')
      .replace(/[/\\]/g, '_')
      .slice(0, NAME_MAX) || 'photo'
  }.jpg`;
}

/** Drawn again as our own JPEG: small enough for the computer, without the place it was taken, and
 *  still here once the extension's copy is cleared. */
export async function copyPhoto(uri: string): Promise<SharedPhoto | null> {
  try {
    const { size } = await (await fetch(uri)).blob();
    if (size > PHOTO_MAX_BYTES) return null;
    const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
    const full = await ImageManipulator.manipulate(uri).renderAsync();
    const resize = longEdgeResize(full);
    const image = resize
      ? await ImageManipulator.manipulate(full).resize(resize).renderAsync()
      : full;
    const copy = await image.saveAsync({ compress: 0.85, format: SaveFormat.JPEG });
    return { uri: copy.uri, name: photoName(uri) };
  } catch {
    return null;
  }
}
