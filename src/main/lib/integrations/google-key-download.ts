import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { captureMainMessage } from '../sentry/init';

/** Google names the file client_secret_<id>.json; a repeat download adds " (1)" before .json. */
const KEY_FILE = /^client_secret_.+\.json$/;
const MAX_BYTES = 64 * 1024;
/** The user or their system said no to the folder: nothing for us to fix. */
const REFUSED = new Set(['EPERM', 'EACCES']);

/** The file's text, or empty while there is nothing to take: Firefox holds the name with an empty file until the download is done. */
async function readNewFile(file: string, since: number): Promise<string> {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > MAX_BYTES || info.mtimeMs < since) return '';
    return await readFile(file, 'utf8');
  } catch {
    // Moved or still locked by the browser; the next look finds it if it is there.
    return '';
  }
}

function reportUnreadable(error: NodeJS.ErrnoException): void {
  const code = error.code ?? 'unknown';
  if (REFUSED.has(code)) return;
  // The code alone: the message holds the user's home folder.
  captureMainMessage(`Google key watch could not read Downloads: ${code}`, 'warning', {
    surface: 'google-key-download',
  });
}

/**
 * Reports the text of each Google key file that lands in `folder` until `signal` aborts, and null
 * once if the folder can't be read. Files from before the call are left alone.
 */
export async function watchForGoogleKey(
  folder: string,
  signal: AbortSignal,
  onKey: (text: string | null) => void,
  pollMs = 1000,
): Promise<void> {
  const since = Date.now();
  const taken = new Map<string, string>();
  let unreadable = false;
  while (!signal.aborted) {
    const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
      if (!unreadable) {
        reportUnreadable(error);
        onKey(null);
      }
      unreadable = true;
      return [];
    });
    for (const name of names.filter((entry) => KEY_FILE.test(entry))) {
      const text = await readNewFile(path.join(folder, name), since);
      // The same name with other text is a finished or repeated download.
      if (signal.aborted || !text || taken.get(name) === text) continue;
      taken.set(name, text);
      onKey(text);
    }
    await sleep(pollMs, undefined, { signal }).catch(() => {});
  }
}
