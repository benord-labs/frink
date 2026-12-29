/** How tall something may stand folded, and how much taller it may be and still stand whole. */
export type FoldLimit = { height: number; slack?: number };

/** Whether what is `full` tall has a rest to ask for, and whether it is cut now. It is cut until it
 * is measured, so a long one never flashes past whole. */
export function foldState(
  full: number | undefined,
  { height, slack = 0 }: FoldLimit,
  open: boolean,
) {
  const isLong = full !== undefined && full > height + slack;
  return { isLong, isCut: !open && (isLong || full === undefined) };
}

const FOLDED_LINES = 6;
/** As far as the app's text grows with the system's text size. */
const MAX_FONT_SCALE = 2;

/** Where a message of your own folds, so that the cut falls between two lines. */
export function foldAtLines(lineHeight: number, fontScale: number): Required<FoldLimit> {
  const line = lineHeight * Math.min(fontScale, MAX_FONT_SCALE);
  // A fold that hides one line only would take more room than it saves.
  return { height: line * FOLDED_LINES, slack: line * 1.5 };
}
