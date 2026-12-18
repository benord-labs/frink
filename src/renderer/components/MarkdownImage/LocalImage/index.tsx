import { captureException } from '@sentry/electron/renderer';
import { useEffect } from 'react';
import {
  IMAGE_NOT_FOUND,
  type ReadImageFile,
  useReadImageFile,
} from '../../../lib/code-editor/files/use-read-image-file';

/** Reasons an image can't be shown that are the link's, not a fault: missing, not an image, too big. */
const EXPECTED_FAILURES = [IMAGE_NOT_FOUND, 'Not an allowed image type', 'Image too large'];

type LocalImageProps = {
  path: string;
  alt?: string;
  className: string;
  /** Injected in tests, so they need no module mock. */
  readImage?: ReadImageFile;
};

/** An image on this machine, read through the app as a data URL; says why when it can't be. */
export function LocalImage({
  path,
  alt,
  className,
  readImage = useReadImageFile,
}: LocalImageProps) {
  const { dataUrl, error } = readImage(path, { linked: true });
  const message = error?.message;
  useEffect(() => {
    if (message && !EXPECTED_FAILURES.some((reason) => message.startsWith(reason))) {
      captureException(new Error(`Chat image read failed: ${message}`), {
        tags: { surface: 'chat-local-image' },
      });
    }
  }, [message]);
  if (message) {
    return (
      <span className="text-xs italic text-muted-foreground">
        {alt || path}: {message}
      </span>
    );
  }
  return dataUrl ? <img src={dataUrl} alt={alt ?? ''} className={className} /> : null;
}
