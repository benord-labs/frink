// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { SplitViewState } from '../atoms';
import { adjustActivePaneSplitRatios } from './split-view-active-pane-resize';

function twoPaneState(overrides: Partial<SplitViewState>): SplitViewState {
  return {
    chatIds: ['a', 'b'],
    ratios: [0.5, 0.5],
    activePaneIndex: 0,
    layout: 'horizontal',
    ...overrides,
  };
}

describe('adjustActivePaneSplitRatios', () => {
  it('clamps NaN activePaneIndex to 0 for 2-pane resize and normalizes state', () => {
    const prev = twoPaneState({ activePaneIndex: Number.NaN });
    const out = adjustActivePaneSplitRatios(prev, 'grow');
    expect(out.activePaneIndex).toBe(0);
    expect(out.ratios[0]).toBeGreaterThan(0.5);
    const r0 = out.ratios[0] ?? 0;
    const r1 = out.ratios[1] ?? 0;
    expect(r0 + r1).toBeCloseTo(1, 5);
  });

  it('clamps out-of-range activePaneIndex to n-1 for 2-pane resize', () => {
    const prev = twoPaneState({ activePaneIndex: 99 });
    const out = adjustActivePaneSplitRatios(prev, 'grow');
    expect(out.activePaneIndex).toBe(1);
    expect(out.ratios[1]).toBeGreaterThan(0.5);
    const r0 = out.ratios[0] ?? 0;
    const r1 = out.ratios[1] ?? 0;
    expect(r0 + r1).toBeCloseTo(1, 5);
  });

  it('clamps negative activePaneIndex to 0 for 2-pane resize', () => {
    const prev = twoPaneState({ activePaneIndex: -5 });
    const out = adjustActivePaneSplitRatios(prev, 'grow');
    expect(out.activePaneIndex).toBe(0);
    expect(out.ratios[0]).toBeGreaterThan(0.5);
  });

  it('truncates fractional activePaneIndex before clamping (2-pane)', () => {
    const prev = twoPaneState({ activePaneIndex: 0.9 });
    const out = adjustActivePaneSplitRatios(prev, 'grow');
    expect(out.activePaneIndex).toBe(0);
  });

  it('normalizes activePaneIndex only when no layout branch applies (corrupt state)', () => {
    const prev: SplitViewState = {
      chatIds: ['a', 'b', 'c'],
      ratios: [1 / 3, 1 / 3, 1 / 3],
      activePaneIndex: Number.NaN,
      layout: 'grid',
    };
    const out = adjustActivePaneSplitRatios(prev, 'grow');
    expect(out.activePaneIndex).toBe(0);
    expect(out.ratios).toEqual(prev.ratios);
    expect(out.layout).toBe('grid');
  });

  it.each([
    // layout, active pane, the row and column side that pane sits on (null = spans that axis)
    ['grid', 0, 0, 0],
    ['grid', 1, 0, 1],
    ['grid', 2, 1, 0],
    ['grid', 3, 1, 1],
    ['three-bottom', 0, 0, 0],
    ['three-bottom', 1, 0, 1],
    ['three-bottom', 2, 1, null],
    ['three-right', 0, 0, 0],
    ['three-right', 1, 1, 0],
    ['three-right', 2, null, 1],
  ] as const)('grows pane %s/%i along the axes it shares', (layout, active, row, col) => {
    const chatIds = layout === 'grid' ? ['a', 'b', 'c', 'd'] : ['a', 'b', 'c'];
    const even = { rows: [0.5, 0.5], cols: [0.5, 0.5] };
    const out = adjustActivePaneSplitRatios(
      { chatIds, ratios: [], activePaneIndex: active, layout, gridRatios: even },
      'grow',
    );
    const grown = (pair: readonly number[] | undefined) =>
      pair?.[0] === pair?.[1] ? null : (pair?.[0] ?? 0) > (pair?.[1] ?? 0) ? 0 : 1;
    expect(grown(out.gridRatios?.rows)).toBe(row);
    expect(grown(out.gridRatios?.cols)).toBe(col);
  });
});
