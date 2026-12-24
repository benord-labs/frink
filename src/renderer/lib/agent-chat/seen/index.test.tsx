// @vitest-environment happy-dom
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activeOverlayAtom } from '../../atoms';
import { useReportSeen } from '.';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../test-utils/fake-main');
  return installFakeMain();
});

let isFocused: boolean;
let seen: string[];

const END = { subChatId: 'tab', lastMessageId: 'm1', isShown: true, isAtBottom: true };
const watch = (change: Partial<typeof END> = {}) =>
  renderHook((input: typeof END) => useReportSeen(input), {
    initialProps: { ...END, ...change },
  });

function after(ms: number, input: 'pointerMove' | 'pointerDown' | 'keyDown' = 'pointerMove') {
  vi.advanceTimersByTime(ms);
  fireEvent[input](window);
}

beforeEach(() => {
  vi.useFakeTimers();
  isFocused = true;
  seen = [];
  vi.spyOn(document, 'hasFocus').mockImplementation(() => isFocused);
  main.answer = async ({ input }) => {
    // SAFETY: the hook makes only this one call.
    seen.push((input as { messageId: string }).messageId);
    return undefined;
  };
});

afterEach(() => {
  cleanup();
  getDefaultStore().set(activeOverlayAtom, null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('reports the end of a chat once it was on screen a while and the person does something', () => {
  watch();
  after(1_900);
  vi.advanceTimersByTime(60_000);
  expect(seen).toEqual([]);
  after(0);
  expect(seen).toEqual(['m1']);
});

it('reports at most every three seconds, but always a press, which can leave the chat', () => {
  watch();
  after(2_000);
  after(1_000, 'keyDown');
  expect(seen).toHaveLength(1);
  after(500, 'pointerDown');
  expect(seen).toHaveLength(2);
  after(3_000);
  expect(seen).toHaveLength(3);
});

it.each([
  ['scrolled up', { isAtBottom: false }],
  ['in a pane that shows another chat', { isShown: false }],
])('says nothing about a chat %s', (_case, change) => {
  watch(change);
  after(5_000, 'pointerDown');
  expect(seen).toEqual([]);
});

it('says nothing about a chat under Settings or the Work Queue', () => {
  getDefaultStore().set(activeOverlayAtom, 'workqueue');
  watch();
  after(5_000, 'pointerDown');
  expect(seen).toEqual([]);
});

it('starts over when the window gets focus back, or a new message arrives', () => {
  const { rerender } = watch();
  isFocused = false;
  after(5_000);
  isFocused = true;
  fireEvent.focus(window);
  after(1_000);
  expect(seen).toEqual([]);
  after(1_000);
  expect(seen).toEqual(['m1']);

  rerender({ ...END, lastMessageId: 'm2' });
  after(1_000, 'pointerDown');
  expect(seen).toEqual(['m1']);
  after(1_000);
  expect(seen).toEqual(['m1', 'm2']);
});
