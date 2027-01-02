// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEdgeHover } from './index';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useEdgeHover', () => {
  it('keeps the controls up while the pointer crosses from the line to them', () => {
    const { result } = renderHook(() => useEdgeHover(false));
    act(() => result.current.hoverProps.onMouseEnter());
    act(() => result.current.hoverProps.onMouseLeave());
    act(() => vi.advanceTimersByTime(100));
    act(() => result.current.hoverProps.onMouseEnter());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.isActive).toBe(true);
  });

  it('hides the controls and drops an open confirmation once the pointer is gone', () => {
    const { result } = renderHook(() => useEdgeHover(false));
    act(() => result.current.hoverProps.onMouseEnter());
    act(() => result.current.setPendingDelete(true));
    act(() => result.current.hoverProps.onMouseLeave());
    act(() => vi.advanceTimersByTime(1000));
    expect(result.current.isActive).toBe(false);
    expect(result.current.pendingDelete).toBe(false);
  });

  it('drops an open confirmation when the line is deselected', () => {
    const { result, rerender } = renderHook(({ selected }) => useEdgeHover(selected), {
      initialProps: { selected: true },
    });
    act(() => result.current.setPendingDelete(true));
    rerender({ selected: false });
    expect(result.current.isActive).toBe(false);
  });
});
