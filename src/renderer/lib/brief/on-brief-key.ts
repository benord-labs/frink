import type { KeyboardEvent } from 'react';
import type { BriefPanelState } from './use-brief-panel';

/** Keys that work wherever focus is in the panel. True when the key was used. */
function onPanelKey(event: KeyboardEvent, panel: BriefPanelState): boolean {
  const { look } = panel;
  if (event.key === 'Escape') {
    if (look.isLarge) look.setLarge(false);
    else if (panel.recap.isReading) panel.recap.stop();
    else window.desktopApi.brief.hide();
    return true;
  }
  if (!event.metaKey && !event.ctrlKey) return false;
  if (event.key === 'Enter' && panel.selected && !look.picture) {
    panel.open(panel.selected.target);
    return true;
  }
  // With words in the box, undo is for the typing.
  return event.key === 'z' && !(look.picture ? look.draft : panel.draft) && panel.undoLast();
}

/** Keys pressed in the box while it is for a picture. True when the key was used. */
function onPictureKey(event: KeyboardEvent, { look }: BriefPanelState): boolean {
  if (event.key !== 'Enter') return false;
  if (!event.repeat) look.submit();
  return true;
}

/** Keys pressed in the answer box. True when the key was used. */
function onAnswerKey(event: KeyboardEvent, panel: BriefPanelState): boolean {
  switch (event.key) {
    case 'ArrowDown':
      panel.moveRow(1);
      return true;
    case 'ArrowUp':
      panel.moveRow(-1);
      return true;
    case 'ArrowRight':
    case 'ArrowLeft':
      if (panel.draft) return false;
      panel.moveOption(event.key === 'ArrowRight' ? 1 : -1);
      return true;
    case 'Enter':
      // A held-down Enter must not answer the next question too.
      if (!event.repeat) panel.submit();
      return true;
    default:
      return false;
  }
}

export function onBriefKey(event: KeyboardEvent, panel: BriefPanelState): void {
  // Enter and the arrows belong to the input method while it composes a word.
  if (event.nativeEvent.isComposing) return;
  const held = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
  const inBox = !held && event.target instanceof HTMLInputElement;
  const onBoxKey = panel.look.picture ? onPictureKey : onAnswerKey;
  if (onPanelKey(event, panel) || (inBox && onBoxKey(event, panel))) event.preventDefault();
}
