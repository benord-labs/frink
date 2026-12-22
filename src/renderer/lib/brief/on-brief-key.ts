import type { KeyboardEvent } from 'react';
import type { BriefPanelState } from './use-brief-panel';

/** Keys that work wherever focus is in the panel. True when the key was used. */
function onPanelKey(event: KeyboardEvent, panel: BriefPanelState): boolean {
  if (event.key === 'Escape') {
    window.desktopApi.brief.hide();
    return true;
  }
  if (!event.metaKey && !event.ctrlKey) return false;
  if (event.key === 'Enter' && panel.selected) {
    panel.open(panel.selected.target);
    return true;
  }
  if (event.key === 'z' && !panel.draft && panel.lastHeld?.id) {
    panel.undoAnswer(panel.lastHeld);
    return true;
  }
  return false;
}

/** Keys pressed in the answer box. True when the key was used. */
function onAnswerKey(event: KeyboardEvent, panel: BriefPanelState): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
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
  const inAnswer = event.target instanceof HTMLInputElement;
  if (onPanelKey(event, panel) || (inAnswer && onAnswerKey(event, panel))) event.preventDefault();
}
