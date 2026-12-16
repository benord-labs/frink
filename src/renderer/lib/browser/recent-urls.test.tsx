// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useRecentBrowserUrls } from './recent-urls';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('useRecentBrowserUrls', () => {
  it("keeps each folder's pages apart, by origin and path only", () => {
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const loaded = 'https://staging.client-a.example/reset?token=s3cret#step';
    renderHook(() => useRecentBrowserUrls('/work/client-a', loaded), { wrapper });
    const a = renderHook(() => useRecentBrowserUrls('/work/client-a', null), { wrapper });
    const b = renderHook(() => useRecentBrowserUrls('/work/client-b', null), { wrapper });
    expect(a.result.current).toEqual(['https://staging.client-a.example/reset']);
    expect(b.result.current).toEqual([]);
  });
});
