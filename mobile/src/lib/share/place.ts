import type { Share } from '@frink/shared/types/remote/mobile-share';
import { withReference } from '../changes/view';
import type { SharedPhoto } from './inbox';

/** The longest message the computer takes. */
const MESSAGE_MAX = 32_000;

function withShared(draft: string, text: string): string {
  // Shared twice, it is already there on lines of its own.
  if (!text || `\n${draft.trimEnd()}\n`.includes(`\n${text}\n`)) return draft;
  // The person's words start on a new line; right behind a link they would become part of it.
  return `${withReference(draft, text)}\n`;
}

/** Adds the shares that fit behind a half-written message, whole and oldest first. `room` is how many
 *  more photos it takes. */
export function placeShares(draft: string, room: number, waiting: Share[]) {
  let text = draft;
  const photos: SharedPhoto[] = [];
  const placed: string[] = [];
  for (const share of waiting) {
    const next = withShared(text, share.text);
    if (next.length > MESSAGE_MAX || photos.length + share.photos.length > room) break;
    text = next;
    photos.push(...share.photos);
    placed.push(share.id);
  }
  return { text, photos, placed };
}
