/** Notes where the keyboard is, the cursor in a message box included. Call the result to put it
 * back there. */
export function rememberFocus(): () => void {
  const focused = document.activeElement;
  const selection = document.getSelection();
  // An input keeps its own cursor; an editable element starts over unless its range is put back.
  const range =
    focused instanceof HTMLElement && focused.isContentEditable && selection?.rangeCount
      ? selection.getRangeAt(0).cloneRange()
      : null;
  return () => {
    if (!(focused instanceof HTMLElement)) return;
    focused.focus();
    if (!range || document.activeElement !== focused) return;
    selection?.removeAllRanges();
    selection?.addRange(range);
  };
}
