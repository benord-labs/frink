import { placeCaretAtEndUnlessInside } from '../../utils/paste-text';

export function currentRange(): Range | null {
  const selection = window.getSelection();
  return selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
}

export function restoreRange(range: Range | null): void {
  const selection = window.getSelection();
  if (!range || !selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Remembers the caret. The result puts it back in `editor`, or at the end if its place is gone. */
export function rememberCaret(): (editor: Element) => void {
  const range = currentRange();
  const place = range?.startContainer ?? null;
  return (editor) => {
    window.getSelection()?.removeAllRanges();
    if (editor.contains(place)) restoreRange(range);
    placeCaretAtEndUnlessInside(editor);
  };
}
