/** How many messages' photos are remembered; each is only the address of a file on this phone. */
const MESSAGES = 30;
const photos = new Map<string, string[]>();

/** Remembers where the photos of a message sent from here are, until the app closes. */
export function keepLocalPhotos(messageId: string, uris: string[]) {
  if (!uris.length) return;
  photos.set(messageId, uris);
  const [oldest] = photos.keys();
  if (photos.size > MESSAGES && oldest !== undefined) photos.delete(oldest);
}

/** A message's photos in the order they were attached, or none unless there are `count` of them. */
export function localPhotos(messageId: string, count: number): string[] {
  const uris = photos.get(messageId) ?? [];
  return uris.length === count ? uris : [];
}
