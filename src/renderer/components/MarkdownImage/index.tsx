import { lazy, Suspense, useState } from 'react';
import type { ExtraProps } from 'streamdown';
import { decodeUriPath, isWindowsAbsolutePath } from '../../../shared/lib/path-normalization';
import { ClickToLoad } from '../ClickToLoad';

// Loaded on first use, so rendering chat markdown never pulls in the app's data client.
const LocalImage = lazy(() =>
  import('./LocalImage').then((module) => ({ default: module.LocalImage })),
);

const IMAGE_CLASS = 'my-4 max-w-full rounded-lg';

/** The path of an image the app reads itself (`/a.png`, `C:\\a.png`, `file:///a.png`); null for a web one. */
export function localImagePath(src: string | undefined): string | null {
  if (!src) return null;
  // Read a file address the way the browser would, whatever its case or stray blanks.
  const { href } = /^\W*f/i.test(src) && URL.canParse(src) ? new URL(src) : { href: src.trim() };
  // Markdown escapes a path's spaces and backslashes (`C:%5Cshots`), so decode before reading it.
  if (href.startsWith('file://')) {
    const path = decodeUriPath(href.slice('file://'.length).replace(/^[^/]*/, ''));
    return isWindowsAbsolutePath(path.slice(1)) ? path.slice(1) : path;
  }
  const path = decodeUriPath(href);
  if (isWindowsAbsolutePath(path)) return path;
  return /^[\\/]/.test(path) && !/^[\\/]{2}/.test(href) ? path : null;
}

/** The computer Windows would contact to read this path; null when the file is on this one. */
function networkShareHost(path: string): string | null {
  const share = /^[\\/]{2,}([^\\/]*)/.exec(path);
  return share && (share[1] || 'a network drive');
}

/** The host an image would be fetched from; null when it is inline or part of the app. */
function webImageHost(src: string | undefined): string | null {
  if (!src || !URL.canParse(src, document.baseURI)) return null;
  const { host } = new URL(src, document.baseURI);
  return host && host !== window.location.host ? host : null;
}

/**
 * An image in rendered markdown. Loading one from elsewhere sends its address out, and a tricked
 * agent can put private text in it, so nothing is fetched until the user asks.
 */
export function MarkdownImage({ src, alt }: ExtraProps & { src?: string; alt?: string }) {
  const [allowedSrc, setAllowedSrc] = useState<string>();
  const path = localImagePath(src);
  const host = path ? networkShareHost(path) : webImageHost(src);
  if (host && src !== allowedSrc)
    return (
      <ClickToLoad onLoad={() => setAllowedSrc(src)}>
        {alt || 'Image'} from {host}. Click to load.
      </ClickToLoad>
    );
  if (!path) return <img src={src} alt={alt ?? ''} className={IMAGE_CLASS} />;
  // The page can't load a path on this machine, so the app reads it.
  return (
    <Suspense fallback={null}>
      <LocalImage path={path} alt={alt} className={IMAGE_CLASS} />
    </Suspense>
  );
}
