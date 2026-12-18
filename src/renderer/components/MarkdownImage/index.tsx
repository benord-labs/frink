import { lazy, Suspense } from 'react';
import type { ExtraProps } from 'streamdown';
import { decodeUriPath, isWindowsAbsolutePath } from '../../../shared/lib/path-normalization';

// Loaded on first use, so rendering chat markdown never pulls in the app's data client.
const LocalImage = lazy(() =>
  import('./LocalImage').then((module) => ({ default: module.LocalImage })),
);

const IMAGE_CLASS = 'my-4 max-w-full rounded-lg';

/** The path of an image on this machine (`/a.png`, `C:\a.png`, `file:///a.png`); null for a web one. */
export function localImagePath(src: string | undefined): string | null {
  if (!src) return null;
  // Markdown escapes a path's spaces and backslashes (`C:%5Cshots`), so decode before reading it.
  if (src.startsWith('file://')) {
    const path = decodeUriPath(src.slice('file://'.length).replace(/^[^/]*/, ''));
    return isWindowsAbsolutePath(path.slice(1)) ? path.slice(1) : path;
  }
  const path = decodeUriPath(src);
  if (isWindowsAbsolutePath(path)) return path;
  return path.startsWith('/') && !path.startsWith('//') ? path : null;
}

/** An image in rendered markdown. The page can't load a path on this machine, so the app reads it. */
export function MarkdownImage({ src, alt }: ExtraProps & { src?: string; alt?: string }) {
  const path = localImagePath(src);
  if (!path) return <img src={src} alt={alt ?? ''} className={IMAGE_CLASS} />;
  return (
    <Suspense fallback={null}>
      <LocalImage path={path} alt={alt} className={IMAGE_CLASS} />
    </Suspense>
  );
}
