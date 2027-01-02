/**
 * Keyboard grow/shrink for **linear** multi-pane layouts (`horizontal` or `vertical` with N≥3).
 * Ratios sum to 1 along the split axis (row of columns or column of rows).
 * Grow: steal from the next pane first (right / below); last pane steals from previous.
 */

export const LINEAR_MULTI_RESIZE_STEP = 0.05;
export const LINEAR_MULTI_MIN_RATIO = 0.15;

/** A negative step shrinks the active pane. @returns new ratios array (mutates nothing) */
export function resizeLinearMultiPaneRatios(
  ratios: readonly number[],
  activeIndex: number,
  n: number,
  step: number = LINEAR_MULTI_RESIZE_STEP,
  minRatio: number = LINEAR_MULTI_MIN_RATIO,
): number[] {
  const next = [...ratios];
  if (next.length !== n || n < 2) return next;
  const neighbour = activeIndex < n - 1 ? activeIndex + 1 : activeIndex - 1;
  const size = next[activeIndex] ?? 0;
  const pairSum = size + (next[neighbour] ?? 0);
  next[activeIndex] = Math.max(minRatio, Math.min(pairSum - minRatio, size + step));
  next[neighbour] = pairSum - next[activeIndex];
  return next;
}
