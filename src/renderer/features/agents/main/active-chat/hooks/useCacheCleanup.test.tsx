// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { appStore } from '../../../../../lib/jotai-store';
import { perSubChatMainMessageIdsAtomFamily } from '../../../stores/message-store';
import { useCacheCleanup } from './useCacheCleanup';

function Pane() {
  useCacheCleanup('sub-1');
  return null;
}
const messageIds = () => appStore.get(perSubChatMainMessageIdsAtomFamily('sub-1'));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('keeps a chat’s messages when it moves to another pane, and clears them once it is left', () => {
  appStore.set(perSubChatMainMessageIdsAtomFamily('sub-1'), ['reply-1']);
  const { rerender, unmount } = render(<Pane key="single" />);

  rerender(<Pane key="split" />);
  vi.advanceTimersByTime(1_000);
  expect(messageIds()).toEqual(['reply-1']);

  unmount();
  vi.advanceTimersByTime(1_000);
  expect(messageIds()).toEqual([]);
});
