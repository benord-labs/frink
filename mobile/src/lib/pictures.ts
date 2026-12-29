/** A picture ready to draw. `ratio` is its width over its height. */
export type Picture = { uri: string; ratio: number };

/** Around thirty photos. A picture is text here, one byte to the letter. */
export const PICTURES_LIMIT = 20_000_000;

const kept = new Map<string, { deviceId: string; picture: Picture }>();
const loading = new Map<string, { deviceId: string; answer: Promise<Picture | null> }>();

/** A picture still in memory, so a screen that comes back draws it at once. */
export const keptPicture = (key: string): Picture | undefined => kept.get(key)?.picture;

/** Drops the pictures used longest ago until the rest fit; the newest always stays. */
function trim() {
  let size = [...kept.values()].reduce((sum, { picture }) => sum + picture.uri.length, 0);
  for (const [key, { picture }] of kept) {
    if (size <= PICTURES_LIMIT || kept.size === 1) return;
    kept.delete(key);
    size -= picture.uri.length;
  }
}

function keep(key: string, deviceId: string, picture: Picture) {
  kept.delete(key);
  kept.set(key, { deviceId, picture });
  trim();
}

/** A picture from memory, else fetched once however many ask for it, and kept also when whoever
 * asked has left. Null when the computer has none to give. */
export function loadPicture(
  key: string,
  deviceId: string,
  load: () => Promise<Picture | null>,
): Promise<Picture | null> {
  const had = keptPicture(key);
  if (had) {
    keep(key, deviceId, had);
    return Promise.resolve(had);
  }
  const under = loading.get(key);
  if (under) return under.answer;
  const answer = load()
    .then((picture) => {
      // A computer forgotten meanwhile leaves nothing behind.
      if (picture && loading.get(key)?.answer === answer) keep(key, deviceId, picture);
      return picture;
    })
    .finally(() => {
      if (loading.get(key)?.answer === answer) loading.delete(key);
    });
  loading.set(key, { deviceId, answer });
  return answer;
}

/** Forgets one computer's pictures. */
export function clearPictures(deviceId: string) {
  for (const map of [kept, loading])
    for (const [key, entry] of map) if (entry.deviceId === deviceId) map.delete(key);
}
