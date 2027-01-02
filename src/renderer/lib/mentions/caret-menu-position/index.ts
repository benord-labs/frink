import type { RefObject } from 'react';

const GAP = 8;
const SAFE_MARGIN = 10;
/** About one line of text, so a menu below the caret clears the line being typed. */
const LINE_HEIGHT = 20;

type Params = {
  /** The caret's top left corner, in the window */
  position: { top: number; left: number };
  width: number;
  /** The height the menu would take with room to spare */
  requestedHeight: number;
  leftOffset?: number;
  /** Keeps the side first picked for as long as the menu is open; its owner clears it on close */
  placementRef: RefObject<'above' | 'below' | null>;
};

/** Places the @ or / menu by the caret: on the side with room, inside the window's edges. */
export function caretMenuPosition({
  position,
  width,
  requestedHeight,
  leftOffset = 0,
  placementRef,
}: Params) {
  const availableBelow = window.innerHeight - (position.top + LINE_HEIGHT) - SAFE_MARGIN;
  const availableAbove = position.top - SAFE_MARGIN;
  if (placementRef.current === null) {
    const fitsOnlyAbove = availableAbove >= requestedHeight && availableBelow < requestedHeight;
    const roomierAbove = availableAbove > availableBelow && availableAbove >= requestedHeight;
    placementRef.current = fitsOnlyAbove || roomierAbove ? 'above' : 'below';
  }
  const above = placementRef.current === 'above';
  const rightmost = window.innerWidth - width - SAFE_MARGIN;

  return {
    top: above ? position.top - GAP : position.top + GAP + LINE_HEIGHT,
    left: Math.max(SAFE_MARGIN, Math.min(position.left + leftOffset, rightmost)),
    maxHeight: Math.max(
      80,
      Math.min(requestedHeight, (above ? availableAbove : availableBelow) - GAP),
    ),
    transform: above ? 'translateY(-100%)' : 'translateY(0)',
  };
}
