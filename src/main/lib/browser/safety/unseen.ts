import type { WebContents } from 'electron';

const unseen = new WeakSet<WebContents>();

/** Marks a page nobody can see. It gets no permission, saves no file, and never makes Frink ask the
 * owner anything: they could not tell which page wants it. */
export function markUnseen(wc: WebContents): void {
  unseen.add(wc);
}

export function isUnseen(wc: WebContents | null): boolean {
  return wc !== null && unseen.has(wc);
}
