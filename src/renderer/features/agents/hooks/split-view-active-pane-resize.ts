import { getDefaultGridRatios, getDefaultRatios, type SplitViewState } from '../atoms';
import {
  LINEAR_MULTI_MIN_RATIO,
  LINEAR_MULTI_RESIZE_STEP,
  resizeLinearMultiPaneRatios,
} from './linear-multi-pane-resize';

function clampActivePaneIndex(index: number, n: number): number {
  if (typeof index !== 'number' || !Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(n - 1, Math.trunc(index)));
}

/** Resizes side `i` of a two-way split; the other side takes the rest. */
function stepPair(pair: readonly number[], i: number, step: number): number[] {
  const next = [...pair];
  const size = (pair[i] ?? 0.5) + step;
  next[i] = Math.max(LINEAR_MULTI_MIN_RATIO, Math.min(1 - LINEAR_MULTI_MIN_RATIO, size));
  next[1 - i] = 1 - next[i];
  return next;
}

/** Pure resize step for the active pane (grow = steal space, shrink = give space). */
export function adjustActivePaneSplitRatios(
  prev: SplitViewState,
  direction: 'grow' | 'shrink',
): SplitViewState {
  if (prev.chatIds.length < 2) return prev;
  const n = prev.chatIds.length;
  const active = clampActivePaneIndex(prev.activePaneIndex, n);
  const base: SplitViewState = { ...prev, activePaneIndex: active };
  const step = direction === 'grow' ? LINEAR_MULTI_RESIZE_STEP : -LINEAR_MULTI_RESIZE_STEP;

  if (n === 2) {
    const ratios = base.ratios.length === 2 ? base.ratios : getDefaultRatios(2);
    return { ...base, ratios: stepPair(ratios, active, step) };
  }

  if (n >= 3 && (base.layout === 'horizontal' || base.layout === 'vertical')) {
    const ratios = base.ratios.length === n ? base.ratios : getDefaultRatios(n);
    return { ...base, ratios: resizeLinearMultiPaneRatios(ratios, active, n, step) };
  }

  const { rows, cols } = base.gridRatios ?? getDefaultGridRatios();

  if (base.layout === 'grid' && n === 4) {
    const gridRatios = {
      rows: stepPair(rows, Math.floor(active / 2), step),
      cols: stepPair(cols, active % 2, step),
    };
    return { ...base, gridRatios };
  }

  // Three panes: the third fills its own row (or column); the first two share the other one.
  if (base.layout === 'three-bottom') {
    const gridRatios =
      active === 2
        ? { rows: stepPair(rows, 1, step), cols }
        : { rows: stepPair(rows, 0, step), cols: stepPair(cols, active, step) };
    return { ...base, gridRatios };
  }

  if (base.layout === 'three-right') {
    const gridRatios =
      active === 2
        ? { rows, cols: stepPair(cols, 1, step) }
        : { rows: stepPair(rows, active, step), cols: stepPair(cols, 0, step) };
    return { ...base, gridRatios };
  }

  return base;
}
