import { useIsFocused } from '@react-navigation/native';
import { useEffect, useRef, type RefObject } from 'react';
import type { TextInput } from 'react-native';
import { MOBILE_MAX_ATTACHMENTS } from '@frink/shared/types/remote/mobile';
import { useDrafts } from '../../../lib/drafts';
import { shares, useWaitingShares } from '../../../lib/share';
import { placeShares } from '../../../lib/share/place';
import { tell } from '../../../ui/tell';
import type { Attachments } from './attach';

/** Ready to type behind the text: a tap on a link's line would add the words to the link. */
function writeAfter(input: RefObject<TextInput | null>, text: string) {
  // Once the box has drawn the new text.
  setTimeout(() => {
    input.current?.focus();
    input.current?.setSelection?.(text.length, text.length);
  }, 0);
}

/** Puts what was shared from another app in the box once it is on screen; `draft` is null where none
 *  goes. Call it right after `useComposerAttachments`, whose reset would undo a child's photos. */
export function useSharedInto(draft: string | null, attachments: Attachments) {
  const input = useRef<TextInput>(null);
  const waiting = useWaitingShares();
  const focused = useIsFocused();
  const drafts = useDrafts();
  const told = useRef(false);
  const count = attachments.items.length;
  useEffect(() => {
    if (draft === null || !focused || !waiting.length) return;
    const { value } = drafts.get(draft, '');
    const { text, photos, placed } = placeShares(value, MOBILE_MAX_ATTACHMENTS - count, waiting);
    if (text !== value) drafts.update(draft, text);
    if (photos.length)
      attachments.add(
        photos.map((photo) => ({ ...photo, mimeType: 'image/jpeg', kind: 'image' as const })),
      );
    if (placed.length) {
      shares.placed(placed);
      writeAfter(input, text);
    }
    const isFull = placed.length < waiting.length;
    if (isFull && !told.current)
      tell('This message is full', 'Send it, and the rest of what you shared comes next.');
    told.current = isFull;
    // The draft store and `add` are rebuilt each render; these say when there is something to place.
  }, [draft, focused, waiting, count]);
  return input;
}
