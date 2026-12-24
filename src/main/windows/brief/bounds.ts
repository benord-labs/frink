import type { Rectangle } from 'electron';
import type { BriefView } from '../../../shared/types/brief';

const WIDTH: Record<BriefView, number> = { brief: 680, talk: 520 };
/** How far Talk sits from the bottom of the screen. */
const TALK_GAP = 24;
const MAX_SHARE = 0.8;

/** The brief is centred, a third of the way down, moving up only when a tall panel would run off the
 * bottom. Talk sits at the bottom, clear of the work above it, and grows upwards. */
export function briefBounds(
  display: Rectangle,
  contentHeight: number,
  view: BriefView = 'brief',
): Rectangle {
  const width = Math.min(WIDTH[view], display.width);
  const height = Math.round(Math.min(contentHeight, display.height * MAX_SHARE));
  // What is left at full height is split evenly above and below.
  const lowestTop = display.height * ((1 + MAX_SHARE) / 2) - height;
  const top =
    view === 'talk' ? display.height - TALK_GAP - height : Math.min(display.height / 3, lowestTop);
  return {
    width,
    height,
    x: Math.round(display.x + (display.width - width) / 2),
    y: Math.round(display.y + top),
  };
}
