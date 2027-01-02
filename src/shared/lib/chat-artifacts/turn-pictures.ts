import type { ChatArtifact } from '../../types/chat-artifacts';
import { isLoopbackHost } from '../browser/origin';

/** Made in the turn, or a page of the work itself; else a website the agent only looked at. */
function isOwnWork(artifact: ChatArtifact): boolean {
  if (!('page' in artifact)) return true;
  try {
    const { protocol, hostname } = new URL(artifact.page.url);
    return protocol === 'file:' || isLoopbackHost(hostname);
  } catch {
    return false;
  }
}

/** Which of a finished turn's pictures to show large: the last of its own work. Null when it only
 *  looked at websites, which are no result of the turn. */
export function leadPicture<T extends ChatArtifact>(pictures: readonly T[]): T | null {
  return pictures.findLast(isOwnWork) ?? null;
}
