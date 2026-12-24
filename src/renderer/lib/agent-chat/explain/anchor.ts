const PANEL_WIDTH = 360;
/** The tallest it gets, which most answers fit in. A longer one scrolls. */
const PANEL_HEIGHT = 320;
export const PANEL_GAP = 8;
/** Styled in globals.css. A highlight leaves the page's one selection free for the follow-up box. */
const HIGHLIGHT = 'explained';

/** The words being explained, or a reply's Explain button, wherever they are now. */
export type ExplainAnchor = {
  /** The chat's scrolling area, which the panel stays inside. */
  pane: HTMLElement;
  /** What the panel follows when the chat scrolls. */
  contextElement: HTMLElement;
  getBoundingClientRect: () => DOMRect;
  /** How much of the pane's end the composer floats over. */
  dockHeight: () => number;
  /** Beside the messages when there is room, so that it covers none of them. Otherwise where a whole
   * answer fits, so that it stays put as it grows. */
  side: () => 'right' | 'bottom' | 'top';
  /** Takes the highlight off the words. */
  release: () => void;
};

const inside = (message: HTMLElement) => {
  const range = document.createRange();
  range.selectNodeContents(message);
  return range;
};

/** The text nodes of `message` from character `start` to `end`. */
function rangeAt(message: HTMLElement, start: number, end: number): Range {
  const range = inside(message);
  const nodes = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
  let from = 0;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const to = from + (node.textContent?.length ?? 0);
    if (start >= from && start < to) range.setStart(node, start - from);
    if (end > from && end <= to) {
      range.setEnd(node, end - from);
      break;
    }
    from = to;
  }
  return range;
}

/** Keeps hold of `words` when the chat redraws their message and the browser empties the range. */
function followWords(message: HTMLElement, words: Range): () => Range | null {
  const text = words.toString();
  const before = inside(message);
  before.setEnd(words.startContainer, words.startOffset);
  const start = before.toString().length;
  let range = words;
  const show = () => CSS.highlights.set(HIGHLIGHT, new Highlight(range));
  show();
  return () => {
    if (range.toString() === text) return range;
    const now = message.textContent ?? '';
    const at = now.startsWith(text, start) ? start : now.indexOf(text);
    if (at === -1) return null;
    range = rangeAt(message, at, at + text.length);
    show();
    return range;
  };
}

/** The whole selection, or its last line on screen when it is too tall to sit beside. */
function wordsRect(range: Range, pane: DOMRect): DOMRect {
  const whole = range.getBoundingClientRect();
  if (whole.height <= pane.height / 2) return whole;
  return [...range.getClientRects()].findLast(({ bottom }) => bottom <= pane.bottom) ?? whole;
}

/** Follows `words`, or the message's Explain button when the whole reply is explained. */
export function anchorTo(message: HTMLElement, words: Range | null): ExplainAnchor {
  const pane = message.closest<HTMLElement>('[data-chat-container]') ?? document.body;
  CSS.highlights.delete(HIGHLIGHT);
  const currentWords = words && followWords(message, words);
  const isBeside = () => {
    const room = pane.getBoundingClientRect().right - message.getBoundingClientRect().right;
    return room >= PANEL_WIDTH + 2 * PANEL_GAP;
  };
  const targetRect = () => {
    const range = currentWords?.();
    if (range) return wordsRect(range, pane.getBoundingClientRect());
    return (message.querySelector('[data-explain-reply]') ?? message).getBoundingClientRect();
  };
  const dockHeight = () =>
    pane.parentElement?.querySelector('[data-chat-dock]')?.getBoundingClientRect().height ?? 0;
  return {
    pane,
    contextElement: message,
    dockHeight,
    side() {
      if (isBeside()) return 'right';
      const { top, bottom } = pane.getBoundingClientRect();
      const words = targetRect();
      const below = bottom - dockHeight() - words.bottom;
      return below >= PANEL_HEIGHT + 2 * PANEL_GAP || below >= words.top - top ? 'bottom' : 'top';
    },
    getBoundingClientRect() {
      // A side panel over the chat hides it in place; off screen, the explanation hides with it.
      if (!message.checkVisibility({ visibilityProperty: true })) return new DOMRect(-10_000, 0);
      const rect = targetRect();
      if (!isBeside()) return rect;
      const { right } = message.getBoundingClientRect();
      return new DOMRect(rect.x, rect.y, right - rect.x, rect.height);
    },
    release: () => void CSS.highlights.delete(HIGHLIGHT),
  };
}
