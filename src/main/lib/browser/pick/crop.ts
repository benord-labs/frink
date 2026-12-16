import type { ViewRect } from '../../../../shared/types/browser';
import { type EncodableImage, toComposerCopy } from '../../chat-artifacts';

/** CSS px of page around the element, so the picture shows where it sits. */
const CONTEXT_PX = 8;

/**
 * The image-pixel rectangle that shows `box` (viewport CSS px) in a capture of the whole viewport
 * (`viewport` CSS px wide), or null when the element is off-screen or has no size.
 */
export function cropRegion(
  box: ViewRect,
  viewport: { width: number; height: number },
  image: { width: number; height: number },
): ViewRect | null {
  if (box.width <= 0 || box.height <= 0 || viewport.width <= 0) return null;
  const left = Math.max(0, box.x - CONTEXT_PX);
  const top = Math.max(0, box.y - CONTEXT_PX);
  const right = Math.min(viewport.width, box.x + box.width + CONTEXT_PX);
  const bottom = Math.min(viewport.height, box.y + box.height + CONTEXT_PX);
  if (right - left < 1 || bottom - top < 1) return null;
  const scale = image.width / viewport.width;
  const x = Math.floor(left * scale);
  const y = Math.floor(top * scale);
  const width = Math.min(image.width - x, Math.ceil((right - left) * scale));
  const height = Math.min(image.height - y, Math.ceil((bottom - top) * scale));
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** A composer-sized JPEG of the element as a data URL, or null when it is not on screen. */
export function cropDataUrl(
  image: EncodableImage,
  box: ViewRect | null,
  viewport: { width: number; height: number },
): string | null {
  if (!box) return null;
  const region = cropRegion(box, viewport, image.getSize());
  if (!region) return null;
  const { bytes } = toComposerCopy(image.crop(region));
  return `data:image/jpeg;base64,${bytes.toString('base64')}`;
}
