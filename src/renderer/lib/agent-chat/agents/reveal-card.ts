/** The status line's way to a command's own card in the chat: it names the card by the tool call
 * that started it, and that card scrolls itself into view and opens its output. */

import { atom, useAtomValue, useStore } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

/** A request lasts this long: enough for a switched-to sub-chat to mount the card, short enough
 * that a card mounting later (older messages loading, a sub-chat opened afterwards) never jumps. */
const REVEAL_WINDOW_MS = 2000;

type RevealRequest = { toolCallId: string; subChatId: string; at: number };

/** The tool call whose card was asked for, the sub-chat holding it, and when. */
export const revealedCardAtom = atom<RevealRequest | null>(null);

/** How many mounted cards and folded runs hold each tool call, so a request can tell whether its
 * card is loaded yet. */
const loadedCards = new Map<string, number>();

function holdCards(toolCallIds: readonly string[]): () => void {
  for (const id of toolCallIds) loadedCards.set(id, (loadedCards.get(id) ?? 0) + 1);
  return () => {
    for (const id of toolCallIds) {
      const left = (loadedCards.get(id) ?? 1) - 1;
      if (left > 0) loadedCards.set(id, left);
      else loadedCards.delete(id);
    }
  };
}

/** For a fold of steps: calls `open` when the status line asks for a card folded inside it, so the
 * card mounts and reveals itself. */
export function useOpenForRevealedCard(toolCallIds: readonly string[], open: () => void): void {
  const asked = useAtomValue(revealedCardAtom);
  const askedAt = asked && toolCallIds.includes(asked.toolCallId) ? asked.at : null;
  const onAsked = useEffectEvent(open);
  useEffect(() => holdCards(toolCallIds), [toolCallIds]);
  useEffect(() => {
    if (askedAt !== null && Date.now() - askedAt <= REVEAL_WINDOW_MS) onAsked();
  }, [askedAt]);
}

/** The card's element, scrolled into view whenever the status line asks for it, after `onReveal`
 * (which opens its output, where it has one). */
export function useRevealedCard<T extends HTMLElement>(
  toolCallId: string,
  onReveal?: () => void,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const askedAt = useAtomValue(
    useMemo(
      () =>
        selectAtom(revealedCardAtom, (asked) =>
          asked?.toolCallId === toolCallId ? asked.at : null,
        ),
      [toolCallId],
    ),
  );
  const reveal = useEffectEvent(() => onReveal?.());
  useEffect(() => holdCards([toolCallId]), [toolCallId]);
  useEffect(() => {
    const element = ref.current;
    if (askedAt === null || !element || Date.now() - askedAt > REVEAL_WINDOW_MS) return;
    reveal();
    // Its output opens and fills in over the next moments: keep the whole card above the composer.
    const follow = new ResizeObserver(() =>
      element.scrollIntoView({ block: 'nearest', behavior: 'smooth' }),
    );
    follow.observe(element);
    const stop = setTimeout(() => follow.disconnect(), REVEAL_WINDOW_MS);
    return () => {
      clearTimeout(stop);
      follow.disconnect();
    };
  }, [askedAt]);
  return ref;
}

/** Pages in a sub-chat's older messages until the asked-for card is loaded, since a command started
 * many turns back is past the first page; then asks again, so its reveal starts then. */
export function usePageToRevealedCard(
  subChatId: string,
  loadOlder: (() => Promise<void>) | undefined,
  canLoadOlder: boolean,
): void {
  const store = useStore();
  const asked = useAtomValue(revealedCardAtom);
  const canLoad = useRef(canLoadOlder);
  // State, not a ref: a run ending re-runs the effect, so a request made during it is served next.
  const [paging, setPaging] = useState(false);
  useEffect(() => {
    canLoad.current = canLoadOlder;
    return () => {
      canLoad.current = false;
    };
  }, [canLoadOlder]);
  useEffect(() => {
    if (!asked || asked.subChatId !== subChatId || !loadOlder || !canLoadOlder) return;
    if (paging || loadedCards.has(asked.toolCallId)) return;
    if (Date.now() - asked.at > REVEAL_WINDOW_MS) return;
    setPaging(true);
    const current = () => store.get(revealedCardAtom) === asked;
    const more = () => canLoad.current && current();
    void pageUntilLoaded(asked.toolCallId, loadOlder, more)
      .then((found) => {
        if (found && current()) store.set(revealedCardAtom, { ...asked, at: Date.now() });
      })
      .finally(() => setPaging(false));
  }, [asked, subChatId, loadOlder, canLoadOlder, store, paging]);
}

/** How many older pages a reveal loads at most before it gives up. */
const MAX_PAGES = 40;

/** True once the card is loaded; false when paging stops first (no older page left, a new request). */
async function pageUntilLoaded(
  toolCallId: string,
  loadOlder: () => Promise<void>,
  more: () => boolean,
): Promise<boolean> {
  for (let page = 0; page < MAX_PAGES && !loadedCards.has(toolCallId) && more(); page += 1) {
    await loadOlder();
    await nextLayout();
  }
  return loadedCards.has(toolCallId);
}

/** Resolves after two frames: one for React to commit the page, one for it to lay out. */
function nextLayout(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
