import type { KeyValue } from '../../lib/computer-store';

/** The keychain takes about 2 KB a value, so only the projects closed last are remembered. */
export const REMEMBERED = 40;

const keyFor = (deviceId: string) => `frink.mobile.closed-projects.v1.${deviceId}`;

/** The projects the person closed in this computer's list, by section key. */
export async function readClosedProjects(store: KeyValue, deviceId: string): Promise<string[]> {
  const saved = await store.get(keyFor(deviceId));
  return saved ? saved.split('\n') : [];
}

/** The closed projects once the header of `key` is tapped, the one closed last at the end. */
export const toggled = (closed: string[], key: string): string[] =>
  closed.includes(key) ? closed.filter((other) => other !== key) : [...closed, key];

/** Saves in the order they were made, so a slow save never lands after a later one. */
export function closedProjectsSaver(store: KeyValue, onError: (error: Error) => void) {
  let queue = Promise.resolve();
  return (deviceId: string, closed: string[]) => {
    // A section key is JSON or a date, so it never holds a line break of its own.
    const value = closed.slice(-REMEMBERED).join('\n');
    queue = queue.then(() => store.set(keyFor(deviceId), value)).catch(onError);
    return queue;
  };
}
