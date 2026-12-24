export type EditorWords = {
  /** Shows the words heard so far, in place of the ones shown before. */
  live: (text: string) => void;
  /** Makes `text`, or else the words shown, an ordinary part of the message; '' removes them. */
  settle: (text?: string) => void;
};

function changed(root: HTMLElement): void {
  root.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The person's place in the box, or null while they are elsewhere. */
function caretIn(root: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return root.contains(range.commonAncestorContainer) ? range : null;
}

function placeCaret(range: Range): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

function collapsedAt(place: (range: Range) => void): Range {
  const range = document.createRange();
  place(range);
  range.collapse(true);
  return range;
}

/** `text` with a space wherever it would touch the words around `node`. */
function spaced(root: HTMLElement, node: Node, text: string): string {
  const before = document.createRange();
  before.setStart(root, 0);
  before.setEndBefore(node);
  const after = document.createRange();
  after.setStartAfter(node);
  after.setEnd(root, root.childNodes.length);
  const lineStart = node.previousSibling instanceof HTMLBRElement;
  const touchesBefore = !lineStart && /[^\s(\u200B]$/.test(before.toString());
  const touchesAfter = /^[\p{L}\p{N}]/u.test(after.toString());
  return `${touchesBefore ? ' ' : ''}${text}${touchesAfter ? ' ' : ''}`;
}

/** Whether nothing separates the caret from the end of `node`. */
function isJustAfter(node: Node, caret: Range | null): boolean {
  if (!caret?.collapsed || caret.comparePoint(node, 0) > 0) return false;
  const between = document.createRange();
  between.setStartAfter(node);
  between.setEnd(caret.startContainer, caret.startOffset);
  return between.toString() === '';
}

/** Writes dictated words where the person's caret is, or at the end when it is elsewhere. */
export function createEditorWords(root: HTMLElement): EditorWords {
  let shown: HTMLSpanElement | null = null;

  /** The live words' own element, made at the caret when there is none. */
  function element(): HTMLSpanElement {
    if (shown && root.contains(shown)) return shown;
    const span = document.createElement('span');
    span.contentEditable = 'false';
    span.dataset.dictation = '';
    span.className = 'text-muted-foreground';
    const caret = caretIn(root);
    if (caret) {
      caret.collapse(false);
      caret.insertNode(span);
      placeCaret(collapsedAt((range) => range.setStartAfter(span)));
    } else root.append(span);
    shown = span;
    return span;
  }

  /** Types `text` where the live words are, so that Undo takes back one phrase at a time. */
  function type(span: HTMLSpanElement, text: string): void {
    const caret = caretIn(root);
    const follow = isJustAfter(span, caret);
    const before = span.previousSibling;
    const place = collapsedAt((range) =>
      before instanceof Text ? range.setStart(before, before.length) : range.setStartBefore(span),
    );
    span.remove();
    // Joins the text the live words were split into, which Undo remembers as one piece.
    root.normalize();
    const kept = caret?.cloneRange();
    placeCaret(place);
    document.execCommand('insertText', false, text);
    if (kept && !follow) placeCaret(kept);
  }

  return {
    live(text) {
      const span = element();
      span.textContent = spaced(root, span, text);
      span.scrollIntoView({ block: 'nearest' });
      changed(root);
    },
    settle(text) {
      if (!text && !shown?.isConnected) return;
      const span = element();
      const words = text === undefined ? span.textContent : text && spaced(root, span, text);
      shown = null;
      if (words && document.activeElement === root) type(span, words);
      else {
        // Replacing it in one step would leave the caret in front of the words.
        span.before(words);
        span.remove();
        root.normalize();
      }
      changed(root);
    },
  };
}
