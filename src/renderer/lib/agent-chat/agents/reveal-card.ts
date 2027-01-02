/** The way to one place in a chat from outside it: the status line names a command's card by its tool
 * call, and the brief names a reply. What was named scrolls itself into view. */

import { atom, useAtomValue, useStore } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { type RefObject, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';

/** A request lasts this long: enough for a switched-to sub-chat to mount the card, short enough
 * that a card mounting later (older messages loading, a sub-chat opened afterwards) never jumps. */
const REVEAL_WINDOW_MS = 2000;
/** Longer for a reply, whose chat may have to load first. */
const MESSAGE_WINDOW_MS = 10_000;

/** `anchorId`: a tool call or a message. */
type RevealRequest = { anchorId: string; subChatId: string; until: number };

/** The place asked for, the sub-chat holding it, and when the request lapses. */
export const revealedCardAtom = atom<RevealRequest | null>(null);

export const cardReveal = (toolCallId: string, subChatId: string): RevealRequest => ({
  anchorId: toolCallId,
  subChatId,
  until: Date.now() + REVEAL_WINDOW_MS,
});
export const messageReveal = (messageId: string, subChatId: string): RevealRequest => ({
  anchorId: messageId,
  subChatId,
  until: Date.now() + MESSAGE_WINDOW_MS,
});

/** A fork keeps the ids of what it copied, so an anchor is told apart by its sub-chat too. */
const anchorKey = (anchorId: string, subChatId: string | undefined) => `${subChatId}:${anchorId}`;

/** The keys of the anchors loaded in each chat, mounted or folded inside a run, and how many hold
 * each, so a request can tell whether its own is loaded yet. */
const loadedAnchors = new Map<string, number>();

function holdAnchors(anchors: readonly string[]): () => void {
  for (const anchor of anchors) loadedAnchors.set(anchor, (loadedAnchors.get(anchor) ?? 0) + 1);
  return () => {
    for (const anchor of anchors) {
      const left = (loadedAnchors.get(anchor) ?? 1) - 1;
      if (left > 0) loadedAnchors.set(anchor, left);
      else loadedAnchors.delete(anchor);
    }
  };
}

/** For a fold of steps: calls `open` when the status line asks for a card folded inside it in this
 * chat, so the card mounts and reveals itself. */
export function useOpenForRevealedCard(
  toolCallIds: readonly string[],
  subChatId: string,
  open: () => void,
): void {
  const asked = useAtomValue(revealedCardAtom);
  const until =
    asked?.subChatId === subChatId && toolCallIds.includes(asked.anchorId) ? asked.until : null;
  const onAsked = useEffectEvent(open);
  useEffect(
    () => holdAnchors(toolCallIds.map((id) => anchorKey(id, subChatId))),
    [toolCallIds, subChatId],
  );
  useEffect(() => {
    if (until !== null && Date.now() <= until) onAsked();
  }, [until]);
}

/** The card's element, scrolled into view whenever the status line asks for it, after `onReveal`
 * (which opens its output, where it has one). */
export const useRevealedCard = <T extends HTMLElement>(
  toolCallId: string,
  subChatId: string | undefined,
  onReveal?: () => void,
) => useRevealed<T>(anchorKey(toolCallId, subChatId), 'nearest', onReveal);

/** A message's element, scrolled to its first line whenever it is asked for: a reply by the brief,
 * the start of a turn by the list of your own messages. */
export const useRevealedMessage = <T extends HTMLElement>(messageId: string, subChatId: string) =>
  useRevealed<T>(anchorKey(messageId, subChatId), 'start');

function scrollTo(element: HTMLElement, block: ScrollLogicalPosition): void {
  if (block !== 'start') return element.scrollIntoView({ block, behavior: 'smooth' });
  // The person's own message stays pinned above its replies, and would cover the first line.
  const turn = element.closest(':has([data-user-message-id])');
  const pinned = turn?.querySelector<HTMLElement>('[data-user-message-id]');
  // A turn's own start comes before that message, and is not covered by it.
  const comesAfter =
    pinned && element.compareDocumentPosition(pinned) & Node.DOCUMENT_POSITION_PRECEDING;
  element.style.scrollMarginTop = `${comesAfter ? pinned.offsetHeight : 0}px`;
  // Opening a chat at a reply is a jump, not a journey past everything before it.
  element.scrollIntoView({ block, behavior: 'instant' });
}

function useRevealed<T extends HTMLElement>(
  anchor: string,
  block: ScrollLogicalPosition,
  onReveal?: () => void,
): RefObject<T | null> {
  const ref = useRef<T>(null);
  const until = useAtomValue(
    useMemo(
      () =>
        selectAtom(revealedCardAtom, (asked) =>
          asked && anchorKey(asked.anchorId, asked.subChatId) === anchor ? asked.until : null,
        ),
      [anchor],
    ),
  );
  const reveal = useEffectEvent(() => onReveal?.());
  useEffect(() => holdAnchors([anchor]), [anchor]);
  useEffect(() => {
    const element = ref.current;
    if (until === null || !element || Date.now() > until) return;
    reveal();
    // At once: a turn far from the view is not laid out, and its size reports nothing until it is.
    if (block === 'start') scrollTo(element, block);
    // Its output opens and fills in over the next moments: keep the whole card above the composer.
    const follow = new ResizeObserver(() => scrollTo(element, block));
    follow.observe(element);
    const stop = setTimeout(() => follow.disconnect(), REVEAL_WINDOW_MS);
    return () => {
      clearTimeout(stop);
      follow.disconnect();
    };
  }, [until, block]);
  return ref;
}

/** Lets go of the chat's end when it is opened at one of its replies, or new content would pull the
 * view back down. */
export function useReleaseForReveal(subChatId: string, releaseFollow: () => void): void {
  const asked = useAtomValue(revealedCardAtom);
  useEffect(() => {
    if (asked?.subChatId === subChatId && Date.now() <= asked.until) releaseFollow();
  }, [asked, subChatId, releaseFollow]);
}

/** The last request for one of a chat's tabs while the chat was on screen, new each time it is asked
 * for. Without one, a chat shows its first tab. Other chats' requests are kept apart: in split view
 * they are on screen too, and a chat still loading does not know its tabs yet. */
export function useAskedTab(tabs: { id: string }[]): RevealRequest | undefined {
  const asked = useAtomValue(revealedCardAtom);
  const [newestFirst, setNewestFirst] = useState<RevealRequest[]>([]);
  useEffect(() => {
    if (!asked || Date.now() > asked.until) return;
    setNewestFirst((all) => [asked, ...all.filter((one) => one.subChatId !== asked.subChatId)]);
  }, [asked]);
  return newestFirst.find(({ subChatId }) => tabs.some(({ id }) => id === subChatId));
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
    const anchor = anchorKey(asked.anchorId, asked.subChatId);
    if (paging || loadedAnchors.has(anchor)) return;
    if (Date.now() > asked.until) return;
    setPaging(true);
    const current = () => store.get(revealedCardAtom) === asked;
    const more = () => canLoad.current && current();
    void pageUntilLoaded(anchor, loadOlder, more)
      .then((found) => {
        if (found && current())
          store.set(revealedCardAtom, cardReveal(asked.anchorId, asked.subChatId));
      })
      .finally(() => setPaging(false));
  }, [asked, subChatId, loadOlder, canLoadOlder, store, paging]);
}

/** How many older pages a reveal loads at most before it gives up. */
const MAX_PAGES = 40;

/** True once the card is loaded; false when paging stops first (no older page left, a new request). */
async function pageUntilLoaded(
  anchor: string,
  loadOlder: () => Promise<void>,
  more: () => boolean,
): Promise<boolean> {
  for (let page = 0; page < MAX_PAGES && !loadedAnchors.has(anchor) && more(); page += 1) {
    await loadOlder();
    await nextLayout();
  }
  return loadedAnchors.has(anchor);
}

/** Resolves after two frames: one for React to commit the page, one for it to lay out. */
function nextLayout(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}
