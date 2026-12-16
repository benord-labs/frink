/** The part of Electron's NativeImage the encoders use; tests pass a stand-in with the same shape. */
export interface EncodableImage {
  getSize(): { width: number; height: number };
  resize(options: {
    width: number;
    height: number;
    quality?: 'good' | 'better' | 'best';
  }): EncodableImage;
  crop(rect: { x: number; y: number; width: number; height: number }): EncodableImage;
  toJPEG(quality: number): Buffer;
  toPNG(): Buffer;
}

/** What the model sees: about 1,300 Claude image tokens at 1280x800. */
const MODEL_VIEW = { maxWidth: 1280, maxHeight: 1568, quality: 80 } as const;
const USER_COPY = { maxEdge: 4096, quality: 90 } as const;
const COMPOSER_COPY = { maxEdge: 1568, quality: 85 } as const;

export type EncodedImage = { bytes: Buffer; width: number; height: number };

/** `scale` is CSS pixels per image pixel, so a point on the image maps back to the page. */
export type ModelView = EncodedImage & { scale: number; truncated: boolean };

function resizeTo(img: EncodableImage, width: number, height: number): EncodableImage {
  const size = img.getSize();
  if (size.width === width && size.height === height) return img;
  return img.resize({ width, height, quality: 'best' });
}

/** Fits the long edge within `maxEdge`, never enlarging. */
function fitLongEdge(img: EncodableImage, maxEdge: number): EncodableImage {
  const { width, height } = img.getSize();
  const factor = Math.min(1, maxEdge / Math.max(width, height));
  return resizeTo(
    img,
    Math.max(1, Math.round(width * factor)),
    Math.max(1, Math.round(height * factor)),
  );
}

function encoded(img: EncodableImage, bytes: Buffer): EncodedImage {
  const { width, height } = img.getSize();
  return { bytes, width, height };
}

/**
 * The model copy: at most 1280 CSS px wide, JPEG q80. A capture taller than 1568 px at that width
 * is cropped from the top and reported as truncated.
 */
export function toModelView(img: EncodableImage, cssWidth: number): ModelView {
  const size = img.getSize();
  const targetWidth = Math.max(1, Math.round(Math.min(cssWidth, MODEL_VIEW.maxWidth, size.width)));
  const factor = targetWidth / size.width;
  const fullHeight = Math.max(1, Math.round(size.height * factor));
  const truncated = fullHeight > MODEL_VIEW.maxHeight;
  const source = truncated
    ? img.crop({ x: 0, y: 0, width: size.width, height: Math.floor(MODEL_VIEW.maxHeight / factor) })
    : img;
  const view = resizeTo(source, targetWidth, truncated ? MODEL_VIEW.maxHeight : fullHeight);
  return {
    ...encoded(view, view.toJPEG(MODEL_VIEW.quality)),
    scale: cssWidth / targetWidth,
    truncated,
  };
}

/** The user's copy: device pixels, long edge at most 4096, JPEG q90. */
export function toUserCopy(img: EncodableImage): EncodedImage {
  const copy = fitLongEdge(img, USER_COPY.maxEdge);
  return encoded(copy, copy.toJPEG(USER_COPY.quality));
}

/** A capture headed for the composer: providers downscale past 1568 px anyway. */
export function toComposerCopy(img: EncodableImage): EncodedImage {
  const copy = fitLongEdge(img, COMPOSER_COPY.maxEdge);
  return encoded(copy, copy.toJPEG(COMPOSER_COPY.quality));
}

/** Lossless 1x CSS-pixel frame, for comparisons that must not see JPEG noise. */
export function toLosslessFrame(img: EncodableImage, cssWidth: number): EncodedImage {
  const { width, height } = img.getSize();
  const factor = Math.min(1, cssWidth / width);
  const frame = resizeTo(
    img,
    Math.max(1, Math.round(width * factor)),
    Math.max(1, Math.round(height * factor)),
  );
  return encoded(frame, frame.toPNG());
}
