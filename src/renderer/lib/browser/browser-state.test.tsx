// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserPageState, BrowserState } from '../../../shared/types/browser';
import { createBrowserStateStore, useBrowserStateSelector } from './browser-state';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function page(caption: string, driving: boolean): BrowserPageState {
  return {
    pageId: 'p1',
    url: 'http://localhost:3000/',
    title: 'App',
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: 's1',
    controller: driving ? { kind: 'agent', subChatId: 's1' } : { kind: 'none' },
    caption,
  };
}

function hasAgent(state: BrowserState | null): boolean {
  return state?.pages.some((p) => p.controller.kind === 'agent') ?? false;
}

describe('useBrowserStateSelector', () => {
  it('re-renders only when the selected value changes, not on every state push', () => {
    let push: (state: BrowserState) => void = () => undefined;
    const store = createBrowserStateStore((_chatId, onState) => {
      push = onState;
      return () => undefined;
    });
    const state = (caption: string, driving: boolean): BrowserState => ({
      chatId: 'c1',
      pages: [page(caption, driving)],
      activePageId: 'p1',
      emulation: {},
    });
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useBrowserStateSelector('c1', hasAgent, store);
    });
    act(() => push(state('Clicking Save', true)));
    const afterFlip = renders;
    act(() => push(state('Typing into Name', true)));
    act(() => push(state('Scrolling', true)));
    expect(result.current).toBe(true);
    expect(renders).toBe(afterFlip);
  });
});
